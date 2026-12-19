import { randomUUID, createHash } from 'node:crypto'
import type { openStore } from './store.js'
import { restore, version } from './review.js'
import { checks, signals, type Change } from './checks.js'
import { score, type Comparison } from './scoring.js'
import { compareModels } from './models.js'

type Store = ReturnType<typeof openStore>
type Split = 'dev'|'validation'|'sealed'
type Label = {run:string; group:string; split:Split; want:boolean; serious:boolean; basis:string}
type Round = {
  id:string; version:string; source:string; sourceKey:string; check:string; diagnosis:string; cases:Label[]
  inputs:string[]; parent:string|null; baseline:Change[]
}
type Evaluation = { rows:Comparison[]; metrics:ReturnType<typeof score> }
type Event = { id:string; time:string } & (
  {kind:'freeze'; round:Round} |
  {kind:'trial'; change:Change; hypothesis:string; dev:Evaluation; validation:Evaluation} |
  {kind:'shadow'; run:string; key:string; before:boolean; after:boolean; elapsedMs:number} |
  {kind:'judge'; sealed:Evaluation; regressions:Evaluation; note:string; preference:string; eligible:boolean} |
  {kind:'select'|'rollback'; note:string} |
  {kind:'models'; key:string; result:ReturnType<typeof compareModels>}
)

function requireText(value:unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected nonempty text')
  return value.trim()
}

function fingerprint(text:string) {
  return createHash('sha256').update(text).digest('hex')
}

// Every exposure goes through the same project ledger. A daily probe counts even if it made no report.
function partitions(events:Event[]) {
  const exposed = new Set<string>(), reserved = new Set<string>(), groups = new Set<string>(), held = new Set<string>()
  const development = new Set<string>(), developmentGroups = new Set<string>()
  const opened = new Set(events.filter(e=>e.kind==='judge').map(e=>e.id))
  for (const event of events) {
    if (event.kind==='shadow' || event.kind==='models') {
      exposed.add(event.key)
      development.add(event.key)
    }
    if (event.kind!=='freeze') continue
    const {sourceKey,inputs,cases:labels} = event.round
    exposed.add(sourceKey)
    development.add(sourceKey)
    labels.forEach((label,i)=>{
      exposed.add(inputs[i])
      groups.add(label.group)
      if (label.split!=='validation') {
        development.add(inputs[i])
        developmentGroups.add(label.group)
      }
      if (label.split==='sealed' && !opened.has(event.id)) {
        reserved.add(inputs[i])
        held.add(label.group)
      }
    })
  }
  function reveal(key:string,group?:string) {
    if (reserved.has(key) || (group && held.has(group))) throw new Error('Reserved for independent evaluation')
    exposed.add(key)
    return key
  }
  function validate(key:string,group:string) {
    if (development.has(key) || developmentGroups.has(group))
      throw new Error('Exposed development material cannot count as validation')
    reveal(key,group)
  }
  function seal(key:string, group:string) {
    if (exposed.has(key) || groups.has(group)) throw new Error('Previously exposed input cannot be sealed')
  }
  return {reveal,seal,validate}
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
  if (frozen?.kind !== 'freeze' || trial?.kind !== 'trial' || frozen.round.version !== version)
    throw new Error('Selected strategy unavailable on this version')
  return [...frozen.round.baseline,trial.change]
}

export function diagnose(store:Store,id:string) {
  const {request,result,feedback} = store.load(id)
  const {checks,trace,changes,gaps} = request.evidence
  return {id, digest:request.digest, feedback, checks, changes, trace, gaps,
    cited:result?.findings.flatMap(f=>f.refs.map(r=>({path:r.path,line:r.line,source:r.source}))),
    filtered:result?.diagnostics, errors:result?.errors, limitations:result?.limitations,
    state:result?.status ?? 'pending',
    investigate:'先核对触发、搜索、读取、展示、引用及过滤。已展示但未引用不等于模型读过，理解错误需独立复核。'}
}

export function experiment(store:Store, repo:string, action:string, handle:string|undefined,
    data:Record<string,unknown>, approve:boolean) {
  const log = store.experiments()
  const events:Event[] = log.events
  const time = new Date().toISOString()
  const id = handle ?? randomUUID()
  const parent = active(events)
  function record(event:Event) {
    log.append(event)
    if (event.kind === 'freeze') return {id,check:event.round.check,version,parent}
    return event
  }
  function input(run:string, mode:'daily'|'eval') {
    const {request} = store.load(run)
    if (request.mode !== mode) throw new Error('Expected '+mode+' input')
    const {evidence} = restore(repo,request,store.snapshot(request))
    if (evidence.scopeInput.disabled?.length) throw new Error('Use an input without disabled checks')
    if (!evidence.changes.some(c=>c.versions.length)) throw new Error('No source changes available')
    return signals(evidence.changes)
  }
  if (action === 'log') return {active:parent,events:events.map(e=>e.kind==='freeze'
    ? {...e,round:{...e.round,cases:e.round.cases.filter(c=>c.split!=='sealed' ||
      events.some(s=>s.id===e.id && s.kind==='judge'))}} : e)}
  const partition = partitions(events)
  if (action === 'models') {
    const result = compareModels(store,data)
    const key = partition.reveal(fingerprint(input(result.before.id,'eval')))
    return record({id,time,kind:'models',key,result})
  }
  if (action === 'freeze') {
    const source = requireText(data.source), check = requireText(data.check)
    const incident = store.load(source)
    if (!incident.feedback.some(f=>['missed','false-positive','confirmed','exception'].includes(f.kind)))
      throw new Error('Link adjudicated feedback first')
    if (!checks('',[]).some(c=>c.name===check)) throw new Error('Unknown check')
    if (!Array.isArray(data.cases)) throw new Error('Expected cases')
    const groups = new Map<string,string>()
    const inputs:string[] = []
    const sourceKey = partition.reveal(fingerprint(input(source,incident.request.mode)))
    const cases = data.cases.map((item:Label)=>{
      const {group,split,want,serious,basis} = item
      const run = requireText(item.run)
      if (!['dev','validation','sealed'].includes(split) || typeof want !== 'boolean' || typeof serious !== 'boolean')
        throw new Error('Invalid case label')
      if (requireText(group) !== group) throw new Error('Use a normalized group label')
      requireText(basis)
      const key = fingerprint(input(run,'eval'))
      if (key === sourceKey && split !== 'dev') throw new Error('Source belongs to development')
      if (inputs.includes(key) || (groups.has(group) && groups.get(group)!==split))
        throw new Error('Duplicate input or incident split across partitions')
      if (split==='sealed') partition.seal(key,group)
      else if (split==='validation') partition.validate(key,group)
      else partition.reveal(key,group)
      groups.set(group,split)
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
    const cases = split==='regression' ? regressions() : round.cases.filter(c=>c.split===split)
    const rows = cases.map(c=>{
      const text = input(c.run,'eval')
      const measure = (hit:boolean)=>({hit:hit && c.want ? [check] : [],
        falsePositives:hit && !c.want ? [check] : [],exceptions:[],pending:0,failed:false})
      return {run:c.run, required:c.want ? [check] : [], serious:c.serious && c.want ? [check] : [],
        baseline:measure(requested(text,round.baseline)),candidate:measure(requested(text,[...round.baseline,change]))}
    })
    return {rows,metrics:score(rows)}
  }
  // A new suite cannot retire a serious incident exposed in an earlier independent judgment.
  function regressions() {
    const judged = new Set(events.filter(e=>e.kind==='judge' && e.id!==id).map(e=>e.id))
    const known = new Map<string,Label>()
    for (const event of events) {
      if (event.kind!=='freeze' || !judged.has(event.id) || event.round.check!==check) continue
      event.round.cases.forEach((label,i)=>{
        if (label.want && label.serious) known.set(event.round.inputs[i],label)
      })
    }
    return [...known.values()]
  }
  if (action === 'rollback') {
    if (parent !== id) throw new Error('Only the active method can be rolled back')
    return record({id,time,kind:'rollback',note:requireText(data.note)})
  }
  if (parent !== round.parent || round.version !== version || history.some(e=>e.kind==='select'))
    throw new Error('Inactive round or baseline changed')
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
    const text = input(run,'daily')
    const key = partition.reveal(fingerprint(text))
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
