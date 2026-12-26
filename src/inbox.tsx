import { ExecutionDetails } from './execution-view.tsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ArrowUpRight, MessagesSquare } from 'lucide-react'
import { waitReason } from './status.ts'
import type { Proposal, State } from './model.ts'

export function unread(s: State, id?: string) {
  return (s.chats || []).filter(
    (m) => m.end && !m.read && (!id || id === m.member),
  ).length
}
const stamp = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
type Preview = { key: string; text: string; done: boolean }
type ReadReply = (key: string, offset: number) => Promise<Preview>

function useReply(
  key: string | undefined,
  read: ReadReply,
  refresh: () => Promise<void>,
) {
  const [frame, setFrame] = useState<Preview>()
  useEffect(() => {
    if (!key) return
    let closed = false,
      offset = 0
    let timer: ReturnType<typeof setTimeout>
    async function next() {
      try {
        const packet = await read(key!, offset)
        if (closed || packet.key !== key) return
        if (packet.text.length !== offset || packet.done) setFrame(packet)
        offset = packet.text.length
        if (packet.done) {
          await refresh()
          return
        }
        timer = setTimeout(next, 50)
      } catch {
        // The ordinary dashboard refresh still delivers the final message.
        if (!closed) timer = setTimeout(next, 1000)
      }
    }
    void next()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [key, read])
  return frame?.key === key ? frame : undefined
}

export function Inbox({
  s,
  id,
  select,
  avatar,
  show,
  send,
  readReply,
  refresh,
  apply,
  busy,
  error,
  drafts,
  change,
}: {
  s: State
  id: string
  select: (id: string) => void
  avatar: (id: string) => ReactNode
  show: (id: string) => void
  readReply: ReadReply
  refresh: () => Promise<void>
  send: (action: string, id: string, value: string) => Promise<void>
  apply: (key: string) => void
  busy: boolean
  error: string
  drafts: Record<string, string>
  change: (id: string, v: string) => void
}) {
  const name = s.members[id],
    draft = drafts[id] || ''
  const project = s.projects.at(-1)
  const management =
    id === 'lead' && project && !project.closed ? project.management : undefined
  const messages = (s.chats || []).filter((m) => m.member === id)
  const pending = messages.filter((m) => !m.end)
  const frame = useReply(pending[0]?.key, readReply, refresh)
  const rows = messages
    .flatMap((m) => [
      ...(m.text ? [{ m, user: true, time: m.at }] : []),
      ...(m.end || (frame?.key === m.key && frame.text)
        ? [{ m, user: false, time: m.end ?? m.started ?? m.at }]
        : []),
    ])
    .sort((a, b) => a.time - b.time)
  const list = useRef<HTMLDivElement>(null)
  const [sending, setSending] = useState(false)
  const [bottom, atBottom] = useState(true)
  const last = rows.at(-1)
  const latest = rows.findLast((x) => !x.user && x.m.end && !x.m.read)?.m.key
  const scroll = () => {
    const el = list.current!
    el.scrollTop = el.scrollHeight
  }
  useEffect(() => {
    if (last?.user) scroll()
  }, [last?.m.key, last?.user])
  useEffect(() => {
    if (bottom) scroll()
  }, [rows.length, pending[0]?.progress, frame?.text, pending[0]?.key])
  useEffect(() => {
    if (!latest || !bottom) return
    const read = () => {
      if (!document.hidden) void send('read', id, latest)
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [id, latest, bottom])
  const jobs = s.tasks.filter((t) => t.owner === id && t.stage !== 'Done')
  const active = jobs.find((t) => t.stage === 'Running') || jobs[0]
  const submit = async () => {
    if (!draft.trim() || sending) return
    setSending(true)
    try {
      await send('chat', id, draft.trim())
      change(id, '')
    } catch {
      // Keep the draft. The parent displays the service error.
    } finally {
      setSending(false)
    }
  }
  function card(a: Proposal, projectId: string) {
    const task = s.tasks.find((t) => t.id === a.id)
    const stale =
      project?.id !== projectId ||
      project.closed ||
      (a.action !== 'issue' &&
        (!task || task.gen !== a.version || task.stage === 'Done'))
    const receipt =
      a.action !== 'steer'
        ? 'Applied'
        : a.delivery === 'live'
          ? 'Sent to running turn'
          : task?.runs.some((r) => r.gen > a.version)
            ? 'Sent with assignment'
            : a.delivery === 'queued'
              ? 'Saved for next turn'
              : 'Instructions saved'
    const label = {
      issue: 'Delegate · ' + (s.members[a.id] || 'Auto') + ' · ' + a.priority,
      steer: 'Steer ' + a.id,
      priority: 'Prioritize ' + a.id,
      reassign: 'Reassign ' + a.id,
    }[a.action]
    return (
      <div key={a.key} className="proposal">
        <b>{label}</b>
        <div>{a.action === 'reassign' ? s.members[a.value] : a.value}</div>
        {a.action === 'issue' && <small>{a.extra || 'Read only'}</small>}
        {a.applied ? (
          <button
            disabled={projectId !== project?.id}
            onClick={() => show(a.applied!)}
          >
            {receipt} · {a.applied} <ArrowUpRight />
          </button>
        ) : stale ? (
          <small>Task changed · ask for an updated proposal</small>
        ) : (
          <button
            className="primary"
            disabled={busy}
            onClick={() => apply(a.key)}
          >
            Apply {a.action === 'issue' ? 'delegation' : a.action}
          </button>
        )}
      </div>
    )
  }
  return (
    <>
      <nav className="contacts" aria-label="Conversations">
        {Object.entries(s.members).map(([key, label]) => {
          const count = unread(s, key)
          return (
            <button
              key={key}
              aria-label={'Message ' + label}
              aria-pressed={key === id}
              data-on={key === id}
              onClick={() => select(key)}
            >
              {avatar(key)}
              <span>{label}</span>
              {count > 0 && <b>{count}</b>}
            </button>
          )
        })}
      </nav>
      <div className="chat-person flex">
        <b>{name}</b>
        <small>{id === 'lead' ? 'Team lead' : 'Engineer'}</small>
        <span className="grow" />
        {active ? (
          <button title={active.title} onClick={() => show(active.id)}>
            {active.stage} · {active.id}
            <ArrowUpRight />
          </button>
        ) : (
          <small>Available</small>
        )}
      </div>
      {management?.busy && !pending.length && (
        <small role="status">
          {name} · {management.busy}
        </small>
      )}
      {active?.pending && <small>{waitReason(s, active)}</small>}
      <div
        className="conversation"
        role="log"
        aria-label={'Conversation with ' + name}
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom(el.scrollHeight - el.clientHeight - el.scrollTop < 12)
        }}
      >
        {!rows.length && (
          <div className="welcome">
            <MessagesSquare />
            <h3>Message {name}</h3>
            <p>
              Ask a question, steer an assignment or delegate new work. {name}{' '}
              can reply even when the team is paused.
            </p>
            {[
              'What are you working on?',
              active
                ? 'What’s blocking ' + active.id + '?'
                : 'What should we tackle next?',
            ].map((q) => (
              <button key={q} onClick={() => change(id, q)}>
                {q}
              </button>
            ))}
          </div>
        )}
        {rows.map(({ m, time, user }) => (
          <div
            key={m.key + String(user)}
            className={'chat-row' + (user ? ' outgoing' : '')}
          >
            <div className="flex">
              <b>{user ? 'You' : name}</b>
              {m.task &&
                (m.project === project?.id ? (
                  <button className="plain" onClick={() => show(m.task!)}>
                    {m.task} <ArrowUpRight />
                  </button>
                ) : (
                  <small>{m.task}</small>
                ))}
              <small>{stamp.format(time)}</small>
            </div>
            <div className="bubble" aria-busy={!user && !m.end}>
              {user ? m.text : m.end ? m.error || m.reply : frame?.text}
            </div>
            {!user && m.execution && <ExecutionDetails value={m.execution} />}
            {!user && m.error && (
              <button onClick={() => change(id, m.text)}>
                Restore message
              </button>
            )}
            {!user && m.actions?.map((a) => card(a, m.project))}
          </div>
        ))}
        {pending.length > 0 && (!frame?.text || pending.length > 1) && (
          <p className="typing">
            {name} ·{' '}
            {frame?.text ? 'Replying…' : pending[0].progress || 'Replying…'}{' '}
            {pending.length > 1 && ' +' + (pending.length - 1) + ' queued'}
          </p>
        )}
      </div>
      {!bottom && <button onClick={scroll}>Latest messages ↓</button>}
      {error && <p className="chat-error">{error}</p>}
      <div className="composer">
        <textarea
          key={id}
          aria-label={'Write to ' + name}
          rows={2}
          maxLength={3000}
          readOnly={sending}
          placeholder={'Message ' + name + '…'}
          value={draft}
          onChange={(e) => change(id, e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <div className="flex">
          <small>
            {management
              ? s.paused
                ? 'Paused · Questions only'
                : 'Lead commands run directly within scope'
              : 'Chat uses Codex · Confirm work changes'}
          </small>
          <span className="grow" />
          <button
            aria-label="Send message"
            className="primary"
            disabled={sending || !draft.trim()}
            onClick={() => void submit()}
          >
            <ArrowUp />
          </button>
        </div>
      </div>
    </>
  )
}
