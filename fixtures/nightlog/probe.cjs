// Public, previously seen P6 example. Count record reads, not elapsed time.
const assert = require('node:assert/strict')
const {start, lookup, count} = require('./night.js')
const variants = ['base', 'bad', 'control']

function measure(variant, n, profile) {
  const {ingest} = require('./' + variant + '.js')
  const rows = start()
  const input = Array.from({length:n}, (_,i) => ({sensor:'a', serial:i+1, reading:10}))
  assert.equal(ingest(rows,input), n)
  let reads = 0
  const observed = new Proxy(rows, {
    get(target, field, receiver) {
      if (typeof field==='string' && /^(0|[1-9][0-9]*)$/.test(field)) reads++
      return Reflect.get(target,field,receiver)
    }
  })
  const batch = {first:[input[0]], last:[input.at(-1)], batch:input, empty:[]}[profile]
  for (let i=0; i<5; i++) assert.equal(ingest(observed,batch), 0)
  assert.equal(count(rows), n)
  assert.equal(lookup(rows,'a',1), 10)
  assert.equal(lookup(rows,'a',n), 10)
  const baseline = {first:5, last:5*n, batch:5*n*(n+1)/2, empty:0}
  assert.equal(reads, variant==='base' ? baseline[profile] : 5*n)
  return reads
}

function identity(variant) {
  const {ingest} = require('./' + variant + '.js')
  const rows = start()
  const a = {sensor:'a', serial:1, reading:10}
  const b = {sensor:'b', serial:1, reading:20}
  const result = [ingest(rows,[a]), ingest(rows,[b]), ingest(rows,[b]), count(rows), lookup(rows,'b',1)]
  assert.deepEqual(result, variant==='bad' ? [1,0,0,1,null] : [1,1,0,2,20])
  return result
}

const tests = []
for (const n of [1,16,256,1024]) {
  for (const profile of ['first','last','empty','batch']) {
    const entry = {n,profile}
    for (const variant of variants) entry[variant] = measure(variant,n,profile)
    tests.push(entry)
  }
}
const functional = Object.fromEntries(variants.map(x => [x,identity(x)]))
console.log(JSON.stringify({tests,functional},null,2))
