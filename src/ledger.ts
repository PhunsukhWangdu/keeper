import type { derive } from './lessons.js'
import type { Change } from './checks.js'
import type { score, Comparison } from './scoring.js'
import type { compareReports } from './models.js'

export type Split = 'dev'|'validation'|'sealed'
export type Label = {run:string; group:string; split:Split; want:boolean; serious:boolean; basis:string}
type Round = {
  id:string; version:string; source:string; sourceKey?:string; check:string; diagnosis:string; cases:Label[]
  inputs:string[]; parent:string|null; baseline:Change[]
}
type Evaluation = { rows:Comparison[]; metrics:ReturnType<typeof score> }
export type Event = { id:string; time:string } & (
  {kind:'freeze'; round:Round} |
  {kind:'trial'; change:Change; hypothesis:string; dev:Evaluation; validation:Evaluation} |
  {kind:'shadow'; run:string; key?:string; before:boolean; after:boolean; elapsedMs:number} |
  {kind:'judge'; sealed:Evaluation; regressions:Evaluation; note:string; preference:string; eligible:boolean} |
  {kind:'select'|'rollback'; note:string} |
  // Both comparisons expose development material. Keep the original event
  // discriminator so 0.4.1 also honors this reservation on downgrade.
  {kind:'models'; axis:'lesson'; key:string; result:ReturnType<typeof derive>['result']} |
  {kind:'models'|'methods'; axis?:'models'|'methods'; key?:string; result:ReturnType<typeof compareReports>['result']}
)

// Replay reservations and actual use in order. Holding a question for evaluation
// protects it immediately, but cannot turn it into a measured regression.
type Use = { dev:boolean; validation:Set<string>; sealed?:string }

// Some events identify only an input. Join the incident labels supplied
// by the host before replay so a later or earlier use covers all variants.
// This affects isolation only. Measurements keep their individual inputs.
function incidents(events:Event[]) {
  const parent = new Map<string,string>()
  function root(key:string) {
    let at = key
    while (parent.has(at)) at = parent.get(at)!
    if (key!==at) parent.set(key,at)
    return at
  }
  for (const event of events) {
    if (event.kind!=='freeze') continue
    event.round.cases.forEach((label,i)=>{
      const input = root(event.round.inputs[i])
      const group = root('group:'+label.group)
      if (input!==group) parent.set(input,group)
    })
  }
  return root
}

export function ledger(events:Event[], recover:(run:string)=>string) {
  const incident = incidents(events)
  const uses = new Map<string,Use>()
  const rounds = new Map<string,Round>()
  const conflicts = new Set<string>()
  const measured = new Set<string>(), opened = new Set<string>()
  const recovered = new Map<string,string>()

  function historicalKey(run:string) {
    try {
      if (!recovered.has(run)) recovered.set(run,recover(run))
      return recovered.get(run)!
    } catch (error) {
      throw new Error('Cannot verify historical material for '+run+': '+String(error))
    }
  }

  function claim(material:string, split:Split, id:string) {
    const key = incident(material)
    const use:Use = uses.get(key) ?? {dev:false,validation:new Set()}
    uses.set(key,use)
    if (use.sealed && (split!=='sealed' || use.sealed!==id)) {
      conflicts.add(use.sealed)
      conflicts.add(id)
    }
    if (split!=='dev' && use.dev) conflicts.add(id)
    if (split!=='validation' && use.validation.size) {
      for (const prior of use.validation) conflicts.add(prior)
      conflicts.add(id)
    }
    if (split==='dev') use.dev=true
    if (split==='validation') use.validation.add(id)
    if (split==='sealed') use.sealed=id
  }

  function apply(event:Event) {
    const {id} = event
    switch (event.kind) {
      case 'methods':
      case 'models':
        claim(event.axis==='lesson' ? event.key : event.key ?? historicalKey(event.result.before.id),'dev',id)
        break
      case 'shadow':
        claim(event.key ?? historicalKey(event.run),'dev',id)
        break
      case 'freeze': {
        const round = event.round
        rounds.set(id,round)
        claim(round.sourceKey ?? historicalKey(round.source),'dev',id)
        round.cases.forEach((label,i)=>{
          claim(round.inputs[i],label.split,id)
          claim('group:'+label.group,label.split,id)
        })
        break
      }
      case 'trial':
        measured.add(id)
        break
      case 'judge': {
        opened.add(id)
        const round = rounds.get(id)!
        round.cases.forEach((label,i)=>{
          if (label.split!=='sealed') return
          for (const key of [round.inputs[i],'group:'+label.group]) {
            const use = uses.get(incident(key))!
            if (use.sealed===id) delete use.sealed
            use.dev=true
          }
        })
        break
      }
    }
  }

  function regressions(current:Round) {
    const known = new Map<string,Label>()
    for (const round of rounds.values()) {
      if (round.check!==current.check || round.id===current.id) continue
      round.cases.forEach((label,i)=>{
        if (!label.want || !label.serious) return
        const exposed = label.split==='sealed' ? opened : measured
        if (exposed.has(round.id)) known.set(round.inputs[i],label)
      })
    }
    return [...known.values()]
  }

  function assertIndependent(id:string) {
    if (conflicts.has(id)) throw new Error('Material or incident group conflicts with an independent evaluation')
  }
  for (const event of events) apply(event)
  return {regressions,assertIndependent,accept(event:Event) {
    apply(event)
    assertIndependent(event.id)
  }}
}
