import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { AlertCircle, Check, ChevronRight, CircleCheck, CircleX, Copy, Download, FileDown, Plus, Repeat, Trash2, Upload } from 'lucide-react'
import {
  caseProblem, checkKinds, checkProblem, evalsOf, exportCases, groups, importCases, importResults, levels, readCheck, stepCount, summarize, versionId, withVersion, writeCheck,
  type CheckKind, type EvalCase, type Group, type Level, type Method, type Result, type SkillEvals, type Step, type Summary,
} from './evals'
import { json, message, type Page, type Skill, type readSkill } from './model'
import './evals.css'

// Replaced at build time: the hosted site contains none of the runner code.
const RunPanel = import.meta.env.MODE === 'runner' ? lazy(() => import('./RunPanel')) : undefined
const ImprovePanel = import.meta.env.MODE === 'runner' ? lazy(() => import('./ImprovePanel')) : undefined
const CostCheck = import.meta.env.MODE === 'runner' ? lazy(() => import('./RunPanel').then(module => ({ default: module.CostCheck }))) : undefined

type Tab = NonNullable<Extract<Page, { kind: 'skill' }>['evals']>
export type Update = (change: (evals: SkillEvals) => SkillEvals) => void
type Props = {
  skill: Skill; data: ReturnType<typeof readSkill>; tab: Tab; onTab: (tab: Tab) => void; onChange: Update; onBody: (body: string) => void
  download: (file: Blob, name: string) => void; draftPackage: () => void; report: (text: string) => void; toast: (text: string) => void
}

export const methods: Record<Method, { title: string; hint: string }> = {
  quick: { title: 'Quick test', hint: 'Sends this skill’s text with each request. Nothing to install. Doesn’t test whether Cowork picks the skill by itself, and leaves out the time and credits for loading it.' },
  installed: { title: 'Installed test', hint: 'Uses a skill installed in Cowork. Closest to real use, but a new version can take 20 minutes to settle. Best for a final check.' },
}
export const groupNames: Record<Group, string> = { startup: 'Startup', writing: 'Model writing', script: 'Scripts running', data: 'Data and tools', answer: 'Final answer' }
export const seconds = (value: number | null) => value === null ? 'Unknown' : `${value < 10 ? value.toFixed(1) : Math.round(value)} s`
export const credits = (value: number | null) => value === null ? 'Unknown' : value.toFixed(1)
const percent = (value: number | null) => value === null ? 'Unknown' : `${Math.round(value * 100)}%`
export const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`
const order: Result['outcome'][] = ['fail', 'incomplete', 'ungraded', 'pass']
const effortName = (effort: string) => effort === 'default' ? 'default effort' : effort === 'unknown' ? 'effort unknown' : `${effort} effort`

export function Option({ checked, onChange, children, hint, type = 'checkbox', name, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; hint?: ReactNode; type?: 'checkbox' | 'radio'; name?: string; disabled?: boolean
}) {
  return <label className="check-row eval-option">
    <input type={type} name={name} checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
    <Check size={16} /><span>{children}{hint && <small>{hint}</small>}</span>
  </label>
}

function CaseEditor({ item, open, onChange, onRemove }: { item: EvalCase; open: boolean; onChange: (item: EvalCase) => void; onRemove: () => void }) {
  const problem = caseProblem(item)
  const edit = (index: number, patch: { kind?: string; value?: string; level?: Level }) => {
    const { kind, value } = readCheck(item.checks[index].text)
    onChange({ ...item, checks: item.checks.with(index, { level: patch.level ?? item.checks[index].level, text: writeCheck(patch.kind ?? kind, patch.value ?? value) }) })
  }
  const target = (key: 'targetSeconds' | 'targetSteps', label: string) => <label className="field"><span>{label} <small>Optional</small></span>
    <input type="number" min="1" value={item[key] ?? ''} onChange={e => onChange({ ...item, [key]: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })} />
  </label>
  return <details className="eval-card" open={open}>
    <summary><ChevronRight size={15} /><strong>{item.id}</strong><span className="eval-preview">{item.prompt || 'New test'}</span>
      {item.holdOut && <small className="eval-tag">Hold-out</small>}
      {problem ? <AlertCircle className="warning" size={15} aria-label={problem} /> : <small>{item.checks.length} check{item.checks.length > 1 && 's'}</small>}
    </summary>
    <div className="fields">
      <label className="field"><span>Test request</span>
        <textarea rows={2} aria-label="Test request" value={item.prompt} placeholder="Ask for something the skill should handle…" onChange={e => onChange({ ...item, prompt: e.target.value })} />
      </label>
      <div className="field"><span>Checks</span>
        {item.checks.map((check, index) => {
          const { kind, value } = readCheck(check.text), warning = value && checkProblem(check.text)
          return <div className="eval-check" key={index}>
            <select aria-label="Check type" value={kind} onChange={e => edit(index, { kind: e.target.value })}>
              {(Object.keys(checkKinds) as CheckKind[]).map(key => <option key={key} value={key}>{checkKinds[key]}</option>)}
              {kind === 'tool_args' && <option value="tool_args">Tool arguments (CLI only)</option>}
            </select>
            <input aria-label="Check value" value={value} placeholder={kind === 'rubric' ? 'The reply names the owner of each action' : kind === 'tool_sequence' ? 'Search > Skill' : ''} onChange={e => edit(index, { value: e.target.value })} />
            <select aria-label="Importance" value={check.level} onChange={e => edit(index, { level: e.target.value as Level })}>
              {levels.filter(level => level !== 'expected' || check.level === 'expected').map(level =>
                <option key={level} value={level}>{level === 'aspirational' ? 'Nice to have' : level === 'expected' ? 'Must pass (expected)' : 'Must pass'}</option>)}
            </select>
            <button className="icon-btn" aria-label="Remove check" title="Remove check" onClick={() => onChange({ ...item, checks: item.checks.toSpliced(index, 1) })}><Trash2 size={15} /></button>
            {warning && <small className="warning">{warning}</small>}
          </div>
        })}
        <button className="text-btn" onClick={() => onChange({ ...item, checks: [...item.checks, { level: 'critical', text: 'contains: ' }] })}><Plus size={14} />Add check</button>
        {item.checks.some(check => readCheck(check.text).kind === 'rubric') && <small className="hint">AI judging adds one paid turn per run. Use exact checks for data where you can.</small>}
      </div>
      <div className="pair">{target('targetSeconds', 'Target seconds')}{target('targetSteps', 'Target steps')}</div>
      <Option checked={!!item.holdOut} onChange={holdOut => onChange({ ...item, holdOut: holdOut || undefined })}
        hint="Reported separately. Shows whether a change helps requests you didn’t tune the skill for.">Hold-out test</Option>
      <div className="line"><label className="field eval-id"><span>Name</span><input className="mono" value={item.id} maxLength={80} onChange={e => onChange({ ...item, id: e.target.value })} /></label>
        <span className="spacer" /><button className="btn" onClick={onRemove}><Trash2 size={15} />Remove test</button></div>
    </div>
  </details>
}

function Tests({ evals, onChange, exportTests, report, toast }: Pick<Props, 'onChange' | 'report' | 'toast'> & { evals: SkillEvals; exportTests: () => void }) {
  const [added, setAdded] = useState<number>()
  const { cases } = evals
  function add() {
    let number = cases.length + 1
    while (cases.some(item => item.id === `test-${number}`)) number++
    setAdded(cases.length)
    onChange(current => ({ ...current, cases: [...current.cases, { id: `test-${number}`, prompt: '', checks: [{ level: 'critical', text: 'contains: ' }] }] }))
  }
  async function load(file: File) {
    try {
      const items = importCases(await file.text(), file.name), names = new Set(items.map(item => item.id))
      onChange(current => ({ ...current, cases: [...current.cases.filter(item => !names.has(item.id)), ...items] }))
      toast(`${items.length} test${items.length === 1 ? '' : 's'} imported.`)
    } catch (error) { report(message(error)) }
  }
  return <>
    <p className="hint">Write requests people would make and how to tell a good answer. Tests are saved in this browser with the skill, and aren’t added to the plugin ZIP.</p>
    {cases.map((item, index) => <CaseEditor key={index} item={item} open={index === added}
      onChange={next => onChange(current => ({ ...current, cases: current.cases.with(index, next) }))}
      onRemove={() => onChange(current => ({ ...current, cases: current.cases.toSpliced(index, 1) }))} />)}
    <div className="line eval-actions">
      <button className="btn primary" onClick={add}><Plus size={16} />Add test</button>
      <label className="btn upload"><Upload size={15} />Import tests
        <input type="file" accept=".json,.jsonl" aria-label="Import tests" onChange={e => { const file = e.target.files?.[0]; if (file) void load(file); e.target.value = '' }} /></label>
      {cases.length > 0 && <button className="btn" onClick={exportTests}><Download size={15} />Export tests</button>}
    </div>
  </>
}

function RunSettings({ skill, data, evals, onChange, draftPackage, exportTests, children }: Pick<Props, 'skill' | 'data' | 'onChange' | 'draftPackage'> & {
  evals: SkillEvals; exportTests: () => void; children: ReactNode
}) {
  const set = (patch: Partial<SkillEvals>) => onChange(current => ({ ...current, ...patch }))
  const files = Object.keys(skill.files).length
  return <>
    <fieldset className="eval-methods"><legend>How to test</legend>
      {(Object.keys(methods) as Method[]).map(method => <Option key={method} type="radio" name="method" checked={evals.method === method}
        onChange={() => set({ method })} hint={methods[method].hint}>{methods[method].title}</Option>)}
    </fieldset>
    {evals.method === 'quick' && files > 0 && <p className="hint line"><AlertCircle className="warning" size={15} />Quick tests leave out this skill’s {files} supporting file{files > 1 && 's'}.</p>}
    {evals.method === 'installed' && <>
      <Option checked={evals.useDraftName} onChange={useDraftName => set({ useDraftName })}
        hint={<>Tests <code>{data.name}-draft</code> from a separate test plugin, so your installed <code>{data.name}</code> stays as it is.</>}>Test a draft copy</Option>
      {evals.useDraftName && <div className="eval-note">
        <p>Download the test plugin, then install it for yourself in Cowork or with the Microsoft 365 Agents Toolkit CLI. Installing adds it to your Microsoft 365 account. Microsoft checks each upload and can refuse it.</p>
        <Command text="atk install --file-path test-plugin.zip --scope Personal" />
        <p>To remove it, use the TitleId that the install printed.</p>
        <Command text="atk uninstall -i false --mode title-id --title-id <TitleId>" />
        <button className="btn" onClick={draftPackage}><FileDown size={15} />Download test plugin</button>
      </div>}
      <Option checked={evals.callByName} onChange={callByName => set({ callByName })}
        hint="Tests the instructions. Turn this off to test whether Cowork picks the skill from a normal request.">Call the skill by name</Option>
    </>}
    {children}
    {!RunPanel && <div className="eval-note">
      <h3>Run the tests</h3>
      <p>This site can’t run tests, because it never connects to a server. Export them, run them with the Cowork CLI, then import the results. For a Run button, start the studio on your computer. The README explains how.</p>
      <p>Runs use your Cowork credits. Set the plugins your skill needs in <code>COWORK_ENABLED_PACKAGES</code>, or Cowork can load skills from every plugin you have.</p>
      <Command text="cowork evals run tests.json -m sonnet-5.5 --flag reasoningEffort=low --out results" />
      <button className="btn primary" disabled={!evals.cases.length} onClick={exportTests}><Download size={15} />Export tests</button>
    </div>}
  </>
}

export function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return <div className="eval-command"><code>{text}</code>
    <button className="icon-btn" aria-label="Copy command" title="Copy command" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>{copied ? <Check size={14} /> : <Copy size={14} />}</button></div>
}

function TimeBar({ timeline, label }: { timeline: Record<Group, number>; label: string }) {
  const total = groups.reduce((sum, group) => sum + timeline[group], 0) || 1
  const longest = groups.reduce((best, group) => timeline[group] > timeline[best] ? group : best)
  return <div className="eval-time">
    <p><strong>{groupNames[longest]} took {seconds(timeline[longest])} of {seconds(total)}</strong> ({percent(timeline[longest] / total)}). {longest !== 'data' && timeline.data > 0 && `Data and tools took ${seconds(timeline.data)}.`}</p>
    <div className="time-bar" role="img" aria-label={`${label}: ${groups.map(group => `${groupNames[group]} ${seconds(timeline[group])}`).join(', ')}`}>
      {groups.map(group => timeline[group] > 0 && <span key={group} className={group} style={{ flexGrow: timeline[group] / total }} />)}
    </div>
    <ul className="time-key">{groups.map(group => <li key={group}><span className={group} />{groupNames[group]} <strong>{seconds(timeline[group])}</strong></li>)}</ul>
  </div>
}

function StepRow({ step }: { step: Step }) {
  return <li className={step.ok === false ? 'warning' : ''}><span className={`dot ${step.group}`} /><span>{step.kind === 'model' ? groupNames[step.group] : step.name}</span>
    {step.source && <small className="eval-tag">{step.source}</small>}{step.repeated && <small className="eval-tag"><Repeat size={11} />Repeated</small>}{step.ok === false && <small className="eval-tag">Failed</small>}
    {step.detail && <code>{step.detail}</code>}<span className="spacer" /><small>{step.seconds === undefined ? '' : seconds(step.seconds)}</small></li>
}

function ResultCard({ result, item }: { result: Result; item?: EvalCase }) {
  const steps = stepCount(result), slow = item?.targetSeconds && result.seconds !== null && result.seconds > item.targetSeconds
  const long = item?.targetSteps && steps !== null && steps > item.targetSteps
  const labels = { pass: 'Passed', fail: 'Failed', ungraded: 'Not graded', incomplete: 'Doesn’t count' }
  return <details className="eval-card">
    <summary><ChevronRight size={15} />{result.outcome === 'pass' ? <CircleCheck className="teal" size={16} /> : result.outcome === 'fail' ? <CircleX className="danger" size={16} /> : <AlertCircle className="warning" size={16} />}
      <strong>{result.caseId}</strong><span className="eval-preview">{result.note ?? labels[result.outcome]}</span>
      <small className={slow ? 'warning' : ''}>{seconds(result.seconds)}{slow && ` (target ${item.targetSeconds})`}</small>
      <small className={long ? 'warning' : ''}>{steps === null ? 'Steps unknown' : count(steps, 'step')}{long && ` (target ${item.targetSteps})`}</small>
      <small>{credits(result.credits)}{result.credits !== null && ' credits'}</small></summary>
    <div className="fields">
      {result.timeline && <TimeBar timeline={result.timeline} label={result.caseId} />}
      <ul className="eval-list">{result.verdicts.map((verdict, index) => <li key={index} className={verdict.passed === false ? 'danger' : ''}>
        {verdict.passed === null ? <AlertCircle size={14} /> : verdict.passed ? <Check className="teal" size={14} /> : <CircleX size={14} />}<span>{verdict.text}</span><small>{verdict.reason}</small></li>)}</ul>
      {result.steps.length > 0 && <div className="field"><span>Steps <small>{result.modelTurns === null ? 'Tool calls only' : `${count(result.modelTurns, 'model turn')}, ${count(result.steps.length - result.modelTurns, 'tool call')}`}</small></span>
        <ol className="eval-list">{result.steps.map((step, index) => <StepRow key={index} step={step} />)}</ol></div>}
      <div className="field"><span>Reply</span><pre>{result.reply || 'No reply'}</pre></div>
      <p className="hint">{[
        result.models.length ? `Answered by ${result.models.join(', ')}` : 'The model that answered is unknown',
        result.tokens && `${result.tokens.input.toLocaleString('en')} tokens in, ${result.tokens.output.toLocaleString('en')} out`,
        ...result.loaded.map(skill => `Loaded ${skill.name}${skill.version ? ` ${skill.version}` : ''}`),
        typeof result.judgeCredits === 'number' && `AI judge: ${credits(result.judgeCredits)} credits`,
      ].filter(Boolean).join(' · ')}</p>
    </div>
  </details>
}

function Results({ skill, evals, onChange, report, toast }: Pick<Props, 'skill' | 'onChange' | 'report' | 'toast'> & { evals: SkillEvals }) {
  const rows = useMemo(() => summarize(evals.runs), [evals.runs]), current = useMemo(() => versionId(skill), [skill])
  const [selected, setSelected] = useState<string>()
  const active = rows.find(row => row.key === selected) ?? rows[0]
  const versionName = (id: string) => {
    const index = evals.versions.findIndex(version => version.id === id)
    return `${index < 0 ? 'Unknown version' : `Version ${index + 1}`}${id === current ? ' (current)' : ''}`
  }
  async function load(list: FileList) {
    try {
      const runs = importResults(await Promise.all(Array.from(list, async file => ({ name: file.name, text: await file.text() }))), evals.cases)
      onChange(value => ({ ...value, runs: [...value.runs, ...runs] }))
      toast('Results imported.')
    } catch (error) { report(message(error)) }
  }
  const table = (method: Method, list: Summary[]) => {
    const mixed = new Set(list.map(row => row.cases.join('\n'))).size > 1
    return <section key={method} className="eval-table"><h3>{methods[method].title}s</h3>
      <div className="table-scroll"><table><thead><tr><th>Setup</th><th>Passed</th><th>Credits per pass</th><th>Median time</th><th>Median steps</th></tr></thead>
        <tbody>{list.map(row => <tr key={row.key} aria-selected={row === active} onClick={() => setSelected(row.key)}>
          <td><button aria-pressed={row === active}>{row.model === 'unknown' ? 'Unknown model' : row.model || 'Default model'}, {effortName(row.effort)}</button><small>{versionName(row.versionId)}</small></td>
          <td>{percent(row.passRate)}<small>{row.passed} of {row.graded}{row.holdOut.graded > 0 && `, hold-out ${row.holdOut.passed} of ${row.holdOut.graded}`}{row.incomplete > 0 && `, ${row.incomplete} not counted`}{row.ungraded > 0 && `, ${row.ungraded} not graded`}</small></td>
          <td>{row.graded && !row.passed ? 'No passes' : credits(row.creditsPerPass)}{row.creditsPerPass !== null && <small>{row.settled ? 'Session total' : 'Turns only'}</small>}</td>
          <td>{seconds(row.seconds)}</td><td>{row.steps ?? 'Unknown'}</td></tr>)}</tbody></table></div>
      {mixed && <p className="hint line"><AlertCircle className="warning" size={15} />These setups didn’t run the same tests, so compare them with care.</p>}
      {list.some(row => row.graded > 0 && row.graded < row.cases.length * 3) && <p className="hint">Run each test at least three times before choosing a setup. Cowork’s answers and times vary.</p>}
    </section>
  }
  return <>
    {rows.length ? (Object.keys(methods) as Method[]).map(method => {
      const list = rows.filter(row => row.method === method)
      return list.length > 0 && table(method, list)
    }) : <p className="hint">No results yet. {RunPanel ? 'Run your tests' : 'Export your tests, run them with the Cowork CLI'} and compare models, effort and skill versions here.</p>}
    {active && <>
      <p className="hint">Credits per pass counts what each turn reported, including failed tests, divided by the tests that passed. It leaves out AI judge turns, and can miss charges Cowork adds when a chat closes.</p>
      <h3>Where the time went</h3>
      {active.timeline ? <TimeBar timeline={active.timeline} label="Average per run" /> : <p className="hint">Unknown for these results. Only runs started in the local studio record it.</p>}
      <h3>{active.model}, {effortName(active.effort)}</h3>
      {active.results.toSorted((a, b) => order.indexOf(a.outcome) - order.indexOf(b.outcome)).map(result => <ResultCard key={result.id} result={result} item={evals.cases.find(item => item.id === result.caseId)} />)}
    </>}
    <div className="line eval-actions">
      <label className="btn upload"><Upload size={15} />Import results
        <input type="file" multiple accept=".json,.jsonl" aria-label="Import results" onChange={e => { if (e.target.files?.length) void load(e.target.files); e.target.value = '' }} /></label>
      {CostCheck && rows.length > 0 && <Suspense><CostCheck evals={evals} onChange={onChange} report={report} toast={toast} /></Suspense>}
      <span className="spacer" />
      {rows.length > 0 && <button className="btn" onClick={() => { if (window.confirm('Remove all results for this skill from this browser? Your tests stay.')) onChange(value => ({ ...value, runs: [] })) }}><Trash2 size={15} />Clear results</button>}
    </div>
  </>
}

export function Evals(props: Props) {
  const { skill, data, tab, onTab, onChange, onBody, download, report } = props
  const evals = evalsOf(skill)
  const finished = evals.runs.reduce((sum, run) => sum + run.results.length, 0)
  function exportTests() {
    const problem = evals.cases.map(item => ({ item, text: caseProblem(item) })).find(entry => entry.text)
    if (problem) return report(`${problem.item.id}: ${problem.text}`)
    onChange(value => withVersion(value, skill))
    download(new Blob([json(exportCases(evals, data, versionId(skill)))], { type: 'application/json' }), 'tests.json')
  }
  return <section className="settings evals fields">
    <div className="tab-row">
      {(['Tests', 'Run', 'Results'] as const).map(name => <button key={name} aria-pressed={tab === name} onClick={() => onTab(name)}>
        {name}{name !== 'Run' && <span className="counter">{name === 'Tests' ? evals.cases.length : finished}</span>}</button>)}
      {ImprovePanel && <button aria-pressed={tab === 'Improve'} onClick={() => onTab('Improve')}>Improve with AI</button>}
    </div>
    {tab === 'Tests' && <Tests {...props} evals={evals} exportTests={exportTests} />}
    {tab === 'Run' && <RunSettings {...props} evals={evals} exportTests={exportTests}>
      {RunPanel && <Suspense fallback={<p className="hint">Connecting to the local runner…</p>}><RunPanel skill={skill} data={data} evals={evals} onChange={onChange} onTab={onTab} report={report} /></Suspense>}
    </RunSettings>}
    {tab === 'Results' && <Results {...props} evals={evals} />}
    {tab === 'Improve' && ImprovePanel && <Suspense fallback={<p className="hint">Connecting to the local runner…</p>}>
      <ImprovePanel skill={skill} data={data} evals={evals} onChange={onChange} onBody={onBody} report={report} /></Suspense>}
  </section>
}
