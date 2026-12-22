import type { Account } from '../runner/copilot.ts'
import type { Plugin } from '../runner/cowork.ts'
import type { ImproveRequest } from '../runner/improve.ts'
import type { RunRequest, RunState } from '../runner/runs.ts'
import type { Run, SkillEvals } from './evals'
import type { ImproveState } from './improve'
export type { Account, RunRequest, RunState }
export type RunnerSetup = { version: string; signedIn: boolean; models: string[]; plugins: Plugin[] }

// This file is only part of the build that the local runner serves.
async function call<T>(path: string, body?: unknown): Promise<T> {
  const token = document.querySelector<HTMLMetaElement>('meta[name="studio-token"]')?.content ?? ''
  let response
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'X-Studio-Token': token, ...body === undefined ? {} : { 'Content-Type': 'application/json' } },
    })
  } catch { throw new Error('The local runner is not responding. Check the terminal where you started it.') }
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

export const runner = {
  setup: () => call<RunnerSetup>('/api/setup'),
  state: () => call<RunState | null>('/api/run'),
  start: (request: RunRequest) => call<RunState>('/api/run', request),
  stop: () => call<RunState>('/api/run/stop', {}),
  copilot: () => call<Account>('/api/copilot'),
  improvement: () => call<ImproveState | null>('/api/improve'),
  improve: (request: ImproveRequest) => call<ImproveState>('/api/improve', request),
  stopImproving: () => call<ImproveState>('/api/improve/stop', {}),
  costs: (from: number, to: number) => call<Record<string, number>>('/api/costs', { from, to }),
}

export function mergeRun(evals: SkillEvals, state: RunState): SkillEvals {
  const runs = state.setups.flatMap((setup, index): Run[] => {
    const results = state.results.filter(entry => entry.setup === index).map(entry => entry.result)
    return results.length ? [{ id: `${state.id}-${index}`, createdAt: state.startedAt, source: 'runner', versionId: state.versionId, setup, results }] : []
  })
  const size = (list: Run[]) => list.reduce((sum, run) => sum + run.results.length, 0)
  const mine = evals.runs.filter(run => run.id.startsWith(state.id))
  return size(mine) === size(runs) ? evals : { ...evals, runs: [...evals.runs.filter(run => !mine.includes(run)), ...runs] }
}
