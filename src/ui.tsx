import { ExecutionDetails, EffortStats } from './execution-view.tsx'
import { Inbox, unread } from './inbox.tsx'
import { AgentFeed } from './activity-view.tsx'
import { handoff, progress } from './activity.ts'
import { DagView, Connections } from './dag-view.tsx'
import { Queue, Digest, priorityPicker, subject } from './console.tsx'
import { Overview } from './overview.tsx'
import { detail, waitReason } from './status.ts'
import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@modelcontextprotocol/ext-apps'
import {
  MessagesSquare,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Clock3,
  Columns3,
  Network,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Terminal,
  X,
} from 'lucide-react'
import {
  initial,
  add,
  priorities,
  type Priority,
  demo,
  record,
  stages,
  comparePriority,
  type Stage,
  children,
  subtree,
  type Task,
} from './model.ts'
function commandKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (b, i) =>
      ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'),
  ).join('')
}
const standalone = window.parent === window
const bridge = new App({ name: 'Engineering Team', version: '1.0.0' })
async function readReply(stream: string, offset: number) {
  const result = await bridge.callServerTool({
    name: 'team_snapshot',
    arguments: { stream, offset },
  })
  const data = result.structuredContent
  if (result.isError || data?.key !== stream || typeof data.text !== 'string')
    throw Error('Reply stream unavailable')
  return { key: stream, text: data.text, done: !!data.done }
}
const theme = (ctx: any) => {
  if (ctx?.theme) document.documentElement.style.colorScheme = ctx.theme
}
bridge.onhostcontextchanged = theme
const names = ['#7654c9', '#217279', '#ad602f', '#a64776', '#426cbb']
const sampleText =
  'Implement CSV export in csv.js and ISO dates in date.js in parallel. Ask me to choose the CSV separator before editing.'
const when = (value: number) =>
  new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const short = (s: string, n = 120) => (s.length > n ? s.slice(0, n) + '…' : s)
const friendly = (x: string) => x.split('/').pop()
function Input({
  label,
  send,
  initial = '',
  placeholder,
  icon = false,
}: {
  label: string
  send: (value: string) => void
  initial?: string
  placeholder?: string
  icon?: boolean
}) {
  const [value, set] = useState(initial)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) send(value)
      }}
    >
      <input
        value={value}
        aria-label={label}
        placeholder={placeholder || label}
        onChange={(e) => set(e.target.value)}
      />
      <button title={label} disabled={!value.trim()}>
        {icon ? <ArrowUp /> : label}
      </button>
    </form>
  )
}
function LaneCell({
  tasks,
  stage,
  label,
  tile,
}: {
  tasks: Task[]
  stage: Stage
  label: string
  tile: (task: Task) => React.ReactNode
}) {
  const [expanded, toggle] = useState(false)
  const done = stage === 'Done'
  const limit = stage === 'Running' ? 2 : 1
  const end = (t: Task) => t.runs.at(-1)?.end ?? t.created
  const sorted = tasks.toSorted(
    done ? (a, b) => end(b) - end(a) : comparePriority,
  )
  const extra = tasks.length - limit
  return (
    <div className="cell" data-stage={stage}>
      {tasks.length > 0 && (
        <>
          <small className="cell-label">
            <i className={stage} />
            {stage}
          </small>
          {extra > 0 && (
            <button
              className="fold"
              aria-expanded={expanded}
              aria-label={
                (expanded ? 'Collapse ' : 'Expand ') + label + ' ' + stage
              }
              onClick={() => toggle(!expanded)}
            >
              {expanded ? 'Less' : '+' + extra}
            </button>
          )}
          <div className="cell-items">
            {sorted.slice(0, expanded ? undefined : limit).map(tile)}
          </div>
        </>
      )}
    </div>
  )
}
function Dashboard() {
  const [live, setLive] = useState(initial),
    [sim, setSim] = useState(demo),
    [preview, setPreview] = useState(standalone),
    [connected, setConnected] = useState(false)
  const [panel, open] = useState(''),
    [error, fail] = useState(''),
    [busy, working] = useState(false),
    [custom, choose] = useState(''),
    [group, groupBy] = useState('Member'),
    [openOnly, filterOpen] = useState(false)
  const [goal, draft] = useState(''),
    [repo, path] = useState(''),
    [parent, under] = useState('')
  const [mode, setMode] = useState<
      'milestones' | 'queue' | 'lanes' | 'dag' | 'activity'
    >('milestones'),
    lanes = mode === 'lanes',
    [priority, setPriority] = useState<Priority>('P2')
  const [newTask, describe] = useState(''),
    [files, scope] = useState(''),
    [assignee, assign] = useState('auto')
  const [selected, select] = useState('team'),
    [runId, focus] = useState('')
  const [contact, setContact] = useState('lead')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const cursor = useRef(-1)
  const inspecting = useRef<string | undefined>(undefined)
  async function request(command?: object) {
    const detail = inspecting.current
    const result = await bridge.callServerTool({
      name: command ? 'team_action' : 'team_snapshot',
      arguments: command
        ? { payload: JSON.stringify(command), detail }
        : { seq: cursor.current, detail },
    })
    const data: any = result.structuredContent
    if (result.isError || !data || data.error)
      throw Error(
        data?.error ||
          (result.content?.[0] as any)?.text ||
          'No service response',
      )
    if (
      data.state &&
      data.seq >= cursor.current &&
      detail === inspecting.current
    ) {
      cursor.current = data.seq
      setLive(data.state)
    }
    setConnected(true)
  }
  useEffect(() => {
    if (standalone) return
    let polling = false
    const refresh = async () => {
      if (polling) return
      polling = true
      try {
        await request()
      } catch {
        setConnected(false)
        cursor.current = -1
      } finally {
        polling = false
      }
    }
    let timer: any
    bridge
      .connect()
      .then(() => {
        theme(bridge.getHostContext())
        void refresh()
        timer = setInterval(refresh, 2200)
      })
      .catch((e) => fail(String(e)))
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open('')
    }
    window.addEventListener('keydown', key)
    return () => {
      clearInterval(timer)
      window.removeEventListener('keydown', key)
    }
  }, [])
  useEffect(() => {
    const detail = !preview && /^E[0-9]+$/.test(panel) ? panel : undefined
    if (detail === inspecting.current) return
    inspecting.current = detail
    cursor.current = -1
    if (detail) void request().catch(() => setConnected(false))
  }, [panel, preview])
  const s = preview ? sim : live,
    p = s.projects.at(-1),
    active = p && !p.closed,
    list = s.tasks,
    people = Object.keys(s.members)
  const byId = (x: string) =>
    list.find((t) => t.id === x) || s.archive?.find((t) => t.id === x)
  const t = byId(panel),
    lead = list.find((t) => t.kind === 'lead'),
    run = t?.runs.find((r) => r.id === runId) || t?.runs.at(-1)
  const report = t ? (run && !run.end ? progress(run) : handoff(t, run)) : ''
  const waiting = list.filter(
    (x) => x.decision && !x.decision.answer && x.stage === 'Waiting',
  )
  const verification = list.find((x) => x.kind === 'check')
  const native = [
    ...list
      .filter((t) => t.stage === 'Running')
      .map((t) => t.runs.at(-1)?.execution),
    p?.management?.busy ? p.management.execution : undefined,
  ]
    .flatMap((x) => x?.children || [])
    .filter((c) => c.state === 'running').length
  const helper =
    native +
    list.filter((x) => x.kind === 'helper' && x.stage === 'Running').length
  const running = new Set(
    list
      .filter(
        (x) =>
          x.owner !== 'lead' && x.stage === 'Running' && x.kind !== 'helper',
      )
      .map((x) => x.owner),
  ).size
  const activeTasks = list.filter((x) => x.stage === 'Running').length
  const turns = list.flatMap((x) => x.runs)
  const page = s.pages[selected]
  const automatic = (key: string) =>
    !!p?.space &&
    !p.space.disabled?.includes(key) &&
    (!s.pages[key] || s.pages[key].auto)
  const show = (id: string, revision = '') => {
    focus(revision)
    open(id)
    fail('')
  }
  const message = (member: string) => {
    setContact(member)
    show('messages')
  }
  async function send(action: string, id: string, value: string) {
    if (action === 'chat') fail('')
    try {
      await request({
        action,
        id,
        value,
        project: p?.id || '',
        key: commandKey(),
      })
    } catch (err: any) {
      fail(err.message)
      if (action === 'chat') throw err
    }
  }
  const view = (mode: boolean) => {
    setPreview(mode)
    filterOpen(false)
    show('')
    choose('')
    draft('')
    under('')
  }
  async function act(action: string, id = '', value = '', extra = '') {
    if (busy) return
    fail('')
    if (preview) {
      const copy = structuredClone(sim),
        item = copy.tasks.find((x) => x.id === id)
      if (action === 'priority' && item) item.priority = value as Priority
      else if (action === 'issue') {
        add(copy, {
          kind: 'engineer',
          title: value,
          owner: id === 'auto' ? 'maya' : id,
          priority,
          files: extra
            .split(',')
            .map((f) => f.trim())
            .filter(Boolean),
          origin: 'operator',
          reason: 'Added by you',
        })
        describe('')
        scope('')
        show('')
      } else if (action === 'pause') copy.paused = !copy.paused
      else if ((action === 'answer' || action === 'custom') && item?.decision) {
        const blocked = item.reason
        item.decision.answer = value
        item.decision.answered = Date.now()
        for (const x of copy.tasks.filter((x) => x.reason === blocked)) {
          x.stage = 'Ready'
          x.reason = 'Decision received'
        }
        record(copy, 'Decided · ' + value, item)
      } else if (action === 'cancel' && item) {
        for (const x of subtree(copy, item)) x.stage = 'Stopped'
      } else if (action === 'name') copy.members[id] = value
      else {
        fail('This action needs a live team. Switch to Live to use it.')
        return
      }
      setSim(copy)
      choose('')
      return
    }
    working(true)
    try {
      await request({
        key: commandKey(),
        action,
        priority,
        id,
        value,
        extra,
        project: p?.id || '',
        version: byId(id)?.gen ?? -1,
      })
      choose('')
      if (action === 'start') {
        draft('')
        show('')
      }
      if (action === 'issue') {
        describe('')
        scope('')
        show('')
      }
      if (action === 'answer' || action === 'custom') show(id)
    } catch (e: any) {
      fail(e.message)
    } finally {
      working(false)
    }
  }
  function avatar(id: string) {
    return (
      <span
        className="avatar"
        style={{ background: names[people.indexOf(id)] }}
      >
        {s.members[id]?.slice(0, 1)}
      </span>
    )
  }
  function member(id: string, inLane = false) {
    const count = list.filter(
      (x) => x.owner === id && x.stage === 'Running',
    ).length
    const pending = list.find((x) => x.owner === id && x.stage !== 'Done')
    return (
      <button className="member" onClick={() => show(id)}>
        {avatar(id)}
        <span>
          <b>{s.members[id]}</b>
          <small>
            {id === 'lead' && !inLane
              ? 'Team lead'
              : count
                ? count + ' running'
                : pending?.stage || 'Available'}
          </small>
        </span>
      </button>
    )
  }
  const decisions = (
    <div className="decisions">
      {waiting.map((x) => (
        <div className="decision" key={x.id}>
          <div className="flex">
            <button className="plain tag" onClick={() => show(x.id)}>
              {x.id}
            </button>
            <b>{x.decision!.question}</b>
            <small>{s.members[x.owner]}</small>
          </div>
          {custom === x.id ? (
            <div className="flex">
              <Input
                label="Send"
                placeholder="Give instructions to the lead"
                send={(v) => act('custom', x.id, v)}
              />
              <button onClick={() => choose('')}>
                <X />
              </button>
            </div>
          ) : (
            <div className="flex wrap">
              {x.decision!.options.map((o) => (
                <button key={o} onClick={() => act('answer', x.id, o)}>
                  {o}
                </button>
              ))}
              <button className="plain" onClick={() => choose(x.id)}>
                Custom…
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
  const laneTasks = lanes
    ? list.filter((x) => !openOnly || x.stage !== 'Done')
    : []
  const shown = stages.filter((st) => laneTasks.some((x) => x.stage === st))
  function ancestor(x: Task): string {
    const seen = new Set<string>()
    while (!seen.has(x.id)) {
      seen.add(x.id)
      const ref = byId(x.parent || x.deps[0])
      if (!ref) break
      x = ref
    }
    return x.id
  }
  const groups = new Map<string, Task[]>()
  if (lanes && group === 'Member')
    for (const id of people)
      if (!openOnly || laneTasks.some((t) => t.owner === id)) groups.set(id, [])
  for (const x of laneTasks) {
    const key =
      group === 'Member'
        ? x.owner
        : group === 'Objective'
          ? 'Objective'
          : ancestor(x)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(x)
  }
  const tile = (x: Task) => (
    <button
      key={x.id}
      data-stage={x.stage}
      className={'tile ' + x.stage + (x.id === panel ? ' chosen' : '')}
      onClick={() => show(x.id)}
      title={x.title + ' · ' + waitReason(s, x)}
    >
      <span>
        <span className="mono">{x.id}</span> {subject(x)}
      </span>
      <small>
        {x.stage === 'Stopped' || x.stage === 'Running'
          ? detail(x)
          : x.stage === 'Waiting' && x.reason && !x.decision
            ? waitReason(s, x)
            : x.decision && !x.decision.answer
              ? 'Needs you'
              : x.kind === 'helper'
                ? '↳ ' + x.parent
                : children(s, x).length
                  ? '⑂ ' + children(s, x).length + ' linked'
                  : x.deps.length
                    ? 'After ' + x.deps.join(', ')
                    : x.files[0] || short(x.reason, 36) || x.kind}
      </small>
    </button>
  )
  const spaces = (id: string) => {
    select(id)
    show('spaces')
  }
  const info = (title: string, text?: string) =>
    text && (
      <section>
        <h4>{title}</h4>
        <pre>{text}</pre>
      </section>
    )
  const id = t?.id || ''
  const action = (label: string, a: string, v = '') => (
    <button onClick={() => act(a, id, v)}>{label}</button>
  )
  return (
    <main data-console={!!list.length && !lanes}>
      <header className="flex">
        <div className="brand">
          <Terminal />
        </div>
        <b>Engineering Team</b>
        <span className="divider">/</span>
        <strong className="project">
          {p ? friendly(p.source) : 'Overview'}
        </strong>
        <span className="grow" />
        <div className="switch">
          {!standalone && (
            <button data-on={!preview} onClick={() => view(false)}>
              Live
            </button>
          )}
          <button data-on={preview} onClick={() => view(true)}>
            Demo
          </button>
        </div>
        {preview ? (
          <button
            title="Reset demo"
            onClick={() => {
              setSim(demo())
              show('')
            }}
          >
            <RotateCcw />
          </button>
        ) : (
          <small className="status">
            <i className={connected ? 'Running' : 'Stopped'} />
            {connected ? 'On this Mac' : 'Connecting…'}
          </small>
        )}
        {!preview && (
          <button
            className="inbox-toggle"
            aria-label="Messages"
            title="Messages"
            data-on={panel === 'messages'}
            onClick={() => message(contact)}
          >
            <MessagesSquare />
            <span>Messages</span>
            {unread(s) > 0 && <b>{unread(s)}</b>}
          </button>
        )}
        <button title="Team settings" onClick={() => show('settings')}>
          <Settings2 />
        </button>
      </header>
      {error && (
        <div role="alert" className="banner flex">
          {error}
          <span className="grow" />
          <button onClick={() => fail('')}>
            <X />
          </button>
        </div>
      )}
      {busy && (
        <div className="banner">
          Confirm this action in the macOS dialog. The board will update after
          confirmation.
        </div>
      )}
      {preview && (
        <div className="strip">
          Interactive sample · Simulated agents and decisions · Changes reset
          with the demo
        </div>
      )}
      <div className="body">
        <div className="summary flex">
          {member('lead')}
          <div className="grow">
            <b>{p ? short(p.goal, 100) : 'What should the team build?'}</b>
            <small>
              {preview
                ? waiting.length
                  ? waiting.length +
                    ' open decisions · ' +
                    list.filter((x) => x.stage === 'Waiting').length +
                    ' tasks waiting. Independent work continues.'
                  : 'All decisions answered. Four tasks are ready to resume.'
                : p?.accepted
                  ? 'Accepted · changes retained in isolated worktree'
                  : p?.closed
                    ? 'Closed · evidence retained'
                    : p
                      ? 'Lead · ' +
                        s.members.lead +
                        '  /  ' +
                        activeTasks +
                        (activeTasks === 1 ? ' active task' : ' active tasks')
                      : 'Start with a sample repository or use a trusted local Git checkout.'}
            </small>
          </div>
          <div className="metrics">
            <b>{running}</b>
            <small>Engineers active</small>
          </div>
          <div className="metrics">
            <b>{helper}</b>
            <small>Helpers</small>
          </div>
          <div className="metrics">
            <b>
              {list.filter((x) => x.repairBase && x.stage === 'Done').length}
            </b>
            <small>Fixes done</small>
          </div>
          <button
            onClick={() => act('pause', '', String(!s.paused))}
            title="Pause new dispatch only"
          >
            {s.paused ? <Play /> : <Pause />}
            {s.paused ? 'Resume' : 'Pause'}
          </button>
        </div>
        {active && (
          <Overview
            state={s}
            connected={preview || connected}
            show={(id) => show(id)}
          />
        )}
        {!active && !preview ? (
          <section className="start">
            <div className="flex">
              <input
                placeholder={'Give ' + s.members.lead + ' an objective…'}
                value={goal}
                onChange={(e) => draft(e.target.value)}
              />
              <button className="primary" onClick={() => show('new')}>
                <Plus />
                New objective
              </button>
            </div>
          </section>
        ) : null}
        {waiting.length > 0 && (
          <section className="attention">
            <h3>
              <Clock3 />
              Needs you <em>{waiting.length}</em>
            </h3>
            {decisions}
          </section>
        )}
        <section className="board">
          <div className="flex bar">
            <div className="mode flex">
              <button
                data-on={mode === 'milestones'}
                onClick={() => setMode('milestones')}
              >
                Milestones
              </button>
              <button
                data-on={mode === 'queue'}
                onClick={() => setMode('queue')}
              >
                Queue
              </button>
              <button data-on={lanes} onClick={() => setMode('lanes')}>
                <Columns3 />
                Lanes
              </button>
              <button data-on={mode === 'dag'} onClick={() => setMode('dag')}>
                <Network />
                DAG
              </button>
              <button
                data-on={mode === 'activity'}
                onClick={() => setMode('activity')}
              >
                <MessagesSquare />
                Activity
              </button>
            </div>
            <span className="grow" />
            {lanes && (
              <>
                <button
                  aria-pressed={openOnly}
                  data-on={openOnly}
                  onClick={() => filterOpen(!openOnly)}
                >
                  Open only
                </button>
                <small>Group by</small>
                <select
                  aria-label="Group by"
                  value={group}
                  onChange={(e) => groupBy(e.target.value)}
                >
                  {['Member', 'Objective', 'Dependency'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </>
            )}
            {active && !preview && verification?.stage === 'Review' && (
              <button onClick={() => act('audit', verification.id)}>
                Find gaps
              </button>
            )}
            {active && (preview || lead?.stage === 'Done') && (
              <button onClick={() => show('assign')}>
                <Plus />
                Issue
              </button>
            )}
          </div>
          {mode === 'activity' ? null : list.length && mode === 'dag' ? (
            <DagView key={p!.id} s={s} selected={panel} show={show} />
          ) : list.length && !lanes ? (
            <Queue
              roadmap={mode === 'milestones'}
              s={s}
              selected={panel}
              show={show}
              priority={(x, v) => act('priority', x, v)}
            />
          ) : list.length ? (
            <div className="scroll" aria-label="Task lanes" role="region">
              {!shown.length ? (
                <p className="none">
                  No open tasks.{' '}
                  <button onClick={() => filterOpen(false)}>
                    Show completed
                  </button>
                </p>
              ) : (
                <div
                  className="grid"
                  style={{
                    gridTemplateColumns:
                      '124px repeat(' + shown.length + ',minmax(0,1fr))',
                  }}
                >
                  <div className="th">{group}</div>
                  {shown.map((st) => (
                    <div key={st} className="th">
                      <i className={st} />
                      {st}
                      <small>
                        {laneTasks.filter((x) => x.stage === st).length}
                      </small>
                    </div>
                  ))}
                  {[...groups].map(([g, row]) => {
                    const label = group === 'Member' ? s.members[g] : g
                    return (
                      <React.Fragment key={p!.id + group + g}>
                        <div className="rowhead">
                          {group === 'Member' ? (
                            member(g, true)
                          ) : (
                            <b>{g === 'Objective' ? short(p!.goal, 30) : g}</b>
                          )}
                        </div>
                        {shown.map((stage) => (
                          <LaneCell
                            key={stage}
                            stage={stage}
                            label={label}
                            tasks={row.filter((x) => x.stage === stage)}
                            tile={tile}
                          />
                        ))}
                      </React.Fragment>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="empty">
              <div className="avatars">
                {people.slice(1).map((o) => (
                  <React.Fragment key={o}>{avatar(o)}</React.Fragment>
                ))}
              </div>
              <h2>Four engineers ready</h2>
              <p>
                Run a small CSV export project to try parallel work, decisions
                and a combined test.
              </p>
              <div className="flex">
                <button
                  className="primary"
                  onClick={() => {
                    path('')
                    draft('')
                    show('new')
                  }}
                >
                  <Play />
                  Try live sample
                </button>
                <button onClick={() => view(true)}>Explore demo</button>
              </div>
            </div>
          )}
        </section>
        <div className="bottom" data-full={mode === 'activity'}>
          <AgentFeed
            key={p?.id}
            s={s}
            avatar={avatar}
            selected={panel}
            runId={runId}
            show={show}
            full={mode === 'activity'}
            expand={() => setMode('activity')}
          />
          <section>
            <h3>
              <BookOpen />
              Spaces
              <span className="grow" />
              <button className="plain" onClick={() => spaces('team')}>
                Manage <ChevronRight />
              </button>
            </h3>
            {['team', ...people].map((o) => (
              <button className="event" key={o} onClick={() => spaces(o)}>
                <BookOpen />
                <span>
                  {(o === 'team' && s.pages[o]?.auto
                    ? 'Team project log'
                    : s.pages[o]?.title) ||
                    (o === 'team'
                      ? 'Team project log'
                      : s.members[o] + ' · Notebook')}
                </span>
                <span className="grow" />
                <small>
                  {preview
                    ? 'Sample'
                    : s.pages[o]?.status ||
                      (automatic(o)
                        ? p?.space?.error
                          ? 'Retrying'
                          : 'Setting up'
                        : p?.space?.disabled?.includes(o)
                          ? 'Disconnected'
                          : 'Connect')}
                </small>
              </button>
            ))}
          </section>
        </div>
      </div>
      {panel && (
        <aside
          key={panel}
          className={panel === 'messages' ? 'inbox' : undefined}
        >
          <div className="flex bar">
            <h3>
              {t
                ? id + ' · ' + s.members[t.owner]
                : s.members[panel] ||
                  (
                    {
                      messages: 'Messages',
                      new: 'New objective',
                      assign: 'New issue',
                      settings: 'Team settings',
                      spaces: 'Spaces',
                    } as any
                  )[panel]}
            </h3>
            <span className="grow" />
            {!preview && (t || s.members[panel]) && (
              <button
                title="Open conversation"
                onClick={() => message(t?.owner || panel)}
              >
                <MessagesSquare />
                Message {s.members[t?.owner || panel]}
              </button>
            )}
            <button aria-label="Close" onClick={() => show('')}>
              <X />
            </button>
          </div>
          {panel === 'messages' && !preview && (
            <Inbox
              key={contact}
              s={s}
              id={contact}
              select={message}
              avatar={avatar}
              show={show}
              send={send}
              readReply={readReply}
              refresh={request}
              apply={(key) => act('apply', key)}
              busy={busy}
              error={error}
              drafts={drafts}
              change={(key, v) => setDrafts((old) => ({ ...old, [key]: v }))}
            />
          )}
          {panel === 'new' && (
            <>
              <h2>Brief {s.members.lead}</h2>
              <label>
                Objective
                <textarea
                  value={goal}
                  placeholder={sampleText}
                  onChange={(e) => draft(e.target.value)}
                />
              </label>
              <label>
                Git repository
                <input
                  value={repo}
                  onChange={(e) => path(e.target.value)}
                  placeholder="Leave blank for the export sample"
                />
              </label>
              <p>
                The lead chooses checks from your repository. An independent
                reviewer verifies the changes and sends issues back for repair.
                The team works on an isolated copy of committed HEAD. Only use
                repositories you trust. You decide whether to accept the result.
              </p>
              <p>
                Each objective gets a private ChatGPT Space. All agents share
                the project log, milestones, decisions and notebook handoffs.
                Messages stay local.
              </p>
              <p>
                Parallel work and automatic repairs use your Codex account until
                review or a blocker needs your input. You can pause or cancel at
                any time.
              </p>
              <button
                className="primary"
                disabled={!connected || (!!repo && !goal.trim())}
                onClick={() => act('start', '', goal, repo)}
              >
                <Play />
                {repo || goal ? 'Start objective' : 'Run live sample'}
              </button>
            </>
          )}
          {panel === 'assign' && (
            <>
              <label>
                Owner
                <select
                  value={assignee}
                  onChange={(e) => assign(e.target.value)}
                >
                  <option value="auto">Auto assign</option>
                  {people
                    .slice(1)
                    .filter((o) => o !== verification?.owner)
                    .map((o) => (
                      <option key={o} value={o}>
                        {s.members[o]}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Priority
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as Priority)}
                >
                  {priorities.map((p, i) => (
                    <option value={p} key={p}>
                      {p} · {['Blocking', 'Core', 'Standard', 'Polish'][i]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Deliverable and acceptance criteria
                <textarea
                  value={newTask}
                  onChange={(e) => describe(e.target.value)}
                />
              </label>
              <label>
                Allowed paths
                <input
                  value={files}
                  onChange={(e) => scope(e.target.value)}
                  placeholder="Comma separated, blank for read only"
                />
              </label>
              <p>
                Shared files wait for the current writer. New work triggers
                fresh verification before acceptance.
              </p>
              <button
                className="primary"
                disabled={!newTask.trim()}
                onClick={() => act('issue', assignee, newTask, files)}
              >
                Queue issue
              </button>
            </>
          )}
          {panel === 'settings' && (
            <>
              <h4>Usage</h4>
              <p>
                {turns.length} agent turns ·{' '}
                {turns
                  .reduce((n, r) => n + (r.tokens || 0), 0)
                  .toLocaleString()}{' '}
                reported parent tokens. Child usage may be additional. An
                assignment can include several reasoning steps. Pause prevents
                new dispatches.
              </p>
              <EffortStats s={s} />
              <h4>Roster</h4>
              {people.map((x) => (
                <div key={x}>{member(x)}</div>
              ))}
              {active && (
                <>
                  <h4>Objective</h4>
                  <p>{p.goal}</p>
                  <button onClick={() => act('close')}>
                    Close and retain changes
                  </button>
                </>
              )}
              <h4>History</h4>
              {s.projects.map((x) => (
                <p key={x.id}>
                  {x.id} ·{' '}
                  {x.accepted ? 'Accepted' : x.closed ? 'Closed' : 'Open'} ·{' '}
                  {x.goal}
                  <br />
                  {x.repo}
                  {x.result && (
                    <>
                      <br />
                      Verified worktree · {x.result}
                    </>
                  )}
                </p>
              ))}
            </>
          )}
          {s.members[panel] && (
            <>
              <Input
                key={panel}
                label="Rename"
                initial={s.members[panel]}
                send={(v) => act('name', panel, v)}
              />
              <button onClick={() => spaces(panel)}>
                <BookOpen />
                Notebook
              </button>
              {panel === 'lead' && (
                <ExecutionDetails value={p?.management?.execution} />
              )}
              <h4>Assignments and experience</h4>
              {list.filter((x) => x.owner === panel).map(tile)}
            </>
          )}
          {panel === 'spaces' && (
            <>
              <select value={selected} onChange={(e) => select(e.target.value)}>
                {['team', ...people].map((x) => (
                  <option key={x} value={x}>
                    {s.members[x] || 'Team project log'}
                  </option>
                ))}
              </select>
              <p>
                {automatic(selected)
                  ? 'All agents use this project Space. Milestones and handoffs update automatically. Add notes in separate paragraphs for the team. Messages stay local.'
                  : selected === 'team'
                    ? 'The team reads this page before each run. New decisions and accepted results are appended automatically. Use a dedicated page.'
                    : 'Only this member receives notebook excerpts. Use a private page. All sessions share your ChatGPT account.'}
              </p>
              {automatic(selected) && p?.space?.error && (
                <p role="status">
                  {p.space.error} · Working from local project data. Sync
                  retries automatically.
                </p>
              )}
              {page ? (
                <>
                  <h2>{page.title}</h2>
                  <p>
                    {page.status} · revision {page.seq}{' '}
                    {page.previous != null ? '→ ' + page.previous : ''}
                  </p>
                  {!page.auto && <pre>{page.error}</pre>}
                  <button onClick={() => bridge.openLink({ url: page.url })}>
                    Open page <ArrowUpRight />
                  </button>{' '}
                  <button onClick={() => act('sync', selected)}>
                    {page.status === 'Conflict'
                      ? 'Accept revision and retry'
                      : 'Refresh'}
                  </button>
                  <Input
                    key={selected}
                    label="Append"
                    placeholder="Add an approved note"
                    send={(v) => act('note', selected, v)}
                  />
                  <p>
                    {s.outbox.filter((x) => x.target === selected).length}{' '}
                    pending entries
                  </p>
                  <button onClick={() => act('remove', selected)}>
                    Disconnect
                  </button>
                </>
              ) : automatic(selected) ? (
                <p>Setting up shared context automatically…</p>
              ) : (
                <>
                  <Input
                    label="Connect"
                    placeholder="Existing page ID"
                    send={(v) => act('bind', selected, v)}
                  />
                  {selected === 'team' && (
                    <label>
                      Optional parent page in a Space
                      <input
                        value={parent}
                        onChange={(e) => under(e.target.value)}
                        placeholder="Parent page ID"
                      />
                    </label>
                  )}
                  <button
                    onClick={() =>
                      act(
                        'bind',
                        selected,
                        '',
                        selected === 'team' ? parent : '',
                      )
                    }
                  >
                    <Plus />
                    {selected === 'team' && parent
                      ? 'Create child page'
                      : 'Create private page'}
                  </button>
                </>
              )}
            </>
          )}
          {t && (
            <>
              {t.dismissed &&
                info(
                  'Dismissed by ' + s.members[t.dismissed.by],
                  t.dismissed.reason,
                )}
              {t.milestone && (
                <button
                  onClick={() => {
                    setMode('milestones')
                    open('')
                  }}
                >
                  {p?.milestones?.find((m) => m.id === t.milestone)?.title ||
                    'Milestones'}
                </button>
              )}
              <Digest t={t} r={run} s={s} />
              {t.dismissed ? null : mode === 'dag' ? (
                <Connections key={t.id} tasks={list} task={t} show={show} />
              ) : (
                <button onClick={() => setMode('dag')}>
                  <Network />
                  View in DAG
                </button>
              )}
              {active && (t.stage === 'Ready' || t.pending) && (
                <div className="flex">
                  <small>Priority</small>
                  {priorityPicker(t, (v) => act('priority', id, v))}
                </div>
              )}
              {t.decision &&
                info(
                  'Decision',
                  t.decision.question +
                    '\n' +
                    (t.decision.answer || 'Awaiting your answer'),
                )}
              {t.decision &&
                !t.decision.answer &&
                t.stage === 'Waiting' &&
                decisions}
              {run?.execution && <ExecutionDetails value={run.execution} />}
              {report && (
                <details key={run?.id}>
                  <summary>
                    {run && !run.end ? 'Full update' : 'Full handoff'}
                  </summary>
                  <pre>{report}</pre>
                </details>
              )}
              {run?.cohort && (
                <details>
                  <summary>
                    Integration group · {run.cohort.length} ·{' '}
                    {run.failures?.length || 0} failed checks
                  </summary>
                  <div className="flex wrap">
                    {run.cohort.map((id) => (
                      <button key={id} onClick={() => show(id)}>
                        {id}
                      </button>
                    ))}
                  </div>
                  {run.specialists?.map((w, i) => (
                    <div key={i}>
                      <ExecutionDetails value={w.execution} />
                      {info(
                        s.members[w.owner] + ' · ' + w.role,
                        (w.summary || 'Working') + '\n' + (w.thread || ''),
                      )}
                    </div>
                  ))}
                  {run.failures?.map((f, i) => (
                    <div key={i}>
                      {info(
                        f.hash.slice(0, 9) + ' · ' + f.members.join(' '),
                        f.result,
                      )}
                    </div>
                  ))}
                </details>
              )}
              {run?.results && (
                <details>
                  <summary>
                    {run.checksPassed === undefined
                      ? t.repairBase
                        ? 'Starting revision browser check'
                        : 'Check output'
                      : run.checksPassed
                        ? 'Checks passed'
                        : 'Checks failed'}{' '}
                    · Show output
                  </summary>
                  {info('Check results', run.results)}
                </details>
              )}
              <details>
                <summary>Brief &amp; scope</summary>
                {info(
                  ['lead', 'check'].includes(t.kind)
                    ? 'Verification plan'
                    : 'Acceptance',
                  t.check,
                )}
                {t.kind === 'lead' &&
                  t.stage === 'Done' &&
                  !verification &&
                  active &&
                  !preview && (
                    <details key={t.gen}>
                      <summary>Edit verification plan</summary>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void act(
                            'checks',
                            id,
                            String(
                              new FormData(e.currentTarget).get('commands'),
                            ),
                          )
                        }}
                      >
                        <label>
                          One command per line
                          <textarea name="commands" defaultValue={t.check} />
                        </label>
                        <button>Save plan</button>
                      </form>
                    </details>
                  )}
                {info('Scope', t.files.join('\n') || 'Read only')}
                {info('Instructions', t.input.join('\n'))}
              </details>
              {active && !t.dismissed && (
                <>
                  <h4>Controls</h4>
                  <div className="flex wrap">
                    {t.stage === 'Review' &&
                      run?.id === t.runs.at(-1)?.id &&
                      action('Accept verified result', 'accept')}
                    {t.stage === 'Stopped' && (
                      <>
                        {action(
                          run && !run.end
                            ? 'I inspected the prior attempt · retry'
                            : 'Retry fresh',
                          'retry',
                          run && !run.end
                            ? 'I inspected the prior attempt'
                            : '',
                        )}
                        {run?.thread && action('Recover history', 'recover')}
                      </>
                    )}
                    {t.hash &&
                      ['Review', 'Done'].includes(t.stage) &&
                      t.kind !== 'unblock' &&
                      t.kind !== 'review' &&
                      t.kind !== 'check' &&
                      action('Request review', 'review')}

                    {!['Done', 'Running', 'Review'].includes(t.stage) && (
                      <>
                        {action('Fresh thread', 'replace')}
                        {t.kind === 'engineer' && (
                          <select
                            aria-label="Reassign"
                            value={t.owner}
                            onChange={(e) =>
                              act('reassign', id, e.target.value)
                            }
                          >
                            {people
                              .slice(1)
                              .filter(
                                (x) =>
                                  !t.repairBase || x !== byId(t.parent!)?.owner,
                              )
                              .map((x) => (
                                <option key={x} value={x}>
                                  {s.members[x]}
                                </option>
                              ))}
                          </select>
                        )}
                      </>
                    )}
                    {!['Done', 'Stopped'].includes(t.stage) &&
                      action(
                        'Cancel subtree (' + subtree(s, t).length + ')',
                        'cancel',
                      )}
                  </div>
                  {t.stage !== 'Done' && t.kind !== 'check' && (
                    <Input
                      key={id}
                      label="Steer"
                      placeholder="Add instructions"
                      send={(v) => act('steer', id, v)}
                    />
                  )}
                  {t.kind === 'engineer' &&
                    !t.repairBase &&
                    t.stage === 'Ready' && (
                      <Input
                        label="Add helper"
                        placeholder="Read-only assignment"
                        send={(v) => act('helper', id, v)}
                      />
                    )}
                </>
              )}
              <details>
                <summary>Linked issues &amp; helpers</summary>
                {[
                  ...new Set([
                    ...(t.parent ? [t.parent] : []),
                    ...t.deps,
                    ...children(s, t).map((x) => x.id),
                  ]),
                ].map((x) => tile(byId(x)!))}
              </details>
              {run && (
                <>
                  <details>
                    <summary>Agent turns · {t.runs.length}</summary>
                    <div className="flex wrap">
                      {t.runs.map((r, i) => (
                        <button
                          key={r.id}
                          data-on={r === run}
                          onClick={() => focus(r.id)}
                        >
                          #{i + 1} · {when(r.start)}
                        </button>
                      ))}
                    </div>
                  </details>
                  <details>
                    <summary>Thread &amp; revision</summary>
                    {info('Thread', run.thread)}
                    {info('Turn', run.turn)}
                    {info('Worktree', run.dir)}
                    {info('Revision', run.hash || run.base)}
                    {info('Page references', run.refs?.join('\n'))}

                    {info('Turn error', run.error)}
                  </details>
                  <details>
                    <summary>Log · {run.messages.length} entries</summary>
                    {info('Run messages', run.messages.join('\n\n'))}
                  </details>
                  <details>
                    <summary>Diff &amp; export</summary>
                    {info('Changes', run.diff)}
                    {t.kind === 'check' &&
                      run.hash &&
                      p &&
                      info(
                        'Export full patch from Terminal',
                        'git -C "' +
                          run.dir +
                          '" diff --binary ' +
                          p.rev +
                          ' ' +
                          run.hash +
                          ' > ' +
                          p.id +
                          '.patch',
                      )}
                  </details>
                </>
              )}
            </>
          )}
        </aside>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Dashboard />)
