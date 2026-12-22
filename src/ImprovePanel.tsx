import { useEffect, useState } from 'react'
import { AlertCircle, Check, ChevronRight, CircleCheck, CircleDashed, CircleStop, CircleX, Sparkles, Undo2 } from 'lucide-react'
import { caseProblem, estimate, versionId, withVersion, type Setup, type SkillEvals } from './evals'
import { Command, count, credits, Option, seconds, type Update } from './EvalsTab'
import { diffLines, maxRounds, usesToPayBack, type Comparison, type Final, type ImproveState, type Round } from './improve'
import { message, type Skill, type readSkill } from './model'
import { LimitChoice, PluginChoice, RunNotes, useRunner } from './RunPanel'
import { runner, type Account } from './runner'

const phases = { baseline: 'Measuring the current skill', thinking: 'Asking GitHub Copilot for one change', testing: 'Testing the change', final: 'Checking the hold-out tests' }
const verdicts = { better: 'Better', same: 'No clear change', worse: 'Worse', unknown: 'Unknown' }

// A large difference can still be unproven when the runs varied a lot.
const resultOf = ({ before, after, verdict }: Comparison) =>
  verdict === 'same' && Math.abs(after! - before!) > before! * .1 ? 'Not certain: runs varied too much' : verdicts[verdict]

function Change({ label, figures, format }: { label: string; figures: Comparison; format: (value: number | null) => string }) {
  return <span>{label} {format(figures.before)} → <strong className={figures.verdict === 'better' ? 'teal' : figures.verdict === 'worse' ? 'warning' : ''}>{format(figures.after)}</strong></span>
}

function RoundRow({ round }: { round: Round }) {
  const { decision } = round
  return <details className="eval-card"><summary><ChevronRight size={15} />
    {round.outcome === 'kept' ? <CircleCheck className="teal" size={16} /> : round.outcome === 'testing' ? <CircleDashed size={16} /> : <CircleX size={16} />}
    <strong>{round.title || `Suggestion ${round.number}`}</strong><span className="eval-preview">{round.why || 'Testing…'}</span>
    <small className="eval-tag">{{ kept: 'Kept', dropped: 'Not kept', invalid: 'Not tested', testing: 'Testing' }[round.outcome]}</small></summary>
    <div className="fields">
      <p>{round.why && <>{round.why} </>}<span className="hint">Why it was suggested: {round.reason}</span></p>
      {decision && <p className="eval-figures"><Change label="Time" figures={decision.time} format={seconds} /><Change label="Credits" figures={decision.cost} format={credits} /><span>{decision.passed} of {decision.graded} correct</span></p>}
      <Diff before={round.find} after={round.replace} />
    </div>
  </details>
}

function Diff({ before, after }: { before: string; after: string }) {
  const lines = diffLines(before, after)
  // Unchanged stretches are cut to the lines next to a change.
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - 2), index + 3).some(line => line.kind !== 'same'))
  return <pre className="eval-diff">{lines.map((line, index) => near[index] ?
    <span key={index} className={line.kind}>{{ same: '  ', added: '+ ', removed: '- ' }[line.kind]}{line.text}{'\n'}</span> : near[index - 1] && <span key={index} className="same">{'  …\n'}</span>)}</pre>
}

function FinalCard({ run, final, changed, accept, discard }: { run: ImproveState; final: Final; changed: boolean; accept: () => void; discard: () => void }) {
  const { decision, holdOut } = final, uses = usesToPayBack(run.spent, run.unknownCosts, decision.cost)
  return <div className="eval-note">
    <h3>{final.offered ? 'Suggested new version' : 'Not suggested'}</h3>
    <div className="table-scroll eval-table"><table><thead><tr><th>Average per run</th><th>Before</th><th>After</th><th>Result</th></tr></thead><tbody>
      <tr><td>Time</td><td>{seconds(decision.time.before)}</td><td>{seconds(decision.time.after)}</td><td>{resultOf(decision.time)}</td></tr>
      <tr><td>Credits</td><td>{credits(decision.cost.before)}</td><td>{credits(decision.cost.after)}</td><td>{resultOf(decision.cost)}</td></tr>
      {holdOut && <tr><td>Hold-out tests correct</td><td>{holdOut.before.passed} of {holdOut.before.graded}</td><td>{holdOut.after.passed} of {holdOut.after.graded}</td><td>{final.offered ? 'Holds up' : 'Worse'}</td></tr>}
    </tbody></table></div>
    <p><strong>{uses === null ? decision.cost.verdict === 'better' ? 'When it pays for itself is unknown' : 'It doesn’t clearly save credits' : `It pays for itself after ${count(uses, 'use')}`}</strong>
      {uses === null ? decision.cost.verdict === 'better' ? ', because some costs were not reported.' : ', so what you spent here is for the time it saves.' : `: ${credits(run.spent)} credits spent here, about ${credits(decision.cost.before! - decision.cost.after!)} saved each time.`}</p>
    <p className="hint">{final.why}</p>
    {final.removedRules.length > 0 && <div className="warning"><p className="line"><AlertCircle size={15} />Check these rules. They were removed or reworded:</p><ul>{final.removedRules.map(text => <li key={text}>{text}</li>)}</ul></div>}
    <Diff before={run.original} after={final.body} />
    {run.accepted === undefined ? <>
      {changed && <p className="warning">You edited this skill after this started, so the new version can’t be accepted. Copy what you need from the changes above.</p>}
      <div className="line">{final.offered && <button className="btn primary" disabled={changed} onClick={accept}><Check size={16} />Accept new version</button>}
        <button className="btn" onClick={discard}><Undo2 size={15} />{final.offered ? 'Keep my version' : 'Dismiss'}</button></div>
    </> : <p className="line">{run.accepted ? <><CircleCheck className="teal" size={16} />Accepted. Before you share it, check it once with an installed test.</> : 'You kept your version.'}</p>}
  </div>
}

export default function ImprovePanel({ skill, data, evals, onChange, onBody, report }: {
  skill: Skill; data: ReturnType<typeof readSkill>; evals: SkillEvals; onChange: Update; onBody: (body: string) => void; report: (text: string) => void
}) {
  const { setup, preferences, set, waiting } = useRunner(report)
  const [copilot, setCopilot] = useState<Account>()
  const [live, setLive] = useState<ImproveState | null>(null)
  const [problem, setProblem] = useState<string>()
  const active = live !== null && live.status !== 'done', mine = live?.owner === evals.id

  useEffect(() => {
    void Promise.all([runner.copilot(), runner.improvement()]).then(([account, state]) => { setCopilot(account); setLive(state) }, error => setProblem(message(error)))
  }, [])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void runner.improvement().then(state => { setLive(state); setProblem(undefined) }, error => setProblem(message(error))), 1000)
    return () => clearInterval(timer)
  }, [active])
  // Saved with the skill once finished, so the suggestion survives a reload or a runner restart.
  useEffect(() => {
    if (live && mine && !active) onChange(value => value.improvement?.id === live.id ? value : { ...value, improvement: live })
  }, [live, mine, active])

  if (problem && !copilot) return <p className="eval-note warning" role="alert">{problem}</p>
  if (waiting || !setup || !preferences) return waiting
  if (!copilot) return <p className="hint">Connecting to GitHub Copilot…</p>
  if (!copilot.installed) return <div className="eval-note"><h3>One more download</h3>
    <p>Improve with AI uses the Copilot SDK, about 220 MB. Stop the runner, run this in the studio’s folder, then start the runner again.</p><Command text="npm ci --prefix runner" /></div>
  const { account } = copilot
  if (!account) return <p className="eval-note warning" role="alert">Sign in to GitHub first: run <code>gh auth login</code> in a terminal, then reload this page. Your account needs GitHub Copilot.</p>

  const visible = evals.cases.filter(item => !item.holdOut), held = evals.cases.length - visible.length, files = Object.keys(skill.files).length
  const model = setup.models.find(name => name === preferences.improveModel) ?? preferences.models[0], effort = preferences.improveEffort, runs = preferences.improveRuns
  const copilotModel = copilot.models.find(name => name === preferences.copilotModel) ?? copilot.models.find(name => name === 'claude-sonnet-5.5') ?? copilot.models[0]
  const target: Setup = { method: 'quick', model, effort, plugins: preferences.plugins ?? [], includeDefaults: preferences.includeDefaults }
  const each = estimate(evals.runs, visible, [target], runs), agreed = preferences.copilotConsent === account
  const invalid = evals.cases.find(caseProblem), last = live && mine && active ? live : evals.improvement
  const blocked = !visible.length ? 'Add a test that isn’t a hold-out first.' : invalid ? `${invalid.id}: ${caseProblem(invalid)}` : !agreed ? 'Agree to what is sent first.' : undefined
  const choices = { setup, preferences, set }

  async function start() {
    try {
      onChange(value => ({ ...withVersion(value, skill), improvement: undefined }))
      setLive(await runner.improve({
        owner: evals.id, versionId: versionId(skill), skill: { name: data.name, body: data.body }, supportingFiles: files, cases: evals.cases, setup: target, runs,
        limit: preferences!.limit, moveChats: preferences!.moveChats, consent: account!, copilotModel, shareTests: preferences!.shareTests,
      }))
    } catch (error) { report(message(error)) }
  }
  const decideOn = (accepted: boolean) => {
    if (accepted) onBody(last!.final!.body)
    onChange(value => ({ ...value, improvement: { ...last!, accepted } }))
  }

  return <>
    <p className="hint">GitHub Copilot suggests one change at a time. The studio tests each one in Cowork and keeps it only if answers stay correct and time or cost clearly improves. Your skill changes only if you accept the result.</p>
    <div className="eval-note"><h3>What is sent to GitHub Copilot</h3>
      <p><strong>Sent, as {account}:</strong> this skill’s instructions, and for each test run: check types and whether they passed, tool names, times, credits, token counts and text lengths.</p>
      <p><strong>Never sent:</strong> Cowork’s replies, what tools were asked or returned, test names, and anything about hold-out tests.</p>
      <Option checked={preferences.shareTests} onChange={shareTests => set({ shareTests })}
        hint="Helps when tests fail. They can contain names or figures, so this is off unless you turn it on. Hold-out tests are still never sent.">Also send test requests and check text</Option>
      {agreed ? <div className="line"><CircleCheck className="teal" size={16} />You agreed to this.<button className="text-btn" onClick={() => set({ copilotConsent: undefined })}>Withdraw</button></div> :
        <button className="btn" onClick={() => set({ copilotConsent: account })}>I agree to send this</button>}
    </div>
    <div className="pair">
      <label className="field"><span>Cowork model</span><select value={model} onChange={e => set({ improveModel: e.target.value })}>{setup.models.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="field"><span>Effort</span><select value={effort} onChange={e => set({ improveEffort: e.target.value })}>{Object.entries({ low: 'Low', medium: 'Medium', high: 'High', default: 'Model default' }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="field"><span>Suggestions from</span><select value={copilotModel} onChange={e => set({ copilotModel: e.target.value })}>{copilot.models.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="field"><span>Runs per test</span><input type="number" min={3} max={10} value={runs} onChange={e => set({ improveRuns: Math.min(10, Math.max(3, Math.round(Number(e.target.value)) || 3)) })} />
        <small className="hint">At least 3. More runs cost more, and can prove smaller gains.</small></label>
    </div>
    <PluginChoice {...choices} />
    <LimitChoice {...choices} />
    <RunNotes {...choices} />
    {held === 0 && <p className="hint line"><AlertCircle className="warning" size={15} />Mark at least one test as a hold-out. It shows whether the new version also works on requests it wasn’t tuned for.</p>}
    {files > 0 && <p className="hint line"><AlertCircle className="warning" size={15} />This skill’s {count(files, 'supporting file')} won’t be tested or changed.</p>}
    <div className="eval-run">
      <p>{!active && <><strong>About {count(each.turns, 'turn')} for each version tested</strong>{each.credits === null ? ', cost unknown until this setup has run once' : `, about ${credits(each.credits)} credits`}. Up to {maxRounds} suggestions.</>}
        {preferences.limit === null ? <span className="eval-tag warning">No limit</span> : <span className="eval-tag">Limit {preferences.limit}</span>}</p><span className="spacer" />
      {active ? <button className="btn" disabled={live.status === 'stopping'} onClick={() => void runner.stopImproving().then(setLive, error => report(message(error)))}><CircleStop size={16} />{live.status === 'stopping' ? 'Stopping…' : 'Stop'}</button> :
        <button className="btn primary" disabled={!!blocked} onClick={start}><Sparkles size={16} />Improve this skill</button>}
    </div>
    {blocked && <p className="hint">{blocked}</p>}
    {active && !mine && <p className="hint">Another skill is being improved.</p>}
    {last && <>
      <div className="eval-note" role="status">
        <div className="line"><strong>{last.status === 'done' ? 'Finished' : phases[last.phase]}</strong><span className="spacer" />
          <span>{last.unknownCosts ? `At least ${credits(last.spent)}` : credits(last.spent)}{last.limit === null ? ' Cowork credits' : ` of ${last.limit} Cowork credits`}</span>{last.limit === null && <span className="eval-tag warning">No limit</span>}</div>
        {last.status !== 'done' && <progress max={last.planned || 1} value={last.finished} aria-label="Test runs finished" />}
        <p className="hint">{last.ending ?? `${last.finished} of ${last.planned} runs planned so far. ${last.status === 'stopping' ? 'The request already sent to Cowork has to finish first.' : 'Keep the terminal open.'}`}</p>
        <p className="hint">GitHub Copilot: {count(last.copilot.requests, 'request')} to {last.copilot.model}{last.copilot.credits === null ? ', cost not reported' : `, ${credits(last.copilot.credits)} AI credits`}. Billed to your GitHub plan, separately from Cowork.</p>
        {last.warnings.map(text => <p key={text} className="warning">{text}</p>)}
        {problem && <p className="warning" role="alert">{problem}</p>}
      </div>
      {last.rounds.map(round => <RoundRow key={round.number} round={round} />)}
      {last.missing.length > 0 && <div className="eval-note"><h3>What would have helped</h3><p>GitHub Copilot asked for this. It was not sent.</p><ul>{last.missing.map(text => <li key={text}>{text}</li>)}</ul></div>}
      {last.status === 'done' && (last.final ? <FinalCard run={last} final={last.final} changed={versionId(skill) !== last.versionId} accept={() => decideOn(true)} discard={() => decideOn(false)} /> :
        <p className="hint">No change beat your current version, so there is nothing to accept.</p>)}
    </>}
  </>
}
