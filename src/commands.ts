import { resetPages } from './context.ts'
import { dispatchChats } from './chat.ts'
import { audit, enqueueIssue } from './queue.ts'
import { z } from 'zod'
import { type Engine, advance, answer, enqueue } from './engine.ts'
import {
  allowed,
  verificationPlan,
  git,
  sample,
  sampleGoal,
  project,
} from './git.ts'
import {
  priorities,
  task,
  add,
  children,
  current,
  subtree,
  record,
  type State,
} from './model.ts'
import { RPC } from './rpc.ts'
export const command = z.strictObject({
  key: z.uuid(),
  priority: z.enum(priorities).default('P2'),
  action: z.enum([
    'chat',
    'read',
    'apply',
    'assign',
    'issue',
    'audit',
    'start',
    'pause',
    'name',
    'answer',
    'custom',
    'cancel',
    'retry',
    'steer',
    'replace',
    'reassign',
    'helper',
    'review',
    'accept',
    'close',
    'bind',
    'sync',
    'note',
    'remove',
    'recover',
    'priority',
    'checks',
  ]),
  id: z.string().max(40).default(''),
  version: z.number().int().default(-1),
  value: z.string().max(3000).default(''),
  extra: z.string().max(1000).default(''),
  project: z.string().default(''),
})
type Cmd = z.infer<typeof command>
function ensure(
  x: unknown,
  msg = 'State changed · refresh and try again',
): asserts x {
  if (!x) throw Error(msg)
}
const target = (s: State, c: Cmd) =>
  c.id === 'team' || Object.hasOwn(s.members, c.id)
export function describe(s: State, c: Cmd) {
  const t = s.tasks.find((x) => x.id === c.id)
  const project = s.projects.at(-1)
  const page = s.pages[c.id]
  return [
    'Engineering Team · ' + c.action.toUpperCase(),
    c.action === 'start'
      ? (c.extra || 'Isolated export sample') +
        '\nA private project Space will share the objective, milestones, decisions and handoffs across agents. Your lead can schedule, steer, replace and retry workers within the objective. This uses your Codex account for parallel work, verification and automatic repairs with no turn cap. You can pause dispatch or cancel. Merges stay in a private clone. The original repository is unchanged.'
      : project?.id,
    t && t.id + ' · ' + t.title.slice(0, 160),
    !t && c.id && 'Target · ' + c.id,
    t?.decision?.question?.slice(0, 300),
    c.action === 'audit' &&
      'Resume dispatch and run parallel read-only coverage checks against the latest combined revision. Queue missing work for implementation and verification within the existing objective.',
    c.action === 'issue' &&
      c.priority +
        ' · ' +
        (c.id === 'auto' ? 'Auto assign' : s.members[c.id]) +
        ' · ' +
        (c.extra || 'Read only'),
    c.action === 'assign' &&
      'Assign to ' + s.members[c.id] + ' · ' + (c.extra || 'Read only'),
    c.action === 'cancel' &&
      'Stops ' +
        subtree(s, t!)
          .map((x) => x.id)
          .join(', '),
    page && page.title + ' · ' + page.id,
    c.action === 'bind' &&
      'Connect ' +
        c.id +
        ' to ' +
        (c.value || 'a new page') +
        (c.extra ? ' under ' + c.extra : '') +
        '. Contents go to assigned Codex sessions.',
    c.action === 'sync' &&
      'Use the current page revision and retry pending entries for this page.',
    c.action === 'start' && !c.value ? sampleGoal : c.value,
    ['answer', 'custom', 'accept'].includes(c.action) &&
      s.pages.team &&
      'Publish this choice or result to ' + s.pages.team.title,
    c.action === 'retry' &&
      'Start a fresh worktree. Prior edits are retained separately.',
  ]
    .filter(Boolean)
    .join('\n\n')
}
export class Operator {
  e: Engine
  approve: (text: string) => Promise<boolean>
  busy = false
  constructor(e: Engine, approve: (text: string) => Promise<boolean>) {
    this.e = e
    this.approve = approve
  }
  async apply(input: unknown) {
    // A view opened before the upgrade can still send its legacy check field.
    // Ignore that value. The lead owns the plan, including for cached clients.
    const { check: legacyCheck, ...payload } = input as Record<string, unknown>
    const inputCommand = command.parse(payload),
      e = this.e
    const { action, project: projectId, id: targetId } = inputCommand
    // The inbox stays available while a work action is awaiting confirmation.
    if (action === 'chat' || action === 'read') {
      const s = e.s
      ensure(Object.hasOwn(s.members, targetId), 'Unknown member')
      const chats = (s.chats ??= [])
      if (action === 'read') {
        const through = chats.find(
          (x) => x.member === targetId && x.key === inputCommand.value,
        )?.end
        if (!through) return
        for (const x of chats)
          if (x.member === targetId && x.end && x.end <= through) x.read = true
      } else {
        if (chats.some((x) => x.key === inputCommand.key)) return
        ensure(
          projectId === (s.projects.at(-1)?.id || '') &&
            inputCommand.value.trim(),
        )
        chats.push({
          key: inputCommand.key,
          member: targetId,
          text: inputCommand.value.trim(),
          project: projectId,
          at: Date.now(),
        })
      }
      e.save()
      if (action === 'chat') dispatchChats(e)
      return
    }
    const selected =
      action === 'apply'
        ? e.s.chats
            ?.filter((x) => x.project === projectId)
            .flatMap((x) => x.actions || [])
            .find((a) => a.key === targetId)
        : undefined
    if (action === 'apply') ensure(selected, 'Unknown proposal')
    if (selected?.applied) return
    // Only execute the stored proposal, never client-supplied replacements.
    const c = selected
      ? command.parse({ ...selected, project: projectId })
      : inputCommand
    let receipt = c.id
    let delivery: 'live' | 'queued' | undefined
    if (e.s.commands.includes(c.key)) return
    ensure(!this.busy, 'Another action is waiting for confirmation')
    this.busy = true
    try {
      const message = describe(e.s, c)
      ensure(
        message.length <= 1650 &&
          !/[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/.test(message),
        'Shorten the action for native confirmation',
      )
      ensure(await this.approve(message), 'Action declined')
      const s = e.s,
        p = s.projects.at(-1),
        { action: a, value: v, id } = c
      ensure(message === describe(s, c) && c.project === (p?.id || ''))
      if (a === 'bind' || a === 'sync' || a === 'remove' || a === 'note') {
        ensure(target(s, c), 'Unknown page target')
        if (a === 'bind') {
          ensure(!v || /^page_[a-zA-Z0-9_-]+$/.test(v), 'Paste a page ID')
          await e.bind(id, v, c.key, c.extra || undefined)
        } else if (a === 'sync') {
          ensure(s.pages[id])
          await e.sync(id, true)
        } else if (a === 'remove') {
          ensure(!e.active.size, 'Wait for active runs')
          await e.serial(async () => {
            const b = e.s.pages[id]
            if (b) e.notes.delete(b.id)
            const space = e.s.projects.at(-1)?.space
            if (space && !space.disabled?.includes(id))
              (space.disabled ??= []).push(id)
            delete e.s.pages[id]
            for (const item of e.s.outbox)
              if (item.target === id && !item.delivered) item.withheld = true
          })
        } else {
          ensure(s.pages[id] && v.trim())
          enqueue(s, id, v)
        }
      } else if (a === 'audit') {
        const check = current(s).find((x) => x.kind === 'check')
        ensure(
          check &&
            check.id === id &&
            check.gen === c.version &&
            audit(s, check),
          'Wait for a combined revision',
        )
        s.paused = false
      } else if (a === 'issue') {
        const lead = current(s).find(
          (x) => x.kind === 'lead' && x.stage === 'Done',
        )
        ensure(p && !p.closed && lead && v.trim(), 'Wait for the initial plan')
        const files = c.extra
          .split(',')
          .map((f) => f.trim())
          .filter(Boolean)
        const issue = enqueueIssue(
          s,
          lead,
          {
            key: c.key,
            title: v.trim(),
            check: v.trim(),
            priority: c.priority,
            owner: id,
            files,
            depends: [],
          },
          true,
        )
        receipt = issue.id
      } else if (a === 'assign') {
        ensure(
          p &&
            !p.closed &&
            current(s).some((x) => x.kind === 'lead' && x.stage === 'Done') &&
            !current(s).some((x) => x.kind === 'check'),
          'Wait for the plan or start a new objective',
        )
        const files = c.extra
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
        ensure(
          Object.hasOwn(s.members, id) && id !== 'lead' && v.trim(),
          'Choose an engineer and a deliverable',
        )
        ensure(
          files.every(
            (f) =>
              allowed(f) &&
              !current(s).some((t) =>
                t.files.some(
                  (g) => f !== g && f.toLowerCase() === g.toLowerCase(),
                ),
              ),
          ),
          'Unsupported path or ambiguous casing',
        )
        ensure(
          !current(s).some(
            (t) =>
              t.kind === 'engineer' &&
              t.stage !== 'Done' &&
              t.title === v &&
              files.length === t.files.length &&
              files.every((f) => t.files.includes(f)),
          ),
          'Already assigned',
        )
        add(s, {
          kind: 'engineer',
          title: v,
          owner: id,
          files,
          check: p.check,
          reason: 'Operator assignment',
        })
      } else if (a === 'start') {
        ensure(
          !e.active.size && (!p || p.closed),
          'Close or accept the current objective first',
        )
        const goal = v.trim() || sampleGoal
        const key = 'P' + (s.projects.length + 1) + '-' + c.key.slice(0, 8)
        const data = project(e.root, c.extra || sample(e.root), key)
        resetPages(s)
        e.notes.clear()
        s.projects.push({
          ...data,
          space: {},
          id: key,
          management: {},
          goal,
          check: '',
        })
        add(s, {
          kind: 'lead',
          title: goal,
          owner: 'lead',
          check: '',
        })
      } else if (a === 'pause') {
        if (p?.management) {
          p.management.epoch = (p.management.epoch ?? 0) + 1
          p.management.seen = undefined
          p.management.retryAt = undefined
        }
        s.paused = v === 'true'
        record(s, s.paused ? 'Dispatch paused' : 'Dispatch resumed')
      } else if (a === 'name') {
        ensure(
          Object.hasOwn(s.members, id) && v.trim() && v.length <= 30,
          'Enter a short display name',
        )
        s.members[id] = v.trim()
      } else if (a === 'close') {
        ensure(p && !e.active.size, 'Stop active runs first')
        p.closed = true
        record(s, 'Objective closed · changes retained')
      } else {
        const t = task(s, id)
        ensure(
          t.project === p?.id &&
            !p.closed &&
            !t.dismissed &&
            t.gen === c.version,
        )
        if (a === 'checks') {
          ensure(
            t.kind === 'lead' &&
              t.stage === 'Done' &&
              !current(s).some((x) => x.kind === 'check'),
            'Verification has already started',
          )
          const updated = verificationPlan(v.split('\n'))
          p.check = t.check = updated
          t.gen++
          record(s, 'Verification plan updated by operator', t)
        } else if (a === 'answer' || a === 'custom')
          answer(s, t, v, a === 'custom')
        else if (a === 'cancel') {
          ensure(t.stage !== 'Done')
          for (const x of subtree(s, t))
            if (x.stage !== 'Done') {
              x.gen++
              x.reason = 'Cancelled'
              x.stage = 'Stopped'
              const turn = e.active.get(x.id)
              if (turn) {
                x.stage = 'Running'
                x.reason = 'Stopping'
                void turn.interrupt()
              }
              record(s, 'Cancel requested', x)
            }
        } else if (a === 'accept') {
          ensure(
            t.kind === 'check' &&
              t.stage === 'Review' &&
              t.hash &&
              (!p.integration ||
                (p.integration === t.hash &&
                  git(p.repo, 'rev-parse', 'refs/heads/team-integration') ===
                    t.hash)) &&
              t.runs.at(-1)?.hash === t.hash &&
              t.runs.at(-1)?.outcome === 'verified' &&
              t.runs.at(-1)?.checksPassed &&
              current(s).every((x) => x === t || x.stage === 'Done'),
            'Resolve outstanding work first',
          )
          const dir = t.runs.at(-1)!.dir!
          ensure(
            git(dir, 'rev-parse', 'HEAD') === t.hash &&
              !git(dir, 'status', '--porcelain'),
            'Changes since verification',
          )
          t.stage = 'Done'
          t.reason = 'Accepted'
          p.accepted = Date.now()
          p.result = dir
          p.closed = true
          record(s, 'Accepted · ' + t.hash.slice(0, 8), t)
          enqueue(s, 'team', 'Verified ' + p.goal + ' at ' + t.hash)
        } else if (a === 'recover') {
          ensure(t.stage === 'Stopped' && !e.active.has(id))
          const r = t.runs.at(-1)!
          const rpc = new RPC(e.root, true)
          try {
            await rpc.ready
            const thread = (
              await rpc.call('thread/read', { threadId: r.thread })
            ).thread
            const found = (
              await rpc.call('thread/turns/list', {
                threadId: r.thread,
                limit: 50,
                itemsView: 'full',
              })
            ).data.find((x: any) => x.id === r.turn)
            ensure(
              found &&
                thread.status?.type !== 'active' &&
                ['completed', 'interrupted', 'failed'].includes(found.status),
              'No confirmed terminal turn · kept stopped',
            )
            r.end = Date.now()
            t.reason =
              'Recovered · ' + found.status + ' · inspect edits before retry'
            r.messages.push(
              ...found.items
                .filter((i: any) => i.type === 'agentMessage')
                .map((i: any) => i.text.slice(0, 2500)),
            )
          } finally {
            rpc.stop()
          }
        } else if (a === 'steer') {
          ensure(v.trim() && t.stage !== 'Done' && t.kind !== 'check')
          if (t.stage === 'Running') {
            const turn = e.active.get(id)
            ensure(turn, 'Turn unavailable')
            await turn.steer(v)
            delivery = 'live'
          } else delivery = 'queued'
          t.input.push(v)
          record(
            s,
            delivery === 'live'
              ? 'Instructions delivered to running turn'
              : 'Instructions saved for next turn',
            t,
          )
        } else if (a === 'review') {
          ensure(
            t.hash &&
              t.kind !== 'check' &&
              t.kind !== 'review' &&
              t.stage === 'Done' &&
              !children(s, t).some(
                (x) => x.kind === 'review' && x.stage !== 'Done',
              ),
          )
          const owner = Object.keys(s.members).find(
            (x) => x !== 'lead' && x !== t.owner,
          )!
          add(s, {
            owner,
            kind: 'review',
            title: 'Review ' + id,
            check: t.check,
            parent: id,
            deps: t.stage === 'Done' ? [id] : [],
            input: [t.summary, t.runs.at(-1)?.diff || ''],
          })
        } else {
          ensure(
            t.stage !== 'Running' &&
              t.stage !== 'Done' &&
              t.stage !== 'Review' &&
              !e.active.has(id),
          )
          if (a === 'priority') {
            t.priority = z.enum(priorities).parse(v || 'P0')
            t.gen++
          } else if (a === 'helper') {
            ensure(
              t.kind === 'engineer' &&
                !t.repairBase &&
                t.stage === 'Ready' &&
                !children(s, t).length &&
                v.trim(),
              'Select an unstarted engineer task',
            )
            add(s, {
              kind: 'helper',
              owner: t.owner,
              title: v,
              check: v,
              parent: id,
              deps: [...t.deps],
            })
            t.stage = 'Waiting'
            t.reason = 'Delegated'
          } else if (a === 'reassign' || a === 'replace') {
            if (a === 'reassign') {
              ensure(
                t.kind === 'engineer' &&
                  t.owner !== v &&
                  (!t.repairBase || task(s, t.parent!).owner !== v) &&
                  v !== 'lead' &&
                  Object.hasOwn(s.members, v),
              )
              t.owner = v
            }
            t.input.push('Fresh session requested')
            t.reason = 'Fresh session requested'
            t.gen++
          } else if (a === 'retry') {
            ensure(
              t.stage === 'Stopped' &&
                (!t.runs.length ||
                  t.runs.at(-1)!.end ||
                  v === 'I inspected the prior attempt'),
              'Inspect the prior attempt first',
            )
            ensure(
              !children(s, t).some((x) => x.stage === 'Stopped'),
              'Retry stopped descendants first',
            )
            t.stage =
              (t.decision && !t.decision.answer) ||
              children(s, t).some((x) => x.stage !== 'Done')
                ? 'Waiting'
                : 'Ready'
            t.hold = undefined
            t.operatorHold = undefined
            t.reason = 'Retry requested'
            t.gen++
          } else throw Error('Unknown operation')
          record(s, a + ' · ' + id, t)
        }
      }
      if (selected) {
        const source = e.s
          .chats!.flatMap((m) => m.actions || [])
          .find((x) => x.key === c.key)!
        source.applied = receipt
        if (delivery) source.delivery = delivery
      }
      e.s.commands.push(c.key)
      advance(e.s)
      e.save()
      e.dispatch()
      for (const [name, page] of Object.entries(e.s.pages))
        if (!page.auto && page.status === 'Pending sync')
          void e.sync(name).catch(() => {})
    } finally {
      this.busy = false
    }
  }
}
