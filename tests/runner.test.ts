import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createCowork, readModels, sendArgs } from '../runner/cowork.ts'
import type { RunRequest, RunState } from '../runner/runs.ts'
import { createRunner } from '../runner/server.ts'
import type { EvalCase, Setup } from '../src/evals.ts'

const setup: Setup = { method: 'quick', model: 'model-a', effort: 'low', plugins: ['T_2'], includeDefaults: true }
const item: EvalCase = { id: 'code', prompt: 'Which code?', checks: [{ level: 'critical', text: 'contains: Blue-7' }] }
const run: RunRequest = {
  owner: 'project', versionId: 'v1', skill: { name: 'status-code', body: '# Status', draftName: 'status-code-draft' }, callByName: true, useDraftName: false,
  cases: [item], setups: [setup], repeats: 1, limit: 100, moveChats: false,
}

async function start(t: TestContext, env: Record<string, string> = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'studio-runner-')), log = join(folder, 'calls.jsonl')
  await writeFile(join(folder, 'index.html'), '<html><head></head></html>')
  await writeFile(join(folder, 'secret.json'), '{}')
  Object.assign(process.env, { FAKE_COWORK_LOG: log, COWORK_ENABLED_PACKAGES: '["leftover"]' }, env)
  const { server, token } = createRunner(createCowork([process.execPath, join(import.meta.dirname, 'fake-cowork.mjs')], join(folder, 'data')), folder, { account: async () => ({ installed: false, models: [] }), propose: () => Promise.reject(new Error('Not used')) })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port, address } = server.address() as AddressInfo
  t.after(async () => {
    server.close()
    for (const key of ['FAKE_COWORK_LOG', 'COWORK_ENABLED_PACKAGES', ...Object.keys(env)]) delete process.env[key]
    await rm(folder, { recursive: true, force: true })
  })
  // fetch() does not allow a custom Host header, which these tests need to forge.
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((done, fail) => {
    const request = httpRequest({ port, host: '127.0.0.1', method, path, headers: { 'X-Studio-Token': token, ...body ? { 'Content-Type': 'application/json' } : {}, ...headers } }, response => {
      let text = ''
      response.setEncoding('utf8').on('data', chunk => { text += chunk }).on('end', () => done({ status: response.statusCode!, headers: response.headers, text }))
    })
    request.on('error', fail).end(body ? JSON.stringify(body) : undefined)
  })
  async function finish(request: Partial<RunRequest>) {
    const started = await call('POST', '/api/run', { ...run, ...request })
    assert.equal(started.status, 202, started.text)
    for (;;) {
      const state: RunState = JSON.parse((await call('GET', '/api/run')).text)
      if (state.status === 'done') return state
      await new Promise(done => setTimeout(done, 30))
    }
  }
  const calls = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { args: string[]; packages: string | null })
  return { address, port, token, call, finish, calls, data: join(folder, 'data') }
}

test('only the studio page can use the runner', async t => {
  const { address, port, token, call } = await start(t)
  assert.equal(address, '127.0.0.1')
  const page = await call('GET', '/', undefined, { 'X-Studio-Token': '' })
  assert.match(page.text, new RegExp(token))
  assert.equal(page.headers['access-control-allow-origin'], undefined)
  const refused: [string, Record<string, string>][] = [
    ['no token', { 'X-Studio-Token': '' }], ['wrong token', { 'X-Studio-Token': 'x'.repeat(token.length) }], ['another site', { Origin: 'https://example.com' }],
    ['another local port', { Origin: 'http://127.0.0.1:1' }], ['cross-site fetch', { 'Sec-Fetch-Site': 'cross-site' }], ['rebound domain', { Host: `evil.example:${port}` }],
  ]
  for (const [label, headers] of refused) assert.equal((await call('POST', '/api/run', run, headers)).status, 403, label)
  assert.equal((await call('GET', '/', undefined, { Host: 'evil.example' })).status, 403)
  assert.equal((await call('POST', '/api/run', run, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await call('GET', '/api/run')).text, 'null')
  assert.equal((await call('POST', '/api/run/stop', undefined, { Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' })).status, 200)
  for (const path of ['/secret.json', '/..%2f..%2fpackage.json', '/%2e%2e/index.html/../../x.txt']) assert.equal((await call('GET', path)).status, 404, path)
})

test('model and plugin names cannot add CLI options', async t => {
  const { call } = await start(t)
  assert.equal((await call('POST', '/api/run', { ...run, setups: [{ ...setup, model: '--auto-approve' }] })).status, 400)
  assert.equal((await call('POST', '/api/run', { ...run, setups: [{ ...setup, plugins: ['--mcp-server'] }] })).status, 400)
})

test('turns deny approvals, choose plugins per process and never change saved settings', async t => {
  const { finish, calls, call, data } = await start(t)
  const state = await finish({ setups: [setup, { ...setup, model: 'model-b', effort: 'default', plugins: [], includeDefaults: false }], repeats: 2, moveChats: true })
  assert.deepEqual([state.finished, state.spent, state.warnings], [4, 34, []])
  assert.deepEqual(state.results.map(({ setup, result }) => [setup, result.outcome]), [[0, 'pass'], [1, 'fail'], [0, 'pass'], [1, 'fail']])
  assert.deepEqual(state.results[0].result.timeline, { startup: 4, writing: 14.5, script: 2, data: 1, answer: 4.5 })
  const all = await calls(), sends = all.filter(entry => entry.args[0] === 'send')
  assert.ok(all.every(entry => entry.packages === null && entry.args[0] !== 'config'))
  assert.ok(sends.every(entry => entry.args.includes('--deny-tools')))
  // Windows limits the whole path to 260 characters, and the CLI adds a long file name.
  assert.ok(sends.every(entry => relative(data, entry.args[entry.args.indexOf('--transcript') + 1]).length < 20))
  assert.deepEqual(sends[0].args.slice(-6), ['--model', 'model-a', '--flag', 'reasoningEffort=low', '--plugin', 'T_2'])
  assert.deepEqual(sends[1].args.slice(-3), ['--model', 'model-b', '--no-include-defaults'])
  assert.equal(all.filter(entry => entry.args[1] === 'add-task').length, 4)
  assert.ok(!JSON.stringify(state).includes('tenant:user'))
  assert.deepEqual(JSON.parse((await call('POST', '/api/costs', { from: 0, to: 1000 })).text), { 'cw-model-a': 7.5 })
})

test('the spending limit stops before a turn that would pass it and No limit must be explicit', async t => {
  const { finish } = await start(t)
  const limited = await finish({ repeats: 10, limit: 18 })
  assert.deepEqual([limited.finished, limited.spent], [3, 15])
  assert.match(limited.ending!, /before the 18-credit limit/)
  assert.equal((await finish({ limit: undefined })).limit, 100)
  const free = await finish({ repeats: 3, limit: null })
  assert.deepEqual([free.finished, free.limit], [3, null])
  const unpriced = { ...item, prompt: 'unpriced' }
  assert.deepEqual([(await finish({ cases: [unpriced], repeats: 3 })).finished, (await finish({ cases: [unpriced], repeats: 3, limit: null })).finished], [1, 3])
})

test('a judge turn is graded and charged, and repeated failures end the run', async t => {
  const { finish } = await start(t)
  const judged = await finish({ cases: [{ ...item, checks: [...item.checks, { level: 'expected', text: 'Is it clear?' }] }] })
  assert.deepEqual([judged.results[0].result.outcome, judged.results[0].result.judgeCredits, judged.spent], ['pass', 1, 6])
  const failed = await finish({ cases: [{ ...item, prompt: 'crash' }], repeats: 5, limit: null })
  assert.equal(failed.finished, 3)
  assert.match((await finish({ cases: [{ ...item, prompt: 'crash' }], limit: null })).ending!, /1 of 1 runs don’t count. The service is unavailable/)
  assert.match(failed.ending!, /three failures.*unavailable/)
})

test('Stop finishes the current turn, then ends, and only one run is active', async t => {
  const { call } = await start(t, { FAKE_COWORK_DELAY: '150' })
  assert.equal((await call('POST', '/api/run', { ...run, repeats: 5 })).status, 202)
  assert.match((await call('POST', '/api/run', run)).text, /already in progress/)
  assert.equal(JSON.parse((await call('POST', '/api/run/stop')).text).status, 'stopping')
  let state: RunState
  do { state = JSON.parse((await call('GET', '/api/run')).text); await new Promise(done => setTimeout(done, 30)) } while (state.status !== 'done')
  assert.deepEqual([state.finished, state.ending], [1, 'Stopped by you.'])
})

test('CLI output and arguments are read without a shell', () => {
  assert.deepEqual(readModels('┌───┐\n│ Alias │ Name │\n├───┤\n│ opus-5.5-fast │ Fast │\n│   │ wrapped text │'), ['opus-5.5-fast'])
  assert.ok(!sendArgs({ ...setup, plugins: [] }, 'p', 'f').includes('--plugin'))
})
