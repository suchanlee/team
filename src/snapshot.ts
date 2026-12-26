import type { State, Task } from './model.ts'

// Use the same projection for refreshes and action responses. Keep activity
// and DAG data in the overview, and include full evidence for the open task.
export function compactSnapshot(
  result: Record<string, unknown>,
  detail?: string,
) {
  const s = result.state as State | undefined
  if (!s) return result
  const compact = (t: Task): Task =>
    t.id === detail
      ? t
      : {
          ...t,
          input: t.input.slice(0, 1).map((x) => x.slice(0, 240)),
          runs: t.runs.map((r) => ({
            ...r,
            diff: undefined,
            results: r.results
              ?.split('\n')
              .filter((line) => /^(PASS|FAIL) ·/.test(line))
              .join('\n'),
            messages: r.messages.slice(-1),
            failures: undefined,
            specialists: r.specialists
              ?.slice(-1)
              .map((x) => ({ ...x, summary: x.summary?.slice(0, 150) })),
          })),
        }
  return {
    ...result,
    state: {
      ...s,
      tasks: s.tasks.map(compact),
      archive: s.archive?.map(compact),
    },
  }
}
