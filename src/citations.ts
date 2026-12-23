import type { Side, Source } from './snapshots.js'
import type { Window } from './windows.js'

type Location = {side:Side; path:string; line:number}

// Coverage, eval validation and daily attribution must agree on complete
// lines. Only a clipped final line needs a second read of the snapshot.
export function citations(read:(side:Side,path:string)=>Source|undefined) {
  const files = new Map<string,string[]>()
  function original({side,path,line}:Location) {
    const key = side+':'+path
    if (!files.has(key)) files.set(key,read(side,path)?.text.split('\n') ?? [])
    return files.get(key)?.[line-1]?.trim()
  }
  function key({side,path,line}:Location) { return side+':'+path+':'+line }
  function index(snippets:Window[]) {
    const rows = new Map<string,{location:Location; quote:string; clipped:boolean}>()
    for (const {side,path,start,end,text,clipped} of snippets) {
      text.split('\n').forEach((value,i)=>{
        const quote = value.trim()
        if (!quote) return
        const location = {side,path,line:start+i}
        const id = key(location)
        // An overlapping full line supersedes any truncated prefix.
        if ((rows.get(id)?.quote.length ?? 0)<quote.length)
          rows.set(id,{location,quote,clipped:clipped && location.line===end})
      })
    }
    function exposed(location:Location) {
      const row = rows.get(key(location))
      if (row && (!row.clipped || row.quote===original(location))) return row.quote
    }
    return {
      visible:(location:Location,quote:string)=>exposed(location)===quote,
      positions() {
        const positions = new Map<string,Location>()
        for (const [id,{location}] of rows) if (exposed(location)) positions.set(id,location)
        return positions
      },
    }
  }
  return {index,original}
}
