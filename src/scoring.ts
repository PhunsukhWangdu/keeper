// Trusted host inputs only. A measurement may describe a requested check or an adjudicated report.
// Root identifiers come from the judge, never from a candidate's count of findings.
export type Observation = {
  hit: string[]
  falsePositives: string[]
  exceptions: string[]
  pending: number
  failed: boolean
}
export type Comparison = {
  run: string
  required: string[]
  serious: string[]
  baseline: Observation
  candidate: Observation
}

function ratio(numerator:number, denominator:number) {
  return denominator ? numerator / denominator : null
}

export function score(rows: Comparison[]) {
  const total = rows.reduce((n,r)=>n+r.required.length,0)
  function summarize(side: 'baseline'|'candidate') {
    let hits=0, falsePositives=0, exceptions=0, pending=0, failed=0
    for (const row of rows) {
      const value = row[side]
      hits += row.required.filter(root=>value.hit.includes(root)).length
      falsePositives += new Set(value.falsePositives).size
      exceptions += new Set(value.exceptions).size
      pending += value.pending
      failed += Number(value.failed)
    }
    return {hits,total,misses:total-hits,falsePositives,exceptions,pending,failed,
      precision:ratio(hits,hits+falsePositives),recall:ratio(hits,total)}
  }
  const baseline = summarize('baseline'), candidate = summarize('candidate')
  const gained:string[] = [], lost:string[] = [], severe:string[] = [], newFalse:string[] = []
  for (const row of rows) {
    for (const root of row.required) {
      const before = row.baseline.hit.includes(root), after = row.candidate.hit.includes(root)
      const id = row.run + '/' + root
      if (!before && after) gained.push(id)
      if (before && !after) {
        lost.push(id)
        if (row.serious.includes(root)) severe.push(id)
      }
    }
    for (const root of new Set(row.candidate.falsePositives)) {
      if (!row.baseline.falsePositives.includes(root)) newFalse.push(row.run + '/' + root)
    }
  }
  const uncertain = !rows.length || !!(baseline.pending || baseline.failed || candidate.pending || candidate.failed)
  const regressed = !!(lost.length || newFalse.length)
  const improved = !uncertain && !regressed &&
    (candidate.hits>baseline.hits || candidate.falsePositives<baseline.falsePositives)
  return {baseline,candidate,gained,lost,severe,newFalse,uncertain,regressed,improved}
}
