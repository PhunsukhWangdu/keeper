import { diff } from 'node:util'
import type { Side, Source } from './snapshots.js'

export type Window = Source & { start:number; end:number; clipped:boolean }

const excerptChars=4000

export function excerpt(source: Source, from: number, maxLines: number) {
  const lines = source.text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const start = Math.max(1, Math.min(from, lines.length))
  const text = lines.slice(start - 1, start - 1 + maxLines).join('\n').slice(0, excerptChars)
  const end = start + text.split('\n').length - 1
  const clipped = start > 1 || end < lines.length || text.length < lines.join('\n').length
  return { ...source, start, end, text, clipped }
}

// A line budget leaves the final line intact. Only a character cut can
// turn the prefix of an unseen statement into a blank-looking line.
export function mayEndMidLine(window:Window) {
  return window.clipped && window.text.length===excerptChars
}

type Change = {path:string; kind:string; modes?:unknown; versions:Window[]}
type Link = {via:unknown; match:unknown; excerpt:Window}
type Packet = { changes:Change[]; related:Link[]; extra?:Window[] }

export function windows(packet:Packet & {contract?:Window}) {
  return [...packet.changes.flatMap(c=>c.versions),...packet.related.map(r=>r.excerpt),
    ...(packet.extra ?? []),...(packet.contract ? [packet.contract] : [])]
}

const size = (data:unknown) => Buffer.byteLength(JSON.stringify(data))

// Share only exact whole lines. A clipped last line may be a prefix, so keep
// it on its own side. Each block names the starting line on every visible side.
export type Block = {before?:number; after?:number; text:string; path?:string}

function blocks(versions:Window[]):Block[] {
  const plain = versions.map(v=>({[v.side]:v.start,text:v.text}))
  if (versions.length!==2) return plain
  const [a,b] = versions
  const left = a.text.split('\n'), right = b.text.split('\n')
  if (left.length===1 || right.length===1) return plain
  const paired = []
  // Bound the native diff to the small original excerpts. Keep short matches
  // inside their surrounding block when sharing costs more than repeating.
  let i=0, j=0, x=0, y=0
  function flush() {
    if (x<i) paired.push({before:a.start+x,text:left.slice(x,i).join('\n')})
    if (y<j) paired.push({after:b.start+y,text:right.slice(y,j).join('\n')})
  }
  const ops = diff(right.slice(0,-1),left.slice(0,-1))
  for (let p=0;p<ops.length;) {
    const op = ops[p][0]
    if (op!==0) {
      if (op===1) j++
      else i++
      p++
      continue
    }
    let count=1
    while (ops[p+count]?.[0]===0) count++
    const text=left.slice(i,i+count).join('\n')
    if (size(text)>size({before:a.start+i,after:b.start+j,text:''})) {
      flush()
      paired.push({before:a.start+i,after:b.start+j,text})
      x=i+count
      y=j+count
    }
    i+=count
    j+=count
    p+=count
  }
  i=left.length
  j=right.length
  flush()
  return size(paired)<size(plain) ? paired : plain
}

function block({side,path,start,text}:Window) { return {path,[side]:start,text} }

function numbered({before,after,path,text}:Block) {
  const key = before && after ? 'before/after' : before ? 'before' : 'after'
  const starts = [before,after].filter((v): v is number=>v!==undefined)
  return {path,[key]:text.split('\n').map((r,i)=>starts.map(n=>n+i).join('/')+' '+r).join('\n')}
}

// Use the very same segmentation for all rendered protocols. Shared
// before/after text can have a different address on each side.
type Decorator = {annotate:(b:Block,path:string)=>Block; excerpt:(w:Window)=>Window}

export function plain({changes,related}:Packet,labels?:Decorator) {
  if (!labels) return {changes,related}
  return {
    changes:changes.map(c=>({...c,versions:c.versions.map(labels.excerpt)})),
    related:related.map(r=>({...r,excerpt:labels.excerpt(r.excerpt)})),
  }
}

export function compact({changes,related,extra}:Packet, labels=false, flow=false,
    annotate?:Decorator['annotate']) {
  const render = (b:Block,path:string)=>annotate ? annotate(b,path) : labels ? numbered(b) : b
  const excerpt=(v:Window)=>render(block(v),v.path)
  return {
    changes:changes.map(({path,kind,modes,versions})=>({path,kind,modes,blocks:blocks(versions).map(b=>render(b,path))})),
    related:related.map(({via,match,excerpt:v})=>flow ? {excerpt:excerpt(v)} : {via,match,excerpt:excerpt(v)}),
    extra:extra?.map(excerpt),
    lines:annotate ? '同一行有两个编号时，斜线左为 before，右为 after。'
      : labels ? '每行开头是行号，before/after 列出两侧行号。quote 只复制行号后的原文。'
      : '块中 before、after 数字各为该侧起始行。两者都有则原文相同。',
  }
}

// A new adjacent pair also catches the join left by a deletion. This is a
// search hint, not an edit script. Repeated or moved text can be missed.
export function* edits(sources:Source[]) {
  const lines = sources.map(s=>s.text.split('\n'))
  const pairs = lines.map(rows=>new Set(rows.map((line,i)=>rows[i-1]+'\n'+line)))
  for (let j=sources.length-1;j>=0;j--) {
    const rows = lines[j]
    for (let i=0;i<rows.length;i++) {
      if (!pairs[1-j]?.has(rows[i-1]+'\n'+rows[i])) yield {source:sources[j],line:i+1}
    }
  }
}

export type Hints = Iterable<{source:Source; line:number}>

// Spend only saved bytes. Interleave files so one large edit cannot consume
// all the evidence budget before another file gets its first opportunity.
export function extend(packet:Packet, hints:Hints[], labels=false, omitted?:Window[],
    decorate?:(snippets:Window[])=>Decorator) {
  const {changes,related} = packet
  const extra:Window[] = [...(packet.extra ?? [])]
  const flow = !!omitted
  const renderer=decorate?.(windows(packet))
  let remaining = size(plain(packet,renderer)) - size(compact({changes,related,extra},labels,flow,renderer?.annotate))
  if (remaining<0 && !flow) return
  const covered = new Map<string,Set<number>>()
  function rows(side:Side,path:string) {
    const key = side+':'+path
    if (!covered.has(key)) covered.set(key,new Set())
    return covered.get(key)!
  }
  for (const w of windows(packet)) {
    for(let i=w.start;i<=w.end;i++) rows(w.side,w.path).add(i)
  }
  function* candidates(stream:Hints) {
    const cache = new Map<Source,string[]>()
    for (const {source,line} of stream) {
      const {side,path} = source
      const seen = rows(side,path)
      if (seen.has(line)) continue
      if (!cache.has(source)) {
        const content = source.text.split('\n')
        if (flow && content.at(-1)==='') content.pop()
        cache.set(source,content)
      }
      const lines = cache.get(source)!
      if (line>lines.length) continue
      let start=line,end=line
      while(start>1 && start>line-3 && !seen.has(start-1)) start--
      while(end<lines.length && end<line+6 && !seen.has(end+1)) end++
      for (let i=start;i<=end;i++) seen.add(i)
      const text = lines.slice(start-1,end).join('\n')
      if (text.trim()) yield {side,path,start,end,text,clipped:!flow || start>1 || end<lines.length}
    }
  }
  let streams = hints.map(candidates)
  while ((flow || remaining>0) && streams.length) {
    streams = streams.filter(stream=>{
      const next = stream.next()
      if (next.done) return false
      const snippet = block(next.value)
      const shown=decorate ? decorate([next.value]).annotate(snippet,next.value.path)
        : labels ? numbered(snippet) : snippet
      const cost = size(shown) + Number(extra.length>0)
      if (cost<=remaining) { remaining-=cost; extra.push(next.value) }
      else omitted?.push(next.value)
      return true
    })
  }
  return remaining<0 ? packet.extra : extra
}

// A later pass can supply part or all of a window omitted by an earlier
// pass. Compare the actual text, including clipped line endings, on one side.
export function coverageOf(packet:Packet) {
  const shown = new Map<string,Map<number,string>>()
  for (const w of windows(packet)) {
    const key = w.side+':'+w.path
    if (!shown.has(key)) shown.set(key,new Map())
    const lines = shown.get(key)!
    w.text.split('\n').forEach((value,i)=>{
      const line = w.start+i
      if (!lines.has(line) || lines.get(line)!.length<value.length) lines.set(line,value)
    })
  }
  return (source:Source,start=1)=>{
    const lines = shown.get(source.side+':'+source.path)
    const content = source.text.split('\n')
    if (content.at(-1)==='') content.pop()
    return content.every((value,i)=>lines?.get(start+i)===value)
  }
}
