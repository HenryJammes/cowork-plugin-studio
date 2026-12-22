import { isMap, parseDocument, stringify } from 'yaml'
import { z } from 'zod'
import { checkCompanions, type Files } from './archive.ts'
import { manifestIssues } from './manifestValidation.ts'
import { agentIssues, updateManifest } from './cowork.ts'
import type { SkillEvals } from './evals.ts'
import { decode, encode, message, pathOf, safePath } from './files.ts'
export { decode, encode, json, message, pathOf, safePath } from './files.ts'

const text = z.string()
const remoteSchema = z.looseObject({
  mcpServerUrl: text,
  authorization: z.looseObject({ type: text, referenceId: text.optional() }).optional(),
  mcpToolDescription: z.looseObject({ file: text }).optional(),
})
const serverSchema = z.looseObject({
  id: text,
  displayName: text,
  description: text.optional(),
  toolSource: z.looseObject({ remoteMcpServer: remoteSchema.optional() }).optional(),
})
const manifestSchema = z.looseObject({
  manifestVersion: text,
  packageName: text.optional(),
  version: text,
  id: text,
  name: z.looseObject({ short: text, full: text.optional() }),
  description: z.looseObject({ short: text, full: text }),
  developer: z.looseObject({ name: text, websiteUrl: text, termsOfUseUrl: text, privacyUrl: text }),
  icons: z.looseObject({ color: text, outline: text }),
  accentColor: text,
  agentSkills: z.array(z.looseObject({ folder: text })).optional(),
  agentConnectors: z.array(serverSchema).optional(),
  copilotAgents: z.looseObject({
    declarativeAgents: z.array(z.looseObject({ id: text, file: text })).optional(),
  }).optional(),
  permissions: z.array(text).optional(),
  validDomains: z.array(text).optional(),
})

export type Connector = z.infer<typeof serverSchema>
export type RemoteServer = z.infer<typeof remoteSchema>
export type Manifest = z.infer<typeof manifestSchema>
export type Page =
  | { kind: 'settings'; tab?: 'General' | 'Developer' | 'Capabilities' }
  | { kind: 'skill'; index: number; evals?: 'Tests' | 'Run' | 'Results' | 'Improve' }
  | { kind: 'server'; index: number }
  | { kind: 'file'; path: string }
export type Skill = { raw: string; files: Files; folder: string; evals?: SkillEvals }
export type Project = {
  key: string
  manifest: Manifest
  skills: Skill[]
  files: Files
  page: Page
  previewPackageName?: string
  generatedAgent?: string
  draft?: { text: string; error?: string }
}

export const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/^-|-$/g, '')
export const schemaUrl = (version: string) => `https://developer.microsoft.com/json-schemas/teams/v${version === 'devPreview' ? 'DevPreview' : version}/MicrosoftTeams.schema.json`
export const toolFile = (server: Connector) => server.toolSource?.remoteMcpServer?.mcpToolDescription?.file
export const validName = (name: string) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 64

export function parse<T>(schema: z.ZodType<T>, source: string, label: string): T {
  let value: unknown
  try { value = JSON.parse(source) }
  catch (error) { throw new Error(`Check the JSON in ${label}: ${message(error)}`) }
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const path = issue.path.join('.').replace(/^agentConnectors\.(\d+)\./, (_, index) => `Connector ${Number(index) + 1} → `)
  const expected = issue.code === 'invalid_type' ? issue.expected : undefined
  const hint = expected === 'string' ? 'enter a text value' : expected ? `provide a JSON ${expected}` : 'check the field format'
  throw new Error(`${label}: ${path ? `for ${path}, ` : ''}${hint}.`)
}

export const parseManifest = (raw: string) => parse(manifestSchema, raw, 'manifest.json')

export function changeVersion(project: Project, version: string): Project {
  const manifest = { ...project.manifest, manifestVersion: version, $schema: schemaUrl(version) }
  // Keep preview-only metadata in the local draft, not in stable ZIPs.
  const previewPackageName = project.manifest.manifestVersion === 'devPreview'
    ? project.manifest.packageName : project.previewPackageName
  if (version === 'devPreview' && previewPackageName !== undefined) manifest.packageName = previewPackageName
  if (version !== 'devPreview') delete manifest.packageName
  return { ...project, manifest, previewPackageName }
}

export function newManifest(name: string): Manifest {
  return {
    $schema: schemaUrl('1.29'),
    manifestVersion: '1.29', version: '1.0.0', id: crypto.randomUUID(),
    developer: {
      name: 'Your organization', websiteUrl: 'https://example.com',
      privacyUrl: 'https://example.com/privacy', termsOfUseUrl: 'https://example.com/terms',
    },
    name: { short: name },
    description: { short: `${name} for Copilot Cowork`, full: `Custom skills and tools for ${name}.` },
    icons: { color: 'color.png', outline: 'outline.png' }, accentColor: '#7568E8',
  }
}

export function newSkill(name: string, description = '', body = ''): Skill {
  return {
    folder: `skills/${name}`, files: {},
    raw: `---\n${stringify({ name, description }, { lineWidth: 0 })}---\n${body}`,
  }
}

export function readSkill(raw: string) {
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(raw)
  if (!match || match.index !== 0) throw new Error('Start SKILL.md with YAML between two --- lines.')
  const doc = parseDocument(match[1])
  if (doc.errors.length) throw new Error(doc.errors[0].message)
  if (!isMap(doc.contents)) throw new Error('Use a YAML mapping with name and description.')
  function field(key: string) {
    const value = doc.get(key) ?? ''
    if (typeof value !== 'string') throw new Error(`The YAML field “${key}” must be text.`)
    return value
  }
  const header = match[0]
  return { name: field('name'), description: field('description'), body: raw.slice(header.length), header, doc }
}

export function skillInfo(skill: Skill) {
  try {
    return { data: readSkill(skill.raw) }
  } catch (error) {
    return { error: message(error) }
  }
}

export function editSkill(raw: string, field: 'name' | 'description' | 'body', value: string) {
  const { header, body, doc } = readSkill(raw)
  if (field === 'body') return header + (header.endsWith('\n') ? '' : '\n') + value
  doc.set(field, value)
  return `---\n${doc.toString({ lineWidth: 0 })}---\n${body}`
}

export function changeSkill(skill: Skill, raw: string): Skill {
  const next = { ...skill, raw }
  const name = skillInfo(next).data?.name
  if (name && validName(name)) next.folder = skill.folder.slice(0, skill.folder.lastIndexOf('/') + 1) + name
  return next
}

export function withSkills(project: Project, skills: Skill[]): Project {
  const refs = project.manifest.agentSkills ?? []
  const agentSkills = skills.length ? skills.map((s, i) => {
    const ref = refs.length === skills.length ? refs[i] : refs.find(item => pathOf(item.folder) === s.folder)
    if (ref && pathOf(ref.folder) === s.folder) return ref
    return { ...ref, folder: `./${s.folder}` }
  }) : undefined
  return { ...project, skills, manifest: { ...project.manifest, agentSkills } }
}

export function withServers(project: Project, servers: Connector[]): Project {
  return { ...project, manifest: { ...project.manifest, agentConnectors: servers.length ? servers : undefined } }
}

export function editJson(project: Project, source: string): Project {
  const { page, manifest, skills } = project
  const draft = { text: source }
  try {
    if (page.kind === 'server') {
      const server = parse(serverSchema, source, `Connector ${page.index + 1}`)
      const servers = (manifest.agentConnectors ?? []).with(page.index, server)
      return { ...withServers(project, servers), draft }
    }
    const next = parseManifest(source)
    const refs = next.agentSkills ?? []
    if (refs.length !== skills.length || refs.some((ref, i) => pathOf(ref.folder) !== skills[i].folder)) {
      throw new Error('Skill folders follow SKILL.md. Add, rename or remove skills in the explorer.')
    }
    return { ...updateManifest(project, next), draft }
  } catch (error) {
    return { ...project, draft: { ...draft, error: message(error) } }
  }
}

export function setTools(project: Project, index: number, value?: string): Project {
  const servers = [...(project.manifest.agentConnectors ?? [])]
  const connector = servers[index]
  const remote = connector.toolSource?.remoteMcpServer
  if (!remote) throw new Error('Tool descriptions require a remote MCP server.')
  const files = { ...project.files }
  let file = toolFile(connector)
  if (!file) {
    const stem = slug(connector.id) || 'connector'
    file = `./tools/${stem}.json`
    for (let i = 2; Object.hasOwn(files, pathOf(file)); i++) file = `./tools/${stem}-${i}.json`
  }
  const path = pathOf(file)
  const agentFile = project.manifest.copilotAgents?.declarativeAgents?.[0]?.file
  const valid = safePath(path) && /\.json$/i.test(path) && path.toLowerCase() !== 'manifest.json' &&
    path.toLowerCase() !== pathOf(agentFile ?? '').toLowerCase()
  if (value !== undefined && !valid) {
    throw new Error('Set a separate relative .json tool file path in Code view.')
  }
  if (value !== undefined) files[path] = encode(value)
  else if (valid && !servers.some((item, i) => index !== i && pathOf(toolFile(item) ?? '') === path)) delete files[path]
  const remoteMcpServer = { ...remote, mcpToolDescription: value === undefined ? undefined : { file } }
  servers[index] = { ...connector, toolSource: { ...connector.toolSource, remoteMcpServer } }
  return withServers({ ...project, files }, servers)
}

function isUrl(input: string, https = true) {
  if (!URL.canParse(input)) return false
  const { protocol, username, password } = new URL(input)
  return (protocol === 'https:' || !https && protocol === 'http:') && !username && !password
}

export type Issue = { page: Page; text: string; code?: boolean }
export function issues(project: Project): Issue[] {
  const { manifest: m, skills, files, draft } = project
  const servers = m.agentConnectors ?? []
  const result: Issue[] = []
  const problem = (text: string, page: Page = { kind: 'settings' }) => result.push({ page, text })
  if (draft?.error) problem(draft.error, project.page)
  if (!skills.length && !servers.length && !m.copilotAgents?.declarativeAgents?.length)
    problem('Add at least one skill, connector or agent capability.')
  result.push(...agentIssues(project))
  if (skills.length > 20 || servers.length > 10) problem('Use up to 20 skills and 10 connectors.')
  if (!m.name.short.trim() || m.name.short.length > 30 || (m.name.full?.length ?? 0) > 100) problem('Set a plugin name (1–30 characters) and an optional full name (up to 100).')
  if (!m.description.short.trim() || m.description.short.length > 80 || !m.description.full.trim() || m.description.full.length > 4000) problem('Provide short and full plugin descriptions (up to 80 and 4,000 characters).')
  if (!/^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/.test(m.version)) problem('Use a semantic plugin version, such as 1.0.0.')
  if (!z.guid().safeParse(m.id).success) problem('Enter a valid plugin GUID.')
  if (!/^#[a-f0-9]{6}$/i.test(m.accentColor)) problem('Use a six-digit hex accent color.')
  if (m.permissions?.some(permission => !['identity', 'messageTeamMembers'].includes(permission))) problem('Unknown Microsoft 365 permission.')
  if ((m.validDomains?.length ?? 0) > 100) problem('Include up to 100 valid domains.')
  if (!m.developer.name.trim() || m.developer.name.length > 32) problem('Enter a developer name (1–32 characters).')
  if (![m.developer.websiteUrl, m.developer.privacyUrl, m.developer.termsOfUseUrl].every(url => isUrl(url, false))) problem('Enter valid developer website, privacy and terms URLs.')
  for (const [type, size] of [['color', 192], ['outline', 32]] as const) {
    const path = pathOf(m.icons[type])
    const png = Object.hasOwn(files, path) && files[path]
    if (!png || png.length < 24 || png[0] !== 137 || decodePngSize(png, 16) !== size || decodePngSize(png, 20) !== size)
      problem(`Choose a ${size} × ${size} PNG for the ${type} icon.`)
  }
  const names = new Set<string>()
  skills.forEach((skill, index) => {
    const page = { kind: 'skill', index } as const
    const { data, error } = skillInfo(skill)
    if (!data) return problem(`Skill ${index + 1}: ${error}`, page)
    const { name, description } = data
    if (!validName(name)) problem('Use a skill name of 1–64 lowercase letters, numbers and single hyphens.', page)
    else if (names.has(name)) problem(`Duplicate skill: ${name}.`, page)
    names.add(name)
    if (!description.trim() || description.length > 1024) problem(`${name}: enter a description (1–1,024 characters).`, page)
    if (skill.folder.split('/').at(-1) !== name || skill.folder.length > 254 || !safePath(skill.folder)) problem(`Invalid skill folder: ${skill.folder}.`, page)
    if (encode(skill.raw).length > 1048576) problem(`${name}: SKILL.md exceeds 1 MB.`, page)
    try { checkCompanions(skill.files) } catch (error) { problem(`${name}: ${message(error)}`, page) }
  })
  const ids = new Set<string>()
  servers.forEach((server, index) => {
    const page = { kind: 'server', index } as const
    if (!server.id.trim() || server.id.length > 64 || ids.has(server.id)) problem('Each connector needs a unique ID (1–64 characters).', page)
    ids.add(server.id)
    if (!server.displayName.trim() || server.displayName.length > 128 || (server.description?.length ?? 0) > 4000) problem('Set a connector display name (1–128 characters) and limit the description to 4,000 characters.', page)
    if (!server.toolSource) return
    if (Object.keys(server.toolSource).length !== 1) {
      result.push({ page, code: true, text: `${server.displayName}: choose one tool source or remove toolSource to reference an existing connector.` })
      return
    }
    const remote = server.toolSource.remoteMcpServer
    if (!remote) return
    const { authorization: auth, mcpServerUrl, mcpToolDescription } = remote
    if (!isUrl(mcpServerUrl)) problem(`${server.displayName}: enter a valid HTTPS endpoint.`, page)
    if (auth && !(auth.type === 'None' && auth.referenceId === undefined || auth.type === 'OAuthPluginVault' && auth.referenceId?.trim() && auth.referenceId.length <= 128))
      problem(`${server.displayName}: use automatic registration, no auth, or OAuth with a reference ID.`, page)
    if (!mcpToolDescription && m.manifestVersion === '1.28') problem('Manifest 1.28 requires a tool file. Add one or switch to 1.29.', page)
    if (mcpToolDescription) {
      const path = pathOf(mcpToolDescription.file)
      try {
        if (!safePath(path) || !Object.hasOwn(files, path)) throw new Error('Missing tool file')
        const data = JSON.parse(decode(files[path]))
        const tools = Array.isArray(data) ? data : data?.tools ?? data?.result?.tools
        if (Array.isArray(tools) && tools.some(t => typeof t?.name !== 'string' || !t.name.trim())) throw new Error('Enter a name for each tool')
      } catch (error) { problem(`${path}: ${message(error)}`, page) }
    }
  })
  return result.length ? result : manifestIssues(m)
}

function decodePngSize(png: Uint8Array, offset: number) {
  return new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(offset)
}
