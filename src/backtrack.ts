import { locationKey } from './citations.js'
import { evidenceId } from './identifiers.js'
import type { check, restore } from './review.js'
import { relations, type Relations, type Kind, type Link, type Fragment } from './relations.js'
import { mayEndMidLine, windows, type Window } from './windows.js'

const guide=`
从用户实际收到的值或动作倒推。先找到交付它的原行，再问此输入下值来自哪项计算、哪个条件决定执行、调用实际返回什么。沿同一输入正向验算，检查提前返回、覆盖和例外。只改一个没引的步骤，若仍能得到相反结果，查清并引用能排除它的最直接原行。去掉不能解释差异的陪衬，保留要求、入口和中间依据。缺证要说明。
逆查表只供定位 after 原文。有目标原引时只列与其相连的线索。at 使用处，from 同名变量先前赋值，when 外层条件，call 可能的导入、实现、返回或独立调用。仅为局部语法线索，同名未必相关，未列不代表没有，partial 表示片段或解析受限，omitted 为预算省略数。回原文核实实际绑定与分支，勿整表复制。原协议引文不变。逆查表 `

type Label=string|[string,number]
type Row={at:Label}&Partial<Record<Kind,Label[]>>

export function backtrack({evidence,format}:ReturnType<typeof restore>,checked:ReturnType<typeof check>) {
  const labels=new Map<string,Label>()
  for (const ref of checked.visibleRows()) if (ref.side==='after')
    labels.set(locationKey(ref),format.citation==='id' ? evidenceId(evidence.range,ref) : [ref.path,ref.line])
  const cited=new Set(checked.claims.flatMap(c=>c.refs.filter(r=>r.side==='after').map(locationKey)))
  const views=windows(evidence)
  const {links,partial}=relations(fragments(views,evidence.contract?.path,labels))
  return render(links,partial || views.some(w=>w.side==='after' && w.clipped),cited,labels)
}

// Window boundaries reflect the collection budget, not program boundaries.
// Join consecutive visible lines only. An unavailable line splits the view.
function* fragments(windows:Window[],contract:string|undefined,labels:Map<string,Label>):Generator<Fragment> {
  const files=new Map<string,Map<number,string>>()
  for (const w of windows) {
    if (w.side!=='after' || w.path===contract) continue
    if (!files.has(w.path)) files.set(w.path,new Map())
    const lines=files.get(w.path)!
    w.text.split('\n').forEach((text,i,parts)=>{
      const n=w.start+i
      // The whitespace after the last LF can be a prefix of a hidden line.
      // Only a complete blank line or a verified position can close a gap.
      const blank=!text.trim() && (i<parts.length-1 || !mayEndMidLine(w))
      if (!blank && !labels.has(locationKey({side:w.side,path:w.path,line:n}))) return
      if (!lines.has(n) || lines.get(n)!.length<text.length) lines.set(n,text)
    })
  }
  for (const [path,lines] of files) {
    let group:{text:string;key?:string}[]=[],last=0
    for (const n of [...lines.keys()].sort((a,b)=>a-b)) {
      if (group.length && n!==last+1) { yield {path,group};group=[] }
      const key=locationKey({side:'after',path,line:n})
      group.push({text:lines.get(n)!,key:labels.has(key)?key:undefined})
      last=n
    }
    if (group.length) yield {path,group}
  }
}

function render(links:Relations,partial:boolean,cited:Set<string>,labels:Map<string,Label>) {
  // Admit whole rows in final wire bytes. Retrospectives see exactly the
  // same subset as the author, even when a better clue did not fit.
  const table={partial,omitted:0,links:[] as Row[]}
  const shown:Link[]=[]
  function priority([at,groups]:[string,Map<Kind,Set<string>>]) {
    if (cited.has(at)) return 0
    for (const values of groups.values()) for (const to of values) if (cited.has(to)) return 1
    return 2
  }
  // When a draft names target code, follow those relationships in both
  // directions. Don't spend spare bytes on disconnected code.
  const neighbors=new Map<string,Set<string>>()
  function connect(a:string,b:string) {
    if (!neighbors.has(a)) neighbors.set(a,new Set())
    neighbors.get(a)!.add(b)
  }
  if (cited.size) for (const [at,groups] of links)
    for (const values of groups.values()) for (const to of values) {
      connect(at,to)
      connect(to,at)
    }
  const reached=new Set(cited)
  for (const key of reached) for (const next of neighbors.get(key)??[]) reached.add(next)
  let room=4096-Buffer.byteLength(guide+JSON.stringify({...table,partial:false,omitted:links.size}))
  for (const [at,groups] of [...links].sort((a,b)=>priority(a)-priority(b))) {
    if (cited.size && !reached.has(at)) continue
    const row:Row={at:labels.get(at)!}
    for (const [kind,values] of groups) row[kind]=[...values].map(to=>labels.get(to)!)
    const bytes=Buffer.byteLength(JSON.stringify(row))+(table.links.length?1:0)
    if (bytes>room) { table.omitted++;continue }
    room-=bytes
    table.links.push(row)
    for (const [kind,values] of groups) for (const to of values) shown.push({at,kind,to})
  }
  return {table,prompt:guide+JSON.stringify(table),shown}
}
