import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { levels } from '../src/evals.ts'
import { message } from '../src/files.ts'
import { minimumRuns } from '../src/improve.ts'
import { createAdvisor, type Advisor } from './copilot.ts'
import { createCowork, type Cowork } from './cowork.ts'
import { createImprover } from './improve.ts'
import { createRuns } from './runs.ts'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png',
}
const text = z.string().max(1048576), name = z.string().min(1).max(200)
// A leading hyphen would be read by the CLI as an option.
const argument = z.string().max(200).regex(/^(?!-)[^\0]*$/)
const cases = z.array(z.object({
  id: name, prompt: text.min(1), checks: z.array(z.object({ level: z.enum(levels), text: text.min(1) })).min(1),
  targetSeconds: z.number().optional(), targetSteps: z.number().optional(), holdOut: z.boolean().optional(),
})).min(1).max(200)
const setup = z.object({
  method: z.enum(['quick', 'installed']), model: argument, effort: z.enum(['default', 'low', 'medium', 'high', 'xhigh', 'max']),
  plugins: z.array(argument.min(1)).max(100), includeDefaults: z.boolean(),
})
const shared = { owner: name, versionId: name, cases, limit: z.number().positive().nullable().optional(), moveChats: z.boolean() }
const requestSchema = z.object({
  ...shared, skill: z.object({ name, body: text, draftName: name }), callByName: z.boolean(), useDraftName: z.boolean(),
  setups: z.array(setup).min(1).max(12), repeats: z.number().int().min(1).max(20),
})
const improveSchema = z.object({
  ...shared, cases: cases.refine(list => list.some(item => !item.holdOut)), skill: z.object({ name, body: text }), supportingFiles: z.number(),
  setup: setup.extend({ method: z.literal('quick') }), runs: z.number().int().min(minimumRuns).max(10),
  consent: name, copilotModel: name, shareTests: z.boolean(),
})
const costSchema = z.object({ from: z.number(), to: z.number() })

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

async function body(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) throw new Error('The request is too large.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function createRunner(cowork: Cowork, site: string, advisor: Advisor, learnings = '') {
  const runs = createRuns(cowork), improver = createImprover(cowork, advisor, learnings)
  let starting = false
  const token = randomBytes(32).toString('base64url')
  const root = resolve(site)

  function reply(response: ServerResponse, status: number, value: unknown) {
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
  }

  // Runs spend the user's credits, so another site open in the same browser must not be able to reach them.
  function trusted(request: IncomingMessage, hosts: string[]) {
    const { origin, 'x-studio-token': sent } = request.headers, fetchSite = request.headers['sec-fetch-site']
    return typeof sent === 'string' && same(sent, token) && (origin === undefined || hosts.some(host => origin === `http://${host}`)) &&
      (fetchSite === undefined || fetchSite === 'same-origin')
  }

  async function api(request: IncomingMessage, response: ServerResponse, path: string) {
    const route = `${request.method} ${path}`
    if (route === 'GET /api/setup') return reply(response, 200, await cowork.setup())
    if (route === 'GET /api/run') return reply(response, 200, runs.state ?? null)
    if (route === 'POST /api/run/stop') { runs.stop(); return reply(response, 200, runs.state ?? null) }
    if (route === 'GET /api/copilot') return reply(response, 200, await advisor.account())
    if (route === 'GET /api/improve') return reply(response, 200, improver.state ?? null)
    if (route === 'POST /api/improve/stop') { improver.stop(); return reply(response, 200, improver.state ?? null) }
    if (route === 'POST /api/run' || route === 'POST /api/costs' || route === 'POST /api/improve') {
      if (request.headers['content-type'] !== 'application/json') return reply(response, 415, { error: 'Send JSON.' })
      const input = await body(request)
      if (path === '/api/costs') {
        const { from, to } = costSchema.parse(input)
        return reply(response, 200, await cowork.sessionCredits(from, to))
      }
      const busy = () => starting || [runs.state, improver.state].some(state => state && state.status !== 'done')
      if (busy()) throw new Error('A run is already in progress.')
      if (path === '/api/run') return reply(response, 202, runs.start(requestSchema.parse(input)))
      const improvement = improveSchema.parse(input)
      starting = true
      try { return reply(response, 202, await improver.start(improvement)) } finally { starting = false }
    }
    return reply(response, 404, { error: 'Not found.' })
  }

  async function file(response: ServerResponse, path: string) {
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path)), type = types[extname(target)]
    if (!target.startsWith(root + sep) || !type) return reply(response, 404, { error: 'Not found.' })
    let content: Buffer | string
    try { content = await readFile(target) } catch { return reply(response, 404, { error: 'Not found.' }) }
    if (type.startsWith('text/html')) content = content.toString('utf8').replace('</head>', `<meta name="studio-token" content="${token}"></head>`)
    response.writeHead(200, { 'Content-Type': type }).end(content)
  }

  const server = createServer(async (request, response) => {
    const port = request.socket.localPort, hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
    try {
      // A foreign Host header means another domain name was pointed at this computer.
      if (!hosts.includes(request.headers.host ?? '')) return reply(response, 403, { error: 'Open the studio at the address the runner printed.' })
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://local').pathname)
      if (path.startsWith('/api/')) {
        if (!trusted(request, hosts)) return reply(response, 403, { error: 'This page is out of date. Reload the studio.' })
        return await api(request, response, path)
      }
      if (request.method !== 'GET') return reply(response, 405, { error: 'Not allowed.' })
      await file(response, path)
    } catch (error) {
      reply(response, error instanceof z.ZodError || error instanceof SyntaxError ? 400 : 500, { error: error instanceof z.ZodError ? `The run request is not valid: ${error.issues[0].path.join('.')}` : message(error) })
    }
  })
  return { server, token }
}

const usage = `Start Plugin Studio with the Cowork CLI on this computer.

  npm run local -- [--port 4317] [--cowork <path>] [--data <folder>]

  --port    Keep this the same between starts: your browser stores drafts per address.
  --cowork  The Cowork CLI, if it is not on your PATH.
  --data    Where full run records and transcripts are kept. They can contain business data.`

export function dataFolder() {
  return process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'plugin-studio')
    : join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'plugin-studio')
}

if (process.argv[1] === import.meta.filename) {
  const { values } = parseArgs({ options: {
    port: { type: 'string', default: '4317' }, cowork: { type: 'string', default: 'cowork' }, data: { type: 'string', default: dataFolder() }, help: { type: 'boolean' },
  } })
  if (values.help) console.log(usage)
  else if (process.platform === 'win32' && resolve(values.data).length > 145) {
    console.error('The --data folder path is too long for Windows. Choose one with fewer than 145 characters.')
    process.exitCode = 1
  } else {
    const command = /\.[cm]?js$/.test(values.cowork) ? [process.execPath, values.cowork] : [values.cowork]
    const project = join(import.meta.dirname, '..'), data = resolve(values.data)
    const learnings = await readFile(join(project, 'docs', 'cowork-learnings.md'), 'utf8')
    const { server } = createRunner(createCowork(command, data), join(project, 'dist-local'), createAdvisor(data), learnings)
    server.on('error', error => {
      console.error('code' in error && error.code === 'EADDRINUSE' ? `Port ${values.port} is in use. Is the studio already running?` : error.message)
      process.exitCode = 1
    })
    server.listen(Number(values.port), '127.0.0.1', () => {
      console.log(`Plugin Studio is running at http://127.0.0.1:${values.port}\nRun records are kept in ${resolve(values.data)}\nPress Ctrl+C to stop.`)
    })
  }
}
