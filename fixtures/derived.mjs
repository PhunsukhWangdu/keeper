// One incident family, not independent projects. Use the public CLI on synthetic Git data.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = mkdtempSync(join(tmpdir(),'keeper-family-'))
const repo = join(root,'repo')
mkdirSync(repo)
const git = (...args) => execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',...args],
  {cwd:repo,env:{PATH:process.env.PATH,HOME:root,GIT_CONFIG_NOSYSTEM:'1'},encoding:'utf8'})
try {
  git('init','-q','--template=','-b','main')
  const cases = ['requirements.txt','app/requirements-dev.txt','app/notes.txt','ignored/requirements.txt']
  mkdirSync(join(repo,'app'))
  mkdirSync(join(repo,'ignored'))
  writeFileSync(join(repo,'.gitignore'),'ignored/\n')
  for(const path of cases) writeFileSync(join(repo,path),'example==1\n')
  git('add','.')
  git('commit','-qm','input')
  const tracked = git('ls-tree','-r','--name-only','HEAD').split('\n')
  const rejected = cases.filter(path=>!tracked.includes(path))
  assert.deepEqual(rejected,['ignored/requirements.txt'])
  const eligible = cases.filter(path=>tracked.includes(path))
  const expected = ['dependencies','dependencies','document']
  function classify(cli) {
    const inventory=JSON.parse(execFileSync(process.execPath,[cli,'init','--repo',repo],
      {encoding:'utf8',env:{...process.env,KEEPER_HOME:join(root,'data')}}))
    return eligible.map(p=>inventory.files.find(f=>f.path===p)?.role)
  }
  const actual=classify('dist/cli.js')
  assert.deepEqual(actual,expected)
  const previous = process.argv[2] && classify(process.argv[2])
  if(previous) assert.deepEqual(previous,['document','document','document'])
  console.log({incident:'d1429a7 manifest role',eligible,previous,actual,rejected})
} finally { rmSync(root,{recursive:true,force:true}) }
