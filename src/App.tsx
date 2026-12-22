import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle, ArrowDownToLine, Check, ChevronRight, CircleCheck, CodeXml, Compass, Copy, Download,
  Ellipsis, File, FileArchive, FileDown, FileJson, FileText, FlaskConical, FolderOpen, Menu,
  Package, PanelLeft, Paperclip, Plus, Server, ShieldCheck, SlidersHorizontal, Sparkles, Trash2, Upload, X,
} from 'lucide-react'
import { readArchive, writeArchive } from './archive'
import {
  changeSkill, editJson, editSkill, issues, json, message, newSkill, pathOf, setTools, skillInfo, slug, toolFile,
  withServers, withSkills, type Page, type Project,
} from './model'
import { addSkills, convertPlugin, draftPackage, importPlugin, importSkill, packageFiles } from './packages'
import { createPlugin, loadProject, markTourSeen, removeProject, saveProject, summary, type Saved } from './workspace'
import { defaultIcons } from './icons'
import { Sidebar, skillTitle } from './Sidebar'
import { Editor } from './Editor'
import { Settings, SkillForm } from './Forms'
import { basename, fileMode, FileManager, fileSize, SupportingEditor } from './SupportingFiles'
import { fileText, removeSupportingFile, supportingFiles } from './supporting'
import { ConnectorForm } from './ConnectorForm'
import { Tour, tourSteps } from './Tour'
import { Evals, type Update } from './EvalsTab'
import { evalsOf } from './evals'

const dialogs = {
  plugins: 'Your plugins', new: 'New plugin', remove: 'Confirm removal', files: 'Package files',
  problems: 'Package checks', attachments: 'Supporting files', addFile: 'Add supporting file', importSkill: 'Import skills',
  privacy: 'Your plugin data stays in this browser',
}
type DialogName = keyof typeof dialogs
type Notice = { text: string; error?: boolean }
const local = import.meta.env.MODE === 'runner'

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('input[type="text"]')?.focus()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={close} onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div className="dialog-body">
      <div className="line dialog-title"><h2>{title}</h2><span className="spacer" />
        <button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button>
      </div>
      {children}
    </div>
  </dialog>
}

function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

const isMobile = () => window.matchMedia('(max-width: 760px)').matches

export function App({ initial, recent, firstVisit, storageError }: { initial: Project; recent: Saved[]; firstVisit?: boolean; storageError?: string }) {
  const [project, setProject] = useState(initial)
  const [saved, setSaved] = useState(recent)
  const [saving, setSaving] = useState(true)
  const [saveError, setSaveError] = useState(storageError)
  const saveLabel = saveError ? 'Not saved' : saving ? 'Saving in this browser…' : 'Saved in this browser'
  const [dialog, setDialog] = useState<DialogName>()
  const [notice, setNotice] = useState<Notice>()
  const [side, setSide] = useState(!isMobile())
  const [tourIndex, setTourIndex] = useState<number | null>(firstVisit ? 0 : null)
  const explorerOpen = tourIndex === null ? side : tourSteps[tourIndex].explorer || (side && !isMobile())
  const [menu, setMenu] = useState(false)
  const [code, setCode] = useState(!!initial.draft)
  const [cursor, setCursor] = useState([1, 1])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [incoming, setIncoming] = useState<Project['skills']>([])
  const [deleting, setDeleting] = useState<Saved>()
  const picker = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const pendingSave = useRef(Promise.resolve())
  const { manifest, page, skills, draft } = project
  const servers = manifest.agentConnectors ?? []
  const skill = page.kind === 'skill' ? skills[page.index] : undefined
  const server = page.kind === 'server' ? servers[page.index] : undefined
  const supporting = useMemo(() => supportingFiles(project), [project])
  const file = page.kind === 'file' ? supporting[page.path] : undefined
  const text = useMemo(() => file && fileText(file), [file])
  const mode = page.kind === 'file' ? fileMode(page.path) : undefined
  const parsed = useMemo(() => skill && skillInfo(skill), [skill])
  const errors = useMemo(() => issues(project), [project])
  const rawError = draft?.error || parsed?.error
  const evals = page.kind === 'skill' && parsed?.data ? page.evals : undefined
  const raw = !evals && (code || (!!rawError && !file))
  const toolPath = server && toolFile(server)
  const name = page.kind === 'file' ? basename(page.path) : skill ? skillTitle(skill) : server ? server.displayName || 'Untitled connector' : 'Plugin settings'
  const pageKey = project.key + page.kind + (page.kind === 'settings' ? '' : page.kind === 'file' ? page.path : page.index)
  const otherPlugins = saved.filter(s => s.key !== project.key)
  const report = (text: string) => setNotice({ text, error: true })
  const toast = (text: string) => setNotice({ text })

  useEffect(() => {
    if (firstVisit) markTourSeen().catch(error => report(`Could not remember the tour: ${message(error)}`))
  }, [firstVisit])

  useEffect(() => {
    if (storageError) return
    let current = true
    setSaving(true)
    pendingSave.current = pendingSave.current.then(async () => {
      try {
        const list = await saveProject(project)
        if (current) { setSaved(list); setSaveError(undefined) }
      } catch (err) {
        if (current) setSaveError(message(err))
      } finally {
        if (current) setSaving(false)
      }
    })
    return () => { current = false }
  }, [project, storageError])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), notice.error ? 9000 : 4500)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)')
    const resize = () => setSide(!media.matches)
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(false)
        if (media.matches) setSide(false)
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', key)
    media.addEventListener('change', resize)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', key)
      media.removeEventListener('change', resize)
    }
  }, [])

  function show(which?: DialogName) {
    setMenu(false)
    setDialog(which)
  }
  function replayTour() {
    show()
    setTourIndex(0)
  }
  function resetView(next: Project) {
    setProject(next)
    setCode(!!next.draft)
    setCursor([1, 1])
    if (isMobile()) setSide(false)
    show()
  }
  function canLeave() {
    if (!draft?.error) return true
    show()
    report('Fix the error or discard the invalid edit first.')
    return false
  }
  function navigate(target: Page, openCode = false) {
    if (!canLeave()) return
    resetView({ ...project, page: target, draft: undefined })
    if (openCode) setCode(true)
  }
  async function switchTo(key: string) {
    if (key === project.key) return show()
    try {
      await pendingSave.current
      const next = await loadProject(key)
      if (!next) throw new Error('This plugin is no longer in local storage.')
      resetView(next)
    } catch (error) { show(); report(message(error)) }
  }
  function add(kind: 'skill' | 'server') {
    if (!canLeave()) return
    const clean = { ...project, draft: undefined }
    if (kind === 'skill') {
      if (skills.length >= 20) return report('A plugin can contain up to 20 skills.')
      resetView(addSkills(clean, [newSkill('new-skill')]))
    } else {
      if (servers.length >= 10) return report('A plugin can contain up to 10 connectors.')
      let id = 'new-server'
      for (let i = 2; servers.some(s => s.id === id); i++) id = `new-server-${i}`
      resetView(withServers({ ...clean, page: { kind, index: servers.length } }, [
        ...servers, { id, displayName: 'New server', toolSource: { remoteMcpServer: { mcpServerUrl: '' } } },
      ]))
    }
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('main .field input')?.select())
  }
  function removeItem() {
    if (page.kind === 'settings') return
    if (page.kind === 'file') {
      const index = skills.findIndex(item => page.path.startsWith(`${item.folder}/`))
      const next = removeSupportingFile(project, page.path)
      resetView({ ...next, draft: undefined, page: index < 0 ? { kind: 'settings' } : { kind: 'skill', index } })
      return
    }
    const { index, kind } = page
    const clean = { ...project, draft: undefined }
    const next = kind === 'skill'
      ? withSkills(clean, skills.toSpliced(index, 1))
      : withServers(server && toolFile(server) ? setTools(clean, index, undefined) : clean, servers.toSpliced(index, 1))
    const length = (kind === 'skill' ? skills : servers).length - 1
    resetView({ ...next, page: length ? { kind, index: Math.min(index, length - 1) } : { kind: 'settings' } })
  }
  async function remove() {
    try {
      if (!deleting) return removeItem()
      await pendingSave.current
      const next = deleting.key === project.key
        ? (otherPlugins.length ? await loadProject(otherPlugins[0].key) : createPlugin('Untitled plugin')) : project
      if (!next) throw new Error('Could not open the next plugin.')
      await removeProject(deleting.key)
      setSaved(saved.filter(item => item.key !== deleting.key))
      resetView(next)
    } catch (err) { show(); report(message(err)) }
  }
  function updateSkill(raw: string) {
    if (skill && page.kind === 'skill') setProject(withSkills(project, skills.with(page.index, changeSkill(skill, raw))))
  }
  function browse() {
    show()
    if (canLeave()) picker.current?.click()
  }
  function insertSkills(items: Project['skills'], fresh: boolean) {
    try {
      const target = fresh ? createPlugin('My plugin') : { ...project, draft: undefined }
      const next = addSkills(target, items)
      resetView(next)
      toast(`${items.length === 1 ? 'Skill' : `${items.length} skills`} added to ${next.manifest.name.short}.`)
    } catch (error) { show(); report(message(error)) }
  }
  async function importFiles(input: File[], drop = false) {
    if (!input.length || !canLeave() || busy) return
    setBusy(true)
    try {
      if (input.length > 20 || input.reduce((total, file) => total + file.size, 0) > 72 * 1024 * 1024)
        throw new Error('Choose up to 20 files and at most 72 MB at a time.')
      const items: Project['skills'] = []
      for (const file of input) {
        const { kind, files } = await readArchive(file)
        if (kind === 'skill') items.push(importSkill(files))
        else {
          if (input.length > 1) throw new Error('Open one plugin ZIP at a time, or select several standalone skills.')
          const next = kind === 'plugin' ? importPlugin(files) : convertPlugin(files, defaultIcons())
          resetView(next)
          toast(kind === 'plugin' ? 'Plugin opened as a new local copy.' : 'Converted skills and HTTPS servers only. Review authentication and developer details before publishing.')
          return
        }
      }
      if (drop || !skills.length && !servers.length) insertSkills(items, false)
      else { setIncoming(items); show('importSkill') }
    } catch (err) { report(message(err)) }
    finally { setBusy(false) }
  }
  async function exportZip() {
    if (errors.length) return show('problems')
    try {
      setBusy(true)
      const zip = await writeArchive(packageFiles(project))
      download(zip, `${slug(manifest.name.short) || 'plugin'}.zip`)
      if (manifest.developer.websiteUrl === 'https://example.com') toast('ZIP downloaded. Replace example developer details before publishing.')
    } catch (err) { report(message(err)) }
    finally { setBusy(false) }
  }
  function changeMode(next: boolean) {
    if (!next && rawError) return report('Fix the syntax error to return to Visual mode.')
    if (!next && draft || evals) setProject({ ...project, draft: undefined, page: page.kind === 'skill' ? { kind: 'skill', index: page.index } : page })
    setCode(next)
  }
  function openEvals(tab: typeof evals = 'Tests') {
    if (page.kind !== 'skill') return
    if (rawError) return report('Fix the syntax error to open the tests.')
    setProject({ ...project, page: { ...page, evals: tab } })
  }
  // Results arrive while other edits happen, so this always changes the latest project.
  const updateEvals: Update = change => setProject(current => {
    if (page.kind !== 'skill' || current.key !== project.key || !current.skills[page.index]) return current
    const skill = current.skills[page.index], before = evalsOf(skill), after = change(before)
    if (after === before) return current
    return { ...current, skills: current.skills.with(page.index, { ...skill, evals: { ...after, id: after.id || crypto.randomUUID() } }) }
  })
  function acceptBody(body: string) {
    setProject(current => {
      if (page.kind !== 'skill' || current.key !== project.key || !current.skills[page.index]) return current
      const skill = current.skills[page.index]
      return withSkills(current, current.skills.with(page.index, changeSkill(skill, editSkill(skill.raw, 'body', body))))
    })
  }
  async function exportDraft() {
    if (page.kind !== 'skill') return
    if (errors.length) return show('problems')
    try { download(await writeArchive(packageFiles(draftPackage(project, page.index))), 'test-plugin.zip') }
    catch (error) { report(message(error)) }
  }
  function onCursor(line: number, col: number) { setCursor([line, col]) }
  const fileList = useMemo(() => {
    if (dialog !== 'files') return []
    try { return Object.entries(packageFiles(project)) }
    catch (error) { return message(error) }
  }, [project, dialog])

  return <div className={`studio${explorerOpen ? ' side-open' : ''}`} spellCheck={false}
    onDragOver={e => {
      if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(tourIndex === null && !dialog) }
    }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
    onDrop={e => {
      e.preventDefault(); setDragging(false)
      if (tourIndex === null && !dialog) void importFiles(Array.from(e.dataTransfer.files), true)
    }}>
    <header>
      <button className="icon-btn mobile-menu" onClick={() => setSide(!side)} aria-label="Open explorer"><Menu size={20} /></button>
      <img src="/studio.svg" alt="" width="31" height="31" />
      <h1>Plugin Studio</h1>
      <span className="brand-context">Copilot Cowork</span>
      <div className="spacer" />
      <button className={`saved${saveError ? ' warning' : ''}`} data-tour="privacy" onClick={() => show('privacy')}
        aria-label={`Privacy details: ${saveLabel}. ${local ? 'Tests run in Cowork.' : 'No uploads.'}`}
        title={local ? 'Only tests you run are sent to Cowork. View privacy details.' : 'Your plugin data is never sent to a server. View privacy details.'} aria-haspopup="dialog">
        {saveError ? <AlertCircle size={16} /> : <ShieldCheck size={16} />}
        <span>{saveLabel}</span>
        <span aria-hidden="true">·</span>{local ? 'Local runner' : 'No uploads'}
      </button>
      <span className="divider" />
      <button className="btn new-plugin" aria-label="New plugin" title="New plugin" data-tour="create" onClick={() => show('new')}><Plus size={16} /><span>New plugin</span></button>
      <input type="file" multiple accept=".zip,.skill,.md" hidden ref={picker} aria-label="Import files" onChange={e => {
        void importFiles(Array.from(e.target.files ?? [])); e.target.value = ''
      }} />
      <button className="btn" disabled={busy} onClick={browse} aria-label="Import" title="Import a plugin or skill"><Upload size={16} /><span>Import</span></button>
      <button className="btn primary" disabled={busy} onClick={exportZip} aria-label="Download ZIP" data-tour="download"><Download size={16} />Download ZIP</button>
    </header>
    {explorerOpen && <>
      <div className="backdrop" onClick={() => setSide(false)} />
      <Sidebar key={project.key} project={project} navigate={navigate} add={add} browse={browse}
        supporting={Object.keys(supporting).sort()} addFile={() => { if (canLeave()) show('addFile') }}
        plugins={() => show('plugins')} create={() => show('new')} files={() => show('files')} />
    </>}
    <main>
      <div className="toolbar">
        <button className="icon-btn collapse" title="Toggle explorer" aria-label="Toggle explorer" onClick={() => setSide(!side)}><PanelLeft size={17} /></button>
        <span className="divider" />
        <div className="crumbs">
          {file ? <Paperclip size={16} /> : skill ? <Sparkles size={16} className="purple" /> : server ? <Server size={16} className="teal" /> : <FileJson size={16} className="purple" />}
          <span>{file ? 'Supporting files' : skill ? 'Skills' : server ? 'Connectors' : 'Plugin settings'}</span>
          <ChevronRight size={14} />
          <strong>{page.kind === 'settings' ? 'manifest.json' : name}</strong>
          {skill && raw && <><ChevronRight size={14} /><span>SKILL.md</span></>}
        </div>
        <div className="spacer" />
        {(!file || (mode === 'markdown' && text !== undefined)) && <div className="toggle" role="group" aria-label="Editor mode">
          <button aria-pressed={!raw && !evals} onClick={() => changeMode(false)}><SlidersHorizontal size={14} />Visual</button>
          <button aria-pressed={raw} onClick={() => changeMode(true)}><CodeXml size={16} />Code</button>
          {skill && <button aria-pressed={!!evals} onClick={() => openEvals()}><FlaskConical size={14} />Evals</button>}
        </div>}
        <div className="menu-anchor" ref={menuRef}>
          <button className="icon-btn" title="More actions" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={19} /></button>
          {menu && <div className="popover">
            {skill && <>
              <button onClick={() => insertSkills([{ ...skill, evals: skill.evals && { ...skill.evals, id: crypto.randomUUID(), runs: [], versions: [] } }], false)}><Copy size={15} />Duplicate skill</button>
              <button onClick={() => { download(new Blob([skill.raw], { type: 'text/markdown' }), 'SKILL.md'); show() }}><FileDown size={15} />Download SKILL.md</button>
            </>}
            <button onClick={() => show('files')}><FileArchive size={15} />Package files</button>
            <button onClick={() => show('problems')}><CircleCheck size={15} />Check package</button>
            <button onClick={replayTour}><Compass size={15} />Take the tour</button>
            <button className="danger" onClick={() => { setDeleting(page.kind === 'settings' ? summary(project) : undefined); show('remove') }}>
              <Trash2 size={15} />Remove {file ? 'file' : skill ? 'skill' : server ? 'connector' : 'plugin'}
            </button>
          </div>}
        </div>
      </div>
      {saveError && <div className="error-bar">Local save unavailable. Download a ZIP before leaving. {saveError}</div>}
      {rawError && <div className="error-bar" role="alert"><span>{rawError}</span>
        {draft && <button className="btn" onClick={() => setProject({ ...project, draft: undefined })}>Discard invalid edit</button>}
      </div>}
      <div className={raw || file ? 'raw' : 'form-scroll'} key={pageKey}>
        {page.kind === 'file' && file ? <SupportingEditor project={project} path={page.path} bytes={file} text={text} code={code}
          onCursor={onCursor} onChange={setProject} report={report}
          download={() => download(new Blob([new Uint8Array(file)]), name)} /> :
          raw ? <Editor label={skill ? 'SKILL.md' : 'JSON'} mode={skill ? 'markdown' : 'json'} onCursor={onCursor}
          value={skill?.raw ?? draft?.text ?? json(server ?? manifest)}
          onChange={source => skill ? updateSkill(source) : setProject(editJson(project, source))} /> :
          evals && skill && parsed?.data ? <Evals key={skill.folder} skill={skill} data={parsed.data} tab={evals} onTab={openEvals} onChange={updateEvals} onBody={acceptBody}
            download={download} draftPackage={exportDraft} report={report} toast={toast} /> :
          skill && parsed?.data ? <SkillForm data={parsed.data} skill={skill} onChange={updateSkill} onFiles={() => show('attachments')} onCursor={onCursor} /> :
          server && page.kind === 'server' ? <ConnectorForm connector={server} connectors={servers} manifestVersion={manifest.manifestVersion}
            onChange={next => {
              const updated = toolPath && !next.toolSource ? setTools(project, page.index, undefined) : project
              setProject(withServers(updated, servers.with(page.index, next)))
            }}
            tools={toolPath === undefined ? undefined : Object.hasOwn(project.files, pathOf(toolPath)) ? new TextDecoder().decode(project.files[pathOf(toolPath)]) : ''}
            onToolsChange={value => {
              try { setProject(setTools(project, page.index, value)) } catch (error) { report(message(error)) }
            }} /> : <Settings project={project} onChange={setProject} report={report} />}
      </div>
    </main>
    <footer>
      <button className={errors.length ? 'warning' : ''} onClick={() => show('problems')}>
        {errors.length ? <AlertCircle size={14} /> : <CircleCheck size={14} />}
        {errors.length ? `${errors.length} issue${errors.length > 1 ? 's' : ''}` : 'No issues'}
      </button>
      <span className="divider" />
      <button onClick={() => show('files')}><Package size={14} />Manifest {manifest.manifestVersion}</button>
      <div className="spacer" />
      {!evals && (skill || raw || text !== undefined) && <span>Ln {cursor[0]}, Col {cursor[1]}</span>}
      {(!file || text !== undefined) && <span className="encoding">UTF-8</span>}
      {file && text === undefined ? <span><File size={13} />Binary</span> :
        mode === 'text' ? <span><FileText size={13} />Text</span> :
        skill || mode === 'markdown' ? <span><FileText size={13} />Markdown</span> : <span><FileJson size={13} />JSON</span>}
    </footer>
    {notice && <div className={`notice${notice.error ? ' warning' : ''}`} role="status">
      {notice.error ? <AlertCircle size={17} /> : <Check size={17} />}{notice.text}
      <button className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(undefined)}><X size={15} /></button>
    </div>}
    {dragging && <div className="drag-target"><Upload size={30} />Drop a plugin ZIP or add skills</div>}
    {tourIndex !== null && <Tour index={tourIndex} go={setTourIndex} close={() => setTourIndex(null)} saveError={saveError} />}
    {dialog && <Dialog key={dialog} title={dialogs[dialog]} close={() => show()}>
      {dialog === 'privacy' && <div className="privacy-info fields">
        <p className="line"><ShieldCheck size={23} />{local ? 'Only the tests you run leave this computer.' : 'Plugin Studio never sends your files, edits or settings to a server.'}</p>
        {local && <p>When you run tests, the local runner sends each request to Cowork with your account. Quick tests include the skill’s text. Improve with AI also sends the skill’s text and measurements to GitHub Copilot, after you agree. Full run records are kept in a folder on this computer, shown in the terminal, and can contain business data.</p>}
        <p>The browser handles imports, validation and ZIP creation. Studio has no analytics, cloud sync or connection to the MCP servers you configure.</p>
        <p>{saveError ? 'Browser storage is unavailable. Download a ZIP before leaving.' :
          'Drafts are saved in this browser profile only. Clearing site data removes them. Download a ZIP to keep a backup or move to another device.'}</p>
        <button className="btn" onClick={replayTour}><Compass size={16} />Take the tour</button>
      </div>}
      {dialog === 'new' && <form className="fields" onSubmit={e => {
        e.preventDefault()
        const value = String(new FormData(e.currentTarget).get('name')).trim()
        if (value) resetView(createPlugin(value))
      }}>
        <label className="field"><span>Plugin name</span><input type="text" name="name" placeholder="My plugin" required pattern=".*\S.*" maxLength={30} /></label>
        <p className="hint">Your current plugin stays in this browser. Switch between plugins from the explorer.</p>
        <button className="btn primary" type="submit"><Plus size={16} />Create plugin</button>
      </form>}
      {dialog === 'plugins' && <div className="plugin-list">
        {[summary(project), ...otherPlugins].map(item => <div key={item.key} className="line">
          <button className="file-row grow" onClick={() => switchTo(item.key)}>
            <Package size={17} /><span>{item.name}</span><span className="spacer" />{item.key === project.key && <Check size={16} />}
          </button>
          <button className="icon-btn" aria-label={`Remove ${item.name}`} onClick={() => { setDeleting(item); show('remove') }}><Trash2 size={15} /></button>
        </div>)}
        <div className="line"><button className="btn grow" onClick={browse}><FolderOpen size={15} />Import</button>
          <button className="btn primary grow" onClick={() => show('new')}><Plus size={16} />New plugin</button></div>
      </div>}
      {dialog === 'remove' && <div className="fields">
        <p>Remove <strong>{deleting?.name ?? (page.kind === 'file' ? page.path : name)}</strong> {deleting ? 'from this browser' : 'from this plugin'}? This can’t be undone.</p>
        {!deleting && file && <p className="hint">References to this file in other documents won’t be updated.</p>}
        <div className="line"><span className="spacer" /><button className="btn" onClick={() => show()}>Cancel</button>
          <button className="btn primary" onClick={remove}>Remove</button></div>
      </div>}
      {dialog === 'importSkill' && <div className="fields">
        <p>Choose where to add {incoming.length === 1 ? <strong>{skillTitle(incoming[0])}</strong> : `${incoming.length} skills`}.</p>
        <button className="btn primary" onClick={() => insertSkills(incoming, false)}>Add to {manifest.name.short}</button>
        <button className="btn" onClick={() => insertSkills(incoming, true)}><Plus size={15} />Start a new plugin</button>
      </div>}
      {dialog === 'files' && (typeof fileList === 'string' ? <p className="warning">{fileList}</p> :
        fileList.map(([path, data]) => {
          const editable = Object.hasOwn(supporting, path)
          const save = () => download(new Blob([new Uint8Array(data)]), basename(path))
          return <div className="line" key={path}>
            <button className="file-row grow" title={editable ? 'Open supporting file' : 'Download file'}
              onClick={editable ? () => navigate({ kind: 'file', path }) : save}>
              {editable ? <Paperclip size={15} /> : <File size={15} />}<code>{path}</code><span className="spacer" /><small>{fileSize(data.length)}</small>
            </button>
            <button className="icon-btn" aria-label={`Download ${path}`} onClick={save}><ArrowDownToLine size={15} /></button>
          </div>
        }))}
      {dialog === 'problems' && <>
        {errors.length ? errors.map((item, index) => <button className="file-row" key={index} onClick={() => navigate(item.page, item.code)}>
          <AlertCircle className="warning" size={16} />{item.text}<span className="spacer" /><ChevronRight size={15} />
        </button>) : <p className="line"><CircleCheck size={18} className="teal" />No local issues found.</p>}
        <p className="hint">Studio checks the package and Microsoft’s bundled manifest schema locally. Tenant permissions and server availability aren’t tested.</p>
      </>}
      {(dialog === 'addFile' || dialog === 'attachments') && <FileManager project={project}
        skillIndex={dialog === 'attachments' && page.kind === 'skill' ? page.index : undefined}
        onChange={setProject} open={(next, path) => resetView({ ...next, page: { kind: 'file', path } })} />}
    </Dialog>}
  </div>
}
