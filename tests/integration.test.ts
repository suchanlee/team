import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { add } from '../src/model.ts'
import { sample, git, project, combine, capture } from '../src/git.ts'
import { Engine, next } from '../src/engine.ts'
import {
  beginMerge,
  resolveMerge,
  publish,
  queueIntegration,
} from '../src/integration.ts'
import { Turn } from '../src/runtime.ts'

function sandbox() {
  const root = mkdtempSync(resolve('../../work', 'merge-'))
  const engine = new Engine(root),
    s = engine.s
  const p = project(root, sample(root), 'fixture')
  s.projects.push({
    ...p,
    id: 'P1',
    goal: 'Merge',
    check: 'node --check csv.js',
  })
  function handoff(
    key: string,
    file = 'csv.js',
    body = 'module.exports = "' + key + '"\n',
  ) {
    const { dir, base } = combine(p.repo, key, p.rev, [])
    writeFileSync(join(dir, file), body)
    const { hash } = capture(dir, base, [file], key)
    return add(s, {
      kind: 'engineer',
      owner: 'maya',
      stage: 'Done',
      hash,
      title: key,
      files: [file],
    })
  }
  return { engine, s, p, root, handoff }
}
test('migration preserves prior batches and the private branch survives restart', () => {
  const { engine, s, p, root, handoff } = sandbox()
  const check = add(s, {
    kind: 'check',
    owner: 'lead',
    title: 'verify',
    stage: 'Waiting',
    hash: p.rev,
  })
  const a = handoff('a'),
    b = handoff('b', 'date.js')
  a.parent = b.parent = check.id
  check.batch = [a.id, b.id]
  s.paused = true
  engine.save()
  engine.db.close()
  let prior = ''
  for (let i = 0; i < 2; i++) {
    const restored = new Engine(root)
    const head = restored.s.projects[0].integration!
    assert(head && (!prior || prior === head))
    prior = head
    for (const t of [a, b])
      git(p.repo, 'merge-base', '--is-ancestor', t.hash!, head)
    assert.equal(restored.s.paused, true)
    assert.equal(git(p.repo, 'rev-parse', 'refs/heads/team-integration'), head)
    assert.equal(git(p.repo, 'rev-parse', 'HEAD'), p.rev)
    restored.db.close()
  }
})
test('refuse unexpected resolver changes, unresolved markers and stale branch publication', () => {
  const { engine, s, p, handoff } = sandbox()
  const a = handoff('one'),
    b = handoff('two')
  const job = queueIntegration(s, a)
  const first = beginMerge(s, job, 1)
  publish(s, job, first.dir, first.base, a.hash!)
  job.stage = 'Done'
  const nextJob = queueIntegration(s, b)
  const bad = beginMerge(s, nextJob, 1)
  assert.deepEqual(bad.conflicts, ['csv.js'])
  writeFileSync(join(bad.dir, 'date.js'), 'out of scope')
  assert.throws(
    () => resolveMerge(bad.dir, bad.base, b.hash!, bad.conflicts),
    /outside conflict/,
  )
  const unresolved = beginMerge(s, nextJob, 2)
  assert.throws(
    () =>
      resolveMerge(
        unresolved.dir,
        unresolved.base,
        b.hash!,
        unresolved.conflicts,
      ),
    /markers/,
  )
  const good = beginMerge(s, nextJob, 3)
  writeFileSync(join(good.dir, 'csv.js'), "module.exports=['one','two']\n")
  resolveMerge(good.dir, good.base, b.hash!, good.conflicts)
  git(p.repo, 'update-ref', 'refs/heads/team-integration', p.rev)
  assert.throws(
    () =>
      publish(
        s,
        nextJob,
        good.dir,
        good.base,
        git(good.dir, 'rev-parse', 'HEAD'),
      ),
    /cannot lock ref|expected/,
  )
  assert.equal(git(p.repo, 'rev-parse', 'refs/heads/team-integration'), p.rev)
  assert.equal(nextJob.hash, undefined)
  engine.db.close()
})
test('dependent work sees the merged revision and independent work is still eligible', () => {
  const { engine, s, handoff } = sandbox()
  const a = handoff('one')
  const dependent = add(s, {
    kind: 'engineer',
    owner: 'kai',
    title: 'consumer',
    deps: [a.id],
    files: a.files,
  })
  const job = queueIntegration(s, a)
  job.stage = 'Running'
  assert.equal(next(s), undefined)
  const parallel = add(s, {
    kind: 'engineer',
    owner: 'maya',
    title: 'independent',
    files: a.files,
  })
  assert.equal(next(s), parallel)
  parallel.stage = 'Running'
  const merge = beginMerge(s, job, 1)
  publish(s, job, merge.dir, merge.base, a.hash!)
  job.stage = 'Done'
  assert.equal(next(s), dependent)
  assert(dependent.deps.includes(job.id))
  engine.db.close()
})
test('an intermediate failing check dispatches a lead diagnosis while other work is outstanding', async (ctx) => {
  const { engine, s, handoff } = sandbox()
  const source = handoff('bad', 'csv.js', 'module.exports = (\n')
  const badMerge = queueIntegration(s, source)
  const pending = add(s, {
    kind: 'engineer',
    title: 'Other work',
    owner: 'zoe',
    stage: 'Waiting',
  })
  let diagnosis = false
  ctx.mock.method(
    Turn.prototype,
    'run',
    async (dir: string, write: boolean, prompt: string) => {
      const t = JSON.parse(prompt.split('\n').at(-1)!)
      if (t.kind === 'diagnose') {
        diagnosis = !write && t.instructions[0].includes('FAIL · node --check')
        return {
          action: 'repair',
          summary: 'syntax',
          jobs: [
            {
              title: 'Restore csv.js syntax',
              files: ['csv.js'],
              owner: 'maya',
              check: 'parse',
            },
          ],
        }
      }
      if (write) writeFileSync(join(dir, 'csv.js'), 'module.exports = true\n')
      return { action: 'done', jobs: [], summary: 'Passed' }
    },
  )
  engine.dispatch()
  while (engine.active.size) await new Promise((r) => setTimeout(r, 25))
  assert(diagnosis)
  assert.equal(badMerge.runs[0].checksPassed, false)
  assert.equal(pending.stage, 'Waiting')
  const fix = s.tasks.find((t) => t.origin === 'finding')!
  assert.equal(fix.stage, 'Done')
  assert.equal(fix.runs[0].base, badMerge.hash)
  const last = s.tasks.at(-1)!
  assert.equal(last.kind, 'integrate')
  assert.equal(last.runs[0].checksPassed, true)
  assert.equal(
    readFileSync(join(last.runs[0].dir!, 'csv.js'), 'utf8'),
    'module.exports = true\n',
  )
  engine.db.close()
})

test('retry a browser launch timeout on the exact unpublished merge candidate', () => {
  const { engine, s, p, handoff } = sandbox()
  const writer = handoff('candidate')
  const t = queueIntegration(s, writer)
  const info = beginMerge(s, t, 1)
  const hash = git(info.dir, 'rev-parse', 'HEAD')
  t.runs = [
    {
      ...info,
      gen: 1,
      start: 1,
      end: 2,
      id: 'old',
      messages: [],
      hash,
      error: 'browserType.launch: Timeout 15000ms exceeded.',
    },
    { gen: 2, id: 'new', start: 3, messages: [] },
  ]
  const retry = beginMerge(s, t, 2)
  assert.notEqual(info.dir, retry.dir)
  assert.equal(git(retry.dir, 'rev-parse', 'HEAD'), hash)
  assert.equal(retry.base, p.rev)
  assert.equal(s.projects[0].integration, undefined)
  engine.db.close()
})
