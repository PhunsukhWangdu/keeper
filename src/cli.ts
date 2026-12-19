#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { collect } from './evidence.js'
import { feedback, prepare, replay, review } from './review.js'
import { openStore } from './store.js'
import { report } from './report.js'

const usage = `keeper <command> [--repo DIR]
  review --base REV --head REV [--contract PATH] [--mode eval|daily] [--format json|prompt]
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
      finding: { type: 'string' }, note: { type: 'string' },
    },
  })
  if (values.help) return console.log(usage)
  const [command, id, kind] = positionals
  const { base, head, contract, mode = 'eval', format = 'json', model, finding, note = '' } = values
  const repo = realpathSync.native(values.repo)
  const options = new Map([
    ['review', ['base', 'head', 'contract', 'mode', 'format']], ['answer', ['model', 'format']],
    ['report', ['format']], ['replay', []], ['feedback', ['finding', 'note']], ['runs', []],
  ])
  const allowed = options.get(command)
  const count = command === 'feedback' ? 3 : ['runs', 'review'].includes(command) ? 1 : 2
  if (!allowed || positionals.length !== count || Object.keys(values).some(k => k !== 'repo' && !allowed.includes(k))) {
    throw new Error(usage)
  }

  if (command === 'review') {
    if (!base || !head || (mode !== 'eval' && mode !== 'daily') || !['json', 'prompt'].includes(format)) {
      throw new Error(usage)
    }
    const { evidence } = collect(repo, base, head, contract)
    if (format === 'json') return console.log(JSON.stringify(evidence, null, 2))
    const { request, text } = prepare(evidence, mode)
    const store = openStore(repo)
    try { store.save(request) } finally { store.close() }
    return console.log(text)
  }

  if (!['json', 'markdown'].includes(format)) throw new Error(usage)
  const store = openStore(repo)
  try {
    if (command === 'runs') return console.log(JSON.stringify(store.list(), null, 2))
    const run = store.load(id)
    if (command === 'replay') {
      const next = replay(repo, run.request)
      store.save(next.request)
      return console.log(next.text)
    }
    if (command === 'answer') {
      if (run.result) throw new Error('Already answered. Replay to start a fresh run.')
      const result = await review(repo, run.request, response, model)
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
