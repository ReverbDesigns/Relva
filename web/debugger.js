// Replay immutable snapshots. Moving the cursor never executes user code a second time.
function debuggerPanel() {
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
    const y = 16 + (line - 1) * 23, editor = $('ed');
    $('trace-line').hidden = !line;
    $('trace-line').style.top = y + 'px';
    if (y < editor.scrollTop || y + 23 > editor.scrollTop + editor.clientHeight)
      editor.scrollTop = Math.max(0, y - editor.clientHeight / 3);

    $('trace-answer').hidden = step.answer === undefined;
    $('trace-answer').textContent = step.answer === undefined ? '' : 'Answer  ' + step.answer;
    const undo = kind === 'Restore', commit = kind === 'Commit';
    const prior = steps[undo || commit ? cursor - 1 : step.attempt ?? (cursor - 1)]?.state;
    $('trace-basis').textContent = commit ? 'After compaction · rows renumbered' :
      undo ? 'Compared with before rollback' : depth ? 'Since this attempt began' : 'Since the previous step';
    const html = tables.map((table, t) => {
      const rows = state[t], before = prior?.[t] || [];
      // Commit preserves the order of survivors, but can change their row numbers.
      const old = commit ? before.filter(row => !row.pending) : before;
      const body = Array.from({ length: Math.max(rows.length, old.length) }, (_, i) => {
        const now = rows[i], was = old[i];
        const status = !now ? 'Undone' : now.pending && !was?.pending ? 'Pending' : !was ? 'New' :
          was.pending && !now.pending ? 'Restored' : now.cells.some((v, j) => v !== was.cells[j]) ? (undo ? 'Restored' : 'Changed') : '';
        if (!status && $('trace-only').checked) return '';
        const cells = (now || was).cells.map((v, j) => {
          const before = was?.cells[j];
          return now && was && before !== v
            ? '<td class="delta"><del>' + esc(before) + '</del> → ' + esc(v) + '</td>'
            : '<td>' + esc(v) + '</td>';
        });
        return '<tr data-status="' + status + '"><th scope="row">#' + (i + 1) +
          (status ? ' <small>' + status + '</small>' : '') + '</th>' + cells.join('') + '</tr>';
      }).join('');
      if (!body && $('trace-only').checked) return '';
      return '<div class="trace-table"><table><caption>' + esc(table.name) + ' <span>' + rows.length +
        '</span></caption><thead><tr><th>Row</th>' + table.fields.map(f => '<th>' + esc(f) + '</th>').join('') +
        '</tr></thead><tbody>' + body + '</tbody></table></div>';
    }).join('');
    const data = $('trace-data');
    data.innerHTML = html || (tables.length ? 'No changed rows here.' : 'This program has no tables.');
    // Keep the first changed row in view without scrolling the entire page.
    const first = data.querySelector('tr[data-status]:not([data-status=""])');
    if (first) {
      const frame = data.getBoundingClientRect(), row = first.getBoundingClientRect();
      if (row.bottom > frame.bottom || row.top < frame.top) data.scrollTop += row.top - frame.top - 84;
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
  $('trace-close').onclick = close;
  return { open, close };
}
