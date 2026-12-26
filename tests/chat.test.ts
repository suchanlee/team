import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { add, type ChatMessage } from '../src/model.ts'
import { Engine } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { dispatchChats, notifyOperator, proposal } from '../src/chat.ts'
import { Turn } from '../src/runtime.ts'

const fixture = () =>
  new Engine(mkdtempSync(resolve('../../work', 'chat-test-')))
const send = (id: string, value: string) => ({
  key: crypto.randomUUID(),
  action: 'chat',
  id,
  value,
})
async function drain(e: Engine) {
  for (let i = 0; i < 100 && e.chatTurns.size; i++) await delay(5)
  assert.equal(e.chatTurns.size, 0)
}
test('Idle conversations queue in order, run concurrently, survive reopen and stay private', async (ctx) => {
  const e = fixture()
  const op = new Operator(e, async () => false)
  e.s.paused = true
  const calls: string[] = []
  ctx.mock.method(
    Turn.prototype,
    'structured',
    async (
      _: unknown,
      _dir: string,
      write: boolean,
      prompt: string,
      resume: string,
      update: Function,
    ) => {
      const { member, operatorMessage, prior } = JSON.parse(
        prompt.split('\n').at(-1)!,
      )
      assert.equal(write, false)
      assert(prior.every((x: ChatMessage) => x.member === member))
      calls.push(operatorMessage)
      update({ thread: resume || member + '-thread' })
      await delay(12)
      return { reply: 'reply ' + operatorMessage, actions: [] }
    },
  )
  const m = send('lead', 'one')
  await op.apply(m)
  await op.apply(m)
  await op.apply(send('lead', 'two'))
  await op.apply(send('kai', 'three'))
  assert.equal(e.chatTurns.size, 2)
  await drain(e)
  assert.deepEqual(calls, ['one', 'three', 'two'])
  assert(
    e.s.chats!.every(
      (x) => x.thread === x.member + '-thread' && x.reply === 'reply ' + x.text,
    ),
  )
  await op.apply({
    key: crypto.randomUUID(),
    action: 'read',
    id: 'lead',
    value: m.key,
  })
  assert(e.s.chats![0].read && !e.s.chats![1].read && !e.s.chats![2].read)
  assert(e.s.paused && !e.active.size)
  e.db.close()
  const again = new Engine(e.root)
  assert.deepEqual(again.s.chats, e.s.chats)
  again.db.close()
})
test('An interrupted message is identified and queued follow-ups are delivered after restart', async (ctx) => {
  const e = fixture()
  e.s.chats = ['old', 'next'].map((text, i) => ({
    key: crypto.randomUUID(),
    member: 'maya',
    text,
    project: '',
    at: 1,
    ...(i === 0 ? { started: 2 } : {}),
  }))
  e.save()
  e.db.close()
  const r = new Engine(e.root)
  ctx.mock.method(Turn.prototype, 'structured', async () => ({
    reply: 'online',
    actions: [],
  }))
  dispatchChats(r)
  await drain(r)
  assert.match(r.s.chats![0].error!, /restarted/)
  assert.equal(r.s.chats![1].reply, 'online')
  r.db.close()
})
test('Proposals preserve reviewer independence, member boundaries, confirmation, and task versions', async () => {
  const e = fixture(),
    s = e.s
  s.paused = true
  s.projects.push({
    id: 'p',
    goal: 'project',
    repo: '',
    source: '',
    rev: '',
    check: '',
  })
  add(s, { kind: 'lead', title: 'plan', owner: 'lead', stage: 'Done' })
  const t = add(s, { owner: 'maya', kind: 'engineer', title: 'work' })
  const check = add(s, {
    owner: 'lead',
    kind: 'check',
    title: 'Review',
    stage: 'Waiting',
  })
  const steer = {
    action: 'steer' as const,
    task: t.id,
    owner: '',
    text: 'Include empty rows.',
    priority: 'P1' as const,
    files: [],
  }
  assert(!proposal(s, 'kai', steer))
  assert(!proposal(s, 'lead', { ...steer, task: check.id }))
  const issue = {
    ...steer,
    action: 'issue' as const,
    owner: 'zoe',
    task: '',
    text: 'Verify exports.',
  }
  assert(!proposal(s, 'lead', { ...issue, files: ['../secret'] }))
  const proposal1 = proposal(s, 'lead', issue)!
  const proposal2 = proposal(s, 'maya', steer)!
  const priority = proposal(s, 'lead', { ...steer, action: 'priority' })!
  const reassign = proposal(s, 'lead', {
    ...steer,
    action: 'reassign',
    owner: 'kai',
  })!
  notifyOperator(s, t, 'Ready for input')
  s.chats![0].actions = [proposal1, proposal2, priority, reassign]
  const apply = (id: string) => ({
    action: 'apply',
    id,
    value: 'forged',
    key: crypto.randomUUID(),
    project: 'p',
  })
  await assert.rejects(
    new Operator(e, async () => false).apply(apply(proposal1.key)),
    /declined/,
  )
  assert.equal(s.tasks.length, 3)
  const op = new Operator(e, async () => true)
  await op.apply(apply(proposal1.key))
  await op.apply(apply(proposal1.key))
  assert.equal(s.tasks.length, 4)
  assert.equal(s.tasks[3].owner, 'zoe')
  assert.equal(s.tasks[3].title, issue.text)
  assert.equal(proposal1.applied, s.tasks[3].id)
  await op.apply(apply(proposal2.key))
  assert.deepEqual(t.input, [steer.text])
  assert.equal(proposal2.delivery, 'queued')
  await op.apply(apply(priority.key))
  assert.equal(t.priority, 'P1')
  await assert.rejects(op.apply(apply(reassign.key)), /State changed/)
  assert.equal(t.owner, 'maya')
  await assert.rejects(
    op.apply({ ...apply(reassign.key), project: 'new' }),
    /Unknown proposal/,
  )
  e.db.close()
})
