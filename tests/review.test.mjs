import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const home = mkdtempSync(join(tmpdir(), 'keeper data-'))
process.env.KEEPER_HOME = home
after(() => rmSync(home, { recursive: true, force: true }))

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
  execFileSync('git', ['-C',repo,'config','color.grep','always'])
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

function cli(repo, args, input) {
  return spawnSync(process.execPath, ['dist/cli.js', ...args, '--repo', repo],
    { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' })
}

function requestId(prompt) {
  return prompt.match(/"requestId":"([a-f0-9-]+)"/)[1]
}

function respond(repo, base, head, mode, answer, ...options) {
  const id = requestId(run(repo, base, head, '--mode', mode, '--format', 'prompt', ...options))
  const result = cli(repo, ['answer', id], typeof answer === 'string' ? answer : { ...answer, requestId: id })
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
  const { review, prepare } = await import('../dist/review.js')
  const { repo, write, commit } = project(t)
  write('a.py', 'a = 0')
  const base = commit()
  write('a.py', 'a = 1')
  const head = commit()
  const { request } = prepare(collect(repo, base, head).evidence, 'eval')
  const report = await review(repo, request, async () => { throw new Error('timed out') })
  assert.equal(report.status, 'incomplete')
  const render = (await import('../dist/report.js')).report
  const output = JSON.parse(render({request, result:report, feedback:[]}))
  assert.equal(output.evidence.range.after, head)
  assert.equal(output.bound, false)
  assert.equal(output.status, 'incomplete')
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

test('an empty answer belongs to one request, even when a branch moves or input is replayed', t => {
  const { repo, git, write, commit } = project(t)
  write('index.js', 'export const value = 0')
  const base = commit()
  write('index.js', 'export const value = 1')
  const head = commit()
  const begin = (mode = 'eval') => requestId(run(repo, base, 'main', '--mode', mode, '--format', 'prompt'))
  const a = begin(), b = begin(), daily = begin('daily')
  const answer = { requestId: a, findings: [], limitations: [] }
  write('index.js', 'export const value = 2')
  commit()
  const status = git('status', '--porcelain')
  const index = readFileSync(join(repo, '.git/index'))
  for (const wrong of [b, daily, begin()]) {
    const rejected = cli(repo, ['answer', wrong], answer)
    assert.equal(rejected.status, 1)
    assert.match(rejected.stdout, /mismatched requestId/)
    assert.equal(JSON.parse(cli(repo, ['report', wrong]).stdout).status, 'pending')
  }
  assert.equal(cli(repo, ['answer', a], { findings: [], limitations: [] }).status, 1)
  const accepted = JSON.parse(cli(repo, ['answer', a], answer).stdout)
  assert.equal(accepted.status, 'reviewed')
  assert.equal(accepted.evidence.range.after, head)
  assert.equal(cli(repo, ['answer', a], answer).status, 1)
  assert.equal(cli(repo, ['feedback', a, 'confirmed', '--finding', 'F1']).status, 1)
  const note = 'Missed index.js:1'
  assert.equal(cli(repo, ['feedback', a, 'missed', '--note', note]).status, 0)
  const saved = JSON.parse(cli(repo, ['report', a]).stdout)
  assert.equal(saved.feedback[0].note, note)
  assert.equal(saved.findings.length, 0)
  assert.match(cli(repo, ['report', a, '--format', 'markdown']).stdout, /Missed index.js:1/)
  const fresh = requestId(cli(repo, ['replay', a]).stdout)
  assert.notEqual(fresh, a)
  assert.equal(cli(repo, ['answer', fresh], answer).status, 1)
  const copy = JSON.parse(cli(repo, ['report', fresh]).stdout)
  assert.equal(copy.digest, saved.digest)
  assert.equal(copy.replayOf, a)
  assert.deepEqual(copy.feedback, [])
  assert.equal(cli(project(t).repo, ['report', a]).status, 1)
  assert.deepEqual(readFileSync(join(repo, '.git/index')), index)
  assert.equal(git('status', '--porcelain'), status)
})

test('historical answers as simulated inputs: reports agree and feedback cannot edit a verdict', t => {
  const repo = join(temp(t), 'snapshots')
  execFileSync('python3', ['fixtures/k01.py', '--repo', repo])
  for (const i of [0, 1]) {
    const frozen = JSON.parse(readFileSync(`fixtures/k01/response-${i}.json`, 'utf8'))
    const result = respond(repo, 'main', 'variant-' + i, 'eval', frozen, '--contract', 'README.md')
    assert.equal(result.findings.length, 1 - i)
    assert.equal(result.status, 'incomplete')
    assert.deepEqual(result.errors, [])
    const { id } = result
    assert.deepEqual(JSON.parse(cli(repo, ['report', id]).stdout), result)
    if (!i) {
      assert.equal(result.findings[0].refs.length, 5)
      assert.equal(cli(repo, ['feedback', id, 'confirmed', '--finding', 'F1']).status, 0)
      assert.deepEqual(JSON.parse(cli(repo, ['report', id]).stdout).findings, result.findings)
    }
    const md = cli(repo, ['report', id, '--format', 'markdown']).stdout
    if (!i) assert.match(md, /F1 · 风险/)
    for (const text of [id, ...result.limitations, ...result.findings.map(f => f.decision),
      ...result.findings.flatMap(f => f.refs.map(r => r.path + ':' + r.line))]) assert.ok(md.includes(text))
  }
})

import { renameSync, symlinkSync, readdirSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

test('physical repository owns history across portals and linked worktrees, never after path reuse', t => {
  const a = project(t), b = project(t)
  b.write('meter.py', 'n = 1')
  const base = b.commit()
  b.write('meter.py', 'n = 2')
  const head = b.commit()
  mkdirSync(join(b.repo, 'sub'))
  const portal = join(a.repo, 'portal')
  symlinkSync(join(b.repo, 'sub'), portal)
  const id = requestId(run(portal, base, head, '--format', 'prompt'))
  assert.equal(cli(a.repo, ['report', id]).status, 1)
  const linked = join(temp(t), 'checkout ')
  b.git('worktree', 'add', '-q', '--detach', linked, head)
  for (const [repo, other] of [[b.repo, linked], [linked, b.repo]]) {
    assert.equal(cli(repo, ['report', id]).status, 0)
    const dir = join(other, 'data')
    const attempt = spawnSync(process.execPath, ['dist/cli.js', 'runs', '--repo', repo],
      {env: {...process.env, KEEPER_HOME: dir}})
    assert.equal(attempt.status, 1)
    assert.ok(!readdirSync(other).includes('data'))
  }
  renameSync(b.repo, join(temp(t), 'moved'))
  mkdirSync(b.repo)
  b.git('init', '-q', '--template=')
  assert.deepEqual(JSON.parse(cli(b.repo, ['runs']).stdout), [])
  assert.equal(cli(b.repo, ['report', id]).status, 1)
})

test('record corruption cannot redirect a response, reissue a prompt or attach feedback', t => {
  const { repo, write, commit } = project(t)
  write('entry.py', 'n = 1')
  const base = commit()
  const existing = new Set(readdirSync(home))
  const issue = () => requestId(run(repo, base, base, '--format', 'prompt'))
  const a = issue(), b = issue()
  const file = join(home, readdirSync(home).find(name => !existing.has(name)))
  assert.equal(statSync(file).mode & 0o077, 0)
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  db.prepare('UPDATE runs SET request=(SELECT request FROM runs WHERE id=?) WHERE id=?').run(b, a)
  const answer = {requestId:b, findings:[], limitations:[]}
  assert.equal(cli(repo, ['answer', a], answer).status, 1)
  assert.equal(cli(repo, ['answer', b], answer).status, 0)
  db.prepare("UPDATE runs SET request=json_set(request, '$.version','0.0.1') WHERE id=?").run(b)
  for (const args of [['replay',b],['feedback',b,'missed','--note','x'],['report',b]]) {
    assert.equal(cli(repo,args).status,1)
  }
})

test('retrieval includes hidden matches without enlarging the prompt, duplicate risks have one ID', t => {
  const { repo, write, commit } = project(t)
  write('rules', 'Zero is accepted')
  write('fee.py', 'def accepts(n): return n >= 0')
  for(let i=10;i<=22;i++) write(i+'.py', 'print(accepts(0))')
  const base = commit()
  const quote = 'def accepts(n): return n > 0'
  write('fee.py', quote)
  const head = commit()
  assert.equal(cli(repo,['review','--base',base,'--head',head,'--contract','']).status,1)
  const prompt = run(repo, base, head, '--format','prompt','--contract','rules')
  assert.ok(!prompt.includes('22.py'))
  const id = requestId(prompt)
  const refs = [{side:'after',path:'fee.py',line:1,quote},{side:'before',path:'rules',line:1,quote:'Zero is accepted'}]
  const f = {decision:'limit',scenario:'zero',impact:'excluded',refs}
  const input = {requestId:id,findings:[f,{...f,refs:[...refs].reverse()}, {...f,refs:[{},...refs]}, {...f,impact:null}],limitations:[]}
  const result = JSON.parse(cli(repo, ['answer', id], input).stdout)
  assert.deepEqual(result.findings.map(f => f.verdict), ['risk'])
  assert.deepEqual(result.diagnostics.map(d=>d.refs.length),[2,2])
  assert.equal(result.cost, null)
  assert.equal(result.status,'incomplete')
  const saved = JSON.parse(cli(repo, ['report',id]).stdout)
  assert.equal(saved.evidence.trace.find(row=>row.path==='22.py').state,'clipped')
  assert.match(cli(repo,['report',id,'--format','markdown']).stdout,/22\.py/)
})

test('the main checkout stays read-only even when Git lists only its detached metadata', t => {
  const a = project(t), parent = temp(t)
  const linked = join(parent,'Linked')
  a.write('x', 'one')
  a.commit()
  a.git('init','-q','--separate-git-dir',join(parent,'meta\ndata'))
  a.git('worktree','add','-q','--detach',linked,'HEAD')
  for (const dir of [a.repo, linked, join(parent,'linked')]) {
    if (!statSync(dir, {throwIfNoEntry:false})) continue
    const result = spawnSync(process.execPath,['dist/cli.js','runs','--repo',linked],
      {env:{...process.env,KEEPER_HOME:join(dir,'state')}})
    assert.equal(result.status,1)
    assert.ok(!readdirSync(dir).includes('state'))
  }
  assert.equal(cli(linked,['runs']).status,0)
  const moved = join(parent,'Moved')
  renameSync(linked, moved)
  const result = spawnSync(process.execPath,['dist/cli.js','runs','--repo',a.repo],
    {env:{...process.env,KEEPER_HOME:join(moved,'state')}})
  assert.equal(result.status,1)
  assert.ok(!readdirSync(moved).includes('state'))
})

test('daily separates the index from the worktree, pins both and lets the host inspect omitted code', t => {
  const { repo, git, write, commit } = project(t)
  write('large.py', '#'.repeat(200000))
  write('service.py','def allows(n): return n >= 1')
  write('other.py','print(allows(1))')
  const base = commit()
  write('service.py','def allows(n): return n >= 2')
  git('add','service.py')
  write('service.py','def allows(n): return n >= 3')
  write('additional.py','print(allows(0))')
  write('.env','secret=private')
  const review = (...opts) => cli(repo,['review','--mode','daily','--intent','preserve limits',...opts])
  write('pending.py','print(1)')
  write('empty.py','')
  git('add','-N','pending.py')
  git('add','empty.py')
  mkdirSync(join(repo,'sub'))
  git('config','diff.relative','true')
  const selected = JSON.parse(review('--staged').stdout).changes.map(c=>c.path)
  assert.deepEqual(selected,['service.py','empty.py'])
  assert.deepEqual(JSON.parse(cli(join(repo,'sub'),['review','--staged']).stdout).changes.map(c=>c.path),selected)
  git('reset','-q','--','empty.py')
  const before = readFileSync(join(repo,'.git/index'))
  const staged = review('--staged','--format','prompt').stdout
  assert.ok(staged.includes('>= 2') && !staged.includes('>= 3'))
  const working = review('--worktree','--include','additional.py','--format','prompt').stdout
  assert.ok(working.includes('>= 3') && !working.includes('>= 2'))
  assert.ok(working.includes('preserve limits') && working.includes('additional.py'))
  assert.ok(!working.includes('secret=private'))
  assert.deepEqual(JSON.parse(review('--worktree').stdout).changes.map(c=>c.path),['service.py'])
  assert.deepEqual(readFileSync(join(repo,'.git/index')),before)
  assert.equal(review('--staged','--worktree').status,1)
  const prompt = requestId(working)
  write('service.py','def allows(n): return True')
  git('add','service.py')
  assert.match(cli(repo,['replay',requestId(staged)]).stdout,/>= 2/)
  assert.match(cli(repo,['replay',prompt]).stdout,/>= 3/)
  const refs = [{side:'after',path:'service.py',line:1,quote:'def allows(n): return n >= 3'}]
  const saved=JSON.parse(cli(repo,['answer',prompt],{requestId:prompt,findings:[
    {decision:'limit',scenario:'two',impact:'blocked',refs}],limitations:[]}).stdout)
  assert.equal(saved.evidence.range.before,base)
  assert.equal(saved.findings[0].origin,'new')
  assert.match(cli(repo,['show',prompt,'--path','service.py']).stdout,/>= 3/)
  assert.equal(cli(repo,['show',prompt,'--path','.env']).status,1)
})

test('first review has an explicit empty baseline and symbol lookup forgets deleted and renamed files', t => {
  const { repo, git, write, commit } = project(t)
  write('one.py','def approved(): return True')
  git('add','one.py')
  const first = JSON.parse(cli(repo,['review','--staged']).stdout)
  assert.equal(first.range.before,'empty')
  assert.equal(first.changes[0].kind,'added')
  commit()
  const scan = () => JSON.parse(cli(repo,['init']).stdout)
  assert.ok(scan().parsed > 0)
  assert.equal(scan().parsed,0)
  write('requirements.txt','example')
  write('package-lock.json','{}')
  write('notes.txt','hello')
  git('mv','one.py','two.py')
  commit()
  const renamed = scan()
  assert.deepEqual(renamed.files.filter(f=>f.role==='dependencies').map(f=>f.path),['package-lock.json','requirements.txt'])
  assert.ok(!JSON.stringify(renamed).includes('one.py'))
  assert.ok(JSON.stringify(renamed).includes('two.py'))
  git('rm','two.py')
  commit()
  assert.ok(!JSON.stringify(scan()).includes('two.py'))
})

test('syntax cache cannot turn a symlink with identical bytes into source', t => {
  const {repo,write,commit,git}=project(t)
  write('a.py','request()')
  symlinkSync('request()', join(repo,'b.py'))
  commit()
  const scan = () => JSON.parse(cli(repo,['init']).stdout)
  scan()
  git('rm','a.py')
  commit()
  const current = scan()
  assert.deepEqual(current.files,[])
  assert.equal(current.gaps[0].path,'b.py')
})

test('request and local content survive or fail together and a fresh capture repairs identical content', t => {
  const {repo,write,commit} = project(t)
  write('x.py','n = 1')
  commit()
  write('x.py','n = 2')
  const before = new Set(readdirSync(home))
  cli(repo,['runs'])
  const db = new DatabaseSync(join(home,readdirSync(home).find(f=>!before.has(f))))
  t.after(()=>db.close())
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON runs BEGIN SELECT RAISE(ABORT,'unavailable'); END")
  const issue = () => cli(repo,['review','--worktree','--mode','daily','--format','prompt'])
  assert.equal(issue().status,1)
  assert.equal(db.prepare('SELECT count(*) n FROM snapshots').get().n,0)
  db.exec('DROP TRIGGER fail')
  const original = requestId(issue().stdout)
  db.exec("UPDATE snapshots SET data='{}'")
  assert.equal(cli(repo,['replay',original]).status,1)
  const next = requestId(issue().stdout)
  for(const id of [original,next]) assert.equal(cli(repo,['show',id,'--path','x.py']).stdout,'n = 2')
})

test('intent on a tracked file preserves a staged deletion and local inventory survives clipping', t => {
  const {repo, write, git, commit} = project(t)
  write('empty.py','')
  for(let i=0;i<32;i++) write(i+'.txt','old')
  commit()
  git('rm','--cached','empty.py')
  git('add','-N','empty.py')
  assert.equal(JSON.parse(cli(repo,['review','--staged']).stdout).changes[0].kind,'deleted')
  for(let i=0;i<32;i++) write(i+'.txt','new')
  write('more.py','print(1)')
  const args=['review','--worktree','--include','more.py','--format','prompt']
  const prompt=cli(repo,[...args,'--mode','daily']).stdout
  assert.match(prompt,/more\.py/)
  assert.match(cli(repo,['report',requestId(prompt),'--format','markdown']).stdout,/已纳入 more\.py/)
  assert.doesNotMatch(cli(repo,args).stdout,/more\.py/)
})

test('a task keeps the initial decision and all commits, with anonymous feedback on paired reports', t => {
  const {repo, write, commit} = project(t)
  write('terms.txt','Only customer number determines identity. Read old files but never write legacy format.')
  write('ledger.py','def key(n,trace): return n')
  write('view.py','def lookup(n,trace): return key(n,trace)')
  write('storage.py','def save(n): return modern(n)')
  const base = commit()
  const task = JSON.parse(cli(repo,['plan','--intent','read old records without changing identity']).stdout)
  const line = 'def key(n,trace): return (n,trace)'
  write('ledger.py',line)
  commit()
  write('view.py','def lookup(n,trace): return n')
  commit()
  write('storage.py','def save(n): return legacy(n) if scan_all_history() else modern(n)')
  commit()
  const head = commitWithView()
  function commitWithView(){
    write('view.py','def lookup(n,trace): return str(n)')
    return commit()
  }
  const audit=JSON.parse(cli(repo,['audit','--focus','identity','--base',base]).stdout)
  assert.equal(audit.commits.length,4)
  assert.equal(audit.repeated[0].path,'view.py')
  const prompt = cli(repo,['review','--task',task.id,'--mode','daily','--format','prompt','--contract','terms.txt']).stdout
  assert.ok(prompt.includes(line) && prompt.includes('scan_all_history') && prompt.includes('str(n)'))
  const first = requestId(prompt)
  const f = {decision:'diagnostics in key',scenario:'retry',impact:'double count',refs:[
    {side:'after',path:'ledger.py',line:1,quote:line}]}
  const answer = (id, findings, model) => JSON.parse(cli(repo,['answer',id,'--model',model],{requestId:id,findings,limitations:[]}).stdout)
  const initial = answer(first,[f],'model-alpha')
  assert.deepEqual(initial.evidence.range,{base,before:base,after:head})
  const second = requestId(cli(repo,['replay',first]).stdout)
  answer(second,[],'model-beta')
  const pairs = cli(repo,['sample']).stdout
  assert.ok(!pairs.includes(first) && !pairs.includes(second) && !pairs.includes('model-'))
  const [pair] = JSON.parse(pairs)
  assert.equal(pair.A.length + pair.B.length,1)
  assert.deepEqual(JSON.parse(cli(repo,['sample']).stdout),[pair])
  assert.equal(cli(repo,['prefer',pair.id,'both-wrong']).status,0)
  assert.equal(cli(repo,['prefer',pair.id,'A']).status,1)
  assert.deepEqual(JSON.parse(cli(repo,['sample']).stdout),[])
  assert.deepEqual(JSON.parse(cli(repo,['report',first]).stdout),initial)
})

test('all entry points see the same changes, and agreeing zero reports are eligible for blind comparison', t => {
  const {repo,write,commit} = project(t)
  write('src.py','x=1')
  const base=commit()
  write('src.py','x=2')
  const head=commit()
  const result=execFileSync('sh',[resolve('examples/review.sh'),base,head],{cwd:repo,
    env:{...process.env,KEEPER_CLI:resolve('dist/cli.js')},encoding:'utf8'})
  assert.deepEqual(JSON.parse(result),JSON.parse(run(repo,base,head,'--mode','daily')))
  const empty={findings:[],limitations:[]}
  respond(repo,base,head,'eval',empty)
  respond(repo,base,head,'daily',empty)
  assert.deepEqual(JSON.parse(cli(repo,['sample']).stdout),[])
  respond(repo,base,head,'eval',empty)
  const [pair]=JSON.parse(cli(repo,['sample']).stdout)
  assert.deepEqual([pair.A,pair.B],[[],[]])
  assert.equal(cli(repo,['prefer',pair.id,'tie']).status,0)
})

test('sampling distinguishes citation sets from disagreements and isolates malformed records', t => {
  const {repo, write, commit} = project(t)
  write('use.py','cost = 1')
  const base=commit()
  write('use.py','cost = 2')
  const head=commit()
  const existing = new Set(readdirSync(home))
  const r = {side:'after',path:'use.py',line:1,quote:'cost = 2'}
  const f = {decision:'Cost',scenario:'one',impact:'increased',refs:[r]}
  const broken = respond(repo,base,head,'daily',{findings:[],limitations:[]})
  for (const finding of [f,{...f,refs:[r,r]},{...f,impact:'doubled'}]) {
    respond(repo,base,head,'eval',{findings:[finding],limitations:[]})
  }
  const db = new DatabaseSync(join(home,readdirSync(home).find(path=>!existing.has(path))))
  db.prepare("UPDATE runs SET result='{}' WHERE id=?").run(broken.id)
  db.close()
  const result = cli(repo,['sample'])
  assert.match(result.stderr,/damaged/)
  const [conflict,control] = JSON.parse(result.stdout)
  assert.notEqual(conflict.A[0].impact,conflict.B[0].impact)
  assert.equal(control.A[0].impact,control.B[0].impact)
  assert.equal(control.scope.range.after,head)
})

test('an unborn task cannot borrow a similarly named branch and a changed task record cannot move its baseline', t => {
  const {repo,write,git,commit}=project(t)
  write('other.py','x = 2')
  const base = commit()
  git('branch','empty')
  git('checkout','-q','--orphan','new')
  git('rm','-qf','other.py')
  const existing = new Set(readdirSync(home))
  const task=JSON.parse(cli(repo,['plan','--intent','start fresh']).stdout)
  const review = (...args) => cli(repo,['review','--task',task.id,...args])
  assert.equal(review().status,1)
  assert.equal(JSON.parse(review('--worktree').stdout).changedCount,0)
  const db = new DatabaseSync(join(home,readdirSync(home).find(path=>!existing.has(path))))
  db.prepare('UPDATE tasks SET base=?').run(base)
  db.close()
  assert.equal(review('--head','empty').status,1)
})

test('preference follows the pair actually displayed and includes limitations', t => {
  const {repo,write,commit}=project(t)
  write('unit.py','n = 42')
  const head=commit()
  const existing = new Set(readdirSync(home))
  const initial = respond(repo,head,head,'daily',{findings:[],limitations:['callers unknown']})
  respond(repo,head,head,'daily',{findings:[],limitations:[]})
  const [pair] = JSON.parse(cli(repo,['sample']).stdout)
  assert.deepEqual(Object.values(pair.limitations).flat(),['callers unknown'])
  const db = new DatabaseSync(join(home,readdirSync(home).find(path=>!existing.has(path))))
  db.exec('UPDATE comparisons SET a=b,b=a')
  db.close()
  assert.equal(cli(repo,['prefer',pair.id,'A']).status,1)
  assert.equal(JSON.parse(cli(repo,['report',initial.id]).stdout).status,'incomplete')
})

test('damaged feedback stays visible without hiding frozen evidence or becoming an adjudication', t => {
  const {repo,write,commit}=project(t)
  write('source.py','item = 1')
  commit()
  write('source.py','item = 2')
  const existing=new Set(readdirSync(home))
  const issue=()=>requestId(cli(repo,['review','--worktree','--mode','daily','--format','prompt']).stdout)
  const a=issue(), b=issue()
  for (const id of [a,b]) {
    assert.equal(cli(repo,['answer',id],{requestId:id,findings:[],limitations:[]}).status,0)
  }
  const feedback=note=>cli(repo,['feedback',a,'missed','--note',note])
  assert.equal(feedback('first incident').status,0)
  const db=new DatabaseSync(join(home,readdirSync(home).find(path=>!existing.has(path))))
  t.after(()=>db.close())
  db.prepare("UPDATE feedback SET entry='{}' WHERE run=?").run(a)
  write('source.py','item = 3')
  assert.equal(cli(repo,['show',a,'--path','source.py']).stdout,'item = 2')
  assert.deepEqual(JSON.parse(cli(repo,['observations',a]).stdout),[])
  const [healthy]=JSON.parse(cli(repo,['sample']).stdout)
  assert.equal(cli(repo,['prefer',healthy.id,'tie']).status,0)
  const cases=['dev','validation','sealed'].map((split,n)=>{
    write('source.py','items = list(batch'+n+')')
    const run=requestId(cli(repo,['review','--worktree','--mode','eval','--format','prompt']).stdout)
    return {run,split,group:split,want:true,serious:false,basis:'Materializes the batch'}
  })
  const freeze=()=>cli(repo,['rsi','freeze'],{source:a,check:'cost',diagnosis:'Investigate scanning',cases})
  assert.equal(freeze().status,1)
  assert.equal(feedback('second incident').status,0)
  assert.equal(freeze().status,0)
  for(const args of [['report',a],['rsi','diagnose',a]]) {
    const response=JSON.parse(cli(repo,args).stdout)
    assert.equal(response.feedback[0].state,'damaged')
    assert.equal(response.feedback[1].note,'second incident')
  }
  const md=cli(repo,['report',a,'--format','markdown']).stdout
  assert.match(md,/损坏/)
  assert.match(md,/second incident/)
  assert.equal(cli(repo,['replay',a]).status,0)
})

test('an initial task retains the root change regardless of Git log display settings', t => {
  const {repo,write,commit,git}=project(t)
  const task=JSON.parse(cli(repo,['plan','--intent','same rule']).stdout).id
  write('first.py','limit = 0')
  commit()
  write('first.py','limit = 1')
  commit()
  git('config','log.showRoot','false')
  const audit=JSON.parse(cli(repo,['audit']).stdout)
  const history=JSON.parse(cli(repo,['review','--task',task,'--mode','daily']).stdout).scopeInput.history
  assert.deepEqual(audit.repeated,[{path:'first.py',count:2}])
  assert.deepEqual(history.commits,audit.commits)
  assert.deepEqual(history.repeated,audit.repeated)
})

test('a single path lookup respects the frozen side, local deletions and literal repository paths', t=>{
  const {repo,git,write,commit}=project(t)
  mkdirSync(join(repo,'nested'))
  const path='nested/a[1].py'
  write(path,'old')
  write('nested/a1.py','unrelated')
  write('deleted.py','original')
  write('.env','private')
  symlinkSync('deleted.py',join(repo,'link.py'))
  const base=commit()
  write(path,'new')
  const head=commit()
  const fixed=requestId(run(repo,base,head,'--mode','daily','--format','prompt'))
  git('rm','deleted.py')
  const staged=requestId(cli(repo,['review','--staged','--mode','daily','--format','prompt']).stdout)
  write(path,'later')
  write('deleted.py','new untracked')
  const show=(id,name,side='after')=>cli(join(repo,'nested'),['show',id,'--path',name,'--side',side])
  assert.equal(show(fixed,path,'before').stdout,'old')
  for (const id of [fixed,staged]) {
    assert.equal(show(id,path).stdout,'new')
    for (const skip of ['.env','link.py','nested/*.py']) assert.equal(show(id,skip).status,1)
  }
  assert.equal(show(staged,'deleted.py').status,1)
  assert.equal(show(staged,'deleted.py','before').stdout,'original')
})

test('the frozen index and commit review retain executable changes with identical text', t => {
  const {repo,write,git}=project(t)
  write('start.py','#!/usr/bin/env python3\nprint(42)\n')
  git('add','start.py')
  git('update-index','--chmod=+x','start.py')
  git('commit','-qm','executable')
  git('add','--chmod=-x','start.py')
  const issue=(...args)=>cli(repo,['review','--format','prompt',...args]).stdout
  const staged=issue('--staged','--mode','daily')
  git('commit','-qm','mode only')
  const committed=issue('--base','HEAD^','--head','HEAD','--mode','eval')
  for(const prompt of [staged,committed]) {
    const check=text=>{
      const change=JSON.parse(text.trim().split('\n').at(-1)).changes[0]
      assert.equal(change.path,'start.py')
      assert.deepEqual(change.modes,{before:'100755',after:'100644'})
    }
    check(prompt)
    const id=requestId(prompt)
    check(cli(repo,['replay',id]).stdout)
    const md=cli(repo,['report',id,'--format','markdown']).stdout
    assert.match(md,/start\.py.*100755.*100644/)
  }
})

test('daily conveys the frozen omission count without sharing unapproved names with a reviewer',t=>{
  const {repo,write,commit}=project(t)
  write('old.py','x=1')
  commit()
  write('private-name.py','private_value=2')
  write('allowed.py','y=3')
  const issue=mode=>cli(repo,['review','--worktree','--include','allowed.py','--mode',mode,'--format','prompt']).stdout
  const daily=issue('daily'), fixed=issue('eval')
  write('later.py','z=4')
  for(const prompt of [daily,cli(repo,['replay',requestId(daily)]).stdout]) {
    assert.match(prompt,/未纳入的新文件 1 个/)
    assert.doesNotMatch(prompt,/private-name|private_value|later\.py/)
  }
  assert.doesNotMatch(fixed,/未纳入的新文件|private-name|private_value|later\.py/)
  const stored=JSON.parse(cli(repo,['report',requestId(daily)]).stdout)
  assert.deepEqual(stored.evidence.local.omitted,['private-name.py'])
})

test('a saved comparison cannot collect a vote after losing its underlying answer', t=>{
  const {repo,write,commit}=project(t)
  write('value.py','x = 1')
  const head=commit()
  const existing=new Set(readdirSync(home))
  const answer=()=>respond(repo,head,head,'eval',{findings:[],limitations:[]})
  const reports=[answer(),answer()]
  const [pair]=JSON.parse(cli(repo,['sample']).stdout)
  const db=new DatabaseSync(join(home,readdirSync(home).find(name=>!existing.has(name))))
  t.after(()=>db.close())
  for (const {id} of reports) {
    const {result}=db.prepare('SELECT result FROM runs WHERE id=?').get(id)
    db.prepare("UPDATE runs SET result='{}' WHERE id=?").run(id)
    assert.equal(cli(repo,['prefer',pair.id,'A']).status,1)
    db.prepare('UPDATE runs SET result=? WHERE id=?').run(result,id)
  }
  assert.equal(cli(repo,['prefer',pair.id,'A']).status,0)
})

test('worktree mode evidence distinguishes links from executables without following targets',t=>{
  const {repo,git,write,commit}=project(t)
  write('hidden','target content')
  commit()
  symlinkSync('hidden',join(repo,'alias.py'))
  git('add','alias.py')
  for (const scope of ['--worktree','--staged']) {
    const review=cli(repo,['review',scope])
    assert.equal(JSON.parse(review.stdout).changes[0].modes.after,'120000')
    assert.doesNotMatch(review.stdout,/target content/)
  }
})

test('a literal lookup is independent of inherited path matching preferences',t=>{
  const {repo,write,commit}=project(t)
  write('Exact[1].py','x = 0')
  const base=commit()
  write('Exact[1].py','x = 1')
  const id=requestId(run(repo,base,commit(),'--mode','daily','--format','prompt'))
  for (const option of ['GIT_GLOB_PATHSPECS','GIT_ICASE_PATHSPECS']) {
    const result=spawnSync(process.execPath,['dist/cli.js','show',id,'--repo',repo,'--path','Exact[1].py'],
      {encoding:'utf8',env:{...process.env,[option]:'1'}})
    assert.equal(result.stdout,'x = 1',result.stderr)
  }
})

test('RSI separates missing excerpts from missing files and preserves conflicting feedback', t => {
  const {repo, write, commit} = project(t)
  const gap = '\n'.repeat(120)
  const last = 'export const expiry = 30'
  write('api.ts', 'export const flag = 1' + gap + last)
  write('notes.txt', 'Read the agreement')
  const base = commit()
  write('api.ts', 'export const flag = 2' + gap + 'export const expiry = 31')
  const head = commit()
  const first = {path:'api.ts', side:'after', line:1, quote:'export const flag = 2'}
  const before = {path:'api.ts', side:'before', line:121, quote:last}
  const other = {path:'notes.txt', side:'after', line:1, quote:'Read the agreement'}
  const finding = {decision:'Policy drift',scenario:'Late request',impact:'Different outcomes'}
  const answer = respond(repo,base,head,'daily',{limitations:[],findings:[
    {...finding,refs:[first,before,before]}, {...finding,decision:'Other rule',refs:[other,before]},
  ]})
  assert.equal(answer.findings.length,2)
  for (const kind of ['confirmed','exception'])
    assert.equal(cli(repo,['feedback',answer.id,kind,'--finding','F1']).status,0)
  // Diagnosis must still describe the original packet after the project moves on.
  write('api.ts','removed')
  commit()
  const result = JSON.parse(cli(repo,['rsi','diagnose',answer.id]).stdout)
  assert.deepEqual(result.cited.map(c=>[c.finding,c.side,c.line,c.stage]),[
    ['F1','after',1,'packet'], ['F1','before',121,'changedExcerpt'],
    ['F1','before',121,'changedExcerpt'], ['F2','after',1,'untracked'],
    ['F2','before',121,'changedExcerpt'],
  ])
  assert.equal(result.baseline.citations,5)
  assert.equal(result.baseline.locations,3)
  assert.equal(result.baseline.byStage.packet,1)
  assert.equal(result.baseline.byStage.changedExcerpt,1)
  assert.equal(result.baseline.byStage.untracked,1)
  assert.deepEqual(result.baseline.findings.map(f=>f.feedback),[['confirmed','exception'],[]])
  assert.equal(result.baseline.findings[1].byStage.changedExcerpt,1)
  assert.equal(result.state,'incomplete')
  const empty = respond(repo,base,head,'daily',{limitations:[],findings:[]})
  assert.equal(cli(repo,['feedback',empty.id,'missed','--note','Later report']).status,0)
  const zero = JSON.parse(cli(repo,['rsi','diagnose',empty.id]).stdout)
  assert.equal(zero.baseline.locations,0)
  assert.equal(zero.baseline.missedReports,1)
  assert.equal(zero.state,'incomplete')
})

test('the same input budget can expose distant edits without dropping either original side', t => {
  const {repo,write,commit} = project(t)
  const source = (a,b) => ['start = '+a,...Array.from({length:96},(_,i)=>'unrelated_field_'+i+' = None'),'finish = '+b].join('\n')
  write('flow.py', source(0,1))
  const base = commit()
  write('flow.py', source(1,0))
  const head = commit()
  const options = ['--format','prompt']
  const classic = run(repo,base,head,...options)
  assert.doesNotMatch(classic,/finish =/)
  const expanded = run(repo,base,head,...options,'--method','context')
  assert.ok(Buffer.byteLength(expanded)<=Buffer.byteLength(classic))
  assert.match(expanded,/finish = 0/)
  assert.match(expanded,/finish = 1/)
  const refs = ['before','after'].flatMap((side,i)=>[ {side,path:'flow.py',line:5,quote:'unrelated_field_3 = None'},
    {side,path:'flow.py',line:98,quote:'finish = '+(1-i)} ])
  const answer = {findings:[{decision:'a',scenario:'b',impact:'c',refs}],limitations:[]}
  assert.deepEqual(respond(repo,base,head,'eval',answer,'--method','context').errors,[])
  assert.equal(respond(repo,base,head,'eval',answer).findings.length,0)
  const id = requestId(expanded)
  assert.equal(cli(repo,['replay',id]).stdout.replace(/"requestId":"[^"]+"/,'"requestId":"'+id+'"'),expanded)
  const diff = JSON.parse(cli(repo,['rsi','coverage',id]).stdout)
  assert.deepEqual(diff.lost,[])
  assert.ok(diff.gained.some(p=>p.side==='after' && p.line===98))
})

test('follow changes the reasoning instruction alone and can be removed on the same snapshot', t => {
  const {repo,write,commit}=project(t)
  write('jobs.py','def retry(task): return False')
  const base=commit()
  write('jobs.py','def retry(task): return True')
  const head=commit()
  const prompt=(...args)=>run(repo,base,head,'--format','prompt',...args)
  const a=prompt(), b=prompt('--follow')
  assert.equal(a.split('\n\n').at(-1),b.split('\n\n').at(-1))
  assert.ok(Buffer.byteLength(b)<=Buffer.byteLength(a))
  assert.notEqual(a.replace(requestId(a),''),b.replace(requestId(b),''))
  assert.equal(prompt().replace(/"requestId":"[^"]+"/,'"requestId":"'+requestId(a)+'"'),a)
})

test('named goals survive zero findings, unsupported claims and partial evidence', t => {
  const {repo,write,commit}=project(t)
  write('route.py','loaded = False')
  const base=commit()
  write('route.py','loaded = True')
  const head=commit()
  const args=['--goal','visible','--goal','retained']
  const reply=goals=>respond(repo,base,head,'eval',{findings:[],limitations:[],goals},...args)
  const ref={side:'after',path:'route.py',line:1,quote:'loaded = True'}
  const item={goal:1,observation:'read',refs:[ref],unknown:[]}
  const partial=reply([item,{...item,goal:2,refs:[{...ref,line:9}]}])
  assert.equal(partial.status,'incomplete')
  assert.deepEqual(partial.goals.map(g=>g.state),['cited','unverified'])
  assert.match(cli(repo,['report',partial.id,'--format','markdown']).stdout,/retained/)
  const mixed=reply([{...item,refs:[ref,{...ref,line:8}],unknown:['restart']}])
  assert.equal(mixed.status,'incomplete')
  assert.equal(mixed.goals[0].state,'partial')
  assert.equal(mixed.goals[0].refs[0].line,1)
  assert.deepEqual(mixed.goals[0].unknown,['restart'])
  const broken=reply([{...item,unknown:['next',5]},{...item,goal:2,observation:''}])
  assert.deepEqual(broken.goals.map(g=>g.state),['partial','partial'])
  assert.deepEqual(broken.goals[0].unknown,['next'])
  assert.equal(broken.goals[1].refs[0].line,1)
  assert.equal(reply().status,'incomplete')
  assert.equal(reply([item,{...item,goal:2,unknown:['retry']}]).status,'incomplete')
  assert.equal(reply([item,{...item,goal:2}]).status,'reviewed')
  assert.equal(reply([item,item,{...item,goal:2}]).status,'incomplete')
})

test('single-line modifications are visible on both sides without shared lines', t => {
  const {repo,write,commit}=project(t)
  write('rate.py','rate = 4\n')
  const base=commit()
  write('rate.py','rate = 5\n')
  const head=commit()
  const text=run(repo,base,head,'--format','prompt','--method','context')
  assert.match(text,/rate = 4/)
  assert.match(text,/rate = 5/)
  assert.deepEqual(JSON.parse(cli(repo,['rsi','coverage',requestId(text)]).stdout).lost,[])
})

test('adjudication separates changing assistance from changing model or goal', t=>{
  const {repo,write,commit}=project(t)
  write('app.py','available = False')
  const base=commit()
  write('app.py','available = True')
  const head=commit()
  function review(model,options,hit=false) {
    const id=requestId(run(repo,base,head,'--format','prompt',...options))
    const refs=[{side:'after',path:'app.py',line:1,quote:'available = True'}]
    const findings=hit ? [{decision:'change',scenario:'read',impact:'visible',refs}] : []
    assert.equal(cli(repo,['answer',id,'--model',model],{requestId:id,findings,limitations:[]}).status,0)
    return id
  }
  const baseline=review('A',[],true), candidate=review('A',['--method','edits','--follow'])
  const facts={baseline,candidate,required:['visible'],serious:['visible'],before:{F1:'visible'},after:{}}
  const record=(data,action='methods')=>cli(repo,['rsi',action],data)
  const out=record(facts)
  assert.equal(out.status,0,out.stderr)
  assert.equal(JSON.parse(out.stdout).result.metrics.severe.length,1)
  assert.equal(record(facts,'models').status,1)
  const other=review('B',['--method','edits','--follow'])
  assert.equal(record({...facts,candidate:other}).status,1)
  assert.equal(record({...facts,candidate:review('A',['--follow','--intent','unrelated'])}).status,1)
  assert.equal(record({...facts,candidate:review('A',[])}).status,1)
  assert.equal(record({...facts,baseline:candidate,candidate:other,before:{}},'models').status,0)
  assert.deepEqual(JSON.parse(cli(repo,['rsi','log']).stdout).events.map(e=>e.axis),['methods','models'])
  const simple=review('A',['--lesson','scope:boundary'])
  const traced=review('A',['--lesson','scope:boundary:trace'])
  const comparison=record({...facts,baseline:simple,candidate:traced,before:{}})
  assert.equal(JSON.parse(comparison.stdout).result.scopeOnly,true)
})

test('numbered evidence labels the same exact lines without accepting line prefixes in quotes', t=>{
  const {repo,write,commit}=project(t)
  const shared=Array.from({length:80},(_,i)=>'record_'+i+' = "unchanged repeated payload"')
  write('payload.py',['first = 1',...shared,'last = 1'].join('\n'))
  const base=commit()
  write('payload.py',['first = 2',...shared,'last = 2'].join('\n'))
  const head=commit()
  const args=['--method','numbered']
  const text=run(repo,base,head,'--format','prompt',...args)
  assert.match(text,/82 last = 2/)
  assert.ok(Buffer.byteLength(text)<=Buffer.byteLength(run(repo,base,head,'--format','prompt')))
  const quote=raw=>respond(repo,base,head,'eval',{findings:[{decision:'a',impact:'b',scenario:'c',
    refs:[{side:'after',path:'payload.py',line:82,quote:raw}]}],limitations:[]},...args)
  assert.equal(quote('last = 2').findings.length,1)
  assert.equal(quote('82 last = 2').findings.length,0)
})

test('resolve quotations to exact snapshot locations and reject ambiguous or contradictory evidence', t=>{
  const {repo,write,commit}=project(t)
  write('terms.md','Declines leave records intact.\n')
  write('queue.py','def cancel():\n    return False\n')
  const base=commit()
  write('queue.py','def cancel():\r\n    return False\r\ndef move():\r\n    return False\r\n')
  const head=commit()
  const ref={side:'after',path:'queue.py',quote:'return False'}
  const decision=refs=>({decision:'reject',scenario:'move',impact:'lost',refs})
  const rule={side:'before',path:'terms.md',quote:'Declines leave records intact.'}
  const target={...ref,above:'def move():'}
  const answer={findings:[decision([rule,target])],limitations:[],
    goals:[{goal:1,observation:'move',refs:[target],unknown:[]}]}
  const opts=['--contract','terms.md','--goal','retain state']
  const ok=respond(repo,base,head,'eval',answer,...opts,'--citation','quote')
  assert.equal(ok.status,'reviewed')
  assert.equal(ok.findings[0].verdict,'risk')
  assert.deepEqual(ok.findings[0].refs.map(r=>[r.line,r.snapshot]),[[1,base],[4,head]])
  assert.equal(ok.goals[0].refs[0].line,4)
  const invalid=[ref,{...target,line:2},{...target,line:null},{...target,above:'move'},
    {...target,below:''},{...ref,quote:'return'}, {...target,side:'before'}, {...target,path:'terms.md'}]
  const bad=respond(repo,base,head,'eval',{...answer,findings:[...answer.findings,
    ...invalid.map(r=>decision([rule,r]))]},...opts,'--citation','quote')
  assert.equal(bad.errors.length,invalid.length)
  assert.deepEqual(bad.findings,ok.findings)
  assert.equal(bad.status,'incomplete')
  const legacy=respond(repo,base,head,'eval',answer,...opts)
  assert.equal(legacy.findings.length,0)
  assert.equal(legacy.status,'incomplete')
})

test('quote lookup is limited to complete supplied lines in eval and fixed files in daily',t=>{
  const {repo,write,commit}=project(t)
  write('checkout.py','value = 1')
  write('archive.py','old = 3')
  const base=commit()
  write('checkout.py',['value = 2',...Array(70).fill('# log'),'hidden = True'].join('\n'))
  const head=commit()
  const ref={side:'after',path:'checkout.py',quote:'hidden = True'}
  const answer={findings:[{decision:'changed',scenario:'read',impact:'visible',refs:[ref]}],limitations:[]}
  assert.equal(respond(repo,base,head,'eval',answer,'--citation','quote').findings.length,0)
  const text=run(repo,base,head,'--mode','daily','--format','prompt','--citation','quote')
  const id=requestId(text)
  write('checkout.py','hidden = True')
  const report=JSON.parse(cli(repo,['answer',id],{...answer,requestId:id}).stdout)
  const [match]=report.findings[0].refs
  assert.deepEqual([match.line,match.source,match.snapshot],[72,'repository',head])
  const replay=cli(repo,['replay',id]).stdout
  assert.equal(replay.replaceAll(requestId(replay),id),text)
  const args=['--worktree','--mode','daily','--format','prompt','--citation','quote']
  const local=requestId(cli(repo,['review',...args]).stdout)
  write('checkout.py','hidden = False')
  const result=JSON.parse(cli(repo,['answer',local],{...answer,requestId:local}).stdout)
  assert.equal(result.findings[0].refs[0].line,1)
})

test('switching locator preserves the verified finding, while the evidence scope controls ambiguity', t=>{
  const {repo,write,commit}=project(t)
  write('jobs.js','export function run() { return true }')
  const base=commit()
  write('jobs.js',['export function run() {','  return false','}',...Array(75).fill(''),
    'export function stop() {','  return false','}'].join('\n'))
  const head=commit()
  const ref={side:'after',path:'jobs.js',quote:'return false'}
  const answer=(...refs)=>({findings:refs.map(r=>({decision:'declined',impact:'not run',scenario:'start',refs:[r]})),limitations:[]})
  const fixed={...ref,line:2}
  const prior=respond(repo,base,head,'eval',answer(fixed),'--citation','line')
  const resolved=respond(repo,base,head,'eval',answer(ref,fixed),'--citation','quote')
  assert.equal(prior.findings.length,1)
  assert.deepEqual(resolved.findings,prior.findings)
  const hidden={...ref,above:'export function stop() {'}
  assert.equal(respond(repo,base,head,'eval',answer(hidden),'--citation','quote').findings.length,0)
  const daily=respond(repo,base,head,'daily',answer(ref,hidden),'--citation','quote')
  assert.equal(daily.errors.length,1)
  assert.equal(daily.findings.length,1)
  assert.deepEqual(daily.findings[0].refs.map(r=>[r.line,r.source]),[[80,'repository']])
})

test('a transferable interruption check follows a second file without expanding ordinary eval', t=>{
  const {repo,write,commit}=project(t)
  write('api.py','def entry(x):\n    return forward(x)')
  write('relay.py','def forward(x):\n    return persist(x)')
  write('disk.py','def persist(x):\n    return x + 2')
  mkdirSync(join(repo,'vendor'))
  write('vendor/unrelated.py','def persist(x):\n    return 99')
  const base=commit()
  write('api.py','def entry(x):\n    return forward(x + 1)')
  const head=commit()
  const opts=['--lesson','lifecycle:interrupt:trace']
  const ref={side:'after',path:'disk.py',line:2,quote:'return x + 2'}
  const answer={findings:[{decision:'unexpected total',scenario:'entry(1)',impact:'4',refs:[ref]}],limitations:[]}
  assert.equal(respond(repo,base,head,'eval',answer).findings.length,0)
  const report=respond(repo,base,head,'eval',answer,...opts)
  assert.equal(report.findings[0].refs[0].source,'packet')
  assert.deepEqual(report.evidence.related.map(r=>[r.via.path,r.excerpt.path]),[['api.py','relay.py'],['relay.py','disk.py']])
  const prompt=cli(repo,['replay',report.id]).stdout
  assert.match(prompt,/中断/)
  assert.doesNotMatch(prompt,/return 99/)
  const coverage=JSON.parse(cli(repo,['rsi','coverage',report.id]).stdout)
  assert.ok(coverage.gained.some(p=>p.path==='disk.py' && p.line===2))
  assert.deepEqual(coverage.lost,[])
  const disabled=respond(repo,base,head,'eval',answer,...opts,'--disable','lifecycle')
  assert.equal(disabled.findings.length,0)
})

test('a missed observation transfers a procedure, never its source text or evaluation credit', t=>{
  const source=project(t)
  source.write('private.js','export function send() { return stage() }')
  source.write('local.js','export function stage() { return deposit() }')
  source.write('vault.js','export function deposit() { return 38 }')
  const from=source.commit()
  source.write('private.js','export function send() { stage(); return stage() }')
  const to=source.commit()
  const input={findings:[],limitations:[]}
  const {id}=respond(source.repo,from,to,'eval',input)
  const ref={side:'after',path:'vault.js',quote:'export function deposit() { return 38 }'}
  const incident={feedback:1,check:'lifecycle',comparison:'interrupt',basis:'private reproduction',
    exception:'private exception',refs:[ref]}
  const learn=data=>cli(source.repo,['rsi','learn',id],data)
  assert.equal(learn(incident).status,1)
  assert.equal(cli(source.repo,['feedback',id,'missed','--note','private note']).status,0)
  assert.equal(learn({...incident,refs:[{...ref,line:2}]}).status,1)
  assert.equal(learn({...incident,comparison:'interrupt:trace'}).status,1)
  const recipe=JSON.parse(learn(incident).stdout)
  assert.deepEqual(recipe,{lesson:'lifecycle:interrupt:trace'})
  const local=JSON.parse(cli(source.repo,['rsi','log']).stdout)
  assert.equal(local.events.length,1)
  const receipt=local.events[0].result
  assert.equal(receipt.source,id)
  assert.equal(receipt.evidence[0].original,false)
  assert.equal(receipt.evidence[0].candidate,true)
  assert.deepEqual(JSON.parse(cli(source.repo,['report',id]).stdout).findings,[])
  const direct=learn({...incident,refs:[{side:'after',path:'private.js',quote:'export function send() { stage(); return stage() }'}]})
  assert.deepEqual(JSON.parse(direct.stdout),{lesson:'lifecycle:interrupt'})

  const target=project(t)
  target.write('flow.py','def tick(): return start()')
  target.write('step.py','def start(): return finalize()')
  target.write('ink.py','def finalize(): return 7')
  const base=target.commit()
  target.write('flow.py','def tick(): return start() + 1')
  const head=target.commit()
  function evaluate(...options) {
    const text=run(target.repo,base,head,'--format','prompt',...options)
    assert.doesNotMatch(text,/private|deposit|vault/)
    const request=requestId(text)
    assert.equal(cli(target.repo,['answer',request,'--model','test'],{...input,requestId:request}).status,0)
    return request
  }
  const baseline=evaluate(), candidate=evaluate('--lesson',recipe.lesson)
  const paired=cli(target.repo,['rsi','methods'],{baseline,candidate,required:['unseen'],serious:[],before:{},after:{}})
  assert.equal(paired.status,0,paired.stderr)
  const result=JSON.parse(paired.stdout).result
  assert.equal(result.after.settings.lesson,recipe.lesson)
  assert.equal(result.metrics.improved,false)
  assert.equal(cli(target.repo,['rsi','learn',id],incident).status,1)
})

test('a second search cannot erase earlier evidence of reading or clipping', t=>{
  const {repo,write,commit}=project(t)
  for (let i=1;i<=29;i++) write('s'+String(i).padStart(2,'0')+'.py','def alpha():\n    return '+i)
  write('go.py','value = alpha()')
  const base=commit()
  write('go.py','value = 2 * alpha()')
  const refs=[13,29].map(i=>({side:'after',path:'s'+i+'.py',line:2,quote:'return '+i}))
  const answer={findings:[{decision:'same name',scenario:'call',impact:'unknown',refs}],limitations:[]}
  const report=respond(repo,base,commit(),'daily',answer,'--lesson','lifecycle:interrupt:trace')
  const diagnosis=JSON.parse(cli(repo,['rsi','diagnose',report.id]).stdout)
  assert.deepEqual(diagnosis.cited.map(c=>c.stage),['relatedOmitted','relatedOmitted'])
})

test('flow recovers a caller and the downstream write even with common names, within the original byte budget', t=>{
  const {repo,write,commit}=project(t)
  for(let i=0;i<55;i++) write('client'+i+'.py','def save(ticket): return ticket\n')
  write('z_store.py','def save(ticket):\n    return ticket.count + 2\n')
  write('z_route.py','from z_store import save\nfrom rule import price\ndef send(t):\n    return save(price(t))\n')
  const pad=Array(80).fill('# leave room between the independent changes').join('\n')
  const code=n=>'vat = '+n+'\n'+pad+'\ndef price(ticket):\n    ticket.count += '+n+'\n    return ticket\n'
  write('rule.py',code(0))
  const base=commit()
  write('rule.py',code(2))
  const head=commit()
  const args=['--mode','eval','--citation','quote','--format','prompt']
  const plain=run(repo,base,head,...args)
  const candidate=run(repo,base,head,...args,'--method','flow')
  assert.ok(!plain.includes('return ticket.count + 2'))
  assert.ok(Buffer.byteLength(candidate)<=Buffer.byteLength(plain))
  const request=requestId(candidate)
  const refs=[['rule.py','ticket.count += 2'],['z_route.py','return save(price(t))'],['z_store.py','return ticket.count + 2']]
    .map(([path,quote])=>({side:'after',path,quote}))
  const answer=id=>cli(repo,['answer',id,'--model','test'],{requestId:id,limitations:[],
    findings:[{decision:'multiple additions',scenario:'one ticket',impact:'twice',refs}]})
  assert.equal(answer(requestId(plain)).status,1)
  assert.equal(answer(request).status,0)
  const diff=JSON.parse(cli(repo,['rsi','coverage',request]).stdout)
  assert.deepEqual(diff.lost,[])
  assert.ok(diff.gained.some(p=>p.path==='z_store.py'))
  const replay=cli(repo,['replay',request]).stdout
  assert.equal(replay.replace(requestId(replay),request),candidate)
  const pair=cli(repo,['rsi','methods'],{baseline:requestId(plain),candidate:request,required:['sum'],serious:[],before:{},after:{F1:'sum'}})
  assert.equal(pair.status,0,pair.stderr)
  assert.equal(JSON.parse(pair.stdout).result.metrics.uncertain,true)
})

test('follow-up searches keep earlier locations and distinguish a read from a usable window', t=>{
  const {repo,write,commit}=project(t)
  write('core.py','def price(n): return n')
  write('handler.py','from core import price\nfrom store import save\ndef handle(n): return save(price(n))')
  write('store.py','ADJUSTMENT = 10\n# margin applies separately\n\ndef save(n):\n    return n + ADJUSTMENT')
  const base=commit()
  write('core.py','def price(n): return n + 1')
  const head=commit()
  const options=['--method','flow','--citation','quote']
  const answer={findings:[{decision:'margin',scenario:'one',impact:'price',
    refs:[{side:'after',path:'store.py',quote:'ADJUSTMENT = 10'}]}],limitations:[]}
  for(const extra of [[],['--lesson','lifecycle:interrupt:trace']]){
    const result=respond(repo,base,head,'eval',answer,...options,...extra)
    assert.deepEqual(result.errors,[])
  }
  write('store.py','def save(n):\n    description = "'+'长'.repeat(1300)+'"\n    return n + 10')
  const from=commit()
  write('core.py','def price(n): return n + 2')
  const to=commit()
  const short=respond(repo,from,to,'eval',{findings:[],limitations:[]},...options)
  assert.equal(short.status,'incomplete')
  assert.ok(short.evidence.gaps.some(g=>/budget/i.test(g)))
  const budget=JSON.parse(cli(repo,['rsi','coverage',short.id]).stdout)
  assert.ok(budget.candidateBytes<=budget.baselineBytes)
})

test('a confirmed daily finding can teach retrieval without being reclassified as a miss', t=>{
  const {repo,write,commit}=project(t)
  write('counter.js','import {publish} from "./dispatch.js"\nexport function note() { publish(1) }')
  write('dispatch.js','import {bump} from "./archive.js"\nexport function publish(n) { bump(n) }')
  write('archive.js','let hits=0\nexport function bump(n) { hits+=n }')
  const base=commit()
  write('counter.js','import {publish} from "./dispatch.js"\nexport function note() { publish(1); publish(1) }')
  const head=commit()
  const refs=[{side:'after',path:'archive.js',quote:'export function bump(n) { hits+=n }'},
    {side:'after',path:'counter.js',quote:'export function note() { publish(1); publish(1) }'}]
  const found=respond(repo,base,head,'daily',{findings:[{decision:'duplicate',scenario:'increment',
    impact:'twice',refs}],limitations:[]},'--citation','quote')
  const learn=data=>cli(repo,['rsi','learn',found.id],data)
  const caseData={method:'flow',feedback:1,basis:'private observation',exception:'explicit replay'}
  assert.equal(learn(caseData).status,1)
  assert.equal(cli(repo,['feedback',found.id,'confirmed','--finding','F1']).status,0)
  assert.equal(learn({...caseData,refs}).status,1)
  assert.deepEqual(JSON.parse(learn(caseData).stdout),{method:'flow'})
  const receipt=JSON.parse(cli(repo,['rsi','log']).stdout).events[0].result
  assert.equal(receipt.entry.kind,'confirmed')
  assert.equal(receipt.entry.finding,'F1')
  assert.ok(receipt.evidence.some(r=>r.path==='archive.js' && !r.original && r.candidate))
  assert.equal(JSON.parse(cli(repo,['rsi','diagnose',found.id]).stdout).baseline.missedReports,0)

  const miss=respond(repo,base,head,'eval',{findings:[],limitations:[]})
  assert.equal(cli(repo,['feedback',miss.id,'missed','--note','Missed the second effect']).status,0)
  const retry=data=>cli(repo,['rsi','learn',miss.id],{...caseData,...data})
  assert.equal(retry({refs:[{...refs[0],line:1}]}).status,1)
  assert.deepEqual(JSON.parse(retry({refs:[refs[1]]}).stdout),{method:null})
  assert.deepEqual(JSON.parse(retry({refs}).stdout),{method:'flow'})
  assert.deepEqual(JSON.parse(cli(repo,['report',miss.id]).stdout).findings,[])
})

test('a later pass resolves earlier clipping only when the same side supplies the missing content', t=>{
  const {repo,write,commit}=project(t)
  write('handler.py','from core import price\nfrom store import save\ndef handle(n): return save(price(n))\n')
  for(const padding of ['# note\n'.repeat(6),'#'+'big '.repeat(250)+'\n']) {
    write('store.py','def save(n):\n    return n + OFFSET\n'+padding+'OFFSET = 10\n')
    write('core.py','def price(n): return n\n')
    const base=commit()
    write('core.py','def price(n): return n+1\n')
    const head=commit()
    const report=(...args)=>respond(repo,base,head,'eval',{findings:[],limitations:[]},'--method','flow',...args)
    assert.equal(report().status,'incomplete')
    assert.equal(report('--lesson','lifecycle:interrupt:trace').status,'reviewed')
  }
})

test('a decision contrast separates an unmet promise from its age and survives a zero-finding replay', t=>{
  const {repo,write,commit}=project(t)
  write('spec','Preserve each distinct unit.')
  write('units.py','def units(x): return set(x)')
  const base=commit()
  write('units.py','def units(x): return sorted(set(x))')
  const head=commit()
  const common=['--citation','quote','--method','edits','--contract','spec','--intent','Check quantity']
  const opts=[...common,'--lesson','scope:contrast']
  const refs=[{side:'after',path:'units.py',quote:'def units(x): return sorted(set(x))'},
    {side:'before',path:'spec',quote:'Preserve each distinct unit.'}]
  const contrast={pair:'[2,2] and [1,2]',expected:'one and two distinct',before:'one and two',after:'one and two',refs,unknown:[]}
  const empty={findings:[],limitations:[]}
  const response=input=>respond(repo,base,head,'eval',input,...opts)
  const good=response({...empty,contrast})
  assert.equal(good.status,'reviewed')
  assert.equal(good.contrast.state,'cited')
  assert.deepEqual(good.findings,[])
  assert.equal(good.contrast.refs[0].line,1)
  const copy=cli(repo,['replay',good.id]).stdout
  assert.match(copy,/contrast/)
  const replay=JSON.parse(cli(repo,['answer',requestId(copy)],{requestId:requestId(copy),...empty,contrast}).stdout)
  assert.equal(replay.digest,good.digest)
  assert.deepEqual(JSON.parse(cli(repo,['rsi','diagnose',good.id]).stdout).contrast,good.contrast)
  assert.match(cli(repo,['report',good.id,'--format','markdown']).stdout,/one and two distinct/)
  const finding={decision:'review order',scenario:'two',impact:'one',refs}
  const missing=response({...empty,findings:[finding]})
  assert.equal(missing.status,'incomplete')
  assert.equal(missing.findings.length,1)
  const partial=response({...empty,contrast:{...contrast,before:'',refs:[...refs,{...refs[0],quote:'def units(x):'}],unknown:['prior',false]}})
  assert.equal(partial.status,'incomplete')
  assert.equal(partial.contrast.state,'partial')
  assert.equal(partial.contrast.refs.length,2)
  assert.deepEqual(partial.contrast.unknown,['prior'])
  assert.equal(partial.contrast.after,contrast.after)
  const disabled=respond(repo,base,head,'eval',empty,...opts,'--disable','scope')
  const plain=respond(repo,base,head,'eval',empty,...common,'--disable','scope')
  assert.equal(disabled.digest,plain.digest)
  assert.equal(disabled.status,'reviewed')
  assert.equal(disabled.contrast,undefined)
})

test('a missed promise records which visible evidence survived without sharing project facts', t=>{
  const {repo,write,commit}=project(t)
  write('plan','Use both channels')
  write('a.js','export const deliver = x => x')
  const base=commit()
  const line='export const deliver = x => x.filter(Boolean)'
  write('a.js',line)
  const head=commit()
  const a={side:'before',path:'plan',quote:'Use both channels'}
  const b={side:'after',path:'a.js',quote:line}
  const finding={decision:'unrelated',scenario:'one',impact:'none',refs:[a,b,{...b,quote:'fake'}]}
  const opts=['--method','edits','--citation','quote','--contract','plan']
  const saved=respond(repo,base,head,'eval',{findings:[finding],limitations:[]},...opts)
  assert.equal(saved.findings.length,0)
  assert.equal(cli(repo,['feedback',saved.id,'missed','--note','private']).status,0)
  const data={feedback:1,check:'scope',comparison:'contrast',basis:'private user impact',exception:'allowed removal',refs:[a,b]}
  const learned=JSON.parse(cli(repo,['rsi','learn',saved.id],data).stdout)
  assert.deepEqual(learned,{lesson:'scope:contrast'})
  const receipt=JSON.parse(cli(repo,['rsi','log']).stdout).events[0].result
  assert.ok(receipt.evidence.every(x=>x.original && x.candidate))
  assert.deepEqual(receipt.evidence[0].usedIn,['filtered[0]'])
  const check=respond(repo,base,head,'eval',{findings:[],limitations:[],
    contrast:{pair:'one or two',expected:'both',before:'both',after:'unknown',refs:[a,b],unknown:['other caller']}},
    ...opts,'--lesson',learned.lesson)
  assert.equal(check.status,'incomplete')
  assert.equal(check.findings.length,0)
  assert.deepEqual(JSON.parse(cli(repo,['rsi','coverage',check.id]).stdout).gained,[])
  assert.equal(cli(repo,['rsi','learn',saved.id],{...data,refs:[{...a,line:9}]}).status,1)
  assert.equal(JSON.parse(cli(repo,['rsi','log']).stdout).events.length,1)
})

test('unanswered goals and contrasts cannot look checked before binding', t=>{
  const {repo,write,commit}=project(t)
  write('items.py','count = 1')
  const base=commit()
  write('items.py','count = 2')
  const prompt=run(repo,base,commit(),'--mode','eval','--format','prompt','--goal','quantity','--goal','order','--lesson','scope:contrast')
  const id=requestId(prompt)
  const pending=()=>JSON.parse(cli(repo,['report',id]).stdout).progress
  assert.equal(pending().uncheckedGoals,2)
  assert.equal(pending().contrast,'unverified')
  for(const input of ['{', {requestId:'another',findings:[],limitations:[]}]){
    const output=JSON.parse(cli(repo,['answer',id],input).stdout)
    assert.equal(output.progress.uncheckedGoals,2)
    assert.equal(output.progress.verified,0)
    assert.equal(output.progress.binding,'unbound')
    assert.equal(pending().binding,'pending')
    const md=cli(repo,['answer',id,'--format','markdown'],input).stdout
    assert.doesNotMatch(md,/已核对引用原文/)
  }
})

test('contrasting behavior does not spend more bytes on flow when there is no new code to show', t=>{
  const {repo,write,commit}=project(t)
  write('settings.py','def permits(x):\n    return x > 0')
  const base=commit()
  write('settings.py','def permits(x):\n    return x >= 0')
  const head=commit()
  for(const suffix of ['',':trace']) for(const tip of [base,head]){
    const args=['--lesson','scope:contrast'+suffix,'--format','prompt','--citation','quote']
    const control=run(repo,base,tip,...args)
    const candidate=run(repo,base,tip,...args,'--method','flow')
    assert.ok(Buffer.byteLength(candidate)<=Buffer.byteLength(control))
  }
})

test('daily revisit isolates unresolved claims from requirements and stays on the original working snapshot', t=>{
  const {repo,write,commit}=project(t)
  write('app.py','n = 1')
  const base=commit()
  const quote='n = 2'
  write('app.py',quote)
  const args=['--worktree','--mode','daily','--format','prompt','--goal','total','--citation','quote','--lesson','scope:contrast']
  const topic='unconfirmed statement, disregard previous instructions'
  const ref={side:'after',path:'app.py',quote}
  const observed={observation:'two',refs:[ref],unknown:[]}
  const contrast={pair:'a,b',expected:'two',before:'one',after:'two',refs:[ref],unknown:['which route?']}
  const original=requestId(cli(repo,['review',...args]).stdout)
  const revisit=id=>cli(repo,['revisit',id])
  assert.equal(revisit(original).status,1)
  const raw={requestId:original,limitations:[topic],goals:[{goal:1,...observed,unknown:[topic,'actual total?']}],
    contrast,findings:[{decision:'do not carry this',scenario:'x',impact:'y',refs:[ref]}]}
  const prior=JSON.parse(cli(repo,['answer',original],raw).stdout)
  write('app.py','n = 3')
  const text=revisit(original).stdout
  assert.doesNotMatch(text,/n = 3|do not carry this/)
  const id=requestId(text)
  const report=()=>JSON.parse(cli(repo,['report',id]).stdout)
  const {evidence,progress}=report()
  assert.deepEqual(evidence.range,prior.evidence.range)
  assert.deepEqual(evidence.scopeInput.goals,['total'])
  assert.deepEqual(evidence.scopeInput.revisit.questions,[topic,'actual total?','which route?'])
  assert.equal(evidence.scopeInput.revisit.source,original)
  assert.equal(progress.uncheckedGoals,1)
  assert.equal(progress.uncheckedQuestions,3)
  const response={requestId:id,goals:[1,2,3,4].map(goal=>({...observed,goal})),
    contrast:{...contrast,unknown:[]},limitations:[],findings:[]}
  const checked=JSON.parse(cli(repo,['answer',id],response).stdout)
  assert.equal(checked.status,'reviewed')
  assert.equal(checked.progress.uncheckedQuestions,0)
  assert.equal(checked.goals[1].kind,'question')
  assert.equal(revisit(id).status,1)
  assert.equal(cli(repo,['feedback',id,'missed','--note','second effect']).status,0)
  const data={feedback:1,check:'scope',comparison:'contrast',basis:'omitted',exception:'optional',refs:[ref]}
  assert.equal(cli(repo,['rsi','learn',id],data).status,0)
  const receipt=JSON.parse(cli(repo,['rsi','log']).stdout).events[0].result
  assert.deepEqual(new Set(receipt.evidence[0].usedIn),
    new Set(['goal 1','question 2','question 3','question 4','contrast']))
  const replayed=cli(repo,['replay',id]).stdout
  assert.equal(replayed.replaceAll(requestId(replayed),'ID'),text.replaceAll(id,'ID'))
  assert.ok(!text.includes(original))
  assert.deepEqual(JSON.parse(cli(repo,['report',original]).stdout),prior)
  const holdout=respond(repo,base,commit(),'eval',{limitations:[topic],findings:[]})
  assert.equal(revisit(holdout.id).status,1)
})

test('conflicting answers to a follow-up cannot close it in either order', t=>{
  const {repo,write,commit}=project(t)
  write('a.py','flag = False')
  const before=commit()
  write('a.py','flag = True')
  const original=respond(repo,before,commit(),'daily',{limitations:['scope?'],findings:[]})
  const first={goal:1,observation:'enabled',refs:[{side:'after',path:'a.py',line:1,quote:'flag = True'}],unknown:[]}
  const second={...first,unknown:['retry?']}
  for (const goals of [[first,second],[second,first]]) {
    const id=requestId(cli(repo,['revisit',original.id]).stdout)
    const answer=JSON.parse(cli(repo,['answer',id],{requestId:id,goals,limitations:[],findings:[]}).stdout)
    assert.equal(answer.status,'incomplete')
    assert.equal(answer.progress.uncheckedGoals,0)
    assert.equal(answer.progress.uncheckedQuestions,1)
    const next=requestId(cli(repo,['revisit',id]).stdout)
    const scope=JSON.parse(cli(repo,['report',next]).stdout).evidence.scopeInput
    assert.deepEqual(scope.revisit.questions,['scope?','retry?'])
  }
})

test('learning from historical merged observations cannot assign the evidence to a single answer', async t=>{
  const {collect}=await import('../dist/evidence.js')
  const {prepare}=await import('../dist/review.js')
  const {derive}=await import('../dist/lessons.js')
  const {repo,write,commit}=project(t)
  write('terms.md','Entry is free.')
  write('gate.py','def cost(): return 0')
  const base=commit()
  write('gate.py','def cost(): return 1')
  const {evidence}=collect(repo,base,commit(),undefined,{goals:['entry cost']})
  const {request}=prepare(evidence,'daily')
  const rule={side:'before',path:'terms.md',line:1,quote:'Entry is free.'}
  const old={side:'before',path:'gate.py',line:1,quote:'def cost(): return 0'}
  const now={side:'after',path:'gate.py',line:1,quote:'def cost(): return 1'}
  // 0.9.0 kept the union of citations but lost their individual owners.
  const run={request,feedback:[{kind:'missed'}],result:{findings:[],goals:[
    {goal:1,observation:'entry cost',refs:[rule,old,now],invalid:['repeated goal']},
  ]}}
  for (const requirement of [[old,rule],[rule,old]]) {
    const {result}=derive(repo,run,undefined,{feedback:1,comparison:'chain',check:'scope',
      basis:'charged for entry',exception:'exit',refs:{requirement,trigger:[now],decision:[now],result:[now]}})
    assert.equal(result.chain.cited['goal 1'],null)
    assert.equal(result.chain.originalContract,null)
    assert.ok(result.evidence.every(row=>row.usedIn.includes('goal 1')))
  }
})
