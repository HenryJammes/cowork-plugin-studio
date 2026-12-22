import test from 'node:test'
import assert from 'node:assert/strict'
import { readTurn, type EvalCase, type Result, type Setup } from '../src/evals.ts'
import { applyChange, buildRequest, compare, decide, diffLines, evidence, hopeless, removedRules, usesToPayBack } from '../src/improve.ts'

const setup: Setup = { method: 'quick', model: 'a', effort: 'low', plugins: [], includeDefaults: true }
const cases: EvalCase[] = [
  { id: 'fabrikam-visits', prompt: 'List visits for Fabrikam', checks: [{ level: 'critical', text: 'contains: 48213' }] },
  { id: 'secret-holdout', prompt: 'List visits for Northwind', checks: [{ level: 'critical', text: 'contains: 99177' }], holdOut: true },
]
function result(item: EvalCase, reply: string, seconds: number, credits: number | null): Result {
  const at = (value: number) => new Date(Date.UTC(2026, 0, 1) + value * 1000).toISOString()
  const log = [['user', 0, item.prompt], ['assistant', 2, [{ type: 'tool_use', id: 'a', name: 'crm-QueryVisits', input: { filter: 'Fabrikam 48213' } }]],
    ['user', 3, [{ type: 'tool_result', tool_use_id: 'a', content: 'Sam Rivera, 48213' }]], ['assistant', seconds, [{ type: 'text', text: reply }]]]
    .map(([type, time, content]) => JSON.stringify({ type, timestamp: at(time as number), message: { content } })).join('\n')
  return readTurn({ terminal_status: 'ok', text: reply, duration_seconds: seconds, tool_trace: [{ tool_name: 'QueryVisits' }], usage: { credits, input_tokens: 900, output_tokens: 80 } }, log, { id: crypto.randomUUID(), item, method: 'quick', skill: { name: 's', body: '' } })
}
const runs = (figures: [seconds: number, credits: number | null, correct?: boolean][], item = cases[0]) =>
  figures.map(([seconds, credits, correct = true]) => result(item, correct ? 'Visit 48213 and 99177' : 'Sam Rivera', seconds, credits))
const steady = runs([[30, 10], [31, 10.2], [29, 9.8]])

test('only measurements and the skill text reach the AI, never replies, inputs, results, names or hold-out tests', () => {
  const all = [...steady, ...runs([[70, 44], [71, 45], [72, 46]], cases[1])]
  const sent = buildRequest('# Visits', evidence(all, cases, setup, [], { supportingFiles: 2, shareTests: false }), 'notes')
  for (const text of ['Fabrikam', 'fabrikam-visits', '48213', 'Rivera', 'Northwind', 'secret-holdout', '99177', '"seconds":70', 'Visit '])
    assert.ok(!sent.includes(text), text)
  for (const text of ['crm/QueryVisits', '"type":"contains"', '"passed":true', '"seconds":30', '"outputCharacters":17', '"supportingFilesNotIncluded":2']) assert.ok(sent.includes(text), text)
  const shared = JSON.stringify(evidence(all, cases, setup, [], { supportingFiles: 0, shareTests: true }))
  assert.ok(shared.includes('List visits for Fabrikam') && shared.includes('contains: 48213'))
  for (const text of ['Northwind', 'secret-holdout', '99177', 'Rivera']) assert.ok(!shared.includes(text), text)
})

test('a change must be one exact passage of the instructions', () => {
  assert.equal(applyChange('One\nTwo\nThree', { find: 'Two', replace: '2' }), 'One\n2\nThree')
  assert.equal(applyChange('Pay $1', { find: '$1', replace: '$& $1' }), 'Pay $& $1')
  for (const [find, replace, reason] of [['Four', 'x', /not in the skill/], ['e', 'x', /more than once/], [' ', 'x', /did not say/], ['Two', 'Two ', /changed nothing/], ['One\nTwo\nThree', '', /removed all/]] as const)
    assert.throws(() => applyChange('One\nTwo\nThree', { find, replace }), reason)
})

test('a gain must beat the normal spread between runs', () => {
  assert.equal(compare(steady, runs([[20, 10], [21, 10], [19, 10]]), 'seconds').verdict, 'better')
  assert.equal(compare(runs([[20, 5], [40, 5], [30, 5]]), runs([[17, 5], [36, 5], [26, 5]]), 'seconds').verdict, 'same')
  assert.equal(compare(runs([[30, 5], [30, 5], [30, 5]]), runs([[29.5, 5], [29.5, 5], [29.5, 5]]), 'seconds').verdict, 'same')
  assert.equal(compare(steady, runs([[20, 1], [20, null], [20, 1]]), 'credits').verdict, 'unknown')
})

test('a change is kept only when answers hold and time or cost improves without the other getting worse', () => {
  const keep = (after: Result[], before = steady) => decide(before, after, 3)
  assert.deepEqual([keep(runs([[20, 7], [21, 7.1], [19, 6.9]])).keep, keep(runs([[20, 7], [21, 7.1], [19, 6.9]])).why], [true, 'It was faster and cheaper.'])
  assert.match(keep(runs([[10, 2], [10, 2], [10, 2, false]])).why, /fewer correct/)
  assert.match(keep(runs([[20, 15], [20, 15], [20, 15]])).why, /faster, but more expensive/)
  assert.match(keep(runs([[30, 10], [31, 10.1], [29.5, 9.9]])).why, /normal spread/)
  assert.match(keep(runs([[10, 2], [10, 2]])).why, /at least 3/)
  assert.match(keep(runs([[10, null], [10, 2], [10, 2]])).why, /can’t be shown/)
  assert.match(decide(steady.slice(0, 2), runs([[5, 1], [5, 1]]), 2).why, /at least 3/)
})

test('more correct answers count when luck is unlikely, and only if each one costs less', () => {
  const failing = runs([[30, 10, false], [30, 10, false], [30, 10, false]])
  assert.equal(decide(failing, runs([[31, 11], [31, 11], [31, 11]]), 3).keep, true)
  const shaky = runs([[30, 10], [30, 10, false], [30, 10]])
  assert.equal(decide(shaky, runs([[30, 10], [30, 10], [30, 10]]), 3).keep, false)
})

test('testing stops once a candidate cannot match the best version', () => {
  assert.equal(hopeless(steady, runs([[1, 1, false]]), 3), true)
  const shaky = runs([[1, 1], [1, 1, false], [1, 1]])
  assert.equal(hopeless(shaky, runs([[1, 1, false]]), 3), false)
  assert.equal(hopeless(shaky, runs([[1, 1, false], [1, 1, false]]), 3), true)
})

test('payback uses what was spent and stays unknown without a proven saving', () => {
  const saving = compare(steady, runs([[30, 6], [30, 6], [30, 6]]), 'credits')
  assert.equal(usesToPayBack(100, 0, saving), 25)
  assert.equal(usesToPayBack(100, 1, saving), null)
  assert.equal(usesToPayBack(100, 0, compare(steady, steady, 'credits')), null)
})

test('dropping any rule that is not about wording blocks a change, whatever the action is called', () => {
  const blocks = (text: string) => removedRules(`# Skill\n\n- ${text}\n- Sort by date.`, '# Skill\n\n- Sort by date.', true).length > 0
  for (const text of ['Never book a room without asking the user first.', 'Do not launch the campaign.', 'Never send the list.', 'Only after the user agrees, continue.', 'If a query fails, stop and report it.', 'Don’t guess missing IDs.', 'Never book a table.'])
    assert.ok(blocks(text), text)
  for (const text of ['Never add notes.', 'Do not use emojis or bold.', 'Use one line per room.']) assert.ok(!blocks(text), text)
  assert.deepEqual(removedRules('Return a long draft. Do not send it.', 'Return a short draft. Do not send it.'), [])
})

test('dropped rules are reported and the diff rebuilds both versions', () => {
  const before = '# Visits\n\n- **Never** send the list.\n- Ask first before saving.\n- Never add notes.\n- Sort by date.', after = '# Visits\n\n1. Never send the list.\n- Sort by name.'
  assert.deepEqual(removedRules(before, after), ['- Ask first before saving.', '- Never add notes.'])
  assert.deepEqual(removedRules(before, after, true), ['- Ask first before saving.'])
  const lines = diffLines(before, after), side = (skip: string) => lines.filter(line => line.kind !== skip).map(line => line.text).join('\n')
  assert.deepEqual([side('added'), side('removed')], [before, after])
})
