import { createHash } from 'node:crypto'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'

export const cli =
  process.env.TEAM_CODEX ||
  [
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    '/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex',
  ].find((x) => existsSync(x)) ||
  'codex'
export class RPC extends EventEmitter {
  child: ChildProcessWithoutNullStreams
  seq = 0
  waiting = new Map<
    number,
    { resolve: (data: any) => void; reject: (e: Error) => void }
  >()
  ready: Promise<void>
  dead = false
  constructor(cwd: string, agent = false, helpers = false) {
    super()
    this.child = spawn(
      cli,
      [
        'app-server',
        ...(agent
          ? [
              '-c',
              'features.computer_use=false',
              '-c',
              'features.multi_agent=' + helpers,
              '-c',
              'features.plugins=false',
              '-c',
              'agents.enabled=' + helpers,
              '-c',
              'features.apps=false',
              '-c',
              'plugins."engineering-team@engineering-local".enabled=false',
            ]
          : []),
      ],
      { cwd, stdio: 'pipe' },
    )
    const onExit = () => {
      if (this.dead) return
      this.dead = true
      for (const w of this.waiting.values())
        w.reject(Error('Codex App Server exited'))
      this.waiting.clear()
      this.emit('offline')
    }
    this.child.on('error', onExit).on('exit', onExit)
    this.child.stdin.on('error', onExit)
    this.child.stderr.resume()
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      let m
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (m.method) {
        if (m.id !== undefined) {
          const reply = (result: any) => this.send({ id: m.id, result })
          if (this.listenerCount('approval')) this.emit('approval', m, reply)
          else this.reject(m.id)
        } else this.emit('notice', m.method, m.params)
        return
      }
      const w = this.waiting.get(m.id)
      if (!w) return
      this.waiting.delete(m.id)
      if (m.error) w.reject(Error(m.error.message))
      else w.resolve(m.result)
    })
    this.ready = this.call('initialize', {
      clientInfo: {
        name: 'engineering_team',
        title: 'Engineering Team',
        version: '1.0.0',
      },
    }).then(() => {
      this.send({ method: 'initialized' })
    })
  }
  async principal() {
    await this.ready
    const { userId, account } = await this.call('account/read', {
      refreshToken: false,
    })
    if (account?.type !== 'chatgpt' || !userId)
      throw Error('Sign in to Codex with ChatGPT before running the team')
    return createHash('sha256')
      .update(JSON.stringify([userId, account.workspaceName]))
      .digest('hex')
  }
  reject(id: number) {
    this.send({
      id,
      error: {
        code: -32601,
        message: 'Unsupported request, no consent granted',
      },
    })
  }
  send(m: any) {
    if (!this.dead)
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  }
  call(method: string, params: any = {}, timeout = 60000): Promise<any> {
    if (this.dead) return Promise.reject(Error('App Server disconnected'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(Error(method + ' timed out'))
      }, timeout)
      this.waiting.set(id, {
        resolve: (r) => {
          clearTimeout(timer)
          resolve(r)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      this.send({ method, id, params })
    })
  }
  stop() {
    this.child.stdin.end()
    this.child.kill()
  }
}
