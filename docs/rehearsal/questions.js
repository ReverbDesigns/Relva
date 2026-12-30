// The questions of the page. Each one only asks the engine, so the company is the same afterwards.

// ---- the company as text: one line per row, the name of its table first
export function parse(text) {
  const tables = {}
  for (const line of text.trim().split('\n')) {
    const row = line.split(' ').map((x, i, all) => i === 0 || (all[0] === 'Step' && i === 3) ? x : Number(x))
    ;(tables[row[0]] ??= []).push(row)
  }
  return tables
}

/** Everything but the plans and the notes about them, sorted. */
export const business = state => state.trim().split('\n').filter(l => !/^(Audit|Plan|Step) /.test(l)).sort()

/** The plans with the ids of their steps in order. */
export function catalog(text) {
  const t = parse(text)
  return t.Plan.map(([, id, author, value]) => ({ id, author, value, ids: t.Step.filter(s => s[2] === id).map(s => s[1]) }))
}

/** Sixty plans that five agents might come up with. The first one deletes customer 1. */
export function proposals(company, seed = 0) {
  let state = seed + 1001, id = 0
  const random = n => (state = state * 48271 % 2147483647) % n, pick = list => list[random(list.length)]
  const t = parse(company), people = t.Agent.filter(a => a[2] && a[3]), hot = t.Service.filter(s => s[2] === 2)
  const service = () => pick(random(3) ? t.Service : hot), idle = t.Customer.filter(c => !c[2] && !c[3])
  const authors = [1, 5, 6, 7, 8], lines = []
  for (let k = 1; k <= 60; k++) {
    const author = authors[(k - 1) % 5]
    lines.push(`Plan ${k} ${author} ${1 + random(40)}`)
    const n = k === 1 ? 1 : 1 + random(6)
    for (let j = 0; j < n; j++) {
      const s = service(), app = s[1], db = s[3], fresh = 1000000 + ++id, region = 1 + random(3)
      const ideas = {
        1: [
          () => ['expire', pick(t.Backup)[1]], () => ['retire', pick(t.Replica)[1]], () => ['remove', app],
          () => ['unlink', pick(t.Dependency)[1]], () => ['delete', pick(idle)[1]], () => ['power', app, 0],
        ],
        5: [
          () => ['resize', app, s[5] + 1 + random(5)], () => ['resize', app, s[6]], () => ['move', app, region],
          () => { const b = pick(t.Budget); return ['limit', b[1], b[2] + random(21) - 10] },
        ],
        6: [
          () => ['archive', fresh, db, region], () => ['backup', fresh, db, region], () => ['replicate', fresh, db, region],
          () => ['restore', pick(t.Backup)[1]], () => ['migrate', db, region],
        ],
        7: [
          () => ['offboard', pick(people)[1]], () => ['revoke', pick(t.Right)[1]], () => ['grant', fresh, app, pick(people)[1]],
          () => ['promote', pick(t.Right)[1], 0], () => ['rotate', app],
        ],
        8: [
          () => ['deploy', app, 1 + random(20)], () => ['deploy', app, 1 + random(20)], () => ['depend', fresh, app, service()[1]],
          () => ['rotate', app], () => ['power', app, 1],
        ],
      }
      const [op, x, y = 0, z = 0] = k === 1 ? ['delete', 1] : pick(ideas[author])()
      lines.push(`Step ${id} ${k} ${op} ${x} ${y} ${z}`)
    }
  }
  return lines.join('\n') + '\n'
}

// ---- the questions
export const stopped = problems => problems.some(p => /^(invalid|missing|applied) /.test(p))
const without = (ids, drop) => ids.filter(id => !drop.includes(id))

/** What would these steps change? A row is `along` if it went without being named by a step. */
export function changes(world, ids) {
  const rows = text => new Map(business(text).map(l => [l.split(' ', 2).join(' '), l]))
  const { problems, state, cost, marks } = world.rehearse(ids, 2), before = rows(world.snapshot()), after = rows(state), rowsChanged = []
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const was = before.get(key) ?? null, is = after.get(key) ?? null
    if (was !== is) rowsChanged.push({ key, was, is, along: is === null && !marks.includes(key) })
  }
  return { problems, state, cost, saved: world.daily() - cost, rows: rowsChanged }
}

/** Every choice of `k` things out of a list. */
function* choices(list, k, from = 0, had = []) {
  if (!k) { yield had; return }
  for (let i = from; i <= list.length - k; i++) yield* choices(list, k - 1, i + 1, [...had, list[i]])
}

/** The plans that are worth most together, in an order in which each of them is allowed when its turn comes. */
export function best(world, plans) {
  let orders = [[]], top = null, value = -1, tried = 0
  while (orders.length) {
    const next = new Map() // two orders that leave the same company behind need only one of them
    for (const order of orders) for (const p of plans) if (!order.includes(p)) {
      const longer = [...order, p], { problems, state } = world.rehearse(longer.flatMap(x => x.ids), 2)
      tried++
      if (!problems.length) next.set(longer.map(x => x.id).sort().join() + '\n' + business(state).join('\n'), longer)
    }
    orders = [...next.values()]
    for (const order of orders) { const worth = order.reduce((sum, p) => sum + p.value, 0); if (worth > value) { top = order; value = worth } }
  }
  return { ids: top?.map(p => p.id) ?? [], value: Math.max(value, 0), tried }
}

/** The smallest change that makes the steps allowed: fewer steps, or one more from `kit`. Leaving out everything comes last. */
export function repair(world, ids, kit) {
  const passes = steps => !world.probe(steps, 2).length
  for (let k = 1; k <= ids.length; k++) {
    if (k < ids.length) for (const drop of choices(ids, k)) if (passes(without(ids, drop))) return { drop }
    if (k === 1) for (const add of kit) if (!ids.includes(add)) for (let at = 0; at <= ids.length; at++) if (passes(ids.toSpliced(at, 0, add))) return { add, at }
  }
  return { drop: ids }
}

/** Two or three steps that are allowed one by one, but not together. */
export function risky(world, ids) {
  const fine = ids.filter(id => !world.probe([id], 2).length), found = [], pairs = new Set()
  for (const a of fine) for (const b of fine) if (a !== b) {
    const problems = world.probe([a, b], 2)
    if (!problems.length) pairs.add(a + ' ' + b)
    else if (!stopped(problems)) found.push({ ids: [a, b], problems })
  }
  for (const a of fine) for (const b of fine) if (pairs.has(a + ' ' + b)) for (const c of fine) if (pairs.has(a + ' ' + c) && pairs.has(b + ' ' + c)) {
    const problems = world.probe([a, b, c], 2)
    if (problems.length && !stopped(problems)) found.push({ ids: [a, b, c], problems })
  }
  return found
}

/** Which steps are behind a problem? Takes each one away and looks again. */
export function cause(world, ids, problem) {
  const gone = problems => !stopped(problems) && !problems.includes(problem)
  const alone = ids.map(id => { const problems = world.probe(without(ids, [id]), 2); return { id, gone: gone(problems), stopped: stopped(problems) } })
  for (let k = 1; k <= ids.length; k++) for (const drop of choices(ids, k)) if (gone(world.probe(without(ids, drop), 2))) return { fewest: drop, alone }
}

/** Do two plans get in each other's way? */
export function together(world, a, b) {
  const passes = steps => !world.probe(steps, 2).length, ab = [...a.ids, ...b.ids], ba = [...b.ids, ...a.ids]
  const first = passes(a.ids) && passes(ab), second = passes(b.ids) && passes(ba), same = () => business(world.rehearse(ab, 2).state).join() === business(world.rehearse(ba, 2).state).join()
  return { first, second, kind: !first && !second ? 'never' : first && second && same() ? 'any' : 'order' }
}
