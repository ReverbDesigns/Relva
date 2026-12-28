// Replay immutable snapshots. Moving the cursor never executes user code a second time.
function debuggerPanel(closed) {
  const panel = $('trace'), slider = $('trace-range'), jump = $('trace-jump');
  let recording, cursor, timer;
  const names = { Attempt: 'Begin attempt', Reject: 'Before rollback', Restore: 'Rolled back',
    Keep: 'Changes kept', Cascade: 'Cascade', Commit: 'Committed', Delete: 'Delete', Clear: 'Clear' };
  const label = step => names[step.kind] || (step.depth ? 'Inside attempt' : 'Table change');
  const pause = () => {
    clearInterval(timer);
    timer = null;
    $('trace-play').textContent = 'Play';
  };
  function close() {
    pause();
    recording = null;
    panel.hidden = true;
    $('trace-line').hidden = true;
    $('trace-data').replaceChildren();
    $('trace-output').hidden = true;
    $('out').hidden = !printed;
  }
  function open(result) {
    recording = result;
    panel.hidden = false;
    const { steps, limit, shortened } = result;
    $('trace-only').checked = false;
    $('trace-data').scrollTop = 0;
    $('trace-output').hidden = !printed;
    $('trace-warning').textContent = limit || (shortened ? 'Long values are shortened. Only visible differences are highlighted.' : !steps.length ? 'No table changes or attempts to show. Choose “Trace a rollback” for an example.' : '');
    $('trace-warning').hidden = !$('trace-warning').textContent;
    $('trace-controls').hidden = !steps.length;
    if (!steps.length) return;
    slider.max = steps.length - 1;
    jump.replaceChildren(...steps.map((s, i) => new Option(
      (i + 1) + ' · ' + label(s) + ' · L' + s.line, i)));
    const start = steps.findIndex(s => s.kind === 'Attempt');
    seek(Math.max(0, start));
  }
  function seek(index) {
    const { steps, tables } = recording;
    cursor = Math.max(0, Math.min(index, steps.length - 1));
    const step = steps[cursor], { line, kind, depth, state } = step;
    if (cursor === steps.length - 1) pause();
    $('trace-back').disabled = cursor === 0;
    $('trace-next').disabled = cursor === steps.length - 1;
    $('trace-play').disabled = steps.length === 1;
    slider.value = jump.value = cursor;
    $('trace-count').textContent = (cursor + 1) + ' / ' + steps.length;
    $('trace-phase').textContent = label(step) + (depth ? ' · depth ' + depth : '');
    $('trace-phase').dataset.kind = kind;
    $('trace-code').textContent = 'L' + line + '  ' + (src.value.split('\n')[line - 1] || '').trim();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const row = 1.4375 * rem, y = rem + (line - 1) * row, editor = $('ed');
    $('trace-line').hidden = !line;
    $('trace-line').style.top = y + 'px';
    if (y < editor.scrollTop || y + row > editor.scrollTop + editor.clientHeight)
      editor.scrollTop = Math.max(0, y - editor.clientHeight / 3);

    $('trace-answer').hidden = step.answer === undefined;
    $('trace-answer').textContent = step.answer === undefined ? '' : 'Answer  ' + step.answer;
    const undo = kind === 'Restore', commit = kind === 'Commit';
    const prior = steps[undo || commit ? cursor - 1 : step.attempt ?? (cursor - 1)]?.state;
    $('trace-basis').textContent = commit ? 'Compared with before the commit' :
      undo ? 'Compared with before rollback' : depth ? 'Since this attempt began' : 'Since the previous step';
    // A link shows the name of its row, or else its table and number.
    const named = (cell, places) => cell.replace(/(\w+) #(\d+)/g, (plain, name, id) => {
      const t = tables.findIndex(x => x.name === name), title = tables[t]?.title;
      const row = title >= 0 && places.map(s => s?.[t].find(r => r.id === +id)).find(Boolean);
      return row ? row.cells[title].replace(/^"|"$/g, '') + ' #' + id : plain;
    });
    const html = tables.map((table, t) => {
      const rows = state[t], old = prior?.[t] || [], first = new Map(old.map(r => [r.id, r])), here = new Set(rows.map(r => r.id));
      const show = (v, j, places) => esc(table.fields[j].links ? named(v, places) : v);
      const body = [...rows.map(r => [r, first.get(r.id)]), ...old.filter(r => !here.has(r.id)).map(r => [undefined, r])]
        .sort((a, b) => (a[0] || a[1]).id - (b[0] || b[1]).id).map(([now, was]) => {
        const status = !now ? commit ? 'Gone' : 'Undone' : now.pending && !was?.pending ? 'Deleted' : !was ? 'New' :
          was.pending && !now.pending ? 'Restored' : now.cells.some((v, j) => v !== was.cells[j]) ? (undo ? 'Restored' : 'Changed') : '';
        if (!status && $('trace-only').checked) return '';
        const cells = (now || was).cells.map((v, j) => {
          const before = was?.cells[j];
          return now && was && before !== v
            ? '<td class="delta"><del>' + show(before, j, [prior, state]) + '</del> → ' + show(v, j, [state, prior]) + '</td>'
            : '<td' + (v.length > 20 ? ' class="long"' : '') + '>' + show(v, j, now ? [state, prior] : [prior, state]) + '</td>';
        });
        return '<tr data-status="' + status + '"><th scope="row">#' + (now || was).id +
          (status ? ' <small>' + (status === 'Deleted' && now.why ? 'Goes with ' + esc(named(now.why, [state])) : status) + '</small>' : '') + '</th>' + cells.join('') + '</tr>';
      }).join('');
      if (!body && $('trace-only').checked) return '';
      return '<div class="trace-table"><table><thead><tr><th><b>' + esc(table.name) + '</b> ' + rows.length +
        '</th>' + table.fields.map(f => '<th>' + esc(f.name) + '</th>').join('') +
        '</tr></thead><tbody>' + body + '</tbody></table></div>';
    }).join('');
    const data = $('trace-data');
    data.innerHTML = html || (tables.length ? 'No changed rows here.' : 'This program has no tables.');
    data.querySelectorAll('.trace-table').forEach(side);
    // Keep the first changed row in view without scrolling the entire page.
    const first = data.querySelector('tr[data-status]:not([data-status=""])');
    if (first) {
      const frame = data.getBoundingClientRect(), row = first.getBoundingClientRect();
      if (row.bottom > frame.bottom || row.top < frame.top) data.scrollTop += row.top - frame.top - 44;
    } else data.scrollTop = 0;
  }
  const move = i => { pause(); seek(i); };
  $('trace-back').onclick = () => move(cursor - 1);
  $('trace-next').onclick = () => move(cursor + 1);
  slider.oninput = () => move(+slider.value);
  jump.onchange = () => move(+jump.value);
  $('trace-only').onchange = () => seek(cursor);
  $('trace-play').onclick = () => {
    if (timer) return pause();
    if (cursor === recording.steps.length - 1) seek(0);
    $('trace-play').textContent = 'Pause';
    timer = setInterval(() => seek(cursor + 1), 1100);
  };
  const leave = () => {
    close();
    closed();
    $('debug').focus();
  };
  $('trace-close').onclick = leave;
  $('try').addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden && e.target !== src) leave();
  });
  return { open, close };
}
