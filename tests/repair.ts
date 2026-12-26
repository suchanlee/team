import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Engine } from '../src/engine.ts'
import { Operator } from '../src/commands.ts'
import { git, combine, capture } from '../src/git.ts'
const root = mkdtempSync(
  resolve(process.env.TEAM_TEST_DIR || '../../work', 'repair-'),
)
console.log(root)
const source = join(root, 'limits')
mkdirSync(source)
git(source, 'init', '-q')
writeFileSync(join(source, '.gitignore'), '__pycache__/\n')
writeFileSync(join(source, 'limits.py'), 'def clamp(n):\n    return n\n')
writeFileSync(
  join(source, 'test_limits.py'),
  `import unittest
from limits import clamp
class TestLimits(unittest.TestCase):
    def test_edges(self):
        for value, expected in [(-2,0),(0,0),(5,5),(10,10),(11,10)]:
            self.assertEqual(clamp(value),expected)
`,
)
writeFileSync(
  join(source, 'README.md'),
  'Run the complete suite with python3 -m unittest discover -v. No packages needed.\n',
)
git(source, 'add', '.')
git(source, 'commit', '-qm', 'Limits fixture')
const original = git(source, 'rev-parse', 'HEAD')
let fault = ''
class Scenario extends Engine {
  override dispatch() {
    // Inject an integration regression between the engineer handoff and first verification.
    const check = this.s.tasks.find((x) => x.kind === 'integrate')
    if (check && !fault) {
      const p = this.s.projects[0]
      const writer = this.s.tasks.find(
        (x) => x.kind === 'engineer' && x.files.includes('limits.py'),
      )!
      assert(writer?.hash)
      const patch = combine(p.repo, 'fault', writer.hash, [])
      writeFileSync(
        join(patch.dir, 'limits.py'),
        'def clamp(n):\n    return min(9, max(n, 0))\n',
      )
      fault = capture(
        patch.dir,
        patch.base,
        ['limits.py'],
        'Injected off-by-one',
      ).hash
      assert.notEqual(fault, writer.hash)
      writer.hash = fault
      console.log('Injected regression', fault)
    }
    super.dispatch()
  }
}
const e = new Scenario(root)
const op = new Operator(e, async () => true)
await op.apply({
  key: crypto.randomUUID(),
  action: 'start',
  value:
    'Fix clamp(n) in limits.py so numbers stay between 0 and 10 inclusive. Assign a single implementation job. Keep existing tests intact.',
  extra: source,
})
let before = ''
for (let i = 0; i < 360; i++) {
  const status = e.s.tasks
    .map((x) =>
      [x.id, x.kind, x.owner, x.stage, x.reason.slice(0, 100)].join(' '),
    )
    .join(' | ')
  if (status !== before) {
    before = status
    console.log(status)
  }
  if (!e.active.size) break
  await new Promise((resolve) => setTimeout(resolve, 1000))
}
const p = e.s.projects[0]
console.log('Plan', p.check)
const check = e.s.tasks.find((x) => x.kind === 'check')!
for (const r of check?.runs || [])
  console.log(r.hash, r.outcome, r.results?.slice(-700), r.error)
assert.match(p.check, /python3 -m unittest/)
assert.equal(check.stage, 'Review')
const [failed, passed] = check.runs
assert.equal(failed.checksPassed, false)
assert.equal(failed.outcome, 'repair')
assert.equal(passed.checksPassed, true)
assert.equal(passed.outcome, 'verified')
assert.notEqual(failed.thread, passed.thread)
const fix = e.s.tasks.find((x) => x.repairBase)!
assert.equal(fix.repairBase, failed.hash)
assert.equal(fix.hash, passed.hash)
assert.notEqual(fix.owner, check.owner)
assert.notEqual(failed.hash, passed.hash)
assert.equal(git(source, 'rev-parse', 'HEAD'), original)
assert.equal(git(source, 'status', '--porcelain'), '')
assert.equal(
  readFileSync(join(passed.dir!, 'test_limits.py'), 'utf8'),
  readFileSync(join(source, 'test_limits.py'), 'utf8'),
)
assert(!p.closed)
await op.apply({
  key: crypto.randomUUID(),
  action: 'accept',
  version: check.gen,
  id: check.id,
  project: p.id,
})
assert.equal(p.result, passed.dir)
assert(p.accepted)
e.db.close()
console.log(
  'PASS · automatic discovery, failed integration, independent diagnosis, scoped repair, recheck, acceptance',
)
