import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Entry, Git } from './git.js'
import { excluded, readable } from './content.js'

export type Local = {
  kind: 'staged' | 'worktree'
  base: string
  delta: [string, Entry | null][]
  omitted: string[]
  included: string[]
}

export function snapshotId(local: Local) {
  return local.kind + '-' + createHash('sha256').update(JSON.stringify(local)).digest('hex')
}

function disk(root: string, path: string, algorithm: string): Entry | undefined {
  const file = join(root, path)
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  // Git uses the owner's execute bit for regular files. A link has its
  // own mode, independent of the access permissions of its target.
  const mode = stat.isSymbolicLink() ? '120000' : !stat.isFile() ? 'unknown'
    : stat.mode & 0o100 ? '100755' : '100644'
  const skip = (reason: string) => ({ mode, oid: 'unknown', data: { skip: reason } })
  if (!stat.isFile() || realpathSync.native(file) !== file) return skip('non-regular or indirect path')
  if (excluded(path)) return skip('excluded by path')
  if (stat.size > 128 * 1024) return skip('over 128 KiB')
  const bytes = readFileSync(file)
  const oid = createHash(algorithm).update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
  const text = bytes.toString()
  const data = text.includes('\0') || text.includes('\uFFFD') ? { skip: 'binary or invalid UTF-8' } : { text }
  return { mode, oid, data: readable(path, data) }
}

export function capture(git: Git, kind: Local['kind'], ref: string, include: string[], initial = false): Local {
  const base = initial ? 'empty' : git.baseline(ref)
  const before = git.tree(base)
  const files = new Map<string, Entry>()
  for (const line of git.git(['ls-files', '-z', '--full-name', '--stage', '--', ':/']).split('\0').filter(Boolean)) {
    const tab = line.indexOf('\t')
    const [mode, oid, stage] = line.slice(0, tab).split(' ')
    if (stage !== '0' || line.includes('\uFFFD')) throw new Error('Unmerged index or unsupported filename')
    files.set(line.slice(tab + 1), { mode, oid })
  }
  const omitted = new Set<string>()
  // An intent-to-add entry also has the empty blob ID. Git distinguishes it from a staged empty file.
  const statuses = git.git(['diff', '--cached', '--no-relative', '--name-status', '-z', '--no-renames', '--no-ext-diff',
    '--ita-invisible-in-index', '--diff-filter=AD', '--', ':/']).split('\0')
  const staged = new Map<string, string>()
  for (let i = 0; i + 1 < statuses.length; i += 2) staged.set(statuses[i+1], statuses[i])
  const current = ref === 'HEAD' ? before : git.tree(git.baseline('HEAD'))
  for (const path of files.keys()) {
    if (current.has(path)) {
      if (kind === 'staged' && staged.get(path) === 'D') files.delete(path)
    } else if (staged.get(path) !== 'A') {
      files.delete(path)
      if (kind === 'worktree') omitted.add(path)
    }
  }
  if (kind === 'worktree') {
    const { root } = git.project()
    const algorithm = git.git(['rev-parse','--show-object-format']).trim()
    for (const path of git.git(['ls-files','-z','--full-name','--others','--exclude-standard','--',':/']).split('\0')) {
      if (path) omitted.add(path)
    }
    for (const path of include) {
      if (!omitted.delete(path) || excluded(path)) throw new Error('Expected an eligible untracked file: ' + path)
      files.set(path, { mode: '', oid: '' })
    }
    for (const path of files.keys()) {
      const entry = disk(root, path, algorithm)
      if (entry) files.set(path, entry)
      else files.delete(path)
    }
  }
  const delta: Local['delta'] = []
  for (const path of new Set([...before.keys(), ...files.keys()])) {
    const a = before.get(path), b = files.get(path)
    if (a?.oid === b?.oid && a?.mode === b?.mode) continue
    if (b && !b.data) b.data = excluded(path) ? { skip: 'excluded by path' } : readable(path, git.read(b))
    delta.push([path, b ?? null])
  }
  return { base, kind, delta, omitted: [...omitted],
    included: [...files.keys()].filter(path => !before.has(path)) }
}
