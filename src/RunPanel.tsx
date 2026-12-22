import { useEffect, useState, type ReactNode } from 'react'
import { AlertCircle, ChevronRight, CircleStop, Play, ReceiptText } from 'lucide-react'
import { caseProblem, draftName, estimate, versionId, withVersion, type Setup, type SkillEvals } from './evals'
import { credits, Option, type Update } from './EvalsTab'
import { message, type Skill, type readSkill } from './model'
import { mergeRun, runner, type RunnerSetup, type RunState } from './runner'
import { defaultRunPreferences, loadRunPreferences, saveRunPreferences, type RunPreferences } from './workspace'

const efforts = ['low', 'medium', 'high', 'default']
const toggle = (list: string[], item: string, on: boolean) => on ? [...list, item] : list.filter(value => value !== item)
const names = (list: { name: string }[]) => list.length > 3 ? `${list.slice(0, 3).map(item => item.name).join(', ')} and ${list.length - 3} more` : list.map(item => item.name).join(', ')

// Loads what both run screens share: the Cowork setup and the user's saved choices.
export function useRunner(report: (text: string) => void) {
  const [setup, setSetup] = useState<RunnerSetup>()
  const [preferences, setPreferences] = useState<RunPreferences>()
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    let current = true
    Promise.all([runner.setup(), loadRunPreferences()]).then(([setup, saved]) => {
      if (!current) return
      const known = (list: string[], options: string[]) => list.filter(item => options.includes(item))
      const models = known(saved.models, setup.models), ids = setup.plugins.map(plugin => plugin.id)
      setSetup(setup)
      setPreferences({
        ...saved, models: models.length ? models : setup.models.slice(-1),
        plugins: saved.plugins ? known(saved.plugins, ids) : setup.plugins.filter(plugin => plugin.on).map(plugin => plugin.id),
      })
    }).catch(error => { if (current) setProblem(message(error)) })
    return () => { current = false }
  }, [])
  const set = (patch: Partial<RunPreferences>) => {
    const next = { ...preferences!, ...patch }
    setPreferences(next)
    saveRunPreferences(next).catch(error => report(`Could not save your run settings: ${message(error)}`))
  }
  const waiting: ReactNode = problem ? <p className="eval-note warning" role="alert">{problem}</p> : !setup || !preferences ? <p className="hint">Connecting to Cowork…</p> :
    !setup.signedIn ? <p className="eval-note warning" role="alert">Sign in first: run <code>cowork auth login</code> in a terminal, then reload this page.</p> : undefined
  return { setup, preferences, set, waiting }
}

type Choices = { setup: RunnerSetup; preferences: RunPreferences; set: (patch: Partial<RunPreferences>) => void }

export function PluginChoice({ setup, preferences: { includeDefaults, plugins = [] }, set }: Choices) {
  const left = setup.plugins.filter(plugin => plugin.on && !plugins.includes(plugin.id)), added = setup.plugins.filter(plugin => !plugin.on && plugins.includes(plugin.id))
  return <>
    <details className="eval-card"><summary><ChevronRight size={15} /><strong>Plugins</strong><span className="eval-preview">{plugins.length ? names(setup.plugins.filter(plugin => plugins.includes(plugin.id))) : 'None selected'}</span></summary>
      <fieldset className="fields eval-plugins">
        <Option checked={includeDefaults} onChange={value => set({ includeDefaults: value })}>Microsoft 365 connectors</Option>
        {setup.plugins.map(plugin => <Option key={plugin.id} checked={plugins.includes(plugin.id)} onChange={on => set({ plugins: toggle(plugins, plugin.id, on) })}
          hint={`${plugin.version ?? 'Built in'}${plugin.on ? ' · On in your Cowork' : ''}`}>{plugin.name}</Option>)}
      </fieldset>
    </details>
    {(left.length > 0 || added.length > 0) && <p className="hint line"><AlertCircle className="warning" size={15} />Different from your normal Cowork.{left.length > 0 && ` Leaves out ${names(left)}.`}{added.length > 0 && ` Adds ${names(added)}.`}</p>}
    {!plugins.length && includeDefaults && <p className="hint line"><AlertCircle className="warning" size={15} />With no plugin selected, Cowork can load skills from every plugin you have installed.</p>}
  </>
}

export function LimitChoice({ preferences: { limit }, set }: Choices) {
  return <fieldset><legend>Spending limit</legend>
        <Option type="radio" name="limit" checked={limit !== null} onChange={() => set({ limit: defaultRunPreferences.limit })}>
          <span className="line">Stop at <input className="eval-limit" type="number" min={1} aria-label="Credit limit" value={limit ?? ''} placeholder={String(defaultRunPreferences.limit)}
            onChange={e => set({ limit: Number(e.target.value) > 0 ? Number(e.target.value) : defaultRunPreferences.limit })} /> credits</span></Option>
        <Option type="radio" name="limit" checked={limit === null} onChange={() => set({ limit: null })}>No limit</Option>
      </fieldset>
}

export function RunNotes({ preferences, set }: Choices) {
  return <>
    <Option checked={preferences.moveChats} onChange={moveChats => set({ moveChats })}
      hint="Keeps them out of your chat list. Creates a project called “Skill evals (automated)” if you don’t have it.">Move test chats to a project</Option>
    <p className="eval-note"><strong>Only use requests that are safe to repeat.</strong> Tests run in your Cowork account with your data. The runner refuses every approval request, but plugin tools can run without asking, so a test could still change something.</p>
  </>
}

export default function RunPanel({ skill, data, evals, onChange, onTab, report }: {
  skill: Skill; data: ReturnType<typeof readSkill>; evals: SkillEvals; onChange: Update; onTab: (tab: 'Results') => void; report: (text: string) => void
}) {
  const { setup, preferences, set, waiting } = useRunner(report)
  const [problem, setProblem] = useState<string>()
  const [run, setRun] = useState<RunState | null>(null)
  const active = run !== null && run.status !== 'done', mine = run?.owner === evals.id

  useEffect(() => { void runner.state().then(setRun, error => setProblem(message(error))) }, [])

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void runner.state().then(state => { setRun(state); setProblem(undefined) }).catch(error => setProblem(message(error))), 1000)
    return () => clearInterval(timer)
  }, [active])

  // The runner keeps the latest run, so results also arrive here after a reload.
  useEffect(() => { if (run && mine) onChange(value => mergeRun(value, run)) }, [run?.finished, run?.id, mine])

  if (waiting || !setup || !preferences) return waiting

  const choices = { setup, preferences, set }
  const { limit, models, repeats, includeDefaults } = preferences, plugins = preferences.plugins ?? []
  const setups = models.flatMap(model => preferences.efforts.map((effort): Setup => ({ method: evals.method, model, effort, plugins, includeDefaults })))
  const { turns, credits: cost } = estimate(evals.runs, evals.cases, setups, repeats)
  const invalid = evals.cases.find(caseProblem)
  const blocked = !evals.cases.length ? 'Add a test first.' : invalid ? `${invalid.id}: ${caseProblem(invalid)}` : !models.length ? 'Choose at least one model.' : !preferences.efforts.length ? 'Choose at least one effort level.' :
    setups.length > 12 ? 'Choose up to 12 combinations of model and effort.' : evals.method === 'installed' && !plugins.length ? 'Choose the plugin that contains the skill.' : undefined

  async function start() {
    try {
      onChange(value => withVersion(value, skill))
      setRun(await runner.start({
        owner: evals.id, versionId: versionId(skill), skill: { name: data.name, body: data.body, draftName: draftName(data.name) },
        callByName: evals.callByName, useDraftName: evals.useDraftName, cases: evals.cases, setups, repeats, limit, moveChats: preferences!.moveChats,
      }))
    } catch (error) { report(message(error)) }
  }

  return <>
    <div className="pair">
      <fieldset><legend>Models</legend>{setup.models.map(model => <Option key={model} checked={models.includes(model)} onChange={on => set({ models: toggle(models, model, on) })}>{model}</Option>)}</fieldset>
      <fieldset><legend>Effort</legend>{efforts.map(effort => <Option key={effort} checked={preferences.efforts.includes(effort)} onChange={on => set({ efforts: toggle(preferences.efforts, effort, on) })}>{effort === 'default' ? 'Model default' : effort[0].toUpperCase() + effort.slice(1)}</Option>)}</fieldset>
    </div>
    <PluginChoice {...choices} />
    <div className="pair">
      <label className="field"><span>Runs per test</span><input type="number" min={1} max={20} value={repeats} onChange={e => set({ repeats: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} /></label>
      <LimitChoice {...choices} />
    </div>
    <RunNotes {...choices} />
    <div className="eval-run">
      <p>{!active && <><strong>{turns} turn{turns !== 1 && 's'}</strong>{turns > 0 && (cost === null ? ', cost unknown until these settings have run once' : `, about ${credits(cost)} credits based on earlier runs`)}</>}
        {limit === null ? <span className="eval-tag warning">No limit</span> : <span className="eval-tag">Limit {limit}</span>}</p>
      <span className="spacer" />
      {active ? <button className="btn" disabled={run.status === 'stopping'} onClick={() => void runner.stop().then(setRun, error => report(message(error)))}><CircleStop size={16} />{run.status === 'stopping' ? 'Stopping…' : 'Stop'}</button> :
        <button className="btn primary" disabled={!!blocked} onClick={start}><Play size={16} />Run tests</button>}
    </div>
    {blocked ? <p className="hint">{blocked}</p> : !active && limit !== null && cost !== null && cost > limit && <p className="hint line"><AlertCircle className="warning" size={15} />This will probably stop at your limit before every test has run.</p>}
    {run && <div className="eval-note" role="status">
      <div className="line"><strong>{!mine ? 'Another skill’s tests' : active ? 'Running' : 'Finished'}</strong><span>{run.finished} of {run.planned} tests</span><span className="spacer" />
        <span>{run.unknownCosts ? `At least ${credits(run.spent)}` : credits(run.spent)}{run.limit === null ? ' credits' : ` of ${run.limit} credits`}</span>{run.limit === null && <span className="eval-tag warning">No limit</span>}</div>
      <progress max={run.planned} value={run.finished} aria-label="Tests finished" />
      {active && <p className="hint">{run.status === 'stopping' ? 'The request already sent to Cowork has to finish first.' :
        run.current && `${run.current.judging ? 'Judging' : 'Running'} ${run.current.caseId} with ${run.setups[run.current.setup].model}. Keep the terminal open.`}</p>}
      {!active && <p>{run.ending}</p>}
      {run.warnings.map(text => <p key={text} className="warning">{text}</p>)}
      {problem && <p className="warning" role="alert">{problem}</p>}
      {mine && !active && run.finished > 0 && <button className="btn" onClick={() => onTab('Results')}>See results</button>}
    </div>}
  </>
}

export function CostCheck({ evals, onChange, report, toast }: { evals: SkillEvals; onChange: Update; report: (text: string) => void; toast: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  async function check() {
    setBusy(true)
    try {
      const own = evals.runs.filter(run => run.source === 'runner')
      const totals = await runner.costs(Math.min(...own.map(run => run.createdAt)), Date.now())
      const found = own.flatMap(run => run.results).filter(result => result.session && totals[result.session] !== undefined).length
      if (found) onChange(value => ({ ...value, runs: value.runs.map(run => ({ ...run, results: run.results.map(result =>
        result.session && totals[result.session] !== undefined ? { ...result, sessionCredits: totals[result.session] } : result) })) }))
      toast(found ? `Session totals found for ${found} result${found === 1 ? '' : 's'}.` : 'Cowork has no session totals for these runs yet. Try again tomorrow.')
    } catch (error) { report(message(error)) }
    finally { setBusy(false) }
  }
  return evals.runs.some(run => run.source === 'runner') && <button className="btn" disabled={busy} onClick={check}><ReceiptText size={15} />Check session totals</button>
}
