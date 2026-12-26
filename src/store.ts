import { createHash } from 'node:crypto'
import { mkdirSync, openSync, closeSync, constants, fstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { snapshotId, type Local } from './local.js'
import type { probe } from './probe.js'
import { preferences } from './preferences.js'
import { tasks } from './tasks.js'
import { indexer } from './indexing.js'
import { repository } from './git.js'
import { needsChain } from './review.js'
import { claimTicket, support, type Assessment, type AssessmentRow } from './assessment.js'
import type { Feedback, Request, Result } from './review.js'

class DamagedRecord extends Error {}

export type Run = { request:Request; result:Result|null }
type Stored<T> = T | {state:'damaged'}
export type FeedbackRow = Stored<Feedback>

// Look up both the run and the ticket inside the signed-off opinion. A
// misfiled objection must stay discoverable without scanning every review.
const ticketKey = "CASE WHEN json_valid(data) THEN json_extract(data,'$.ticket') END"

export function openStore(repo: string) {
  const { containsStorage, identity } = repository(repo).project()
  const home = resolve(process.env.KEEPER_HOME || join(homedir(), '.keeper'))
  if (containsStorage(home)) {
    throw new Error('Keep KEEPER_HOME outside the reviewed project')
  }
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const project = createHash('sha256').update(identity).digest('hex')
  const file = join(home, project + '.sqlite')
  const fd = openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600)
  try {
    const stat = fstatSync(fd)
    if (stat.nlink !== 1 || !stat.isFile()) throw new Error('Unsafe database path')
  } finally { closeSync(fd) }
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, request TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT, resultHash TEXT);
    CREATE TABLE IF NOT EXISTS experiments(seq INTEGER PRIMARY KEY, data TEXT NOT NULL, fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS assessments(run TEXT REFERENCES runs(id), finding TEXT NOT NULL,
      data TEXT NOT NULL, fingerprint TEXT NOT NULL, UNIQUE(run,fingerprint));
    CREATE INDEX IF NOT EXISTS assessments_by_ticket ON assessments(${ticketKey});
    CREATE TABLE IF NOT EXISTS observations(run TEXT REFERENCES runs(id), data TEXT NOT NULL, fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback(run TEXT REFERENCES runs(id), entry TEXT NOT NULL, fingerprint TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS feedback_by_run ON feedback(run);`)

  function hash(id: string, data: string) {
    return createHash('sha256').update(JSON.stringify([project, id, data])).digest('hex')
  }

  function record(id: string, row: Record<string, unknown>) {
    const request: Request = JSON.parse(String(row.request))
    const result: Result | null = row.result === null ? null : JSON.parse(String(row.result))
    if (hash(id, String(row.request)) !== row.fingerprint || request?.id !== id ||
        (row.result !== null && (result?.requestId !== id || !result.bound ||
          hash(id, String(row.result)) !== row.resultHash)) || (row.result === null && row.resultHash !== null)) {
      throw new DamagedRecord('Damaged review record')
    }
    return { request, result }
  }

  function load(id: string) {
    const row = db.prepare('SELECT * FROM runs WHERE id=?').get(id)
    if (!row) throw new Error('Unknown run for this project')
    return record(id, row)
  }

  function readEntry<T>(id:string, raw:unknown, fingerprint:unknown):Stored<T> {
    const data = String(raw)
    if (hash(id,data)!==fingerprint) return {state:'damaged'}
    return JSON.parse(data) as T
  }

  // Feedback is append-only evidence, not part of the immutable answer.
  function feedback(id:string) {
    return db.prepare('SELECT entry,fingerprint FROM feedback WHERE run=? ORDER BY rowid')
      .all(id).map(row=>readEntry<Feedback>(id,row.entry,row.fingerprint))
  }

  function assess(id:string, entry:Assessment) {
    const data=JSON.stringify(entry)
    db.prepare('INSERT INTO assessments VALUES(?,?,?,?) ON CONFLICT(run,fingerprint) DO NOTHING')
      .run(id,entry.finding,data,hash('assessment:'+id+':'+entry.finding,data))
  }

  function assessments({request,result}:Run):AssessmentRow[] {
    const tickets=new Map(result?.findings.map(f=>[claimTicket(request,f),f.id]))
    const rows=db.prepare(`SELECT * FROM assessments WHERE run=?
      OR ${ticketKey} IN (SELECT value FROM json_each(?)) ORDER BY rowid`)
      .all(request.id,JSON.stringify([...tickets.keys()]))
    return rows.map(row=>{
      const finding=String(row.finding)
      const entry=readEntry<Assessment>('assessment:'+request.id+':'+finding,row.data,row.fingerprint)
      if (row.run!==request.id || 'state' in entry ||
          entry.finding!==finding || tickets.get(entry.ticket)!==finding) return {finding,state:'damaged'}
      return entry
    })
  }

  // A bound answer is immutable. A pending read must not acquire feedback
  // from an answer that arrived after that read.
  function withFeedback(run:Run) {
    const {id,citation}=run.request
    const findings=run.result?.findings ?? []
    // Read objections and assessments at the same instant. Never hold this
    // transaction while an external reviewer or the model is responding.
    db.exec('BEGIN')
    try {
      const notes=run.result?.bound ? feedback(id) : []
      const records=findings.length ? assessments(run) : []
      const verification=citation==='id' || needsChain(run.request.evidence) || records.length ? support(findings,records,notes) : undefined
      return {...run,feedback:notes,verification}
    } finally { db.exec('COMMIT') }
  }

  function snapshot(request: Request): Local | undefined {
    if (!request.evidence.local) return
    const id = request.evidence.range.after
    const row = db.prepare('SELECT data FROM snapshots WHERE id=?').get(id)
    if (!row) throw new Error('Local snapshot missing')
    const data = JSON.parse(String(row.data))
    if (snapshotId(data) !== id) throw new Error('Local snapshot damaged')
    return data
  }

  function save(request: Request, local?: Local) {
    const data = JSON.stringify(request)
    db.exec('BEGIN IMMEDIATE')
    try {
      if (local) {
        const id = snapshotId(local)
        if (id !== request.evidence.range.after) throw new Error('Snapshot mismatch')
        db.prepare(`INSERT INTO snapshots VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data
          WHERE snapshots.data<>excluded.data`).run(id, JSON.stringify(local))
      }
      db.prepare('INSERT INTO runs(id,request,fingerprint) VALUES(?,?,?)').run(request.id, data, hash(request.id, data))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function finish(request: Request, result: Result) {
    if (!result.bound || result.requestId !== request.id) throw new Error('Unbound answer')
    const data = JSON.stringify(result)
    const saved = db.prepare('UPDATE runs SET result=?,resultHash=? WHERE id=? AND request=? AND result IS NULL')
      .run(data, hash(request.id, data), request.id, JSON.stringify(request))
    if (!saved.changes) throw new Error('Already answered. Replay to start a fresh run.')
  }

  function add(id: string, entry: Feedback) {
    const data = JSON.stringify(entry)
    db.prepare('INSERT INTO feedback(run,entry,fingerprint) VALUES(?,?,?)').run(id, data, hash(id, data))
  }

  function observe(id:string, value:ReturnType<typeof probe>) {
    const data = JSON.stringify(value)
    db.prepare('INSERT INTO observations VALUES(?,?,?)').run(id,data,hash(id,data))
  }

  function observations(id:string) {
    return db.prepare('SELECT data,fingerprint FROM observations WHERE run=? ORDER BY rowid')
      .all(id).map(row=>readEntry<ReturnType<typeof probe>>(id,row.data,row.fingerprint))
  }

  function* answered() {
    for (const row of db.prepare('SELECT * FROM runs WHERE result IS NOT NULL ORDER BY rowid').iterate()) {
      try { yield record(String(row.id), row) } catch (error) {
        if (!(error instanceof DamagedRecord || error instanceof SyntaxError)) throw error
        yield undefined
      }
    }
  }

  function list() {
    return db.prepare('SELECT * FROM runs ORDER BY rowid DESC').all().map(row => {
      const id = String(row.id)
      try {
        const { request: { createdAt, mode, evidence }, result } = record(id, row)
        return { id, createdAt, mode, head: evidence.range.after, status: result?.status ?? 'pending' }
      } catch { return { id, status: 'damaged' } }
    })
  }
  // An append-only project log. A concurrent decision invalidates the writer's previous view.
  function experiments() {
    const events = db.prepare('SELECT * FROM experiments ORDER BY seq').all().map((row,i)=>{
      if (row.seq !== i+1 || hash('experiment:'+row.seq,String(row.data)) !== row.fingerprint)
        throw new DamagedRecord('Damaged experiment log')
      return JSON.parse(String(row.data))
    })
    function append(value:unknown) {
      const data = JSON.stringify(value), seq = events.length+1
      db.prepare('INSERT INTO experiments VALUES(?,?,?)').run(seq,data,hash('experiment:'+seq,data))
    }
    return {events,append}
  }
  return { experiments, assess, observe, observations, tasks: tasks(db, hash), withFeedback, preferences: preferences(db, hash, {load,answered}), snapshot, index: indexer(db), load, save, finish, add, list, close: () => db.close() }
}

export type Report = ReturnType<ReturnType<typeof openStore>['withFeedback']>
