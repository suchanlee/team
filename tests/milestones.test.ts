import test from 'node:test'
import assert from 'node:assert/strict'
import { add, initial, current, dashboard } from '../src/model.ts'
import {
  assignMilestones,
  milestones,
  setMilestone,
} from '../src/milestones.ts'
import { dismiss } from '../src/dismiss.ts'
import type { Engine } from '../src/engine.ts'
function fixture() {
  const s = initial()
  s.projects.push({
    id: 'p',
    source: '',
    rev: '',
    repo: '',
    goal: '',
    check: '',
    management: {},
  })
  const engine = {
    s,
    active: new Map(),
    consultations: new Map(),
  } as unknown as Engine
  const a = add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'Create documents',
    files: ['doc.js'],
  })
  const b = add(s, {
    kind: 'engineer',
    owner: 'kai',
    title: 'Search',
    files: ['search.js'],
  })
  assignMilestones(s)
  return { s, a, b, engine }
}
test('progress counts a writing issue once after integration and follows new findings', () => {
  const { s, a, b, engine } = fixture()
  a.stage = 'Done'
  const merge = add(s, {
    kind: 'integrate',
    owner: 'lead',
    title: 'merge',
    deps: [a.id],
    stage: 'Running',
  })
  add(s, { kind: 'unblock', owner: 'lead', title: 'investigate', parent: b.id })
  assert.deepEqual(
    milestones(s).map((m) => [m.total, m.delivered, m.active]),
    [
      [1, 0, 1],
      [1, 0, 0],
    ],
  )
  merge.stage = 'Done'
  assert.equal(milestones(s)[0].status, 'Delivered')
  const finding = add(s, {
    kind: 'engineer',
    owner: 'zoe',
    origin: 'finding',
    title: 'fix',
    files: ['doc.js'],
  })
  assignMilestones(s)
  assert.equal(finding.milestone, a.milestone)
  assert.equal(milestones(s)[0].total, 2)
  setMilestone(s, 'M2', 'Find documents', [finding.id], [])
  assert.equal(milestones(s)[1].total, 2)
  dismiss(engine, finding, 'duplicate', false, () => true)
  assert.equal(milestones(s)[1].total, 1)
  assert.equal(dashboard(s).state?.archive[0].id, finding.id)
  assert(!current(s).includes(finding))
})
test('dismissal protects holds, stale targets and gates, revokes a running lease and requires replanning dependents', () => {
  const { s, a, b, engine } = fixture()
  const child = add(s, {
    kind: 'helper',
    title: 'subtask',
    owner: 'maya',
    parent: a.id,
  })
  const gate = add(s, { kind: 'check', title: 'gate', owner: 'lead' })
  b.deps = [a.id]
  b.permit = b.gen
  a.stage = 'Running'
  let interrupted = false
  engine.active.set(a.id, {
    interrupt: () => {
      interrupted = true
    },
  } as any)
  child.operatorHold = true
  assert.throws(() => dismiss(engine, a, 'duplicate', true, () => true))
  assert.throws(() =>
    dismiss(engine, a, 'duplicate', false, (t) => t !== child),
  )
  assert.throws(() => dismiss(engine, gate, 'skip', false, () => true))
  assert.equal(a.stage, 'Running')
  dismiss(engine, a, 'duplicate', false, () => true)
  assert(interrupted)
  assert.equal(a.gen, 1)
  assert.equal(child.stage, 'Dismissed')
  assert(b.hold)
  assert.equal(b.permit, undefined)
  assert.equal(b.stage, 'Ready')
})

test('the planning turn groups distinct tasks under one shared outcome and supplies it to workers', async () => {
  const { plan } = await import('../src/engine.ts')
  const { brief } = await import('../src/runtime.ts')
  const s = initial()
  s.projects.push({
    id: 'p',
    source: '',
    rev: '',
    repo: '',
    goal: 'test',
    check: '',
    management: {},
  })
  const planner = add(s, { kind: 'lead', owner: 'lead', title: 'plan' })
  plan(
    s,
    planner,
    ['index', 'filter', 'write'].map((key) => ({
      key,
      owner: 'maya',
      title: key,
      files: [key + '.js'],
      depends: [],
      check: 'test',
      milestone: key === 'write' ? 'Create documents' : 'Find documents',
    })),
  )
  assert.deepEqual(
    milestones(s).map((m) => [m.title, m.total]),
    [
      ['Find documents', 2],
      ['Create documents', 1],
    ],
  )
  const t = s.tasks[1]
  const prompt = brief(s, t, { gen: 1, start: 0, id: 'r', messages: [] }, [])
  assert.match(prompt, /"milestone":"M1"/)
  assert.match(prompt, /Find documents/)
})

test('dashboard refreshes omit bulky evidence while the selected issue retains the complete record', async () => {
  const { compactSnapshot } = await import('../src/snapshot.ts')
  const { s, a, b } = fixture()
  a.runs.push({
    id: 'r',
    gen: 1,
    start: 1,
    results: 'PASS · node --test\nverbose',
    diff: 'large patch',
    messages: ['details', 'handoff'],
  })
  a.input = ['first', 'second']
  const full = dashboard(s)
  const small = compactSnapshot(full, b.id).state as typeof s
  assert.equal(small.tasks[0].runs[0].diff, undefined)
  assert.equal(small.tasks[0].runs[0].results, 'PASS · node --test')
  assert.deepEqual(small.tasks[0].runs[0].messages, ['handoff'])
  assert.deepEqual((compactSnapshot(full, a.id).state as typeof s).tasks[0], a)
  assert.equal(a.runs[0].diff, 'large patch')
  assert.deepEqual(compactSnapshot({ seq: 42 }), { seq: 42 })
})
