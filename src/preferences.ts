import { randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { findingKey, type Result, type Request } from './review.js'

type Answers = Result['findings']
function blind(findings: Answers) {
  return findings.map(({id,...f})=>f)
}
function signature(findings: Answers) {
  return JSON.stringify(findings.map(findingKey).sort())
}

export function preferences(db: DatabaseSync, hash:(id:string,data:string)=>string, load: (id:string)=>{request:Request;result:Result|null}|undefined) {
  db.exec('CREATE TABLE IF NOT EXISTS comparisons(id TEXT PRIMARY KEY, a TEXT, b TEXT, choice TEXT, note TEXT, UNIQUE(a,b))')
  function binding(a:string,b:string) {
    return hash('comparison',JSON.stringify([a,b]))
  }
  function sample(warn: (text:string)=>void) {
    let damaged = 0
    const groups = new Map<string, {id:string; answers:Answers}[]>()
    for (const row of db.prepare('SELECT id FROM runs WHERE result IS NOT NULL ORDER BY rowid').iterate()) {
      const run = load(String(row.id))
      if (!run) {
        damaged++
        continue
      }
      const {request,result} = run
      if (!result || result.errors.length) continue
      const group = groups.get(request.digest) ?? []
      group.push({id:request.id,answers:result.findings})
      groups.set(request.digest, group)
    }
    if (damaged) warn('Skipped damaged review records: ' + damaged)
    type Item = {left:string;right:string}
    const selected = new Map<boolean, Item>()
    const seen = new Map<boolean, number>()
    const pair = '(a=? AND b=?) OR (a=? AND b=?)'
    const lookup = db.prepare('SELECT * FROM comparisons WHERE ' + pair)
    // Compare consecutive runs, sampling one disagreement and one control without quadratic pairing.
    for (const group of groups.values()) for (let i=1;i<group.length;i++) {
      const prev = group[i-1], next = group[i]
      const existing = lookup.get(prev.id,next.id,next.id,prev.id)
      if (existing) {
        if (existing.choice !== null) continue
        if (existing.id !== binding(String(existing.a),String(existing.b))) {
          warn('Skipped comparison with an invalid binding')
          continue
        }
      }
      const disagree = signature(prev.answers) !== signature(next.answers)
      const count = (seen.get(disagree) ?? 0)+1
      seen.set(disagree,count)
      if (!randomInt(count)) selected.set(disagree,{ left:prev.id,right:next.id })
    }
    return [true,false].flatMap(key=>{
      const item = selected.get(key)
      if (!item) return []
      const { left,right } = item
      const [a,b] = randomInt(2) ? [left,right] : [right,left]
      // The lookup and insert are one write, including when another sampler reversed the order.
      const values = [left,right,right,left]
      db.prepare('INSERT INTO comparisons(id,a,b) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM comparisons WHERE '
        + pair + ')').run(binding(a,b),a,b,...values)
      const row = lookup.get(...values)
      if (!row || row.choice !== null) return []
      if (binding(String(row.a),String(row.b)) !== row.id) {
        warn('Skipped comparison with an invalid binding')
        return []
      }
      const first = load(String(row.a)), second = load(String(row.b))
      if (!first?.result || !second?.result) throw new Error('Comparison unavailable')
      const { range, changes, gaps, related, contract } = first.request.evidence
      const scope = {range, changes, gaps, related, contract}
      const A = blind(first.result.findings), B = blind(second.result.findings)
      const facts = B.flatMap(f=>f.refs).map(r=>JSON.stringify(r))
      const shared = A.flatMap(f=>f.refs).filter(r=>facts.includes(JSON.stringify(r)))
      return [{ id:row.id, scope, shared, A, B, limitations:{A:first.result.limitations,B:second.result.limitations} }]
    })
  }
  function prefer(id:string,choice:string,note:string) {
    if (!['A','B','tie','both-wrong','unknown'].includes(choice)) throw new Error('Invalid preference')
    const row = db.prepare('SELECT a,b FROM comparisons WHERE id=?').get(id)
    if (!row || binding(String(row.a),String(row.b))!==id ||
        !db.prepare('UPDATE comparisons SET choice=?, note=? WHERE id=? AND a=? AND b=? AND choice IS NULL')
          .run(choice,note,id,row.a,row.b).changes)
      throw new Error('Unknown or completed comparison')
    return {id,choice,note}
  }
  return {sample,prefer}
}
