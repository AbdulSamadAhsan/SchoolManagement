// CSV statements accept a signed amount or separate debit and credit columns.
// Preserve quoted commas, escaped quotes and leading zeroes in bank references.
export function parseStatement(text) {
  const rows = []
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .filter((l) => l.trim())
  if (lines.length < 2 || lines.length > 501)
    throw new Error('Choose a CSV with a header and 1 to 500 entries.')
  for (const [n, line] of lines.entries()) {
    const fields = []
    let i = 0
    while (i <= line.length) {
      let value = ''
      if (line[i] === '"') {
        i++
        let closed = false
        while (i < line.length) {
          if (line[i] !== '"') {
            value += line[i++]
            continue
          }
          if (line[++i] !== '"') {
            closed = true
            break
          }
          i++
          value += '"'
        }
        if (!closed || (i < line.length && line[i] !== ','))
          throw new Error('Check the CSV quotes on row ' + (n + 1) + '.')
      } else {
        while (i < line.length && line[i] !== ',') {
          if (line[i] === '"') throw new Error('Check the CSV quotes on row ' + (n + 1) + '.')
          value += line[i++]
        }
      }
      fields.push(value.trim())
      i++
    }
    rows.push(fields)
  }
  const headers = rows.shift().map((s) => s.toLowerCase())
  const signed = headers.includes('amount')
  const columns = ['date', 'reference', ...(signed ? ['amount'] : ['credit', 'debit'])]
  if (
    columns.some((k) => !headers.includes(k)) ||
    new Set(headers).size !== headers.length ||
    (signed && (headers.includes('credit') || headers.includes('debit')))
  )
    throw new Error('Include Date, Reference and either Amount or separate Credit and Debit columns.')
  return rows.map((row, i) => {
    const cell = (key) => row[headers.indexOf(key)] || ''
    const error = () => {
      throw new Error('Check the date, reference and amount on row ' + (i + 2) + '.')
    }
    if (row.length !== headers.length || !/^\d{4}-\d\d-\d\d$/.test(cell('date')) || !cell('reference'))
      error()
    const minor = (raw) => {
      if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) error()
      const [whole, part = ''] = raw.replaceAll(',', '').replace(/^[+-]/, '').split('.')
      return (raw.startsWith('-') ? -1 : 1) * (Number(whole) * 100 + Number(part.padEnd(2, '0')))
    }
    const credit = minor(cell('credit') || '0'),
      debit = minor(cell('debit') || '0')
    if (credit < 0 || debit < 0 || (credit && debit)) error()
    const amountMinor = signed ? minor(cell('amount')) : credit - debit
    if (!amountMinor || Math.abs(amountMinor) > 99999999999) error()
    return { date: cell('date'), reference: cell('reference'), description: cell('description'), amountMinor }
  })
}
