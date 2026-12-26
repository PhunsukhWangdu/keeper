import { randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { findingKey, type Result } from './review.js'
import { distinctPositions, positionKey } from './citations.js'
import type { Run } from './store.js'

type Answers = Result['findings']
function blind(findings: Answers) {
  return findings.map(({id,...f})=>f)
}
function signature(findings: Answers) {
  return JSON.stringify(findings.map(findingKey).sort())
}

export function preferences(db: DatabaseSync, hash:(id:string,data:string)=>string,
    runs:{load(id:string):Run; answered():Iterable<Run|undefined>}) {
  db.exec('CREATE TABLE IF NOT EXISTS comparisons(id TEXT PRIMARY KEY, a TEXT, b TEXT, choice TEXT, note TEXT, UNIQUE(a,b))')
  function binding(a:string,b:string) {
    return hash('comparison',JSON.stringify([a,b]))
  }
  function answers(a:string,b:string) {
    const first = runs.load(a), second = runs.load(b)
    if (!first.result || !second.result || first.request.digest!==second.request.digest)
      throw new Error('Comparison unavailable')
    return {evidence:first.request.evidence, left:first.result, right:second.result}
  }
  function sample(warn: (text:string)=>void) {
    let damaged = 0
    const previous = new Map<string,{id:string; signature:string}>()
    type Item = {left:string;right:string}
    const selected = new Map<boolean, Item>()
    const seen = new Map<boolean, number>()
    const pair = '(a=? AND b=?) OR (a=? AND b=?)'
    const lookup = db.prepare('SELECT * FROM comparisons WHERE ' + pair)
    // Compare consecutive runs, sampling one disagreement and one control without quadratic pairing.
    for (const run of runs.answered()) {
      if (!run) {
        damaged++
        continue
      }
      const {request,result} = run
      if (!result || result.errors.length) continue
      const prev = previous.get(request.digest)
      const next = {id:request.id,signature:signature(result.findings)}
      previous.set(request.digest,next)
      if (!prev) continue
      const existing = lookup.get(prev.id,next.id,next.id,prev.id)
      if (existing) {
        if (existing.choice !== null) continue
        if (existing.id !== binding(String(existing.a),String(existing.b))) {
          warn('Skipped comparison with an invalid binding')
          continue
        }
      }
      const disagree = prev.signature !== next.signature
      const count = (seen.get(disagree) ?? 0)+1
      seen.set(disagree,count)
      if (!randomInt(count)) selected.set(disagree,{ left:prev.id,right:next.id })
    }
    if (damaged) warn('Skipped damaged review records: ' + damaged)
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
      const {evidence,left:first,right:second} = answers(String(row.a),String(row.b))
      const { range, changes, gaps, related, contract } = evidence
      const scope = {range, changes, gaps, related, contract}
      const A = blind(first.findings), B = blind(second.findings)
      const facts = new Set(B.flatMap(f=>f.refs).map(positionKey))
      const shared = distinctPositions(A.flatMap(f=>f.refs)).filter(r=>facts.has(positionKey(r)))
        .map(r=>{
          if (!('id' in r)) return r
          const {id,...ref}=r
          return ref
        })
      return [{ id:row.id, scope, shared, A, B, limitations:{A:first.limitations,B:second.limitations} }]
    })
  }
  function prefer(id:string,choice:string,note:string) {
    if (!['A','B','tie','both-wrong','unknown'].includes(choice)) throw new Error('Invalid preference')
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = db.prepare('SELECT a,b FROM comparisons WHERE id=? AND choice IS NULL').get(id)
      if (!row || binding(String(row.a),String(row.b))!==id)
        throw new Error('Unknown or completed comparison')
      answers(String(row.a),String(row.b))
      db.prepare('UPDATE comparisons SET choice=?, note=? WHERE id=?').run(choice,note,id)
      db.exec('COMMIT')
      return {id,choice,note}
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return {sample,prefer}
}
