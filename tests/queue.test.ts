import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { add, initial, rank, type Priority } from '../src/model.ts'
import { Engine, plan, next } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { waitReason } from '../src/status.ts'
import { supervise } from '../src/monitor.ts'
import { enqueueIssue, invalidIssue } from '../src/queue.ts'
import { Turn } from '../src/runtime.ts'
import { project, sample } from '../src/git.ts'
const root = () => mkdtempSync(resolve('../../work', 'queue-test-'))
const job = (key: string, file: string, priority: Priority = 'P1') => ({
  key,
  title: key,
  owner: 'maya',
  check: 'Verify ' + key,
  files: [file],
  depends: [] as string[],
  priority,
})
function setup() {
  const dir = root()
  const s = initial(),
    p = project(dir, sample(dir), 'fixture')
  s.projects.push({
    ...p,
    id: 'P1',
    goal: 'Test',
    check: 'node --check csv.js',
  })
  const lead = add(s, {
    kind: 'lead',
    owner: 'lead',
    title: 'plan',
    stage: 'Done',
  })
  return { dir, s, p, lead }
}
test('priorities order independent same-file writers and respect prerequisites', () => {
  const { s, lead } = setup()
  plan(s, lead, [
    job('polish', 'csv.js', 'P3'),
    job('critical', 'csv.js', 'P0'),
    job('parallel', 'date.js'),
    { ...job('later', 'test.js', 'P0'), depends: ['critical'] },
  ])
  assert.equal(next(s)?.title, 'critical')
  next(s)!.stage = 'Running'
  assert.equal(next(s)?.title, 'parallel')
  next(s)!.stage = 'Running'
  assert.equal(next(s)?.title, 'polish')
  next(s)!.stage = 'Running'
  assert(!next(s))
  s.tasks[2].stage = 'Done'
  assert.equal(next(s)?.title, 'later')
})
test('existing project can reopen review, audit in parallel, discover, reconcile shared files and combine every branch', async (ctx) => {
  const { s, p, dir } = setup()
  const e = new Engine(dir)
  e.s = s
  s.paused = true
  for (const [owner, file] of [
    ['maya', 'csv.js'],
    ['kai', 'date.js'],
  ])
    add(s, {
      kind: 'engineer',
      owner,
      files: [file],
      title: file,
      hash: p.rev,
      stage: 'Done',
    })
  const check = add(s, {
    kind: 'check',
    owner: 'lead',
    stage: 'Review',
    title: 'Review',
    check: 'node --check csv.js',
    hash: p.rev,
  })
  let peak = 0
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (dir: string, write: boolean, prompt: string) => {
      const data = JSON.parse(prompt.split('\n').at(-1)!)
      peak = Math.max(peak, e.active.size)
      if (data.kind === 'audit')
        return {
          action: 'done',
          summary: 'Missing functionality',
          jobs:
            data.identity === 'maya'
              ? [job('low', 'csv.js', 'P3'), job('high', 'csv.js', 'P0')]
              : [job('other', 'date.js')],
        }
      if (data.kind === 'integrate') {
        const file = join(dir, 'csv.js')
        assert.match(readFileSync(file, 'utf8'), /<<<<<<< HEAD/)
        writeFileSync(
          file,
          readFileSync(join(p.source, 'csv.js'), 'utf8') + '// high\n// low\n',
        )
      } else if (write) {
        const file = join(dir, data.allowedFiles[0])
        writeFileSync(
          file,
          readFileSync(file, 'utf8') + '// ' + data.task + '\n',
        )
      }
      return { action: 'done', jobs: [], summary: 'Checked' }
    },
  )
  const op = new Operator(e, async () => true)
  await op.apply({
    action: 'audit',
    id: check.id,
    version: check.gen,
    project: 'P1',
    key: crypto.randomUUID(),
  })
  const parallel = e.active.size
  for (let i = 0; i < 400 && e.active.size; i++)
    await new Promise((r) => setTimeout(r, 25))
  assert.equal(e.active.size, 0)
  assert.equal(parallel, 3)
  assert(peak >= 3)
  assert.equal(
    check.stage,
    'Review',
    JSON.stringify(e.s.tasks.map((t) => [t.title, t.stage, t.reason])),
  )
  assert.equal(check.runs.length, 1)
  assert(
    s.tasks.some((t) => t.conflicts?.includes('csv.js') && t.stage === 'Done'),
  )
  const built = check.runs[0].dir!
  assert.match(readFileSync(join(built, 'csv.js'), 'utf8'), /high\n\/\/ low/)
  assert.match(readFileSync(join(built, 'date.js'), 'utf8'), /other/)
  assert.notEqual(check.hash, p.rev)
  e.db.close()
})
test('manual issues arriving during review invalidate acceptance and persist priority changes', async () => {
  const { s, dir, p, lead } = setup()
  const e = new Engine(dir)
  e.s = s
  s.paused = true
  const t = add(s, {
    kind: 'check',
    owner: 'lead',
    stage: 'Running',
    title: 'Review',
    hash: p.rev,
  })
  const issue = enqueueIssue(s, lead, job('new', 'csv.js'), true)
  assert.equal(issue.stage, 'Waiting')
  const op = new Operator(e, async () => true)
  await op.apply({
    action: 'priority',
    key: crypto.randomUUID(),
    id: issue.id,
    version: issue.gen,
    value: 'P0',
    project: 'P1',
  })
  assert.equal(rank(issue), 'P0')
  e.finish(
    t,
    {
      start: 1,
      gen: 1,
      id: 'x',
      messages: [],
      hash: p.rev,
      checksPassed: true,
      results: 'PASS',
    },
    {
      action: 'done',
      summary: 'Reviewed',
      jobs: [],
      checks: [],
      options: [],
      question: '',
    },
  )
  assert.equal(t.stage, 'Waiting')
  assert.equal(issue.stage, 'Ready')
  assert.equal(t.batch?.length, 1)
  assert.equal(enqueueIssue(s, lead, job('new', 'csv.js'), true), issue)
  e.db.close()
})
test('a single review can open a prioritized batch with parallel fixes and concurrent same-file writers', () => {
  const { s, dir, p } = setup()
  const e = new Engine(dir)
  e.s = s
  add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'A',
    files: ['csv.js'],
    stage: 'Done',
  })
  add(s, {
    kind: 'engineer',
    owner: 'kai',
    title: 'B',
    files: ['date.js'],
    stage: 'Done',
  })
  const t = add(s, {
    kind: 'check',
    owner: 'lead',
    title: 'Verify',
    stage: 'Running',
  })
  e.finish(
    t,
    {
      id: 'review',
      start: 1,
      gen: 1,
      hash: p.rev,
      results: 'PASS',
      checksPassed: true,
      messages: [],
    },
    {
      action: 'repair',
      summary: 'Three defects',
      checks: [],
      options: [],
      question: '',
      jobs: [
        job('later', 'csv.js', 'P3'),
        job('urgent', 'csv.js', 'P0'),
        job('other', 'date.js', 'P1'),
      ],
    },
  )
  assert.equal(t.batch?.length, 3)
  assert.equal(next(s)?.title, 'urgent')
  next(s)!.stage = 'Running'
  assert.equal(next(s)?.title, 'other')
  next(s)!.stage = 'Running'
  assert.equal(next(s)?.title, 'later')
  assert.equal(t.stage, 'Waiting')
  e.db.close()
})

test('steered operator work can recover a rejected review, merge and receive follow-up repairs on newly approved paths', async (ctx) => {
  const { s, dir, p, lead } = setup()
  const e = new Engine(dir)
  e.s = s
  s.projects[0].integration = p.rev
  const { git } = await import('../src/git.ts')
  git(p.repo, 'update-ref', 'refs/heads/team-integration', p.rev)
  const check = add(s, {
    kind: 'check',
    title: 'Combined verification',
    owner: 'lead',
    stage: 'Stopped',
    reason: invalidIssue,
    check: 'node --check csv.js',
    hash: 'old',
    gen: 2,
    runs: [
      {
        id: 'review',
        gen: 2,
        start: 1,
        end: 2,
        turn: 'turn',
        hash: p.rev,
        results: 'FAIL',
        messages: [],
        error: invalidIssue,
        supervised: true,
      },
    ],
  })
  const issue = enqueueIssue(
    s,
    lead,
    job('add storage', 'sqlite.js', 'P0'),
    true,
  )
  assert.match(waitReason(s, issue), /Waiting on E2 · Stopped/)
  assert.equal(next(s), undefined)
  const run = check.runs[0]
  run.end = undefined
  assert(!supervise(s))
  run.end = 2
  run.hash = 'wrong'
  assert(!supervise(s))
  run.hash = p.rev
  check.reason = 'Cancelled'
  assert(!supervise(s))
  check.reason = invalidIssue
  s.paused = true
  const op = new Operator(e, async () => true)
  for (const value of ['Keep history', 'Verify reload'])
    await op.apply({
      action: 'steer',
      id: issue.id,
      value,
      version: 0,
      key: crypto.randomUUID(),
      project: 'P1',
    })
  assert.equal(issue.stage, 'Waiting')
  const executed: string[] = []
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (cwd: string, write: boolean, prompt: string) => {
      const data = JSON.parse(prompt.split('\n').at(-1)!)
      executed.push(data.kind)
      if (write) {
        if (data.task === 'add storage')
          assert.deepEqual(data.instructions, ['Keep history', 'Verify reload'])
        writeFileSync(join(cwd, 'sqlite.js'), '// ' + data.task + '\n')
      } else if (data.kind === 'check' && executed.length === 2) {
        assert(
          data.verification.repairScope.some((x: any) =>
            x.files.includes('sqlite.js'),
          ),
        )
        assert(data.repairScope.some((x: any) => x[1].includes('sqlite.js')))
        return {
          action: 'repair',
          summary: 'Missing reload',
          jobs: [job('repair storage', 'sqlite.js')],
        }
      }
      return { action: 'done', summary: 'Checked', jobs: [] }
    },
  )
  await op.apply({
    action: 'pause',
    value: 'false',
    project: 'P1',
    key: crypto.randomUUID(),
  })
  for (let i = 0; i < 400 && e.active.size; i++)
    await new Promise((r) => setTimeout(r, 25))
  assert.equal(issue.repairBase, p.rev)
  assert.equal(issue.stage, 'Done')
  assert.deepEqual(executed, ['engineer', 'check', 'engineer', 'check'])
  assert.equal(check.stage, 'Review')
  assert.equal(check.runs.length, 3)
  assert.equal(
    readFileSync(join(check.runs.at(-1)!.dir!, 'sqlite.js'), 'utf8'),
    '// repair storage\n',
  )
  assert.throws(
    () => enqueueIssue(s, check, job('outside', 'unapproved.js')),
    /approved file scope/,
  )
  e.db.close()
})
