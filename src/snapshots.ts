import { excluded, readable } from './content.js'
import type { Git, Entry } from './git.js'
import type { Local } from './local.js'

export type Side = 'before' | 'after'
export type Source = { side: Side; path: string; text: string }
type Tree = Map<string,Entry>

// Resolve a path against the fixed pair. Only a full evidence search needs
// the complete file listing. A local deletion must shadow the base entry.
export function snapshots(git:Git, range:{before:string; after:string}, local?:Local) {
  const gaps = new Set<string>()
  const delta = new Map(local?.delta)
  let trees:Record<Side,Tree> | undefined

  function list() {
    if (trees) return trees
    const before = git.tree(range.before)
    const after = local ? new Map(before) : git.tree(range.after)
    for (const [path,entry] of delta) {
      if (entry) after.set(path,entry)
      else after.delete(path)
    }
    return trees = {before,after}
  }

  function lookup(side:Side,path:string) {
    if (trees) return trees[side].get(path)
    if (side==='after' && delta.has(path)) return delta.get(path)
    return git.tree(local ? range.before : range[side],path).get(path)
  }

  function read(side: Side, path: string): Source | undefined {
    const entry = lookup(side,path)
    if (!entry) return
    if (excluded(path)) {
      gaps.add(`${path}: excluded by path`)
      return
    }
    const { text, skip } = readable(path, git.read(entry))
    if (text === undefined) {
      gaps.add(`${side} ${path}: ${skip ?? 'private key'}`)
      return
    }
    return { side, path, text }
  }

  return {list,read,gaps}
}
