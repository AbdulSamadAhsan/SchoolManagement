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

// Deployment credentials and scheduled jobs belong to the primary school.
// Check the actual database so a missing request header cannot enable a provider.
export function primarySchool(db) {
  return !db.prepare('SELECT 1 FROM school_identity LIMIT 1').get()
}

export function schedulerEnabled(db) {
  return !!process.env.CRON_SECRET && primarySchool(db)
}
