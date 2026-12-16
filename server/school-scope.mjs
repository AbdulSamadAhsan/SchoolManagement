import { RequestError } from './validation.mjs'

export const validCode = /^[a-z][a-z0-9-]{2,31}$/

export function schoolCode(req) {
  const code = req.headers['x-classwell-school'] ?? ''
  if (typeof code !== 'string' || (code && !validCode.test(code)))
    throw new RequestError('Invalid school link.', 400)
  return code
}

export function cookieName(code) {
  return 'classwell_auth' + (code ? '_' + code : '')
}

export function sessionToken(req, code = schoolCode(req)) {
  const prefix = cookieName(code) + '='
  const token = req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(prefix))
    ?.slice(prefix.length)
  return /^[a-f0-9]{64}$/.test(token || '') ? token : undefined
}

// Always identify a school from its opened database. Never merge deployment
// credentials into a child or change process.env while serving a request.
export function siteId(db) {
  return db.prepare('SELECT code FROM school_identity LIMIT 1').get()?.code || ''
}
export function primarySchool(db) {
  return !siteId(db)
}

const secrets = new Set([
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'GEMINI_API_KEY',
  'RESEND_API_KEY',
  'VAPID_PRIVATE_KEY',
  'PAYROLL_TRANSFER_SECRET',
  'CRON_SECRET',
  'GOOGLE_ROUTES_API_KEY',
])
const allowed = new Set([
  ...secrets,
  'TWILIO_FROM_NUMBER',
  'EMAIL_FROM',
  'VAPID_PUBLIC_KEY',
  'VAPID_SUBJECT',
  'PAYROLL_TRANSFER_URL',
  'PAYROLL_TRANSFER_DESTINATIONS',
  'PAYROLL_TRANSFERS_ENABLED',
  'RUN_DAILY',
  'TRAFFIC_ENABLED',
])
export function schoolServices(code) {
  if (!code) return process.env
  const result = Object.create(null)
  if (!validCode.test(code)) return result
  let map
  try {
    map = JSON.parse(process.env.CLASSWELL_SCHOOL_SERVICES || '{}')
  } catch {
    return result
  }
  if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.hasOwn(map, code)) return result
  const row = map[code]
  if (!row || typeof row !== 'object' || Array.isArray(row)) return result
  for (const [key, value] of Object.entries(row)) {
    if (!allowed.has(key) || typeof value !== 'string' || !value.trim()) continue
    // A copied credential disables the corresponding integration.
    if (
      secrets.has(key) &&
      (process.env[key] === value || Object.keys(map).some((k) => k !== code && map[k]?.[key] === value))
    )
      continue
    result[key] = value
  }
  return result
}

export function services(db) {
  return schoolServices(siteId(db))
}
export function schoolPath(code) {
  return code ? '/?school=' + code : '/'
}
export function dailyEnabled(code) {
  const env = schoolServices(code)
  return !!env.CRON_SECRET || !!(code && env.RUN_DAILY === 'true' && process.env.CRON_SECRET)
}
export function schedulerEnabled(db) {
  return dailyEnabled(siteId(db))
}
