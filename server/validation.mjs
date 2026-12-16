import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

// Financial entries are stored as integer hundredths of the school's currency.
export const maxAmount = 99999999999

export function amount(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > maxAmount) {
    throw new RequestError('Enter a positive amount up to 999,999,999.99 with at most two decimal places.')
  }
  return value
}

export function field(value, label, required = false, max = 120) {
  if (value == null) value = ''
  if (typeof value !== 'string') throw new RequestError('Invalid ' + label.toLowerCase() + '.')
  value = value.trim()
  if (required && !value) throw new RequestError(label + ' is required.')
  if (value.length > max) throw new RequestError(`${label} cannot exceed ${max} characters.`)
  if (/[\u0000-\u001f\u007f]/u.test(value))
    throw new RequestError('Invalid characters in ' + label.toLowerCase() + '.')
  return value
}

function derive(password, salt) {
  return scryptSync(password, salt, 64, { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 })
}

export function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 512) return false
  // Perform the same expensive check for unknown addresses and disabled logins.
  const [salt, hash] = (encoded || 'none:').split(':')
  const candidate = derive(password, salt)
  return Boolean(encoded) && timingSafeEqual(candidate, Buffer.from(hash, 'hex'))
}

const attemptWindow = 5 * 60_000

// Sign-in and account changes share one counter so switching forms cannot reset
// the limit. Only unknown addresses need a bounded process-local fallback.
export function checkCredentials(db, user, password, { failures, email, role } = {}) {
  const now = Date.now()
  const failure = user
    ? db.prepare('SELECT count,until FROM login_failures WHERE userId=?').get(user.id)
    : failures.get(email)
  const active = failure?.until > now
  if (active && failure.count >= 5) {
    throw new RequestError('Too many attempts. Try again in five minutes.', 429)
  }
  const valid = verifyPassword(password, user?.password)
  if (valid && (role === undefined || role === user.role)) {
    if (failure) db.prepare('DELETE FROM login_failures WHERE userId=?').run(user.id)
    return true
  }

  if (user) {
    db.prepare(
      `
      INSERT INTO login_failures(userId,count,until) VALUES (?,1,?)
      ON CONFLICT(userId) DO UPDATE SET
        count=CASE WHEN until<=? THEN 1 ELSE count+1 END,
        until=CASE WHEN until<=? THEN excluded.until ELSE until END
    `,
    ).run(user.id, now + attemptWindow, now, now)
  } else {
    if (!failure && failures.size >= 1000) failures.delete(failures.keys().next().value)
    failures.set(
      email,
      active ? { ...failure, count: failure.count + 1 } : { count: 1, until: now + attemptWindow },
    )
  }
  return false
}

export function accountFields(input, current = {}, db) {
  const name = field(input.name === undefined ? current.name : input.name, 'Name', true)
  const email =
    field(input.email === undefined ? current.email : input.email, 'Email', false, 254).toLowerCase() || null
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RequestError('Enter a valid email address.')
  }
  let password = current.password || null
  if (input.password != null && input.password !== '') {
    const rule = db?.prepare('SELECT minimum,complex FROM auth_policy WHERE id=1').get()
    if (rule?.minimum > 6) {
      if (
        typeof input.password !== 'string' ||
        !new RegExp('^[^\\s\\p{Cc}\\p{Cs}]{' + rule.minimum + ',128}$', 'u').test(input.password)
      )
        throw new RequestError('Use ' + rule.minimum + ' to 128 characters without spaces for the password.')
      if (
        rule.complex &&
        !(/[a-z]/.test(input.password) && /[A-Z]/.test(input.password) && /[0-9]/.test(input.password))
      )
        throw new RequestError('Include uppercase, lowercase and a number in the password.')
    } else if (typeof input.password !== 'string' || !/^[^\s\p{Cc}\p{Cs}]{6}$/u.test(input.password)) {
      throw new RequestError('Use exactly six characters without spaces for the password.')
    }
    const salt = randomBytes(16).toString('hex')
    password = salt + ':' + derive(input.password, salt).toString('hex')
  }
  if (password && !email) throw new RequestError('An email is required for password sign-in.')
  return { name, email, password }
}
