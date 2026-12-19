#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { capture } from './local.js'
import { repository } from './git.js'
import { collect } from './evidence.js'
import { feedback, prepare, replay, review, restore } from './review.js'
import { openStore } from './store.js'
import { report } from './report.js'

const usage = `keeper <command> [--repo DIR]
  init [--head REV]
  show RUN --path FILE [--side before|after]
  review (--base REV --head REV | --staged | --worktree [--base REV] [--include FILE]) [--intent TEXT] [--disable CHECK] [--contract PATH] [--mode eval|daily] [--format json|prompt]
  answer RUN [--model NAME] [--format json|markdown] < answer.json
  report RUN [--format json|markdown]
  replay RUN
  feedback RUN missed --note TEXT
  feedback RUN confirmed|false-positive|exception --finding F1 [--note TEXT]
  runs`

async function response() {
  const timer = setTimeout(() => process.stdin.destroy(new Error('response timed out')), 120_000)
  try {
    let text = ''
    for await (const chunk of process.stdin.setEncoding('utf8')) {
      text += chunk
      if (text.length > 1024 * 1024) throw new Error('response too large')
    }
    return text
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string', default: '.' }, help: { type: 'boolean' },
      base: { type: 'string' }, head: { type: 'string' }, contract: { type: 'string' },
      mode: { type: 'string' }, format: { type: 'string' }, model: { type: 'string' },
      staged: {type:'boolean'}, worktree: {type:'boolean'}, include: {type:'string',multiple:true},
      intent: {type:'string'}, disable: {type:'string', multiple:true}, path: {type:'string'}, side:{type:'string'},
      finding: { type: 'string' }, note: { type: 'string' },
    },
  })
  if (values.help) return console.log(usage)
  const [command, id, kind] = positionals
  const { base, head, contract, mode = 'eval', format = 'json', model, finding, note = '' } = values
  const repo = realpathSync.native(values.repo)
  const options = new Map([
    ['init', ['head']], ['show',['path','side']],
    ['review', ['staged', 'worktree', 'include', 'intent', 'disable', 'base', 'head', 'contract', 'mode', 'format']], ['answer', ['model', 'format']],
    ['report', ['format']], ['replay', []], ['feedback', ['finding', 'note']], ['runs', []],
  ])
  const allowed = options.get(command)
  const count = command === 'feedback' ? 3 : ['runs', 'review','init'].includes(command) ? 1 : 2
  if (!allowed || positionals.length !== count || Object.keys(values).some(k => k !== 'repo' && !allowed.includes(k))) {
    throw new Error(usage)
  }

  if (command === 'review') {
    const { staged, worktree, include, intent, disable } = values
    if (Number(!!staged) + Number(!!worktree) + Number(!!head) !== 1 || (head && !base)
        || (staged && base !== undefined) || (include && !worktree) || (intent !== undefined && !intent.trim())
        || !['json', 'prompt'].includes(format) || (mode !== 'eval' && mode !== 'daily')) throw new Error(usage)
    const local = staged || worktree ? capture(repository(repo), staged ? 'staged' : 'worktree', base ?? 'HEAD', include ?? []) : undefined
    const store = format === 'prompt' ? openStore(repo) : undefined
    try {
      const { evidence } = collect(repo, base ?? 'HEAD', head ?? '', contract, {intent, disabled:disable}, local, store?.index)
      if (!store) return console.log(JSON.stringify(evidence, null, 2))
      const { request, text } = prepare(evidence, mode)
      store.save(request, local)
      return console.log(text)
    } finally { store?.close() }
  }

  if (!['json', 'markdown'].includes(format)) throw new Error(usage)
  const store = openStore(repo)
  try {
    if (command === 'init') return console.log(JSON.stringify(store.index.scan(repository(repo),head), null, 2))
    if (command === 'runs') return console.log(JSON.stringify(store.list(), null, 2))
    const run = store.load(id)
    if (command === 'show') {
      const { path, side = 'after' } = values
      if (!path || (side !== 'after' && side !== 'before') || run.request.mode !== 'daily') throw new Error(usage)
      const file = restore(repo, run.request, store.snapshot(run.request)).read(side, path)
      if (!file) throw new Error('Unavailable or excluded')
      return process.stdout.write(file.text)
    }
    if (command === 'replay') {
      const next = replay(repo, run.request, store.snapshot(run.request))
      store.save(next.request)
      return console.log(next.text)
    }
    if (command === 'answer') {
      if (run.result) throw new Error('Already answered. Replay to start a fresh run.')
      const result = await review(repo, run.request, response, model, store.snapshot(run.request))
      if (result.bound) store.finish(run.request, result)
      if (result.errors.length) process.exitCode = 1
      return console.log(report({ ...run, result }, format))
    }
    if (command === 'feedback') {
      store.add(id, feedback(run.result, kind, finding, note))
      return console.log(JSON.stringify(store.load(id).feedback))
    }
    console.log(report(run, format))
  } finally {
    store.close()
  }
}

main().catch(error => {
  console.error('keeper:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
