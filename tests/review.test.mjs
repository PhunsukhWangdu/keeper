import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'keeper test-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

function run(repo, base, head, ...options) {
  return execFileSync(process.execPath, [
    resolve('dist/cli.js'), 'review', '--repo', repo, '--base', base, '--head', head, ...options,
  ], { encoding: 'utf8' })
}

function project(t) {
  const repo = temp(t)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false',
    ...args], { cwd: repo, encoding: 'utf8', env: {
      PATH: process.env.PATH, HOME: repo, XDG_CONFIG_HOME: repo, GIT_CONFIG_NOSYSTEM: '1',
    } }).trim()
  git('init', '-q', '--template=', '-b', 'main')
  const write = (path, contents) => writeFileSync(join(repo, path), contents)
  function commit() {
    git('add', '.')
    git('commit', '-qm', 'change')
    return git('rev-parse', 'HEAD')
  }
  return { repo, git, write, commit }
}

test('both sibling reviews include the unchanged definition, even after the call vanishes', t => {
  const repo = join(temp(t), 'snapshots')
  const log = execFileSync('python3', ['fixtures/k01.py', '--repo', repo], { encoding: 'utf8' })
  const hashes = Object.fromEntries([...log.matchAll(/^(\w+)=(\w+)$/gm)].map(([, k, v]) => [k, v]))
  for (const head of [hashes.BAD, hashes.GOOD]) {
    const packet = JSON.parse(run(repo, hashes.BASE, head, '--contract', 'README.md'))
    assert.equal(packet.range.before, hashes.BASE)
    assert.equal(packet.range.after, head)
    assert.equal(packet.changes[0].path, 'dashboard.py')
    const link = packet.related.find(r => r.match.name === 'is_ready')
    assert.equal(link.excerpt.path, 'scheduling.py')
    assert.equal(link.match.line, 1)
    assert.match(link.excerpt.text, /def is_ready/)
    assert.match(packet.contract.text, /prerequisites/)
    assert.deepEqual(packet.gaps, [])
    assert.doesNotMatch(JSON.stringify(packet), /BAD|GOOD|CASES|variant-|k01/)
  }
})

test('Codex handoff uses the common ancestor, not branch labels, unrelated refs, or local files', t => {
  const { repo, git, write, commit } = project(t)
  mkdirSync(join(repo, 'space here'))
  write('rules.txt', 'A constant must be reused.')
  write('space here/tax.ts', 'export function rate() { return 5 }')
  write('client.ts', "import { rate } from './space here/tax'\nexport const quote = rate()")
  const ancestor = commit()
  git('checkout', '-qb', 'hidden-answer')
  write('secret.ts', 'export function rate() { return 999 }')
  commit()
  git('checkout', '-q', 'main')
  write('client.ts', 'export const quote = 7')
  write('rules.txt', 'alternative proposal')
  const candidate = commit()
  write('client.ts', 'uncommitted')
  write('space here/tax.ts', 'changed locally')
  const status = git('status', '--porcelain')
  const args = [repo, 'hidden-answer', 'main', '--contract', 'rules.txt']
  const report = JSON.parse(run(...args))
  assert.equal(report.range.before, ancestor)
  assert.equal(report.range.after, candidate)
  assert.equal(report.contract.text, 'A constant must be reused.')
  assert.ok(report.related.some(r => r.excerpt.path === 'space here/tax.ts'))
  const prompt = run(...args, '--format', 'prompt')
  assert.match(prompt, /function rate/)
  assert.match(prompt, /quote = 7/)
  assert.doesNotMatch(prompt, /hidden-answer|999|uncommitted|changed locally|[0-9a-f]{40}/)
  assert.equal(git('status', '--porcelain'), status)
})

test('a changed definition finds an unchanged caller under arbitrary Python paths', t => {
  const { repo, write, commit } = project(t)
  mkdirSync(join(repo, 'new'))
  write('new/price.py', 'def adjusted(n):\n    return n')
  write('new/view.py', 'from price import adjusted\nprint(adjusted(4))')
  const base = commit()
  write('new/price.py', 'def adjusted(n):\n    return n + 1')
  const report = JSON.parse(run(repo, base, commit()))
  assert.ok(report.related.some(r => r.match.name === 'adjusted' && r.excerpt.path === 'new/view.py'))
})

test('skips binary, sensitive paths and reports incomplete syntax coverage', t => {
  const { repo, write, commit } = project(t)
  write('notes.txt', 'hello')
  const base = commit()
  write('invalid.py', 'def : (')
  write('file.bin', Buffer.from([0, 2, 3]))
  write('.env.local', 'VALUE=notForOutput')
  write('notes.txt', 'changed')
  const output = run(repo, base, commit())
  assert.doesNotMatch(output, /notForOutput/)
  const gaps = JSON.parse(output).gaps.join('\n')
  for (const reason of ['binary', 'excluded', 'syntax analysis failed', 'unsupported']) {
    assert.ok(gaps.includes(reason), gaps)
  }
})

test('invalid revisions and missing contracts fail instead of giving an empty review', t => {
  const { repo, write, commit } = project(t)
  write('unchanged.py', 'a = 0')
  const base = commit()
  assert.equal(JSON.parse(run(repo, base, base)).changedCount, 0)
  for (const options of [['--head', 'nonexistent'], ['--head', base, '--contract', '../file']]) {
    const result = spawnSync(process.execPath, ['dist/cli.js', 'review', '--repo', repo,
      '--base', base, ...options], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
  }
})

test('deleting an import in a large file marks the excerpt and still links the old definition', t => {
  const { repo, git, write, commit } = project(t)
  const filler = '// comment\n'.repeat(100)
  write('lib.js', 'export function calculate() { return 10 }')
  write('old.js', filler + "import { calculate } from './lib.js'\ncalculate()")
  const base = commit()
  git('rm', 'old.js')
  write('other.js', filler + 'export const total = 20')
  const result = JSON.parse(run(repo, base, commit()))
  assert.deepEqual(result.changes.map(c => c.kind).sort(), ['added', 'deleted'])
  assert.ok(result.gaps.some(gap => gap.includes('old.js')))
  assert.ok(result.related.some(r => r.via.side === 'before' && r.excerpt.path === 'lib.js'))
})

test('coverage requires an available slot with an unready job', () => {
  const result = spawnSync('python3', ['-B', '-c', `
from fixtures import k01
k01.CASES = [row for row in k01.CASES if row[4]]
k01.main()
`], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /missing unready/)
})

test('search covers the entire snapshot regardless of working attributes or subdirectory', t => {
  const { repo, write, commit } = project(t)
  mkdirSync(join(repo, 'front'))
  write('units.py', 'def convert(n): return n * 2')
  write('front/display.py', 'print(convert(2))')
  const base = commit()
  write('front/display.py', 'print(convert(3))')
  const head = commit()
  const expected = run(repo, base, head)
  assert.equal(JSON.parse(expected).related[0].excerpt.path, 'units.py')
  assert.equal(run(join(repo, 'front'), base, head), expected)
  write('.gitattributes', 'units.py -diff\n')
  assert.equal(run(repo, base, head), expected)
})

test('prefer actual uses over distant imports, retaining import-only evidence', t => {
  const { repo, write, commit } = project(t)
  const statement = "import { cost } from './rate'\n"
  write('rate.ts', 'export function cost() { return 2 }')
  write('bill.ts', statement + '\n'.repeat(26) + 'console.log(cost())')
  write('fallback.ts', statement)
  const base = commit()
  write('rate.ts', 'export function cost() { return 4 }')
  const { related } = JSON.parse(run(repo, base, commit()))
  assert.deepEqual(related.map(r => r.match.line), [28, 1])
  assert.match(related[0].excerpt.text, /cost\(\)/)
})

test('TypeScript class and constructor link in both directions without import hints', t => {
  const { repo, write, commit } = project(t)
  write('ticket.ts', 'export class Ticket { constructor(n: number) {} }')
  write('app.ts', 'new Ticket(3)')
  const base = commit()
  write('ticket.ts', 'export class Ticket { constructor(n: number) { if (n < 1) throw Error() } }')
  const next = commit()
  assert.equal(JSON.parse(run(repo, base, next)).related[0]?.excerpt.path, 'app.ts')
  write('app.ts', 'new Ticket(4)')
  assert.equal(JSON.parse(run(repo, next, commit())).related[0]?.excerpt.path, 'ticket.ts')
})

function respond(repo, base, head, mode, answer, ...options) {
  const result = spawnSync(process.execPath, ['dist/cli.js', 'review', '--repo', repo,
    '--base', base, '--head', head, '--mode', mode, '--response', '-', ...options],
  { input: typeof answer === 'string' ? answer : JSON.stringify(answer), encoding: 'utf8' })
  const report = JSON.parse(result.stdout)
  assert.equal(result.status, report.errors.length ? 1 : 0)
  return report
}

test('daily accepts extra snapshot evidence, eval only accepts the packet', t => {
  const { repo, git, write, commit } = project(t)
  const source = 'export const days = 30'
  const extra = 'export const grace = 7'
  write('policy.ts', source)
  write('legacy.ts', extra)
  write('terms.txt', 'No more than 30 days including grace.')
  const base = commit()
  const changed = 'export const days = 31'
  write('policy.ts', changed)
  const head = commit()
  write('legacy.ts', 'export const grace = 0')
  const status = git('status', '--porcelain')
  const args = [repo, base, head]
  const options = ['--contract', 'terms.txt']
  const daily = run(...args, ...options, '--mode', 'daily', '--format', 'prompt')
  assert.ok(daily.includes(base) && daily.includes(head))
  assert.ok(!daily.includes(extra))
  assert.doesNotMatch(run(...args, '--mode', 'eval', '--format', 'prompt'), /legacy|[0-9a-f]{40}/)
  const ref = { side: 'after', path: 'policy.ts', line: 1, quote: changed }
  const secondary = { ...ref, path: 'legacy.ts', quote: extra }
  const finding = { decision: 'Excess duration', scenario: 'Full term', impact: 'Over 30 days',
    refs: [ref, secondary], verdict: 'verified', origin: 'new' }
  const answer = { findings: [finding], limitations: [] }
  const report = respond(...args, 'daily', answer, ...options)
  assert.equal(report.status, 'reviewed')
  assert.equal(report.findings[0].verdict, 'question') // no clause cited
  assert.equal(report.findings[0].origin, 'unknown')
  assert.deepEqual(report.findings[0].refs.map(r => [r.source, r.snapshot]), [['packet', head], ['repository', head]])
  assert.equal(respond(...args, 'eval', answer, ...options).status, 'incomplete')
  secondary.quote = 'export const grace = 0'
  assert.equal(respond(...args, 'daily', answer).findings.length, 0)
  assert.equal(git('status', '--porcelain'), status)
})

test('invalid references cannot erase valid findings or turn failures into a clean review', t => {
  const { repo, write, commit } = project(t)
  write('size.py', 'length = 8')
  const base = commit()
  write('size.py', 'length = 9')
  const args = [repo, base, commit(), 'eval']
  const ref = { side: 'after', path: 'size.py', line: 1, quote: 'length = 9' }
  const finding = { decision: 'New limit', scenario: '9 characters', impact: 'May exceed size', refs: [ref] }
  const answer = { findings: [finding, ...[{ line: 99 }, { side: 'before' }, { quote: 'length' }]
    .map(change => ({ ...finding, refs: [{ ...ref, ...change }] }))], limitations: [] }
  const result = respond(...args, answer)
  assert.equal(result.status, 'incomplete')
  assert.equal(result.errors.length, 3)
  assert.deepEqual(result.findings.map(f => f.verdict), ['question'])
  assert.deepEqual(respond(...args, answer).findings, result.findings)
  for (const invalid of ['', 'broken', '{}', '{"findings":[],"limitations":"none"}']) {
    const report = respond(...args, invalid)
    assert.equal(report.status, 'incomplete')
    assert.equal(report.evidence.changedCount, 1)
    assert.ok(report.errors.length)
  }
  assert.equal(respond(...args, { findings: [], limitations: [] }).status, 'reviewed')
  assert.equal(respond(...args, { findings: [], limitations: ['unseen caller'] }).status, 'incomplete')
})

test('a timed out answer preserves evidence and reports an incomplete review', async t => {
  const { collect } = await import('../dist/evidence.js')
  const { review } = await import('../dist/review.js')
  const { repo, write, commit } = project(t)
  write('a.py', 'a = 0')
  const base = commit()
  write('a.py', 'a = 1')
  const head = commit()
  const report = await review(collect(repo, base, head), 'eval', async () => { throw new Error('timed out') })
  assert.equal(report.status, 'incomplete')
  assert.equal(report.evidence.range.after, head)
  assert.deepEqual(report.errors, ['timed out'])
})

test('bad fields preserve sibling items and a contract needs an actual before citation', t => {
  const { repo, write, commit } = project(t)
  write('limit.py', 'limit = 1')
  write('policy.md', 'Limit must stay below 3')
  write('other.md', 'Reports must include a date')
  write('blank.md', '  ')
  const base = commit()
  write('limit.py', 'limit = 3')
  const head = commit()
  const code = { side: 'after', path: 'limit.py', line: 1, quote: 'limit = 3' }
  const rule = { side: 'before', path: 'policy.md', line: 1, quote: 'Limit must stay below 3' }
  const finding = { decision: 'Limit exceeded', scenario: 'Default limit', impact: 'Allows three', refs: [code] }
  const check = (answer, path = 'policy.md') => respond(repo, base, head, 'eval', answer, '--contract', path)
  for (const path of ['blank.md', 'other.md', 'policy.md']) {
    assert.equal(check({ findings: [finding], limitations: [] }, path).findings[0].verdict, 'question')
  }
  finding.refs.push(rule)
  for (const limitations of [undefined, ['first', null, 'last']]) {
    const result = check({ findings: [finding], limitations })
    assert.equal(result.status, 'incomplete')
    assert.equal(result.findings[0].verdict, 'risk')
    assert.deepEqual(result.limitations, limitations ? ['first', 'last'] : [])
    assert.match(result.errors[0], /limitations/)
  }
  assert.deepEqual(check({ findings: null, limitations: ['not run'] }).limitations, ['not run'])
})
