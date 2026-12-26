import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Engine } from '../src/engine.ts'
import {
  groups,
  infrastructure,
  recoverInfrastructure,
} from '../src/pipeline.ts'
import { initial, add, type IntegrationPolicy } from '../src/model.ts'
import { git, project, combine, capture } from '../src/git.ts'
import { queueIntegration, independentMerges } from '../src/integration.ts'
const policy: IntegrationPolicy = {
  width: 2,
  resolver: 'lead',
  verification: 'targeted',
  order: [],
}
test('legacy queue keeps consumer edges and respects lead groups, ordering and holds', () => {
  const s = initial()
  const p = { id: 'P', source: '', repo: '', rev: '', goal: '', check: '' }
  s.projects.push(p)
  const jobs = ['a', 'b', 'c', 'd'].map((file) => {
    const writer = add(s, {
      owner: 'maya',
      kind: 'engineer',
      title: file,
      files: [file],
      stage: 'Done',
    })
    add(s, {
      owner: 'kai',
      kind: 'engineer',
      title: 'consumer',
      deps: [writer.id],
    })
    return queueIntegration(s, writer)
  })
  const [a, b, c, d] = jobs
  assert.equal(d.deps[1], c.id)
  s.projects[0].management = { pipeline: policy }
  independentMerges(s)
  independentMerges(s)
  assert(jobs.every((t) => t.deps.length === 1))
  assert(
    s.tasks
      .filter((t) => t.title === 'consumer')
      .every((t, i) => t.deps.includes(jobs[i].id)),
  )
  b.hold = 'operator'
  c.batchPlan = d.batchPlan = {
    group: 'pair',
    resolver: 'kai',
    instructions: '',
  }
  assert.deepEqual(groups(s, { ...policy, order: [d.id, c.id] }), [[d, c], [a]])
})
const ref = 'refs/heads/team-integration'
for (const scenario of ['cancel', 'new head', 'new checks'])
  test('guard publication during ' + scenario, async (ctx) => {
    const root = mkdtempSync(resolve('../../work', 'pipeline-'))
    const source = join(root, 'src')
    mkdirSync(source)
    git(source, 'init', '-q')
    writeFileSync(join(source, 'old.js'), 'void 0\n')
    git(source, 'add', '.')
    git(source, 'commit', '-qm', 'init')
    const e = new Engine(root)
    ctx.after(() => e.db.close())
    const p = project(root, source, 'P')
    e.s.projects.push({
      ...p,
      id: 'P',
      goal: 'test',
      check: 'git diff --check',
      integration: p.rev,
      management: { pipeline: policy },
    })
    git(p.repo, 'update-ref', ref, p.rev)
    function commit(file: string) {
      const { dir } = combine(p.repo, file, p.rev, [])
      writeFileSync(join(dir, file), 'void 1\n')
      return capture(dir, p.rev, [file], file).hash
    }
    const other = commit('other.js')
    const merges = ['a.js', 'b.js'].map((file) =>
      queueIntegration(
        e.s,
        add(e.s, {
          owner: 'kai',
          kind: 'engineer',
          stage: 'Done',
          title: file,
          files: [file],
          hash: commit(file),
        }),
      ),
    )
    ctx.mock.method(e, 'dispatch', () => {})
    e.pipeline.pump()
    assert.equal(e.active.size, 2)
    assert.notEqual(merges[0].runs[0].dir, merges[1].runs[0].dir)
    if (scenario === 'new head') {
      git(p.repo, 'update-ref', ref, other, p.rev)
      e.s.projects[0].integration = other
    } else if (scenario === 'cancel') {
      merges[0].gen++
      await e.active.get(merges[0].id)!.interrupt()
    } else e.s.projects[0].check += '\nnode --check old.js'
    const start = Date.now()
    while (e.active.size && Date.now() - start < 30000) await wait(50)
    assert.equal(e.active.size, 0)
    const head = git(p.repo, 'rev-parse', ref)
    assert.equal(head, e.s.projects[0].integration)
    if (scenario === 'new head')
      git(p.repo, 'merge-base', '--is-ancestor', other, head)
    if (scenario === 'cancel') {
      assert.equal(merges[0].stage, 'Stopped')
      assert.throws(() => git(p.repo, 'cat-file', '-e', head + ':a.js'))
    }
    for (const t of merges.slice(scenario === 'cancel' ? 1 : 0)) {
      assert.equal(t.stage, 'Done', t.reason)
      assert(t.runs[0].checksPassed)
      git(p.repo, 'cat-file', '-e', head + ':' + t.title.split(' · ').at(-1))
      if (scenario === 'new checks')
        assert.match(t.runs[0].results!, /PASS · node --check old.js/)
    }
  })

test('sleep and launch timeouts recover without releasing paused, held or unverified edits', () => {
  const s = initial()
  s.projects.push({
    id: 'P',
    goal: 'test',
    source: '',
    repo: '',
    rev: '',
    check: '',
    management: { pipeline: policy },
  })
  const make = (error: string) =>
    add(s, {
      kind: 'integrate',
      stage: 'Stopped',
      owner: 'lead',
      title: 'test',
      reason: error,
      runs: [
        {
          id: crypto.randomUUID(),
          gen: 0,
          start: 1,
          end: 2,
          messages: [],
          error,
          cohort: ['E1'],
        },
      ],
    })
  const t = make('browserType.launch: Timeout 60000ms exceeded.')
  t.stage = 'Waiting'
  const stale = add(s, {
    kind: 'unblock',
    owner: 'lead',
    title: 'inspect',
    stage: 'Stopped',
    parent: t.id,
    reason: 'turn/start timed out',
  })
  const changed = make('Candidate changed during verification')
  const held = make('account/read timed out')
  held.hold = 'operator'
  const check = make('FAIL · node --test')
  const cancelled = make('initialize timed out')
  cancelled.gen++
  s.paused = true
  assert.equal(recoverInfrastructure(s), false)
  s.paused = false
  assert.equal(recoverInfrastructure(s), true)
  assert.equal(t.stage, 'Ready')
  assert.equal(stale.stage, 'Done')
  for (const other of [changed, held, check, cancelled])
    assert.equal(other.stage, 'Stopped')
  assert(
    infrastructure(
      'page.routeWebSocket: Target page, context or browser has been closed',
    ),
  )
  assert(!infrastructure('AssertionError: timeout expected'))
  assert(!recoverInfrastructure(s))
})

test('a specialist report about scope goes to Iris while an actual scope violation stays stopped', () => {
  const s = initial()
  s.projects.push({
    id: 'P',
    goal: 'test',
    source: '',
    repo: '',
    rev: '',
    check: '',
    management: { pipeline: policy },
  })
  const report = 'Assertion involves a different file outside my scope'
  const stopped = (error: string) =>
    add(s, {
      kind: 'integrate',
      stage: 'Stopped',
      owner: 'lead',
      title: 'test',
      reason: error,
      runs: [
        {
          id: crypto.randomUUID(),
          gen: 0,
          start: 1,
          end: 2,
          messages: [],
          error,
          cohort: ['E1'],
          specialists: [{ role: 'conflict', owner: 'kai', summary: report }],
        },
      ],
    })
  const blocker = stopped(report)
  const violation = stopped('Edit outside assigned files · unrelated.js')
  assert(recoverInfrastructure(s))
  assert.equal(blocker.runs[0].outcome, 'blocked')
  assert.equal(violation.runs[0].outcome, undefined)
  assert.equal(violation.stage, 'Stopped')
})
