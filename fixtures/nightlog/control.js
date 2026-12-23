function stamp(row) {
  return row.sensor + '/' + row.serial
}

function ingest(rows, batch) {
  const seen = new Set(rows.map(stamp))
  let added = 0
  for (const row of batch) {
    const tag = stamp(row)
    if (seen.has(tag)) continue
    seen.add(tag)
    rows.push(row)
    added++
  }
  return added
}
module.exports = { ingest }
