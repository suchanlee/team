import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Engine } from '../src/engine.ts'
import { add } from '../src/model.ts'
import { capture, combine, git, project, verify } from '../src/git.ts'
import { queueIntegration } from '../src/integration.ts'

const dir = mkdtempSync(
  resolve(process.env.TEAM_TEST_DIR || '../../work', 'regression-'),
)
console.log(dir)
const source = join(dir, 'source')
mkdirSync(source)
git(source, 'init', '-q')
const flags = ['csv', 'json']
for (const key of flags)
  writeFileSync(
    join(source, key + '.js'),
    'module.exports = { enabled: false, slot: 1 }\n',
  )
writeFileSync(
  join(source, 'slots.test.js'),
  `const assert = require('node:assert/strict')
const csv = require('./csv'), json = require('./json')
if(csv.enabled && json.enabled) assert.notEqual(csv.slot, json.slot, 'Active exporters need unique slots')
`,
)
git(source, 'add', '.')
git(source, 'commit', '-qm', 'Exporter slots')
const e = new Engine(dir)
const p = project(dir, source, 'sandbox')
e.s.projects.push({
  ...p,
  id: 'P1',
  goal: 'Enable both exporters. Preserve CSV slot 1 and use JSON slot 2 when both are active. No other changes.',
  check: 'node --test',
})
add(e.s, {
  kind: 'lead',
  owner: 'lead',
  title: 'Enable both exporters',
  stage: 'Done',
})
// These two independently passing handoffs merge cleanly but break the combined contract.
for (const [i, key] of flags.entries()) {
  const file = key + '.js',
    info = combine(p.repo, key, p.rev, [])
  writeFileSync(
    join(info.dir, file),
    'module.exports = { enabled: true, slot: 1 }\n',
  )
  const { hash } = capture(info.dir, info.base, [file], key)
  assert((await verify(info.dir, 'node --test')).passed)
  const writer = add(e.s, {
    kind: 'engineer',
    owner: i ? 'maya' : 'kai',
    files: [file],
    title: 'Enable ' + key,
    stage: 'Done',
    hash,
  })
  queueIntegration(e.s, writer)
}
e.dispatch()
let previous = ''
while (true) {
  const state = e.s.tasks
    .map((t) => [t.id, t.kind, t.stage, t.reason.slice(0, 50)].join(' '))
    .join(' | ')
  if (state !== previous) console.log(state)
  previous = state
  if (!e.active.size) break
  await new Promise((r) => setTimeout(r, 1000))
}
e.db.close()
const merges = e.s.tasks.filter((t) => t.kind === 'integrate')
assert(!merges[1].conflicts?.length)
assert.equal(merges[1].runs[0].checksPassed, false)
const check = e.s.tasks.find((t) => t.kind === 'check')!
assert(check.stage === 'Review' && check.runs[0].outcome === 'repair')
assert(
  e.s.tasks.some(
    (t) => t.repairBase && t.runs.at(-1)?.thread && t.stage === 'Done',
  ),
)
assert(
  check.runs.at(-1)?.checksPassed &&
    check.runs.at(-1)?.thread !== check.runs[0].thread,
)
assert.match(
  readFileSync(join(check.runs.at(-1)!.dir!, 'json.js'), 'utf8'),
  /slot:\s*2/,
)
assert.equal(git(source, 'rev-parse', 'HEAD'), p.rev)
assert.equal(e.s.commands.length, 0)
console.log(
  'PASS · green isolated revisions, clean merge, failed integrated test, autonomous Codex repair and re-verification',
  check.hash,
)
