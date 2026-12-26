import type { FeedbackRow, Run } from './store.js'

type Citation = NonNullable<Run['result']>['findings'][number]['refs'][number]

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
      const key = JSON.stringify([ref.side,ref.path,ref.line])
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
