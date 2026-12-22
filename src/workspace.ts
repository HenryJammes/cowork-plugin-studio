import { createStore, get, set, promisifyRequest } from 'idb-keyval'
import { newManifest, newSkill, withSkills, type Project } from './model'
import { buildProject } from './packages'
import { defaultIcons } from './icons'

export function createPlugin(name: string) {
  return buildProject(newManifest(name), defaultIcons())
}

function example() {
  const project = createPlugin('Productivity Kit')
  project.manifest.description = {
    short: 'Turn everyday meetings, emails and updates into clear next steps.',
    full: 'Summarize meetings, draft thoughtful email replies and turn project notes into concise weekly reports.',
  }
  project.manifest.agentConnectors = [
    { id: 'microsoft-learn', displayName: 'Microsoft Learn', description: 'Search official Microsoft documentation and code samples.',
      toolSource: { remoteMcpServer: { mcpServerUrl: 'https://learn.microsoft.com/api/mcp', authorization: { type: 'None' } } } },
    { id: 'github', displayName: 'GitHub', description: 'Look up repositories, issues and pull requests on GitHub.',
      toolSource: { remoteMcpServer: { mcpServerUrl: 'https://api.githubcopilot.com/mcp/' } } },
  ]
  project.page = { kind: 'skill', index: 0 }
  return withSkills(project, [
    newSkill('meeting-summary', 'Summarize meeting transcripts into key decisions, action items, and next steps. Use when the user asks for a meeting recap.', `# Meeting summary

Turn a meeting transcript into a **concise, actionable recap**.

## Instructions

1. Read the full transcript and identify the main topics.
2. Extract **key decisions** and who made them.
3. List action items with an \`owner\` and \`due date\`.
4. Highlight open questions for the next meeting.

## Output format

- **Overview** — two or three sentences
- **Decisions** — a short bulleted list
- **Action items** — a table with owners and deadlines

> If a deadline is missing, mark it as \`TBD\` rather than guessing.`),
    newSkill('draft-email', 'Draft a reply in the tone of the original email. Use when the user wants help responding to a message.', `# Draft email

Read the thread and summarize the most recent request.

## Write the reply

1. Match the tone of the sender.
2. Answer each question directly.
3. Close with a **clear next step**.

Return a subject line and the draft. Do not send it.`),
    newSkill('weekly-report', 'Turn notes and project updates into a weekly status report for the team.', `# Weekly report

Group updates by project and remove duplicates.

## Sections

- **Highlights**: the most important outcomes
- **Blockers**: what is waiting on others
- **Next week**: priorities and owners

Link to the original notes where available.`),
  ])
}

export type Saved = { key: string; name: string }
const store = createStore('plugin-studio', 'projects')
export const summary = (project: Project) => ({ key: project.key, name: project.manifest.name.short || 'Untitled plugin' })
export const loadProject = (key: string) => get<Project>(key, store)
export const markTourSeen = () => set('tourSeen', true, store)

// These belong to the person, not the plugin, so sharing a plugin never shares "No limit".
export type RunPreferences = {
  limit: number | null; moveChats: boolean; repeats: number; models: string[]; efforts: string[]; plugins?: string[]; includeDefaults: boolean
  // The GitHub account the user agreed to send skill text to. Asked again if the account changes.
  copilotConsent?: string; copilotModel?: string; shareTests: boolean; improveRuns: number; improveModel?: string; improveEffort: string
}
export const defaultRunPreferences: RunPreferences = { limit: 100, moveChats: true, repeats: 3, models: [], efforts: ['low'], includeDefaults: true, shareTests: false, improveRuns: 3, improveEffort: 'low' }
export const loadRunPreferences = async () => ({ ...defaultRunPreferences, ...await get<Partial<RunPreferences>>('runPreferences', store) })
export const saveRunPreferences = (preferences: RunPreferences) => set('runPreferences', preferences, store)

export async function openWorkspace() {
  const [recent = [], tourSeen] = await Promise.all([get<Saved[]>('recent', store), get<boolean>('tourSeen', store)])
  if (!recent.length) return { recent, project: example(), firstVisit: !tourSeen }
  const project = await loadProject(recent[0].key)
  if (!project) throw new Error('Could not find your last plugin in browser storage.')
  return { recent, project, firstVisit: !tourSeen }
}

// Edit the recent list and the project in the same transaction, including across tabs.
function persist(key: string, project?: Project) {
  return store('readwrite', async db => {
    const previous = await promisifyRequest<Saved[] | undefined>(db.get('recent'))
    const recent = (previous ?? []).filter(item => item.key !== key)
    if (project) {
      recent.unshift(summary(project))
      db.put(project, key)
    } else {
      db.delete(key)
    }
    db.put(recent, 'recent')
    await promisifyRequest(db.transaction)
    return recent
  })
}

export const saveProject = (project: Project) => persist(project.key, project)
export const removeProject = (key: string) => persist(key)
