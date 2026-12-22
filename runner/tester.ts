import { randomUUID } from 'node:crypto'
import {
  applyJudgement, buildPrompt, judgePrompt, readJudgement, readTurn, rubricsOf,
  type EvalCase, type Result, type Setup,
} from '../src/evals.ts'
import { message } from '../src/files.ts'
import type { Cowork, Turn } from './cowork.ts'

export const defaultLimit = 100
// null is an explicit "No limit". Anything missing or invalid falls back to the default.
export const safeLimit = (limit: unknown) => limit === null ? null : typeof limit === 'number' && limit > 0 && Number.isFinite(limit) ? limit : defaultLimit

export type Budget = { limit: number | null; spent: number; unknownCosts: number; status: 'running' | 'stopping' | 'done'; warnings: string[] }
export type Test = { item: EvalCase; setup: Setup; skill: { name: string; body: string }; callByName: boolean; moveChats: boolean }

export function createTester(cowork: Cowork, budget: Budget, id: string) {
  let largest = 0

  function charge(turn: Turn | undefined) {
    const usage = turn?.doc.usage
    const credits = typeof usage?.credits === 'number' && usage.credits_complete !== false ? usage.credits as number : null
    if (credits === null) budget.unknownCosts++
    else {
      budget.spent += credits
      largest = Math.max(largest, credits)
    }
    return credits
  }

  // Cowork reports a turn's cost only when it ends, so the limit is checked before starting the next one.
  function blocked() {
    if (budget.status === 'stopping') return 'Stopped by you.'
    if (budget.limit === null) return
    if (budget.unknownCosts) return 'Stopped because Cowork did not report what a turn cost, so the spending limit could not be checked.'
    if (budget.spent >= budget.limit) return `Stopped at the ${budget.limit}-credit limit.`
    if (budget.spent + largest > budget.limit) return `Stopped before the ${budget.limit}-credit limit. Another turn like the largest one so far (${largest.toFixed(1)}) would go over it.`
  }

  async function move(turn: Turn, moveChats: boolean) {
    const conversation = turn.doc.conversation_id
    if (!moveChats || typeof conversation !== 'string') return
    try { await cowork.moveToProject(conversation) }
    catch (error) {
      const warning = `A chat could not be moved to the evals project. ${message(error)}`
      if (!budget.warnings.includes(warning)) budget.warnings.push(warning)
    }
  }

  async function run({ item, setup, skill, callByName, moveChats }: Test, onJudging?: () => void): Promise<{ result: Result; failed: boolean }> {
    const context = { id: randomUUID(), item, method: setup.method, skill }
    let turn: Turn
    try { turn = await cowork.send(buildPrompt(item, setup.method, skill, callByName), setup, id) }
    catch (error) {
      charge(undefined)
      return { result: { ...readTurn({ terminal_status: 'error' }, undefined, context), note: message(error) }, failed: true }
    }
    charge(turn)
    let result = readTurn(turn.doc, turn.transcript, context)
    const rubrics = rubricsOf(item)
    if (rubrics.length && ['pass', 'ungraded'].includes(result.outcome) && !blocked()) {
      onJudging?.()
      try {
        const judge = await cowork.send(judgePrompt(item.prompt, result.reply, rubrics), { model: setup.model, effort: 'low', plugins: [], includeDefaults: false }, id)
        result = applyJudgement(result, readJudgement(String(judge.doc.text ?? ''), rubrics.length), charge(judge))
        await move(judge, moveChats)
      } catch (error) {
        charge(undefined)
        budget.warnings.push(`${item.id}: the AI judge failed. ${message(error)}`)
      }
    }
    await move(turn, moveChats)
    return { result, failed: false }
  }

  return { run, blocked }
}
