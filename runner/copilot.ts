import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { instructions } from '../src/improve.ts'

const proposalSchema = z.object({
  done: z.boolean(), title: z.string(), reason: z.string(), find: z.string(), replace: z.string(), missing: z.string().nullable(),
})
export type Proposal = z.infer<typeof proposalSchema>
export type Account = { installed: boolean; account?: string; models: string[]; problem?: string }
export type Advice = { proposal: Proposal; credits: number | null }
export type Advisor = { account: () => Promise<Account>; propose: (model: string, prompt: string, signal: AbortSignal) => Promise<Advice> }

// The parts of the SDK used here. It is an optional download, so its own types may be missing.
type Session = {
  sessionId: string
  on: (type: string, handler: (event: { data: any }) => void) => void
  sendAndWait: (options: { prompt: string; responseSchema: unknown }, timeout: number) => Promise<{ data: { content: string } } | undefined>
  abort: () => Promise<void>
  disconnect: () => Promise<void>
}
type Client = {
  start: () => Promise<void>; stop: () => Promise<Error[]>
  getAuthStatus: () => Promise<{ isAuthenticated: boolean; login?: string; host?: string }>
  listModels: () => Promise<{ id: string; policy?: { state?: string } }[]>
  createSession: (options: unknown) => Promise<Session>
  deleteSession: (id: string) => Promise<void>
}

export function readProposal(text: string): Proposal {
  let value: unknown
  try { value = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) } catch { /* Handled below. */ }
  const result = proposalSchema.safeParse(value)
  if (!result.success) throw new Error('GitHub Copilot did not return a usable suggestion.')
  return result.data
}

export function createAdvisor(dataFolder: string): Advisor {
  async function withClient<T>(use: (client: Client) => Promise<T>): Promise<T> {
    const name = '@microsoft/copilot-sdk'
    const { CopilotClient, RuntimeConnection } = await import(name)
    const folder = join(dataFolder, 'copilot')
    await mkdir(folder, { recursive: true })
    // "empty" turns off everything a coding agent would have: tools, files, custom instructions, memory and MCP servers.
    const client: Client = new CopilotClient({
      mode: 'empty',
      runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: folder, workingDirectory: folder, env: { ...process.env, COPILOT_TELEMETRY_DISABLED: 'true' } }),
    })
    try {
      await client.start()
      return await use(client)
    } finally { await client.stop() }
  }

  return {
    async account() {
      try {
        return await withClient(async client => {
          const { isAuthenticated, login, host } = await client.getAuthStatus()
          if (!isAuthenticated || !login) return { installed: true, models: [] }
          const models = (await client.listModels()).filter(model => model.policy?.state !== 'disabled').map(model => model.id)
          return { installed: true, account: `${login} on ${new URL(host ?? 'https://github.com').host}`, models }
        })
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND') return { installed: false, models: [] }
        throw error
      }
    },

    propose: (model, prompt, signal) => withClient(async client => {
      const session = await client.createSession({
        model, tools: { availableTools: [] }, systemMessage: { mode: 'replace', content: instructions }, github: { telemetryEnabled: false },
      })
      let nano = 0, unpriced = false
      session.on('assistant.usage', ({ data }) => {
        if (typeof data.copilotUsage?.totalNanoAiu === 'number') nano += data.copilotUsage.totalNanoAiu
        else unpriced = true
      })
      const stop = () => { void session.abort().catch(() => {}) }
      signal.addEventListener('abort', stop, { once: true })
      try {
        signal.throwIfAborted()
        const reply = await session.sendAndWait({ prompt, responseSchema: z.toJSONSchema(proposalSchema) }, 5 * 60000)
        return { proposal: readProposal(reply?.data.content ?? ''), credits: unpriced ? null : nano / 1e9 }
      } finally {
        signal.removeEventListener('abort', stop)
        // The session holds the skill text, so it is not kept on disk.
        await session.disconnect()
        await client.deleteSession(session.sessionId)
      }
    }),
  }
}
