import { z } from 'zod'
import type { Files } from './archive.ts'
import { draftId, draftName } from './evals.ts'
import {
  changeSkill, decode, editSkill, encode, json, newManifest, parse, parseManifest, pathOf, readSkill,
  safePath, slug, validName, withSkills, type Connector, type Manifest, type Project, type Skill,
} from './model.ts'

export function packageFiles(project: Project): Files {
  const files: Files = { ...project.files, 'manifest.json': encode(json(project.manifest)) }
  for (const skill of project.skills) {
    for (const [name, bytes] of Object.entries({ ...skill.files, 'SKILL.md': encode(skill.raw) })) {
      const path = `${skill.folder}/${name}`
      if (Object.hasOwn(files, path)) throw new Error(`Duplicate package path: ${path}`)
      files[path] = bytes
    }
  }
  return files
}

export function importSkill(files: Files, folder?: string): Skill {
  const { 'SKILL.md': bytes, ...companions } = files
  if (!bytes) throw new Error(`Missing ${folder ? folder + '/' : ''}SKILL.md`)
  const raw = decode(bytes)
  const { name } = readSkill(raw)
  return { raw, files: companions, folder: folder || `skills/${validName(name) ? name : 'new-skill'}` }
}

export function addSkills(project: Project, incoming: Skill[]): Project {
  const skills = [...project.skills]
  const names = new Set(skills.map(s => s.folder.split('/').at(-1)))
  for (let skill of incoming) {
    const base = skill.folder.split('/').at(-1) || 'skill'
    let name = base
    for (let i = 2; names.has(name); i++) name = `${base.slice(0, 60).replace(/-$/, '')}-${i}`
    if (name !== base) skill = changeSkill(skill, editSkill(skill.raw, 'name', name))
    skills.push(skill)
    names.add(name)
  }
  if (skills.length > 20) throw new Error('Plugins support up to 20 skills.')
  return withSkills({ ...project, page: { kind: 'skill', index: skills.length - 1 } }, skills)
}

export function buildProject(manifest: Manifest, files: Files): Project {
  return { key: crypto.randomUUID(), page: { kind: 'settings' }, manifest, skills: [], files }
}

export function importPlugin(input: Files) {
  const { 'manifest.json': source, ...files } = input
  const manifest = parseManifest(decode(source))
  const skills = (manifest.agentSkills ?? []).map(ref => {
    const folder = pathOf(ref.folder).replace(/\/$/, '')
    if (!safePath(folder)) throw new Error(`Invalid skill folder: ${folder}`)
    const entries = Object.entries(files).filter(([name]) => name.startsWith(folder + '/'))
    const skill = importSkill(Object.fromEntries(entries.map(([name, data]) => [name.slice(folder.length + 1), data])), folder)
    for (const [name] of entries) delete files[name]
    return skill
  })
  return withSkills(buildProject(manifest, files), skills)
}

// A separate plugin ID and skill name let a draft be tested beside the installed original.
export function draftPackage(project: Project, index: number, now = Date.now()): Project {
  const skill = project.skills[index], { name } = readSkill(skill.raw)
  const { copilotAgents: _, ...manifest } = project.manifest
  const draft = changeSkill({ ...skill, folder: `skills/${name}` }, editSkill(skill.raw, 'name', draftName(name)))
  // Minutes since 2026 keep each package newer than the last, so installing again updates it.
  const build = Math.max(0, Math.floor((now - Date.UTC(2026, 0, 1)) / 60000))
  return withSkills({
    ...project, manifest: {
      ...manifest, id: draftId(manifest.id, name), version: `1.0.${build}`,
      name: { short: `${manifest.name.short.slice(0, 22).trim()} (draft)` },
    },
  }, [draft])
}

const openServer = z.looseObject({ url: z.string().optional() })
const openServers = z.record(z.string(), openServer)
const pluginInfo = z.object({
  name: z.string(), version: z.string().optional(), description: z.string().optional(),
  author: z.union([z.string(), z.object({ name: z.string() })]).optional(),
  homepage: z.string().optional(), mcpServers: z.union([openServers, z.string()]).optional(),
})

// Convert only portable plugin components. Never copy environment variables or auth headers.
export function convertPlugin(files: Files, icons: Record<'color.png' | 'outline.png', Uint8Array>) {
  const path = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', '.plugin/plugin.json', 'plugin.json'].find(p => files[p])
  if (!path) throw new Error('Missing plugin.json')
  const info = parse(pluginInfo, decode(files[path]), path)
  const manifest = newManifest(info.name.slice(0, 30))
  if (info.author) manifest.developer.name = typeof info.author === 'string' ? info.author : info.author.name
  if (info.version) manifest.version = info.version
  if (info.homepage) manifest.developer.websiteUrl = info.homepage
  if (info.description) manifest.description = { short: info.description.slice(0, 80), full: info.description }
  const config = typeof info.mcpServers === 'string' ? pathOf(info.mcpServers) : files['.mcp.json'] ? '.mcp.json' : 'mcp.json'
  const servers = typeof info.mcpServers === 'object' ? info.mcpServers :
    files[config] ? parse(z.object({ mcpServers: openServers }), decode(files[config]), config).mcpServers : {}
  const connectors: Connector[] = []
  for (const [name, server] of Object.entries(servers)) {
    if (!server.url?.startsWith('https://')) throw new Error(`${name}: Cowork only supports remote HTTPS servers.`)
    const url = new URL(server.url)
    if (url.username || url.password || url.search || url.hash) throw new Error(`${name}: remove credentials and query parameters before converting.`)
    connectors.push({ id: slug(name), displayName: name, toolSource: { remoteMcpServer: { mcpServerUrl: url.href } } })
  }
  if (connectors.length) manifest.agentConnectors = connectors
  const entries = Object.entries(files).filter(([p]) => /^skills\/[^/]+\//.test(p))
  const folders = entries.filter(([p]) => /^skills\/[^/]+\/SKILL\.md$/.test(p)).map(([p]) => p.split('/').slice(0, 2).join('/'))
  if (!folders.length && !connectors.length) throw new Error('No Cowork components found. Add skills/<name>/SKILL.md or an HTTPS server in .mcp.json. Claude agents, commands and hooks can’t be converted.')
  if (folders.length) manifest.agentSkills = folders.map(folder => ({ folder: `./${folder}` }))
  return importPlugin({
    ...Object.fromEntries(entries), 'manifest.json': encode(json(manifest)),
    'color.png': files['color.png'] ?? icons['color.png'], 'outline.png': files['outline.png'] ?? icons['outline.png'],
  })
}
