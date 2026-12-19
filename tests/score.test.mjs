import { test } from 'node:test'
import assert from 'node:assert/strict'
import { score } from '../dist/scoring.js'

test('a larger number of hits cannot compensate for losing an established severe root',()=>{
  const facts = {hit:['a','a'],falsePositives:[],exceptions:['example'],pending:0,failed:false}
  const row={run:'one',required:['a','b','c'],serious:['a'],baseline:facts,candidate:{...facts,hit:['b','c']}}
  const mixed=score([row])
  assert.equal(mixed.baseline.hits,1)
  assert.equal(mixed.candidate.hits,2)
  assert.deepEqual(mixed.severe,['one/a'])
  assert.equal(mixed.improved,false)
  assert.equal(mixed.candidate.precision,1)
  assert.equal(score([]).candidate.precision,null)
  assert.equal(score([]).uncertain,true)
  row.candidate.hit.push('a')
  assert.equal(score([row]).improved,true)
  row.candidate.pending++
  assert.equal(score([row]).improved,false)
})
