import { lesson } from './checks.js'
import { citations } from './citations.js'
import { collect } from './evidence.js'
import type { Local } from './local.js'
import { restore, version } from './review.js'
import type { FeedbackRow, Run } from './store.js'
import { windows } from './windows.js'

// Independent adjudication after a miss. The host supplies the behavioral
// reason and a legitimate counterexample. Keeper measures only evidence access.
export function derive(repo:string, run:Run & {feedback:FeedbackRow[]}, local:Local|undefined,
    data:Record<string,unknown>) {
  const {feedback,check,comparison,basis,exception,refs} = data
  const entry = typeof feedback==='number' && Number.isSafeInteger(feedback) ? run.feedback[feedback-1] : undefined
  if (!entry || !('kind' in entry) || entry.kind!=='missed') throw new Error('Expected a missed feedback entry')
  if (typeof basis!=='string' || !basis.trim() || typeof exception!=='string' || !exception.trim())
    throw new Error('Provide independent grounds and a legitimate exception')
  if (typeof check!=='string' || typeof comparison!=='string' || check.includes(':') || comparison.includes(':'))
    throw new Error('Expected check and comparison names')
  const name = check+':'+comparison
  lesson(name)
  if (!Array.isArray(refs) || !refs.length) throw new Error('Cite the missed evidence')
  const {request} = run
  const {evidence,read} = restore(repo,request,local)
  const {scopeInput,range,contract} = evidence
  const index = citations(read).index
  const original = index(windows(evidence))
  // These are host-supplied snapshot labels, never additions to an eval
  // answer. Verify the whole location even if the packet did not show it.
  const labels = refs.map(ref=>original.resolve(ref,'quote',false))
  function measure(candidate:string) {
    const packet = collect(repo,range.base,range.after,contract?.path,
      {...scopeInput,lesson:candidate},local).evidence
    const view = index(windows(packet))
    return labels.map(label=>view.resolve(label,'line',false).visible)
  }
  const direct = measure(name)
  const extended = direct.every(Boolean) ? direct : measure(name+':trace')
  const trace = extended.some((shown,i)=>shown && !direct[i])
  const result = {version,source:request.id,digest:request.digest,feedback,entry,basis,exception,
    lesson:trace ? name+':trace' : name,
    evidence:labels.map(({visible,...location},i)=>({...location,original:visible,
      direct:direct[i],candidate:extended[i]}))}
  return {changes:evidence.changes,result}
}
