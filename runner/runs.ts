import { randomUUID } from 'node:crypto'
import type { EvalCase, Result, Setup } from '../src/evals.ts'
import { message } from '../src/files.ts'
import type { Cowork } from './cowork.ts'
import { createTester, safeLimit, type Budget } from './tester.ts'

export type RunRequest = {
  owner: string; versionId: string; skill: { name: string; body: string; draftName: string }
  callByName: boolean; useDraftName: boolean
  cases: EvalCase[]; setups: Setup[]; repeats: number
  limit?: number | null; moveChats: boolean
}
export type RunState = Budget & {
  id: string; owner: string; versionId: string; startedAt: number; setups: Setup[]; ending?: string
  planned: number; finished: number
  current?: { caseId: string; setup: number; judging?: boolean }
  results: { setup: number; result: Result }[]
}

export function createRuns(cowork: Cowork) {
  let state: RunState | undefined

  async function execute(run: RunState, request: RunRequest) {
    const tester = createTester(cowork, run, run.id)
    let failures = 0
    for (let round = 0; round < request.repeats; round++) for (const item of request.cases) for (const [index, setup] of request.setups.entries()) {
      const stop = tester.blocked()
      if (stop) return stop
      const current: RunState['current'] = run.current = { caseId: item.id, setup: index }
      const name = setup.method === 'installed' && request.useDraftName ? request.skill.draftName : request.skill.name
      const { result, failed } = await tester.run({ item, setup, skill: { name, body: request.skill.body }, callByName: request.callByName, moveChats: request.moveChats }, () => { current.judging = true })
      run.results.push({ setup: index, result })
      run.finished++
      failures = failed ? failures + 1 : 0
      if (failures === 3) return `Stopped after three failures in a row. ${result.note}`
    }
    const lost = run.results.filter(({ result }) => result.outcome === 'incomplete')
    return lost.length ? `${lost.length} of ${run.results.length} runs don’t count. ${lost[0].result.note}` : 'All tests finished.'
  }

  return {
    get state() { return state },
    start(request: RunRequest) {
      const run: RunState = {
        id: randomUUID().slice(0, 8), owner: request.owner, versionId: request.versionId, startedAt: Date.now(), setups: request.setups, status: 'running',
        limit: safeLimit(request.limit), planned: request.repeats * request.cases.length * request.setups.length,
        finished: 0, spent: 0, unknownCosts: 0, results: [], warnings: [],
      }
      state = run
      void execute(run, request).catch(message).then(ending => {
        run.status = 'done'
        run.ending = ending
        run.current = undefined
      })
      return run
    },
    stop() { if (state?.status === 'running') state.status = 'stopping' },
  }
}
