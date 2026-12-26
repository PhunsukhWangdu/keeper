import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

function review(t, mode, ...opts) {
  return delivery(t, mode, '', ...opts)
}

function delivery(t, mode, preamble, ...opts) {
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
  writeFileSync(join(repo,'bill.py'), preamble+'total = fee(count)')
  git('-C',repo,'add','.')
  git('-C',repo,'commit','-qm','base')
  const changed = 'total = fee(count + 1)'
  writeFileSync(join(repo,'bill.py'), preamble+changed)
  function cli(args, input, status=0, timeout) {
    const reply = spawnSync(process.execPath, ['dist/cli.js',...args,'--repo',repo],
      { env, encoding:'utf8', input:Buffer.isBuffer(input) ? input : JSON.stringify(input), timeout })
    assert.equal(reply.status, status, reply.stderr)
    return reply.stdout
  }
  const prompt = cli(['review','--worktree','--mode',mode,'--format','prompt','--contract','terms.md',...opts])
  assert.match(prompt, /def fee/)
  assert.ok(!prompt.includes(end))
  const id = prompt.match(/"requestId":"([^"]+)"/)[1]
  const finding = {decision:'extra fee',scenario:'first delivery',impact:'charged once',refs:[
    {side:'before',path:'terms.md',line:1,quote:term},
    {side:'after',path:'bill.py',line:preamble.split('\n').length,quote:changed},
  ]}
  const outside = {side:'after',path:'rule.py',line:16,quote:end}
  return {cli,id,finding,outside,draftFile:join(dir,'draft.json')}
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

test('a missed decision can reuse a cited observation without exporting project facts', t=>{
  const {cli,id,finding,outside}=review(t,'daily','--goal','price')
  const row={goal:1,observation:'The first parcel costs one',refs:finding.refs,unknown:['exception?']}
  cli(['answer',id],{requestId:id,findings:[],goals:[row],limitations:[]})
  const incident={feedback:1,check:'scope',comparison:'contrast',observedIn:'goal 1',
    basis:'one is not free',exception:'second parcel'}
  const learn=['rsi','learn',id]
  cli(learn,incident,1)
  cli(['feedback',id,'missed','--note','fee on first parcel'])
  cli(learn,{...incident,observedIn:'question 1'},1)
  cli(learn,{...incident,refs:[outside]},1)
  assert.deepEqual(JSON.parse(cli(learn,incident)),{lesson:'scope:contrast'})
  const {events}=JSON.parse(cli(['rsi','log']))
  assert.equal(events.length,1)
  const receipt=events[0].result
  assert.equal(receipt.observedIn,'goal 1')
  assert.deepEqual(receipt.evidence.map(ref=>ref.quote),finding.refs.map(ref=>ref.quote))
  assert.ok(receipt.evidence.every(r=>r.usedIn.includes('goal 1')))
  assert.equal(JSON.parse(cli(['report',id])).findings.length,0)
})

test('separate rows with one goal number cannot form a cited observation', t=>{
  const {cli,id,finding}=review(t,'daily','--goal','first price')
  const goals=[{goal:1,observation:'delivery charged',refs:[],unknown:[]},
    {goal:1,observation:'',refs:finding.refs,unknown:[]}]
  const report=JSON.parse(cli(['answer',id],{requestId:id,findings:[],limitations:[],goals},1))
  const md=cli(['report',id,'--format','markdown'])
  assert.equal(md.match(/first price/g)?.length,1)
  assert.ok(md.includes('delivery charged') && md.includes(finding.refs[0].quote))
  const [statement,proof]=report.goals[0].entries
  assert.equal(statement.observation,'delivery charged')
  assert.equal(statement.refs.length,0)
  assert.equal(proof.observation,undefined)
  assert.equal(proof.refs.length,2)
  assert.equal(report.progress.verified,2)
  cli(['feedback',id,'missed','--note','first delivery charge'])
  const incident={feedback:1,check:'scope',comparison:'contrast',basis:'not free',exception:'later order'}
  cli(['rsi','learn',id],{...incident,observedIn:'goal 1'},1)
  cli(['rsi','learn',id],{...incident,refs:finding.refs})
  assert.equal(JSON.parse(cli(['rsi','log'])).events.length,1)
})

test('a duplicate target can be traced to one explicitly cited original row', t=>{
  const {cli,id,finding}=review(t,'daily','--goal','delivery','--goal','total')
  const row={goal:1,observation:'amount charged',refs:finding.refs,unknown:[]}
  const goals=[{...row,goal:2},{...row,refs:[],unknown:['first?']},row]
  const saved=JSON.parse(cli(['answer',id],{requestId:id,findings:[],limitations:[],goals},1))
  assert.equal(saved.progress.uncheckedGoals,1)
  assert.match(cli(['revisit',id]),/first\?/)
  cli(['feedback',id,'missed','--note','charged on first'])
  const incident={feedback:1,check:'scope',comparison:'contrast',basis:'charged',exception:'later order'}
  const learn=['rsi','learn',id]
  cli(learn,{...incident,observedIn:'goal 1 row 2'},1)
  cli(learn,{...incident,observedIn:'goal 1 row 3'})
  const {evidence}=JSON.parse(cli(['rsi','log'])).events[0].result
  assert.ok(evidence.every(r=>r.usedIn.includes('goal 1 row 3') && !r.usedIn.includes('goal 1 row 2')))
})

test('a follow-up can reuse the question or contrast with only its own checked lines', t=>{
  const {cli,id,finding,outside}=review(t,'daily','--lesson','scope:contrast','--citation','quote')
  const contrast={pair:'1 or 2',expected:'0 or 1',before:'0 or 1',after:'1 or 2',refs:finding.refs,unknown:[]}
  cli(['answer',id],{requestId:id,contrast,findings:[],limitations:['pickup?']})
  const next=cli(['revisit',id]).match(/"requestId":"([^"]+)"/)[1]
  const goals=[{goal:1,observation:'includes pickup',refs:[outside],unknown:[]}]
  cli(['answer',next],{requestId:next,contrast,goals,findings:[],limitations:[]})
  cli(['feedback',next,'missed','--note','first delivery charge'])
  const incident={feedback:1,check:'scope',comparison:'contrast',basis:'charged',exception:'later order'}
  for (const observedIn of ['goal 1','question 1','contrast']) {
    cli(['rsi','learn',next],{...incident,observedIn},observedIn==='goal 1' ? 1 : 0)
  }
  const {events}=JSON.parse(cli(['rsi','log']))
  assert.deepEqual(events.map(e=>e.result.observedIn),['question 1','contrast'])
  assert.deepEqual(events.map(e=>e.result.evidence.map(r=>r.quote)),[[outside.quote],finding.refs.map(r=>r.quote)])
})

test('learning compares a reproduced path with each original claim, without pooling their citations', t=>{
  const {cli,id,finding}=review(t,'daily')
  const [rule,call]=finding.refs
  const charge={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  const answer={requestId:id,limitations:[],findings:[finding,{...finding,decision:'related',refs:[charge]}]}
  cli(['answer',id],answer)
  cli(['feedback',id,'missed','--note','a private reproduction'])
  const refs={requirement:[rule],trigger:[call],decision:[charge,{...charge},{...charge,quote:'  '+charge.quote}],result:[call]}
  const data={feedback:1,check:'scope',comparison:'chain',refs,
    basis:'the caller adds one before computing the charge',exception:'additional deliveries cost money'}
  const learn=['rsi','learn',id]
  for (const bad of [{result:[]},{trigger:[rule]},{decision:[charge,{...charge,line:3}]}])
    cli(learn,{...data,refs:{...refs,...bad}},1)
  assert.deepEqual(JSON.parse(cli(learn,data)),{lesson:'scope:chain'})
  const {events}=JSON.parse(cli(['rsi','log']))
  assert.equal(events.length,1)
  const receipt=events[0].result
  const all={requirement:'all',trigger:'all',decision:'all',result:'all'}
  assert.equal(receipt.evidence.length,4) // Same line in two roles, repeated decision counted once.
  assert.deepEqual(receipt.chain.shown,all)
  assert.deepEqual(receipt.chain.cited.F1,{...all,decision:'none'})
  assert.deepEqual(receipt.chain.cited.F2,{requirement:'none',trigger:'none',decision:'all',result:'none'})
  assert.equal(receipt.evidence.find(r=>r.role==='decision').usedIn[0],'F2')
  assert.deepEqual(JSON.parse(cli(['report',id])).findings.map(f=>f.refs.length),[2,1])
})

test('a host draft and a confirmed delivery can be compared without pooling evidence or exporting the incident', t=>{
  const {cli,id,finding,draftFile}=review(t,'daily')
  const [rule,call]=finding.refs
  const charge={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  // A draft within the input bound can exceed it if embedded in another JSON string.
  const raw=JSON.stringify({requestId:id,limitations:['\uFFFD'+'a=""'.repeat(110000)],findings:[
    {...finding,decision:'private draft only',refs:[rule,call,{...charge,line:3}]},
    {...finding,refs:[charge]},
  ]})
  const invalid=Buffer.from(raw)
  invalid[invalid.indexOf('\uFFFD')]=0xff
  cli(['preflight',id],invalid,1)
  cli(['preflight',id],JSON.parse(raw))
  cli(['answer',id],{requestId:id,limitations:[],findings:[{...finding,refs:[rule,call,charge]}]})
  cli(['feedback',id,'confirmed','--finding','F1','--note','fee reproduced locally'])
  const before=cli(['report',id])
  const data={feedback:1,check:'scope',comparison:'chain',
    refs:{requirement:[rule],trigger:[call],decision:[charge],result:[call]},
    basis:'charged on first delivery',exception:'second delivery'}
  const learn=['rsi','learn',id,'--draft-file',draftFile]
  cli(['rsi','learn',id],{...data,draft:draftFile},1)
  if (process.platform!=='win32') {
    execFileSync('mkfifo',[draftFile])
    cli(learn,data,1,5000)
    rmSync(draftFile)
  }
  for (const draft of [invalid,raw.replace(id,'elsewhere'),'not JSON',raw+' '.repeat(410000)]) {
    writeFileSync(draftFile,draft)
    cli(learn,data,1)
  }
  writeFileSync(draftFile,raw)
  assert.deepEqual(JSON.parse(cli(learn,data)),{lesson:'scope:chain',trial:'preflight'})
  const log=cli(['rsi','log'])
  assert.doesNotMatch(log,/private draft only/)
  const {events}=JSON.parse(log)
  assert.equal(events.length,1)
  const {chain}=events[0].result
  assert.equal(chain.draft.sha256,createHash('sha256').update(raw).digest('hex'))
  assert.equal(chain.draft.cited['draft[0]'].decision,'none')
  assert.equal(chain.draft.cited['draft[1]'].decision,'all')
  assert.equal(chain.draft.cited['draft[1]'].trigger,'none')
  assert.equal(chain.cited.F1.decision,'all')
  assert.deepEqual(chain.draft.invalid.map(x=>[x.finding,x.index]),[[0,2]])
  assert.equal(cli(['report',id]),before)
})

test('a bound draft with no format errors can still omit requested work', t=>{
  const {cli,id}=review(t,'eval','--goal','first bill','--goal','retry')
  const draft={requestId:id,findings:[],limitations:[],goals:[]}
  const proof=JSON.parse(cli(['preflight',id],draft))
  const task=cli(['preflight',id,'--format','prompt'],draft)
  const report=JSON.parse(cli(['answer',id],draft))
  assert.deepEqual(report.errors,[])
  assert.equal(report.status,'incomplete')
  assert.equal(report.progress.uncheckedGoals,2)
  assert.equal(report.progress.partial,true)
  assert.deepEqual(proof.progress,report.progress)
  assert.match(task,/"unresolved":\["goal 1","goal 2"\]/)
})

test('a missed issue observed outside findings has the same attribution before and after delivery', t=>{
  const {cli,id,finding,draftFile}=review(t,'daily','--goal','cost','--lesson','scope:contrast')
  const [rule,call]=finding.refs
  const charge={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  const draft={requestId:id,findings:[],limitations:[],goals:[
    {goal:1,observation:'increases count',refs:[call],unknown:[]},
    {goal:1,observation:'computes cost',refs:[charge],unknown:[]},
  ],contrast:{pair:'one, two',expected:'0,1',before:'0,1',after:'1,2',refs:[rule],unknown:[]}}
  cli(['answer',id],draft,1)
  cli(['feedback',id,'missed','--note','first delivery charged'])
  writeFileSync(draftFile,JSON.stringify(draft))
  cli(['rsi','learn',id,'--draft-file',draftFile],{feedback:1,check:'scope',comparison:'chain',
    refs:{requirement:[rule],trigger:[call],decision:[charge],result:[call]},
    basis:'actual charge for one',exception:'two cost one'})
  const {chain}=JSON.parse(cli(['rsi','log'])).events[0].result
  assert.equal(chain.cited['goal 1 row 1'].decision,'none')
  assert.equal(chain.cited['goal 1 row 2'].decision,'all')
  assert.equal(chain.cited.contrast.requirement,'all')
  assert.deepEqual(chain.draft.cited,chain.cited)
})

test('a critique can be compared with independent evidence even if the final claim moved or went missing', t=>{
  const {cli,id,finding,draftFile}=review(t,'daily')
  const [rule,call]=finding.refs
  const charge={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  const other={...finding,decision:'other claim',refs:[charge]}
  const draft={requestId:id,limitations:[],findings:[other,finding]}
  const question=JSON.parse(cli(['preflight',id,'--isolate','1'],draft))
  const reply={state:'gap',role:'decision',reason:'private question',alternative:'fee waived',seek:'actual calculation'}
  const replies=[{index:1,ticket:question.ticket,reply}]
  const file=draftFile+'.reviews'
  writeFileSync(file,JSON.stringify(replies))
  writeFileSync(draftFile,JSON.stringify(draft))
  const learn=['rsi','learn',id,'--draft-file',draftFile,'--critique-file',file]
  const data={feedback:1,draftIndex:1,check:'scope',comparison:'chain',
    refs:{requirement:[rule],trigger:[call],decision:[charge],result:[call]},
    basis:'fee for a first order',exception:'later order'}
  cli(['answer',id],{requestId:id,limitations:[],findings:[{...finding,refs:[rule,charge]},other]})
  cli(['feedback',id,'confirmed','--finding','F1','--note','fee reproduced'])
  cli(['feedback',id,'missed','--note','other outcome not reported'])
  const before=cli(['report',id])
  for (const draftIndex of [0,undefined,'1']) cli(learn,{...data,draftIndex},1)
  cli(learn.slice(0,-2),data,1)
  writeFileSync(draftFile,JSON.stringify(draft)+'\n')
  cli(learn,data,1)
  writeFileSync(draftFile,JSON.stringify(draft))
  assert.deepEqual(JSON.parse(cli(learn,data)),{lesson:'scope:chain',trial:'isolate',focus:['decision']})
  cli(learn,{...data,feedback:2})
  const log=cli(['rsi','log'])
  assert.doesNotMatch(log,/private question/)
  const {events}=JSON.parse(log)
  assert.equal(events.length,2)
  const [confirmed,missed]=events.map(e=>e.result.chain.draft.critique)
  assert.equal(confirmed.index,1)
  assert.equal(confirmed.state,'gap')
  assert.equal(confirmed.role,'decision')
  assert.equal(confirmed.delivered,'F1')
  assert.deepEqual(confirmed.gained,['decision'])
  assert.deepEqual(confirmed.lost,['trigger','result'])
  assert.equal(missed.delivered,null)
  assert.equal(missed.gained,null)
  assert.equal(missed.lost,null)
  assert.equal(cli(['report',id]),before)
})

test('the isolated reader sees exact indentation from the frozen line, never a normalized quote or an adjacent line', t=>{
  for (const mode of ['eval','daily']) {
    const {id,cli,finding}=review(t,mode,'--citation','quote')
    const row={side:'after',path:'rule.py',quote:'return max(0, n - 1)'}
    const outside={side:'after',path:'rule.py',quote:'# First delivery includes pickup.'}
    const draft={requestId:id,findings:[{...finding,refs:[row,outside]}],limitations:[]}
    const {prompt}=JSON.parse(cli(['preflight',id,'--isolate','0'],draft))
    assert.ok(prompt.includes('    '+row.quote))
    assert.equal(prompt.includes(outside.quote),mode==='daily')
    assert.ok(!prompt.includes('def fee') && !prompt.includes('# note'))
  }
})

test('a historical draft can suggest backtracking only where a visible clue reaches missing evidence in that claim', t=>{
  const {cli,id,finding,draftFile}=delivery(t,'eval','from rule import fee\n')
  const [rule,call]=finding.refs
  const value={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  const other={...finding,decision:'Separate observation',refs:[rule,value]}
  const draft={requestId:id,findings:[other,finding],limitations:[]}
  writeFileSync(draftFile,JSON.stringify(draft))
  cli(['answer',id],{...draft,findings:[{...finding,refs:[rule,call,value]}]})
  cli(['feedback',id,'confirmed','--finding','F1','--note','reproduced'])
  cli(['feedback',id,'missed','--note','no corresponding row'])
  const data={feedback:1,draftIndex:1,check:'scope',comparison:'chain',basis:'first delivery',exception:'later',
    refs:{requirement:[rule],trigger:[call],decision:[value],result:[call]}}
  const learn=['rsi','learn',id,'--draft-file',draftFile,'--backtrack']
  const before=cli(['report',id])
  for (const draftIndex of [undefined,-1,2,'1']) cli(learn,{...data,draftIndex},1)
  assert.deepEqual(JSON.parse(cli(learn,data)),{lesson:'scope:chain',trial:'backtrack',focus:['decision']})
  cli(learn,{...data,feedback:2})
  const complete={...draft,findings:[other,{...finding,refs:[rule,call,value]}]}
  writeFileSync(draftFile,JSON.stringify(complete))
  assert.deepEqual(JSON.parse(cli(learn,data)),{lesson:'scope:chain',trial:'preflight'})
  const [first,second,third]=JSON.parse(cli(['rsi','log'])).events.map(e=>e.result.chain.draft.backtrack)
  assert.deepEqual(first.gained,['decision'])
  assert.equal(first.delivered,'F1')
  assert.equal(second.delivered,null)
  assert.equal(second.gained,null)
  assert.deepEqual(third.linked,[])
  assert.equal(cli(['report',id]),before)
})

test('one same-named function in another file does not establish a call', t=>{
  const {cli,id,finding}=review(t,'eval')
  const draft={requestId:id,findings:[finding],limitations:[]}
  const {backtrack}=JSON.parse(cli(['preflight',id,'--backtrack'],draft))
  assert.ok(!backtrack.links.some(edge=>edge.call))
})

test('revising retains an entry, checks additions in the original scope and can retract a different claim', t=>{
  for (const mode of ['eval','daily']) {
    const {cli,id,finding,outside,draftFile}=review(t,mode)
    const draft={requestId:id,findings:[{...finding,decision:'wrong context'},finding],limitations:['need to check fee']}
    const ask=['preflight',id,'--revise']
    const {revision}=JSON.parse(cli(ask,draft))
    assert.ok(revision && cli([...ask,'--format','prompt'],draft).includes(revision))
    const revise=['revise',id,'--draft-file',draftFile]
    const reply={revision,changes:[{index:1,drop:[],add:[outside],impact:'second delivery'},
      {index:0,withdraw:'different branch'}],findings:[],limitations:[]}
    writeFileSync(draftFile,JSON.stringify(draft))
    const {answer,changes,errors}=JSON.parse(cli(revise,reply))
    assert.deepEqual(answer.findings,[{...finding,impact:'second delivery',refs:[...finding.refs,outside]}])
    const update=changes.find(c=>c.index===1)
    assert.equal(update.retained.length,2)
    assert.equal(update.added.length,mode==='eval'?0:1)
    assert.equal(update.delivered,mode==='eval'?null:'F1')
    assert.equal(changes.find(c=>c.index===0).withdraw,'different branch')
    const final=JSON.parse(cli(['answer',id],answer,mode==='eval'?1:0))
    assert.deepEqual(errors,final.errors)
    assert.equal(final.findings.length,mode==='eval'?0:1)
    assert.equal(final.status,'incomplete')
    cli(revise,reply,1)
  }
})

test('a revision accounts for each draft claim once and cannot transfer to another draft', t=>{
  const {cli,id,finding,draftFile}=review(t,'eval')
  const empty={requestId:id,limitations:[],findings:[]}
  const ask=['preflight',id,'--revise']
  cli(ask,{...empty,findings:null},1)
  cli([...ask,'--format','prompt'],{...empty,findings:undefined},1)
  assert.ok(JSON.parse(cli(['preflight',id],{...empty,findings:null})).errors.length)
  const ticket=JSON.parse(cli(ask,empty)).revision
  writeFileSync(draftFile,JSON.stringify(empty))
  const added=JSON.parse(cli(['revise',id,'--draft-file',draftFile],
    {revision:ticket,changes:[],findings:[finding],limitations:[]}))
  assert.equal(added.changes[0].delivered,'F1')
  const draft={requestId:id,findings:[finding,finding],limitations:[]}
  const {revision}=JSON.parse(cli(['preflight',id,'--revise'],draft))
  const revise=['revise',id,'--draft-file',draftFile]
  const row={index:0,drop:[],add:[]}
  const reply={revision,changes:[row,{...row,index:1}],findings:[],limitations:[]}
  writeFileSync(draftFile,JSON.stringify(draft)+'\n')
  cli(revise,reply,1)
  writeFileSync(draftFile,JSON.stringify(draft))
  for (const changes of [[row],[row,row],[row,{...row,index:2}],[row,{...row,index:1,drop:[2],why:'out of range'}],
      [row,{...row,index:1,drop:[0]}],[row,{...row,index:1,withdraw:'also editing'}]])
    cli(revise,{...reply,changes},1)
  const expanded=JSON.parse(cli(revise,reply))
  assert.deepEqual(expanded.changes.map(c=>c.delivered),['F1','F1'])
  assert.equal(JSON.parse(cli(['report',id])).status,'pending')
})

test('a mixed revision cannot consume the request or pass as an empty final report', t=>{
  const {cli,id,finding,draftFile}=review(t,'eval')
  const draft={requestId:id,findings:[finding],limitations:[]}
  writeFileSync(draftFile,JSON.stringify(draft))
  const {revision}=JSON.parse(cli(['preflight',id,'--revise'],draft))
  const reply={revision,changes:[{index:0,drop:[],add:[]}],findings:[],limitations:[]}
  const mixed={requestId:id,...reply}
  cli(['preflight',id],mixed,1)
  assert.equal(JSON.parse(cli(['answer',id],mixed,1)).bound,false)
  const {answer}=JSON.parse(cli(['revise',id,'--draft-file',draftFile],reply))
  assert.equal(JSON.parse(cli(['answer',id],answer)).findings.length,1)
})

test('a confirmed result can teach the loss of one anchor even when another anchor was added', t=>{
  const {cli,id,draftFile,finding}=delivery(t,'eval','from rule import fee\n')
  const [rule,call]=finding.refs
  const binding={side:'after',path:'bill.py',line:1,quote:'from rule import fee'}
  const value={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  const draft={requestId:id,findings:[{...finding,refs:[rule,call,binding]}],limitations:[]}
  writeFileSync(draftFile,JSON.stringify(draft))
  const independent={...finding,decision:'separate claim',refs:[rule,binding]}
  cli(['answer',id],{...draft,findings:[independent,{...finding,refs:[rule,call,value]}]})
  cli(['feedback',id,'confirmed','--finding','F2','--note','reproduced'])
  const incident={feedback:1,draftIndex:0,check:'scope',comparison:'chain',basis:'delivery fee',exception:'free first',
    refs:{requirement:[rule],trigger:[call],decision:[binding,value],result:[call]}}
  const learn=['rsi','learn',id,'--draft-file',draftFile,'--revise']
  const before=cli(['report',id])
  assert.deepEqual(JSON.parse(cli(learn,incident)),{lesson:'scope:chain',trial:'revise',focus:['decision']})
  const row=JSON.parse(cli(['rsi','log'])).events.at(-1).result.chain.draft.revision
  assert.deepEqual([row.retained,row.removed,row.added],[[0,1,4],[2],[3]])
  assert.equal(row.delivered,'F2')
  assert.equal(before,cli(['report',id]))
  cli(['feedback',id,'false-positive','--finding','F2','--note','counterexample'])
  for (const feedback of [1,2]) assert.notEqual(JSON.parse(cli(learn,{...incident,feedback})).trial,'revise')
  cli(['feedback',id,'missed','--note','no final finding'])
  assert.notEqual(JSON.parse(cli(learn,{...incident,feedback:3})).trial,'revise')
  assert.equal(JSON.parse(cli(['rsi','log'])).events.at(-1).result.chain.draft.revision.removed,null)
})

test('ambiguous JSON cannot silently remove evidence or a limitation', t=>{
  const {cli,id,finding,draftFile}=review(t,'eval')
  const draft={requestId:id,findings:[finding],limitations:['contains "key": and a backslash \\']}
  writeFileSync(draftFile,JSON.stringify(draft))
  const {revision}=JSON.parse(cli(['preflight',id,'--revise'],draft))
  const revise=['revise',id,'--draft-file',draftFile]
  const text=JSON.stringify({revision,changes:[{index:0,drop:[1],add:[],why:'wrong branch'}],findings:[],limitations:[]})
  const raw=Buffer.from(JSON.stringify(draft).replace('"refs":','"r\\u0065fs":[],"refs":'))
  cli(['preflight',id,'--revise'],raw,1)
  assert.equal(JSON.parse(cli(['answer',id],raw,1)).bound,false)
  for (const input of [text.replace('"add":[]','"add":["bad"],"add":[]'),
      text.replace('"limitations":[]','"limitations":["unknown"],"limitations":[]'),
      text.replace('[1]','[1e-400]'),text.replace('[1]','[1.0000000000000000001]')]) cli(revise,Buffer.from(input),1)
  const expanded=JSON.parse(cli(revise,Buffer.from(text.replace('[1]','[10e-1]'))))
  assert.deepEqual(expanded.answer.findings[0].refs,[finding.refs[0]])
})

test('invalid transport bytes cannot close an answer, a literal replacement character can',t=>{
  const {cli,id,finding}=review(t,'eval')
  const draft={requestId:id,findings:[{...finding,decision:'item \uFFFD'}],limitations:[]}
  const invalid=Buffer.from(JSON.stringify(draft).replace('\uFFFD','@'))
  invalid[invalid.indexOf('@')]=0xff
  cli(['preflight',id],invalid,1)
  assert.equal(JSON.parse(cli(['answer',id],invalid,1)).bound,false)
  assert.equal(JSON.parse(cli(['report',id])).status,'pending')
  const result=JSON.parse(cli(['answer',id],draft))
  assert.equal(result.findings[0].decision,draft.findings[0].decision)
})

test('compare complete answers before submission without guessing a match or merging rows', t=>{
  const {cli,id,finding,draftFile,outside}=review(t,'eval')
  const [contract,caller]=finding.refs
  const calculation={side:'after',path:'rule.py',line:2,quote:'return max(0, n - 1)'}
  const draft={requestId:id,findings:[finding],limitations:['check caller']}
  writeFileSync(draftFile,JSON.stringify(draft))
  const unrelated={...finding,decision:'another point'}
  const revised={...finding,refs:[contract,calculation]}
  const final={...draft,findings:[unrelated,revised],limitations:[]}
  const args=['preflight',id,'--draft-file',draftFile,'--pair']
  const comparison=JSON.parse(cli([...args,'0:1'],final))
  const row=comparison.changes[0]
  assert.equal(row.delivered,'F2')
  assert.deepEqual(row.removed.map(p=>p.path),[caller.path])
  assert.deepEqual(row.added.map(p=>p.line),[calculation.line])
  assert.deepEqual(comparison.limitations.removed,draft.limitations)
  for (const pair of ['-1:0','0:2','0:0.1','1:0']) cli([...args,pair],final,1)
  const broken=JSON.parse(cli([...args,'0:1'],{...final,findings:[unrelated,{...revised,refs:[contract,outside]}]}))
  assert.equal(broken.changes[0].delivered,null)
  assert.equal(broken.changes[0].invalidAfter[0].index,1)
  const noMatch=JSON.parse(cli([...args,'0:-'],{...final,findings:[]}))
  assert.equal(noMatch.changes[0].removed.length,2)
  assert.equal(noMatch.changes[0].output,null)
  writeFileSync(draftFile,JSON.stringify({...draft,findings:[finding,unrelated,null]}))
  const batch=JSON.parse(cli([...args,'0:1','--pair','1:0','--pair','2:-'],final))
  assert.deepEqual(batch.changes.map(c=>[c.delivered,c.removed.length]),[['F2',1],['F1',0],[null,0]])
  assert.equal(batch.draftErrors.length,1)
  assert.deepEqual(batch.errors,[])
  cli([...args,'3:0','--pair','1:0'],final,1)
  writeFileSync(draftFile,JSON.stringify({...draft,requestId:'other'}))
  cli([...args,'0:1'],final,1)
  assert.equal(JSON.parse(cli(['report',id])).status,'pending')
  const answer=JSON.parse(cli(['answer',id],final))
  assert.equal(answer.findings.length,2)
  assert.equal(answer.findings[1].refs[1].line,calculation.line)
})

test('a comparison note returns the checked changes to the author without repeating either manuscript', t=>{
  for (const mode of ['eval','daily']) {
    const {cli,id,finding,draftFile,outside}=review(t,mode)
    const [term,call]=finding.refs
    const first={requestId:id,findings:[finding],limitations:['inspect next step']}
    const last={...first,findings:[{...finding,refs:[term,outside]}],limitations:[]}
    const draft=JSON.stringify(first)+'\r\n', candidate=JSON.stringify(last)+'\n'
    writeFileSync(draftFile,draft)
    const pair=['preflight',id,'--draft-file',draftFile,'--pair','0:0']
    const input=Buffer.from(candidate)
    const full=JSON.parse(cli(pair,input))
    const text=cli([...pair,'--format','note'],input)
    for (const hidden of [term.quote,call.quote,outside.quote,finding.decision,first.limitations[0]])
      assert.ok(!text.includes(hidden))
    const note=JSON.parse(text.slice(text.indexOf('\n')+1))
    const sha=s=>createHash('sha256').update(s).digest('hex')
    assert.equal(note.requestId,id)
    assert.equal(note.draftSha256,sha(draft))
    assert.equal(note.candidateSha256,sha(candidate))
    assert.deepEqual(note.errors,full.errors)
    assert.deepEqual(note.progress,full.progress)
    assert.deepEqual(note.limitations,{removed:1,added:0})
    const [row]=note.changes
    assert.deepEqual(row.removed,[['after',call.path,call.line]])
    assert.equal(row.retained,1)
    assert.deepEqual(row.added,mode==='daily' ? [['after',outside.path,outside.line]] : [])
    assert.equal(row.delivered,mode==='daily' ? 'F1' : null)
    assert.deepEqual(row.invalidAfter,full.changes[0].invalidAfter)
    cli([...pair,'--format','note','--critique-file',draftFile],input,1)
    assert.equal(JSON.parse(cli(['report',id])).status,'pending')
  }
})
