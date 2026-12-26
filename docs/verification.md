# Pilot verification

Tested on this Mac with the bundled Codex CLI 0.180.0-alpha.5.1. The original pilot used disposable repositories outside the installed service database. The subsequent document workspace run used the installed service and its isolated project copy. No source checkout was merged, no remote was pushed, and no Space sharing grant changed.

## Persistent messages

Run `npm test` for local checks, including ordering, separate contacts, crash recovery, approval and stale proposals. With a signed-in Codex runtime, `node tests/chat-live.ts` exercises real turns in a temporary repository. It restarts the engine, resumes the lead thread, asks a second agent a question while dispatch is paused, delegates an investigation and steers the running engineer. The test checks that the requested marker arrives in the engineer’s unsolicited handoff.

`TEAM_CHAT=isolated node tests/browser.mjs` tests switching contacts, [approving a delegation](delegation.png), opening its receipt, messaging the assignee and the narrow layout. Only the isolated harness substitutes a confirmation callback. The installed dashboard was also tested with a read-only [status question](messages.png) while the live objective continued.

## Parallel integration

The upgrade preserved all 43 completed handoffs from the active batch and its reviewed base. The remaining seven issues ran simultaneously in [separate worktrees](dag.png) from `ebee22d8`. Each worker had a distinct Codex thread. Every merge ran the full command plan and the offline Chromium page-creation check. The [DAG](conflict.png) shows the lead resolving a real conflict.

| Merge task | Issue | Revision | Git result | Passing tests |
| --- | --- | --- | --- | ---: |
| E87 | E71 | `57a32493` | Clean | 102 |
| E88 | E69 | `58dd2c23` | Lead resolved database.test.js | 103 |
| E89 | E70 | `b92da19` | Lead resolved database.test.js | 105 |
| E90 | E85 | `3f497577` | Clean | 106 |
| E91 | E86 | `b86265da` | Lead resolved editor.css and editor.test.js | 108 |
| E92 | E68 | `93b2d4c0` | Lead resolved database.test.js | 109 |
| E93 | E84 | `304ad60b` | Lead resolved editor.css and editor.test.js | 110 |

Each of the five conflict resolutions had its own lead-owned Codex thread and a commit with the previous integration head and incoming writer as its two parents. Git ancestry checks on `304ad60b` found all 50 handoffs, and the nine new test names from the individual branches exactly matched the added tests in the integrated revision. The source checkout remained clean at its original commit. The team's independent product review is a separate step.

The deterministic suite passed 37 tests. These include prior-batch migration, refusal of unassigned resolver edits, unresolved markers and stale branch updates, dependency ordering, a lead diagnosis during active work, and the automatic repair path. The installed interface was tested at desktop and narrow sizes against the running service, including inspecting a resolved merge and expanding its test results. A fresh Codex extension host loaded the installed dashboard.

Two reproducible live scenarios use disposable Git repositories and the signed-in Codex account.

- `npm run live:conflict` uses two real Codex workers to change different flags on the same line. Git produced a conflict. A lead resolver combined both edits and a separate reviewer verified the result at `1e2f63f2`.
- `npm run live:regression` stages two independently passing changes to different files. Git merged them cleanly. The combined test caught duplicate export slots, an independent reviewer requested a repair, a Codex worker fixed it and fresh verification passed at `f30c6db4`.

## Prioritized queue

The second live objective resumed from revision `33c310c9`. Four parallel coverage checks reported 50 findings in the workspace shell, editor, database and storage. The initial assignments were distributed 13, 13, 12 and 12. The service dispatched four separate implementation turns, then picked up additional work after handoffs. These figures describe the observed queue at launch. Final product review is separate.

The installed bundle passed desktop and narrow Chromium checks for the [queue](queue.png), [inspector](issue.png), search, issue creation, priority changes, decisions and lane grouping. The UI harness used live data for read-only checks and the local demo for edits. A fresh Codex extension host opened the installed resource and read the service state. The new scheduler tests cover multi-issue review, priority, conflict resolution, dependency ordering, new findings during verification and a complete parallel audit through merged verification in disposable worktrees.

## Earlier document workspace release

The [installed board](current.png) reached **Ready for review** on revision `3700ed1c`. Four assignments, two lead recoveries, eight repairs and 28 total turns produced a verified local document workspace. The run passed 33 project tests, four syntax checks, whitespace verification, Chromium page creation and a fresh read-only review. The extended browser scenario passed against both the reviewed tree and the [standalone copy](../../document-workspace/index.html), including numeric database IDs. No acceptance or merge was performed.

The original run crossed two approval gates before the upgrade. Those gates have been removed. A separate test with scripted worker responses replayed 28 prior turns and executed another 11 turns using real Git worktrees and sandboxed syntax checks. It reached review after five repairs without a single operator command. Separate tests exercised 40 repair cycles, dispatch with 150 previous turns, 12 simultaneous eligible helpers, repeated lead diagnoses and automatic migration of a stopped review.

## Lead monitoring and live status

- The installed service resumed the previously stopped editor handoff. The lead restored three assigned editor files and excluded a macOS backup. The original draft stayed intact. The owner verified the handoff before integration.
- Chromium reproduced a page-creation exception after 18 passing tests. Repairs fixed callback wiring and stylesheet loading, rejected invalid stored blocks and prevented duplicate block IDs from overwriting edits. A further review caught a malformed nested table. The native confirmation authorized another bounded batch. The lead recovered the storage repair when a worker reported missing browser tooling. The worker then checked the result in WebKit.
- The installed MCP bundle was exercised from a browser harness with live state and recorded snapshots from recovery and repair. Tests include the task inspector, grouping, decisions, desktop and a 372-pixel-wide panel. A fresh Codex extension host checked the installed resource. These checks do not automate reopening an already loaded desktop panel.
- Run `node tests/workspace.mjs /absolute/path/to/workspace` from the plugin source to repeat the document workspace browser scenario with a clean profile. It covers text editing, page creation, search, navigation, checklists, table resizing, numeric properties, filters, saved views, sorting, persistence, nine malformed-storage cases and missing or duplicate IDs in both saved views and records. The browser reproduced accidental cross-record edits and linked view renames on previous builds, then passed the same tests after repair. It is specific to this project. The general service runs the smaller load and page-creation check.
- The team suite includes coverage for scope boundaries, restart and cancellation, recovery without modifying the original draft, check-in delivery failures, quiet turns, escalation, migration of previously capped objectives, browser failures and a recovered repair receiving Chromium evidence.

[Integrated checks](checks.png) · [Document workspace](workspace.png) · [Mobile navigation](workspace-mobile.png)

## Automatic verification update

- In the [installed form](new-objective.png), the objective and repository are the only inputs. The installed MCP bundle was tested against the running service using a browser host harness. A fresh Codex extension host also read the resource, called the opening tool and received live state.
- In the Node browser scenario, the lead chose the full suite and two syntax checks. All nine initial tests passed. The reviewer independently found an extended-year truncation bug. The assigned engineer fixed it and added two regression tests. The next review passed all eleven tests and both syntax checks. The browser accepted the verified revision. [Inspect the result](verified.png).
- In the Python scenario, the lead selected `python3 -m unittest discover -v` from repository instructions. The fixture injected an off-by-one error after the engineer's handoff. The check failed with `9 != 10`. A different member diagnosed it and assigned the original engineer a repair. The unchanged suite passed, a fresh reviewer approved the repaired commit, and acceptance preserved the original checkout.
- Additional deterministic coverage includes invalid plan correction, obsolete form payloads, optional plan edits, command validation, mixed check outcomes, independent review after green tests, continued review beyond the former repair cap and refusal of out-of-scope repairs.
- Both live scenarios used real Codex turns, disposable databases and simulated approval callbacks. Native confirmation and a full relaunch of an already-open sidebar were outside the test harness.

## Observed results

| Surface | Result |
| --- | --- |
| Local installation | A fresh App Server discovered the new plugin and both global and thread entrypoints. The installed MCP bundle returned live state from launchd. Uninstall preserved SQLite. Reinstall and an in-place upgrade both succeeded. |
| Live agent execution | The first export run overlapped two engineers, resumed the original CSV thread after a decision, ran a read-only helper and passed both combined tests. A separate run routed exact custom instructions through the lead. A third run reached three concurrent turns and surfaced duplicated review work. |
| Live UI workflow | Chromium drove the real bundled UI with a test host and a disposable engine using real Codex workers. The run started the sample, requested a fresh thread, answered the separator decision, checked the combined diff and accepted the result. The test was repeated successfully. The confirmation callback in this isolated harness was simulated. |
| Runtime controls | A live read-only turn accepted steering, was interrupted and returned an interrupted status through a new App Server connection. Worker discovery omitted the engineering-team and connected-app tools. |
| Spaces | A private pilot page was created through the managed Pages adapter. Access, append and read-back worked. A second publication recorded the verified run. Rereading returned the same three blocks. Conflict and grant loss used synthetic data. No working team bindings were installed. |
| Browser views | The installed bundle passed metadata, snapshot, sample, expansion, grouping, decision and narrow layout checks using an MCP host harness. Desktop and 367-pixel views were inspected in light and dark themes. |
| Deterministic suite | Type checking and 24 tests passed. Coverage includes graph validation, duplicate review reuse, four saturated parents with twelve helpers, overlapping claims, cancellation generations, duplicate answers, denied actions, authentication changes, restart, backup restore, Space conflicts, assignment checks and two green isolated changes whose combined check fails. |

## Fixes from testing

The browser test uncovered a missing UUID helper in an embedded context. Action IDs now use random bytes available in the frame. The scheduler now avoids repeating matching read-only investigations, includes parent prerequisites in helper work and checks the actual combined revision during review. The desktop layout makes room for an open inspector. Demo decisions release all affected rows. The installed service rejects a changed ChatGPT identity before sending additional prompts.

## Verification boundaries

The desktop deep link was invoked, but the desktop did not expose a controllable MCP app tab for this session. The actual sidebar icon, live AppKit confirmation clicks and restoration after a full desktop relaunch remain unverified. The isolated browser harness deliberately avoids approving real desktop dialogs. The test simulated service loss with durable in-flight records. It did not kill a production agent during a write. The four-parent stress test exercised scheduler state, not twelve simultaneous paid model calls. The pilot does not claim a measured improvement over a single engineer or guarantee semantic deduplication.

## Reproduction

```sh
npm test
npm run build
npm run ui
CHECK_LIVE=1 node tests/browser.mjs "$HOME/.codex/plugins/cache/engineering-local/engineering-team/1.0.0"
```

The next commands use the signed-in Codex account and consume usage. Live model behavior varies. The browser checks expect the sample to ask for a separator and end with a passing suite and an independent review. The number of tests can change as the team adds coverage. The harness uses the locally installed Playwright Chromium headless shell, or the executable in `CHROME`.

```sh
npm run controls
npm run live -- helper
npm run live -- custom
npm run live:ui
npm run live:repair
```

[Sample overview](overview.png) · [Narrow layout](thread.png) · [Combined check from the live UI harness](verified.png)

## Desktop startup diagnosis

The first desktop launch used an extension host created before installation. Both the resource read and the opening tool call failed with `unknown MCP server 'engineering-team'`. An isolated installation reproduced the same failure. Config reload and plugin reconciliation retained the stale host. A fresh host in the same process and a fresh process both loaded the actual dashboard. The installer now checks resource loading, the opening tool and the service snapshot using a fresh ephemeral host. Only a desktop relaunch can be verified by opening the sidebar again on this Mac.

## Autonomous recovery

Run `node --test tests/recovery.test.ts` with the Codex CLI configured. The SQLite case uses real sandbox invocations and Git repositories. It checks a file-backed database round trip, denied writes outside the copy, cleanup, a genuine failing assertion and modification of a tracked input. The scheduler cases simulate agent replies for rejected plans and repair batches, interrupted handoffs, silence, stale guidance and a dependency cycle.

Replaying the failed review on revision `52a586e75` reproduced the permission denial creating a temporary SQLite directory. The isolated retry passed all 556 tests. The six syntax checks and whitespace check passed and the original verification worktree remained clean.

The deployed service recovered E257 using the latest integrated store and the preserved navigation draft. Both the E266 integration and E22 independent review (generation 50) recorded the temporary-directory denial and automatically retried on revision `35482ab7c3`. Each passed 564 tests, six syntax checks, the whitespace check and the browser page-creation smoke test. These results cover the planned checks. The reviewer can still discover additional issues.

## Lead scheduling

Run `npm test` for the scheduler invariants and `npm run live:lead` for an isolated project with real Codex turns. The live harness uses the same operator chat handler and management thread as the sidebar. It rejects unexpected approval requests. It asks Iris to schedule Maya, delivers a steering instruction during her turn, and checks that the final report contains the requested label. It then introduces a read-only follow-up with a missing path. A successful run requires a blocked outcome, corrective guidance from Iris, a successful second handoff and independent review. The original checkout must remain clean.

Use `npm run live:lead -- --reassign` to replace the steering step with a live interruption and reassignment. Verify the first turn ended before the replacement started, with one assignment retained.

On the installed project, Iris released E291 and delivered a live request for before-and-after evidence via her existing conversation. Noah included the results of the six stale Trash confirmation cases. E292 integrated revision `5aec25728`. The 600 tests, syntax checks, whitespace check and browser smoke test passed. The independent reviewer subsequently requested another persistence recovery check.

Observed with real Codex turns, the live steering label reached Maya’s handoff. In a separate run, Zoe took over the same assignment once Maya’s interruption was confirmed, with no overlap. For the missing-path case, Kai reported that `csv-adapter.js` did not exist. Iris sent the corrected `csv.js` path on a retry without an operator command. Kai completed the task and independent review passed. The service rejected an earlier automatic steer after Kai made progress. Iris acted on the updated state.

## Parallel dispatch and discovery

On the active project, the first four parallel investigations produced 47 engineering handoffs. Maya, Kai and Zoe each finished 12 and Noah finished 11. These counts refer to worker handoffs. Each change still goes through ordered integration and independent verification.

After the upgrade Iris enabled immediate dispatch of eligible findings, commissioned four more independent audits and retried E347 on the original unpublished commit `ed3b90ee66`. All 615 tests and the browser check passed on that candidate. The next merges started while the audits ran. Regression tests cover stale steering, unrelated completions, area-specific reinspection, holds, dependencies, review readiness and retrying the same merge candidate.
