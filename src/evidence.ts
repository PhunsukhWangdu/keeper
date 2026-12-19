import { repository } from './git.js'
import { language, sites, type Site } from './symbols.js'

type Side = 'before' | 'after'
type Source = { side: Side; path: string; text: string }
type Point = Omit<Source, 'text'> & Site

function excerpt(source: Source, from: number, maxLines: number) {
  const lines = source.text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const start = Math.max(1, Math.min(from, lines.length))
  const text = lines.slice(start - 1, start - 1 + maxLines).join('\n').slice(0, 4000)
  const end = start + text.split('\n').length - 1
  const clipped = start > 1 || end < lines.length || text.length < lines.join('\n').length
  return { ...source, start, end, text, clipped }
}

function excluded(path: string) {
  return /(^|\/)(node_modules|dist|build|vendor|\.venv|__pycache__|coverage)(\/|$)/i.test(path)
    || /(^|\/)(\.env(\..*)?|id_(rsa|ed25519)|credentials(\..*)?|.*\.(pem|key|p12|pfx|min\.js|map))$/i.test(path)
}

export function collect(cwd: string, base: string, head: string, contract?: string) {
  const git = repository(cwd)
  const range = git.range(base, head)
  const trees = { before: git.tree(range.before), after: git.tree(range.after) }
  const paths = new Set([...trees.before.keys(), ...trees.after.keys()])
  const changed = new Set([...paths].filter(path => {
    const a = trees.before.get(path), b = trees.after.get(path)
    return a?.oid !== b?.oid || a?.mode !== b?.mode
  }))
  const gaps = new Set<string>()
  function read(side: Side, path: string): Source | undefined {
    const entry = trees[side].get(path)
    if (!entry) return
    if (excluded(path)) {
      gaps.add(`${path}: excluded by path`)
      return
    }
    const { text, skip } = git.read(entry)
    if (text === undefined || /-----BEGIN [\w ]*PRIVATE KEY-----/.test(text)) {
      gaps.add(`${side} ${path}: ${skip ?? 'private key'}`)
      return
    }
    return { side, path, text }
  }

  function parseSites(source: Source) {
    const lang = language(source.path)
    if (!lang) {
      gaps.add(`${source.path}: text only, unsupported language`)
      return []
    }
    try {
      return sites(lang, source.text)
    } catch {
      gaps.add(`${source.side} ${source.path}: syntax analysis failed`)
      return []
    }
  }

  // A newly edited contract cannot redefine the basis for its own review.
  const basis = contract !== undefined && read('before', contract)
  if (contract !== undefined && !basis) throw new Error('Contract unavailable in merge base or excluded')
  const rules = basis ? excerpt(basis, 1, 80) : undefined
  if (rules?.clipped) gaps.add('Contract clipped')
  const seeds = new Map<string, Point>()
  const changes = []
  if (changed.size > 32) gaps.add('Only the first 32 changed paths inspected')
  for (const path of [...changed].slice(0, 32)) {
    const before = read('before', path), after = read('after', path)
    const old = before?.text.split('\n') ?? [], next = after?.text.split('\n') ?? []
    let first = 0
    while (first < old.length && old[first] === next[first]) first++
    const versions = []
    for (const source of [before, after]) {
      if (!source) continue
      const snippet = excerpt(source, first - 7, 60)
      if (snippet.clipped) gaps.add(`${source.side} ${path}: showing a window near first change`)
      versions.push(snippet)
      // Include removed calls and imports. A candidate may have dropped the only link.
      const points = parseSites(source).sort((a, b) =>
        Math.abs(a.line - first - 1) - Math.abs(b.line - first - 1))
      for (const point of points) {
        if (point.name.length > 128) {
          gaps.add('Skipped symbol longer than 128 characters')
          continue
        }
        const key = point.role + ':' + point.name
        const prior = seeds.get(key)
        if (!prior || (prior.importOnly && !point.importOnly)) {
          seeds.set(key, { side: source.side, path, ...point })
        }
      }
    }
    const kind = !trees.before.has(path) ? 'added' : !trees.after.has(path) ? 'deleted' : 'modified'
    changes.push({ path, kind, versions })
  }

  const names = [...new Set([...seeds.values()].map(p => p.name))]
  if (names.length > 64) gaps.add('Symbol search limited to 64 names')
  const candidates = git.search(range.after, names.slice(0, 64))
    .filter(path => !changed.has(path) && language(path) && !excluded(path))
  const trace = candidates.map((path, i) => ({ path, state: i < 48 ? 'skipped' : 'hit' }))
  const related = []
  if (candidates.length > 48) gaps.add('Only the first 48 matching source files parsed')
  for (const row of trace.slice(0, 48)) {
    const { path } = row
    const source = read('after', path)
    if (!source) continue
    row.state = 'read'
    const points = parseSites(source).sort((a, b) => Number(!!a.importOnly) - Number(!!b.importOnly))
    for (const point of points) {
      const opposite = point.role === 'definition' ? 'use' : 'definition'
      const via = seeds.get(opposite + ':' + point.name)
      if (!via) continue
      const snippet = excerpt(source, point.line - 2, 15)
      if (snippet.end < point.line || !snippet.text.includes(point.name)) {
        gaps.add(`${path}: match beyond excerpt`)
        continue
      }
      row.state = related.length < 12 ? 'packet' : 'clipped'
      related.push({ via, match: point, excerpt: snippet })
      break
    }
  }
  if (related.length > 12) gaps.add('Only the first 12 related files shown')
  const evidence = {
    stage: 'evidence-only', range, contract: rules, changedCount: changed.size, changes,
    trace, related: related.slice(0, 12), gaps: [...gaps],
    scope: 'Heuristic one-hop matches, one site per related file. Dynamic or aliased references may be missing. No verdict.',
  }
  // Keep the snapshot reader local. Only the evidence packet crosses the model boundary.
  return { evidence, read }
}
