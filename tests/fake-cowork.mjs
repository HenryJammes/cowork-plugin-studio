// Stands in for the Cowork CLI in tests. It never contacts a service.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const option = name => args[args.indexOf(name) + 1]
const log = process.env.FAKE_COWORK_LOG
if (log) appendFileSync(log, JSON.stringify({ args, packages: process.env.COWORK_ENABLED_PACKAGES ?? null }) + '\n')
const print = value => console.log(typeof value === 'string' ? value : JSON.stringify(value))
const at = seconds => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString()

const [command, action] = args
if (command === '--version') print('cowork 0.0.0-fake')
else if (command === 'auth') console.error('Authenticated as someone@example.com')
else if (command === 'models') print('│ Alias │ Display Name │\n│ model-a │ Model A │\n│ model-b │ Model B │')
else if (command === 'plugins') print([
  { id: 'T_1', name: 'Kit (draft)', version: '1.0.5', enabled_server: false }, { id: 'T_2', name: 'Team data', version: '2.1.0', enabled_server: true },
])
else if (command === 'projects' && action === 'list') print([{ projectId: 'p1', title: 'Skill evals (automated)' }])
else if (command === 'projects') print('Done')
else if (command === 'cost') print({ days: [{ day: '2026-01-01', tasks: [{ sessionId: 'tenant:user:cw-model-a', credits: 7.5 }] }] })
else if (command === 'send') {
  const prompt = readFileSync(option('--prompt-file'), 'utf8'), model = option('--model')
  if (process.env.FAKE_COWORK_DELAY) await new Promise(done => setTimeout(done, Number(process.env.FAKE_COWORK_DELAY)))
  if (prompt.includes('crash')) {
    console.error('The service is unavailable.')
    process.exit(1)
  }
  const judging = prompt.startsWith('You are grading')
  const wrong = model === 'model-b' || prompt.includes('BROKEN') || prompt.includes('OVERFIT') && prompt.includes('hold-out')
  const text = judging ? '[{"passed":true,"reason":"It is clear."}]' : wrong ? 'I am not sure.' : 'The code is Blue-7.'
  // Skills in the improvement tests say how slow they are.
  const extra = Number(/SCRIPT (\d+)/.exec(prompt)?.[1] ?? 0), slow = model === 'model-b' ? 30 : extra
  const records = [['user', 0, prompt], ['assistant', 14 + slow, [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'python status.py' } }]],
    ['user', 16 + slow, [{ type: 'tool_result', tool_use_id: 'a', content: 'Blue-7' }], 2000], ['assistant', 16.5 + slow, [{ type: 'tool_use', id: 'b', name: 'm365_search-SearchM365', input: { query: 'status code' } }]],
    ['user', 17.5 + slow, [{ type: 'tool_result', tool_use_id: 'b', content: 'Found' }], 1000], ['assistant', 22 + slow, [{ type: 'text', text }]]]
  writeFileSync(join(option('--transcript'), 'session.jsonl'), records.map(([type, seconds, content, duration]) =>
    JSON.stringify({ type, timestamp: at(seconds), tool_duration_ms: duration, message: { role: type, content } })).join('\n'))
  print({
    terminal_status: 'ok', text, duration_seconds: 26 + slow, conversation_id: `tenant:user:cw-${judging ? 'judge' : model}`, files: [],
    tool_trace: judging ? [] : [{ tool_name: 'Bash', ok: true }, { tool_name: 'Search M365', ok: true }],
    usage: prompt.includes('unpriced') ? { credits: null } : {
      credits: judging ? 1 : model === 'model-b' ? 12 : 5 + extra / 10, credits_complete: true, credits_by_model: { [`${model}-full`]: 5 }, input_tokens: 900, output_tokens: 80,
    },
  })
} else process.exit(2)
