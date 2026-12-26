import { citations, type CitationMode } from './citations.js'
import { identifiers } from './identifiers.js'
import { flow } from './flow.js'
import { coverageOf, edits, extend, type Hints, type Window } from './windows.js'
import { excluded } from './content.js'
import { snapshots, type Source } from './snapshots.js'
import { snapshotId, type Local } from './local.js'
import type { Index } from './indexing.js'
import type { audit } from './tasks.js'
import { checks, lesson, signals, type Change } from './checks.js'
import { repository } from './git.js'
import { language, sites, type Site } from './symbols.js'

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

export type Scope = { lesson?:string; method?:'context'|'edits'|'numbered'|'flow'; follow?:boolean; goals?:string[]; revisit?:{source?:string; questions:string[]}; strategy?: Change[]; intent?: string; disabled?: string[]; task?: string; history?: ReturnType<typeof audit> }

export function collect(cwd: string, base: string, head: string, contract?: string,
    scope: Scope = {}, local?: Local, {index,citation}:{index?:Index;citation?:CitationMode}={}) {
  const focus = scope.lesson===undefined ? undefined : lesson(scope.lesson)
  const followLinks = focus?.trace && !scope.disabled?.includes(focus.check)
  const git = repository(cwd)
  const range = local ? { base: local.base, before: local.base, after: snapshotId(local) } : scope.task && base === 'empty'
    ? {base, before:base, after:git.baseline(head)} : git.range(base, head)
  const {list, read:load, gaps} = snapshots(git,range,local)
  // Snapshot reads recur during window rendering, lookup and verification.
  // Cache complete sources within this collection only. Failed reads still
  // contribute gaps at the point where they are observed.
  const sources=new Map<string,Source>()
  function read(side:Source['side'],path:string) {
    const key=side+':'+path
    if (sources.has(key)) return sources.get(key)
    const source=load(side,path)
    if (source) sources.set(key,source)
    return source
  }
  const trees = list()
  const paths = new Set([...trees.before.keys(), ...trees.after.keys()])
  const changed = new Set([...paths].filter(path => {
    const a = trees.before.get(path), b = trees.after.get(path)
    if (a && b?.oid === 'unknown') {
      gaps.add(path + ': change unknown, ' + b.data?.skip)
      return false
    }
    return a?.oid !== b?.oid || a?.mode !== b?.mode
  }))
  const files = scope.method==='flow' ? new Map<string,{source:Source;sites:Site[]}>() : undefined
  function parseSites(source: Source) {
    const lang = language(source.path)
    if (!lang) {
      gaps.add(`${source.path}: text only, unsupported language`)
      return []
    }
    try {
      const entry = trees[source.side].get(source.path)!
      const points = index ? index.parse(lang,entry.oid,()=>source.text,!!files) : sites(lang,source.text,!!files)
      if (!files) return points
      files.set(source.side+':'+source.path,{source,sites:points})
      return points.map(({end,module,...site})=>site)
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
  const hints:Hints[] = []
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
    if (scope.method && versions.some(v=>v.clipped)) hints.push(edits([before,after].filter((s):s is Source=>!!s)))
    const kind = !trees.before.has(path) ? 'added' : !trees.after.has(path) ? 'deleted' : 'modified'
    const from = trees.before.get(path)?.mode ?? null
    const to = trees.after.get(path)?.mode ?? null
    const modes = from===to ? undefined : {before:from,after:to}
    changes.push({path,kind,versions,modes})
  }

  // The second pass has its own allowance. It cannot evict an original
  // excerpt, even when the source file contains many unrelated symbols.
  const trace: {path:string;state:string;reason?:string}[] = []
  const related: {via:Point;match:Site;excerpt:ReturnType<typeof excerpt>}[] = []
  const next = new Map<string,Point>()
  function search(frontier:Map<string,Point>, second:boolean) {
    const names = [...new Set([...frontier.values()].map(p=>p.name))]
    const [symbols, files, limit] = second ? [24,16,4] : [64,48,12]
    const prefix = second ? 'Second hop: ' : ''
    if (names.length>symbols) gaps.add(prefix+'Symbol search limited to '+symbols+' names')
    const shown = new Set(related.map(r=>r.excerpt.path))
    const candidates = git.search(local ? range.before : range.after,names.slice(0,symbols))
      .filter(path=>!changed.has(path) && !shown.has(path) && language(path) && !excluded(path))
    if (candidates.length>files) gaps.add(prefix+'Only the first '+files+' matching source files parsed')
    let matches = 0
    for (const [i,path] of candidates.entries()) {
      const row = {path,state:i<files ? 'skipped' : 'hit'}
      trace.push(row)
      if (i>=files) continue
      const source = read('after',path)
      if (!source) continue
      row.state='read'
      const points = parseSites(source).sort((a,b)=>Number(!!a.importOnly)-Number(!!b.importOnly))
      function opposite(p:Site) {
        return frontier.get((p.role==='definition'?'use:':'definition:')+p.name)
      }
      for (const point of points) {
        const via = opposite(point)
        if (!via) continue
        const snippet = excerpt(source,point.line-2,15)
        const lines = snippet.text.split('\n')
        const visible = (p:Site)=>lines[p.line-snippet.start]?.includes(p.name)
        if (!visible(point)) {
          gaps.add(path+': match beyond excerpt')
          continue
        }
        row.state = ++matches<=limit ? 'packet' : 'clipped'
        if (row.state==='clipped') break
        related.push({via,match:point,excerpt:snippet})
        if (!second && scope.method==='context' && snippet.clipped) {
          hints.push(points.filter(p=>!p.importOnly && opposite(p)).map(p=>({source,line:p.line})))
        }
        if (!second && followLinks) {
          for (const p of points) {
            if (p.importOnly || !visible(p)) continue
            if (p.name.length>128) { gaps.add('Skipped symbol longer than 128 characters'); continue }
            const key = p.role+':'+p.name
            if (!next.has(key)) next.set(key,{side:source.side,path,...p})
          }
        }
        break
      }
    }
    if (matches>limit) gaps.add(prefix+'Only the first '+limit+' related files shown')
  }
  search(seeds,false)
  const packet = {changes,related}
  // Layer the optional searches. A new pass may spend savings from the
  // description of a link, never the space of an earlier code window.
  // The budget and the prompt must pay the same price for each line.
  const catalog=citations(read)
  const decorate=citation==='id' ? (rows:Window[])=>identifiers(range,catalog.index(rows)) : undefined
  const edited = scope.method ? extend(packet,hints,scope.method==='numbered',undefined,decorate) : undefined
  const omitted:Window[] = []
  const budgetGap = 'Flow budget exhausted'
  function supplement() {
    if (!files) return edited
    const links = flow(files, changed, names=>git.search(local ? range.before : range.after,names)
      .filter(path=>!changed.has(path) && language(path) && !excluded(path)), path=>{
        const start = gaps.size
        const source = read('after',path)
        if (source) parseSites(source)
        // Retain full diagnostics locally. One short notice covers these
        // additional reads in the byte-bounded model packet.
        const reasons = [...gaps].slice(start)
        for (const reason of reasons) gaps.delete(reason)
        trace.push({path,state:source?'read':'skipped',reason:reasons.join(', ') || undefined})
    })
    const extra = extend({...packet,extra:edited},links.hints,false,omitted,decorate)
    // Keep diagnostics in search order. A later pass can resolve a gap.
    if (omitted.length) gaps.add(budgetGap)
    if (links.limited || trace.some(r=>r.reason)) gaps.add('Flow incomplete')
    return extra
  }
  const extra = supplement()
  if (next.size) search(next,true)
  let partial = related.some(r=>r.excerpt.clipped)
  if (files) {
    const covered = coverageOf({...packet,extra})
    if (omitted.every(w=>covered(w,w.start))) gaps.delete(budgetGap)
    const clipped = [...related.map(r=>r.excerpt),...(extra ?? [])].filter(w=>w.clipped)
    partial = [...new Set(clipped.map(w=>w.side+':'+w.path))].some(key=>{
      const file = files.get(key)
      return !file || !covered(file.source)
    })
  }
  const evidence = {
    scopeInput: scope, checks: checks(signals(changes), scope.disabled ?? [], scope.strategy, focus),
    local: local && { kind: local.kind, included: local.included, omitted: local.omitted, initial: range.before === 'empty' },
    stage: 'evidence-only', range, contract: rules, changedCount: changed.size, changes,
    trace, related, gaps: [...gaps],
    extra,
    scope: files ? 'Up to two hops. Links are clues.' : followLinks ? 'Up to two heuristic name matches from changes. Verify the actual call path and exceptions. No verdict.' : 'Heuristic one-hop matches, one site per related file. Dynamic or aliased references may be missing. No verdict.',
  }
  // Keep the snapshot reader local. Only the evidence packet crosses the model boundary.
  function* pathsBySide() {
    for (const side of ['before','after'] as const)
      for (const path of trees[side].keys()) yield {side,path}
  }
  return { evidence, read, partial, paths:pathsBySide }
}
