#!/usr/bin/env node
import { message } from './messages.js'
import type { Readable } from 'node:stream'
import { constants, realpathSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { lessonSyntax } from './checks.js'
import { assessment, verification, openClaim } from './assessment.js'
import { revise } from './revision.js'
import { preflight } from './preflight.js'
import { probe } from './probe.js'
import { experiment, diagnose, selected } from './experiments.js'
import { audit } from './tasks.js'
import { capture } from './local.js'
import { repository } from './git.js'
import { collect } from './evidence.js'
import { currentFormat, feedback, prepare, replay, revisit, review, restore, show } from './review.js'
import { openStore } from './store.js'
import { report } from './report.js'

const usage = `keeper <command> [--repo DIR]
  init [--head REV]
  plan --intent TEXT
  audit --focus TEXT [--base REV] [--head REV]
  review --task ID [--head REV | --worktree] [--mode daily] [--format prompt]
  probe RUN --allow-run --image sha256:... --entry FILE [--include FILE]
  observations RUN
  rsi diagnose RUN | rsi coverage RUN | rsi log
  rsi learn RUN [--draft-file FILE [--critique-file FILE] [--backtrack] [--revise]] < incident.json
  rsi freeze|models|methods < judge.json
  rsi trial|shadow|judge|select|rollback ROUND [--approve] < input.json
  sample
  prefer ID A|B|tie|both-wrong|unknown [--note TEXT]
  show RUN --path FILE [--side before|after] [--format ids]
  review (--base REV --head REV | --staged | --worktree [--base REV] [--include FILE]) [--lesson ${lessonSyntax}] [--citation quote|line|id] [--method context|edits|numbered|flow] [--follow] [--goal TEXT] [--intent TEXT] [--disable CHECK] [--contract PATH] [--mode eval|daily] [--format json|prompt]
  preflight RUN [--isolate INDEX | [--backtrack] [--revise]] < draft.json
  preflight RUN --draft-file FILE --pair I:J [--pair I:J ...] [--format note] < candidate.json
  preflight RUN --format prompt [--control | [--backtrack] [--critique-file FILE] [--revise]] < draft.json
  preflight RUN --format note --critique-file FILE < draft.json
  revise RUN --draft-file FILE < changes.json
  answer RUN [--model NAME] [--format json|markdown] < answer.json
  report RUN [--format json|markdown]
  verify RUN --finding F1
  assess RUN --finding F1 --reviewer NAME < assessment.json
  replay RUN
  revisit RUN [--finding F1]
  feedback RUN missed --note TEXT
  feedback RUN confirmed|false-positive|exception --finding F1 [--note TEXT]
  runs`

const maxResponse=1024 * 1024

async function response(input:Readable=process.stdin) {
  // All JSON inputs must round-trip without substituting damaged bytes.
  const decoder = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true })
  const timer = setTimeout(() => input.destroy(new Error('response timed out')), 120_000)
  try {
    let text = ''
    function append(chunk:string) {
      text += chunk
      if (text.length > maxResponse) throw new Error('response too large')
    }
    for await (const chunk of input) append(decoder.decode(chunk,{stream:true}))
    append(decoder.decode())
    return text
  } finally {
    clearTimeout(timer)
  }
}

async function readOriginal(path:string) {
  // Validate and read the same handle. Opening a FIFO must not wait for a writer.
  const file=await open(path,constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    if (!(await file.stat()).isFile()) throw new Error('Expected a regular input file')
    return await response(file.createReadStream({autoClose:false}))
  } finally {
    await file.close()
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string', default: '.' }, help: { type: 'boolean' },
      base: { type: 'string' }, head: { type: 'string' }, contract: { type: 'string' },
      mode: { type: 'string' }, format: { type: 'string' }, model: { type: 'string' },
      'allow-run':{type:'boolean'}, image:{type:'string'}, entry:{type:'string'},
      'draft-file':{type:'string'}, 'critique-file':{type:'string'}, isolate:{type:'string'},
      pair:{type:'string',multiple:true}, revise:{type:'boolean'},backtrack:{type:'boolean'}, control:{type:'boolean'}, approve:{type:'boolean'}, selected:{type:'boolean'},
      lesson:{type:'string'}, citation:{type:'string'}, goal:{type:'string',multiple:true}, follow:{type:'boolean'}, method:{type:'string'}, task:{type:'string'}, focus:{type:'string'},
      staged: {type:'boolean'}, worktree: {type:'boolean'}, include: {type:'string',multiple:true},
      intent: {type:'string'}, disable: {type:'string', multiple:true}, path: {type:'string'}, side:{type:'string'},
      reviewer:{ type:'string' }, finding: { type: 'string' }, note: { type: 'string' },
    },
  })
  if (values.help) return console.log(usage)
  const [command, id, kind] = positionals
  const { base, head, contract, mode = 'eval', format = 'json', model, finding, note = '' } = values
  const repo = realpathSync.native(values.repo)
  const options = new Map([
    ['rsi', id==='select' ? ['approve'] : id==='learn' ? ['draft-file','critique-file','backtrack','revise'] : []],
    ['probe',['allow-run','image','entry','include']], ['observations',[]],
    ['plan',['intent']], ['audit',['focus','base','head']], ['sample',[]], ['prefer',['note']],
    ['init', ['head']], ['show',['path','side','format']],
    ['review', ['lesson','citation','method','follow','goal','selected', 'task', 'staged', 'worktree', 'include', 'intent', 'disable', 'base', 'head', 'contract', 'mode', 'format']], ['answer', ['model', 'format']],
    ['revise',['draft-file']],
    ['preflight',['format','draft-file','pair','revise','backtrack','control','isolate','critique-file']], ['verify',['finding']], ['assess',['finding','reviewer']],
    ['report', ['format']], ['replay', []], ['revisit', ['finding']], ['feedback', ['finding', 'note']], ['runs', []],
  ])
  const allowed = options.get(command)
  const count = command === 'rsi' ? (['freeze','models','methods','log'].includes(id) ? 2 : 3) : ['feedback','prefer'].includes(command) ? 3 : ['runs', 'review','init','sample','audit','plan'].includes(command) ? 1 : 2
  if (!allowed || positionals.length !== count || Object.keys(values).some(k => k !== 'repo' && !allowed.includes(k))) {
    throw new Error(usage)
  }

  if (command === 'review') {
    const protocol = currentFormat(values.citation)
    const { staged, worktree, include, intent, disable } = values
    const task = values.task !== undefined
    if (task && (intent !== undefined || base !== undefined || staged)) throw new Error(usage)
    const target = head ?? (task && !worktree ? 'HEAD' : undefined)
    if (Number(!!staged) + Number(!!worktree) + Number(!!target) !== 1 || (target && !base && !task)
        || (staged && base !== undefined) || (include && !worktree) || (intent !== undefined && !intent.trim())
        || !['json', 'prompt'].includes(format) || (mode !== 'eval' && mode !== 'daily')) throw new Error(usage)
    const store = format === 'prompt' || task || values.selected ? openStore(repo) : undefined
    try {
      const git = repository(repo)
      const plan = task ? store!.tasks.get(values.task!) : undefined
      const start = plan?.base ?? base ?? 'HEAD'
      const history = plan ? audit(git, plan.intent, start === 'empty' ? undefined : start, target) : undefined
      if (history?.end === 'empty' && !worktree) throw new Error('No target commit. Use --worktree for an initial review.')
      if (history && history.from !== start) throw new Error('Task start is not an ancestor of target')
      const local = staged || worktree ? capture(git, staged ? 'staged' : 'worktree', start, include ?? [], plan?.base === 'empty') : undefined
      const method = values.method
      if (method!==undefined && method!=='context' && method!=='edits' && method!=='numbered' && method!=='flow') throw new Error(usage)
      if (values.goal?.some(goal=>!goal.trim())) throw new Error('Expected a nonempty goal')
      const scope: import('./evidence.js').Scope = {lesson:values.lesson,method,follow:values.follow,goals:values.goal,strategy: values.selected ? selected(store!) : undefined, intent: plan?.intent ?? intent, task: plan?.id, history: mode === 'daily' ? history : undefined, disabled:disable}
      const { evidence,read } = collect(repo, start, history?.end ?? target ?? '', contract, scope, local, {index:store?.index,citation:protocol.citation})
      if (!store || format === 'json') return console.log(JSON.stringify({...evidence,citation:protocol.citation}, null, 2))
      const { request, text } = prepare(evidence, mode, undefined, protocol,read)
      store.save(request, local)
      return console.log(text)
    } finally { store?.close() }
  }

  if (command==='preflight') {
    if (values.pair!==undefined || values['draft-file']!==undefined) {
      if (values['draft-file']===undefined || !values.pair?.every(p=>/^(0|[1-9][0-9]*):(-|0|[1-9][0-9]*)$/.test(p))
          || !['json','note'].includes(format) || values.isolate!==undefined || values.revise) throw new Error(usage)
    }
    if ((values.backtrack || values.revise) && (values.control || values.isolate!==undefined || format==='note')) throw new Error(usage)
    if (format==='json') {
      if (values.control || values['critique-file']!==undefined ||
          (values.isolate!==undefined && !/^(0|[1-9][0-9]*)$/.test(values.isolate))) throw new Error(usage)
    } else if (format==='note') {
      if ((values['critique-file']===undefined)===(values.pair===undefined) || values.control || values.isolate!==undefined)
        throw new Error(usage)
    } else if (format!=='prompt' || values.isolate!==undefined ||
        (values.control && values['critique-file']!==undefined)) throw new Error(usage)
  } else if (command==='show' ? values.format!==undefined && format!=='ids' : !['json', 'markdown'].includes(format)) throw new Error(usage)
  const store = openStore(repo)
  try {
    if (command === 'rsi') {
      const decode=id==='learn' ? message : JSON.parse
      const data = ['diagnose','coverage','log'].includes(id) ? {} : decode(await response())
      if (id==='learn') {
        // Read each original input under its own bound. Only a host option
        // can name a file, never a field in the submitted incident.
        for (const name of ['backtrack','revise'] as const) {
          if (data?.[name]!==undefined) throw new Error('Request the comparison with --'+name)
          if (values[name]) data[name]=true
        }
        if (data?.draft!==undefined) throw new Error('Pass the original draft with --draft-file')
        if (data?.critiques!==undefined) throw new Error('Pass the original critiques with --critique-file')
        if (values['draft-file']!==undefined) data.draft=await readOriginal(values['draft-file'])
        if (values['critique-file']!==undefined) data.critiques=await readOriginal(values['critique-file'])
      }
      const output = id === 'diagnose' ? diagnose(store,kind) : experiment(store,repo,id,kind,data,!!values.approve)
      return console.log(JSON.stringify(output,null,2))
    }
    if (command === 'plan') return console.log(JSON.stringify(store.tasks.plan(repository(repo),store.index,values.intent)))
    if (command === 'audit') return console.log(JSON.stringify(audit(repository(repo),values.focus ?? 'architecture',base,head),null,2))
    if (command === 'sample') return console.log(JSON.stringify(store.preferences.sample(console.error),null,2))
    if (command === 'prefer') return console.log(JSON.stringify(store.preferences.prefer(id,kind,note)))
    if (command === 'init') return console.log(JSON.stringify(store.index.scan(repository(repo),head), null, 2))
    if (command === 'runs') return console.log(JSON.stringify(store.list(), null, 2))
    if (command==='preflight' || command==='revise') {
      const path=values['draft-file']
      if (command==='revise' && path===undefined) throw new Error(usage)
      const input=await response()
      const {request,result}=store.load(id)
      if (result) throw new Error('Already answered. Replay to start a fresh run.')
      const local=store.snapshot(request)
      if (path!==undefined && command==='revise') {
        const expanded=revise(request,restore(repo,request,local),await readOriginal(path),input)
        if (JSON.stringify(expanded.answer).length+1>maxResponse) throw new Error('Expanded response too large')
        return console.log(JSON.stringify(expanded))
      }
      const pairs=values.pair?.map(p=>{
        const [index,output]=p.split(':')
        return {index:Number(index),output:output==='-' ? null : Number(output)}
      })
      return console.log(preflight(repo,request,local,input,format,{
        comparison:path!==undefined && pairs ? {raw:await readOriginal(path),pairs} : undefined,
        revision:values.revise,
        backtrack:values.backtrack,control:values.control,
        isolate:values.isolate===undefined ? undefined : Number(values.isolate),
        critiques:values['critique-file']===undefined ? undefined : await readOriginal(values['critique-file']),
      }))
    }
    const run = store.load(id)
    if (command==='verify' || command==='assess') {
      if (!finding) throw new Error(usage)
      const task=verification(repo,run,store.snapshot(run.request),finding)
      if (command==='verify') return console.log(task.prompt)
      if (!values.reviewer?.trim()) throw new Error('Expected --reviewer')
      store.assess(id,assessment(task,values.reviewer,JSON.parse(await response())))
      return console.log(JSON.stringify(store.withFeedback(run).verification?.find(v=>v.finding===finding),null,2))
    }
    if (command === 'observations') {
      const records = store.observations(id)
      if (records.some(value=>value.state==='damaged')) process.exitCode = 1
      return console.log(JSON.stringify(records,null,2))
    }
    if (command === 'probe') {
      if (run.request.mode !== 'daily') throw new Error('Use a daily review for runtime evidence')
      const evidence = probe(restore(repo,run.request,store.snapshot(run.request)),{...values,allowRun:values['allow-run']})
      store.observe(id,evidence)
      if (evidence.state === 'incomplete') process.exitCode = 1
      return console.log(JSON.stringify(evidence,null,2))
    }
    if (command === 'show') {
      const { path, side = 'after' } = values
      if (!path || (side !== 'after' && side !== 'before')) throw new Error(usage)
      return process.stdout.write(show(repo,run.request,store.snapshot(run.request),side,path,format==='ids'))
    }
    if (command === 'replay' || command === 'revisit') {
      const local=store.snapshot(run.request)
      const next = command==='replay' ? replay(repo,run.request,local) :
        revisit(repo,run,local,finding===undefined ? undefined : openClaim(store.withFeedback(run),finding))
      store.save(next.request)
      return console.log(next.text)
    }
    if (command === 'answer') {
      if (run.result) throw new Error('Already answered. Replay to start a fresh run.')
      const result = await review(repo, run.request, response, model, store.snapshot(run.request))
      if (result.bound) store.finish(run.request, result)
      if (result.errors.length) process.exitCode = 1
      return console.log(report(store.withFeedback({ ...run, result }), format))
    }
    if (command === 'feedback') {
      store.add(id, feedback(run.result, kind, finding, note))
      return console.log(JSON.stringify(store.withFeedback(run).feedback))
    }
    console.log(report(store.withFeedback(run), format))
  } finally {
    store.close()
  }
}

main().catch(error => {
  console.error('keeper:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
