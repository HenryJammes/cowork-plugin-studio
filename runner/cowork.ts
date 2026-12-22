import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Setup } from '../src/evals.ts'

export const evalProject = 'Skill evals (automated)'
export type Plugin = { id: string; name: string; version?: string; on: boolean }
export type Turn = { doc: Record<string, any>; transcript?: string }
export type Cowork = ReturnType<typeof createCowork>

const effortFlag = (effort: string) => effort && effort !== 'default' ? ['--flag', `reasoningEffort=${effort}`] : []

export function sendArgs(setup: Pick<Setup, 'model' | 'effort' | 'plugins' | 'includeDefaults'>, promptFile: string, folder: string) {
  return ['send', '--json', '--deny-tools', '--cancel-on-timeout', '--timeout', '900', '--prompt-file', promptFile, '--transcript', folder,
    ...setup.model ? ['--model', setup.model] : [], ...effortFlag(setup.effort),
    ...setup.plugins.flatMap(id => ['--plugin', id]), ...setup.includeDefaults ? [] : ['--no-include-defaults']]
}

// The CLI prints models as a table only. The first cell of each row is the name it accepts.
export function readModels(table: string) {
  return table.split('\n').map(line => /^\s*[│|]\s*([a-z0-9][\w.-]*)\s*[│|]/.exec(line)?.[1]).filter(name => name !== undefined)
}

export function createCowork(command: string[], dataFolder: string) {
  // Selecting plugins here, per process, leaves the user's saved Cowork settings alone.
  const { COWORK_ENABLED_PACKAGES: _, ...inherited } = process.env
  const env = { ...inherited, NO_COLOR: '1', PYTHONUTF8: '1', COLUMNS: '240' }
  let project: string | undefined, turns = 0

  function run(args: string[], timeout = 60000) {
    return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(command[0], [...command.slice(1), ...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout })
      let stdout = '', stderr = ''
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
      child.on('error', error => reject('code' in error && error.code === 'ENOENT'
        ? new Error('The Cowork CLI was not found. Install it, or start the runner with --cowork <path>.') : error))
      child.on('close', code => resolve({ code, stdout, stderr }))
    })
  }
  async function output(args: string[]) {
    const { code, stdout, stderr } = await run(args)
    if (code) throw new Error((stderr || stdout).trim().split('\n').at(-1) || `cowork ${args[0]} failed.`)
    return stdout
  }

  return {
    async setup() {
      const [version, auth] = await Promise.all([output(['--version']), run(['auth', 'status'])])
      if (auth.code) return { version: version.trim(), signedIn: false, models: [], plugins: [] }
      const [models, listed] = await Promise.all([output(['models', 'list']), output(['plugins', 'list', '--json'])])
      const rows: Record<string, any>[] = JSON.parse(listed)
      return {
        version: version.trim(), signedIn: true, models: readModels(models),
        plugins: rows.map((row): Plugin => ({ id: String(row.id), name: String(row.name || row.id), version: row.version, on: row.enabled_server === true })),
      }
    },

    // The transcript's file name holds account IDs, so everything goes to a private folder. That name is about
    // 95 characters, and Windows stops at 260 for the whole path, so the folders here stay short.
    async send(prompt: string, setup: Parameters<typeof sendArgs>[0], runId: string): Promise<Turn> {
      const folder = join(dataFolder, runId, String(++turns))
      await mkdir(folder, { recursive: true })
      const promptFile = join(folder, 'prompt.txt')
      await writeFile(promptFile, prompt)
      const { stdout, stderr } = await run(sendArgs(setup, promptFile, folder), 16 * 60000)
      await rm(promptFile)
      await writeFile(join(folder, 'turn.json'), stdout)
      await writeFile(join(folder, 'cowork.log'), stderr)
      let doc
      try { doc = JSON.parse(stdout) } catch { throw new Error(stderr.trim().split('\n').at(-1) || 'Cowork returned no result.') }
      const file = (await readdir(folder)).find(name => name.endsWith('.jsonl'))
      return { doc, transcript: file && await readFile(join(folder, file), 'utf8') }
    },

    async moveToProject(conversation: string) {
      const find = async () => (JSON.parse(await output(['projects', 'list', '--json'])) as Record<string, any>[]).find(item => item.title === evalProject)?.projectId as string | undefined
      project ??= await find()
      if (!project) {
        await output(['projects', 'create', evalProject])
        project = await find()
      }
      if (!project) throw new Error(`Could not find the project “${evalProject}”.`)
      await output(['projects', 'add-task', project, conversation])
    },

    // Session totals can appear hours later, and include charges the turn itself does not report.
    async sessionCredits(from: number, to: number) {
      const second = (time: number) => new Date(time).toISOString().replace(/\.\d+Z$/, 'Z')
      const totals = new Map<string, number>()
      let token: string | undefined
      do {
        const page = JSON.parse(await output(['cost', 'insights', '--json', '--from', second(from), '--to', second(to), ...token ? ['--continuation-token', token] : []]))
        for (const task of (page.days ?? []).flatMap((day: Record<string, any>) => day.tasks ?? [])) {
          const session = String(task.sessionId).split(':').at(-1)!
          if (typeof task.credits === 'number') totals.set(session, (totals.get(session) ?? 0) + task.credits)
        }
        token = page.continuationToken || undefined
      } while (token)
      return Object.fromEntries(totals)
    },
  }
}
