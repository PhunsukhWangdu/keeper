// Roles describe what a reviewer must be able to establish, not the number
// of lines or files it should take. One expression can cover several roles.
export const roles = ['requirement','trigger','decision','result'] as const
export type Role = typeof roles[number]
export type Chain<T> = Record<Role,T[]>
export const meanings:Record<Role,string> = {
  requirement:'原要求', trigger:'触发入口', decision:'决定过程', result:'最终结果',
}

export function readChain<T>(value:unknown,resolve:(item:unknown)=>T,key:(ref:T)=>string):Chain<T> {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      Object.keys(value).length!==roles.length) throw new Error('Expected evidence by role: '+roles.join(', '))
  const data=value as Record<string,unknown>
  const chain={} as Chain<T>
  for (const role of roles) {
    const rows=data[role]
    if (!Array.isArray(rows)) throw new Error('Expected citations for '+role)
    const positions=new Map<string,T>()
    for (const row of rows) {
      const ref=resolve(row)
      const id=key(ref)
      if (!positions.has(id)) positions.set(id,ref)
    }
    chain[role]=[...positions.values()]
  }
  return chain
}

type Position={side:string;path:string}

// Provenance is necessary, never sufficient. Only the independent reviewer
// can establish reachability, causal links and the absence of an exception.
export function sourceFor(role:Role,{side,path}:Position,contract?:string) {
  return role==='requirement' ? side==='before' && path===contract
    : side==='after' && path!==contract
}

export function missingLinks<T>(chain:Chain<T>,position:(item:T)=>Position,contract?:string) {
  return roles.filter(role=>!chain[role].some(item=>sourceFor(role,position(item),contract)))
}

// Compare exact positions with each original statement in isolation.
// A different citation might be equally sound. This is not a verdict.
export function traceChain(rows:{role?:Role;visible:boolean;usedIn:string[]}[],groups:{label:string;merged?:boolean}[]) {
  type Counts=Record<Role,number>
  const counts=():Counts=>({requirement:0,trigger:0,decision:0,result:0})
  const expected=counts(), visible=counts()
  const use=new Map(groups.map(({label})=>[label,counts()]))
  for (const {role,visible:shown,usedIn} of rows) {
    if (!role) throw new Error('Missing evidence role')
    expected[role]++
    if (shown) visible[role]++
    for (const label of usedIn) use.get(label)![role]++
  }
  function coverage(found:Counts) {
    return Object.fromEntries(roles.map(role=>[role,
      !found[role] ? 'none' : found[role]===expected[role] ? 'all' : 'some']))
  }
  // Early goal rows could combine several statements under one number.
  // The original positions survive, their attribution to any one row does not.
  const cited=Object.fromEntries(groups.map(({label,merged})=>[label,merged ? null : coverage(use.get(label)!)]))
  return {shown:coverage(visible),cited}
}
