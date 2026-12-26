import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { git, sample, project, combine, capture } from '../src/git.ts'
import { add, initial, children, type Run } from '../src/model.ts'
import { restoreDraft, supervise, resolveBlock } from '../src/monitor.ts'
import { advance, next, Engine } from '../src/engine.ts'
import { overview, availability } from '../src/status.ts'
import { staticSmoke } from '../src/browser.ts'
import { Turn } from '../src/runtime.ts'
const temp = () =>
  mkdtempSync(resolve(process.env.TEAM_TEST_DIR || '../../work', 'lead-test-'))
function fixture(extra = 'editor.js-e') {
  const s = initial()
  const root = temp()
  const p = project(root, sample(root), 'fixture')
  s.projects.push({ ...p, id: 'P1', goal: 'Writer', check: 'node --test' })
  const x = add(s, {
    title: 'Editor',
    owner: 'zoe',
    files: ['editor.js'],
    kind: 'engineer',
    stage: 'Stopped',
    gen: 1,
  })
  const old = combine(p.repo, x.id + '-1', p.rev, [])
  writeFileSync(join(old.dir, 'editor.js'), 'const ready = true')
  writeFileSync(join(old.dir, extra), 'old')
  assert.throws(
    () => capture(old.dir, old.base, x.files, x.id),
    /outside assigned/,
  )
  const r: Run = {
    ...old,
    start: 100,
    end: 200,
    id: 'run',
    turn: 'completed',
    gen: 1,
    messages: [],
    error: 'Edit outside assigned files · editor.js, ' + extra,
  }
  x.runs = [r]
  x.reason = r.error!
  return { s, x, r, root, p, old }
}
test('lead reconciles a stale completed handoff once and preserves the original draft', () => {
  const { s, x, p, old } = fixture()
  const before = git(old.dir, 'status', '--short')
  assert.equal(overview(s, 400).label, 'Blocked')
  assert(supervise(s))
  assert(!supervise(s))
  assert.equal(overview(s, 400).label, 'Recovering')
  const lead = next(s)!
  assert.equal(lead.kind, 'unblock')
  assert.equal(lead.owner, 'lead')
  assert.equal(x.stage, 'Waiting')
  const retry = combine(p.repo, 'rescue', p.rev, [])
  const evidence = restoreDraft(s, x, retry.dir, retry.base)
  assert.deepEqual(evidence.changed, ['editor.js'])
  assert(!existsSync(join(retry.dir, 'editor.js-e')))
  assert.equal(
    readFileSync(join(retry.dir, 'editor.js'), 'utf8'),
    'const ready = true',
  )
  assert.equal(git(old.dir, 'status', '--short'), before)
  lead.hash = evidence.hash
  lead.summary = 'Keep editor.js and run checks'
  resolveBlock(s, lead, true)
  advance(s)
  assert.equal(next(s), x)
  assert(x.input[0].includes(lead.summary))
  x.stage = 'Stopped'
  assert(!supervise(s))
  assert.equal(children(s, x).length, 1)
})
test('hands off unknown edits, human decisions, interruptions, and paused runs', () => {
  const unsafe = fixture('other.js')
  supervise(unsafe.s)
  assert.equal(unsafe.s.tasks.length, 1)
  const { s, x, r } = fixture()
  s.paused = true
  assert(!supervise(s))
  s.paused = false
  x.stage = 'Waiting'
  assert(!supervise(s))
  x.stage = 'Stopped'
  r.end = undefined
  assert(!supervise(s))
  r.end = 500
  x.reason = 'Cancelled'
  assert(!supervise(s))
  x.reason = 'Recovery required'
  x.gen++
  assert(!supervise(s))
  assert.equal(s.tasks.length, 1)
})
test('lead can escalate a blocker and never releases it prematurely', () => {
  const { s, x, r } = fixture()
  r.outcome = 'blocked'
  r.error = undefined
  x.reason = 'Need an API contract'
  supervise(s)
  const lead = next(s)!
  lead.summary = 'Missing authority'
  resolveBlock(s, lead, false)
  advance(s)
  assert(!next(s))
  assert.equal(x.stage, 'Waiting')
  assert.equal(overview(s, 100).label, 'Blocked')
})
test('quiet turns get spaced progress requests and do not lose their lease', async () => {
  const e = new Engine(temp())
  const { s, x, r } = fixture()
  e.s = s
  x.stage = 'Running'
  r.end = undefined
  r.activityAt = 100
  let messages = 0
  const turn = new Turn()
  turn.turn = 'turn'
  turn.steer = async () => {
    messages++
  }
  e.active.set(x.id, turn)
  e.watch(1000)
  assert.equal(messages, 0)
  e.watch(200000)
  e.watch(201000)
  assert.equal(messages, 1)
  e.watch(400000)
  assert.equal(overview(s, 400000).label, 'Quiet')
  assert.equal(messages, 2)
  assert.equal(x.gen, 1)
  assert.equal(x.stage, 'Running')
  e.db.close()
})
test('static browser catches creation-time failures invisible to unit tests', async () => {
  const root = temp()
  assert.equal(await staticSmoke(root), undefined)
  const page = join(root, 'index.html')
  writeFileSync(page, '<button onclick="throw Error(123)">New page</button>')
  const failed = await staticSmoke(root)
  assert.equal(failed?.passed, false)
  assert.match(failed!.results, /123/)
  writeFileSync(
    page,
    '<button onclick="this.remove()">New page</button><p>Editor</p>',
  )
  assert((await staticSmoke(root))?.passed)
})
test('old caps clear on restart and stopped verification resumes without a click', () => {
  const root = temp()
  const e = new Engine(root)
  const { s, x, r } = fixture()
  e.s = s
  x.stage = 'Done'
  s.paused = true
  const t = add(s, {
    title: 'Verify',
    kind: 'check',
    owner: 'lead',
    stage: 'Stopped',
    reason: 'Repair limit reached · defect',
  })
  Object.assign(s, { budget: 1, limit: 1 })
  Object.assign(t, { repairLimit: 3 })
  t.runs = [{ ...r, outcome: 'repair' }]
  e.save()
  e.db.close()
  const fresh = new Engine(root)
  assert(!('budget' in fresh.s))
  assert(!('limit' in fresh.s))
  assert(!supervise(fresh.s))
  fresh.s.paused = false
  assert(supervise(fresh.s))
  assert.equal(next(fresh.s)?.id, t.id)
  assert(!supervise(fresh.s))
  fresh.db.close()
})
test('each new blocked handoff gets a fresh lead diagnosis and the previous plan', () => {
  const { s, x, r } = fixture()
  for (let gen = 1; gen <= 5; gen++) {
    x.stage = 'Stopped'
    x.gen = gen
    x.reason = 'Missing runner'
    x.runs.push({ ...r, gen, error: undefined, outcome: 'blocked' })
    assert(supervise(s))
    assert(!supervise(s))
    const lead = next(s)!
    assert.equal(lead.kind, 'unblock')
    if (gen > 1) assert.match(lead.input.join(' '), /different approach/)
    lead.summary = 'try ' + gen
    resolveBlock(s, lead, true)
    advance(s)
    assert.equal(x.input.length, gen)
  }
})
test('failed check-in is visible and does not restart an active worker', async () => {
  const e = new Engine(temp())
  const { s, x, r } = fixture()
  e.s = s
  x.stage = 'Running'
  r.end = undefined
  r.activityAt = 100
  const turn = new Turn()
  turn.turn = 'turn'
  turn.steer = async () => {
    throw Error('offline')
  }
  e.active.set(x.id, turn)
  e.watch(200000)
  await Promise.resolve()
  assert.match(overview(s, 200000).next, /Check-in failed/)
  assert.equal(x.runs.length, 1)
  assert.equal(x.stage, 'Running')
  e.db.close()
})
test('lead receives the blocker and the resumed owner sees Chromium evidence on the restored repair', async (ctx) => {
  const root = temp()
  const e = new Engine(root)
  const s = e.s
  const p = project(root, sample(root), 'fixture')
  s.projects.push({ ...p, id: 'P1', goal: 'Writer', check: 'node --test' })
  const x = add(s, {
    title: 'Repair',
    owner: 'kai',
    files: ['index.html'],
    kind: 'engineer',
    repairBase: p.rev,
  })
  const attempts: string[] = []
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (
      dir: string,
      write: boolean,
      prompt: string,
      _: unknown,
      update: (r: Partial<Run>) => void,
    ) => {
      update({ turn: 'turn' })
      attempts.push(prompt)
      if (attempts.length === 1)
        writeFileSync(join(dir, 'index.html'), '<p>Document</p>')
      if (attempts.length === 3) s.paused = true
      return {
        action: attempts.length === 1 ? 'blocked' : 'done',
        summary:
          attempts.length === 1
            ? 'Browser missing in worker'
            : write
              ? 'Owner verified'
              : 'Resume from restored draft',
      }
    },
  )
  e.dispatch()
  for (let i = 0; i < 400 && e.active.size; i++)
    await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(attempts.length, 3)
  assert.match(attempts[1], /Browser missing in worker/)
  assert.match(attempts[2], /PASS · Browser · load index.html/)
  assert.equal(x.stage, 'Done')
  assert.equal(x.hash, children(s, x)[0].hash)
  assert.notEqual(x.hash, p.rev)
  e.db.close()
})
test('a blocked verification gets lead assistance and returns to independent checks', () => {
  const { s, x, r } = fixture()
  x.stage = 'Done'
  const t = add(s, {
    kind: 'check',
    owner: 'maya',
    title: 'Verify',
    stage: 'Stopped',
    gen: r.gen,
    reason: 'Verification blocked · no browser in worker',
  })
  t.runs = [
    {
      ...r,
      hash: r.base,
      results: 'PASS · Browser',
      error: t.reason,
      outcome: 'blocked',
    },
  ]
  assert(supervise(s))
  const lead = next(s)!
  assert.equal(lead.kind, 'unblock')
  assert(lead.input.includes('PASS · Browser'))
  lead.summary = 'Service checked Chromium. Review wiring in the local source.'
  resolveBlock(s, lead, true)
  advance(s)
  assert.equal(next(s), t)
  assert(t.input.at(-1)?.includes(lead.summary))
  assert.equal(t.stage, 'Ready')
})
test('real worktrees and sandbox checks run past 30 turns and three repairs without operator commands', async (ctx) => {
  const root = temp(),
    e = new Engine(root),
    s = e.s
  const p = project(root, sample(root), 'fixture')
  s.projects.push({
    ...p,
    id: 'P1',
    goal: 'Fix the parser',
    check: 'node --check csv.js',
  })
  const writer = add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'Implement',
    files: ['csv.js'],
    stage: 'Done',
    hash: p.rev,
  })
  // Replay the already completed history of a long project.
  writer.runs = Array.from({ length: 28 }, (_, i) => ({
    gen: i,
    id: String(i),
    start: 1,
    end: 2,
    messages: [],
  }))
  advance(s)
  const review = s.tasks.at(-1)!
  let edits = 0
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (dir: string, write: boolean) => {
      if (write) {
        edits++
        writeFileSync(join(dir, 'csv.js'), 'module.exports = ' + edits + '\n')
        return { action: 'done', summary: 'Updated' }
      }
      return {
        action: edits < 5 ? 'repair' : 'done',
        summary: 'Checked',
        jobs: [
          {
            owner: 'maya',
            files: ['csv.js'],
            title: 'Fix',
            check: 'check syntax',
          },
        ],
      }
    },
  )
  e.dispatch()
  for (let i = 0; i < 800 && e.active.size; i++)
    await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(review.stage, 'Review', review.reason)
  assert.equal(edits, 5)
  assert.equal(
    s.tasks.filter((t) => t.kind !== 'integrate').flatMap((t) => t.runs).length,
    39,
  )
  assert.equal(s.tasks.filter((t) => t.kind === 'integrate').length, 5)
  assert(review.runs.every((r) => r.checksPassed))
  assert.equal(
    readFileSync(join(review.runs.at(-1)!.dir!, 'csv.js'), 'utf8'),
    'module.exports = 5\n',
  )
  assert.equal(s.commands.length, 0)
  assert.equal(s.projects[0].accepted, undefined)
  e.db.close()
})

test('capacity separates unassigned engineers, review, integration, and prerequisite waits', () => {
  const s = initial()
  s.projects.push({
    id: 'P1',
    goal: 'test',
    repo: '',
    rev: '',
    source: '',
    check: 'node --test',
  })
  const check = add(s, {
    kind: 'check',
    owner: 'lead',
    stage: 'Running',
    title: 'Review',
  })
  assert.match(availability(s), /4 engineers available .*No ready issues .*E1/)
  check.stage = 'Waiting'
  const merge = add(s, {
    kind: 'integrate',
    owner: 'lead',
    stage: 'Running',
    title: 'Merge',
  })
  add(s, {
    kind: 'integrate',
    owner: 'lead',
    deps: [merge.id],
    title: 'Next merge',
  })
  assert.match(availability(s), /No ready issues .*Integrating/)
  add(s, {
    kind: 'engineer',
    owner: 'kai',
    title: 'Needs merge',
    deps: [merge.id],
  })
  assert.match(
    availability(s),
    /3 engineers available .*1 awaiting prerequisites/,
  )
  merge.stage = 'Done'
  assert.match(availability(s), /1 ready for dispatch/)
  s.paused = true
  assert.equal(availability(s), '')
})
