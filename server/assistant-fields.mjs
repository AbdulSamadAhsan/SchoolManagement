// Match a whole identifier or an unambiguous name inside a local command.
const words = (value) =>
  ' ' +
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim() +
  ' '
export function match(question, records) {
  const prefix = records[0]?.id?.match(/^([A-Z]+)-\d+$/)?.[1]
  if (prefix) {
    const ids = question.toUpperCase().match(new RegExp('\\b' + prefix + '-\\d+\\b', 'g'))
    if (ids) return ids.length === 1 ? records.find((item) => item.id === ids[0]) : undefined
  }
  const text = words(question)
  const byId = records.filter((item) => item.id && text.includes(words(item.id)))
  if (byId.length) return byId.length === 1 ? byId[0] : undefined
  const byName = records.filter((item) => item.name?.trim() && text.includes(words(item.name)))
  return byName.length === 1 ? byName[0] : undefined
}
export const today = (now = new Date()) => now.toISOString().slice(0, 10)
export function dates(question, now = new Date()) {
  return (question.match(/\b(?:\d{4}-\d\d-\d\d|today|tomorrow|yesterday)\b/gi) || []).map((s) => {
    const offset = { today: 0, tomorrow: 1, yesterday: -1 }[s.toLowerCase()]
    return offset === undefined ? s : today(new Date(now.getTime() + 86400000 * offset))
  })
}
export function select(name, label, records, value = '', refresh = false) {
  return {
    name,
    label,
    type: 'select',
    options: records.map((r) => ({ value: r.id, label: r.name })),
    value: records.some((r) => r.id === value) ? value : '',
    refresh,
  }
}
