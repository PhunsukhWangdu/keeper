import type { SgNode } from '@ast-grep/napi'
import { locationKey } from './citations.js'
import { evidenceId } from './identifiers.js'
import type { check, restore } from './review.js'
import { language, moduleName, moduleStem, syntax } from './symbols.js'
import { windows, type Window } from './windows.js'

type Kind='from'|'when'|'call'
type Link={at:string;kind:Kind;to:string}
type Binding=Import|Definition|null
type Names=Map<string,Binding>
type Body={writes:Map<string,Set<string>>;exits:Set<string>;names:Names;parent?:Body}
type Call={at:string;name:string;scope:Body}
type Definition={at:string;path:string;exits:Set<string>}
type Import={name:string;module?:string;at:string}

const functionKinds=new Set(['function_definition','function_declaration','function_expression',
  'method_definition','arrow_function','lambda','generator_function_declaration','generator_function'])
const guards=new Set(['if_statement','elif_clause','while_statement','for_statement','for_in_statement'])
const assignments=new Set(['assignment','assignment_expression','augmented_assignment',
  'augmented_assignment_expression','variable_declarator'])

// Different functions may each import a different implementation of the
// same name. Keep conflicts within a scope unresolved, never last-wins.
function bind(names:Names,local:string,item:Binding) {
  const old=names.get(local)
  if (old===undefined) names.set(local,item)
  else if (old && item && old.at===item.at) {
    if ('exits' in old && 'exits' in item) item.exits=old.exits
    else if ('exits' in old || 'exits' in item || old.name!==item.name || old.module!==item.module)
      names.set(local,null)
  } else names.set(local,null)
}

function lookup({scope,name}:Call) {
  for (let s:Body|undefined=scope;s;s=s.parent) {
    if (s.names.has(name)) return s.names.get(name)
  }
}

// Keep lexical relationships, not a simulated execution. Each visible window
// is parsed independently. A gap between excerpts is not a fall-through edge.
function scan(w:Window,root:SgNode,positions:(string|undefined)[],moduleNames:Names) {
  const calls:Call[]=[]
  let incomplete=false
  const edges:Link[]=[]
  const body=(parent?:Body):Body=>({writes:new Map(),exits:new Set(),parent,names:parent?new Map():moduleNames})
  const pending:{node:SgNode;scope:Body;guard?:string}[]=[{node:root,scope:body()}]
  while (pending.length) {
    let {node,scope,guard}=pending.pop()!
    const kind=String(node.kind())
    if (kind==='comment' || kind==='type_annotation') continue
    const at=positions[node.range().start.line]
    if (at && kind==='import_from_statement') {
      const source=node.field('module_name')
      const module=moduleName(source?.text(),true)
      for (const n of node.children()) if (n.isNamed() && n.id()!==source?.id()) {
        const name=(n.field('name')??n).text()
        bind(scope.names,n.field('alias')?.text()??name,{name,module,at})
      }
    }
    if (at && kind==='import_specifier') {
      const source=node.ancestors().find(a=>a.is('import_statement'))?.field('source')
      const name=node.field('name')?.text()
      if (name) bind(scope.names,node.field('alias')?.text()??name,{name,module:moduleName(source?.text().slice(1,-1),false),at})
    }
    if (functionKinds.has(kind)) {
      const enclosing=scope
      scope=body(enclosing)
      guard=undefined
      const parent=node.parent()
      const name=node.field('name') ?? (parent?.is('variable_declarator') ? parent.field('name') : null)
      if (at && name?.is('identifier') && !parent?.parent()?.is('class_definition')) {
        const fn={path:w.path,at,exits:scope.exits}
        bind(enclosing.names,name.text(),fn)
        scope.exits=fn.exits
      }
      const params=node.field('parameters')?.children() ?? [node.field('parameter')]
      for (const p of params) {
        const arg=p?.field('pattern') ?? p?.field('name') ?? p
        if (arg?.is('identifier')) bind(scope.names,arg.text(),null)
      }
      if (kind==='arrow_function') {
        const value=node.field('body')
        if (value && !value.is('statement_block')) {
          const line=positions[value.range().start.line]
          if (line) scope.exits.add(line)
        }
      }
    }
    if (at) {
      if (guard && guard!==at) edges.push({at,kind:'when',to:guard})
      if (guards.has(kind)) guard=at
      if (kind==='return_statement') scope.exits.add(at)
      if (kind==='call' || kind==='call_expression') {
        if (node.parent()?.is('expression_statement')) scope.exits.add(at)
        const callee=node.field('function')
        if (callee?.is('identifier')) calls.push({at,name:callee.text(),scope})
      }
      if (kind==='identifier') {
        const name=node.text()
        const parent=node.parent()!
        const write=assignments.has(String(parent.kind())) &&
          (parent.field('left') ?? parent.field('name'))?.id()===node.id()
        const previous=scope.writes.get(name)
        if (previous && (!write || String(parent.kind()).startsWith('augmented_'))) {
          for (const to of previous) if (to!==at) edges.push({at,kind:'from',to})
        }
        if (write) {
          const value=parent.field('value') ?? parent.field('right')
          if (!value || !functionKinds.has(String(value.kind()))) bind(scope.names,name,null)
          if (previous) previous.add(at)
          else scope.writes.set(name,new Set([at]))
        }
      }
    }
    for (const child of node.children().reverse()) {
      // A recovering parser can synthesize a missing token without an ERROR node.
      const {start,end}=child.range()
      if (start.index===end.index) incomplete=true
      if (child.isNamed()) pending.push({node:child,scope,guard})
    }
  }
  return {calls,edges,incomplete}
}

const guide=`
从用户实际收到的值或动作倒推。先找到交付它的原行，再问此输入下值来自哪项计算、哪个条件决定执行、调用实际返回什么。沿同一输入正向验算，检查提前返回、覆盖和例外。只改一个没引的步骤，若仍能得到相反结果，查清并引用能排除它的最直接原行。去掉不能解释差异的陪衬，保留要求、入口和中间依据。缺证要说明。
逆查表只供定位 after 原文。at 使用处，from 同名变量先前赋值，when 外层条件，call 可能的导入、实现、返回或独立调用。仅为局部语法线索，同名未必相关，未列不代表没有，partial 表示片段或解析受限，omitted 为预算省略数。回原文核实实际绑定与分支，勿整表复制。原协议引文不变。逆查表 `

type Label=string|[string,number]
type Row={at:Label}&Partial<Record<Kind,Label[]>>

export function backtrack({evidence,format}:ReturnType<typeof restore>,checked:ReturnType<typeof check>) {
  const labels=new Map<string,Label>()
  for (const ref of checked.visibleRows()) if (ref.side==='after')
    labels.set(locationKey(ref),format.citation==='id' ? evidenceId(evidence.range,ref) : [ref.path,ref.line])
  const cited=new Set(checked.claims.flatMap(c=>c.refs.map(locationKey)))
  const {links,partial}=relations(windows(evidence),evidence.contract?.path,labels)
  return render(links,partial,cited,labels)
}

type Relations=Map<string,Map<Kind,Set<string>>>
function relations(windows:Window[],contract:string|undefined,labels:Map<string,Label>) {
  const links:Relations=new Map()
  function add({at,kind,to}:Link) {
    if (at===to) return
    if (!links.has(at)) links.set(at,new Map())
    const row=links.get(at)!
    if (!row.has(kind)) row.set(kind,new Set())
    row.get(kind)!.add(to)
  }
  const bindings=new Map<string,Names>()
  const calls:(Call & {family:string})[]=[]
  const family=(lang:string)=>lang==='python'?'py:':'js:'
  let partial=false
  for (const w of windows) {
    if (w.side!=='after' || w.path===contract) continue
    const lang=language(w.path)
    if (!lang || w.clipped) partial=true
    if (!lang) continue
    let root
    try { root=syntax(lang,w.text) } catch { partial=true;continue }
    if (!bindings.has(w.path)) bindings.set(w.path,new Map())
    const positions=w.text.split('\n').map((_,i)=>{
      const key=locationKey({side:w.side,path:w.path,line:w.start+i})
      return labels.has(key) ? key : undefined
    })
    const fragment=scan(w,root,positions,bindings.get(w.path)!)
    partial ||= fragment.incomplete
    for (const edge of fragment.edges) add(edge)
    for (const call of fragment.calls) calls.push({...call,family:family(lang)})
  }
  const definitions=new Map<string,Definition[]>()
  for (const [path,names] of bindings) for (const [name,item] of names) {
    if (!item || !('exits' in item)) continue
    const key=family(language(path))+name
    if (!definitions.has(key)) definitions.set(key,[])
    definitions.get(key)!.push(item)
  }
  for (const call of calls) {
    const {at}=call
    const binding=lookup(call)
    if (binding===null) { partial=true;continue }
    let fn:Definition
    if (binding && 'exits' in binding) fn=binding
    else {
      const matches=definitions.get(call.family+(binding?.name??call.name))
      if (!matches) continue
      const choices=binding ? matches.filter(f=>moduleStem(f.path)===binding.module) : matches
      if (choices.length!==1) { partial=true;continue }
      fn=choices[0]
      if (binding) add({at,kind:'call',to:binding.at})
    }
    add({at,kind:'call',to:fn.at})
    for (const exit of fn.exits) add({at,kind:'call',to:exit})
  }
  return {links,partial}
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
  let room=4096-Buffer.byteLength(guide+JSON.stringify({...table,partial:false,omitted:links.size}))
  for (const [at,groups] of [...links].sort((a,b)=>priority(a)-priority(b))) {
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
