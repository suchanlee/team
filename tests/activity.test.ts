import test from 'node:test'
import assert from 'node:assert/strict'
import { activity, excerpt, progress } from '../src/activity.ts'
import { add, demo, initial, type Run } from '../src/model.ts'

function project() {
  const s = initial()
  s.projects.push({
    id: 'p',
    goal: 'Test',
    source: '',
    repo: '',
    rev: '',
    check: '',
  })
  return s
}
function turn(start: number, outcome?: string, body = ''): Run {
  return {
    id: String(start),
    gen: 1,
    start,
    outcome,
    end: outcome ? start + 1 : undefined,
    messages: body ? [body] : [],
  }
}
test('Keep the latest public report ahead of newer completions and omit tool output', () => {
  const s = project()
  const r = turn(1)
  r.report = 'I am checking'
  r.messages = [
    'Earlier plan',
    'I am checking both stores.',
    'Passed node --test',
    'Changed store.js',
  ]
  add(s, {
    owner: 'maya',
    kind: 'engineer',
    title: 'Save',
    stage: 'Running',
    runs: [r],
  })
  add(s, {
    owner: 'kai',
    kind: 'engineer',
    title: 'Undo',
    stage: 'Done',
    runs: [turn(10, 'done', 'Fixed undo.')],
  })
  assert.deepEqual(
    activity(s).map((p) => p.body),
    ['I am checking both stores.', 'Fixed undo.'],
  )
  assert.equal(progress(r), 'I am checking both stores.')
})
test('Recurring reviews retain their own results. A new review starts without a stale report', () => {
  const s = project()
  const r = turn(10)
  const t = add(s, {
    owner: 'lead',
    kind: 'check',
    title: 'Review',
    stage: 'Running',
    summary: 'Lost history.',
    runs: [turn(1, 'repair', 'Lost history.'), r],
  })
  assert.deepEqual(
    activity(s).map((p) => [p.status, p.body]),
    [
      ['Reviewing', ''],
      ['Found issues', 'Lost history.'],
    ],
  )
  t.stage = 'Review'
  t.summary = 'All passed.'
  t.runs[1] = turn(10, 'verified', t.summary)
  assert.deepEqual(
    activity(s).map((p) => [p.run?.id, p.body]),
    [
      ['10', 'All passed.'],
      ['1', 'Lost history.'],
    ],
  )
})
test('A clean merge updates the original handoff. Real conflict resolutions have their own message', () => {
  const s = project()
  const t = add(s, {
    owner: 'kai',
    kind: 'engineer',
    title: 'Save',
    stage: 'Done',
    runs: [turn(1, 'done', 'Fixed save.')],
  })
  const merge = add(s, {
    owner: 'lead',
    kind: 'integrate',
    title: 'Merge',
    deps: [t.id],
    stage: 'Running',
    runs: [turn(3)],
  })
  assert.deepEqual(
    activity(s).map((p) => p.status),
    ['Handed off'],
  )
  merge.stage = 'Done'
  merge.runs = [turn(3, 'integrated', 'Resolved file')]
  assert.deepEqual(
    activity(s).map((p) => p.status),
    ['Merged'],
  )
  merge.conflicts = ['store.js']
  merge.runs[0].thread = 'lead'
  merge.summary = 'Kept both edits.'
  assert.deepEqual(
    activity(s).map((p) => p.body),
    ['Kept both edits.', 'Fixed save.'],
  )
  merge.runs[0].checksPassed = false
  merge.runs[0].outcome = 'regression'
  assert(activity(s).every((p) => p.status === 'Checks failed'))
})
test('Blockers use agent explanations and exclude command output', () => {
  const s = project()
  const r = turn(1)
  Object.assign(r, {
    error: 'Command failed',
    blocker: 'Missing the fixture.',
    end: 2,
    messages: ['Exit 1 · cat data'],
  })
  add(s, {
    owner: 'kai',
    kind: 'engineer',
    title: 'Save',
    stage: 'Stopped',
    runs: [r],
  })
  assert.deepEqual(
    activity(s).map((p) => [p.status, p.body]),
    [['Blocked', 'Missing the fixture.']],
  )
})
test('Questions preserve the operator reply after work resumes', () => {
  const s = project()
  const t = add(s, {
    owner: 'zoe',
    kind: 'engineer',
    title: 'Export',
    stage: 'Waiting',
    runs: [turn(1, 'ask', 'Need input.')],
    decision: { question: 'Format?', options: ['CSV', 'JSON'], at: 2 },
  })
  assert.equal(activity(s)[0].status, 'Needs you')
  t.decision!.answer = 'CSV'
  t.decision!.answered = 5
  t.stage = 'Running'
  t.runs.push(turn(6))
  assert.deepEqual(
    activity(s).map((p) => [p.at, p.status, p.body]),
    [
      [6, 'Working', ''],
      [5, 'Answered', 'Format? You replied “CSV”'],
    ],
  )
  assert.equal(
    activity(demo()).filter((p) => p.status === 'Needs you').length,
    2,
  )
})
test('Long reports stop at a complete sentence when possible', () => {
  const sentence =
    'I fixed recovery for concurrent edits and verified both versions survive a reload.'
  assert.equal(excerpt('**' + sentence + '**\n' + 'more '.repeat(80)), sentence)
  assert(excerpt('word '.repeat(100)).length <= 220)
})
