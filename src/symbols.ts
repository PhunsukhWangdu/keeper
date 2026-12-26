import { extname, posix } from 'node:path'
import python from '@ast-grep/lang-python'
import { Lang, parse, registerDynamicLanguage } from '@ast-grep/napi'

const languages: Record<string, string> = {
  '.py': 'python', '.ts': Lang.TypeScript, '.tsx': Lang.Tsx, '.js': Lang.JavaScript,
  '.jsx': Lang.JavaScript, '.mjs': Lang.JavaScript, '.cjs': Lang.JavaScript,
}
let registered = false

export type Site = { name: string; role: 'definition' | 'use'; line: number; importOnly?: true; end?:number; module?:string }

export function language(path: string) {
  return languages[extname(path)]
}

// Keep only the comparison key. A module specifier can itself be a
// program (data URI) or contain private query parameters.
export const moduleStem=(path:string)=>posix.basename(path,posix.extname(path))

export function moduleName(specifier:string|undefined, python:boolean) {
  if (!specifier || !/^[\p{L}\p{N}_@./-]+$/u.test(specifier)) return
  const name = python ? specifier.split('.').at(-1) : moduleStem(specifier)
  if (name && name.length<=128) return name
}

export function syntax(lang:string,text:string) {
  if (lang === 'python' && !registered) {
    registerDynamicLanguage({ python })
    registered = true
  }
  const root = parse(lang, text).root()
  if (root.find({ rule: { kind: 'ERROR' } })) throw new Error('syntax error')
  return root
}

// One-hop candidates only. Matching a name is not proof of symbol identity.
export function sites(lang: string, text: string, detail=false): Site[] {
  const root=syntax(lang,text)
  const definitions = ['function_definition', 'function_declaration', 'method_definition',
    'variable_declarator', 'class_definition', 'class_declaration']
  const result: Site[] = []
  const kinds = lang === 'python' ? ['identifier'] : ['identifier', 'property_identifier']
  if (lang === Lang.TypeScript || lang === Lang.Tsx) kinds.push('type_identifier')
  const nodes = root.findAll({ rule: { any: kinds.map(kind => ({ kind })) } })
  for (const node of nodes) {
    const parent = node.parent()
    if (!parent) continue
    const kind = String(parent.kind())
    const definition = definitions.includes(kind) && parent.field('name')?.id() === node.id()
    const called = ['call', 'call_expression'].includes(kind) && parent.field('function')?.id() === node.id()
    const constructed = kind === 'new_expression' && parent.field('constructor')?.id() === node.id()
    const imported = ['import_specifier', 'import_clause', 'dotted_name'].includes(kind)
    const member = (kind === 'attribute' && parent.field('attribute')?.id() === node.id())
      || (kind === 'member_expression' && parent.field('property')?.id() === node.id())
    if (definition || called || constructed || imported || member) {
      const statement = detail && imported ? node.ancestors().find(n=>
        ['import_statement','import_from_statement'].includes(String(n.kind()))) : undefined
      const module = moduleName(statement?.field('module_name')?.text() ??
        statement?.field('source')?.text().slice(1,-1),lang==='python')
      result.push({ name: node.text(), role: definition ? 'definition' : 'use', line: node.range().start.line + 1,
        ...(imported && { importOnly: true }), ...(detail && definition && {end:parent.range().end.line+1}),
        ...(module && {module}) })
    }
  }
  return result
}
