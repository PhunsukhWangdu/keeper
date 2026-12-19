import { randomInt, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Result, Request } from './review.js'

type Answers = Result['findings']
function blind(findings: Answers) {
  return findings.map(({id,...f})=>f)
}
function signature(findings: Answers) {
  return JSON.stringify(blind(findings).map(f=>JSON.stringify({...f,refs:f.refs.map(r=>JSON.stringify(r)).sort()})).sort())
}

export function preferences(db: DatabaseSync, load: (id:string)=>{request:Request;result:Result|null}) {
  db.exec('CREATE TABLE IF NOT EXISTS comparisons(id TEXT PRIMARY KEY, a TEXT, b TEXT, choice TEXT, note TEXT, UNIQUE(a,b))')
  function sample() {
    const groups = new Map<string, {id:string; answers:Answers}[]>()
    for (const row of db.prepare('SELECT id FROM runs WHERE result IS NOT NULL ORDER BY rowid').iterate()) {
      const {request,result} = load(String(row.id))
      if (!result || result.errors.length) continue
      const group = groups.get(request.digest) ?? []
      group.push({id:request.id,answers:result.findings})
      groups.set(request.digest, group)
    }
    type Item = {left:string;right:string;disagree:boolean}
    const selected = new Map<boolean, Item>()
    const seen = new Map<boolean, number>()
    const exists = db.prepare('SELECT id FROM comparisons WHERE choice IS NOT NULL AND ((a=? AND b=?) OR (a=? AND b=?))')
    // Compare consecutive runs, sampling one disagreement and one control without quadratic pairing.
    for (const group of groups.values()) for (let i=1;i<group.length;i++) {
      const prev = group[i-1], next = group[i]
      if (exists.get(prev.id,next.id,next.id,prev.id)) continue
      const disagree = signature(prev.answers) !== signature(next.answers)
      const count = (seen.get(disagree) ?? 0)+1
      seen.set(disagree,count)
      if (!randomInt(count)) selected.set(disagree,{ left:prev.id,right:next.id,disagree })
    }
    return [true,false].flatMap(key=>{
      const item = selected.get(key)
      if (!item) return []
      const { left,right } = item
      let row = db.prepare('SELECT * FROM comparisons WHERE (a=? AND b=?) OR (b=? AND a=?)').get(left,right,right,left)
      if (!row) {
        const [a,b] = randomInt(2) ? [left,right] : [right,left]
        const id = randomUUID()
        db.prepare('INSERT INTO comparisons(id,a,b) VALUES(?,?,?)').run(id,a,b)
        row = {id,a,b}
      }
      const A = blind(load(String(row.a)).result!.findings), B = blind(load(String(row.b)).result!.findings)
      const facts = B.flatMap(f=>f.refs).map(r=>JSON.stringify(r))
      const shared = A.flatMap(f=>f.refs).filter(r=>facts.includes(JSON.stringify(r)))
      return [{ id:row.id, shared, A, B }]
    })
  }
  function prefer(id:string,choice:string,note:string) {
    if (!['A','B','tie','both-wrong','unknown'].includes(choice)) throw new Error('Invalid preference')
    if (!db.prepare('UPDATE comparisons SET choice=?, note=? WHERE id=? AND choice IS NULL').run(choice,note,id).changes)
      throw new Error('Unknown or completed comparison')
    return {id,choice,note}
  }
  return {sample,prefer}
}
