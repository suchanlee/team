import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { add } from '../src/model.ts'
import { git, project, combine, capture } from '../src/git.ts'
import { queueIntegration } from '../src/integration.ts'
const root = mkdtempSync(resolve('../../work', 'pipeline-live-'))
console.log(root)
const source = join(root, 'source')
mkdirSync(source)
git(source, 'init', '-q')
const flags = 'module.exports = { csv: false, json: false }\n'
writeFileSync(join(source, 'flags.js'), flags)
writeFileSync(join(source, 'math.js'), 'module.exports = n => 1 + n\n')
writeFileSync(join(source, 'other.js'), 'module.exports = false\n')
writeFileSync(
  join(source, 'checks.test.js'),
  `const assert=require('node:assert/strict')
const flags=require('./flags')
assert.equal(typeof flags.csv, 'boolean')
assert.equal(typeof flags.json, 'boolean')
assert.deepEqual(Object.keys(flags).sort(), ['csv','json'])
assert.equal(require('./math')(2),3)
assert.equal(require('./math')(0),1)
assert.equal(typeof require('./other'),'boolean')
`,
)
git(source, 'add', '.')
git(source, 'commit', '-qm', 'Initial')
const e = new Engine(root)
const data = project(root, source, 'P1')
const ref = 'refs/heads/team-integration'
git(data.repo, 'update-ref', ref, data.rev)
const goal =
  'Enable both csv and json in flags.js on one line, set other.js to true and implement math.js as n => n + 1. Only integrate these four handoffs, repair any regressions and independently verify. No other work.'
e.s.projects.push({
  ...data,
  id: 'P1',
  goal,
  check: 'node --test\ngit diff --check',
  management: {},
  integration: data.rev,
})
const p = e.s.projects[0]
add(e.s, { kind: 'lead', owner: 'lead', stage: 'Done', title: goal })
const merges = [
  ['maya', 'Enable csv', 'flags.js', flags.replace('csv: false', 'csv: true')],
  [
    'kai',
    'Enable json',
    'flags.js',
    flags.replace('json: false', 'json: true'),
  ],
  [
    'zoe',
    'Return n + 1 in math.js',
    'math.js',
    'module.exports = n => n - 1\n',
  ],
  ['noah', 'Enable other', 'other.js', 'module.exports = true\n'],
].map(([owner, title, file, value]) => {
  const { dir } = combine(p.repo, owner, p.rev, [])
  writeFileSync(join(dir, file), value)
  const { hash } = capture(dir, p.rev, [file], title)
  return queueIntegration(
    e.s,
    add(e.s, {
      owner,
      title,
      kind: 'engineer',
      stage: 'Done',
      hash,
      files: [file],
      origin: 'operator',
    }),
  )
})
const [a, b, c, d] = merges.map((t) => t.id)
const op = new Operator(e, async () => {
  throw Error('Unexpected approval')
})
await op.apply({
  action: 'chat',
  key: crypto.randomUUID(),
  project: p.id,
  id: 'lead',
  value:
    'Set pipeline task 2 text full resolver lead and explicitly use two batch actions, one grouping ' +
    a +
    ' and ' +
    b +
    ' and one grouping ' +
    c +
    ' and ' +
    d +
    '. Launch both groups concurrently and let automatic isolation, repair and independent review finish. No other tasks or actions.',
})
const start = Date.now()
let last = '',
  head = p.rev
while (Date.now() - start < 300000) {
  e.watch()
  const now = e.s.projects[0]
  const line = JSON.stringify([
    now.management?.pipeline,
    now.management?.error,
    e.s.tasks
      .filter((t) => t.kind !== 'engineer')
      .map((t) => [t.id, t.stage, t.runs.at(-1)?.phase, t.reason.slice(0, 45)]),
  ])
  if (line !== last) {
    last = line
    console.log(Math.round((Date.now() - start) / 1000), line)
  }
  if (now.integration !== head) {
    head = now.integration!
    console.log('Published', head)
    assert(
      e.s.tasks.some((t) => t.hash === head && t.runs.at(-1)?.checksPassed),
    )
    assert(
      !e.s.tasks.some((t) =>
        t.runs.some((r) => r.failures?.some((f) => f.hash === head)),
      ),
    )
  }
  if (
    !e.active.size &&
    !e.chatTurns.size &&
    e.s.tasks.some((t) => t.kind === 'check' && t.stage === 'Review')
  )
    break
  await delay(500)
}
const jobs = e.s.tasks.filter((t) => t.kind === 'integrate')
const runs = jobs.flatMap((t) => t.runs)
console.log(
  'Specialists',
  runs.flatMap((r) => r.specialists || []),
)
assert(jobs.every((t) => t.stage === 'Done' && t.runs.at(-1)?.checksPassed))
assert(jobs.some((t) => t.conflicts?.includes('flags.js')))
assert(runs.some((r) => r.failures?.some((f) => f.members.length === 2)))
assert(runs.some((r) => r.failures?.some((f) => f.members.length === 1)))
for (const role of ['conflict', 'repair'])
  assert(
    runs.some((r) => r.specialists?.some((w) => w.role === role && w.thread)),
  )
assert(
  Math.max(...runs.map((r) => r.start)) < Math.min(...runs.map((r) => r.end!)),
)
assert.equal(head, git(p.repo, 'rev-parse', ref))
for (const t of e.s.tasks.filter((t) => t.kind === 'engineer'))
  git(p.repo, 'merge-base', '--is-ancestor', t.hash!, head)
assert.equal(
  git(p.repo, 'show', head + ':flags.js').replaceAll(' ', ''),
  'module.exports={csv:true,json:true}',
)
assert.match(git(p.repo, 'show', head + ':other.js'), /true/)
assert.equal(readFileSync(join(source, 'flags.js'), 'utf8'), flags)
assert.equal(git(source, 'status', '--porcelain'), '')
const check = e.s.tasks.find((t) => t.kind === 'check')!
assert(
  check.stage === 'Review' &&
    check.hash === head &&
    check.runs.at(-1)?.thread &&
    check.runs.at(-1)?.checksPassed,
)
e.db.close()
console.log('PIPELINE LIVE PASS', head)
