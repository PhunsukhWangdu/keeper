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
