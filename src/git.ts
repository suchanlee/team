import { execFileSync, execFile } from 'node:child_process'
import {
  mkdirSync,
  writeFileSync,
  realpathSync,
  mkdtempSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { cli } from './rpc.ts'
const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
}
const gitOptions = [
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'user.name=Engineering Team',
  '-c',
  'user.email=team@localhost',
  '-c',
  'core.fsmonitor=false',
]
export async function gitAsync(cwd: string, ...args: string[]) {
  const result = await promisify(execFile)(
    '/usr/bin/git',
    [...gitOptions, ...args],
    { cwd, env: gitEnv, timeout: 30000, maxBuffer: 4e6 },
  )
  return result.stdout.trimEnd()
}
export function git(cwd: string, ...args: string[]) {
  return execFileSync('/usr/bin/git', [...gitOptions, ...args], {
    cwd,
    encoding: 'utf8',
    env: gitEnv,
    timeout: 30000,
    maxBuffer: 4e6,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd()
}
export const sampleGoal =
  'Implement CSV export in csv.js and ISO date formatting in date.js. Give exactly two top-level tasks to different engineers. Do not schedule a third task. Before editing, the CSV owner must ask me to choose a separator (comma or semicolon). Date work should proceed in parallel.'
export function sample(root: string) {
  const dir = join(root, 'export-sample')
  mkdirSync(dir, { recursive: true })
  try {
    git(dir, 'rev-parse', '--verify', 'HEAD')
    return dir
  } catch {}
  git(dir, 'init', '-q')
  writeFileSync(join(dir, 'csv.js'), "module.exports = rows => ''\n")
  writeFileSync(join(dir, 'date.js'), "module.exports = input => ''\n")
  writeFileSync(
    join(dir, 'export.test.js'),
    `const a=require('node:assert/strict')
const test=require('node:test')
const csv=require('./csv.js'),date=require('./date.js')
test('dates',()=>a.equal(date('2026-12-25T17:06:05Z'),'2026-12-25'))
test('csv',()=>a.match(csv([['ID','Name'],[1,'Te"st']]).trim(),/^ID([,;])Name\\r?\\n1\\1"Te""st"$/))
`,
  )
  git(dir, 'add', '--', 'csv.js', 'date.js', 'export.test.js')
  git(dir, 'commit', '-qm', 'Export sample')
  return dir
}
export function project(root: string, path: string, id: string) {
  if (!isAbsolute(path)) throw Error('Select an absolute repository path')
  const source = realpathSync(path)
  if (git(source, 'rev-parse', '--show-toplevel') !== source)
    throw Error('Use the Git repository root')
  const rev = git(source, 'rev-parse', 'HEAD')
  const repo = join(root, id)
  git(root, 'clone', '-q', '--no-local', '--no-checkout', '--', source, repo)
  git(repo, 'remote', 'remove', 'origin')
  git(repo, 'checkout', '-q', '--detach', rev)
  return { repo, rev, source }
}
export function combine(
  repo: string,
  id: string,
  base: string,
  commits: string[],
) {
  const dir = repo + '-' + id
  git(repo, 'worktree', 'add', '--detach', '-q', dir, base)
  for (const hash of new Set(commits))
    if (hash !== base) git(dir, 'merge', '--no-edit', '--no-ff', hash)
  return { dir, base: git(dir, 'rev-parse', 'HEAD') }
}
export function allowed(s: string) {
  return (
    /^[\p{L}\p{N}._@+ (),\/\[\]-]{1,220}$/u.test(s) &&
    s
      .split('/')
      .every(
        (x) =>
          !!x &&
          !['.', '..', '.git', '.codex', '.agents'].includes(x.toLowerCase()),
      )
  )
}
export function capture(
  dir: string,
  base: string,
  files: string[],
  id: string,
) {
  if (git(dir, 'rev-parse', 'HEAD') !== base)
    throw Error('Head changed outside scheduler')
  git(dir, 'add', '-A')
  const changed = git(dir, 'diff', '--cached', '--name-only', '-z', base)
    .split('\0')
    .filter(Boolean)
  if (changed.some((x) => !files.includes(x) || !allowed(x)))
    throw Error('Edit outside assigned files · ' + changed.join(', '))
  if (changed.length) {
    if (
      git(dir, 'ls-files', '--stage', '--', ...changed)
        .split('\n')
        .some((line) => /^(120000|160000)/.test(line))
    )
      throw Error('Symlinks and submodules require manual review')
    git(dir, 'commit', '-qm', id + ' · team handoff')
  }
  return {
    hash: git(dir, 'rev-parse', 'HEAD'),
    diff: git(dir, 'diff', '--no-ext-diff', base, 'HEAD').slice(0, 15000),
    changed,
  }
}
// Execute a fixed argv in the sandbox. Never pass model output to a shell.
const runners =
  /^(?:node --(?:test|check)|(?:npm|pnpm|yarn|bun) (?:test|run [\w:.-]+)|(?:python3?|py) -m (?:pytest|unittest|compileall)|pytest|go (?:test|vet|build)|cargo (?:test|check|clippy)|make (?:test|check)|swift test|tsc --noEmit|git diff --check|(?:mvn|gradle|dotnet) test|ruby -c|bash -n|sh -n|ruff check|eslint|deno (?:test|check))(?: |$)/
export function verificationPlan(commands: string[]) {
  if (!commands.length)
    throw Error('The lead must select at least one verification command')
  return [
    ...new Set(
      commands.map((raw) => {
        const cmd = raw.trim().replace(/ +/g, ' ')
        if (
          (cmd.startsWith('git ') && cmd !== 'git diff --check') ||
          cmd.length > 400 ||
          !runners.test(cmd) ||
          !/^[a-zA-Z0-9_@:,=+.\/ -]+$/.test(cmd) ||
          cmd
            .split(' ')
            .some((token) =>
              token
                .split('=')
                .some(
                  (part) =>
                    part.startsWith('/') || part.split('/').includes('..'),
                ),
            ) ||
          /^(npm|pnpm|yarn|bun) run (?:install|deploy|publish|release|start)(?: |$)/.test(
            cmd,
          )
        )
          throw Error('Unsupported verification command · ' + cmd.slice(0, 120))
        return cmd
      }),
    ),
  ].join('\n')
}
// A check may legitimately need temp files. Give only its throwaway copy
// write access. Never rerun a test with writes enabled in the real worktree.
function runCheck(
  dir: string,
  argv: string[],
  signal?: AbortSignal,
  scratch = false,
) {
  const policy = scratch
    ? [
        '-c',
        'sandbox_mode="workspace-write"',
        '-c',
        'sandbox_workspace_write.network_access=false',
        '-c',
        'sandbox_workspace_write.writable_roots=[]',
        '-c',
        'sandbox_workspace_write.exclude_tmpdir_env_var=true',
        '-c',
        'sandbox_workspace_write.exclude_slash_tmp=true',
      ]
    : ['-c', 'sandbox_mode="read-only"']
  return promisify(execFile)(cli, ['sandbox', ...policy, '--', ...argv], {
    cwd: dir,
    timeout: 120000,
    signal,
    maxBuffer: 1e6,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: scratch ? dir : process.env.TMPDIR,
      CI: 'true',
      npm_config_offline: 'true',
      PYTHONDONTWRITEBYTECODE: '1',
    },
  })
}
async function isolatedCheck(
  dir: string,
  argv: string[],
  signal?: AbortSignal,
) {
  if (
    git(dir, 'status', '--porcelain') ||
    git(dir, 'rev-parse', '--show-toplevel') !== realpathSync(dir)
  )
    throw Error('Isolated retry requires a clean revision')
  const copy = realpathSync(mkdtempSync(join(tmpdir(), 'team-check-')))
  try {
    git(dir, 'checkout-index', '--all', '--prefix=' + copy + '/')
    const result = await runCheck(copy, argv, signal, true)
    // New artifacts are disposable. A test that rewrites its own inputs
    // must never turn a red build green.
    if (
      git(
        dir,
        '--work-tree=' + copy,
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--name-only',
        'HEAD',
        '--',
      )
    )
      throw Error('Isolated check modified tracked files')
    return result
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}
const writeDenial =
  /\b(?:EPERM|EACCES|EROFS)\b|operation not permitted|permission denied|read-only file system/i
export async function verify(
  dir: string,
  check: string,
  signal?: AbortSignal,
  original?: string,
) {
  const commands = verificationPlan(check.split('\n')).split('\n')
  const output = await Promise.all(
    commands.map(async (cmd) => {
      signal?.throwIfAborted()
      const argv = cmd.split(' ')
      if (cmd === 'git diff --check' && original) argv.push(original, 'HEAD')
      let retry = ''
      try {
        const { stdout, stderr } = await runCheck(dir, argv, signal).catch(
          async (err) => {
            signal?.throwIfAborted()
            const reason =
              String(err.stdout || '') + '\n' + String(err.stderr || '')
            const denial = reason
              .split('\n')
              .find((line) => writeDenial.test(line))
            if (
              !denial ||
              err.killed ||
              typeof err.code !== 'number' ||
              argv[0] === 'git'
            )
              throw err
            retry = ' · isolated retry after ' + denial.trim().slice(0, 175)
            return isolatedCheck(dir, argv, signal)
          },
        )
        return 'PASS · ' + cmd + retry + '\n' + (stdout + stderr).slice(-3000)
      } catch (e: any) {
        signal?.throwIfAborted()
        const why = e.killed
          ? 'command timed out'
          : typeof e.code === 'number'
            ? 'exit ' + e.code
            : 'check could not finish'
        return (
          'FAIL · ' +
          cmd +
          retry +
          ' · ' +
          why +
          '\n' +
          ((e.stdout || '') + (e.stderr || '') || e.message).slice(-3000)
        )
      }
    }),
  )
  return {
    passed: output.every((line) => line.startsWith('PASS · ')),
    results: output.join('\n\n'),
  }
}
