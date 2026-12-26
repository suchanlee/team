import { Engine } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { project, sample } from '../src/git.ts'
import { add, type ChatMessage } from '../src/model.ts'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
const root = mkdtempSync(resolve('../../work', 'chat-live-'))
console.log(root)
let e = new Engine(root)
let op = new Operator(e, async () => true)
async function wait(f: () => unknown) {
  const start = Date.now()
  while (!f()) {
    if (Date.now() - start > 180000) throw Error('Timeout')
    await delay(150)
  }
}
async function send(id: string, value: string) {
  const key = crypto.randomUUID()
  await op.apply({
    action: 'chat',
    id,
    value,
    key,
    project: e.s.projects.at(-1)?.id || '',
  })
  const m = () => e.s.chats!.find((x) => x.key === key)!
  await wait(() => m()?.end)
  console.log(id, m().reply?.slice(0, 180), m().actions, m().error)
  assert(!m().error && m().thread && m().reply)
  return m()
}
async function apply(m: ChatMessage, action: string) {
  const a = m.actions?.find((a) => a.action === action)
  assert(a)
  await op.apply({
    action: 'apply',
    id: a.key,
    key: crypto.randomUUID(),
    project: 'P1',
  })
  assert(a.applied)
  return a.applied
}
const first = await send(
  'lead',
  'Remember the label fern-73 for our next exchange. Acknowledge in five words.',
)
e.db.close()
e = new Engine(root)
op = new Operator(e, async () => true)
const again = await send('lead', 'What was the exact label I gave you?')
assert.equal(again.thread, first.thread)
assert.match(again.reply!, /fern-73/i)
const p = project(root, sample(root), 'P1')
e.s.projects.push({
  ...p,
  id: 'P1',
  goal: 'Investigate the CSV stub. Read-only investigation only.',
  check: 'node --check csv.js',
})
e.s.paused = true
add(e.s, {
  kind: 'lead',
  owner: 'lead',
  stage: 'Done',
  title: 'Plan investigation',
})
e.save()
const [delegation, question] = await Promise.all([
  send(
    'lead',
    'Delegate one P1 read-only issue to Maya to inspect csv.js. Ask Maya to run sleep 35 before reporting the exported function behavior to allow time for live steering. No edits.',
  ),
  send('kai', 'What is the current objective? Do you have a task?'),
])
assert.notEqual(question.thread, delegation.thread)
assert.equal(question.actions?.length, 0)
assert.equal(e.s.tasks.length, 1)
const id = await apply(delegation, 'issue')
const job = e.s.tasks.find((x) => x.id === id)!
assert.equal(job.owner, 'maya')
assert.equal(job.stage, 'Ready')
console.log('DELEGATED', id)
await op.apply({
  action: 'pause',
  value: 'false',
  key: crypto.randomUUID(),
  project: 'P1',
})
await wait(() => e.active.get(id)?.turn)
const steer = await send(
  'maya',
  'Steer ' +
    id +
    ' now. Include the exact text HARBOR-915 in your final task summary. Propose a steer action for that running task.',
)
assert.notEqual(job.runs[0].thread, steer.thread)
await apply(steer, 'steer')
assert(job.input.some((x) => x.includes('HARBOR-915')))
await wait(() => job.stage === 'Done' || job.stage === 'Stopped')
console.log(job.stage, job.summary)
assert.equal(job.stage, 'Done')
assert.match(job.summary, /HARBOR-915/)
assert(
  e.s.chats?.some(
    (x) =>
      x.task === id && x.member === 'maya' && x.reply?.includes('HARBOR-915'),
  ),
)
await wait(() => !e.active.size)
console.log(
  'LIVE CHAT PASS',
  e.s.tasks.map((t) => [t.id, t.stage]),
)
e.db.close()
