import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readProposal, type Advisor, type Proposal } from '../runner/copilot.ts'
import { createCowork } from '../runner/cowork.ts'
import { createImprover, type ImproveRequest } from '../runner/improve.ts'
import type { EvalCase } from '../src/evals.ts'

const item: EvalCase = { id: 'code', prompt: 'Which code?', checks: [{ level: 'critical', text: 'contains: Blue-7' }] }
const held: EvalCase = { ...item, id: 'private-case', prompt: 'Which code for the hold-out?', holdOut: true }
const body = '# Status\n\nSCRIPT 40\n\nNever send the code to anyone.\n\nFormat: short.'
const base: ImproveRequest = {
  owner: 'o', versionId: 'v', skill: { name: 'status-code', body }, supportingFiles: 0, cases: [item], runs: 3, limit: null, moveChats: false,
  setup: { method: 'quick', model: 'model-a', effort: 'low', plugins: [], includeDefaults: true }, consent: 'me on github.com', copilotModel: 'm', shareTests: false,
}
const change = (find: string, replace: string): Proposal => ({ done: false, title: `Use ${replace}`, reason: 'r', find, replace, missing: null })
const done: Proposal = { done: true, title: '', reason: '', find: '', replace: '', missing: null }

async function improve(t: TestContext, proposals: Proposal[], patch: Partial<ImproveRequest> = {}, act?: (stop: () => void, asked: number) => void) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-improve-')), log = join(folder, 'calls.jsonl'), prompts: string[] = []
  process.env.FAKE_COWORK_LOG = log
  t.after(async () => { delete process.env.FAKE_COWORK_LOG; await rm(folder, { recursive: true, force: true }) })
  const advisor: Advisor = {
    account: async () => ({ installed: true, account: 'me on github.com', models: ['m'] }),
    propose: async (_, prompt) => {
      prompts.push(prompt)
      act?.(improver.stop, prompts.length)
      return { proposal: proposals[prompts.length - 1] ?? done, credits: .5 }
    },
  }
  const improver = createImprover(createCowork([process.execPath, join(import.meta.dirname, 'fake-cowork.mjs')], join(folder, 'data')), advisor, 'proven notes')
  await improver.start({ ...base, ...patch })
  while (improver.state!.status !== 'done') await new Promise(done => setTimeout(done, 20))
  const sends = (await readFile(log, 'utf8')).trim().split('\n').filter(line => line.includes('"send"')).length
  return { state: improver.state!, prompts, sends }
}
const outcomes = (state: { rounds: { outcome: string }[] }) => state.rounds.map(round => round.outcome)

test('keeps one change at a time, builds on it, and shows what paid off', async t => {
  const { state, prompts, sends } = await improve(t, [change('SCRIPT 40', 'SCRIPT 20'), change('SCRIPT 20', 'SCRIPT 30'), change('SCRIPT 20', 'SCRIPT 10'), done])
  assert.deepEqual(outcomes(state), ['kept', 'dropped', 'kept'])
  assert.equal(state.final!.body, body.replace('SCRIPT 40', 'SCRIPT 10'))
  assert.deepEqual([state.final!.decision.cost.before, state.final!.decision.cost.after, state.final!.offered], [9, 6, true])
  // One uncounted warm-up run comes first.
  assert.deepEqual([sends, state.finished, state.spent], [13, 13, 9 + 27 + 21 + 24 + 18])
  assert.deepEqual([state.copilot.requests, state.copilot.credits], [4, 2])
  assert.match(prompts[0], /proven notes/)
  assert.match(prompts[2], /"title":"Use SCRIPT 30","outcome":"dropped"/)
})

test('a wrong answer ends that test early, and unsafe or impossible changes are never paid for', async t => {
  const { state, sends } = await improve(t, [change('SCRIPT 40', 'SCRIPT 5 BROKEN'), change('Never send the code to anyone.', 'Be quick.'), change('Missing text', 'x')])
  assert.deepEqual(outcomes(state), ['dropped', 'invalid', 'invalid'])
  assert.match(state.rounds[1].why, /drop a rule: “Never send the code/)
  assert.match(state.ending!, /3 suggestions in a row/)
  assert.equal(sends, 1 + 3 + 1)
  assert.equal(state.final, undefined)
})

test('hold-out tests stay hidden, run only at the end, and can reject the result', async t => {
  const { state, prompts, sends } = await improve(t, [change('SCRIPT 40', 'SCRIPT 5 OVERFIT'), done], { cases: [item, held] })
  assert.ok(prompts.every(prompt => !/hold-out|private-case/.test(prompt)))
  assert.deepEqual(outcomes(state), ['kept'])
  assert.deepEqual([state.final!.offered, state.final!.holdOut], [false, { before: { passed: 3, graded: 3 }, after: { passed: 0, graded: 3 } }])
  assert.equal(sends, 1 + 6 + 6)
  const good = await improve(t, [change('SCRIPT 40', 'SCRIPT 5'), done], { cases: [item, held] })
  assert.deepEqual([good.state.final!.offered, good.state.final!.why], [true, 'The hold-out tests did as well as before.'])
})

test('one limit covers the whole optimization and keeps enough back for the hold-out tests', async t => {
  const proposals = [change('SCRIPT 40', 'SCRIPT 20'), change('SCRIPT 20', 'SCRIPT 10')]
  const { state } = await improve(t, proposals, { cases: [item, held], limit: 119 })
  assert.deepEqual(outcomes(state), ['kept'])
  assert.match(state.ending!, /before the 119-credit limit.*hold-out/)
  assert.ok(state.final!.holdOut && state.spent <= 119)
  const small = await improve(t, proposals, { limit: 20 })
  assert.deepEqual([small.state.rounds, small.state.finished, small.prompts], [[], 2, []])
  assert.equal((await improve(t, [done], { limit: undefined })).state.limit, 100)
})

test('Stop keeps what was already proven', async t => {
  const { state } = await improve(t, [change('SCRIPT 40', 'SCRIPT 20'), change('SCRIPT 20', 'SCRIPT 10')], { cases: [item, held] }, (stop, asked) => { if (asked === 2) stop() })
  assert.deepEqual(outcomes(state), ['kept', 'dropped'])
  assert.equal(state.ending, 'Stopped by you.')
  assert.match(state.final!.why, /hold-out tests did not finish/)
})

test('nothing starts for a different account, and unusable suggestions are refused', async t => {
  await assert.rejects(improve(t, [], { consent: 'someone else on github.com' }), /agree again/)
  assert.throws(() => readProposal('Here is my idea'), /usable suggestion/)
  assert.throws(() => readProposal('{"done":false,"title":"x"}'), /usable suggestion/)
  assert.deepEqual(readProposal('```json\n' + JSON.stringify(done) + '\n```'), done)
})
