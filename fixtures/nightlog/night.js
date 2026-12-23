function start() {
  return []
}
function lookup(rows, sensor, serial) {
  const row = rows.find(x => x.sensor === sensor && x.serial === serial)
  return row ? row.reading : null
}
function count(rows) {
  return rows.length
}
module.exports = { start, lookup, count }
