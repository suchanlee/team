import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../src/engine.ts'
import { git, verify, sample, project } from '../src/git.ts'
import { add } from '../src/model.ts'
import { Turn } from '../src/runtime.ts'
import { invalidIssue } from '../src/queue.ts'

const temp = () => mkdtempSync(resolve('../../work', 'recovery-'))
function fixture() {
  const e = new Engine(temp())
  const p = project(e.root, sample(e.root), 'fixture')
  e.s.projects.push({
    ...p,
    id: 'P',
    goal: 'Repair the export',
    check: 'node --check csv.js',
    integration: p.rev,
  })
  git(p.repo, 'update-ref', 'refs/heads/team-integration', p.rev)
  return { e, p }
}
test('permission recovery runs the same SQLite test in a disposable copy and protects the integrated revision', async () => {
  const { e, p } = fixture()
  const code = `
 const fs=require('node:fs'),assert=require('node:assert/strict')
 const {DatabaseSync}=require('node:sqlite')
 const root=fs.mkdtempSync('./store-')
 const file=root+'/state.sqlite'
 console.log('scratch=' + process.cwd())
 const db=new DatabaseSync(file)
 db.exec("create table test(v); insert into test values(17)")
 db.close()
 const reopened=new DatabaseSync(file)
 assert.equal(reopened.prepare('select v from test').get().v,17)
 reopened.close()
 assert.throws(()=>fs.appendFileSync(${JSON.stringify(join(p.repo, 'csv.js'))},'oops'),/EPERM|EACCES/)
 `
  const run = async (extra: string) => {
    writeFileSync(join(p.repo, 'db.test.js'), code + extra)
    git(p.repo, 'add', 'db.test.js')
    git(p.repo, 'commit', '-qm', 'db test')
    return verify(p.repo, 'node --test db.test.js')
  }
  const passed = await run('')
  assert(passed.passed, passed.results)
  assert.match(passed.results, /PASS .*isolated retry/)
  const copy = passed.results.match(/scratch=([^\n]+)/)![1]
  assert.notEqual(copy, p.repo)
  assert(!existsSync(copy))
  const red = await run("assert.fail('real regression')")
  assert(!red.passed)
  assert.match(red.results, /real regression/)
  const modified = await run("fs.writeFileSync('csv.js','changed')")
  assert(!modified.passed)
  assert.match(modified.results, /modified tracked files/)
  assert.equal(git(p.repo, 'status', '--porcelain'), '')
  assert.equal(
    readFileSync(join(p.repo, 'csv.js'), 'utf8'),
    "module.exports = rows => ''\n",
  )
  e.db.close()
})
test('lead corrects a rejected batch without an operator, dispatches a fix, and requires a fresh review', async (ctx) => {
  const { e, p } = fixture()
  const s = e.s
  add(s, {
    owner: 'maya',
    kind: 'engineer',
    stage: 'Done',
    files: ['csv.js'],
    title: 'export',
    hash: p.rev,
  })
  const check = add(s, {
    owner: 'lead',
    kind: 'check',
    title: 'Verify',
    check: 'node --check csv.js',
  })
  let reviews = 0
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (
      dir: string,
      write: boolean,
      prompt: string,
      _: unknown,
      update: Function,
    ) => {
      update({ turn: 'completed' })
      const data = JSON.parse(prompt.split('\n').at(-1)!)
      const job = {
        key: 'fix',
        owner: 'maya',
        title: 'Fix export',
        check: 'Return rows',
        depends: [],
        files: ['csv.js'],
      }
      if (data.kind === 'check' && ++reviews === 1)
        return {
          action: 'repair',
          jobs: [{ ...job, files: ['outside.js'] }],
          summary: 'Use corrected scope',
        }
      if (data.kind === 'unblock') {
        assert(!write)
        assert(prompt.includes('outside.js') && prompt.includes(invalidIssue))
        return { action: 'repair', summary: 'Use csv.js instead', jobs: [job] }
      }
      if (write)
        writeFileSync(join(dir, 'csv.js'), 'module.exports = rows => rows\n')
      return { action: 'done', summary: 'Verified', jobs: [] }
    },
  )
  e.dispatch()
  for (let i = 0; i < 400 && e.active.size; i++) await delay(25)
  const live = e.s.tasks.find((t) => t.id === check.id)!
  assert.equal(
    live.stage,
    'Review',
    JSON.stringify(e.s.tasks.map((t) => [t.id, t.stage, t.reason])),
  )
  assert.equal(live.runs.length, 2)
  assert(live.runs[1].checksPassed)
  assert.equal(e.s.tasks.filter((t) => t.kind === 'unblock').length, 1)
  assert(!e.s.tasks.some((t) => t.files.includes('outside.js')))
  assert(!e.s.commands.length)
  assert.notEqual(live.hash, p.rev)
  e.db.close()
})
test('watchdog reconciles missed handoffs and keeps pending decisions and paused work on hold', async (ctx) => {
  const { e } = fixture()
  const parent = add(e.s, {
    owner: 'maya',
    kind: 'engineer',
    title: 'export',
    stage: 'Waiting',
    decision: { at: 1, question: 'delimiter?', options: ['a', 'b'] },
  })
  add(e.s, {
    owner: 'maya',
    kind: 'helper',
    title: 'inspect',
    parent: parent.id,
    stage: 'Done',
    summary: 'checked',
  })
  ctx.mock.method(Turn.prototype, 'run', async () => ({
    action: 'done',
    summary: 'done',
    jobs: [],
  }))
  e.watch()
  assert.equal(e.active.size, 0)
  e.s.paused = true
  parent.decision!.answer = 'a'
  e.watch()
  assert.equal(e.active.size, 0)
  e.s.paused = false
  e.watch()
  assert.equal(parent.stage, 'Running')
  assert(parent.input.includes('inspect · checked'))
  for (let i = 0; i < 400 && e.active.size; i++) await delay(25)
  assert.equal(parent.stage, 'Done')
  e.db.close()
})
test('continued silence gets one independent lead investigation, keeping the original turn', async (ctx) => {
  const { e, p } = fixture()
  const t = add(e.s, {
    owner: 'maya',
    kind: 'engineer',
    files: ['csv.js'],
    title: 'export',
    stage: 'Running',
    gen: 1,
  })
  const r = {
    id: 'r',
    start: 1,
    dir: p.repo,
    thread: 'a',
    turn: 'b',
    gen: 1,
    messages: [],
    activityAt: 1,
  }
  t.runs = [r]
  const worker = new Turn()
  worker.turn = 'b'
  const messages: string[] = []
  worker.steer = async (msg) => {
    messages.push(msg)
  }
  e.active.set(t.id, worker)
  let consults = 0
  ctx.mock.method(Turn.prototype, 'run', async (_: string, write: boolean) => {
    assert(!write)
    consults++
    return { action: 'done', summary: 'Check the local export fixture.' }
  })
  e.watch(181000)
  e.watch(365000)
  await delay(10)
  e.watch(550000)
  assert.equal(consults, 1)
  assert(messages.some((x) => x.includes('local export fixture')))
  assert.equal(e.active.get(t.id), worker)
  assert.equal(t.runs.length, 1)
  r.activityAt = 560000
  e.watch(750000)
  e.watch(940000)
  r.activityAt = 940001
  await delay(10)
  assert.equal(consults, 2)
  assert.equal(
    messages.filter((x) => x.includes('local export fixture')).length,
    1,
  )
  e.db.close()
})

test('watchdog reports a dependency deadlock once and never skips prerequisites', () => {
  const { e } = fixture()
  add(e.s, { kind: 'engineer', title: 'a', owner: 'maya', deps: ['E2'] })
  add(e.s, { kind: 'engineer', title: 'b', owner: 'kai', deps: ['E1'] })
  e.watch()
  e.watch()
  assert.match(e.s.projects[0].stall!, /E1 waits on E2/)
  assert.equal(e.s.chats?.length, 1)
  assert(!e.active.size)
  e.db.close()
})

test('lead gets validation feedback and replans a dependency cycle before dispatch', async (ctx) => {
  const { e } = fixture()
  add(e.s, { kind: 'lead', owner: 'lead', title: 'Plan' })
  let plans = 0
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (_: string, write: boolean, prompt: string) => {
      const data = JSON.parse(prompt.split('\n').at(-1)!)
      if (data.kind === 'lead') {
        if (++plans === 2) assert.match(prompt, /Cycle or missing dependency/)
        return {
          action: 'plan',
          summary: 'Plan export',
          checks: ['node --check csv.js'],
          jobs: [
            {
              key: 'a',
              title: 'Export',
              owner: 'maya',
              files: ['csv.js'],
              check: 'Verify export',
              depends: plans === 1 ? ['a'] : [],
            },
          ],
        }
      }
      return { action: 'done', summary: 'Checked', jobs: [] }
    },
  )
  e.dispatch()
  for (let i = 0; i < 400 && e.active.size; i++) await delay(25)
  assert.equal(plans, 2)
  assert.equal(e.s.tasks.filter((t) => t.kind === 'engineer').length, 1)
  assert.equal(e.s.tasks[0].stage, 'Done')
  assert.equal(e.s.tasks[0].runs[0].outcome, 'invalid plan')
  e.db.close()
})

test('a recovered draft includes peers that landed during the blocked turn and preserves conflicts', async () => {
  const { combine, capture } = await import('../src/git.ts')
  const { refreshHandoff } = await import('../src/monitor.ts')
  const { e, p } = fixture()
  const draft = combine(p.repo, 'draft', p.rev, [])
  const peer = combine(p.repo, 'peer', p.rev, [])
  writeFileSync(join(draft.dir, 'csv.js'), 'draft')
  const original = capture(draft.dir, p.rev, ['csv.js'], 'draft').hash
  writeFileSync(join(peer.dir, 'date.js'), 'peer')
  const integrated = capture(peer.dir, p.rev, ['date.js'], 'peer').hash
  const refreshed = refreshHandoff(draft.dir, integrated)!
  assert.equal(git(draft.dir, 'show', refreshed + ':csv.js'), 'draft')
  assert.equal(git(draft.dir, 'show', refreshed + ':date.js'), 'peer')
  git(draft.dir, 'merge-base', '--is-ancestor', original, refreshed)
  git(draft.dir, 'merge-base', '--is-ancestor', integrated, refreshed)
  writeFileSync(join(peer.dir, 'csv.js'), 'conflict')
  const conflict = capture(peer.dir, integrated, ['csv.js'], 'other').hash
  assert.equal(refreshHandoff(draft.dir, conflict), undefined)
  assert.equal(git(draft.dir, 'rev-parse', 'HEAD'), refreshed)
  assert.equal(git(draft.dir, 'status', '--porcelain'), '')
  assert.equal(git(peer.dir, 'show', 'HEAD:csv.js'), 'conflict')
  e.db.close()
})
