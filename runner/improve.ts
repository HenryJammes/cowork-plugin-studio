import { randomUUID } from 'node:crypto'
import type { EvalCase, Result, Setup } from '../src/evals.ts'
import { message } from '../src/files.ts'
import {
  applyChange, buildRequest, decide, evidence, hopeless, maxRounds, minimumRuns, patience, removedRules,
  type Final, type ImproveState, type Round,
} from '../src/improve.ts'
import type { Advisor } from './copilot.ts'
import type { Cowork } from './cowork.ts'
import { createTester, safeLimit } from './tester.ts'

export type ImproveRequest = {
  owner: string; versionId: string; skill: { name: string; body: string }; supportingFiles: number
  cases: EvalCase[]; setup: Setup; runs: number; limit?: number | null; moveChats: boolean
  // The account the user agreed to. The run is refused if GitHub Copilot is now signed in as someone else.
  consent: string; copilotModel: string; shareTests: boolean
}
const score = (results: Result[]) => ({ passed: results.filter(result => result.outcome === 'pass').length, graded: results.filter(result => ['pass', 'fail'].includes(result.outcome)).length })

export function createImprover(cowork: Cowork, advisor: Advisor, learnings: string) {
  let state: ImproveState | undefined, abort = new AbortController()

  async function execute(run: ImproveState, request: ImproveRequest) {
    const { cases, runs, setup, skill } = request
    const visible = cases.filter(item => !item.holdOut), held = cases.filter(item => item.holdOut)
    const tester = createTester(cowork, run, run.id)
    let tried = 0
    // What the hold-out check will cost, kept aside so the last version can still be checked.
    const cost = (count: number) => tried ? (run.spent - warmUp) / tried * count : 0
    const reserve = () => cost(held.length * runs * 2)

    const test = (body: string, item: EvalCase) => tester.run({ item, setup, skill: { name: skill.name, body }, callByName: false, moveChats: request.moveChats })

    async function measure(body: string, items: EvalCase[], best?: Result[]): Promise<{ results: Result[]; stopped?: string }> {
      const results: Result[] = []
      for (let round = 0; round < runs; round++) for (const item of items) {
        // One lost run is repeated once, because a platform error says nothing about the skill.
        for (let attempt = 0; attempt < 2; attempt++) {
          const stopped = tester.blocked()
          if (stopped) return { results, stopped }
          const { result } = await test(body, item)
          tried++
          run.finished++
          if (result.outcome === 'incomplete' && attempt === 0) { run.planned++; continue }
          results.push(result)
          break
        }
        if (best && hopeless(best, results, runs)) return { results }
      }
      return { results }
    }

    // The first run after a pause costs more. It is not counted, or every later version would look cheaper than the original.
    run.planned = visible.length * runs + 1
    await test(skill.body, visible[0])
    run.finished++
    const warmUp = run.spent
    const baseline = await measure(skill.body, visible)
    if (baseline.stopped) return baseline.stopped
    const unusable = baseline.results.find(result => result.outcome === 'incomplete' || result.outcome === 'ungraded')
    if (unusable) return `The current skill could not be measured, so there is nothing to improve on. ${unusable.note ?? 'A check could not be graded.'}`

    let body = skill.body, best = baseline.results, misses = 0, ending = `Stopped after ${maxRounds} suggestions.`
    for (let number = 1; number <= maxRounds; number++) {
      const needed = cost(visible.length * runs) + reserve()
      const stopped = tester.blocked() ?? (run.limit !== null && run.spent + needed > run.limit
        ? `Stopped before the ${run.limit}-credit limit. Testing another change${held.length ? ' and checking the hold-out tests' : ''} needs about ${Math.ceil(needed)} credits.` : undefined)
      if (stopped) { ending = stopped; break }
      run.phase = 'thinking'
      let advice
      try { advice = await advisor.propose(request.copilotModel, buildRequest(body, evidence(best, cases, setup, run.rounds, request), learnings), abort.signal) }
      catch (error) {
        ending = abort.signal.aborted ? 'Stopped by you.' : `GitHub Copilot could not suggest a change. ${message(error)}`
        break
      }
      run.copilot.requests++
      run.copilot.credits = run.copilot.credits === null || advice.credits === null ? null : run.copilot.credits + advice.credits
      const { done, missing, ...change } = advice.proposal
      if (missing && !run.missing.includes(missing)) run.missing.push(missing)
      if (done) { ending = 'GitHub Copilot found nothing else worth testing.'; break }

      const round: Round = { ...change, number, outcome: 'testing', why: '' }
      run.rounds.push(round)
      try {
        const candidate = applyChange(body, change)
        const lost = removedRules(body, candidate, true)
        if (lost.length) throw new Error(`It would drop a rule: “${lost[0]}”`)
        run.phase = 'testing'
        run.planned += visible.length * runs
        const { results, stopped } = await measure(candidate, visible, best)
        if (stopped) {
          Object.assign(round, { outcome: 'dropped', why: 'Not fully tested.' })
          ending = stopped
          break
        }
        const decision = decide(best, results, runs)
        Object.assign(round, { decision, why: decision.why, outcome: decision.keep ? 'kept' : 'dropped' })
        if (decision.keep) [body, best] = [candidate, results]
        misses = decision.keep ? 0 : misses + 1
      } catch (error) {
        Object.assign(round, { outcome: 'invalid', why: message(error) })
        misses++
      }
      if (misses === patience) { ending = `Stopped because ${patience} suggestions in a row brought no gain.`; break }
    }

    if (body !== skill.body) run.final = await confirm(run, body, baseline.results, best)
    return ending

    // Hold-out tests take no part in the search. They only decide whether the result is offered.
    async function confirm(run: ImproveState, body: string, before: Result[], after: Result[]): Promise<Final> {
      run.phase = 'final'
      const final = (offered: boolean, why: string, holdOut: Final['holdOut'] = null): Final =>
        ({ body, offered, why, holdOut, decision: decide(before, after, runs), removedRules: removedRules(skill.body, body) })
      if (!held.length) return final(true, 'You have no hold-out tests, so this was only checked on the tests it was tuned for.')
      run.planned += held.length * runs * 2
      const old = await measure(skill.body, held), next = old.stopped ? old : await measure(body, held)
      if (next.stopped) return final(true, 'The hold-out tests did not finish, so this was only checked on the tests it was tuned for.')
      const holdOut = { before: score(old.results), after: score(next.results) }
      const rate = ({ passed, graded }: { passed: number; graded: number }) => graded ? passed / graded : 0
      if (holdOut.after.graded < held.length * runs || holdOut.before.graded < held.length * runs) return final(true, 'Some hold-out runs did not count, so check this version carefully.', holdOut)
      const worse = held.some(item => rate(score(next.results.filter(result => result.caseId === item.id))) < rate(score(old.results.filter(result => result.caseId === item.id))))
      return worse ? final(false, 'It got fewer correct answers on the hold-out tests, so it is not offered.', holdOut) : final(true, 'The hold-out tests did as well as before.', holdOut)
    }
  }

  return {
    get state() { return state },
    async start(request: ImproveRequest) {
      const { account } = await advisor.account()
      if (!account) throw new Error('GitHub Copilot is not signed in.')
      if (account !== request.consent) throw new Error(`GitHub Copilot is now signed in as ${account}. Reload the page and agree again.`)
      const body = request.skill.body.replace(/\r\n?/g, '\n')
      const run: ImproveState = {
        id: randomUUID().slice(0, 8), owner: request.owner, versionId: request.versionId, startedAt: Date.now(), setup: request.setup, runs: request.runs, original: body,
        status: 'running', phase: 'baseline', limit: safeLimit(request.limit), spent: 0, unknownCosts: 0, finished: 0, planned: 0,
        rounds: [], missing: [], warnings: [], copilot: { account, model: request.copilotModel, requests: 0, credits: 0 },
      }
      state = run
      abort = new AbortController()
      void execute(run, { ...request, runs: Math.max(minimumRuns, request.runs), skill: { ...request.skill, body } }).catch(message).then(ending => {
        run.status = 'done'
        run.ending = ending
      })
      return run
    },
    stop() {
      if (state?.status !== 'running') return
      state.status = 'stopping'
      abort.abort()
    },
  }
}
