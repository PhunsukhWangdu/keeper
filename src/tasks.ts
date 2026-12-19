import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Git } from './git.js'
import type { Index } from './indexing.js'
import { excluded } from './content.js'

export function audit(git: Git, focus: string, base?: string, head = 'HEAD') {
  const range = base === undefined ? undefined : git.range(base,head)
  const end = range?.after ?? git.baseline(head)
  const revision = range ? range.before + '..' + end : end
  const commits: { id: string; paths: string[] }[] = []
  const counts = new Map<string,number>()
  if (end !== 'empty') {
    const log = git.git(['log','--root','--format=%x00%H','--name-only','--no-color','--no-relative',
      '--no-renames','--no-show-signature','-z',revision,'--'])
    for (const block of log.split('\0\0')) {
      if (!block) continue
      const [id, ...paths] = block.replace(/^\0/,'').replace('\0\n','\0').split('\0')
      const visible = paths.filter(p => p && !excluded(p))
      for (const path of visible) counts.set(path, (counts.get(path) ?? 0) + 1)
      commits.push({ id, paths: visible })
    }
  }
  const repeated = [...counts].filter(([,n])=>n>1).map(([path,count])=>({path,count})).sort((a,b)=>b.count-a.count)
  return { focus, from:range?.before ?? 'empty', end, commits, repeated,
    shallow:git.git(['rev-parse','--is-shallow-repository']).trim() === 'true',
    investigate:'按 focus 对照反复改动的入口。用 git show 对照各次决策，检查状态、重复修补、身份字段、历史扫描及兼容写入。次数只代表线索。' }
}

export function tasks(db: DatabaseSync, hash: (id:string, data:string)=>string) {
  db.exec('CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, base TEXT NOT NULL, intent TEXT NOT NULL)')
  // The opaque handle checks the binding against accidental row or project mix-ups.
  function handle(nonce: string, base: string, intent: string) {
    return nonce + '.' + hash(nonce, JSON.stringify([base,intent]))
  }
  function plan(git: Git, index: Index, intent?: string) {
    if (!intent?.trim()) throw new Error('Provide --intent')
    const { snapshot: base, files, gaps } = index.scan(git)
    const id = handle(randomUUID(),base,intent)
    const names = new Set(intent.toLowerCase().match(/[\p{L}\p{N}_]+/gu))
    const entries = files.flatMap(f=>f.points.filter(p=>p.role==='definition')
      .map(p=>({path:f.path, name:p.name, line:p.line, mentioned:names.has(p.name.toLowerCase())})))
      .sort((a,b)=>Number(b.mentioned)-Number(a.mentioned))
    db.prepare('INSERT INTO tasks VALUES(?,?,?)').run(id,base,intent)
    return {id, base, intent, entries, evidence:files.filter(f=>f.role!=='source').map(f=>[f.role,f.path]), gaps,
      protect:'对照上述定义的调用方、文档和测试。明确输入边界、状态与恢复、旧数据读取、新写入和不可改变的行为。名称匹配仅供定位。'}
  }
  function get(id:string) {
    const row = db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
    if (!row) throw new Error('Unknown task in this project')
    const base = String(row.base), intent = String(row.intent)
    if (handle(id.split('.')[0],base,intent) !== id) throw new Error('Task binding changed. Please plan again.')
    return {id,base,intent}
  }
  return {plan,get}
}
