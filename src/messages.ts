// Use the runtime JSON decoder. In valid JSON each colon outside a
// string introduces exactly one member. Fewer surviving keys means a
// duplicate (including escaped spellings) overwrote part of the message.
export function message(text:string):unknown {
  let members=0
  const value=JSON.parse(text,(_key:string,v:unknown,context?:{source?:string})=>{
    if (v && typeof v==='object' && !Array.isArray(v)) members+=Object.keys(v).length
    // A number that rounds to an integer must not select a different row.
    const raw=context?.source
    if (raw && Number.isSafeInteger(v) && /[.eE]/.test(raw)) {
      const [mantissa,exponent='0']=raw.toLowerCase().split('e')
      const [whole,fraction='']=mantissa.split('.')
      const places=fraction.length-Number(exponent)
      if (places>0 && /[1-9]/.test((whole+fraction).slice(-places)))
        throw new Error('Inexact integer in review message')
    }
    return v
  })
  let quoted=false
  for (let i=0;i<text.length;i++) {
    if (quoted && text[i]==='\\') i++
    else if (text[i]==='"') quoted=!quoted
    else if (!quoted && text[i]===':') members--
  }
  if (members!==0) throw new Error('Duplicate key in review message')
  return value
}
