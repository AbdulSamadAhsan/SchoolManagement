import { RequestError, field } from './validation.mjs'

export function check(ok, message, status = 400) {
  if (!ok) throw new RequestError(message, status)
}
export function permit(ok) {
  check(ok, 'This action is outside your assigned permissions.', 403)
}
export function fresh(ok) {
  check(ok, 'This record changed or is unavailable. Refresh to review it.', 409)
}
export function instant(value, label) {
  const text = field(value, label, true)
  check(
    Number.isFinite(Date.parse(text)) && new Date(text).toISOString() === text && text.length === 24,
    'Choose a valid ' + label.toLowerCase() + '.',
  )
  return text
}
export function note(value, label = 'Details') {
  check(typeof value === 'string', label + ' is required.')
  const text = value.trim().replace(/\r\n?/g, '\n')
  field(text.replaceAll('\n', ' '), label, true, 1500)
  return text
}
