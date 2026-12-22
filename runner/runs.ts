import { randomUUID } from 'node:crypto'
import { message } from '../src/files.ts'
import {
  applyJudgement, buildPrompt, judgePrompt, readJudgement, readTurn, rubricsOf,
  type EvalCase, type Result, type Setup,
} from '../src/evals.ts'
import type { Cowork, Turn } from './cowork.ts'

export const defaultLimit = 100
export type RunRequest = {
  owner: string; versionId: string; skill: { name: string; body: string; draftName: string }
  callByName: boolean; useDraftName: boolean
  cases: EvalCase[]; setups: Setup[]; repeats: number
  // null is an explicit "No limit". Anything missing or invalid falls back to the default.
  limit?: number | null; moveChats: boolean
}
export type RunState = {
  id: string; owner: string; versionId: string; startedAt: number; setups: Setup[]
  status: 'running' | 'stopping' | 'done'; ending?: string; limit: number | null
  planned: number; finished: number; spent: number; unknownCosts: number
  current?: { caseId: string; setup: number; judging?: boolean }
  results: { setup: number; result: Result }[]; warnings: string[]
}

export function createRuns(cowork: Cowork) {
  let state: RunState | undefined
  let largest = 0

  function charge(run: RunState, turn: Turn | undefined) {
    const usage = turn?.doc.usage
    const credits = typeof usage?.credits === 'number' && usage.credits_complete !== false ? usage.credits as number : null
    if (credits === null) run.unknownCosts++
    else {
      run.spent += credits
      largest = Math.max(largest, credits)
    }
    return credits
  }

  // Cowork reports a turn's cost only when it ends, so the limit is checked before starting the next one.
  function blocked(run: RunState) {
    if (run.status === 'stopping') return 'Stopped by you.'
    if (run.limit === null) return
    if (run.unknownCosts) return 'Stopped because Cowork did not report what a turn cost, so the spending limit could not be checked.'
    if (run.spent >= run.limit) return `Stopped at the ${run.limit}-credit limit.`
    if (run.spent + largest > run.limit) return `Stopped before the ${run.limit}-credit limit. Another turn like the largest one so far (${largest.toFixed(1)}) would go over it.`
  }

  async function execute(run: RunState, request: RunRequest) {
    const failures = { count: 0 }
    for (let round = 0; round < request.repeats; round++) for (const item of request.cases) for (const [index, setup] of request.setups.entries()) {
      const stop = blocked(run)
      if (stop) return stop
      run.current = { caseId: item.id, setup: index }
      const name = setup.method === 'installed' && request.useDraftName ? request.skill.draftName : request.skill.name
      const skill = { name, body: request.skill.body }
      const context = { id: randomUUID(), item, method: setup.method, skill }
      let result: Result, turn: Turn | undefined
      try {
        turn = await cowork.send(buildPrompt(item, setup.method, skill, request.callByName), setup, run.id)
        result = readTurn(turn.doc, turn.transcript, context)
        failures.count = 0
      } catch (error) {
        result = readTurn({ terminal_status: 'error' }, undefined, context)
        result.note = message(error)
        failures.count++
      }
      charge(run, turn)
      const rubrics = rubricsOf(item)
      if (rubrics.length && ['pass', 'ungraded'].includes(result.outcome) && !blocked(run)) {
        run.current.judging = true
        try {
          const judge = await cowork.send(judgePrompt(item.prompt, result.reply, rubrics), { model: setup.model, effort: 'low', plugins: [], includeDefaults: false }, run.id)
          result = applyJudgement(result, readJudgement(String(judge.doc.text ?? ''), rubrics.length), charge(run, judge))
          await move(run, request, judge)
        } catch (error) {
          charge(run, undefined)
          run.warnings.push(`${item.id}: the AI judge failed. ${message(error)}`)
        }
      }
      run.results.push({ setup: index, result })
      run.finished++
      await move(run, request, turn)
      if (failures.count === 3) return `Stopped after three failures in a row. ${result.note}`
    }
    const lost = run.results.filter(({ result }) => result.outcome === 'incomplete')
    return lost.length ? `${lost.length} of ${run.results.length} runs don’t count. ${lost[0].result.note}` : 'All tests finished.'
  }

  async function move(run: RunState, request: RunRequest, turn?: Turn) {
    const conversation = turn?.doc.conversation_id
    if (!request.moveChats || typeof conversation !== 'string') return
    try { await cowork.moveToProject(conversation) }
    catch (error) {
      const warning = `A chat could not be moved to the evals project. ${message(error)}`
      if (!run.warnings.includes(warning)) run.warnings.push(warning)
    }
  }

  return {
    get state() { return state },
    start(request: RunRequest) {
      if (state && state.status !== 'done') throw new Error('A run is already in progress.')
      const { limit } = request
      const run: RunState = {
        id: randomUUID().slice(0, 8), owner: request.owner, versionId: request.versionId, startedAt: Date.now(), setups: request.setups, status: 'running',
        limit: limit === null ? null : typeof limit === 'number' && limit > 0 && Number.isFinite(limit) ? limit : defaultLimit,
        planned: request.repeats * request.cases.length * request.setups.length, finished: 0, spent: 0, unknownCosts: 0, results: [], warnings: [],
      }
      state = run
      largest = 0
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
