const { lookup } = require('./night')

function ingest(rows, batch) {
  const initial = rows.length
  for (const row of batch) {
    if (lookup(rows, row.sensor, row.serial) === null) rows.push(row)
  }
  return rows.length - initial
}
module.exports = { ingest }
