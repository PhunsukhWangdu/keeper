import type { Side, Source } from './snapshots.js'
import type { Window } from './windows.js'

export type CitationMode = 'line' | 'quote' | 'id'
type Location = {side:Side; path:string; line:number}
export type VerifiedPosition = Location & {snapshot:string}

// Within one request each side already determines the snapshot.
export function locationKey(ref:Location) {
  return JSON.stringify([ref.side,ref.path,ref.line])
}

// After verification, the frozen location identifies the complete line.
// A packet ID and a daily lookup ID can refer to that very same line.
export function positionKey(ref:VerifiedPosition) {
  return JSON.stringify([ref.snapshot,ref.side,ref.path,ref.line])
}

export function distinctPositions<T extends VerifiedPosition>(refs:T[]) {
  const positions=new Map<string,T>()
  for (const ref of refs) {
    const key=positionKey(ref)
    if (!positions.has(key)) positions.set(key,ref)
  }
  return [...positions.values()]
}

// Coverage, eval validation and daily attribution must agree on complete
// lines. Only a clipped final line needs a second read of the snapshot.
export function citations(read:(side:Side,path:string)=>Source|undefined) {
  const files = new Map<string,string[]>()
  function file(side:Side,path:string) {
    const key = side+':'+path
    if (!files.has(key)) files.set(key,read(side,path)?.text.split('\n') ?? [])
    return files.get(key)!
  }
  function original({side,path,line}:Location) {
    return file(side,path)[line-1]?.trim()
  }
  function key({side,path,line}:Location) { return side+':'+path+':'+line }
  function index(snippets:Window[]) {
    const rows = new Map<string,{location:Location; quote:string; text:string; clipped:boolean}>()
    for (const {side,path,start,end,text,clipped} of snippets) {
      text.split('\n').forEach((value,i)=>{
        const quote = value.trim()
        if (!quote) return
        const location = {side,path,line:start+i}
        const id = key(location)
        // An overlapping full line supersedes any truncated prefix.
        if ((rows.get(id)?.quote.length ?? 0)<quote.length)
          rows.set(id,{location,quote,text:value,clipped:clipped && location.line===end})
      })
    }
    function exposed(location:Location) {
      const row = rows.get(key(location))
      if (row && (!row.clipped || row.quote===original(location))) return row.quote
    }
    // Matching ignores outer whitespace. Evidence shown on its own must
    // retain it. Eval can only quote bytes present in a verified window.
    function verbatim(ref:Location & {quote:string},packetOnly:boolean) {
      const row=rows.get(key(ref))
      // A normalized match cannot tell whether a clipped suffix was whitespace.
      if (row && (packetOnly || !row.clipped) && exposed(ref)===ref.quote) return row.text
      if (!packetOnly) {
        const line=file(ref.side,ref.path)[ref.line-1]
        if (line?.trim()===ref.quote) return line
      }
      throw new Error('Cannot restore cited line')
    }
    // Build the reverse lookup once per cited file. The eval namespace is
    // the set of visible locations, never the rest of the repository.
    const indexes = new Map<string,Map<string,number[]>>()
    function lookup(side:Side,path:string,packetOnly:boolean) {
      const id = [packetOnly,side,path].join(':')
      const known = indexes.get(id)
      if (known) return known
      const byText = new Map<string,number[]>()
      function add(text:string|undefined,line:number) {
        if (!text) return
        const lines = byText.get(text) ?? []
        lines.push(line)
        byText.set(text,lines)
      }
      if (packetOnly) {
        for (const {location} of rows.values()) {
          if (location.side===side && location.path===path) add(exposed(location),location.line)
        }
      } else file(side,path).forEach((row,i)=>add(row.trim(),i+1))
      indexes.set(id,byText)
      return byText
    }

    function resolve(input:Record<string,unknown>, protocol:Exclude<CitationMode,'id'>, packetOnly:boolean) {
      const {side,path,line} = input
      if ((side!=='before' && side!=='after') || typeof path!=='string') throw new Error('invalid citation')
      function text(value:unknown) {
        if (typeof value!=='string' || !value.trim()) throw new Error('expected nonempty text')
        return value.trim()
      }
      const quote = text(input.quote)
      const above = protocol==='quote' && input.above!==undefined ? text(input.above) : undefined
      const below = protocol==='quote' && input.below!==undefined ? text(input.below) : undefined
      const source = packetOnly ? exposed : original
      const matches = (n:number) => {
        return (above===undefined || source({side,path,line:n-1})===above)
          && (below===undefined || source({side,path,line:n+1})===below)
      }
      let number:number
      if (line!==undefined || protocol==='line') {
        // An explicit position is an assertion. Never search for a better one.
        if (typeof line!=='number' || !Number.isSafeInteger(line) || line<1) throw new Error('invalid citation')
        number=line
      } else {
        const candidates = lookup(side,path,packetOnly).get(quote) ?? []
        let found
        for (const n of candidates) {
          if (!matches(n)) continue
          if (found!==undefined) throw new Error('ambiguous citation')
          found=n
        }
        if (found===undefined) throw new Error('no exact citation in review scope')
        number=found
      }
      const location = {side,path,line:number} as const
      const visible = exposed(location)===quote
      if (!visible && packetOnly) throw new Error('citation outside supplied evidence or wrong quote')
      if ((!visible && original(location)!==quote) || !matches(number))
        throw new Error('citation does not match snapshot')
      return {...location,quote,visible}
    }
    function* visibleRows() {
      for (const {location} of rows.values()) {
        const quote=exposed(location)
        if (quote) yield {...location,quote}
      }
    }
    return {
      resolve,visibleRows,verbatim,
      positions() {
        const positions = new Map<string,Location>()
        for (const {quote,...location} of visibleRows()) positions.set(key(location),location)
        return positions
      },
    }
  }
  return {index}
}
