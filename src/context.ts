import { basename } from 'node:path'
import type { Engine } from './engine.ts'
import { current, type State } from './model.ts'
import { milestones } from './milestones.ts'
import {
  clean,
  connected,
  inspect,
  notebookIntro,
  syncPage,
  type Reader,
  type Binding,
} from './space.ts'

type Excerpt = { page: string; revision: number; block: string; text: string }
export type Notes = Map<string, Excerpt[]>

// One projection for the local prompts and the private Space. No raw chats,
// command output, file contents or historical outbox entries are published.
export function summaries(s: State) {
  const project = s.projects.at(-1)!
  const tasks = current(s)
  const plan = milestones(s)
    .map((m) => m.title + ' (' + m.delivered + '/' + m.total + ' delivered)')
    .join('. ')
  const result: Record<string, string> = {
    team: clean(
      'Objective. ' +
        project.goal.slice(0, 340) +
        (plan ? ' Milestones. ' + plan : '') +
        (project.accepted ? ' Accepted.' : ''),
    ),
  }
  for (const [id, name] of Object.entries(s.members)) {
    const work = tasks.filter(
      (t) => t.owner === id && !t.dismissed && t.kind !== 'integrate',
    )
    const active = work
      .filter((t) => t.stage === 'Running')
      .slice(-3)
      .map((t) => t.id + ' ' + t.title)
    const done = work
      .filter((t) => t.stage === 'Done')
      .sort((a, b) => (b.runs.at(-1)?.end || 0) - (a.runs.at(-1)?.end || 0))
      .slice(0, 2)
    const latest = done.map(
      (t) =>
        t.id +
        ' ' +
        t.title.slice(0, 95) +
        (t.summary ? ' (' + t.summary.slice(0, 125) + ')' : ''),
    )
    result[id] = clean(
      [
        name +
          ' / ' +
          (id === 'lead'
            ? 'Planning, integration and verification'
            : 'Engineering'),
        active.length ? 'Working on ' + active.join('. ') : '',
        latest.length ? 'Recent handoffs. ' + latest.join('. ') : '',
      ]
        .filter(Boolean)
        .join('. '),
    )
  }
  return result
}

export function sharedContext(s: State, notes: Notes) {
  const project = s.projects.at(-1)
  if (!project?.space) return []
  const context: Excerpt[] = []
  for (const [key, text] of Object.entries(summaries(s))) {
    const b = s.pages[key]
    if (project.space.disabled?.includes(key)) continue
    context.push({
      page: b?.auto ? b.id : project.id,
      revision: b?.auto ? b.seq : s.seq,
      block: b?.auto?.block || key,
      text,
    })
    if (
      b?.auto &&
      b.auto.space === project.space.id &&
      ['Current', 'Pending sync'].includes(b.status)
    )
      context.push(...(notes.get(b.id) || []).slice(key === 'team' ? -15 : -4))
  }
  return context
}

export function resetPages(s: State) {
  for (const item of s.outbox) if (!item.delivered) item.withheld = true
  s.pages = {}
}

async function ensureSpace(e: Engine, call: Reader) {
  const p = e.s.projects.at(-1)!
  const config = p.space!
  if (config.id && config.root) return
  const name = 'Engineering Team · ' + basename(p.source) + ' · ' + p.id
  let space
  if (config.requested) {
    // create_space has no idempotency parameter. Reconcile a lost response
    // without issuing a second create, even if the listing is delayed.
    let cursor,
      matches = []
    do {
      const page = await call('list_spaces', { cursor, limit: 100 })
      matches.push(...page.items.filter((x: any) => x.name === name))
      cursor = page.next_cursor
    } while (cursor)
    if (matches.length !== 1)
      throw Error(
        'Space creation unconfirmed · waiting for a unique project Space',
      )
    space = matches[0]
  } else {
    config.requested = true
    e.save()
    space = await call('create_space', { name })
  }
  if (!space?.id || !space.root_page_id)
    throw Error('Space creation unconfirmed')
  config.id = space.id
  config.root = space.root_page_id
  e.save()
}

export async function syncProject(e: Engine, call: Reader, accept?: string) {
  const p = e.s.projects.at(-1)!
  const config = p.space!
  await ensureSpace(e, call)
  const space = config.id!,
    root = config.root!
  const check = () => {
    if (e.s.projects.at(-1)?.id !== p.id) throw Error('Project changed')
  }
  check()
  const home = await inspect(call, root, false, space)
  check()
  const summary = summaries(e.s)
  const sync = async (key: string) => {
    check()
    const bound = e.s.pages[key]
    if (config.disabled?.includes(key) || (bound && !bound.auto)) return
    if (bound && bound.auto?.space !== space)
      throw Error('Unexpected project Space')
    const id =
      bound?.id ||
      (key === 'team'
        ? root
        : (
            await call('create_page', {
              title: e.s.members[key] + ' · Notebook',
              initial_blocks: [notebookIntro],
              space_id: space,
              idempotency_key: 'engineering-' + p.id + '-' + key,
            })
          ).metadata.page_id)
    check()
    const page = key === 'team' ? home : await inspect(call, id, false, space)
    check()
    const binding: Binding = bound
      ? structuredClone(bound)
      : { ...page.binding, auto: { space } }
    const entries = e.s.outbox.filter(
      (x) => x.target === key && !x.withheld && !x.delivered,
    )
    const data = await syncPage(
      async (op, args) => {
        check()
        if (op === 'edit_page' && entries.length) {
          for (const item of entries) item.attempted = true
          e.save()
        }
        return call(op, args)
      },
      binding,
      entries,
      false,
      accept === key,
      summary[key],
      page,
    )
    check()
    e.s.pages[key] = binding
    e.notes.set(id, data)
  }
  // Check the root before sending any project content to a child Page.
  await sync('team')
  const results = await Promise.allSettled(Object.keys(e.s.members).map(sync))
  for (const result of results)
    if (result.status === 'rejected') throw result.reason
  config.error = undefined
}

export async function refreshSpace(e: Engine, accept?: string) {
  return e.serial(async () => {
    const p = e.s.projects.at(-1)
    if (
      !p ||
      (p.closed && !p.space) ||
      (!p.space && Object.keys(e.s.pages).length)
    )
      return
    p.space ??= {}
    if (
      ['team', ...Object.keys(e.s.members)].every((k) =>
        p.space!.disabled?.includes(k),
      )
    )
      return
    try {
      await connected(
        e.root,
        async (call) => {
          if (e.s.projects.at(-1)?.id === p.id)
            await syncProject(e, call, accept)
        },
        e.authorize,
      )
    } catch (err) {
      if (e.s.projects.at(-1)?.id !== p.id) return
      const message = err instanceof Error ? err.message : 'Space unavailable'
      p.space.error = message.slice(0, 180)
      for (const b of Object.values(e.s.pages))
        if (b.auto) {
          b.status = message.startsWith('Access lost')
            ? 'Access lost'
            : message.startsWith('Conflict')
              ? 'Conflict'
              : 'Offline'
          b.error = p.space.error
          e.notes.delete(b.id)
        }
      if (accept) throw err
    } finally {
      if (e.db.isOpen) e.save()
    }
  })
}
