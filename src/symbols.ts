import { extname } from 'node:path'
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

// One-hop candidates only. Matching a name is not proof of symbol identity.
export function sites(lang: string, text: string, detail=false): Site[] {
  if (lang === 'python' && !registered) {
    registerDynamicLanguage({ python })
    registered = true
  }
  const root = parse(lang, text).root()
  if (root.find({ rule: { kind: 'ERROR' } })) throw new Error('syntax error')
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
      const module = statement?.field('module_name')?.text() ?? statement?.field('source')?.text().slice(1,-1)
      result.push({ name: node.text(), role: definition ? 'definition' : 'use', line: node.range().start.line + 1,
        ...(imported && { importOnly: true }), ...(detail && definition && {end:parent.range().end.line+1}),
        ...(module && {module}) })
    }
  }
  return result
}
