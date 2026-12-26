import { createHash } from 'node:crypto'
import { excluded, readable } from './content.js'
import { language, sites, type Site } from './symbols.js'
import type { Git } from './git.js'
import type { DatabaseSync } from 'node:sqlite'

// Cache syntax only. Paths and reverse references are views of the selected tree.
export function indexer(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS syntax(key TEXT PRIMARY KEY, body TEXT, digest TEXT)')
  const lookup = db.prepare('SELECT body, digest FROM syntax WHERE key=?')
  const save = db.prepare('INSERT OR REPLACE INTO syntax VALUES(?,?,?)')
  let parsed = 0
  function parse(lang: string, oid: string, read: () => string, detail=false): Site[] {
    const key = JSON.stringify([detail ? 3 : 1, lang, oid])
    const digest = (body: string) => createHash('sha256').update(key).update(body).digest('hex')
    const row = lookup.get(key)
    if (row && digest(String(row.body)) === row.digest) return JSON.parse(String(row.body))
    const points = sites(lang, read(), detail)
    parsed++
    const body = JSON.stringify(points)
    save.run(key, body, digest(body))
    return points
  }
  function scan(git: Git, head = 'HEAD') {
    const snapshot = git.baseline(head)
    const files = []
    const gaps = []
    for (const [path, entry] of git.tree(snapshot)) {
      if (excluded(path)) continue
      if (!entry.mode.startsWith('100')) {
        gaps.push({ path, reason:'symlink or submodule' })
        continue
      }
      const lang = language(path)
      const role = /(^|\/)(tests?|spec)([./_]|$)|[._](test|spec)\./i.test(path) ? 'test'
        : /(^|\/)(package(-lock)?\.json|pyproject\.toml|requirements.*\.txt|go\.mod|Cargo\.toml|pom\.xml|.*\.lock|pnpm-lock\.yaml)$/i.test(path)
          ? 'dependencies' : /\.(md|rst|txt)$/i.test(path) ? 'document' : 'source'
      try {
        const points = lang ? parse(lang, entry.oid, () => {
          const { text, skip } = readable(path, git.read(entry))
          if (text === undefined) throw new Error(skip)
          return text
        }) : []
        files.push({ path, role, language: lang, points })
      } catch (error) {
        gaps.push({ path, reason: String(error) })
      }
    }
    return { snapshot, parsed, files, gaps }
  }
  return { parse, scan }
}

export type Index = ReturnType<typeof indexer>
