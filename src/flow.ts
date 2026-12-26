import { posix } from 'node:path'
import type { Source } from './snapshots.js'
import type { Site } from './symbols.js'
import { edits, type Hints } from './windows.js'

type File = {source:Source; sites:Site[]}
type Link = {file:File; site:Site}
type Match = {file:File; lines:number[]}

// A changed expression can affect its callers even when its name did not
// change. Look both ways from the innermost enclosing definition.
function frontier(matches:Match[]) {
  const links = new Map<string,Link>()
  const adjacent:Link[] = []
  function add(link:Link) {
    const {name,role,importOnly} = link.site
    if (!importOnly && name.length<=128 && !links.has(role+name)) links.set(role+name,link)
  }
  for (const {file,lines} of matches) {
    // Sites and anchors are in source order. Walk the nesting once, even
    // when an edit replaces thousands of definitions in a single file.
    const stack:Site[] = []
    const owners = new Set<Site>()
    const anchors = new Set(lines)
    let at=0
    for (const line of [...anchors].sort((a,b)=>a-b)) {
      while (at<file.sites.length && file.sites[at].line<=line) {
        const site = file.sites[at++]
        if (site.end) stack.push(site)
      }
      while (stack.length && stack.at(-1)!.end!<line) stack.pop()
      if (stack.length) owners.add(stack.at(-1)!)
    }
    for (const site of owners) add({file,site})
    let end=0
    for (const site of file.sites) {
      if (owners.has(site)) end=Math.max(end,site.end!)
      if (anchors.has(site.line)) add({file,site})
      else if (site.line<=end) adjacent.push({file,site})
    }
  }
  for (const link of adjacent) add(link)
  return links
}

const stem = (path:string)=>posix.basename(path,posix.extname(path))
function modules(file:File) {
  return new Set(file.sites.flatMap(p=>p.module ?? []))
}

// Bounded search over the fixed tree. Imports are ranking signals, never
// paths to open, proof of a call, or substitutes for the original windows.
export function flow(files:Map<string,File>, changed:Set<string>,
    search:(names:string[])=>string[], load:(path:string)=>void) {
  const hints:Hints[] = []
  let seeds:Match[] = []
  for (const path of changed) {
    const versions = ['before','after'].flatMap(side=>files.get(side+':'+path) ?? [])
    if (!versions.length) continue
    const changes = [...edits(versions.map(f=>f.source))]
    for (const file of versions.reverse()) {
      const lines = changes.filter(e=>e.source===file.source).map(e=>e.line)
      if (lines.length) seeds.push({file,lines})
    }
  }
  const visited = new Set<string>()
  let limited=false
  for (let hop=0;hop<2 && seeds.length;hop++) {
    const links = frontier(seeds)
    const names = [...new Set([...links.values()].map(l=>l.site.name))]
    if (names.length>32) limited=true
    if (!names.length) break
    const dependencies = new Map(seeds.map(m=>[m.file,modules(m.file)]))
    const imports = new Set([...dependencies.values()].flatMap(names=>[...names]))
    const dirs = new Set(seeds.map(m=>posix.dirname(m.file.source.path)))
    function priority(path:string) {
      return Number(imports.has(stem(path)))*2 + Number(dirs.has(posix.dirname(path)))
    }
    const candidates = search(names.slice(0,32)).filter(path=>!files.has('after:'+path))
    if (candidates.length>12) limited=true
    candidates.map(path=>({path,rank:priority(path)})).sort((a,b)=>b.rank-a.rank)
      .slice(0,12).forEach(({path})=>load(path))
    const matches = []
    for (const file of files.values()) {
      if (file.source.side!=='after') continue
      const imported = modules(file)
      const byLine = new Map<number,number>()
      for (const site of file.sites) {
        const link = links.get((site.role==='use'?'definition':'use')+site.name)
        if (!link || site.importOnly || file===link.file) continue
        const key = file.source.path+':'+site.line
        if (visited.has(key)) continue
        const direct = imported.has(stem(link.file.source.path)) || dependencies.get(link.file)?.has(stem(file.source.path))
        const rank = (direct ? 4 : 0) + (site.role==='use' ? 1 : 0)
        byLine.set(site.line,Math.max(rank,byLine.get(site.line) ?? 0))
      }
      const lines = [...byLine.keys()].sort((a,b)=>byLine.get(b)!-byLine.get(a)!)
      if (lines.length) matches.push({file,lines,rank:byLine.get(lines[0])!})
    }
    matches.sort((a,b)=>b.rank-a.rank)
    if (matches.length>12 || matches.some(m=>m.lines.length>3)) limited=true
    seeds = matches.slice(0,12).map(({file,lines})=>({file,lines:lines.slice(0,3)}))
    for (const {file,lines} of seeds) {
      for (const line of lines) visited.add(file.source.path+':'+line)
      hints.push(lines.map(line=>({source:file.source,line})))
    }
  }
  return {hints,limited}
}
