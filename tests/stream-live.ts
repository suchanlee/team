// Run the packaged sidebar, adapter, service and real Codex turns against a
// disposable paused project. No messages go to the operator's live team.
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { Engine } from '../src/engine.ts'
import { project, sample } from '../src/git.ts'
import { add } from '../src/model.ts'

const home = mkdtempSync('/tmp/team-stream-')
const root = join(home, 'Library/Application Support/Engineering Team')
const e = new Engine(root)
const repo = project(root, sample(root), 'P1')
e.s.paused = true
e.s.projects.push({
  ...repo,
  id: 'P1',
  goal: 'Review CSV export',
  check: 'node --check csv.js',
  management: {},
  integration: repo.rev,
})
add(e.s, {
  owner: 'lead',
  kind: 'lead',
  title: 'Plan CSV review',
  stage: 'Done',
})
e.save()
e.db.close()
const service = spawn(process.execPath, ['dist/service.cjs'], {
  env: {
    ...process.env,
    HOME: home,
    TEAM_DISABLE_SPACES: '1',
    CODEX_HOME: process.env.CODEX_HOME || join(homedir(), '.codex'),
  },
  stdio: 'inherit',
})
try {
  const socket = join(root, 'team.sock')
  for (let i = 0; i < 100 && !existsSync(socket); i++) await delay(50)
  assert(existsSync(socket))
  const browser = spawn(
    process.execPath,
    ['tests/browser.mjs', process.argv[2] || 'plugin'],
    {
      env: { ...process.env, TEAM_CHAT: 'stream', TEAM_STREAM_HOME: home },
      stdio: 'inherit',
    },
  )
  const [code] = await once(browser, 'exit')
  assert.equal(code, 0)
} finally {
  if (service.kill()) await once(service, 'exit')
  rmSync(home, { recursive: true, force: true })
}
