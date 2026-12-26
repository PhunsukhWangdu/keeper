import { citationUses, observations } from './diagnosis.js'
import { lesson } from './checks.js'
import { citations } from './citations.js'
import { collect } from './evidence.js'
import type { Local } from './local.js'
import { restore, version } from './review.js'
import type { FeedbackRow, Run } from './store.js'
import { windows } from './windows.js'

// Independent adjudication after a review. The host supplies the behavioral
// reason and a legitimate counterexample. Keeper measures only evidence access.
export function derive(repo:string, run:Run & {feedback:FeedbackRow[]}, local:Local|undefined,
    data:Record<string,unknown>) {
  const {feedback,check,comparison,basis,exception,refs,method,observedIn} = data
  const entry = typeof feedback==='number' && Number.isSafeInteger(feedback) ? run.feedback[feedback-1] : undefined
  if (!entry || !('kind' in entry)) throw new Error('Expected valid feedback')
  if (typeof basis!=='string' || !basis.trim() || typeof exception!=='string' || !exception.trim())
    throw new Error('Provide independent grounds and a legitimate exception')
  const {request} = run
  const {evidence,read} = restore(repo,request,local)
  const {scopeInput,range,contract} = evidence
  const index = citations(read).index
  const original = index(windows(evidence))
  const receipt = {version,source:request.id,digest:request.digest,feedback,entry,basis,exception,observedIn}

  // An independently confirmed miss can point at the original observation.
  // Keep the host's assessment separate from what that reviewer actually cited.
  const locations = () => {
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
  const uses = citationUses(run.result)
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
  const result = {...receipt,lesson:trace ? name+':trace' : name,
    evidence:labels.map(({visible,...location},i)=>({...location,original:visible,
      direct:direct[i],candidate:trace ? extended[i] : direct[i]}))}
  return {changes:evidence.changes,result}
}
