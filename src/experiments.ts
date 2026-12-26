import { randomUUID, createHash } from 'node:crypto'
import type { openStore } from './store.js'
import { coverage, restore, supportedVersion, version } from './review.js'
import { checks, signals, type Change } from './checks.js'
import { score } from './scoring.js'
import { ledger, type Event, type Label, type Split } from './ledger.js'
import { citationDiagnostics, progress } from './diagnosis.js'
import { derive } from './lessons.js'
import { compareReports } from './models.js'

type Store = ReturnType<typeof openStore>

function requireText(value:unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected nonempty text')
  return value.trim()
}

function fingerprint(text:string) {
  return createHash('sha256').update(text).digest('hex')
}

function active(events:Event[]) {
  const stack:string[] = []
  for (const event of events) {
    if (event.kind === 'select') stack.push(event.id)
    if (event.kind === 'rollback') stack.pop()
  }
  return stack.at(-1) ?? null
}

export function selected(store:Store) {
  const events:Event[] = store.experiments().events
  const id = active(events)
  if (!id) return []
  const frozen = events.find(e=>e.kind==='freeze' && e.id===id)
  const trial = events.find(e=>e.kind==='trial' && e.id===id)
  if (frozen?.kind !== 'freeze' || trial?.kind !== 'trial' || !supportedVersion(frozen.round.version))
    throw new Error('Selected strategy unavailable on this version')
  return [...frozen.round.baseline,trial.change]
}

export function diagnose(store:Store,id:string) {
  const run = store.withFeedback(store.load(id))
  const {request,result,feedback} = run
  const {checks,trace,changes,gaps} = request.evidence
  return {id, digest:request.digest, verification:run.verification, ...citationDiagnostics(run), progress:progress(run), contrast:result?.contrast, feedback, checks, changes, trace, gaps,
    goals:result?.goals, filtered:result?.diagnostics, errors:result?.errors, limitations:result?.limitations,
    state:result?.status ?? 'pending',
    investigate:'先核对触发、搜索、读取、展示、引用及过滤。已展示但未引用不等于模型读过，理解错误需独立复核。'}
}

export function experiment(store:Store, repo:string, action:string, handle:string|undefined,
    data:Record<string,unknown>, approve:boolean) {
  if (action==='coverage') {
    const {request} = store.load(handle!)
    return coverage(repo,request,store.snapshot(request))
  }
  const log = store.experiments()
  const events:Event[] = log.events
  const time = new Date().toISOString()
  const id = action==='learn' ? randomUUID() : handle ?? randomUUID()
  const parent = active(events)
  function evidenceFor(run:string, mode?:'daily'|'eval') {
    const {request} = store.load(run)
    if (mode && request.mode !== mode) throw new Error('Expected '+mode+' input')
    return restore(repo,request,store.snapshot(request)).evidence
  }
  function triggerInput(run:string, mode:'daily'|'eval') {
    const evidence = evidenceFor(run,mode)
    if (evidence.scopeInput.disabled?.length) throw new Error('Use an input without disabled checks')
    if (!evidence.changes.some(c=>c.versions.length)) throw new Error('No source changes available')
    return signals(evidence.changes)
  }
  if (action === 'log') {
    const opened = new Set(events.filter(e=>e.kind==='judge').map(e=>e.id))
    return {active:parent,events:events.map(e=>{
      if (e.kind!=='freeze' || opened.has(e.id)) return e
      const {cases,inputs} = e.round
      return {...e,round:{...e.round,cases:cases.filter(c=>c.split!=='sealed'),
        inputs:inputs.filter((_,i)=>cases[i].split!=='sealed')}}
    })}
  }
  if (action === 'rollback') {
    if (parent !== id) throw new Error('Only the active method can be rolled back')
    const event:Event = {id,time,kind:'rollback',note:requireText(data.note)}
    log.append(event)
    return event
  }
  const materials = ledger(events,run=>fingerprint(signals(evidenceFor(run).changes)))
  function record(event:Event) {
    materials.accept(event)
    log.append(event)
    if (event.kind === 'freeze') return {id,check:event.round.check,version,parent}
    return event
  }
  if (action === 'learn') {
    const run = store.withFeedback(store.load(handle!))
    const {changes,result} = derive(repo,run,store.snapshot(run.request),data)
    const key = fingerprint(signals(changes))
    record({id,time,kind:'models',axis:'lesson',key,result})
    // The receipt is local. Only a closed set of operations can travel.
    if ('method' in result) return {method:result.method}
    const draft=result.chain?.draft
    const revision=draft?.revision
    if (result.entry.kind==='confirmed' && revision?.lost?.length && !revision.contested)
      return {lesson:result.lesson,trial:'revise',focus:revision.lost}
    if (draft?.backtrack?.linked.length)
      return {lesson:result.lesson,trial:'backtrack',focus:draft.backtrack.roles}
    return {lesson:result.lesson,trial:draft?.critique ? 'isolate' : draft ? 'preflight' : undefined,
      focus:draft?.critique?.focus}
  }
  if (action === 'models' || action === 'methods') {
    const {changes,result} = compareReports(store,repo,action,data)
    const key = fingerprint(signals(changes))
    return record({id,time,kind:'models',axis:action,key,result})
  }
  if (action === 'freeze') {
    const source = requireText(data.source), check = requireText(data.check)
    const incident = store.withFeedback(store.load(source))
    if (!incident.feedback.some(f=>'kind' in f))
      throw new Error('Link adjudicated feedback first')
    if (!checks('',[]).some(c=>c.name===check)) throw new Error('Unknown check')
    if (!Array.isArray(data.cases)) throw new Error('Expected cases')
    const inputs:string[] = []
    const sourceKey = fingerprint(triggerInput(source,incident.request.mode))
    const cases = data.cases.map((item:Label)=>{
      const {group,split,want,serious,basis} = item
      const run = requireText(item.run)
      if (!['dev','validation','sealed'].includes(split) || typeof want !== 'boolean' || typeof serious !== 'boolean')
        throw new Error('Invalid case label')
      if (requireText(group) !== group) throw new Error('Use a normalized group label')
      requireText(basis)
      const key = fingerprint(triggerInput(run,'eval'))
      if (inputs.includes(key)) throw new Error('Duplicate input')
      inputs.push(key)
      return {run,group,split,want,serious,basis}
    })
    if (!['dev','validation','sealed'].every(s=>cases.some(c=>c.split===s)))
      throw new Error('Need separate development, validation and sealed groups')
    return record({id,time,kind:'freeze',round:{id,version,source,sourceKey,check,diagnosis:requireText(data.diagnosis),
      cases,inputs,parent,baseline:selected(store)}})
  }

  const history = events.filter(e=>e.id===id)
  const start = history.find(e=>e.kind==='freeze')
  if (!start) throw new Error('Unknown round')
  const round = start.round
  const check = round.check
  function requested(text:string, strategy:Change[]) {
    const method = checks(text,[],strategy).find(c=>c.name===check)
    if (!method) throw new Error('Method unavailable')
    return method.state === 'requested'
  }
  function evaluate(split:Split|'regression', change:Change) {
    const cases = split==='regression' ? materials.regressions(round) : round.cases.filter(c=>c.split===split)
    const rows = cases.map(c=>{
      const text = triggerInput(c.run,'eval')
      const measure = (hit:boolean)=>({hit:hit && c.want ? [check] : [],
        falsePositives:hit && !c.want ? [check] : [],exceptions:[],pending:0,failed:false})
      return {run:c.run, required:c.want ? [check] : [], serious:c.serious && c.want ? [check] : [],
        baseline:measure(requested(text,round.baseline)),candidate:measure(requested(text,[...round.baseline,change]))}
    })
    return {rows,metrics:score(rows)}
  }
  if (parent !== round.parent || !supportedVersion(round.version) || history.some(e=>e.kind==='select'))
    throw new Error('Inactive round or baseline changed')
  materials.assertIndependent(id)
  const trial = history.find(e=>e.kind==='trial')
  if (action === 'trial' && !trial) {
    const action = data.action
    if (action !== 'extend' && action !== 'replace') throw new Error('Expected extend or replace')
    const change = {check,action,term:requireText(data.term)} as Change
    return record({id,time,kind:'trial',change,hypothesis:requireText(data.hypothesis),
      dev:evaluate('dev',change),validation:evaluate('validation',change)})
  }
  if (!trial) throw new Error('Need a frozen proposal')
  const judged = history.find(e=>e.kind==='judge')
  if (action === 'shadow' && !judged) {
    const run = requireText(data.run)
    const begin = performance.now()
    const text = triggerInput(run,'daily')
    const key = fingerprint(text)
    const before = requested(text,round.baseline), after = requested(text,[...round.baseline,trial.change])
    return record({id,time,kind:'shadow',run,key,before,after,elapsedMs:performance.now()-begin})
  }
  if (action === 'judge' && !judged && history.some(e=>e.kind==='shadow')) {
    const preference = requireText(data.preference)
    if (!['baseline','candidate','tie','both-wrong','unknown'].includes(preference)) throw new Error('Invalid preference')
    const sealed = evaluate('sealed',trial.change)
    const regressions = evaluate('regression',trial.change)
    const eligible = !regressions.metrics.regressed && trial.validation.metrics.improved && !trial.dev.metrics.regressed &&
      !sealed.metrics.regressed && !sealed.metrics.uncertain
    return record({id,time,kind:'judge',sealed,regressions,note:requireText(data.note),preference,eligible})
  }
  if (action === 'select' && approve && judged?.eligible) {
    const current = evaluate('regression',trial.change)
    if (current.metrics.regressed)
      throw new Error('New serious regression since judgment: '+current.metrics.severe.join(', '))
    return record({id,time,kind:'select',note:requireText(data.note)})
  }
  throw new Error('Not eligible, incomplete, missing approval or already recorded')
}
