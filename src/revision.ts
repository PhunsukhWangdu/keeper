import { message } from './messages.js'
import { createHash } from 'node:crypto'
import { distinctPositions, positionKey } from './citations.js'
import { progress } from './diagnosis.js'
import { bind, check, type Request, type restore } from './review.js'

type RecordValue=Record<string,unknown>
type Check=ReturnType<typeof check>
type Row=Check['claims'][number]

// A revision is a different message from an answer. Its key names both the
// pending request and this exact draft, including whitespace and row order.
export function revisionSource(request:Request,raw:string) {
  const draft=bind(request,raw)
  const rows=draft.findings
  if (!Array.isArray(rows)) throw new Error('Revision needs a draft findings array. Use ordinary preflight to inspect this draft.')
  const key='R'+createHash('sha256').update(JSON.stringify([request.id,request.digest,raw])).digest('hex').slice(0,32)
  return {draft,rows,key}
}

export function instructions(key:string) {
  return `
本轮只提交逐条修订 JSON，取代原任务的最终回传格式。材料、审查范围、引用规则和未核实项要求不变。草稿只是待验证的假设。对每项先用自己的引文重走一遍，确定哪几步已经有依据。保住能证明条款、入口、决定和实际结果的原行。查清还可能改变结果的步骤，按原协议只补必要的直接证据。用反例推翻错误，去除无关或失效引用，不能确认的仍写入 limitations。
{"revision":"${key}","changes":[{"index":0,"drop":[],"add":[]}],"findings":[],"limitations":[]}
changes 逐一处理每条草稿发现，空稿用 []。index 是草稿 findings 原下标。drop 只填本条原始 refs 中要删的下标，均从 0 起，不用核验表行号。删引须写 why。add 只填新增的原协议引用。其余原引全部保留，不必重抄。可在同一对象改写 decision、scenario、impact，未写的沿用原话。整条撤回改用 {"index":0,"withdraw":"说明反证或撤回原因"}。
findings 只写全新发现，格式同原任务。limitations 重新列全仍有的限制，原任务所需 goals 和 contrast 仍须完整提交。不要另交 requestId 或在 JSON 外解释。`
}

function fields(value:unknown,allowed:string[]):RecordValue {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!allowed.includes(k)))
    throw new Error('Expected only revision fields: '+allowed.join(', '))
  return value as RecordValue
}

function reason(value:unknown) {
  if (typeof value!=='string' || !value.trim()) throw new Error('Explain removal or withdrawal')
  return value
}

function edit(original:unknown,change:RecordValue) {
  if (!original || typeof original!=='object' || Array.isArray(original))
    throw new Error('Withdraw an invalid draft row and report any new finding separately')
  const {refs,...claim}=original as RecordValue
  const {drop,add}=change
  if (!Array.isArray(refs) || !Array.isArray(drop) || !Array.isArray(add))
    throw new Error('Expected original refs, drop and add arrays')
  const removed=new Set<number>()
  for (const i of drop) {
    if (!Number.isSafeInteger(i) || i<0 || i>=refs.length || removed.has(i)) throw new Error('Invalid or repeated drop index')
    removed.add(i)
  }
  if (removed.size || change.why!==undefined) reason(change.why)
  for (const name of ['decision','scenario','impact']) if (name in change) claim[name]=change[name]
  // Carry raw references. Invalid elements still fail unless explicitly
  // removed. Never substitute another row's evidence or a guessed locator.
  return {...claim,refs:[...refs.filter((_,i)=>!removed.has(i)),...add]}
}

function positions(row?:Row) {
  return distinctPositions(row?.refs??[]).map(({side,path,line,snapshot})=>({side,path,line,snapshot}))
}

function difference(before?:Row,after?:Row) {
  const a=positions(before), b=positions(after)
  const old=new Set(a.map(positionKey)), current=new Set(b.map(positionKey))
  return {retained:a.filter(r=>current.has(positionKey(r))),removed:a.filter(r=>!current.has(positionKey(r))),
    added:b.filter(r=>!old.has(positionKey(r)))}
}

// No storage or inference here. Only the normal answer path can commit.
export function revise(request:Request,context:ReturnType<typeof restore>,raw:string,reply:string) {
  const {draft,rows,key}=revisionSource(request,raw)
  const proposed=fields(message(reply),['revision','changes','findings','limitations','goals','contrast'])
  if (key!==proposed.revision) throw new Error('Revision does not match this request and draft')
  const {changes,findings,limitations,goals,contrast}=proposed
  if (!Array.isArray(changes) || !Array.isArray(findings) || !Array.isArray(limitations))
    throw new Error('Expected changes, new findings and limitations arrays')
  const edits=new Map<number,RecordValue>()
  for (const item of changes) {
    const change=fields(item,item?.withdraw!==undefined ? ['index','withdraw'] :
      ['index','drop','add','why','decision','scenario','impact'])
    const i=change.index
    if (typeof i!=='number' || !Number.isSafeInteger(i) || i<0 || i>=rows.length || edits.has(i))
      throw new Error('Invalid or repeated draft index')
    edits.set(i,change)
  }
  if (edits.size!==rows.length) throw new Error('Account for each original finding once')
  const final:unknown[]=[]
  const plan=rows.map((original,index)=>{
    const change=edits.get(index)!
    if (change.withdraw!==undefined) return {index,withdraw:reason(change.withdraw),output:null}
    const output=final.length
    final.push(edit(original,change))
    return {index,output,why:change.why}
  })
  for (const finding of findings) {
    final.push(fields(finding,['decision','scenario','impact','refs']))
  }
  const answer={requestId:request.id,findings:final,limitations,goals,contrast}
  const initial=check(context,request.mode,draft)
  const verified=check(context,request.mode,answer)
  const comparisons=compare(initial,verified)
  return {answer,changes:[
    ...plan.map(row=>({...row,...comparisons.claim(row.index,row.output)})),
    ...findings.map((_,i)=>comparisons.claim(null,final.length-findings.length+i)),
  ],limitations:comparisons.limitations,draftErrors:comparisons.draftErrors,errors:verified.result.errors,
    progress:progress({request,result:{...verified.result,bound:true,partial:context.partial}})}
}

// The author supplies correspondence. Never guess identity from overlap,
// output order, or an F number assigned after filtering.
export function compare(initial:Check,verified:Check) {
  function claim(index:number|null,output:number|null) {
    const before=index===null ? undefined : initial.claims[index]
    const after=output===null ? undefined : verified.claims[output]
    if ((index!==null && !before) || (output!==null && !after))
      throw new Error('Unknown finding index in draft or candidate')
    return {index,output,delivered:output===null ? null : verified.delivery.get(output)??null,
      ...difference(before,after),invalidBefore:before?.invalid,invalidAfter:after?.invalid}
  }
  const a=new Set(initial.result.limitations),b=new Set(verified.result.limitations)
  return {claim,draftErrors:initial.result.errors,limitations:{removed:[...a].filter(s=>!b.has(s)),added:[...b].filter(s=>!a.has(s))}}
}
