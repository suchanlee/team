import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { backup } from 'node:sqlite'
import { Engine, next, plan, advance } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { initial, add, children, type Task } from '../src/model.ts'
import { inspect, syncPage, type Reader } from '../src/space.ts'
import { combine, project, capture, verify, git, sample } from '../src/git.ts'
import { brief } from '../src/runtime.ts'
const dir = () =>
  mkdtempSync(resolve(process.env.TEAM_TEST_DIR || '../../work', 'spec-'))
const p = {
  id: 'P1',
  goal: 'Deliver',
  source: '',
  repo: '',
  check: 'true',
  rev: 'aa',
}
const team = () => {
  const s = initial()
  s.projects.push({ ...p })
  return s
}
const job = (key: string, files: string[] = [], depends: string[] = []) => ({
  key,
  files,
  depends,
  title: key,
  owner: 'maya',
  check: 'verify',
})
const decision = () => ({
  question: 'How?',
  options: ['CSV', 'JSON'],
  at: Date.now(),
})
test('DAG validation rejects overlap, traversal and cycles atomically', () => {
  const s = team(),
    t = add(s, { kind: 'lead', owner: 'lead', title: 'plan' })
  for (const bad of [
    [job('a', ['file']), job('b', ['FILE'])],
    [job('a', ['../a'])],
    [job('a', [], ['b']), job('b', [], ['a'])],
    [job('a', [], ['gone'])],
  ]) {
    assert.throws(() => plan(s, t, bad))
    assert.equal(s.tasks.length, 1)
  }
  plan(s, t, [job('b', [], ['a']), job('a')])
  t.stage = 'Done'
  assert.equal(next(s)?.title, 'a')
  s.tasks[1].stage = 'Running'
  assert.equal(next(s), undefined)
})
test('four saturated parents yield, twelve helpers drain and lead remains schedulable', () => {
  const s = team()
  const owners = ['maya', 'kai', 'zoe', 'noah'].map((owner) =>
    add(s, { kind: 'engineer', owner, title: owner, stage: 'Running' }),
  )
  assert(!next(s))
  const clarify = add(s, { kind: 'clarify', owner: 'lead', title: 'decide' })
  assert.equal(next(s), clarify)
  clarify.stage = 'Done'
  owners.forEach((x) => {
    plan(s, x, [job('1'), job('2'), job('3')])
    x.stage = 'Waiting'
  })
  let n = 0,
    peak = 0
  while (s.tasks.some((x) => x.kind !== 'check' && x.stage !== 'Done')) {
    let t: Task | undefined
    while ((t = next(s))) t.stage = 'Running'
    const running = s.tasks.filter((x) => x.stage === 'Running')
    assert(running.length > 0)
    peak = Math.max(peak, running.length)
    running[0].stage = 'Done'
    advance(s)
    assert(++n < 20)
  }
  assert.equal(peak, 12)
  assert.equal(n, 16)
})
test('parallel file edits, unlimited dispatch, pause and cancellation generation', async () => {
  const e = new Engine(dir()),
    s = (e.s = team())
  const a = add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'a',
    files: ['f'],
    stage: 'Running',
  })
  add(s, { kind: 'engineer', owner: 'kai', title: 'b', files: ['f'] })
  assert.equal(next(s)?.title, 'b')
  s.paused = true
  const c = add(s, {
    kind: 'helper',
    owner: 'maya',
    title: 'child',
    parent: a.id,
  })
  const op = new Operator(e, async () => true)
  await op.apply({
    key: crypto.randomUUID(),
    project: 'P1',
    action: 'cancel',
    id: a.id,
    version: 0,
  })
  assert.equal(c.stage, 'Stopped')
  assert.equal(a.gen, 1)
  assert(!next(s))
  s.paused = false
  assert(next(s))
  for (let i = 0; i < 150; i++)
    a.runs.push({ start: 0, id: 'r', gen: 0, messages: [] })
  assert(next(s))
  e.db.close()
})
test('denied operator, replay, competing views, exact custom instructions and fresh thread context', async () => {
  const root = dir(),
    e = new Engine(root),
    s = (e.s = team())
  s.paused = true
  const t = add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'csv',
    stage: 'Waiting',
    decision: decision(),
  })
  const cmd = {
    key: crypto.randomUUID(),
    action: 'custom',
    id: t.id,
    project: 'P1',
    version: 0,
    value: 'Use my exact wording, please.',
  }
  await assert.rejects(new Operator(e, async () => false).apply(cmd))
  assert(!t.decision?.answer)
  const op = new Operator(e, async () => true)
  await op.apply(cmd)
  await op.apply(cmd)
  await assert.rejects(op.apply({ ...cmd, key: crypto.randomUUID() }))
  assert.equal(s.outbox.length, 1)
  assert.equal(children(s, t).length, 1)
  assert.equal(t.stage, 'Waiting')
  const lead = children(s, t)[0]
  assert(lead.input.at(-1)?.endsWith(cmd.value))
  lead.stage = 'Done'
  advance(s)
  assert.equal(t.stage, 'Ready')
  const r = {
    id: 'r',
    gen: 1,
    messages: [],
    start: Date.now(),
    base: 'testhash',
  }
  const text = brief(s, t, r, [])
  assert(text.includes(cmd.value) && text.includes('testhash'))
  e.save()
  e.db.close()
  const reload = new Engine(root)
  assert.equal(reload.s.tasks[0].decision?.answer, cmd.value)
  reload.db.close()
})
test('restart quarantines ambiguous claims; backup restores tasks', async () => {
  const root = dir(),
    e = new Engine(root),
    s = (e.s = team())
  add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'a',
    stage: 'Running',
    gen: 4,
  })
  e.save()
  const restore = dir()
  await backup(e.db, join(restore, 'team.sqlite'))
  e.db.close()
  for (const path of [root, restore]) {
    const db = new Engine(path)
    assert.equal(db.s.tasks[0].stage, 'Stopped')
    assert.equal(db.s.tasks[0].gen, 5)
    assert(!next(db.s))
    db.db.close()
  }
})
test('Space guarded append preserves human text, idempotency and revocation', async () => {
  let seq = 0,
    denied = false,
    writes = 0
  const blocks = [{ id: 'a', kind: 'markdown', markdown: 'Keep this' }]
  const call: Reader = async (op, args) => {
    if (op === 'read_page')
      return {
        metadata: {
          access: { can_read: !denied, can_write: true },
          title: 'pilot',
          current_sequence: seq,
        },
        content: { page_id: 'p', blocks },
      }
    if (op === 'get_page_sharing')
      return {
        shares: [],
        inherited_access: { complete: true, sources: [] },
        inherited_workspace_link_access: { complete: true, sources: [] },
      }
    assert.equal(op, 'edit_page')
    assert.equal(args.base_sequence, seq)
    blocks.push({
      id: 'b',
      kind: 'markdown',
      markdown: args.operations[0].markdown,
    })
    seq++
    writes++
  }
  const { binding } = await inspect(call, 'p')
  seq++
  blocks[0].markdown = 'Human change'
  const entry = { key: 'ET-23', target: 'team', body: 'Use CSV' }
  await assert.rejects(syncPage(call, binding, [entry], false), /Conflict/)
  assert.equal(writes, 0)
  await syncPage(call, binding, [entry], false, true)
  await syncPage(
    call,
    binding,
    [{ ...entry, delivered: undefined, attempted: true }],
    false,
  )
  assert.equal(writes, 1)
  assert.equal(blocks[0].markdown, 'Human change')
  denied = true
  await assert.rejects(syncPage(call, binding, [], false), /Access lost/)
  await assert.rejects(inspect(call, 'p', true))
})
test('isolation, disallowed edits, independent green tests and combined failure', async () => {
  const root = dir(),
    p = project(root, sample(root), 'P1')
  const a = combine(p.repo, 'a', p.rev, []),
    b = combine(p.repo, 'b', p.rev, [])
  const hashes = []
  const check = 'node --test integration.test.js'
  const suite = "if(require('./csv')()+require('./date')()>1)process.exit(2)"
  for (const [x, f] of [
    [a, 'csv.js'],
    [b, 'date.js'],
  ] as const) {
    writeFileSync(join(x.dir, f), 'module.exports=()=>1')
    assert.throws(() => capture(x.dir, x.base, ['other'], 'bad'), /outside/)
    hashes.push(capture(x.dir, x.base, [f], f).hash)
    writeFileSync(join(x.dir, 'integration.test.js'), suite)
    assert((await verify(x.dir, check)).passed)
  }
  const both = combine(p.repo, 'combined', p.rev, hashes)
  writeFileSync(join(both.dir, 'integration.test.js'), suite)
  assert(!(await verify(both.dir, check)).passed)
  assert.equal(git(p.source, 'status', '--porcelain'), '')
  assert.equal(
    readFileSync(join(p.source, 'date.js'), 'utf8'),
    "module.exports = input => ''\n",
  )
})
test('duplicate read-only review reuses evidence without a second worker or deadlock', () => {
  const s = team()
  const parent = add(s, {
    kind: 'engineer',
    title: 'Implement dates',
    owner: 'kai',
    stage: 'Waiting',
    reason: 'Delegated',
  })
  const other = add(s, {
    kind: 'engineer',
    title: 'Independently review ISO date requirements',
    owner: 'zoe',
    stage: 'Running',
  })
  plan(s, parent, [
    job('Review ISO date formatting requirements using local tests'),
  ])
  assert.equal(s.tasks.length, 2)
  assert.deepEqual(parent.deps, [other.id])
  advance(s)
  assert.equal(parent.stage, 'Waiting')
  other.stage = 'Done'
  advance(s)
  assert.equal(parent.stage, 'Ready')
})
test('forged roles, runtime approvals and scope escalation are rejected', async () => {
  const e = new Engine(dir()),
    s = (e.s = team())
  s.paused = true
  let prompts = 0
  const op = new Operator(e, async () => {
    prompts++
    return true
  })
  for (const input of [
    { action: 'pause', role: 'operator' },
    { action: 'grant' },
    { action: 'spawn' },
  ])
    await assert.rejects(
      op.apply({ ...input, key: crypto.randomUUID(), project: 'P1' }),
    )
  assert.equal(prompts, 0)
  const t = add(s, {
    kind: 'engineer',
    owner: 'kai',
    title: 'Limit scope',
    files: ['one.ts'],
  })
  assert.throws(() => plan(s, t, [job('helper', ['two.ts'])]))
  e.authorize('first')
  assert.throws(() => e.authorize('another'), /Access lost/)
  e.db.close()
})
test('manual assignment blocks exact duplicates and allows shared files', async () => {
  const e = new Engine(dir()),
    s = (e.s = team())
  s.paused = true
  add(s, { kind: 'lead', owner: 'lead', title: 'Plan', stage: 'Done' })
  const op = new Operator(e, async () => true)
  const assign = (value = 'Verify export') =>
    op.apply({
      key: crypto.randomUUID(),
      project: 'P1',
      action: 'assign',
      id: 'kai',
      value,
      extra: 'export.ts',
    })
  await assign()
  await assert.rejects(assign())
  await assign('Implement another feature')
  assert.equal(s.tasks.length, 3)
  e.db.close()
})

test('legacy objective payload cannot prescribe a command and lead retries an invalid plan', async () => {
  const e = new Engine(dir())
  e.s.paused = true
  const op = new Operator(e, async (message) => {
    assert(!message.includes('touch'))
    return true
  })
  await op.apply({
    key: crypto.randomUUID(),
    action: 'start',
    check: 'touch ignored',
  })
  const t = e.s.tasks[0],
    p = e.s.projects[0]
  assert.equal(p.check, '')
  const r = { id: 'r', gen: 1, start: Date.now(), messages: [] as string[] }
  t.runs.push(r)
  const result = {
    action: 'plan' as const,
    checks: ['npm test && touch unexpected'],
    jobs: [job('work', ['one.js'])],
    summary: 'plan',
    options: [],
    question: '',
  }
  e.finish(t, r, result)
  assert.equal(t.stage, 'Ready')
  assert.equal(e.s.tasks.length, 1)
  e.finish(t, r, {
    ...result,
    checks: ['npm test', 'npm test', 'npm run lint'],
  })
  assert.equal(p.check, 'npm test\nnpm run lint')
  assert.equal(e.s.tasks.length, 2)
  const update = {
    key: crypto.randomUUID(),
    project: p.id,
    action: 'checks',
    value: 'node --test',
    id: t.id,
    version: t.gen,
  }
  await op.apply(update)
  assert.equal(t.check, 'node --test')
  await assert.rejects(op.apply({ ...update, key: crypto.randomUUID() }))
  e.s.tasks[1].stage = 'Done'
  advance(e.s)
  await assert.rejects(
    op.apply({ ...update, key: crypto.randomUUID(), version: t.gen }),
  )
  e.db.close()
})
test('reviewer must be independent, cannot pass failing checks, cannot expand scope, and keeps verifying past old caps', () => {
  const e = new Engine(dir()),
    s = (e.s = team())
  const writer = add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'Implement',
    files: ['index.js'],
    stage: 'Done',
  })
  advance(s)
  const t = s.tasks.at(-1)!
  assert.notEqual(t.owner, writer.owner)
  const result = {
    action: 'repair' as const,
    jobs: [job('correct', ['index.js'])],
    checks: [],
    summary: 'boundary issue',
    options: [],
    question: '',
  }
  function attempt(n: number, passed: boolean) {
    const r = {
      id: 'r' + n,
      gen: n,
      start: Date.now(),
      messages: [] as string[],
      checksPassed: passed,
      results: 'Evidence',
      hash: 'hash' + n,
    }
    t.runs.push(r)
    return r
  }
  const r = attempt(1, false)
  e.finish(t, r, { ...result, action: 'done' })
  assert.equal(t.stage, 'Stopped')
  assert.throws(
    () => e.finish(t, r, { ...result, jobs: [job('broader', ['outside.js'])] }),
    /scope/,
  )
  for (let n = 1; n <= 40; n++) {
    e.finish(t, n === 1 ? r : attempt(n, true), result)
    assert.equal(t.stage, 'Waiting')
    const fix = children(s, t).at(-1)!
    assert.equal(fix.owner, writer.owner)
    assert.equal(fix.repairBase, 'hash' + n)
    assert.equal(next(s), fix)
    fix.stage = 'Done'
    fix.hash = 'hash' + (n + 1)
    advance(s)
    assert.equal(next(s), t)
  }
  e.finish(t, attempt(41, true), { ...result, action: 'done' })
  assert.equal(t.stage, 'Review')
  assert.equal(children(s, t).length, 40)
  assert(!next(s))
  e.db.close()
})
test('sandbox runner rejects unsafe or empty plans and keeps all failed and successful evidence', async () => {
  const root = dir()
  for (const cmd of [
    '',
    'node --test; pwd',
    'sh -c true',
    'npm run deploy',
    'node --test ../file',
    'node --test --dir=/tmp',
    'python3 -m unittest | cat',
    'git diff --check --output=out',
  ]) {
    await assert.rejects(verify(root, cmd))
  }
  writeFileSync(join(root, 'ok.js'), '0')
  writeFileSync(join(root, 'broken.js'), 'const =')
  const { passed, results } = await verify(
    root,
    'node --check broken.js\nnode --check ok.js',
  )
  assert(!passed)
  assert.match(results, /FAIL · node --check broken.js/)
  assert.match(results, /PASS · node --check ok.js/)
})
