#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { collect } from './evidence.js'
import { review, prompt } from './review.js'

const usage = 'keeper review --base REV --head REV [--repo DIR] [--contract PATH] [--mode eval|daily] [--format json|prompt | --response -]'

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
      base: { type: 'string' }, head: { type: 'string' },
      repo: { type: 'string', default: '.' }, contract: { type: 'string' },
      mode: { type: 'string' }, response: { type: 'string' },
      format: { type: 'string' }, help: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(usage)
  const { base, head, repo, format, contract, mode = 'eval' } = values
  if (positionals.length !== 1 || positionals[0] !== 'review' || !base || !head ||
      (mode !== 'eval' && mode !== 'daily') || (format !== undefined && !['json', 'prompt'].includes(format)) ||
      (values.response !== undefined && (values.response !== '-' || format !== undefined || !values.mode))) {
    throw new Error(usage)
  }
  const context = collect(repo, base, head, contract)
  const { evidence } = context
  if (format === 'prompt') return console.log(prompt(evidence, mode))
  if (!values.response) return console.log(JSON.stringify(evidence, null, 2))

  const result = await review(context, mode, response)
  if (result.errors.length) process.exitCode = 1
  console.log(JSON.stringify(result, null, 2))
}

main().catch(error => {
  console.error('keeper:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
