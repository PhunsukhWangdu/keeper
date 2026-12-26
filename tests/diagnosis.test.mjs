import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

function review(t, mode, ...opts) {
  const dir = mkdtempSync(join(tmpdir(), 'keeper explanation-'))
  t.after(() => rmSync(dir, { recursive:true, force:true }))
  const repo = join(dir,'repo')
  const env = { PATH:process.env.PATH, HOME:dir, GIT_CONFIG_NOSYSTEM:'1', KEEPER_HOME:join(dir,'data') }
  const git = (...args) => execFileSync('git', ['-c','user.name=Test','-c','user.email=test@example.invalid',...args], { env })
  git('init','-q','--template=',repo)
  const term = 'The first delivery is free.'
  const end = '# First delivery includes pickup.'
  writeFileSync(join(repo,'terms.md'), term)
  writeFileSync(join(repo,'rule.py'), 'def fee(n):\n    return max(0, n - 1)\n' + '# note\n'.repeat(13) + end)
  writeFileSync(join(repo,'bill.py'), 'total = fee(count)')
  git('-C',repo,'add','.')
  git('-C',repo,'commit','-qm','base')
  const changed = 'total = fee(count + 1)'
  writeFileSync(join(repo,'bill.py'), changed)
  function cli(args, input, status=0) {
    const reply = spawnSync(process.execPath, ['dist/cli.js',...args,'--repo',repo],
      { env, encoding:'utf8', input:JSON.stringify(input) })
    assert.equal(reply.status, status, reply.stderr)
    return reply.stdout
  }
  const prompt = cli(['review','--worktree','--mode',mode,'--format','prompt','--contract','terms.md',...opts])
  assert.match(prompt, /def fee/)
  assert.ok(!prompt.includes(end))
  const id = prompt.match(/"requestId":"([^"]+)"/)[1]
  const finding = {decision:'extra fee',scenario:'first delivery',impact:'charged once',refs:[
    {side:'before',path:'terms.md',line:1,quote:term},
    {side:'after',path:'bill.py',line:1,quote:changed},
  ]}
  const outside = {side:'after',path:'rule.py',line:16,quote:end}
  return {cli,id,finding,outside}
}

test('daily distinguishes clipped material from a failed review even after a verified lookup', t => {
  const {cli,id,finding,outside} = review(t,'daily')
  assert.equal(cli(['show',id,'--path',outside.path]).split('\n').at(-1), outside.quote)
  finding.refs.push(outside)
  const answer = {requestId:id,findings:[finding],limitations:[]}
  const result = JSON.parse(cli(['answer',id],answer))
  assert.equal(result.status, 'incomplete')
  assert.equal(result.findings[0].verdict, 'risk')
  assert.equal(result.findings[0].refs.at(-1).source, 'repository')
  assert.deepEqual([result.errors,result.limitations,result.evidence.gaps], [[],[],[]])
  assert.partialDeepStrictEqual(result.progress, {binding:'bound',retained:1,filtered:0,
    partial:true,outside:1,limitations:0,errors:0,gaps:0})
  assert.deepEqual(JSON.parse(cli(['rsi','diagnose',id])).progress, result.progress)
  const markdown = cli(['report',id,'--format','markdown'])
  assert.match(markdown, /截取|截断|裁剪/)
  assert.match(markdown, /包外|材料外/)
  assert.match(markdown, /保留\D{0,8}1/)
})

test('eval identifies every rejected reference, keeps valid evidence and leaves the original answer intact', t => {
  const {cli,id,finding,outside} = review(t,'eval')
  const wrong = {requestId:'other',findings:[],limitations:[]}
  assert.equal(JSON.parse(cli(['answer',id],wrong,1)).progress.binding, 'unbound')
  assert.equal(JSON.parse(cli(['report',id])).status, 'pending')
  const rejected = {...finding,decision:'pickup',refs:[finding.refs[0], outside, {...finding.refs[1],quote:'wrong'}]}
  const result = JSON.parse(cli(['answer',id],{requestId:id,findings:[finding,rejected],limitations:[]},1))
  assert.equal(result.status,'incomplete')
  assert.deepEqual(result.findings.map(f=>f.decision), [finding.decision])
  assert.partialDeepStrictEqual(result.progress, {binding:'bound',retained:1,filtered:1})
  const [detail] = result.diagnostics
  assert.equal(detail.index,1)
  assert.deepEqual(detail.refs.map(r=>r.quote), [finding.refs[0].quote])
  assert.deepEqual(detail.invalid.map(r=>r.index), [1,2])
  for (const issue of detail.invalid) assert.ok(issue.reason.trim())
  assert.deepEqual(JSON.parse(cli(['rsi','diagnose',id])).filtered, result.diagnostics)
  const markdown = cli(['report',id,'--format','markdown'])
  assert.match(markdown, /发现\D{0,4}2/)
  assert.match(markdown, /引用\D{0,4}2/)
  assert.match(markdown, /引用\D{0,4}3/)
  assert.ok(markdown.includes('replay ' + id))
  assert.ok(!cli(['replay',id]).includes(id))
  assert.deepEqual(JSON.parse(cli(['report',id])).diagnostics,result.diagnostics)
})

test('a daily location outside the packet counts equally in a contrast, goal or filtered finding', t=>{
  const {cli,id,outside,finding}=review(t,'daily','--goal','total','--lesson','scope:contrast')
  const observed={refs:[outside],unknown:[]}
  const response={requestId:id,findings:[{...finding,refs:[outside,{}]}],limitations:[],
    contrast:{pair:'1 or 2',expected:'0 or 1',before:'0 or 1',after:'1 or 2',...observed},
    goals:[{goal:1,observation:'higher',...observed}]}
  const report=JSON.parse(cli(['answer',id],response,1))
  assert.deepEqual(report.findings,[])
  assert.equal(report.progress.verified,3)
  assert.equal(report.progress.outside,3)
  assert.equal(JSON.parse(cli(['rsi','diagnose',id])).progress.outside,3)
})
