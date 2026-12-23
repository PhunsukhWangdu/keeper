import { specimen } from './review.js'
import { score, type Observation } from './scoring.js'
import type { openStore } from './store.js'

function strings(value:unknown) {
  if (!Array.isArray(value) || value.some(s=>typeof s!=='string' || !s.trim() || s.trim()!==s || /^(false|exception):/.test(s)) || new Set(value).size!==value.length)
    throw new Error('Expected distinct root labels')
  return value as string[]
}

// Independent host mapping: finding ID -> root label, or an explicit disposition.
export function compareReports(store:ReturnType<typeof openStore>, repo:string, axis:'models'|'methods', data:Record<string,unknown>) {
  const required = strings(data.required), serious = strings(data.serious)
  if (serious.some(root=>!required.includes(root))) throw new Error('Unknown serious label')
  function measure(id: unknown, labels:unknown) {
    if (typeof id !== 'string' || !labels || typeof labels!=='object' || Array.isArray(labels))
      throw new Error('Expected run and independent judgments')
    const {request,result} = store.load(id)
    if (request.mode!=='eval' || !result?.model?.trim()) throw new Error('Need named eval answers')
    const judgments = labels as Record<string,unknown>
    const facts:Observation = {hit:[],falsePositives:[],exceptions:[],pending:0,failed:result.status!=='reviewed'}
    if (Object.keys(judgments).some(key=>!result.findings.some(f=>f.id===key))) throw new Error('Unknown finding')
    for (const finding of result.findings) {
      const label = judgments[finding.id]
      if (typeof label==='string' && required.includes(label)) facts.hit.push(label)
      else if (typeof label==='string' && /^false:\S.*$/.test(label) && label===label.trim()) facts.falsePositives.push(label)
      else if (typeof label==='string' && /^exception:\S.*$/.test(label) && label===label.trim()) facts.exceptions.push(label)
      else facts.pending++
    }
    const {fixed,settings,bytes,changes,withoutScope} = specimen(repo,request,store.snapshot(request))
    return {fixed,changes,withoutScope,summary:{id,settings,bytes,model:result.model.trim(),digest:request.digest,waitMs:result.responseWaitAndCheckMs,
      cost:result.cost, status:result.status, facts, judgments}}
  }
  const {fixed,changes,withoutScope,summary:before} = measure(data.baseline,data.before)
  const {fixed:other,withoutScope:otherBody,summary:after} = measure(data.candidate,data.after)
  if (axis==='models') {
    if (before.model===after.model || before.digest!==after.digest) throw new Error('Need different adapters and identical packets')
  } else {
    if (before.model!==after.model || fixed!==other) throw new Error('Need the same adapter and frozen input')
    if (before.digest===after.digest) throw new Error('No effective change to the supplied review')
  }
  const metrics = score([{run:before.id,required,serious,baseline:before.facts,candidate:after.facts}])
  const scopeOnly = axis==='methods' && withoutScope===otherBody
  return {changes,result:{before,after,required,serious,metrics,scopeOnly}}
}
