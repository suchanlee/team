import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, add, type Run } from '../src/model.ts'
import {
  taskPolicy,
  assignmentPolicy,
  messagePolicy,
  model,
  observeChild,
  type Execution,
} from '../src/reasoning.ts'
import { Turn } from '../src/runtime.ts'

function example() {
  const s = initial()
  s.projects.push({
    id: 'P1',
    repo: '',
    source: '',
    rev: '',
    goal: 'Example',
    check: '',
  })
  return add(s, {
    owner: 'maya',
    kind: 'engineer',
    title: 'Button alignment',
    files: ['a.css'],
    priority: 'P2',
  })
}
test('effort follows responsibility, complexity, assigned floors and consecutive failures', () => {
  const t = example()
  assert.equal(taskPolicy(t).effort, 'medium')
  assert.equal(taskPolicy({ ...t, files: [] }).effort, 'low')
  assert.equal(
    taskPolicy({ ...t, title: 'Fix concurrent changes' }).effort,
    'high',
  )
  assert.equal(taskPolicy({ ...t, kind: 'audit' }).effort, 'high')
  assert.equal(taskPolicy({ ...t, kind: 'lead' }).effort, 'xhigh')
  assert.equal(
    taskPolicy({ ...t, kind: 'check', effort: 'low' }).effort,
    'xhigh',
  )
  assert.equal(taskPolicy(t, 'conflict', ['a.test.js']).effort, 'medium')
  assert.equal(taskPolicy(t, 'conflict', ['store.ts']).effort, 'high')
  assert.equal(taskPolicy(t, 'repair').effort, 'high')
  assert.equal(taskPolicy({ ...t, effort: 'xhigh' }).effort, 'xhigh')
  const bad: Run = {
    gen: 1,
    id: 'r1',
    messages: [],
    start: 1,
    end: 2,
    error: 'failed',
  }
  t.runs.push(bad)
  assert.equal(taskPolicy(t).effort, 'high')
  t.runs.push({ ...bad, id: 'r2' })
  assert.equal(taskPolicy(t).effort, 'max')
  t.runs.push({ ...bad, id: 'r3', error: undefined, outcome: 'done' })
  assert.equal(taskPolicy(t).effort, 'medium')
  assert.equal(messagePolicy('What is the status?', true).effort, 'low')
  assert.equal(
    messagePolicy('Design a new storage architecture', true).effort,
    'xhigh',
  )
  assert.equal(messagePolicy(undefined, true).effort, 'high')
})
test('native helper metadata survives follow-up, interruption and closure with no prompt leakage', () => {
  const x: Execution = { model, effort: 'high', steps: [], children: [] }
  const notice = (kind: string) =>
    observeChild(x, {
      type: 'subAgentActivity',
      kind,
      agentThreadId: 'C',
      agentPath: '/root/test',
      ...(kind === 'started' ? { model, reasoningEffort: 'medium' } : {}),
      prompt: 'private',
    })
  notice('started')
  notice('completed')
  notice('interacted')
  assert.equal(x.children[0].state, 'running')
  notice('interrupted')
  assert.equal(x.children[0].state, 'interrupted')
  observeChild(x, {
    type: 'collabAgentToolCall',
    tool: 'closeAgent',
    receiverThreadIds: ['C'],
    agentsStates: { C: { message: 'private' } },
  })
  assert.equal(x.children[0].state, 'closed')
  assert.equal(x.children[0].effort, 'medium')
  assert.equal(x.children.length, 1)
  assert(!JSON.stringify(x).includes('private'))
})
test('self escalation continues the original thread and cannot turn into unbounded escalation', async (ctx) => {
  const turn = new Turn()
  const attempts: string[] = []
  ctx.mock.method(
    turn,
    'structured',
    async (
      _: unknown,
      _dir: string,
      _write: boolean,
      _prompt: string,
      resume?: string,
    ) => {
      if (attempts.length) assert.equal(resume, 'same')
      turn.thread = 'same'
      attempts.push(turn.policy.effort)
      return { action: 'escalate', summary: 'Complexity discovered' }
    },
  )
  await assert.rejects(
    turn.run('.', false, 'test', undefined, () => {}),
    /No higher effort/,
  )
  assert.deepEqual(attempts, ['medium', 'high', 'xhigh', 'max'])
})

test('an integrated checkout does not turn ordinary audit findings into regression repairs', () => {
  const s = initial()
  const source = { ...example(), id: 'E8', kind: 'audit' as const }
  s.tasks.push(source)
  const t = {
    ...example(),
    repairBase: 'abc',
    origin: 'finding' as const,
    reportedBy: 'E8',
  }
  assert.equal(assignmentPolicy(s, t).effort, 'medium')
  assert.equal(
    assignmentPolicy(s, { ...t, title: 'Fix concurrent edits' }).effort,
    'high',
  )
  assert.equal(assignmentPolicy(s, { ...t, files: [] }).effort, 'low')
  s.tasks[0].kind = 'check'
  assert.equal(assignmentPolicy(s, t).effort, 'high')
  assert.equal(
    assignmentPolicy(s, { ...t, origin: 'operator' }).effort,
    'medium',
  )
})
