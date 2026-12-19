// Synthetic host. The trial receives only a literal term, an action and a hypothesis.
// Visibility and grouping in this public regression are simulated, not an unseen evaluation.
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const root = mkdtempSync(join(tmpdir(),'keeper-cycle-'))
const repo = join(root,'repo')
mkdirSync(repo)
function git(...args) {
  return execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
    {cwd:repo,env:{PATH:process.env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1'},encoding:'utf8'}).trim()
}
function run(args,input,fail=false,cli='dist/cli.js') {
  const r=spawnSync(process.execPath,[cli,'--repo',repo,...args],{input:JSON.stringify(input),
    encoding:'utf8',env:{...process.env,KEEPER_HOME:join(root,'store')}})
  assert.equal(r.status,fail?1:0,JSON.stringify({args,output:r.stdout,error:r.stderr}))
  return r.stdout
}
const cmd = (args,input) => JSON.parse(run(args,input))
const create = (args) => run(args).match(/"requestId":"([^"]+)"/)[1]
const rsi = (...args) => ['rsi',...args]
try {
  git('init','--template=','-q','-b','main')
  function commit(text) {
    writeFileSync(join(repo,'domain.py'),text+'\n')
    git('add','domain.py')
    git('commit','-qm','update')
    return git('rev-parse','HEAD')
  }
  const base=commit('def value(n): return n')
  const review = head => ['review','--base',base,'--head',head]
  const packet = (head,mode='eval') => create([...review(head),'--mode',mode,'--format','prompt'])
  const quote='def identity(n, trace): return (n, trace)'
  const incident = commit(quote)
  const source = packet(incident,'daily')
  const before = cmd(['answer',source,'--model','simulated empty'],{requestId:source,findings:[],limitations:[]})
  const triggered = e=>e.checks.find(c=>c.name==='identity').state==='requested'
  assert.equal(triggered(before.evidence),false)
  cmd(['feedback',source,'missed','--note','Trace changed business identity. No identity check requested.'])
  assert.equal(cmd(rsi('diagnose',source)).feedback[0].kind,'missed')
  const examples=[
    ['dev','trace',incident,true,false,'A trace must not redefine a customer.'],
    ['dev','trace',commit('def trace(n): return str(n)'),false,false,'Formatting a log does not define identity.'],
    ['validation','invoice',commit('def invoice_identity(number): return number'),true,false,'An invoice uniqueness decision.'],
    ['validation','label',commit('def caption(text): return text.title()'),false,false,'Display label only.'],
  ]
  const labels = examples.map(([split,group,head,want,serious,basis])=>({run:packet(head),split,group,want,serious,basis}))
  const other = commit('def identity_of(record): return record.number')
  const daily = packet(other,'daily')
  const rounds=[]
  for (const [action,group,text] of [
    ['extend','orders','def order_key(order): return order.number'],
    ['replace','settlement','def dedup(transfer): return transfer.reference'],
  ]) {
    const seal={run:packet(commit(text)),split:'sealed',group,want:true,serious:true,basis:'Independent duplicate prevention must retain an identity check.'}
    const suite={source,diagnosis:'Trigger missed plain identity declarations.',check:'identity',cases:[...labels,seal]}
    run(rsi('freeze'),{...suite,cases:[...labels,{...seal,group:'trace'}]},true)
    if (action==='extend') {
      const shifted = {...seal,run:packet(incident)}
      run(rsi('freeze'),{...suite,cases:[...labels.slice(1),shifted]},true)
    } else {
      run(rsi('freeze'),{...suite,cases:[...labels,{...seal,run:packet(other)}]},true)
      run(rsi('freeze'),{...suite,cases:[labels[0],{...labels[1],group:'renamed',split:'validation'},seal]},true)
    }
    seal.run += ' '
    const {id}=cmd(rsi('freeze'),suite)
    if (action==='extend') {
      const held=labels[2], fresh=packet(commit('def tax_key(item): return item.code'))
      const reserve={...seal,group:'tax',run:fresh}
      const retry={...suite,cases:[labels[0],labels[3],reserve]}
      for (const dev of [held,{...held,run:packet(examples[2][2]),group:'other'},{...held,run:packet(other)}]) {
        run(rsi('freeze'),{...retry,cases:[...retry.cases,{...dev,split:'dev'}]},true)
      }
      const replay=create(['replay',held.run])
      submit(held.run,'validation control',[])
      submit(replay,'validation alternative',[])
      cmd(['feedback',held.run,'missed','--note','Invoice identity not investigated.'])
      run(rsi('freeze'),{...retry,source:held.run},true)
      run(rsi('models'),{baseline:held.run,candidate:replay,required:[],serious:[],before:{},after:{}},true)
    }
    const change={action,term:'identity',hypothesis:'Find identity decisions named without hash or key.'}
    const trial=cmd(rsi('trial',id),change)
    assert.ok(trial.validation.metrics.improved)
    run(rsi('trial',id),change,true)
    run(rsi('select',id,'--approve'),{note:'premature'},true)
    if (action==='extend') run(rsi('shadow',id),{run:packet(examples[2][2],'daily')},true)
    const shadow=cmd(rsi('shadow',id),{run:daily})
    assert.ok(!shadow.before && shadow.after)
    const decision=cmd(rsi('judge',id),{preference:'candidate',note:'Simulated operator prefers the new method.'})
    run(rsi('judge',id),{preference:'candidate',note:'repeat'},true)
    const apply=rsi('select',id,'--approve')
    const selected=()=>triggered(cmd([...review(incident),'--selected']))
    if (action==='extend') {
      assert.ok(decision.eligible)
      run(rsi('select',id),{note:'no approval'},true)
      cmd(apply,{note:'Synthetic host confirms test selection.'})
      assert.ok(selected())
      const unchanged = commit('def describe(s): return s.upper()')
      for (const mode of ['eval','daily']) {
        const plain = packet(unchanged,mode)
        const reviewed = create([...review(unchanged),'--selected','--mode',mode,'--format','prompt'])
        assert.equal(cmd(['report',plain]).digest,cmd(['report',reviewed]).digest)
      }
      const pinned=create([...review(incident),'--selected','--format','prompt'])
      cmd(rsi('rollback',id),{note:'Exercise recovery of the previous strategy.'})
      assert.equal(selected(),false)
      const restored = create([...review(incident),'--selected','--mode','daily','--format','prompt'])
      assert.equal(cmd(['report',restored]).digest,before.digest)
      assert.ok(triggered(JSON.parse(run(['replay',pinned]).trim().split('\n').at(-1))))
    } else {
      assert.equal(decision.sealed.metrics.severe.length,1)
      assert.equal(decision.regressions.metrics.severe.length,1)
      assert.equal(decision.eligible,false)
      run(apply,{note:'Preference cannot override the missed check.'},true)
      assert.equal(selected(),false)
    }
    rounds.push({action,improvement:trial.validation.metrics.gained,shadow,preference:decision.preference,
      eligible:decision.eligible,severe:decision.sealed.metrics.severe})
  }

  const cleanSeal={run:packet(commit('def identity_key(a): return a')),group:'receipt',
    split:'sealed',want:true,serious:true,basis:'Retain the receipt identity.'}
  const retry=cmd(rsi('freeze'),{source,diagnosis:'Retry without the previous failure',check:'identity',cases:[...labels,cleanSeal]})
  cmd(rsi('trial',retry.id),{action:'replace',term:'identity',hypothesis:'Discard existing signals.'})
  cmd(rsi('shadow',retry.id),{run:daily})
  const retryDecision=cmd(rsi('judge',retry.id),{preference:'candidate',note:'New holdout only would pass.'})
  assert.equal(retryDecision.sealed.metrics.regressed,false)
  assert.equal(retryDecision.regressions.metrics.severe.length,2)
  assert.equal(retryDecision.eligible,false)
  run(rsi('select',retry.id,'--approve'),{note:'An easier holdout is not enough.'},true)

  // Two offline adapters intentionally return different results for the same packet.
  const a=packet(incident), b=create(['replay',a])
  function submit(id,model,findings) {
    return cmd(['answer',id,'--model',model],{requestId:id,findings,limitations:[]})
  }
  const finding = {decision:'Trace affects identity',scenario:'retry',impact:'duplicate',refs:[
    {side:'after',path:'domain.py',line:1,quote}]}
  submit(a,'fixture location reporter',[finding])
  submit(b,'fixture empty reporter',[])
  const facts={baseline:a,candidate:b,required:['trace'],serious:['trace'],before:{F1:'trace'},after:{}}
  const duplicate=packet(incident)
  submit(duplicate,'fixture location reporter ',[])
  run(rsi('models'),{...facts,candidate:duplicate},true)
  run(rsi('models'),{...facts,candidate:source},true)
  run(rsi('models'),{...facts,required:['trace','trace']},true)
  for(const label of ['false:trace','exception:trace',' trace']) {
    run(rsi('models'),{...facts,required:[label],serious:[label],before:{F1:label}},true)
  }
  const metrics=cmd(rsi('models'),facts).result.metrics
  assert.equal(metrics.severe.length,1)
  const log=cmd(rsi('log'))
  assert.equal(log.active,null)
  for(const kind of ['trial','shadow','judge']) assert.equal(log.events.filter(e=>e.kind===kind).length,3)
  assert.equal(log.events.filter(e=>e.kind==='rollback').length,1)
  assert.equal(cmd(['report',source]).feedback.length,1)


  // A model comparison fixes both the input and the chosen subset of checks.
  const limited = create([...review(other),'--disable','coupling','--format','prompt'])
  const same = create(['replay',limited])
  submit(limited,'adapter A',[])
  submit(same,'adapter B',[])
  cmd(rsi('models'),{baseline:limited,candidate:same,required:[],serious:[],before:{},after:{}})

  // One interrupted trial, one earlier approval pending, one later judgment.
  const cost = (name,split) => ({run:packet(commit('def '+name+'(items): return list(items)')),
    split,group:name,want:true,serious:true,basis:'Copies all input items.'})
  const change={action:'replace',term:'walk',hypothesis:'Find traversal by name.'}
  const start=(validation,sealed)=>cmd(rsi('freeze'),{source,check:'cost',diagnosis:'Traversal',
    cases:[labels[1],validation,sealed]}).id
  const decide=id=>{
    cmd(rsi('trial',id),change)
    cmd(rsi('shadow',id),{run:daily})
    return cmd(rsi('judge',id),{preference:'candidate',note:'Synthetic comparison'})
  }
  const gain=cost('walk_pages','validation')
  const pending=start(gain,cost('walk_read','sealed'))
  assert.equal(decide(pending).eligible,true)
  const loss=cost('read_all','validation')
  const unopened=cost('scan_all','sealed')
  const stopped=start(loss,unopened)
  assert.equal(cmd(rsi('trial',stopped),change).validation.metrics.severe.length,1)
  run(rsi('select',pending,'--approve'),{note:'Stale approval'},true)
  const next=decide(start(gain,cost('walk_scan','sealed')))
  assert.equal(next.eligible,false)
  assert.deepEqual(next.regressions.metrics.severe,[loss.run+'/cost'])
  assert.ok(!JSON.stringify(cmd(rsi('log'))).includes(unopened.run))
  // Optional real upgrade from the pre-fingerprint CLI, in the same project.
  const previous=process.argv[2]
  if (previous) {
    const old=(args,input)=>run(args,input,false,previous)
    function oldPair(head) {
      const original=old([...review(head),'--selected','--format','prompt'])
      const first=original.match(/"requestId":"([^"]+)"/)[1]
      const second=old(['replay',first]).match(/"requestId":"([^"]+)"/)[1]
      for (const id of [first,second]) old(['answer',id,'--model',id],{requestId:id,findings:[],limitations:[]})
      return {original,first,compare:()=>old(rsi('models'),{
        baseline:first,candidate:second,required:[],serious:[],before:{},after:{}})}
    }
    const {original,first,compare}=oldPair(commit('def archive_key(order): return order.ref'))
    // Only the old client can turn a reserved variant into development data.
    // The pending choice relies on a different variant of the same incident.
    const archiveTrial=(validation,name)=>cmd(rsi('freeze'),{source,check:'identity',diagnosis:'Archive',
      cases:[labels[0],{...labels[2],group:'archive-id',run:validation},
        {...cleanSeal,group:name,run:packet(commit('def '+name+'_key(order): return order.ref'))}]}).id
    archiveTrial(first,'warehouse')
    const otherRound=archiveTrial(packet(commit('def archive_identity(item): return item.ref')),'manifest')
    cmd(rsi('trial',otherRound),{action:'extend',term:'identity',hypothesis:'Retain existing signals.'})
    cmd(rsi('shadow',otherRound),{run:daily})
    assert.equal(cmd(rsi('judge',otherRound),{preference:'candidate',note:'Before exposure'}).eligible,true)
    compare()
    run(rsi('select',otherRound,'--approve'),{note:'After related exposure'},true)
    const copied=run(['replay',first])
    const copyId=copied.match(/"requestId":"([^"]+)"/)[1]
    assert.equal(copied.replaceAll(copyId,first),original)
    const restored=cmd(['report',copyId])
    assert.equal(restored.digest,cmd(['report',first]).digest)
    assert.equal(restored.materialVersion,cmd(['report',first]).version)
    assert.equal(restored.version,cmd(['report',source]).version)
    const reserve=runId=>({source,check:'identity',diagnosis:'Independent holdout',
      cases:[...labels,{...cleanSeal,group:'archive',run:runId}]})
    // A separate input has never been reserved. Only the legacy comparison
    // can disqualify it as a fresh holdout under a new request ID.
    const used=commit('def ledger_key(entry): return entry.ref')
    oldPair(used).compare()
    run(rsi('freeze'),reserve(packet(used)),true)
    cmd(rsi('freeze'),reserve(packet(commit('def stamp_key(order): return order.stamp'))))
  }
  console.log(JSON.stringify({rounds,modelAdapterSimulation:metrics,events:log.events.map(e=>e.kind)},null,2))
} finally { rmSync(root,{recursive:true,force:true}) }
