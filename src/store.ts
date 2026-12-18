import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { repository } from './git.js'
import type { Feedback, Request, Result } from './review.js'

export function openStore(repo: string) {
  const { root, common } = repository(repo).project()
  const home = resolve(process.env.KEEPER_HOME || join(homedir(), '.keeper'))
  let ancestor = home
  while (!existsSync(ancestor)) ancestor = dirname(ancestor)
  const target = resolve(realpathSync(ancestor), relative(ancestor, home))
  if ([root, common].some(dir => target === dir || target.startsWith(dir + sep))) {
    throw new Error('Keep KEEPER_HOME outside the reviewed project')
  }
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const project = createHash('sha256').update(common).digest('hex')
  const db = new DatabaseSync(join(home, project + '.sqlite'))
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, request TEXT NOT NULL, result TEXT);
    CREATE TABLE IF NOT EXISTS feedback(run TEXT REFERENCES runs(id), entry TEXT NOT NULL);`)

  function load(id: string) {
    const row = db.prepare('SELECT request, result FROM runs WHERE id=?').get(id)
    if (!row) throw new Error('Unknown run for this project')
    const request: Request = JSON.parse(String(row.request))
    const result: Result | null = row.result ? JSON.parse(String(row.result)) : null
    const feedback: Feedback[] = db.prepare('SELECT entry FROM feedback WHERE run=? ORDER BY rowid')
      .all(id).map(r => JSON.parse(String(r.entry)))
    return { request, result, feedback }
  }

  function save(request: Request) {
    db.prepare('INSERT INTO runs(id,request) VALUES(?,?)').run(request.id, JSON.stringify(request))
  }

  function finish(result: Result) {
    if (!result.bound) throw new Error('Unbound answer')
    const saved = db.prepare('UPDATE runs SET result=? WHERE id=? AND result IS NULL').run(JSON.stringify(result), result.requestId)
    if (!saved.changes) throw new Error('Already answered. Replay to start a fresh run.')
  }

  function add(id: string, entry: Feedback) {
    db.prepare('INSERT INTO feedback(run,entry) VALUES(?,?)').run(id, JSON.stringify(entry))
  }

  function list() {
    return db.prepare(`SELECT id, request ->> '$.createdAt' AS createdAt, request ->> '$.mode' AS mode,
      request ->> '$.evidence.range.after' AS head, coalesce(result ->> '$.status','pending') AS status
      FROM runs ORDER BY rowid DESC`).all()
  }
  return { load, save, finish, add, list, close: () => db.close() }
}

export type Run = ReturnType<ReturnType<typeof openStore>['load']>
