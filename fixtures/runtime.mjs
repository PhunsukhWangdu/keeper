// Independent host assertions. Only the three synthetic Python inputs cross the Docker boundary.
import { execFileSync, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const image = process.argv[2]
assert.match(image ?? '',/^sha256:[a-f0-9]{64}$/, 'pass the approved local Python image ID')
const root = mkdtempSync(join(tmpdir(),'keeper-measure-'))
const repo = join(root,'repo')
mkdirSync(repo)
const env = {...process.env, KEEPER_HOME: join(root,'data')}
const cli = (...args) => execFileSync(process.execPath,['dist/cli.js','--repo',repo,...args],{encoding:'utf8',env})
function git(...args) {
  return execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',...args],
    {cwd:repo,env:{PATH:env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1'}})
}
const median = xs=>[...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)]
try {
  git('init','-q','--template=','-b','main')
  writeFileSync(join(repo,'measure.py'),readFileSync('fixtures/runtime/measure.py'))
  for (const version of ['original','change']) {
    writeFileSync(join(repo,'subject.py'),readFileSync('fixtures/runtime/'+version+'.py'))
    git('add','.')
    git('commit','-qm','change')
  }
  const input = ['review','--base','HEAD^','--head','HEAD','--format','prompt']
  const issue = mode => cli(...input,'--mode',mode).match(/"requestId":"([^"]+)"/)[1]
  const id = issue('daily'), fixed = issue('eval')
  const options=['--image',image,'--entry','measure.py','--include','subject.py']
  for (const args of [[id,...options],[fixed,...options,'--allow-run']]) {
    const attempt=spawnSync(process.execPath,['dist/cli.js','--repo',repo,'probe',...args],{env})
    assert.equal(attempt.status,1)
  }
  assert.deepEqual(JSON.parse(cli('observations',id)),[])
  writeFileSync(join(repo,'subject.py'),'raise SystemExit(1)')
  const result = JSON.parse(cli('probe',id,...options,'--allow-run'))
  assert.deepEqual(JSON.parse(cli('observations',id)),[result])
  assert.equal(result.state,'observed',JSON.stringify(result.observations))
  const [base, change]=result.observations.map(r=>JSON.parse(r.stdout))
  const once = [[7],[7]]
  assert.deepEqual(base.state,[once,once,once])
  assert.deepEqual(change.state,[once,[[7],[7,7]],once])
  for (const data of [base,change]) {
    assert.deepEqual(data.tests,[[true,true],[true,false],[false,true]])
    for(const [i, size] of [100,100000].entries()) {
      const row = data.scale[i]
      assert.deepEqual(row.reads, Array(7).fill(data===base ? 1 : size))
    }
  }
  const host = {arch:process.arch,platform:process.platform}
  const runs = result.observations.map(({elapsedMs,stderr})=>({elapsedMs,stderr}))
  console.log(JSON.stringify({image,host,runs,base,change,medianNs:[base,change].map(d=>d.scale.map(r=>median(r.ns)))},null,2))
  assert.ok(median(change.scale[1].ns)>median(base.scale[1].ns))
  const file = readdirSync(env.KEEPER_HOME).find(name=>name.endsWith('.sqlite'))
  const db = new DatabaseSync(join(env.KEEPER_HOME,file))
  db.exec("INSERT INTO observations SELECT * FROM observations; UPDATE observations SET data='{}' WHERE rowid=1")
  db.close()
  const partial=spawnSync(process.execPath,['dist/cli.js','--repo',repo,'observations',id],{env,encoding:'utf8'})
  assert.equal(partial.status,1)
  assert.deepEqual(JSON.parse(partial.stdout),[{state:'damaged'},result])
  assert.equal(JSON.parse(cli('report',id)).status,'pending')
} finally { rmSync(root,{recursive:true,force:true}) }
