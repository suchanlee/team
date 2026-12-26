# Engineering Team

A local Codex sidebar plugin for one operator on one Mac. Iris leads four generalist engineers. Their names, task assignments, evidence and decisions persist in SQLite. Each task gets a Codex thread and an isolated Git worktree. The per-user service keeps working while the sidebar is closed and the Mac is awake.

[Open in Codex](codex://plugins/engineering-team@engineering-local/app/open_engineering_team?path=%2F) · [Demo in a standalone browser tab](plugin/index.html) · [Verification notes](docs/verification.md)

![Live prioritized issues and concurrent worker activity](docs/queue.png)

## Getting started

1. Open **Engineering Team** in the sidebar or ask Codex to open Engineering Team in a thread. If the entry is missing or displays **unknown MCP server 'engineering-team'**, finish any active turns, quit the ChatGPT desktop app with **⌘Q**, then reopen it. The sidebar can discover the new entry while the running extension host still has the old server list. Closing the panel or retrying the link reuses that host. You can check the installation separately with `node tests/host.ts`.
2. Choose **Demo** to explore the simulated export project without starting workers. Select a task or a member to inspect it. Decisions in the demo are local to the view.
3. Choose **Live → Try live sample → Run live sample**. Review the native macOS confirmation. This spends Codex usage on a small isolated Git fixture. The actual plan depends on the model. The CSV engineer should request a separator while the date engineer works.
4. Select an option or **Custom**. Live changes require a second, native confirmation. Custom instructions pass through the lead. The original wording stays in the handoff. **Fresh thread** on a waiting assignment lets you try context transfer before you answer.
5. Inspect **Combined verification** when it reaches **Review**. Inspect the diff, check results and independent review, then accept if satisfied. Acceptance records a verified revision. Nothing merges into the original repository. The inspector shows the retained worktree and a Terminal command for exporting the full patch.

For a real objective, enter the desired outcome and the absolute path to a trusted local Git repository. Include any acceptance criteria in ordinary language. The team copies committed HEAD. Local modifications, untracked files, and ignored dependencies are absent. Filesystem permissions for launchd can differ from Terminal permissions.

## Milestones

**Milestones** opens first. Iris groups related assignments under outcomes during planning. Existing objectives start from their original plan. Select a milestone to see its open work or delivered issues, then select an issue for its history. The count measures known issues within the milestone. New findings can reopen a milestone and change the percentage.

A code change counts once its integration lands. Merges, helpers, retries and recovery turns do not earn additional credit. **Independent verification** still reviews the complete project before acceptance. Ask Iris to move issues or create a milestone in **Messages**. For example, “Group E24 and E31 under a new milestone called Export reports.”

## Issue queue

The lead inventories the objective and writes a prioritized plan with owners, exact file paths, prerequisites and acceptance checks. **Queue** is the default. **Lanes** keeps the member, dependency and objective views. Search by issue ID, priority, owner, title or file. Use **Open** for unfinished work and **Queued** for jobs waiting to start.

- P0 covers blockers and data loss, P1 covers core workflows, P2 covers other required work and P3 covers polish. Use the priority dropdown on a queued row to change dispatch order. Work already in flight continues.
- Ready jobs run in separate worktrees, even when they edit the same lines. **After E…** points to an actual prerequisite. Jobs consuming another job’s output wait for its integration. Independent writers may proceed while the lead resolves a conflict.
- Choose **+ Issue** to add work. Select an engineer or leave **Auto assign** on. List allowed files, or leave the field empty for a read-only investigation. New work added during verification must clear another review before acceptance. A team member can also report new findings within the current scope at handoff.
- **Find gaps** on a reviewed project starts parallel, read-only coverage checks and reopens the queue. The reviewers compare the current implementation to the objective and submit independently testable issues.
- The agents panel displays each active turn with a timestamp, current operation and latest public update. Integration groups collapse under Iris. Choose **Show all** for the individual groups. An engineer can own several concurrent worktrees. Select any row for a [short status summary](docs/issue.png). Expand the brief, logs, checks or diff for the details. In a [narrow sidebar](docs/queue-narrow.png), scroll the agent cards horizontally.

## Compact lanes

**Lanes** shows populated stages and the latest completion in each row. Select **+N** to expand a stack, then **Less** to collapse it. **Open only** removes completed cards and rows with no unfinished work. Use **Group by** to switch between members, the whole objective and dependency groups. Select a task for full details.

The availability line counts engineers without open assignments. It distinguishes ready work, prerequisites, integration and review. The streams show active engineers, parallel integration groups, conflicts, checks and repairs. Select a stream to inspect a representative task. The independent reviewer can return a new batch of issues after checking the combined revision. The separate **Find gaps** action starts concurrent coverage audits from a reviewable revision.

## Messages

Open [**Messages**](docs/messages.png) in the Live header from any view. Choose Iris or any of the four engineers, or use **Message** in a task or member panel. Enter sends, Shift+Enter adds a line, and switching contacts keeps unsent drafts while the dashboard stays open. The [narrow layout](docs/messages-narrow.png) uses the message icon.

Replies appear as the agent writes. A block cursor marks an unfinished reply. You can switch conversations and return to catch up. Proposals, command receipts and unread counts appear after the agent finishes. If a turn fails, the error replaces the draft.

Each main agent has a persistent conversation, including before the first objective, between assignments, during verification, while paused and after closure. Separate contacts can answer concurrently. Follow-ups to one contact run in order. Leaving the sidebar does not stop replies. Agents can send important updates during work. Questions, blockers and handoffs also arrive here with unread counts and links to current tasks. The independent verifier continues in its own task thread.

- Ask Iris “What’s waiting on me?” or an engineer “What did your last test show?” Chat uses a read-only Codex turn and consumes account usage. Reading the inbox and asking a question need no work confirmation.
- Send work directions to Iris. For example, “Have Zoe review CSV escaping” or “Steer E42 to include empty rows.” During an open objective, Iris acts within the approved scope. Her response includes a service receipt for each applied command or an explanation for a rejected command. While paused, she answers questions only.
- Ask Iris to dismiss duplicate or obsolete work, including an item on hold. Give the issue ID and a reason. Dismissal retires open child work and preserves history and worktrees. Dependents missing a required handoff stay on hold for replanning. Find the record under **Queue → Dismissed**. Dismissal never substitutes for a successful check.
- Other engineers can propose changes. Select **Apply** and confirm in macOS to execute an engineer’s [proposal](docs/delegation.png). A changed task generation invalidates the old proposal. Independent verification cannot be steered.

Conversations and unread state live in the local team database. The chat resumes its Codex thread within an objective and uses current board data plus available team and personal Space context. A new objective or changed notebook binding can start a fresh model thread while retaining local history. Messages are not posted to Spaces. The service runs on this Mac, so delivery requires an awake Mac and access to Codex. These conversations are local to Engineering Team and do not provision native Dots.

## Activity

Open [**Activity**](docs/activity.png) or expand the feed below the board. **Updates** shows each active agent’s latest public report first, followed by recent handoffs, findings and decisions. Until an agent reports, the assignment title appears in its place. Clean merges update the original handoff. Select a message to see the full report and evidence from that turn, even when the same reviewer has run several times.

Use **All agents** to follow one agent, or **Log** to see recent scheduler and tool events. The [narrow view](docs/activity-narrow.png) keeps names and statuses visible alongside the messages.

## Dependency graph

Choose [**DAG**](docs/dag.png) next to **Queue** and **Lanes**, or select **View in DAG** inside a task. Read arrows from left to right. Solid arrows show prerequisites and handoffs. Dashed amber arrows point to [actual merge conflicts](docs/conflict.png). A resolved conflict retains its links and evidence. Dotted arrows show where an issue originated. A single verification task can receive many repairs.

**Open** keeps unfinished work and its reporting tasks in view. **All** includes completed work. The graph counts every task, including planning, helpers, audits and verification. Select a stack to expand tasks with matching connections. Hover to highlight a path, or select a task and choose **Trace** to isolate its ancestors and descendants. Open **Upstream** or **Downstream** in the inspector for all direct links, including shortcuts omitted from the drawing. Search by ID, title, owner or file and press Enter to step through matches. Drag to pan, use **Fit** for the full graph or click the zoom percentage to reset.

## Watching a live objective

Use the status panel above the lanes to see the current phase, what triggered it and what happens next. The issue count includes planned assignments and follow-ups. Helpers, lead interventions, repairs and final review appear separately. A worker card opens the latest turn and shows how recently it reported activity. The board refreshes about every two seconds. An **Offline** banner means the displayed state may be stale.

- Iris uses the same project thread for chat and scheduling decisions. Assignment changes, completions, blockers and three minutes of silence wake her. The service checks for changes every 15 seconds, coalesces events during a turn and requests a health check after five minutes of unchanged open work. A settled review waits for you. Each management turn uses Codex account usage.
- Iris can start a parallel batch, split work into new assignments, set owners and priorities, adjust prerequisites, request read-only reviews, steer workers, hold them, replace them and retry a safe blocked turn with new instructions. She can retain local project guidance for subsequent workers. The service confirms a turn ended before replacement. The latest automatic direction appears in **Activity**. **Log** lists individual operations.
- Iris sees idle engineers and eligible product areas throughout verification. On broad projects she can dispatch separate read-only audits while changes merge. An unchanged area is not offered again after its audit. A relevant merge makes it eligible for a fresh inspection. Each concrete finding returns to the prioritized queue. The queue favors lower workload and breaks ties using the least recent engineering assignment.
- Iris can turn immediate dispatch of findings on or off. With it enabled, newly validated independent findings can start during another lead turn. A stale check-in to one worker has no effect on another worker’s dispatch. Holds, pending decisions, recovery and real dependency waits still apply. Git integration remains ordered on the private branch. A browser startup timeout can be retried against the same unpublished candidate with all checks enabled.
- Iris directs scheduling, integration and verification. The planner, temporary specialists and mandatory independent reviewer use separate sessions. The service controls file permissions, validates dependencies, preserves cancelled jobs and decisions, and checks each command against the task generation Iris saw. An interruption with unknown status needs confirmation of termination. Unrecognized edits stay in their original worktree for inspection.
- Eligible staged drafts are restored into a fresh checkout, excluding only recognized newly added backup files. Recovery brings in newer integrated dependencies when Git can merge them cleanly. Iris dispatches a read-only investigation before the owner resumes. Failed reviews can request scoped repairs. All repairs still require independent verification.
- **Recovering** opens the lead investigation. **Repairing** opens the engineer’s fix. The latest completed repair and recovery link to the corresponding evidence. **Blocked** shows the reason and the next available action.

[Lead recovery](docs/recovery.png) · [Repair in progress](docs/repair.png) · [Narrow layout](docs/repair-narrow.png) · [Ready for review](docs/current.png)

## Parallel edits and integration

The service queues an **Integrate** task as each writing engineer or helper finishes. The private clone has one branch named `team-integration`. Iris sets a standing policy for group size, order, resolver and targeted or full early checks. She can group specific ready handoffs and direct their specialist. Independent groups merge and run checks in separate worktrees. The scheduler adjusts new group starts to local CPU load and memory. A group can split while the other groups keep working. Runtime and browser startup interruptions retry separately from failed assertions. Only the final Git reference update is atomic. The original repository remains untouched.

Git combines clean changes automatically. For a conflict, the team lead launches a dedicated Codex turn with both revisions, relevant handoffs, and the conflicting files. The agent can edit only those files. The service checks the index, file scope, unresolved markers and both parents before advancing the branch. Unexpected scope or index changes stop the merge for inspection. The service retains the individual commits and merge worktrees.

A failed group splits into smaller groups. Healthy changes can land while a specialist fixes the isolated regression within approved implementation files. If a repair still fails, the lead receives the blocker. The service runs the full verification plan and applicable offline browser checks before publishing. If another group lands first, the service merges the newer tip and checks the resulting revision again. Final independent review runs on the combined tip and can request further repairs. Acceptance requires a verified, unchanged tip. The original checkout stays untouched.

## Automatic verification

1. The lead inspects the repository, tests, manifests and CI. It proposes offline commands alongside the individual assignments. There is no language-specific default. The lead revises invalid check plans automatically.
2. Engineers run relevant checks in isolated worktrees. To inspect or optionally adjust the commands before integration, open the lead task and expand **Edit verification plan**. Use one command per line. Changes require native confirmation.
3. The service combines the revisions, runs the selected commands and records output for each attempt. Commands start in the read-only Codex sandbox. When a non-Git command reports a permission denial, the service retries that command in a disposable copy of the clean tracked files. The retry allows local artifacts inside the copy, disables network access and rejects changes to tracked inputs. The service records the denial and retry result and removes the copy. Each invocation has a two-minute timeout. Supported local runners are listed in `src/git.ts`. Shell chaining, arbitrary shell expressions and installations are excluded. A project that needs network access, persistent build outputs or external dependencies may require preparation.
   For a root `index.html`, a fresh Chromium context also loads the local static site, checks for browser errors and tries a visible page creation button when present. This check uses local files, blocks external requests and does not run a build or dev server. It requires a Playwright Chromium headless shell under the current user’s cache or a configured `CHROME` executable. A restored repair also receives the smoke result on its starting revision.
4. A fresh read-only reviewer inspects the integrated revision against the goal and recorded decisions. It can run additional checks and request a fix even after the planned checks pass. A failed check always prevents acceptance.
5. The reviewer can return a batch of scoped repairs. Each worker starts from the latest integrated revision available at dispatch. The full plan runs again on the repaired commit, followed by fresh independent review. The original repository stays untouched.
6. The team repeats repairs and fresh reviews without an app-imposed turn or repair limit. A blocked review goes back to the lead for assistance. Inspect **Agent turns** to compare the evidence. Only a verified, unchanged revision can be accepted. Unknown edits, missing permissions and ambiguous interrupted work can still require your help.

[New objective form](docs/new-objective.png) · [Verified result after a repair](docs/verified.png)

## Reasoning and native helpers

Team turns use GPT-6.3 Astra. Fast status questions and focused lookups start at low effort. Scoped changes start at medium. Scheduling, complex work, regression diagnosis and semantic conflicts use high. Planning and independent verification use xhigh. Iris and task owners can raise the starting effort. Repeated unresolved failures use max. A worker can request a higher level while preserving its thread and edits. This ends the current step and releases its helpers before the next step.

Native helpers operate within a parent's sandbox and checkout. Parents can ask for independent investigations, tests or disjoint edits, give follow-up instructions and interrupt obsolete work. The parent remains responsible for the final changes. The service validates scope and runs the usual integration and independent verification checks. Separate queued helper assignments still get their own worktrees.

Open an issue and expand its model line for reasoning changes and helper activity. **Released** means the parent runtime ended. **Team settings** compares measured first handoffs by starting effort. These figures reflect task difficulty and shared integration failures. Reported token counts exclude unreported child usage. Historical turns without metadata are excluded from comparisons.

Run `node tests/agents-live.ts` to exercise native helpers, follow-ups, escalation and independent review with real Codex turns in a disposable repository.

## Operating the team

- Independent jobs can run concurrently once their prerequisites are ready. Usage in Settings counts each agent step, including planning and successful reviews, as a turn. The token estimate uses the last report from each turn. The app has no fixed spending or concurrency cap. Jobs can consume Codex usage and local resources until the work finishes or you intervene. Provider quotas, host resources and per-command timeouts still apply.
- Lead plans must contain valid dependencies, precise file paths and acceptance checks. Independent jobs can start together. **+ Issue** also accepts follow-up work on existing paths. File scope is checked before committing. The worker can still make out-of-scope edits in its own copy, which are retained for inspection if rejected.
- Engineers can delegate distinct parts of an assignment to helpers. Helpers can subdivide the work again. Parent tasks wait for their children and integrate the results. A conservative title match reuses some overlapping read-only investigations. Semantically similar requests can still slip through.
- **Pause** stops new dispatches. **Cancel subtree** interrupts active turns and retains worktrees. **Steer** targets a running turn or adds instructions to a pending one. Use **Reassign** or **Fresh thread** when idle. A failed check retains the evidence from both the original handoffs and the repair attempts.
- Closing the objective retains the data and makes room for another objective. Check settings for previous repository paths and accepted worktrees. The main board shows the latest project. The agent identities persist across objectives. Each objective keeps its own Space.

## Space context

A live objective creates an owner-only ChatGPT Space with a project log and five notebooks. It never invites people or changes sharing permissions. The project log shows the objective and milestone counts. Each notebook shows current assignments and recent handoffs. Open **Spaces → Manage** to visit a page. Add team notes in separate paragraphs. If you edit the generated summary, the service keeps your edit and creates a new summary.

All agents, including helpers, integration specialists and the independent reviewer, get current local summaries and recent synced notes when their next turn starts. Pages are treated as reference material. The service refreshes automatically every 90 seconds and after decisions. It reads up to 15 recent log blocks and four per notebook, each up to 500 characters. Chat transcripts, tool output and previously withheld entries stay local. Do not include secrets in objectives, decisions, notes or handoffs.

If Pages is unavailable or sharing changes, work continues from local project data. The sidebar shows sync errors. The service verifies identity, Space membership and access, and only replaces an unchanged generated block. Decision and acceptance entries use stable IDs. An uncertain append requires review before retry. Disconnect persists for the objective. A new objective creates separate pages. Manually connected personal notebooks still supply only their assigned member. Previously supplied context cannot be recalled from existing turns.

To exercise the integration path, run `npm run live:pipeline` with a signed-in local Codex runtime. The fixture creates four independent Git commits, asks Iris to schedule two pairs, checks conflict resolution and a broken implementation, then verifies that the independent reviewer received the published tip. The original fixture checkout must remain clean.

## Architecture and limitations

The bundled React interface uses MCP Apps global and thread entrypoints. A stdio adapter reads committed SQLite snapshots directly so dashboard refreshes remain responsive during heavy work. Commands go through the per-user launchd service over a local Unix socket. Iris schedules team work. The service owns SQLite WAL state, Git, execution leases, the Space adapter and per-turn Codex App Server processes. Generation checks reject stale completions. Direct board controls request privileged actions through an AppKit confirmation dialog with Cancel as the default. Runtime permission escalation is denied. Only confirm actions you initiated and recognize.

Use trusted repositories and a trusted macOS account. File permissions protect the service from other users. A process running as you can read local records and worktrees. The system does not isolate mutually untrusted agents or defend against a compromised account. Notebook selection is logical. Agents share the same account. Keep secrets out of task briefs, notebooks, repositories and test output. The plugin never needs an API key pasted into a panel.

This pilot uses managed Codex task threads, including children, and no native Dot or Team Dot provisioning. It supports one active project at a time. There is no cloud execution during sleep, unattended release, automatic merge into the source checkout, multiple human identities or guaranteed desktop navigation to each thread. The inspector shows selected command and agent messages. It is not a complete Codex transcript.

## Build, update and recovery

This installation uses Apple Git, Swift, the signed-in CLI bundled with ChatGPT on macOS, and Homebrew Node at `/opt/homebrew/bin/node`. Node 24 or newer is needed. The platform can print an experimental SQLite warning. Run the following in the source directory.

```sh
npm ci
npm test
npm run build
npm run ui
./scripts/install.sh
```

The installer compiles the confirmation helper and bundles, registers the separate `engineering-local` marketplace and loads `local.engineering-team.service`. It backs up an existing database before replacement. The installed copy runs independently of the source directory. The installer refuses updates while a task is marked Running.

```sh
launchctl print "gui/$(id -u)/local.engineering-team.service"
tail -40 "$HOME/Library/Application Support/Engineering Team/service.log"
```

If a launch is interrupted, the next service quarantines claims that were running and pauses dispatch. Inspect the attempt, recorded thread and worktree. **Recover history** checks the matching turn before recording its terminal messages. It does not automatically commit interrupted work. Retry only after inspecting an ambiguous prior attempt. Retry cancelled children before their waiting parent, then resume dispatch. A fresh retry keeps the old worktree intact and starts from the recorded inputs. If a check failed because prerequisites were missing, supply a suitable prepared repo in a new objective.

Run `./scripts/uninstall.sh` after stopping any active work to unload the service and remove its plugin registration. SQLite, retained worktrees, private Pages and Codex thread history are preserved. Database backups live alongside `team.sqlite` under `~/Library/Application Support/Engineering Team`. For restoration, stop the service first, preserve the current database with its WAL and SHM files as a set, restore a known backup at the original path, then rerun the installer. Worktrees are separate from backups. Keep their paths intact.
