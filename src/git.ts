import { realpathSync, existsSync, statSync } from 'node:fs'
import { resolve as absolute, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

export type Entry = { mode: string; oid: string; data?: { text?: string; skip?: string } }

export function repository(cwd: string) {
  cwd = realpathSync.native(cwd)
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }
  // A caller (including a hook) may be running in a different repository.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR',
    'GIT_LITERAL_PATHSPECS', 'GIT_GLOB_PATHSPECS', 'GIT_NOGLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key]

  function git(args: string[], allowNoMatch = false) {
    const result = spawnSync('git', ['-c', 'core.fsmonitor=false', '--no-pager', '--no-replace-objects', ...args], {
      cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 30_000,
    })
    if (result.error) throw result.error
    if (allowNoMatch && result.status === 1 && !result.stderr) return ''
    if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed`)
    return result.stdout
  }

  function resolve(ref: string) {
    if (!ref || ref.startsWith('-')) throw new Error('Expected a Git revision')
    const id = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim()
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) throw new Error('Invalid commit ID')
    return id
  }

  function range(baseRef: string, headRef: string) {
    const base = resolve(baseRef), head = resolve(headRef)
    const bases = git(['merge-base', '--all', base, head], true).trim()
    if (!bases || bases.includes('\n')) throw new Error('No unique merge base. Check history or shallow clone.')
    return { base, before: bases, after: head }
  }

  function tree(commit: string, file?: string) {
    const files = new Map<string, Entry>()
    if (commit === 'empty') return files
    const args = file === undefined ? ['ls-tree','--full-tree','-rz',commit]
      : ['--literal-pathspecs','ls-tree','--full-tree','-z',commit,'--',file]
    for (const line of git(args).split('\0')) {
      if (!line) continue
      const tab = line.indexOf('\t')
      const [mode, , oid] = line.slice(0, tab).split(' ')
      const path = line.slice(tab + 1)
      if (path.includes('\uFFFD')) throw new Error('Unsupported Git path encoding')
      files.set(path, { mode, oid })
    }
    return files
  }

  function search(commit: string, names: string[]) {
    if (commit === 'empty' || !names.length) return []
    // Ignore working-tree diff attributes. read() checks the actual blob for binary data.
    const matches = git(['grep', '--no-color', '-alzF', '--no-textconv', '--full-name',
      ...names.flatMap(name => ['-e', name]), commit, '--', ':/'], true)
    return matches.split('\0').filter(Boolean).map(value => value.slice(commit.length + 1))
  }

  function read(entry: Entry) {
    if (entry.data) return entry.data
    if (!entry.mode.startsWith('100')) return { skip: 'symlink or submodule' }
    if (Number(git(['cat-file', '-s', entry.oid])) > 128 * 1024) return { skip: 'over 128 KiB' }
    const text = git(['cat-file', 'blob', entry.oid])
    if (text.includes('\0') || text.includes('\uFFFD')) return { skip: 'binary or invalid UTF-8' }
    return { text }
  }

  function project() {
    const path = (option: string) => realpathSync.native(absolute(cwd, git(['rev-parse', option]).slice(0, -1)))
    const root = path('--show-toplevel'), common = path('--git-common-dir')
    const { dev, ino, birthtimeNs } = statSync(common, { bigint: true })
    const identity = JSON.stringify([common, String(dev), String(ino), String(birthtimeNs)])
    const roots = git(['worktree', 'list', '--porcelain', '-z']).split('\0')
      .filter(s => s.startsWith('worktree ')).map(s => s.slice(9)).filter(p => existsSync(p))
      .map(p => realpathSync.native(p))
    function physical(path: string) {
      const { dev, ino } = statSync(path, { bigint: true })
      return dev + ':' + ino
    }
    // With a separate git dir the main checkout need not appear in worktree list.
    function containsStorage(home: string) {
      const protectedDirs = new Set([root, common, ...roots].map(physical))
      let dir = home
      while (!existsSync(dir)) dir = dirname(dir)
      dir = realpathSync.native(dir)
      for (;;) {
        if (protectedDirs.has(physical(dir))) return true
        const marker = join(dir, '.git')
        const info = statSync(marker, { throwIfNoEntry: false })
        if (info?.isFile()) {
          const path = git(['rev-parse', '--resolve-git-dir', marker]).slice(0, -1)
          let metadata = realpathSync.native(path)
          while (dirname(metadata) !== metadata) {
            if (physical(metadata) === physical(common)) return true
            metadata = dirname(metadata)
          }
        }
        if (dirname(dir) === dir) return false
        dir = dirname(dir)
      }
    }
    return { root, common, identity, containsStorage }
  }

  function baseline(ref: string) {
    if (ref === 'HEAD' && !git(['rev-parse', '--quiet', '--verify', 'HEAD'], true)) {
      const branch = git(['symbolic-ref', 'HEAD']).trim()
      if (!git(['for-each-ref', '--format=%(refname)', branch]).trim()) return 'empty'
    }
    return resolve(ref)
  }
  return { range, tree, search, read, project, baseline, git }
}

export type Git = ReturnType<typeof repository>
