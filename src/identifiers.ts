import type { Block, Window } from './windows.js'
import { createHash } from 'node:crypto'
import type { Side, Source } from './snapshots.js'
import type { citations } from './citations.js'

type Index = ReturnType<ReturnType<typeof citations>['index']>
type Range = Record<Side,string>
type File = Pick<Source,'side'|'path'>
type Location = File & {line:number;quote:string}

// These are short lookup keys, never authentication. The authenticated request,
// frozen snapshot and exact original line remain the authority.
function token(...parts:unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}
function fileKey(range:Range,{side,path}:File) {
  return token(range.before,range.after,side,path).slice(0,16)
}
function rowKey(file:string,line:number,quote:string) {
  return 'E'+token(file,line,quote).slice(0,10)
}

function register<T>(map:Map<string,T>,key:string,value:T) {
  if (map.has(key)) throw new Error('Ambiguous evidence ID')
  map.set(key,value)
}

// Daily lookups have their own namespace. A file lookup never expands eval
// and a daily reviewer need not transcribe a path or the text of a line.
function fileRows(range:Range,source:Source) {
  const rows=new Map<string,Location>()
  const {side,path,text} = source
  const file = fileKey(range,source)
  const lines=text.split('\n').map((raw,i,lines)=>{
    const line=i+1,quote=raw.trim()
    if (!quote) return !raw && i===lines.length-1 ? '' : '- '+raw
    const id='D'+file+'.'+rowKey(file,line,quote)
    register(rows,id,{side,path,line,quote})
    return id+' '+raw
  })
  return {lines,rows}
}

export function showIds(range:Range,source:Source) {
  return fileRows(range,source).lines.join('\n')
}

export function evidenceId(range:Range,ref:Location) {
  return rowKey(fileKey(range,ref),ref.line,ref.quote)
}

export function identifiers(range:Range,index:Index) {
  const rows=new Map<string,Location>()
  for (const ref of index.visibleRows()) register(rows,evidenceId(range,ref),ref)

  function mark(file:File,start:number) {
    const prefix=fileKey(range,file)
    return (raw:string,i:number)=>{
      const id=rowKey(prefix,start+i,raw.trim())
      const ref=rows.get(id)
      return ref && ref.path===file.path && ref.side===file.side && ref.line===start+i && ref.quote===raw.trim() ? id : '-'
    }
  }

  // Construct the supplemental path index only when an answer actually
  // references a daily lookup. Read only the named files, from the same pair.
  function resolver(daily?:{paths:()=>Iterable<File>;read:(side:Side,path:string)=>Source|undefined}) {
    let paths:Map<string,File>|undefined
    const loaded=new Set<string>()
    return (value:unknown)=>{
      if (typeof value!=='string') throw new Error('Expected one evidence ID')
      const key=/^D([a-f0-9]{16})\.E[a-f0-9]{10}$/.exec(value)?.[1]
      if (key && daily && !loaded.has(key)) {
        if (!paths) {
          const names=new Map<string,File>()
          for (const file of daily.paths()) register(names,fileKey(range,file),file)
          paths=names
        }
        const file=paths.get(key)
        const source=file && daily.read(file.side,file.path)
        if (source) for (const [id,row] of fileRows(range,source).rows) rows.set(id,row)
        loaded.add(key)
      }
      const ref=rows.get(value)
      if (!ref) throw new Error('Unknown or unavailable evidence ID')
      return {...index.resolve({...ref},'line',!daily),id:value}
    }
  }
  function annotate(b:Block,path:string) {
    const labels=(['before','after'] as const).flatMap(side=>b[side] ? [mark({side,path},b[side])] : [])
    return {...b,text:b.text.split('\n').map((line,i)=>labels.map(label=>label(line,i)).join('/')+' '+line).join('\n')}
  }
  function excerpt(w:Window) {
    return {...w,text:annotate({[w.side]:w.start,text:w.text},w.path).text}
  }
  return {annotate,excerpt,resolver}
}
