import { backtrack } from './backtrack.js'
import { createHash } from 'node:crypto'
import { readChain, missingLinks, roles, traceChain, type Role } from './chain.js'
import { isolation } from './critique.js'
import { citationUses, groups, observations } from './diagnosis.js'
import { lesson } from './checks.js'
import { citations, locationKey } from './citations.js'
import { collect } from './evidence.js'
import type { Local } from './local.js'
import { bind, check as inspect, restore, statement, version } from './review.js'
import type { Report } from './store.js'
import { windows } from './windows.js'

// Independent adjudication after a review. The host supplies the behavioral
// reason and a legitimate counterexample. Keeper measures only evidence access.
export function derive(repo:string, run:Report, local:Local|undefined,
    data:Record<string,unknown>) {
  const {feedback,check,comparison,basis,exception,refs,method,observedIn} = data
  const entry = typeof feedback==='number' && Number.isSafeInteger(feedback) ? run.feedback[feedback-1] : undefined
  if (!entry || !('kind' in entry)) throw new Error('Expected valid feedback')
  if (typeof basis!=='string' || !basis.trim() || typeof exception!=='string' || !exception.trim())
    throw new Error('Provide independent grounds and a legitimate exception')
  const {request} = run
  const context = restore(repo,request,local)
  const {evidence,read} = context
  const {draft,critiques,draftIndex}=data
  const traceDraft=data.backtrack===true
  const revision=data.revise===true
  if ((traceDraft || revision || critiques!==undefined || draftIndex!==undefined) &&
      ((!traceDraft && !revision && typeof critiques!=='string') || draft===undefined || !Number.isSafeInteger(draftIndex)))
    throw new Error('Provide a specific draftIndex, the draft and a requested comparison')
  if (draft!==undefined && (typeof draft!=='string' || comparison!=='chain'))
    throw new Error('Use original draft text with an evidence chain')
  const {scopeInput,range,contract} = evidence
  const index = citations(read).index
  const original = index(windows(evidence))
  const receipt = {version,source:request.id,digest:request.digest,feedback,entry,basis,exception,observedIn}

  // An independently confirmed miss can point at the original observation.
  // Keep the host's assessment separate from what that reviewer actually cited.
  type Reference = ReturnType<typeof original.resolve> & {role?:Role}
  const locations = ():Reference[] => {
    if (comparison==='chain') {
      if ((entry.kind!=='missed' && draft===undefined) || observedIn!==undefined)
        throw new Error('Provide a reproduced miss or a draft comparison, with independent evidence for each link')
      const chain=readChain(refs,ref=>{
        if (!ref || typeof ref!=='object' || Array.isArray(ref)) throw new Error('Expected a citation')
        return original.resolve(ref as Record<string,unknown>,'quote',false)
      },locationKey)
      // A historical miss may have had no designated contract. The judge
      // can now identify one, but cannot retroactively insert it in the packet.
      const sources=contract ? [contract.path] : [...new Set(chain.requirement
        .filter(ref=>ref.side==='before').map(ref=>ref.path))]
      if (!sources.some(source=>!missingLinks(chain,r=>r,source).length))
        throw new Error('Expected a baseline requirement and target implementation for each link')
      return roles.flatMap(role=>chain[role].map(row=>({...row,role})))
    }
    if (observedIn!==undefined) {
      if (entry.kind!=='missed' || refs!==undefined)
        throw new Error('Use a missed report and either observedIn or independent refs')
      const row = [...observations(run.result)].find(item=>item.label===observedIn)
      if (!row?.text || !row.refs.length) throw new Error('Expected a cited observation')
      return row.refs.map(ref=>original.resolve(ref,'line',false))
    }
    if (entry.kind==='confirmed' && method==='flow' && refs===undefined) {
      const finding = run.result?.findings.find(f=>f.id===entry.finding)
      if (finding?.refs.length) return finding.refs.map(ref=>original.resolve(ref,'line',false))
    }
    if (entry.kind!=='missed' || !Array.isArray(refs) || !refs.length)
      throw new Error('Expected a confirmed finding or a missed issue with independent citations')
    return refs.map(ref=>original.resolve(ref,'quote',false))
  }
  const finalRows = [...groups(run.result)]
  const uses = citationUses(finalRows)
  const labels = locations().map(label=>({...label,usedIn:uses(label)}))
  function measure(options:typeof scopeInput) {
    const packet = collect(repo,range.base,range.after,contract?.path,options,local,{citation:request.citation}).evidence
    const view = index(windows(packet))
    return labels.map(label=>view.resolve(label,'line',false).visible)
  }
  if (method!==undefined) {
    if (method!=='flow' || check!==undefined || comparison!==undefined)
      throw new Error('Compare flow separately from check lessons')
    // Compare the cheaper edit windows first. Do not attribute a gain to
    // following links if sharing the changed text alone already supplies it.
    const baseline = labels.map(l=>l.visible)
    const edits = measure({...scopeInput,method:'edits'})
    const linked = measure({...scopeInput,method})
    const improves = (a:boolean[],b:boolean[])=>b.some((v,i)=>v && !a[i]) && a.every((v,i)=>!v || b[i])
    const suggested = improves(baseline,edits) ? (improves(edits,linked) ? method : 'edits')
      : improves(baseline,linked) ? method : null
    const result = {...receipt,trial:method,method:suggested,
      evidence:labels.map(({visible,...location},i)=>({...location,original:visible,edits:edits[i],flow:linked[i],
        candidate:suggested===method ? linked[i] : suggested==='edits' ? edits[i] : visible}))}
    return {changes:evidence.changes,result}
  }
  if (typeof check!=='string' || typeof comparison!=='string' || check.includes(':') || comparison.includes(':'))
    throw new Error('Expected check and comparison names')
  const name = check+':'+comparison
  lesson(name)
  const direct = measure({...scopeInput,lesson:name})
  const extended = direct.every(Boolean) ? direct : measure({...scopeInput,lesson:name+':trace'})
  const trace = extended.some((shown,i)=>shown && !direct[i]) && direct.every((shown,i)=>!shown || extended[i])
  // The host keeps the raw draft and establishes when it was produced.
  // Recheck, never accept the host's cached diagnosis or align rows by order.
  function compareDraft(raw:string) {
    const answer=bind(request,raw)
    const checked=inspect(context,request.mode,answer)
    const {claims,result}=checked
    const reader=isolation(request,raw,answer,checked)
    if (revision || traceDraft) {
      if (typeof draftIndex!=='number' || !claims[draftIndex] || !Array.isArray(answer.findings))
        throw new Error('Expected a draft finding index starting at 0')
      statement(answer.findings[draftIndex])
    }
    const rows=[
      ...claims.map(({index,refs})=>({label:'draft['+index+']',refs})),
      ...observations(result),
    ]
    const draftUses=citationUses(rows)
    const draftLabels=labels.map(ref=>({...ref,usedIn:draftUses(ref)}))
    const {cited}=traceChain(draftLabels,rows)
    // The adjudicator picks the draft statement. Only finding-specific
    // feedback supplies a counterpart. A missed issue has no final row.
    function comparisonFor(index:number) {
      const delivered=receipt.entry.finding ?? null
      const changes=labels.map((row,i)=>({
        role:row.role,initial:draftLabels[i].usedIn.includes('draft['+index+']'),
        final:delivered!==null && row.usedIn.includes(delivered),
      }))
      const positions=(initial:boolean,final:boolean)=>delivered===null ? null :
        changes.flatMap((r,i)=>r.initial===initial && r.final===final ? [i] : [])
      const byRole=(indices:number[]|null)=>indices && roles.filter(role=>indices.some(i=>changes[i].role===role))
      const removed=positions(true,false), added=positions(false,true)
      const summary={index,delivered,focus:roles.filter(role=>changes.some(r=>r.role===role && !r.initial)),
        gained:byRole(added),lost:byRole(removed)}
      return {summary,retained:positions(true,true),removed,added}
    }
    function compareRevision(index:number) {
      const {summary,...evidence}=comparisonFor(index)
      const state=run.verification?.find(row=>row.finding===summary.delivered)?.state
      // A conflicting or damaged record cannot justify recommending
      // preservation. A pending claim can still have independent feedback.
      const contested=state==='refuted' || state==='disputed' || state==='damaged' ||
        run.feedback.some(row=>'state' in row || (row.finding===summary.delivered &&
          (row.kind==='false-positive' || row.kind==='exception')))
      return {...summary,...evidence,contested}
    }
    function compareOpinion(input:string) {
      const review=reader.read(input).find(row=>row.index===draftIndex)
      if (!review) throw new Error('Missing critique for the selected draftIndex')
      const {index,reply}=review
      return {...comparisonFor(index).summary,sha256:createHash('sha256').update(input).digest('hex'),
        state:reply.state,role:reply.state==='gap' ? reply.role : undefined}
    }
    // Replay the bounded table before consulting the independent labels.
    // Credit a lead only when the other endpoint is in this exact claim.
    function compareLinks(index:number) {
      const {table,shown}=backtrack(context,checked)
      const refs=new Set(claims[index].refs.map(locationKey))
      const adjacent=new Set<string>()
      for (const {at,to} of shown) {
        if (refs.has(at)) adjacent.add(to)
        if (refs.has(to)) adjacent.add(at)
      }
      const linked=labels.flatMap((label,i)=>{
        const key=locationKey(label)
        return !refs.has(key) && adjacent.has(key) ? [i] : []
      })
      return {...comparisonFor(index).summary,partial:table.partial,omitted:table.omitted,
        sha256:createHash('sha256').update(JSON.stringify(table)).digest('hex'),
        linked,roles:roles.filter(role=>linked.some(i=>labels[i].role===role))}
    }
    return {source:'host',sha256:reader.sha256,cited,
      critique:typeof critiques==='string' ? compareOpinion(critiques) : undefined,
      backtrack:traceDraft ? compareLinks(draftIndex as number) : undefined,
      revision:revision ? compareRevision(draftIndex as number) : undefined,
      errors:result.errors.length,
      invalid:claims.flatMap(({index,invalid})=>invalid.map(issue=>({finding:index,...issue})))}
  }
  const chain=comparison==='chain' ? {
    originalContract:contract?.path ?? null,
    ...traceChain(labels,finalRows),
    draft:draft===undefined ? undefined : compareDraft(draft),
  } : undefined
  const result = {...receipt,chain,lesson:trace ? name+':trace' : name,
    evidence:labels.map(({visible,...location},i)=>({...location,original:visible,
      direct:direct[i],candidate:trace ? extended[i] : direct[i]}))}
  return {changes:evidence.changes,result}
}
