import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine, next } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { Turn } from '../src/runtime.ts'
import { add, type Task } from '../src/model.ts'
import { finishInterruption } from '../src/lead.ts'

function fixture(
  ctx: TestContext,
  actions: (data: any) => any[] | Promise<any[]>,
) {
  const e = new Engine(mkdtempSync(resolve('../../work', 'management-')))
  e.s.projects.push({
    id: 'fixture',
    source: '',
    repo: '',
    rev: '',
    goal: 'test',
    check: '',
    management: {},
  })
  add(e.s, { kind: 'lead', owner: 'lead', stage: 'Done', title: 'plan' })
  const worker = (owner = 'maya') =>
    add(e.s, {
      kind: 'engineer',
      owner,
      title: 'test ' + owner,
      files: ['csv.js'],
    })
  const launched: string[] = []
  ctx.mock.method(e, 'execute', async (id: string) => {
    launched.push(id)
  })
  const calls: string[] = []
  ctx.mock.method(
    Turn.prototype,
    'structured',
    async (
      _: unknown,
      _dir: string,
      write: boolean,
      prompt: string,
      resume: string | undefined,
      update: Function,
    ) => {
      assert(!write)
      calls.push(resume || 'fresh')
      update({ thread: 'iris' })
      const data = JSON.parse(prompt.split('\n').at(-1)!)
      return {
        reply: 'ack',
        actions: (await actions(data)).map((a) => ({
          text: '',
          owner: '',
          task: '',
          files: [],
          depends: [],
          priority: 'P2',
          ...a,
        })),
      }
    },
  )
  const op = new Operator(e, async () => false)
  const message = (value: string) =>
    op.apply({
      key: crypto.randomUUID(),
      action: 'chat',
      project: 'fixture',
      id: 'lead',
      value,
    })
  const drain = async () => {
    for (let n = 0; n < 200 && e.chatTurns.size; n++) await delay(5)
    assert.equal(e.chatTurns.size, 0)
  }
  ctx.after(() => {
    e.db.close()
  })
  return { e, worker, launched, calls, drain, message }
}
const release = { action: 'startReady' }
test('only Iris grants dispatch, batches respect dependencies and keep her chosen owners', async (ctx) => {
  const { e, worker, launched, drain, calls } = fixture(ctx, ({ board }) =>
    board.some((t: Task) => t.stage === 'Running')
      ? []
      : [{ action: 'reassign', task: 'E2', owner: 'kai' }, release],
  )
  const a = worker(),
    b = worker('kai'),
    c = worker('zoe')
  c.deps = [a.id]
  assert(!next(e.s))
  e.dispatch()
  assert.deepEqual(launched, [])
  await drain()
  assert.deepEqual(launched.sort(), [a.id, b.id])
  assert.equal(a.owner, 'kai')
  assert.equal(c.stage, 'Ready')
  e.watch()
  await drain()
  assert.deepEqual(calls, ['fresh', 'iris'])
})
test('the same thread handles chat, live steering, a clean blocker and retry without approvals', async (ctx) => {
  const { e, worker, message, drain, calls } = fixture(
    ctx,
    ({ operatorMessage, board }) =>
      operatorMessage
        ? [{ action: 'steer', task: 'E2', text: 'Reproduce first' }]
        : board[0].stage === 'Stopped'
          ? [
              {
                action: 'retry',
                task: 'E2',
                owner: 'zoe',
                text: 'Use built-in fixtures',
              },
            ]
          : [],
  )
  const t = worker()
  t.stage = 'Running'
  t.runs.push({ start: Date.now(), gen: 0, id: 'run', messages: [] })
  const turn = new Turn()
  turn.turn = 'a'
  const sent: string[] = []
  turn.steer = async (text) => {
    sent.push(text)
  }
  e.active.set(t.id, turn)
  await message('steer E2')
  await drain()
  assert.match(sent[0], /Reproduce first/)
  assert.match(e.s.chats![0].reply!, /Sent to live turn/)
  e.active.delete(t.id)
  Object.assign(t.runs[0], { turn: 'a', end: Date.now(), outcome: 'blocked' })
  t.stage = 'Stopped'
  e.dispatch()
  await drain()
  assert.equal(t.owner, 'zoe')
  assert.equal(t.stage, 'Running')
  assert(t.input.includes('Use built-in fixtures'))
  assert(calls.slice(1).every((x) => x === 'iris'))
  assert.equal(e.s.commands.length, 0)
})
test('rejects bad scope, reviewer edits, cancellations and cycles without losing unrelated actions', async (ctx) => {
  const { e, worker, drain, message } = fixture(ctx, () => [
    { action: 'issue', text: 'Edit', owner: 'kai', files: ['secret'] },
    { action: 'steer', task: 'E5', text: 'accept' },
    { action: 'retry', task: 'E4', text: 'resume' },
    { action: 'dependencies', task: 'E2', depends: ['E3'] },
    { action: 'hold', task: 'E2', text: 'Wait for the decision' },
  ])
  worker()
  worker('zoe').deps = ['E2']
  const c = worker('kai')
  c.stage = 'Stopped'
  c.reason = 'Cancelled'
  add(e.s, { kind: 'check', owner: 'noah', title: 'verify', stage: 'Waiting' })
  await message('test')
  await drain()
  assert.equal(e.s.tasks.length, 5)
  assert.equal(e.s.tasks[1].hold, 'Wait for the decision')
  assert.deepEqual(e.s.tasks[1].deps, [])
  assert.equal(e.s.tasks[3].stage, 'Stopped')
  assert.deepEqual(e.s.tasks[4].input, [])
  assert.equal(e.s.chats![0].reply!.match(/Not applied/g)?.length, 4)
})
test('a pause or task generation change invalidates in-flight scheduling decisions', async (ctx) => {
  let unblock!: () => void
  const { e, worker, drain, launched } = fixture(ctx, async () => {
    await new Promise<void>((r) => (unblock = r))
    return [release]
  })
  const t = worker()
  e.dispatch()
  t.gen++
  e.s.paused = true
  unblock()
  await drain()
  assert(!launched.length)
  assert.equal(t.permit, undefined)
})
test('restart requires confirmed termination and preserves one assignment', async (ctx) => {
  const { e, worker, drain, message } = fixture(ctx, ({ operatorMessage }) =>
    operatorMessage
      ? [
          {
            action: 'restart',
            task: 'E2',
            owner: 'zoe',
            text: 'Restart with integrated state',
          },
        ]
      : [],
  )
  const t = worker()
  t.stage = 'Running'
  const run = { gen: t.gen, start: 1, id: 'a', messages: [] }
  t.runs.push(run)
  const turn = new Turn()
  turn.turn = 'x'
  e.active.set(t.id, turn)
  turn.interrupt = async () => turn.controller.abort()
  await message('restart')
  await drain()
  assert(turn.controller.signal.aborted)
  assert.equal(t.stage, 'Running')
  assert.equal(t.owner, 'maya')
  turn.terminal = true
  e.active.delete(t.id)
  finishInterruption(e.s, t, run, turn)
  assert.equal(t.owner, 'zoe')
  assert.equal(next(e.s), t)
  t.interrupt = { gen: t.gen, owner: 'kai', restart: true, text: 'again' }
  turn.terminal = false
  finishInterruption(e.s, t, run, turn)
  assert.match(t.reason, /Recovery required/)
  assert.equal(next(e.s), undefined)
})

test('a new board generation cannot inherit an older startReady command', async (ctx) => {
  let go!: () => void
  let passes = 0
  const { e, worker, launched, drain } = fixture(ctx, async () => {
    if (++passes === 1) {
      await new Promise<void>((resolve) => (go = resolve))
      return [release]
    }
    return [{ action: 'hold', task: 'E2', text: 'Consider updated assignment' }]
  })
  const t = worker()
  e.dispatch()
  t.gen++
  go()
  await drain()
  assert.equal(launched.length, 0)
  assert.equal(t.hold, 'Consider updated assignment')
  assert.equal(t.permit, undefined)
})

test('lead instructions and thread survive reopening the service', async (ctx) => {
  const { e, worker, message, drain } = fixture(ctx, ({ operatorMessage }) =>
    operatorMessage
      ? [{ action: 'remember', text: 'Run the local regression first' }]
      : [],
  )
  const t = worker()
  t.stage = 'Waiting'
  t.decision = {
    at: Date.now(),
    question: 'Format?',
    options: ['short', 'long'],
  }
  await message('Keep a team convention')
  await drain()
  const again = new Engine(e.root)
  try {
    const lead = again.s.projects[0].management!
    assert.equal(lead.thread, 'iris')
    assert.deepEqual(lead.context, ['Run the local regression first'])
    assert(!again.active.size)
    assert.equal(again.s.tasks[1].decision?.answer, undefined)
  } finally {
    again.db.close()
  }
})

test('verified follow-ups can be read-only and must not grant any new writable paths', async (ctx) => {
  const { e, worker, message, drain } = fixture(ctx, ({ operatorMessage }) =>
    operatorMessage
      ? [{ action: 'issue', owner: 'kai', text: 'Review the CSV output' }]
      : [],
  )
  worker().stage = 'Done'
  const check = add(e.s, {
    kind: 'check',
    owner: 'lead',
    title: 'Verify',
    stage: 'Review',
    hash: 'revision',
  })
  await message('Review again')
  await drain()
  const job = e.s.tasks.at(-1)!
  assert.equal(job.parent, check.id)
  assert.equal(job.repairBase, 'revision')
  assert.deepEqual(job.files, [])
  assert.equal(job.owner, 'kai')
  assert.equal(job.stage, 'Running')
  assert.equal(check.stage, 'Waiting')
  assert(!e.s.commands.length)
})

test('a stale steer cannot delay unrelated findings, including when the lead is busy', async (ctx) => {
  const { e, worker, launched, drain } = fixture(ctx, () => [])
  const manager = e.s.projects[0].management!
  manager.dispatchFindings = true
  manager.error = 'Worker made new progress'
  manager.retryAt = Date.now() + 15000
  const busy = new Turn()
  e.chatTurns.set('lead', busy)
  const a = worker(),
    b = worker('zoe'),
    c = worker('noah'),
    d = worker('kai')
  for (const t of [a, b, c, d]) t.origin = 'finding'
  b.deps = [a.id]
  c.hold = 'hold'
  d.pending = true
  e.s.paused = true
  e.dispatch()
  assert(!launched.length)
  e.s.paused = false
  e.dispatch()
  e.dispatch()
  assert.deepEqual(launched, [a.id])
  e.chatTurns.delete('lead')
  e.active.delete(a.id)
  a.stage = 'Done'
  e.dispatch()
  await drain()
  assert.deepEqual(launched, [a.id, b.id])
})
test('Iris can send idle engineers to different areas during review and avoid repeat scans', async (ctx) => {
  const { opportunities } = await import('../src/queue.ts')
  const { e, worker, drain } = fixture(ctx, ({ capacity }) =>
    capacity.available.map((area: any, i: number) => ({
      action: 'discover',
      task: area.id,
      owner: capacity.idle[i],
      text: 'Check missing interactions',
    })),
  )
  const p = e.s.projects[0]
  p.integration = 'head'
  const a = worker(),
    b = worker('kai')
  a.stage = b.stage = 'Done'
  b.files = ['date.js']
  const check = add(e.s, {
    kind: 'check',
    owner: 'lead',
    title: 'Verify',
    stage: 'Running',
  })
  e.dispatch()
  await drain()
  const scans = e.s.tasks.filter((t) => t.kind === 'audit')
  assert.equal(scans.length, 2)
  assert.equal(new Set(scans.map((t) => t.owner)).size, 2)
  assert(
    scans.every(
      (t) => t.stage === 'Running' && t.auditBase === 'head' && !t.files.length,
    ),
  )
  e.finish(
    check,
    {
      id: 'r',
      gen: 1,
      start: 1,
      messages: [],
      hash: 'head',
      results: 'ok',
      checksPassed: true,
    },
    {
      action: 'done',
      summary: 'verified',
      jobs: [],
      checks: [],
      options: [],
      question: '',
    },
  )
  assert.equal(check.stage, 'Waiting')
  for (const t of scans) t.stage = 'Done'
  assert.equal(opportunities(e.s).available.length, 0)
  add(e.s, {
    kind: 'integrate',
    owner: 'lead',
    title: 'Changed CSV',
    deps: [a.id],
    stage: 'Done',
  })
  assert.deepEqual(
    opportunities(e.s).available.map((t) => t.id),
    [a.id],
  )
})
test('lead can retry a completed launch timeout but cannot steer a verification or revive cancellations', async (ctx) => {
  const { e, drain, launched } = fixture(ctx, ({ board }) =>
    board
      .filter((t: any) => t.available.includes('retry'))
      .map((t: any) => ({
        action: 'retry',
        task: t.id,
        text: 'Recheck the same revision',
      })),
  )
  const timeout = 'browserType.launch: Timeout 15000ms exceeded.'
  for (const reason of [timeout, 'Cancelled']) {
    add(e.s, {
      kind: 'integrate',
      owner: 'lead',
      title: 'Merge',
      stage: 'Stopped',
      gen: 1,
      reason,
      runs: [
        {
          gen: 1,
          start: 1,
          end: 2,
          id: 'r',
          messages: [],
          error: timeout,
          base: 'b',
          hash: 'h',
        },
      ],
    })
  }
  e.dispatch()
  await drain()
  assert.deepEqual(launched, ['E2'])
})

test('an unrelated completion does not invalidate a new independent assignment', async (ctx) => {
  let done!: () => void
  const { e, worker, launched, drain } = fixture(ctx, async ({ board }) => {
    if (!board.some((x: Task) => x.id === 'E2' && x.stage === 'Running'))
      return []
    await new Promise<void>((r) => (done = r))
    return [
      {
        action: 'issue',
        owner: 'zoe',
        text: 'Verify empty CSV rows',
        files: ['csv.js'],
      },
    ]
  })
  const t = worker()
  t.stage = 'Running'
  e.dispatch()
  t.stage = 'Done'
  done()
  await drain()
  assert.equal(e.s.tasks.find((t) => t.owner === 'zoe')?.stage, 'Running')
  assert(launched.includes('E3'))
})

test('Iris dismisses a held duplicate by chat while retaining history and freeing review', async (ctx) => {
  const { e, worker, message, drain, launched } = fixture(
    ctx,
    ({ operatorMessage, board }) => {
      if (!operatorMessage) return []
      assert(
        board.find((t: Task) => t.id === 'E2').available.includes('dismiss'),
      )
      return [{ action: 'dismiss', task: 'E2', text: 'Duplicate of E3' }]
    },
  )
  const a = worker(),
    b = worker()
  b.stage = 'Done'
  const review = add(e.s, {
    kind: 'check',
    title: 'verify',
    owner: 'zoe',
    stage: 'Waiting',
    batch: [a.id],
    deps: [a.id, b.id],
  })
  a.parent = review.id
  a.stage = 'Stopped'
  a.hold = 'Preserve draft'
  a.runs = [
    {
      gen: a.gen,
      id: 'one',
      dir: 'isolated-draft',
      messages: ['history'],
      start: 1,
      end: 2,
      outcome: 'held',
    },
  ]
  await message('Dismiss E2 as a duplicate of E3')
  await drain()
  assert.equal(a.stage, 'Dismissed')
  assert.equal(a.runs[0].dir, 'isolated-draft')
  assert.equal(a.dismissed?.reason, 'Duplicate of E3')
  assert.deepEqual(review.batch, [])
  assert.deepEqual(review.deps, [b.id])
  assert.deepEqual(launched, [review.id])
  assert.match(e.s.chats!.at(-1)?.reply || '', /Dismissed E2/)
})
test('Iris creates a milestone and moves a queue item to it through the same chat', async (ctx) => {
  const { e, worker, message, drain } = fixture(ctx, ({ operatorMessage }) =>
    operatorMessage
      ? [
          {
            action: 'milestone',
            task: '',
            text: 'Export a report\nDownload a CSV',
            depends: ['E2'],
            files: ['csv.js'],
          },
        ]
      : [],
  )
  const t = worker()
  t.hold = 'later'
  await message('Create an export milestone and assign E2')
  await drain()
  assert.equal(t.milestone, 'M1')
  assert.equal(e.s.projects[0].milestones?.[0].summary, 'Download a CSV')
})

test('Iris can raise a worker’s starting effort without changing ownership', async (ctx) => {
  const { e, worker, drain } = fixture(ctx, () => [
    { action: 'start', task: 'E2', effort: 'xhigh' },
  ])
  const t = worker()
  e.dispatch()
  await drain()
  assert.equal(t.effort, 'xhigh')
  assert.equal(t.owner, 'maya')
  assert.equal(e.active.get(t.id)?.policy.effort, 'xhigh')
})
