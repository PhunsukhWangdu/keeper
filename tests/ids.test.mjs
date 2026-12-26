import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

function project(t, initial) {
  const home = mkdtempSync(join(tmpdir(), 'keeper ids-'))
  t.after(() => rmSync(home, {recursive:true, force:true}))
  const repo = join(home,'project')
  const env = {PATH:process.env.PATH, HOME:home, GIT_CONFIG_NOSYSTEM:'1', KEEPER_HOME:join(home,'data')}
  const git = (...args) => execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',
    ...args],{env,encoding:'utf8'}).trim()
  git('init','-q','--template=',repo)
  const write = (text,name='fee.py') => writeFileSync(join(repo,name), text)
  const commit = () => {
    git('-C',repo,'add','.')
    git('-C',repo,'commit','-qm','fees')
    return git('-C',repo,'rev-parse','HEAD')
  }
  writeFileSync(join(repo,'terms.md'),'Only first and waived orders are free. Other orders cost one.')
  write(initial)
  const base = commit()
  function cli(args, input, status=0) {
    const r = spawnSync(process.execPath,['dist/cli.js',...args,'--repo',repo],
      {env,encoding:'utf8',input:JSON.stringify(input)})
    assert.equal(r.status,status,r.stderr || r.stdout)
    return r.stdout
  }
  function review(...args) {
    const text = cli(['review','--format','prompt','--contract','terms.md','--citation','id',...args])
    return {id:text.match(/"requestId":"([^"]+)"/)[1], packet:JSON.parse(text.split('\n\n')[1])}
  }
  return {write,commit,base,cli,review,storage:env.KEEPER_HOME}
}

const finding = refs => ({decision:'Fee omitted',scenario:'second ordinary order',impact:'zero instead of one',refs})

test('ID references distinguish repeated lines and both snapshots even when edits share text', t=>{
  const common = 'def fee(first, waived):\n    if first:\n        return 0\n    if waived:\n        return 0\n'
  const {base,write,commit,review,cli} = project(t,common+'    return 1\n')
  write(common+'    return 0\n')
  const head = commit()
  const {id,packet} = review('--base',base,'--head',head,'--method','edits','--goal','charge','--lesson','scope:contrast')
  const term = packet.contract.text.split(' ')[0]
  const rows = packet.changes[0].blocks.flatMap(b=>b.text.split('\n'))
  const [first,waived,last] = rows.filter(line=>line.endsWith('return 0')).map(line=>line.split(' ')[0].split('/'))
  const prior = rows.find(line=>line.endsWith('return 1')).split(' ')[0]
  const refs = [term,prior,last[0]]
  const goals = [{goal:1,observation:'fee dropped',refs:[last[0]],unknown:[]}]
  const contrast = {pair:'first and waived',expected:'free',before:'free',after:'free',refs:[...first,...waived],unknown:[]}
  const reply = {requestId:id,findings:[finding(refs)],goals,contrast,limitations:[]}
  const result = JSON.parse(cli(['answer',id],reply))
  const [candidate] = result.findings
  assert.equal(candidate.verdict,'question')
  assert.deepEqual(candidate.refs.map(r=>[r.snapshot,r.side,r.path,r.line]),[
    [base,'before','terms.md',1],[base,'before','fee.py',6],[head,'after','fee.py',6],
  ])
  assert.equal(result.goals[0].refs[0].quote,'return 0')
  assert.deepEqual(result.contrast.refs.map(r=>[r.side,r.line]),[['before',3],['after',3],['before',5],['after',5]])
  const replay = cli(['replay',id])
  const next = replay.match(/"requestId":"([^"]+)"/)[1]
  assert.notEqual(next,id)
  assert.equal(JSON.parse(cli(['answer',next],reply,1)).bound,false)
  assert.deepEqual(JSON.parse(cli(['answer',next],{...reply,requestId:next})).findings,result.findings)
})

test('only complete lines carry IDs and an invalid reference cannot borrow evidence from a sibling', t=>{
  const {write,review,cli} = project(t,'charge = 1\n')
  write('charge = 0\n\nE0123456789 = 0\n#'+'x'.repeat(4500))
  const {id,packet} = review('--worktree','--goal','cost','--lesson','scope:contrast')
  const text = packet.changes[0].versions.find(v=>v.side==='after').text
  const [line,empty,spoof,partial] = text.split('\n')
  const valid = line.split(' ')[0]
  assert.match(empty,/^-/)
  assert.match(partial,/^- #x+$/)
  assert.ok(spoof.endsWith(' E0123456789 = 0'))
  const broken = [valid,'E0123456789',{id:valid,quote:'charge = 1'},'charge = 0','-']
  const answer = {requestId:id,limitations:[],findings:[finding(broken),finding([valid])],
    goals:[{goal:1,observation:'free',refs:broken,unknown:[]}],
    contrast:{pair:'first and next',expected:'0,1',before:'1,1',after:'0,0',refs:broken,unknown:[]}}
  const r = JSON.parse(cli(['answer',id],answer,1))
  assert.equal(r.status,'incomplete')
  assert.deepEqual(r.findings.map(f=>f.refs.map(x=>x.quote)),[['charge = 0']])
  assert.deepEqual(r.diagnostics[0].invalid.map(e=>e.index),[1,2,3,4])
  for (const item of [r.diagnostics[0],r.goals[0],r.contrast]) assert.deepEqual(item.refs,r.findings[0].refs)
  assert.deepEqual([r.goals[0].state,r.contrast.state],['partial','partial'])
})

test('daily supplemental IDs resolve frozen files after edits and cannot enter eval', t=>{
  const {write,review,cli} = project(t,'charge = 1\n')
  write('charge = 0\n'+'# note\n'.repeat(70)+'invoice = charge\n')
  const daily = review('--worktree','--mode','daily')
  const fixed = review('--worktree','--mode','eval')
  assert.doesNotMatch(JSON.stringify(fixed.packet),/invoice = charge/)
  write('charge = 99\n')
  const show = run => ['show',run,'--path','fee.py','--format','ids']
  const rows = cli(show(daily.id)).split('\n')
  const extra = rows.find(line=>line.endsWith('invoice = charge')).split(' ')[0]
  const shown = rows[0].split(' ')[0]
  const visible = daily.packet.changes[0].versions.find(v=>v.side==='after').text.split(' ')[0]
  assert.match(extra,/^D/)
  cli(show(fixed.id),undefined,1)
  const inspect=requestId=>cli(['preflight',requestId,'--format','prompt'],
    {requestId,findings:[finding([extra])],limitations:[]})
  assert.match(inspect(daily.id),/invoice = charge/)
  assert.doesNotMatch(inspect(fixed.id),/invoice = charge|charge = 99/)
  const proof=JSON.parse(cli(['preflight',daily.id],{requestId:daily.id,
    findings:[finding([shown]),finding([visible])],limitations:[]}))
  assert.deepEqual(proof.claims.map(c=>proof.lines[c.selected[0]][0]),[shown,visible])
  // Seeing the same source through two different entry points is one finding.
  const report = JSON.parse(cli(['answer',daily.id],{requestId:daily.id,limitations:[],
    findings:[finding([visible,extra]),finding([shown,extra])]}))
  assert.equal(report.findings.length,1)
  const [first,ref] = report.findings[0].refs
  assert.deepEqual([first.source,first.line,first.quote],['packet',1,'charge = 0'])
  assert.deepEqual([ref.source,ref.snapshot,ref.side,ref.path,ref.line,ref.quote],
    ['repository',report.evidence.range.after,'after','fee.py',72,'invoice = charge'])
  const next=cli(['replay',daily.id]).match(/"requestId":"([^"]+)"/)[1]
  const comparison=JSON.parse(cli(['answer',next],{requestId:next,limitations:[],
    findings:[finding([shown,visible,...Array(100).fill(extra)])]}))
  assert.deepEqual(comparison.findings[0].refs.map(r=>r.line),[1,72])
  const [pair]=JSON.parse(cli(['sample']))
  assert.deepEqual(pair.shared.map(r=>r.line),[1,72])
  const rejected = JSON.parse(cli(['answer',fixed.id],{requestId:fixed.id,limitations:[],findings:[finding([extra])]},1))
  assert.deepEqual(rejected.findings,[])
  assert.equal(rejected.status,'incomplete')
})

test('only a separate assessment can support the exact claim and its own evidence', t=>{
  const {write,review,cli} = project(t,'def fee(first): return 0 if first else 1\n')
  write('def fee(first): return 0\nlabel = "free"\n')
  const {id,packet} = review('--worktree')
  const term = packet.contract.text.split(' ')[0]
  const [implementation,label] = packet.changes[0].versions.find(v=>v.side==='after').text
    .split('\n').map(line=>line.split(' ')[0])
  const falseClaim = {decision:'First order charged',scenario:'first purchase',impact:'paid one',
    refs:[term,label],verdict:'risk',outcome:'supported'}
  const payload = {findings:[finding([term,implementation]),falseClaim],limitations:[],
    verification:[{finding:'F2',state:'supported'}]}
  const submit = requestId=> JSON.parse(cli(['answer',requestId],{requestId,...payload}))
  const report = submit(id)
  assert.deepEqual(report.findings.map(f=>f.verdict),['question','question'])
  assert.deepEqual(report.verification.map(f=>f.state),['pending','pending'])
  cli(['feedback',id,'confirmed','--finding','F1','--note','private host feedback'])
  const check = finding=>{
    const prompt = cli(['verify',id,'--finding',finding])
    assert.doesNotMatch(prompt,/private host feedback/)
    for (const side of ['before','after']) assert.ok(!prompt.includes(report.evidence.range[side]))
    const {claim} = JSON.parse(prompt.split('\n\n')[1])
    assert.equal(claim.id,finding)
    return {ticket:prompt.match(/"ticket":"([^"]+)"/)[1],finding,refs:claim.refs.map(r=>r.id)}
  }
  const positive = {...check('F1'),outcome:'supported',reason:'A regular second order gets zero.',
    counterexample:'The first order can legitimately be free.'}
  const negative = {...check('F2'),outcome:'refuted',reason:'The label cannot impose a charge.',
    counterexample:'fee(true) still returns zero.'}
  const assess = (run,answer,status=0)=>cli(['assess',run,'--finding',answer.finding,'--reviewer','host'],answer,status)
  for (const bad of [{ticket:negative.ticket},{refs:[term,label]},{refs:[implementation]},{refs:[term]},
    {counterexample:''}]) assess(id,{...positive,...bad},1)
  assert.deepEqual(JSON.parse(cli(['report',id])).verification,report.verification)
  assert.equal(JSON.parse(assess(id,negative)).state,'refuted')
  assert.equal(JSON.parse(assess(id,positive)).state,'supported')
  cli(['feedback',id,'false-positive','--finding','F1'])
  const audited = JSON.parse(cli(['report',id]))
  assert.deepEqual(audited.verification.map(f=>f.state),['disputed','refuted'])
  assert.deepEqual(audited.findings,report.findings)
  assert.deepEqual(JSON.parse(cli(['rsi','diagnose',id])).verification,audited.verification)

  const next = cli(['replay',id]).match(/"requestId":"([^"]+)"/)[1]
  assert.deepEqual(submit(next).verification,report.verification)
  assess(next,positive,1)
})

test('a misfiled objection or an assessment restored onto another answer cannot certify a claim', t=>{
  const {write,review,cli,storage}=project(t,'cost = 1\n')
  write('cost = 0\n')
  const {id,packet}=review('--worktree')
  const refs=[packet.contract,packet.changes[0].versions.find(v=>v.side==='after')].map(v=>v.text.split(' ')[0])
  const db=join(storage,readdirSync(storage).find(f=>f.endsWith('.sqlite')))
  const submit=item=>cli(['answer',id],{requestId:id,findings:[item],limitations:[]})
  const state=()=>JSON.parse(cli(['report',id])).verification[0].state
  copyFileSync(db,db+'.pending')
  submit(finding(refs))
  const ticket=cli(['verify',id,'--finding','F1']).match(/"ticket":"([^"]+)"/)[1]
  function assess(outcome,reason) {
    cli(['assess',id,'--finding','F1','--reviewer','external'],{
      ticket,finding:'F1',outcome,refs,reason,counterexample:'Check the waiver condition.'})
  }
  assess('supported','The ordinary fee is absent.')
  assert.equal(state(),'supported')
  copyFileSync(db,db+'.opinion')
  assess('refuted','The order is waived.')
  assert.equal(state(),'disputed')
  const corrupted=new DatabaseSync(db,{enableForeignKeyConstraints:false})
  corrupted.exec(`UPDATE assessments SET run='orphan' WHERE json_extract(data,'$.outcome')='refuted'`)
  corrupted.close()
  assert.equal(state(),'damaged')
  copyFileSync(db+'.pending',db)
  submit({...finding(refs),decision:'The fee doubled.'})
  const restored=new DatabaseSync(db)
  restored.prepare('ATTACH DATABASE ? AS backup').run(db+'.opinion')
  restored.exec('INSERT INTO assessments SELECT * FROM backup.assessments')
  restored.close()
  assert.equal(state(),'damaged')
})

test('the evidence budget includes IDs for every additional code line', t=>{
  const source=n=>'count = '+n+'\n'+'# retained detail\n'.repeat(80)+('cost = '+n+'\n').repeat(120)
  const {base,write,commit,cli}=project(t,source(0))
  write(source(1))
  const head=commit()
  const size=(...options)=>Buffer.byteLength(cli(['review','--base',base,'--head',head,
    '--format','prompt','--citation','id','--contract','terms.md',...options]))
  const limit=size()
  for (const method of ['edits','context','flow','numbered']) assert.ok(size('--method',method)<=limit,method)
})

function assessFirst(cli,id) {
  const prompt=cli(['verify',id,'--finding','F1'])
  const ticket=prompt.match(/"ticket":"([^"]+)"/)[1]
  return (outcome,refs,status=0)=>cli(['assess',id,'--finding','F1','--reviewer','external'],{
    ticket,finding:'F1',outcome,refs,reason:'The second order takes the same path as the first.',
    counterexample:'Waived orders may be free.'},status)
}

test('a chain needs each link in the same finding, but one expression can prove multiple links', t=>{
  const {write,review,cli}=project(t,'def fee(first, waived): return 0 if first or waived else 1\n')
  write('def fee(first, waived): return 0\nlabel = "free"\n')
  const {id,packet}=review('--worktree','--lesson','scope:chain')
  const term=packet.contract.text.split(' ')[0]
  const versions=packet.changes[0].versions
  const prior=versions.find(v=>v.side==='before').text.split(' ')[0]
  const [now,other]=versions.find(v=>v.side==='after').text.split('\n').map(line=>line.split(' ')[0])
  const payload={requestId:id,findings:[finding([term,prior,now]),finding([term,other])],limitations:[]}
  const first=JSON.parse(cli(['answer',id],payload))
  const assess=assessFirst(cli,id)
  const chain={requirement:[term],trigger:[now],decision:[now],result:[now]}
  for (const bad of [[term,now],{...chain,requirement:[prior]},{...chain,trigger:[term]},
    {...chain,decision:[other]},{...chain,result:[prior]},{...chain,decision:[]}]) assess('supported',bad,1)
  assert.deepEqual(JSON.parse(cli(['report',id])).verification,first.verification)
  const supported=JSON.parse(assess('supported',chain))
  assert.equal(supported.state,'supported')
  assert.deepEqual(supported.records[0].chain,chain)
  assert.deepEqual(supported.records[0].missing,[])
  assert.deepEqual(JSON.parse(cli(['report',id])).findings,first.findings)
})

test('a missing decision can be investigated only in daily on the original snapshot', t=>{
  const {write,cli}=project(t,'def fee(): return 1\n')
  write('def fee():\n    return 0\n')
  for (const mode of ['eval','daily']) {
    const prompt=cli(['review','--worktree','--format','prompt','--mode',mode,
      '--contract','terms.md','--citation','quote','--lesson','scope:chain'])
    const id=prompt.match(/"requestId":"([^"]+)"/)[1]
    const refs=[{side:'before',path:'terms.md',quote:'Only first and waived orders are free. Other orders cost one.'},
      {side:'after',path:'fee.py',quote:'def fee():'}]
    const findings=[finding([...refs,refs[1]]),{...finding(refs),decision:'Other unrelated claim'}]
    const answer=JSON.parse(cli(['answer',id],{requestId:id,findings,limitations:[]}))
    assert.equal(answer.findings[0].verdict,'question')
    cli(['feedback',id,'confirmed','--finding','F1','--note','private host note'])
    const partial={requirement:['R1'],trigger:['R2'],decision:[],result:[]}
    const checked=JSON.parse(assessFirst(cli,id)('unknown',{...partial,trigger:['R2','R3']}))
    assert.deepEqual(checked.records[0].chain,partial)
    assert.equal(checked.state,'unknown')
    assert.deepEqual(checked.records[0].missing.sort(),['decision','result'])
    const revisit=['revisit',id,'--finding','F1']
    if (mode==='eval') { cli(revisit,undefined,1); continue }
    write('def fee(): return 99\n')
    const next=cli(revisit)
    assert.match(next,/Fee omitted/)
    assert.doesNotMatch(next,/Other unrelated claim|private host note|Waived orders may be free|return 99/)
    assert.match(next,/return 0/)
    assert.deepEqual(JSON.parse(cli(['rsi','diagnose',id])).verification[0],checked)
  }
})

test('a disabled chain keeps the ordinary independent assessment protocol', t=>{
  const {write,review,cli}=project(t,'cost = 1\n')
  write('cost = 0\n')
  const {id,packet}=review('--worktree','--lesson','scope:chain','--disable','scope')
  const refs=[packet.contract,packet.changes[0].versions.find(v=>v.side==='after')].map(v=>v.text.split(' ')[0])
  cli(['answer',id],{requestId:id,findings:[finding(refs)],limitations:[]})
  assert.equal(JSON.parse(assessFirst(cli,id)('supported',refs)).state,'supported')
})

test('before delivery each draft row sees only its own verified evidence, including rows lost on submission', t=>{
  const {write,review,cli}=project(t,'def fee(first, waived): return 0 if first or waived else 1\n')
  write('def fee(first, waived): return 0\nlabel = "free"\n')
  const {id,packet}=review('--worktree','--lesson','scope:chain','--goal','Check the fee')
  const term=packet.contract.text.split(' ')[0]
  const versions=packet.changes[0].versions
  const prior=versions.find(v=>v.side==='before').text.split(' ')[0]
  const [now,other]=versions.find(v=>v.side==='after').text.split('\n').map(line=>line.split(' ')[0])
  const broken=finding([term,prior,now.slice(1)])
  const unrelated=finding([term,other])
  const draft={requestId:id,findings:[broken,unrelated,unrelated],limitations:['not run'],
    goals:[{goal:1,observation:'the function returns zero',refs:[now],unknown:[]}]}
  const cmd=['preflight',id]
  const before=cli(['report',id])
  const check=JSON.parse(cli(cmd,draft))
  assert.deepEqual(check.claims.map(c=>c.index),[0,1,2])
  assert.deepEqual(check.claims[0].invalid.map(v=>v.index),[2])
  assert.equal(check.claims[0].target,false)
  assert.equal(check.claims[0].contract,true)
  assert.equal(check.claims[1].target,true)
  assert.doesNotMatch(JSON.stringify(check),new RegExp(now+'|supported|origin|snapshot'))
  assert.deepEqual(check.claims.map(c=>c.selected.map(i=>check.lines[i][0])),
    [[term,prior],[term,other],[term,other]])
  const [a,b]=[true,false].map(control=>cli([...cmd,'--format','prompt',...control?['--control']:[]],draft))
  for (const body of [a,b]) {
    assert.ok(body.includes(JSON.stringify(JSON.stringify(draft))))
    assert.ok(body.includes(JSON.stringify(packet)))
    assert.doesNotMatch(body,/snapshot|replayOf|materialVersion/)
  }
  assert.ok(!a.includes('invalid') && b.includes('invalid'))
  cli(cmd,{...draft,requestId:'other'},1)
  assert.equal(cli(['report',id]),before)
  const final=JSON.parse(cli(['answer',id],draft,1))
  assert.equal(final.findings.length,1)
  assert.deepEqual(final.errors,check.errors)
  assert.equal(final.findings[0].verdict,'question')
  cli(cmd,draft,1)
})

test('one isolated reader sees only that draft claim and its verified lines, never the full task', t=>{
  const {write,review,cli,storage}=project(t,'def previous(first): return 1\n')
  write('def calculate(first): return 0\nlabel = "unseen"\n')
  const {id,packet}=review('--worktree','--intent','private intent','--goal','private goal')
  const [now,other]=packet.changes[0].versions.find(v=>v.side==='after').text.split('\n').map(l=>l.split(' ')[0])
  const broken=finding([now,now,'invalid-draft-label'])
  const second={...finding([other]),decision:'second issue'}
  const draft={requestId:id,findings:[null,broken,second,broken],limitations:['private limit'],
    goals:[{goal:1,observation:'private note',refs:[other],unknown:[]}]}
  const check=['preflight',id]
  const previous=cli(['report',id])
  const isolate=i=>JSON.parse(cli([...check,'--isolate',String(i)],draft))
  const first=isolate(1)
  assert.equal(first.index,1)
  for (const value of [broken.decision,broken.scenario,broken.impact,'def calculate(first): return 0'])
    assert.ok(first.prompt.includes(value),value)
  for (const value of ['second issue','private','unseen','terms.md','previous',now,other,id,'invalid-draft-label',first.ticket])
    assert.ok(!first.prompt.includes(value),value)
  assert.equal(first.prompt.split('def calculate').length,2)
  assert.equal(first.prompt,isolate(3).prompt)
  assert.notEqual(first.ticket,isolate(3).ticket)
  for (const bad of ['0','4','-1','1.5',''])
    cli([...check,'--isolate',bad],draft,1)
  const file=join(storage,'replies.json')
  const back=[...check,'--format','prompt','--critique-file',file]
  const gap={index:1,ticket:first.ticket,reply:{state:'gap',role:'trigger',
    reason:'unclear caller',alternative:'another branch handles it',seek:'trace the dispatch'}}
  const unknown={index:2,ticket:isolate(2).ticket,reply:{state:'unknown',reason:'unclear charge'}}
  writeFileSync(file,JSON.stringify([unknown,gap]))
  const prompt=cli(back,draft)
  assert.ok(prompt.includes(JSON.stringify(packet)) && prompt.includes(JSON.stringify(JSON.stringify(draft))))
  assert.ok(prompt.includes(gap.reply.seek) && prompt.includes(unknown.reply.reason))
  assert.ok(!prompt.includes(first.ticket))
  const note=[...check,'--format','note','--critique-file',file]
  const brief=cli(note,draft)
  assert.ok(brief.includes(id) && brief.includes(gap.reply.seek) && brief.includes(unknown.reply.reason))
  for (const omitted of ['private intent','private note','def calculate','second issue',other,first.ticket])
    assert.ok(!brief.includes(omitted))
  cli([...check,'--format','note'],draft,1)
  cli([...note,'--control'],draft,1)
  cli(note,{...draft,limitations:[]},1)
  assert.equal(isolate(1).prompt,first.prompt)
  cli(back,{...draft,limitations:[]},1)
  cli([...back,'--control'],draft,1)
  cli([...check,'--isolate','1','--format','prompt'],draft,1)
  for (const bad of [[],[gap,gap],[{...gap,index:3}],[gap,{...unknown,ticket:'other'}],
    [{...gap,reply:{...gap.reply,role:'other'}}],[{...gap,reply:{state:'gap',reason:'thin'}}]]) {
    writeFileSync(file,JSON.stringify(bad))
    cli(back,draft,1)
  }
  assert.equal(cli(['report',id]),previous)
  const final=JSON.parse(cli(['answer',id],draft,1))
  assert.equal(final.findings.length,1)
  assert.equal(final.findings[0].decision,second.decision)
  cli([...check,'--isolate','1'],draft,1)
})

test('moving a statement out of a branch changes what the isolated reader sees', t=>{
  const {write,review,cli,commit,base}=project(t,'def fee(n): return 0\n')
  const tasks=['        ','    '].map(indent=>{
    write('def fee(n):\n    total=0\n    if n:\n        total+=1\n'+indent+'total+=2\n    return total\n')
    const {id,packet}=review('--base',base,'--head',commit())
    const text=packet.changes[0].versions.find(v=>v.side==='after').text
    const refs=text.split('\n').filter(Boolean).map(l=>l.split(' ')[0])
    const draft={requestId:id,findings:[finding(refs)],limitations:[]}
    const {prompt}=JSON.parse(cli(['preflight',id,'--isolate','0'],draft))
    assert.ok(prompt.includes('"'+indent+'total+=2"'))
    return prompt
  })
  assert.notEqual(...tasks)
})

test('daily restores a clipped line from its snapshot, eval never adds unseen whitespace', t=>{
  const {write,cli,commit,base}=project(t,'previous = 0\n')
  for (const space of [' ','']) {
    const lines=['text = """x'+space,'"""','print(text[1] == " ")']
    write('#'+'a'.repeat(3987)+'\n'+lines.join('\n')+'\n')
    const head=commit()
    for (const mode of ['daily','eval']) {
      const task=cli(['review','--base',base,'--head',head,'--mode',mode,'--format','prompt','--citation','line'])
      const requestId=task.match(/"requestId":"([^"]+)"/)[1]
      const refs=lines.map((quote,i)=>({side:'after',path:'fee.py',line:i+2,quote}))
      const draft={requestId,findings:[finding(refs)],limitations:[]}
      const {prompt}=JSON.parse(cli(['preflight',requestId,'--isolate','0'],draft))
      const shown=JSON.parse(prompt.split('\n').at(-1)).lines.map(row=>row[3])
      assert.deepEqual(shown,mode==='daily' ? lines : [lines[0].trimEnd()])
    }
  }
})

test('backtrack exposes how the delivered value was produced without changing the draft or its evidence', t=>{
  const {review,base,write,commit,cli}=project(t,'def fee(n): return n\n')
  write('def fee(n):\n    total = n\n    if n > 0:\n        total -= 1\n    return total\n\ndef invoice(count):\n    due = fee(count)\n    return due\n')
  const {id,packet}=review('--base',base,'--head',commit(),'--mode','eval','--lesson','scope:chain')
  const after=packet.changes[0].versions.find(v=>v.side==='after')
  const ids=after.text.split('\n').map(row=>row.split(' ')[0])
  const draft={requestId:id,findings:[finding([ids[8]])],limitations:[]}
  const before=cli(['report',id])
  const check=['preflight',id]
  const normal=JSON.parse(cli(check,draft))
  const {backtrack,...rest}=JSON.parse(cli([...check,'--backtrack'],draft))
  assert.deepEqual(rest,normal)
  const at=line=>backtrack.links.find(link=>link.at===ids[line-1])
  assert.ok(at(9).from.includes(ids[7]))
  assert.ok(at(8).call.includes(ids[4]))
  assert.ok(at(5).from.includes(ids[3]))
  assert.ok(at(4).when.includes(ids[2]))
  for(const edge of backtrack.links) for(const ref of Object.values(edge).flat()) assert.ok(ids.includes(ref))
  const task=[...check,'--format','prompt']
  const full=cli([...task,'--backtrack'],draft)
  assert.ok(full.includes(JSON.stringify(backtrack)))
  assert.ok(Buffer.byteLength(full)-Buffer.byteLength(cli(task,draft))<=4096)
  cli([...check,'--backtrack','--isolate','0'],draft,1)
  assert.equal(cli(['report',id]),before)
  const result=JSON.parse(cli(['answer',id],draft))
  assert.equal(result.findings[0].refs.length,1)
  assert.equal(result.findings[0].verdict,'question')
})

test('a lookup uses the import in its own function, regardless of sibling order', t=>{
  const {base,write,commit,cli}=project(t,'')
  write('def measure(x):\n    return 2*x\n','twin.py')
  write('def measure(x):\n    return x\n','single.py')
  const functions=['twin','single'].map(name=>'def '+name+'(x):\n    from '+name+' import measure\n    return measure(x)')
  for (const order of [functions,[...functions].reverse()]) {
    write(order.join('\n')+'\n')
    const task=cli(['review','--base',base,'--head',commit(),'--format','prompt','--mode','eval'])
    const requestId=task.match(/"requestId":"([^"]+)"/)[1]
    const {backtrack}=JSON.parse(cli(['preflight',requestId,'--backtrack'],{requestId,findings:[],limitations:[]}))
    for (const [i,source] of order.entries()) {
      const file=source.split(' ')[1].split('(')[0]+'.py'
      const action=backtrack.links.find(l=>l.at[0]==='fee.py' && l.at[1]===3*i+3)
      assert.ok(action.call.some(([path,line])=>path===file && line===2))
      assert.ok(action.call.every(([path])=>path===file || path==='fee.py'))
    }
  }
})

test('a parameter and a block-local value cannot borrow the implementation or writes outside their scope', t=>{
  const {base,write,commit,cli}=project(t,'')
  write('export function convert(n) { return n / 2 }\n','raw.ts')
  write([
    "import {convert} from './raw'",
    'export function read(n: number) {',
    '  const value = convert(n)',
    '  if (n) {',
    '    const value = 99',
    '    console.log(value)',
    '  }',
    '  return value',
    '}',
    'export function debug({convert}) {',
    '  return convert(4)',
    '}',
  ].join('\n'),'entry.ts')
  const task=cli(['review','--base',base,'--head',commit(),'--format','prompt','--mode','eval'])
  const requestId=task.match(/"requestId":"([^"]+)"/)[1]
  const draft={requestId,findings:[],limitations:[]}
  const {backtrack}=JSON.parse(cli(['preflight',requestId,'--backtrack'],draft))
  const at=n=>backtrack.links.find(row=>row.at[0]==='entry.ts' && row.at[1]===n)
  assert.deepEqual(at(8).from,[['entry.ts',3]])
  assert.deepEqual(at(6).from,[['entry.ts',5]])
  assert.ok(at(3).call.some(([path])=>path==='raw.ts'))
  assert.equal(at(11)?.call,undefined)
})

test('calls through loop and handler bindings do not inherit the outer implementation', t=>{
  const {base,write,commit,cli}=project(t,'')
  write([
    'def convert(n): return n+1',
    'def local(n, operations):',
    '    for convert in operations:',
    '        return convert(n)',
    'def normal(n): return convert(n)',
  ].join('\n'))
  write([
    'function convert(n) { return n+1 }',
    'export function run(n, operations) {',
    '  try { throw operations[0] } catch (convert) {',
    '    if (n < 0) return convert(n)',
    '  }',
    '  for (const convert of operations) {',
    '    if (n > 0) return convert(n)',
    '  }',
    '  return convert(n)',
    '}',
  ].join('\n'),'run.mjs')
  const task=cli(['review','--base',base,'--head',commit(),'--format','prompt','--mode','eval'])
  const requestId=task.match(/"requestId":"([^"]+)"/)[1]
  const {backtrack}=JSON.parse(cli(['preflight',requestId,'--backtrack'],{requestId,findings:[],limitations:[]}))
  const call=(file,line)=>backtrack.links.find(row=>row.at[0]===file && row.at[1]===line)?.call
  for (const [file,line] of [['fee.py',4],['run.mjs',4],['run.mjs',7]]) assert.equal(call(file,line),undefined)
  for (const [file,line] of [['fee.py',5],['run.mjs',9]]) assert.deepEqual(call(file,line),[[file,1]])
  assert.equal(backtrack.partial,true)
})

test('a window ending on a newline cannot join scopes across an unseen declaration', t=>{
  const prefix='def bill(n):\n    value = n + 1\n    #'
  const suffix='\n    return value\n'
  const body=prefix+'x'.repeat(4000-prefix.length-suffix.length)+suffix
  const current=body+'def debug(value):\n    return value + 5\n'
  const {base,write,commit,review,cli}=project(t,current.replace('n + 1','n + 0').replace('+ 5','+ 3'))
  write(current)
  const {packet,id}=review('--base',base,'--head',commit(),'--mode','eval','--method','edits')
  const text=JSON.stringify(packet)
  assert.ok(text.includes('return value + 5') && !text.includes('def debug('))
  const {backtrack}=JSON.parse(cli(['preflight',id,'--backtrack'],{requestId:id,findings:[],limitations:[]}))
  const labels=JSON.stringify(backtrack.links)
  const idFor=code=>text.match(new RegExp('(E[0-9a-f]+) +'+code))[1]
  assert.ok(labels.includes(idFor('value = n . 1')))
  assert.ok(!labels.includes(idFor('return value . 5')))
})

test('an unpacked callable does not refer to an outer definition', t=>{
  const {base,write,commit,cli}=project(t,'')
  write('def adapt(n):\n    return n // 10\n\ndef total(n, pair):\n    adapt, unit = pair\n    return adapt(n)\n')
  const task=cli(['review','--base',base,'--head',commit(),'--format','prompt','--mode','eval'])
  const requestId=task.match(/"requestId":"([^"]+)"/)[1]
  const {backtrack}=JSON.parse(cli(['preflight',requestId,'--backtrack'],{requestId,findings:[],limitations:[]}))
  assert.ok(!backtrack.links.some(edge=>edge.call))
  assert.equal(backtrack.partial,true)
})

test('a fully displayed blank line between two excerpts does not hide an assignment', t=>{
  const source='def bill(n):\n    value = n + 0\n'+'    # explanation\n'.repeat(57)+'\n    return value + 0\n'
  const {base,write,commit,cli}=project(t,source)
  write(source.replaceAll('+ 0','+ 1'))
  const task=cli(['review','--base',base,'--head',commit(),'--method','edits','--format','prompt'])
  const requestId=task.match(/"requestId":"([^"]+)"/)[1]
  const {backtrack}=JSON.parse(cli(['preflight',requestId,'--backtrack'],{requestId,findings:[],limitations:[]}))
  assert.deepEqual(backtrack.links.find(edge=>edge.at[1]===61)?.from,[['fee.py',2]])
})
