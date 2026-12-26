import { refreshSpace } from './context.ts'
import { readReply } from './stream.ts'
import { dispatchChats } from './chat.ts'
import { Engine } from './engine.ts'
import { Operator } from './commands.ts'
import { createServer } from 'node:net'
import { home, socket } from './paths.ts'
import {
  mkdirSync,
  chmodSync,
  unlinkSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { dashboard } from './model.ts'
process.umask(0o077)
mkdirSync(home, { recursive: true, mode: 0o700 })
const lock = join(home, 'service.pid')
function claim() {
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' })
  } catch (e: any) {
    if (e.code !== 'EEXIST') throw e
    try {
      process.kill(Number(readFileSync(lock, 'utf8')), 0)
      throw Error('Engineering Team already running')
    } catch (err: any) {
      if (err.code !== 'ESRCH') throw err
    }
    unlinkSync(lock)
    writeFileSync(lock, String(process.pid), { flag: 'wx' })
  }
  try {
    unlinkSync(socket)
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e
  }
}
claim()
const e = new Engine(home)
const project = e.s.projects.at(-1)
if (project && !project.closed) {
  project.management ??= {}
  project.management.busy = undefined
  project.management.seen = undefined
  e.save()
}
let syncing = false,
  dirty = false
const updateSpace = async () => {
  const p = e.s.projects.at(-1)
  if (!p || process.env.TEAM_DISABLE_SPACES === '1') return
  if (syncing) {
    dirty = true
    return
  }
  syncing = true
  dirty = false
  try {
    await refreshSpace(e)
  } finally {
    syncing = false
    if (dirty) void updateSpace()
  }
}
const op = new Operator(
  e,
  (message) =>
    new Promise((resolve) => {
      const child = spawn(join(home, 'confirm'), [], {
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 50000,
      })
      child.stdin.on('error', () => {})
      child.stdin.end(message)
      child
        .on('error', () => resolve(false))
        .on('exit', (code) => resolve(code === 0))
    }),
)
const server = createServer((conn) => {
  conn.setEncoding('utf8')
  conn.on('error', () => {})
  conn.setTimeout(80000, () => conn.destroy())
  let str = ''
  conn.on('data', async (d) => {
    str += d.toString()
    if (str.length > 18000) return conn.destroy()
    if (!str.includes('\n')) return
    conn.pause()
    try {
      const { command, seq, stream, offset } = JSON.parse(str)
      if (stream && !command)
        return conn.end(JSON.stringify(await readReply(e, stream, offset)))
      if (command) {
        await op.apply(command)
        if (
          ['start', 'accept', 'close', 'note', 'answer', 'custom'].includes(
            command.action,
          )
        )
          void updateSpace()
      }
      conn.end(JSON.stringify(dashboard(e.s, seq)))
    } catch (err: any) {
      conn.end(JSON.stringify({ error: err.message.slice(0, 800) }))
    }
  })
})
server.listen(socket, () => {
  chmodSync(socket, 0o600)
  void updateSpace()
  dispatchChats(e)
  e.dispatch()
})
const watch = setInterval(() => e.watch(), 15000)
const autoRefresh = setInterval(() => {
  if (
    !e.s.projects.at(-1)?.closed ||
    e.s.projects.at(-1)?.space?.error ||
    Object.values(e.s.pages).some((b) => b.auto && b.status === 'Pending sync')
  )
    void updateSpace()
}, 90000)
const refresh = setInterval(() => {
  for (const [key, b] of Object.entries(e.s.pages))
    if (!b.auto && ['Pending sync', 'Current', 'Offline'].includes(b.status))
      void e.sync(key).catch(() => {})
}, 300000)
async function stop() {
  clearInterval(watch)
  clearInterval(refresh)
  clearInterval(autoRefresh)
  e.s.paused = true
  server.close()
  await Promise.all(
    [
      ...e.active.values(),
      ...e.chatTurns.values(),
      ...e.consultations.values(),
    ].map((t) => t.interrupt()),
  )
  e.db.close()
  unlinkSync(lock)
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
