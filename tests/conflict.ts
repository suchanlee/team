import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Engine, plan } from '../src/engine.ts'
import { add } from '../src/model.ts'
import { git, project } from '../src/git.ts'

const dir = mkdtempSync(
  resolve(process.env.TEAM_TEST_DIR || '../../work', 'conflict-'),
)
const source = join(dir, 'source')
mkdirSync(source)
git(source, 'init', '-q')
const initial = 'module.exports = { csv: false, json: false }\n'
writeFileSync(join(source, 'flags.js'), initial)
writeFileSync(
  join(source, 'flags.test.js'),
  `const assert = require('node:assert/strict')
const flags = require('./flags')
assert.equal(typeof flags.csv, 'boolean')
assert.equal(typeof flags.json, 'boolean')
assert.deepEqual(Object.keys(flags).sort(), ['csv','json'])
`,
)
git(source, 'add', '.')
git(source, 'commit', '-qm', 'Format flags')
const e = new Engine(dir)
const p = project(dir, source, 'sandbox')
const goal =
  'Enable both CSV and JSON export flags in flags.js. Keep it one line with both booleans true and both keys in their original order. No other changes.'
e.s.projects.push({ ...p, id: 'P1', goal, check: 'node --test' })
const lead = add(e.s, {
  kind: 'lead',
  owner: 'lead',
  title: goal,
  stage: 'Done',
})
plan(
  e.s,
  lead,
  ['csv', 'json'].map((key, i) => ({
    key,
    owner: i ? 'kai' : 'maya',
    title:
      'Set only ' +
      key +
      ' to true. Keep the other key unchanged in your branch and keep the original one-line formatting. Integration combines both changes. Implement directly without delegation.',
    check: 'Run node --test and check this flag is true.',
    files: ['flags.js'],
    depends: [],
  })),
)
console.log('Fixture', dir)
e.dispatch()
assert.equal(e.active.size, 2)
let last = ''
while (true) {
  const status = e.s.tasks
    .map((t) =>
      [t.id, t.kind, t.stage, t.runs.at(-1)?.activity || t.reason].join(' '),
    )
    .join(' | ')
  if (status !== last) {
    console.log(status.slice(0, 600))
    last = status
  }
  if (!e.active.size) break
  await new Promise((r) => setTimeout(r, 1000))
}
e.db.close()
for (const t of e.s.tasks)
  console.log(
    t.id,
    t.owner,
    t.kind,
    t.stage,
    t.reason,
    t.runs.at(-1)?.thread,
    t.summary.slice(0, 240),
  )
const workers = e.s.tasks.filter((t) => t.kind === 'engineer')
assert.equal(workers.length, 2)
const [a, b] = workers.map((t) => t.runs[0])
assert(a.thread && b.thread && a.thread !== b.thread)
assert(
  a.base === b.base && a.dir !== b.dir && a.end! > b.start && b.end! > a.start,
)
const resolution = e.s.tasks.find((t) => t.conflicts?.includes('flags.js'))
assert(
  resolution?.owner === 'lead' &&
    resolution.stage === 'Done' &&
    resolution.runs.at(-1)?.thread,
)
assert(resolution.runs.at(-1)?.checksPassed)
assert.equal(
  git(p.repo, 'rev-list', '--parents', '-n', '1', resolution.hash!).split(' ')
    .length,
  3,
)
const check = e.s.tasks.find((t) => t.kind === 'check')!
assert(
  check?.stage === 'Review' &&
    check.runs.at(-1)?.checksPassed &&
    check.runs.at(-1)?.thread,
)
assert.equal(
  check.hash,
  git(p.repo, 'rev-parse', 'refs/heads/team-integration'),
)
for (const t of workers)
  git(p.repo, 'merge-base', '--is-ancestor', t.hash!, check.hash!)
assert.equal(readFileSync(join(source, 'flags.js'), 'utf8'), initial)
assert.equal(git(source, 'status', '--porcelain'), '')
assert.equal(
  readFileSync(join(check.runs.at(-1)!.dir!, 'flags.js'), 'utf8'),
  initial.replaceAll('false', 'true'),
)
assert.equal(e.s.commands.length, 0)
console.log(
  'PASS · concurrent Codex workers, real conflict, lead resolution, two parents, independent review, original untouched',
  check.hash,
)
