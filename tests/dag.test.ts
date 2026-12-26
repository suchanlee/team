import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layout, relations, trace, cardHeight, cardWidth } from '../src/dag.ts'
import { demo, type Task } from '../src/model.ts'

const base = demo().tasks[2]
const task = (id: string, fields: Partial<Task> = {}): Task => ({
  ...base,
  priority: 'P2',
  id,
  ...fields,
})

test('helpers and repairs flow to their parents, requested reviews flow from them', () => {
  const tasks = [
    task('P', { kind: 'lead', stage: 'Done' }),
    task('W', { stage: 'Waiting' }),
    task('H', { parent: 'W', kind: 'helper' }),
    task('R', { parent: 'W', kind: 'review', deps: ['W'] }),
    task('C', { kind: 'check', deps: ['W'] }),
    task('F', { parent: 'C', reportedBy: 'C', origin: 'finding' }),
  ]
  const g = layout(tasks, { all: true })
  assert.equal(g.cycle, false)
  assert.deepEqual(
    g.links.map((e) => [e.from, e.to, e.kind]),
    [
      ['H', 'W', 'requires'],
      ['W', 'R', 'requires'],
      ['W', 'C', 'requires'],
      ['F', 'C', 'requires'],
      ['P', 'W', 'source'],
    ],
  )
  assert.deepEqual(trace('H', g.links), new Set(['H', 'W', 'C', 'R']))
})

test('shared paths do not block and only actual merge conflicts are highlighted', () => {
  const a = task('A', { files: ['db'], stage: 'Running' }),
    b = task('B', { files: ['db'] })
  assert.deepEqual(relations([a, b]), [])
  const job = task('M', {
    kind: 'integrate',
    deps: ['A', 'B'],
    conflicts: ['db'],
  })
  assert.deepEqual(
    relations([a, b, job]).map((x) => x.kind),
    ['conflict', 'conflict'],
  )
})
test('the open view keeps sources and groups only equivalent tasks, without losing direct connections', () => {
  const tasks = [
    task('A', { kind: 'audit', stage: 'Done' }),
    task('R', {
      reportedBy: 'A',
      stage: 'Running',
      parent: 'C',
      files: ['db'],
    }),
    task('X', { deps: ['R'], reportedBy: 'A', parent: 'C', files: ['db'] }),
    task('Y', {
      deps: ['R'],
      reportedBy: 'A',
      parent: 'C',
      files: ['db'],
      priority: 'P0',
    }),
    task('Z', { stage: 'Done', parent: 'C' }),
    task('C', { kind: 'check', stage: 'Waiting' }),
  ]
  const g = layout(tasks)
  assert.equal(g.count, 5)
  assert.equal(g.nodes.length, 4)
  assert.deepEqual(
    g.nodes[2].items.map((t) => t.id),
    ['Y', 'X'],
  )
  assert.deepEqual(g.edges.map((e) => e.kind).sort(), [
    'requires',
    'requires',
    'source',
  ])
  assert(g.links.some((e) => e.from === 'R' && e.to === 'C'))
  assert.equal(layout(tasks, { all: true }).count, 6)
  assert.equal(layout(tasks, { unfold: ['Y'] }).nodes.length, 5)
  assert.equal(layout(tasks, { expanded: true }).nodes.length, 5)
  assert.deepEqual(
    layout(tasks, { focus: 'X' }).nodes.map((n) => n.items[0].id),
    ['A', 'R', 'X', 'C'],
  )
})

test('large expanded backlogs have forward edges, distinct positions and bounded cards', () => {
  const tasks = [
    task('start'),
    ...Array.from({ length: 300 }, (_, i) =>
      task('W' + i, { deps: ['start'], parent: 'end' }),
    ),
    task('end', { kind: 'check' }),
  ]
  for (const expanded of [true, false]) {
    const g = layout(tasks, { expanded })
    assert.equal(g.nodes.length, expanded ? 302 : 3)
    for (const e of g.edges)
      assert(g.groups.get(e.from)!.x + cardWidth < g.groups.get(e.to)!.x)
    for (const node of g.nodes) {
      assert(
        node.x >= 0 &&
          node.y >= 0 &&
          node.x + cardWidth <= g.width &&
          node.y + cardHeight <= g.height,
      )
      assert(
        !g.nodes.some(
          (n) =>
            n !== node && n.x === node.x && Math.abs(node.y - n.y) < cardHeight,
        ),
      )
    }
  }
})

test('cycles are surfaced with inspectable tasks, without fabricating an order', () => {
  const tasks = [task('A', { deps: ['B'] }), task('B', { deps: ['A'] })]
  const g = layout(tasks)
  assert(g.cycle)
  assert.equal(g.nodes.length, 2)
  assert.equal(g.edges.length, 0)
  assert.equal(trace('A', g.links).size, 2)
})
