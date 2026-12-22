import test from 'node:test'
import assert from 'node:assert/strict'
import { applyJudgement, buildPrompt, estimate, evalsOf, exportCases, grade, importCases, importResults, readJudgement, readTurn, summarize, versionId, type EvalCase, type Run, type Setup } from '../src/evals.ts'
import { changeSkill, editSkill, encode, newManifest, newSkill, readSkill, withSkills } from '../src/model.ts'
import { buildProject, draftPackage, packageFiles } from '../src/packages.ts'

const body = '# Status\n\nAnswer **Blue-7**.'
const skill = { name: 'status-code', body }
const item: EvalCase = { id: 'code', prompt: 'Which status code is current?', checks: [{ level: 'critical', text: 'contains: Blue-7' }] }
const context = { id: 'r1', item, method: 'installed' as const, skill }
const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString()
const use = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input })
const answer = (id: string, content: string, error = false) => ({ type: 'tool_result', tool_use_id: id, is_error: error, content })
const loaded = (text: string, version = '1.0.5') => `Skill loaded.\nBase directory for this skill: /mnt/shared/plugins/T_1/${version}/skills/status-code\n\n${text}`

function transcript(...records: [type: string, seconds: number, content: unknown, duration?: number][]) {
  return records.map(([type, seconds, content, duration]) => JSON.stringify({
    type, timestamp: at(seconds), tool_duration_ms: duration, message: { role: type, content },
  })).join('\n') + '\n' + JSON.stringify({ type: 'assistant', timestamp: '', message: { content: [] } })
}
const turn = (patch = {}) => ({
  terminal_status: 'ok', text: 'The code is Blue-7.', duration_seconds: 20, conversation_id: 'tenant:user:cw-1', tool_trace: [], files: [],
  usage: { credits: 5, credits_complete: true, input_tokens: 6, cache_read_tokens: 100, cache_creation_tokens: 50, output_tokens: 9, credits_by_model: { 'model-a': 5 } }, ...patch,
})

test('eval data follows a renamed skill but never enters the plugin ZIP', () => {
  const plain = withSkills(buildProject(newManifest('Kit'), {}), [newSkill('status-code', 'Look up a code', body)])
  const evals = { ...evalsOf(plain.skills[0]), cases: [item] }
  const project = withSkills(plain, [{ ...plain.skills[0], evals }])
  assert.deepEqual(packageFiles(project), packageFiles(plain))
  const renamed = changeSkill(project.skills[0], editSkill(project.skills[0].raw, 'name', 'state-code'))
  assert.deepEqual(renamed.evals?.cases, [item])
})

test('skill versions change with instructions or files, not with tests or line endings', () => {
  const first = newSkill('status-code', 'Look up a code', body)
  assert.equal(versionId({ ...first, evals: { ...evalsOf(first), cases: [item] } }), versionId(first))
  assert.equal(versionId({ ...first, raw: first.raw.replaceAll('\n', '\r\n') }), versionId(first))
  assert.notEqual(versionId({ ...first, raw: first.raw + 'Be brief.' }), versionId(first))
  assert.notEqual(versionId({ ...first, files: { 'notes.md': encode('A') } }), versionId({ ...first, files: { 'notes.md': encode('B') } }))
})

test('a draft package has its own identity, a newer version each time and only the tested skill', () => {
  const project = withSkills(buildProject(newManifest('Kit'), {}), [newSkill('other', 'Other', ''), newSkill('status-code', 'Look up a code', body)])
  const one = draftPackage(project, 1, Date.UTC(2026, 5, 1)), two = draftPackage(project, 1, Date.UTC(2026, 5, 1, 0, 1))
  assert.notEqual(one.manifest.id, project.manifest.id)
  assert.equal(one.manifest.id, two.manifest.id)
  assert.ok(Number(two.manifest.version.split('.')[2]) > Number(one.manifest.version.split('.')[2]))
  assert.deepEqual(one.manifest.agentSkills, [{ folder: './skills/status-code-draft' }])
  assert.equal(readSkill(one.skills[0].raw).body, body)
  assert.equal(readSkill(project.skills[1].raw).name, 'status-code')
})

test('checks grade the reply and tools and leave invalid checks ungraded', () => {
  const evidence = { reply: 'Total: 42 items', seconds: 12, tools: ['Search M365', 'Skill'], denied: ['mcp__mail__SendMail'], files: ['output/Plan.xlsx'] }
  const passed = (text: string) => grade({ level: 'critical', text }, evidence).passed
  for (const text of ['contains: total', 'not_contains: error', 'contains_any: 7, 42', 'regex: (?i)TOTAL: \\d+', 'max_words: 3', 'max_seconds: 12',
    'tool_called: mcp__m365__SearchM365', 'tool_sequence: SearchM365 > Skill', 'file_created: *.xlsx']) assert.equal(passed(text), true, text)
  for (const text of ['contains: 43', 'min_words: 4', 'max_seconds: 11', 'tool_called: SendMail', 'tool_not_called: SendMail', 'tool_sequence: Skill > SearchM365'])
    assert.equal(passed(text), false, text)
  for (const text of ['regex: (', 'max_words: ten', 'contains:', 'Is it polite?']) assert.equal(passed(text), null, text)
  assert.equal(grade({ level: 'critical', text: 'max_seconds: 5' }, { ...evidence, seconds: null }).passed, null)
})

test('a transcript splits the time, lists steps and proves which skill version ran', () => {
  const log = transcript(['user', 0, 'request'], ['assistant', 2, [use('a', 'skill', { skill: 'status-code' })]], ['user', 2.5, [answer('a', loaded(body))], 500],
    ['assistant', 10, [use('b', 'Bash', { command: 'python run.py' })]], ['user', 12, [answer('b', 'failed', true)], 2000],
    ['assistant', 13, [use('c', 'Bash', { command: 'python run.py' })]], ['user', 14, [answer('c', 'ok')], 1000], ['assistant', 17, [{ type: 'text', text: 'Blue-7' }]])
  const result = readTurn(turn(), log, context)
  assert.equal(result.outcome, 'pass')
  assert.deepEqual(result.timeline, { startup: 3, writing: 10.5, script: 3, data: .5, answer: 3 })
  assert.equal(Object.values(result.timeline!).reduce((sum, value) => sum + value), result.seconds)
  assert.equal(result.modelTurns, 4)
  assert.deepEqual(result.steps.filter(step => step.name === 'Bash').map(step => [step.ok, step.repeated]), [[false, undefined], [true, true]])
  assert.deepEqual(result.loaded, [{ name: 'status-code', plugin: 'T_1', version: '1.0.5', matches: true }])
  assert.deepEqual([result.models, result.tokens, result.session], [['model-a'], { input: 156, output: 9 }, 'cw-1'])
})

test('runs that measured the wrong thing do not count, and missing figures stay unknown', () => {
  const load = (text: string) => transcript(['user', 0, 'request'], ['assistant', 1, [use('a', 'skill', { skill: 'status-code' })]], ['user', 2, [answer('a', loaded(text))]], ['assistant', 3, [{ type: 'text', text: 'Blue-7' }]])
  assert.equal(readTurn(turn(), load('# Old text'), context).outcome, 'incomplete')
  assert.equal(readTurn(turn(), load(body), { ...context, method: 'quick' }).outcome, 'incomplete')
  assert.equal(readTurn(turn({ terminal_status: 'client_timeout' }), undefined, context).outcome, 'incomplete')
  assert.equal(readTurn(turn({ terminal_status: 'ask_user' }), undefined, context).outcome, 'fail')
  assert.match(readTurn(turn(), transcript(['user', 0, 'request'], ['assistant', 1, [{ type: 'text', text: 'Blue-7' }]]), context).note!, /without loading/)
  const bare = readTurn(turn({ usage: { credits: 3, credits_complete: false } }), undefined, context)
  assert.deepEqual([bare.credits, bare.tokens, bare.modelTurns, bare.timeline], [null, null, null, undefined])
})

test('an AI judge decides rubric checks and an unusable answer leaves them ungraded', () => {
  const judged = { ...item, checks: [...item.checks, { level: 'expected' as const, text: 'Names the code first.' }] }
  const result = readTurn(turn(), undefined, { ...context, item: judged })
  assert.equal(result.outcome, 'ungraded')
  assert.equal(applyJudgement(result, readJudgement('Sure: [{"passed":true,"reason":"Yes"}]', 1), 2).outcome, 'pass')
  assert.equal(applyJudgement(result, readJudgement('[{"passed":false}]', 1), 2).outcome, 'fail')
  assert.equal(applyJudgement(result, readJudgement('It looks fine', 1), null).outcome, 'ungraded')
})

const setup: Setup = { method: 'quick', model: 'a', effort: 'low', plugins: [], includeDefaults: true }
const run = (patch: Partial<Setup>, ...results: [credits: number | null, reply: string, seconds?: number][]): Run => ({
  id: crypto.randomUUID(), createdAt: 0, source: 'runner', versionId: 'v1', setup: { ...setup, ...patch },
  results: results.map(([credits, text, duration_seconds = 10]) => readTurn(turn({ text, duration_seconds, usage: { credits } }), undefined, context)),
})

test('summaries rank by quality, then cost, and never mix quick and installed runs', () => {
  const rows = summarize([
    run({ model: 'cheap' }, [1, 'Blue-7'], [1, 'wrong']), run({ model: 'good' }, [6, 'Blue-7', 10], [10, 'Blue-7', 30]),
    run({ model: 'good', method: 'installed' }, [4, 'Blue-7']), run({ model: 'gap' }, [2, 'Blue-7'], [null, 'Blue-7']), run({ model: 'none' }, [2, 'wrong']),
  ])
  const row = (model: string, method = 'quick') => rows.find(entry => entry.model === model && entry.method === method)!
  assert.deepEqual([row('good').passRate, row('good').creditsPerPass, row('good').seconds], [1, 8, 20])
  assert.deepEqual([row('cheap').passRate, row('cheap').creditsPerPass], [.5, 2])
  assert.equal(row('good', 'installed').creditsPerPass, 4)
  assert.equal(row('gap').creditsPerPass, null)
  assert.equal(row('none').creditsPerPass, null)
  assert.ok(rows.indexOf(row('good')) < rows.indexOf(row('cheap')))
})

test('an estimate needs a matching earlier run and counts judge turns', () => {
  const past = [run({}, [4, 'Blue-7'], [6, 'Blue-7'])]
  assert.deepEqual(estimate(past, [item], [setup], 3), { turns: 3, credits: 15 })
  assert.deepEqual(estimate(past, [item], [setup, { ...setup, model: 'b' }], 1), { turns: 2, credits: null })
  assert.deepEqual(estimate(past, [{ ...item, checks: [{ level: 'critical', text: 'Is it clear?' }] }], [setup], 2), { turns: 4, credits: null })
})

test('tests round trip through the CLI file, and its results return to the right version', () => {
  const full: EvalCase = { ...item, targetSeconds: 20, targetSteps: 4, holdOut: true, checks: [...item.checks, { level: 'aspirational', text: 'Is brief' }] }
  const evals = { ...evalsOf(newSkill('status-code')), cases: [full] }
  const file = JSON.stringify(exportCases(evals, skill, 'abc123'))
  assert.deepEqual(importCases(file), [full])
  const [row] = JSON.parse(file)
  assert.equal(row.utterance, buildPrompt(full, 'quick', skill, true))
  const line = (patch = {}) => JSON.stringify({ case: { id: 'code', segment: row.segment, model: '' }, outcome: 'pass', response_text: 'Blue-7', duration_seconds: 4, verdicts: [], tool_calls: [], usage: { credits: null, llm_calls: null }, ...patch })
  const [imported] = importResults([{ name: 'results.jsonl', text: line() }, { name: 'summary.json', text: JSON.stringify({ run: { models: ['model-a'], flags: ['reasoningEffort=low'] } }) }], [full])
  assert.deepEqual([imported.versionId, imported.setup.method, imported.setup.model, imported.setup.effort], ['abc123', 'quick', 'model-a', 'low'])
  assert.deepEqual([imported.results[0].credits, imported.results[0].modelTurns, imported.results[0].holdOut], [null, null, true])
  assert.throws(() => importResults([{ name: 'results.jsonl', text: line({ case: { id: 'code', segment: '' } }) }], []), /not exported by Plugin Studio/)
  assert.throws(() => importCases('[{"id":"x"}]'), /no request text/)
})
