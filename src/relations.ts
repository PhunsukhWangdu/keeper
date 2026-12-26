import { posix } from 'node:path'
import type { SgNode } from '@ast-grep/napi'
import { language, syntax } from './symbols.js'

export type Kind='from'|'when'|'call'
export type Link={at:string;kind:Kind;to:string}
type Binding=Import|Definition|null
type Names=Map<string,Binding>
type Body={writes:Map<string,Set<string>>;exits:Set<string>;names:Names;parent?:Body;block?:boolean}
type Call={at:string;name:string;scope:Body}
type Definition={at:string;path:string;exits:Set<string>}
type Import={name:string;source:string;at:string}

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
    else if ('exits' in old || 'exits' in item || old.name!==item.name || old.source!==item.source)
      names.set(local,null)
  } else names.set(local,null)
}

function lookup({scope,name}:Call) {
  for (let s:Body|undefined=scope;s;s=s.parent) {
    if (s.names.has(name)) return s.names.get(name)
  }
}

// Names introduced without a known value can no longer be resolved to
// another declaration just because it uses the same spelling.
function shadow(scope:Body,pattern:SgNode) {
  const nodes=[pattern]
  while (nodes.length) {
    const n=nodes.pop()!
    if (n.is('identifier') || n.is('shorthand_property_identifier_pattern')) {
      bind(scope.names,n.text(),null)
      scope.writes.delete(n.text())
    } else if (!n.is('type_annotation') && !n.is('type'))
      nodes.push(...n.children().filter(child=>child.isNamed()))
  }
}

function implicitTarget(node:SgNode,kind:string) {
  if (kind==='catch_clause') return node.field('parameter')
  if (kind==='as_pattern') return node.field('alias')
  if (kind==='for_statement' || kind==='for_in_statement' || kind==='for_in_clause') return node.field('left')
  if (assignments.has(kind)) {
    const target=node.field('left') ?? node.field('name')
    if (target && String(target.kind()).includes('pattern')) return target
  }
}

function scan(path:string,root:SgNode,positions:(string|undefined)[],moduleNames:Names) {
  const calls:Call[]=[]
  let incomplete=false
  const edges:Link[]=[]
  const body=(parent?:Body):Body=>({writes:new Map(),exits:new Set(),parent,names:parent?new Map():moduleNames})
  const pending:{node:SgNode;scope:Body;guard?:string}[]=[{node:root,scope:body()}]
  while (pending.length) {
    let {node,scope,guard}=pending.pop()!
    const kind=String(node.kind())
    if (kind==='ERROR') { incomplete=true;continue }
    if (kind==='comment' || kind==='type_annotation') continue
    const at=positions[node.range().start.line]
    if (at && kind==='import_from_statement') {
      const source=node.field('module_name')
      for (const n of node.children()) if (n.isNamed() && n.id()!==source?.id()) {
        const name=(n.field('name')??n).text()
        bind(scope.names,n.field('alias')?.text()??name,{name,source:source?.text()??'',at})
      }
    }
    if (kind==='import_clause') {
      for (const child of node.children()) if (child.is('identifier') || child.is('namespace_import')) shadow(scope,child)
    }
    if (at && kind==='import_specifier') {
      const source=node.ancestors().find(a=>a.is('import_statement'))?.field('source')
      const name=node.field('name')?.text()
      if (name) bind(scope.names,node.field('alias')?.text()??name,{name,source:source?.text().slice(1,-1)??'',at})
    }
    // Catch parameters and lexical loop variables end at the statement.
    // An ordinary Python for target belongs to the enclosing function.
    const lexicalLoop=kind==='for_in_statement' && ['let','const'].includes(node.field('kind')?.text()??'')
      || kind==='for_statement' && node.field('initializer')?.is('lexical_declaration')
    if (lexicalLoop || kind==='catch_clause' || kind.endsWith('_comprehension') || kind==='generator_expression'
        || kind==='statement_block' && !functionKinds.has(String(node.parent()?.kind())))
      scope={...body(scope),block:true,exits:scope.exits}
    const target=implicitTarget(node,kind)
    if (target) shadow(scope,target)
    if (functionKinds.has(kind)) {
      const enclosing=scope
      scope=body(enclosing)
      guard=undefined
      const parent=node.parent()
      const name=parent?.is('variable_declarator') ? parent.field('name')
        : parent?.is('assignment') ? parent.field('left') : node.field('name')
      if (at && name?.is('identifier') && !parent?.parent()?.is('class_definition')) {
        const fn={path,at,exits:scope.exits}
        bind(enclosing.names,name.text(),fn)
        scope.exits=fn.exits
      }
      const params=node.field('parameters')?.children() ?? [node.field('parameter')]
      for (const p of params) if (p?.isNamed()) shadow(scope,p)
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
      if (kind==='identifier' || kind==='shorthand_property_identifier') {
        const name=node.text()
        const parent=node.parent()!
        const write=assignments.has(String(parent.kind())) &&
          (parent.field('left') ?? parent.field('name'))?.id()===node.id()
        let owner=scope
        const local=write && parent.is('variable_declarator') && parent.parent()?.is('lexical_declaration')
        while (!local && owner.block && owner.parent && !owner.names.has(name)) owner=owner.parent
        const previous=owner.writes.get(name)
        if (previous && (!write || String(parent.kind()).startsWith('augmented_'))) {
          for (const to of previous) if (to!==at) edges.push({at,kind:'from',to})
        }
        if (write) {
          const value=parent.field('value') ?? parent.field('right')
          if (!value || !functionKinds.has(String(value.kind())) || parent.is('assignment_expression'))
            bind(owner.names,name,null)
          if (previous) previous.add(at)
          else owner.writes.set(name,new Set([at]))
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

export type Relations=Map<string,Map<Kind,Set<string>>>
function matchesModule(fn:string,caller:string,source:string) {
  if ((language(caller)==='python') !== (language(fn)==='python')) return false
  if (language(caller)==='python') {
    const prefix=source.match(/^\.+/)?.[0].length ?? 0
    const module=source.slice(prefix).split('.').join('/')
    const path=fn.slice(0,-3)
    return prefix ? path===posix.join(posix.dirname(caller),'../'.repeat(prefix-1),module)
      : path===module || path.endsWith('/'+module)
  }
  if (!source.startsWith('./') && !source.startsWith('../')) return false
  const path=posix.join(posix.dirname(caller),source)
  return fn===path || fn.slice(0,-posix.extname(fn).length)===path
}

export type Fragment={path:string;group:{text:string;key?:string}[]}
export function relations(fragments:Iterable<Fragment>) {
  const links:Relations=new Map()
  function add({at,kind,to}:Link) {
    if (at===to) return
    if (!links.has(at)) links.set(at,new Map())
    const row=links.get(at)!
    if (!row.has(kind)) row.set(kind,new Set())
    row.get(kind)!.add(to)
  }
  const bindings=new Map<string,Names>()
  const calls:(Call & {path:string})[]=[]
  let partial=false
  for (const {path,group} of fragments) {
    const lang=language(path)
    if (!lang) { partial=true;continue }
    let root
    try { root=syntax(lang,group.map(l=>l.text).join('\n'),true) } catch { partial=true;continue }
    if (!bindings.has(path)) bindings.set(path,new Map())
    const fragment=scan(path,root,group.map(l=>l.key),bindings.get(path)!)
    partial ||= fragment.incomplete
    for (const edge of fragment.edges) add(edge)
    for (const call of fragment.calls) calls.push({...call,path})
  }
  const definitions=new Map<string,Definition[]>()
  for (const names of bindings.values()) for (const [name,item] of names) {
    if (!item || !('exits' in item)) continue
    const key=name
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
      if (!binding) continue
      const matches=definitions.get(binding.name) ?? []
      const choices=matches.filter(f=>matchesModule(f.path,call.path,binding.source))
      if (choices.length!==1) { partial=true;continue }
      fn=choices[0]
      add({at,kind:'call',to:binding.at})
    }
    add({at,kind:'call',to:fn.at})
    for (const exit of fn.exits) add({at,kind:'call',to:exit})
  }
  return {links,partial}
}
