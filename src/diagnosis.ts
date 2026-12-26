import { locationKey } from './citations.js'
import { needsContrast, repeatedGoal, targets } from './review.js'
import type { FeedbackRow, Run } from './store.js'

type Checked = Pick<NonNullable<Run['result']>,'findings'|'diagnostics'|'goals'|'contrast'|'errors'|'limitations'>
type Citation = Checked['findings'][number]['refs'][number]

// Only attribute observable packet boundaries. A grep hit isn't proof of a
// relationship, and a quoted line outside a snippet isn't a missed finding.
export function citationDiagnostics({request, result, feedback}: Run & { feedback: FeedbackRow[] }) {
  if (!result) return {baseline:null}
  const {contract, changes, related, trace, extra} = request.evidence
  // Several searches may reach the same file. A later shallow hit cannot
  // undo a previous read or the exclusion of an already matched snippet.
  const stages = new Map<string,string>()
  const depth = ['hit','skipped','read','clipped','packet']
  for (const {path,state} of trace) {
    if (depth.indexOf(state)>depth.indexOf(stages.get(path) ?? '')) stages.set(path,state)
  }
  const shown = [contract, ...changes.flatMap(c => c.versions), ...related.map(r => r.excerpt), ...(extra ?? [])]
  function stage(ref: Citation) {
    const {path,side} = ref
    if (ref.source === 'packet') return 'packet'
    if (changes.some(c=>c.path===path && c.versions.some(v=>v.side===side))) return 'changedExcerpt'
    if (contract?.path===path && contract.side===side) return 'contractExcerpt'
    if (related.some(r=>r.excerpt.path===path && r.excerpt.side===side)) return 'relatedExcerpt'
    if (extra?.some(v=>v.path===path && v.side===side)) return 'relatedExcerpt'
    if (shown.some(v=>v?.path===path)) return 'otherSide'
    if (side==='after') {
      switch (stages.get(path)) {
        case 'hit': return 'searchOnly'
        case 'read': return 'readOnly'
        case 'clipped': return 'relatedOmitted'
        case 'skipped': return 'skipped'
      }
    }
    return 'untracked'
  }

  function counts() {
    const seen = new Set<string>()
    const byStage:Record<string,number> = {}
    return {
      byStage,
      add(key:string, label:string) {
        if (seen.has(key)) return
        seen.add(key)
        byStage[label] = (byStage[label] ?? 0) + 1
      },
      get locations() { return seen.size },
    }
  }
  const all = counts()
  let missedReports = 0, damagedFeedback = 0
  const labels = new Map<string,string[]>()
  for (const row of feedback) {
    if ('state' in row) damagedFeedback++
    else if (row.kind==='missed') missedReports++
    else if (row.finding) {
      const entries = labels.get(row.finding) ?? []
      entries.push(row.kind)
      labels.set(row.finding,entries)
    }
  }
  const cited: (Pick<Citation,'side'|'path'|'line'|'source'> & {finding:string; stage:ReturnType<typeof stage>})[] = []
  const findings = result.findings.map(({id,refs})=>{
    const local = counts()
    for (const ref of refs) {
      const key = locationKey(ref)
      const label = stage(ref)
      const {side,path,line,source} = ref
      cited.push({finding:id,side,path,line,source,stage:label})
      local.add(key,label)
      all.add(key,label)
    }
    return {id,feedback:labels.get(id) ?? [],locations:local.locations,byStage:local.byStage}
  })
  return {cited, baseline:{
    citations:cited.length, locations:all.locations, byStage:all.byStage, findings, missedReports, damagedFeedback,
  }}
}

// Keep scope and usage counts on the same set of verified references.
export function* observations(result:Checked|null) {
  for (const g of result?.goals ?? []) {
    const label=(g.kind ?? 'goal')+' '+g.goal
    if (g.entries) {
      for (const entry of g.entries)
        yield {label:label+' row '+entry.row,refs:entry.refs,text:entry.observation}
    } else {
      const merged=g.invalid?.includes(repeatedGoal)
      yield {label,refs:g.refs ?? [],merged,text:merged ? undefined : g.observation}
    }
  }
  if (result?.contrast) yield {label:'contrast',refs:result.contrast.refs,text:result.contrast.after}
}

export function* groups(result:Checked|null) {
  for (const f of result?.findings ?? []) yield {label:f.id,refs:f.refs}
  for (const d of result?.diagnostics ?? []) yield {label:'filtered['+d.index+']',refs:d.refs}
  yield* observations(result)
}

export function openTargets({evidence}:Run['request'],result:Checked|null) {
  return targets(evidence.scopeInput).flatMap(({kind},i)=>
    result?.goals?.[i]?.state==='cited' ? [] : [{kind,goal:i+1}])
}

// Preserve the recorded verdict. Older flow runs didn't persist whether
// overlapping excerpts were fully covered, so don't infer it from a flag.
export function progress({request,result}:{
  request:Run['request'];result:(Checked & {bound:boolean;partial?:boolean})|null
}) {
  const {evidence}=request
  const partial = result?.partial ?? (evidence.scopeInput.method==='flow' ? null :
    evidence.related.some(r=>r.excerpt.clipped))
  const open = openTargets(request,result)
  let verified=0, outside=0
  for (const {refs} of groups(result)) {
    verified+=refs.length
    for (const ref of refs) if (ref.source==='repository') outside++
  }
  return {
    binding:!result ? 'pending' : result.bound ? 'bound' : 'unbound',
    retained:result?.findings.length ?? 0,
    filtered:result?.diagnostics?.length ?? 0,
    partial, verified, outside, gaps:evidence.gaps.length,
    errors:result?.errors.length ?? 0, limitations:result?.limitations.length ?? 0,
    uncheckedGoals:open.filter(t=>t.kind==='goal').length,
    uncheckedQuestions:open.filter(t=>t.kind==='question').length,
    contrast:needsContrast(evidence) ? result?.contrast?.state ?? 'unverified' : undefined,
  }
}

// An exact location can occur in several outputs. This only records use of
// evidence, not whether a model understood the rule or missed a root cause.
export function citationUses(rows:Iterable<{label:string;refs:Pick<Citation,'side'|'path'|'line'>[]}>) {
  type Place = Pick<Citation,'side'|'path'|'line'>
  const uses = new Map<string,Set<string>>()
  for (const {label,refs} of rows) {
    for (const ref of refs) {
      const id=locationKey(ref)
      if (!uses.has(id)) uses.set(id,new Set())
      uses.get(id)!.add(label)
    }
  }
  return (ref:Place)=>[...uses.get(locationKey(ref)) ?? []]
}
