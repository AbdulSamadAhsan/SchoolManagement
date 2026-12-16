import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { accountFields, checkCredentials, RequestError, field } from './validation.mjs'
import { transaction } from './sqlite.mjs'
import { services, schoolServices, siteId, primarySchool } from './school-scope.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS auth_factors(
  userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret BLOB NOT NULL, lastStep INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS auth_pending(
  userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tokenHash TEXT NOT NULL, secret BLOB NOT NULL, expires INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS auth_rescue(
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,PRIMARY KEY(userId,digest)
 );
 CREATE TABLE IF NOT EXISTS auth_email(
  userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,expires INTEGER NOT NULL,issued INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS auth_limits(
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  area TEXT NOT NULL,count INTEGER NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(userId,area)
 );
 CREATE TRIGGER IF NOT EXISTS revoke_email_challenges AFTER UPDATE OF password,email ON users
 WHEN NEW.email IS NOT OLD.email OR NEW.password IS NOT OLD.password
 BEGIN
  DELETE FROM auth_email WHERE userId=NEW.id;
  DELETE FROM auth_pending WHERE userId=NEW.id;
 END;
`
const hash = (s) => createHash('sha256').update(s).digest('hex')
const now = () => Date.now()
const period = 30_000
const encode = (bytes) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let out = '',
    bits = 0,
    word = 0
  for (const b of bytes) {
    word = (word << 8) | b
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += chars[(word >>> bits) & 31]
    }
  }
  if (bits) out += chars[(word << (5 - bits)) & 31]
  return out
}
export function otp(secret, step) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', secret).update(b).digest()
  const n = (digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1000000
  return String(n).padStart(6, '0')
}
function checkStep(secret, value, last = -1) {
  if (!/^\d{6}$/.test(value)) return null
  const step = Math.floor(now() / period)
  for (const counter of [step, step - 1, step + 1]) {
    if (counter > last && timingSafeEqual(Buffer.from(otp(secret, counter)), Buffer.from(value)))
      return counter
  }
  return null
}
function checkLimit(db, id, area) {
  const hit = db.prepare('SELECT * FROM auth_limits WHERE userId=? AND area=?').get(id, area)
  if (hit?.count >= 5 && hit.expires > now())
    throw new RequestError('Too many attempts. Try again in five minutes.', 429)
}
function clear(db, id, area) {
  db.prepare('DELETE FROM auth_limits WHERE userId=? AND area=?').run(id, area)
}
function fail(db, id, area) {
  if (id)
    db.prepare(
      `INSERT INTO auth_limits VALUES(?,?,1,?) ON CONFLICT(userId,area)
 DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
 expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END`,
    ).run(id, area, now() + 300000, now(), now())
  throw new RequestError(
    area === 'recovery'
      ? 'Incorrect or expired recovery code.'
      : 'Enter a valid, unused authenticator or recovery code.',
    403,
  )
}
const normalize = (code) => field(code, 'Verification code', false, 50).replace(/[\s-]/g, '').toUpperCase()
function consumeRescue(db, id, code) {
  return (
    code.length === 24 &&
    db.prepare('DELETE FROM auth_rescue WHERE userId=? AND digest=?').run(id, hash(code)).changes === 1
  )
}
export function verifyLogin(db, id, code) {
  const factor = db.prepare('SELECT * FROM auth_factors WHERE userId=?').get(id)
  if (!factor) return
  if (!code) throw new RequestError('Two-step verification required.', 428)
  checkLimit(db, id, 'factor')
  const value = normalize(code),
    step = checkStep(factor.secret, value, factor.lastStep)
  if (step !== null) db.prepare('UPDATE auth_factors SET lastStep=? WHERE userId=?').run(step, id)
  else if (!consumeRescue(db, id, value)) fail(db, id, 'factor')
  clear(db, id, 'factor')
}
function status(db, id) {
  return {
    enabled: !!db.prepare('SELECT 1 FROM auth_factors WHERE userId=?').get(id),
    codes: db.prepare('SELECT count(*) n FROM auth_rescue WHERE userId=?').get(id).n,
  }
}
function generate(db, id) {
  db.prepare('DELETE FROM auth_rescue WHERE userId=?').run(id)
  const codes = Array.from({ length: 8 }, () => randomBytes(12).toString('hex').toUpperCase())
  const insert = db.prepare('INSERT INTO auth_rescue VALUES(?,?)')
  for (const c of codes) insert.run(id, hash(c))
  return codes.map((c) => c.match(/.{6}/g).join('-'))
}
export function manage(db, user, tokenHash, input) {
  const { id } = user
  const current = status(db, id)
  const { action } = input
  if (action === 'status') return current
  if (!['begin', 'enable', 'disable', 'codes'].includes(action))
    throw new RequestError('Choose a security action.')
  if (action === 'enable') {
    checkLimit(db, id, 'factor')
    const pending = db
      .prepare('SELECT * FROM auth_pending WHERE userId=? AND tokenHash=? AND expires>?')
      .get(id, tokenHash, now())
    if (!pending || current.enabled) throw new RequestError('Setup expired. Start again.', 409)
    const step = checkStep(pending.secret, normalize(input.code))
    if (step === null) fail(db, id, 'factor')
    return transaction(db, () => {
      clear(db, id, 'factor')
      db.prepare('INSERT INTO auth_factors VALUES(?,?,?)').run(id, pending.secret, step)
      db.prepare('DELETE FROM auth_pending WHERE userId=?').run(id)
      db.prepare('DELETE FROM sessions WHERE userId=? AND tokenHash<>?').run(id, tokenHash)
      const issued = generate(db, id)
      return { ...status(db, id), issued }
    })
  }
  const account = db.prepare('SELECT id,email,password FROM users WHERE id=?').get(id)
  if (!checkCredentials(db, account, input.password))
    throw new RequestError('Check your current password.', 403)
  if (action === 'begin') {
    if (current.enabled) throw new RequestError('Two-step verification is already on.', 409)
    const secret = randomBytes(20)
    db.prepare('INSERT OR REPLACE INTO auth_pending VALUES(?,?,?,?)').run(
      id,
      tokenHash,
      secret,
      now() + 600000,
    )
    const key = encode(secret)
    const uri =
      'otpauth://totp/Classwell:' +
      encodeURIComponent(account.email) +
      '?secret=' +
      key +
      '&issuer=Classwell&digits=6&period=30'
    return { ...current, key, uri }
  }
  if (current.enabled) verifyLogin(db, id, input.code)
  return transaction(db, () => {
    if (action === 'disable') {
      if (!current.enabled) throw new RequestError('Two-step verification is already off.', 409)
      db.prepare('DELETE FROM auth_factors WHERE userId=?').run(id)
      db.prepare('DELETE FROM auth_rescue WHERE userId=?').run(id)
      db.prepare('DELETE FROM sessions WHERE userId=? AND tokenHash<>?').run(id, tokenHash)
      return status(db, id)
    }
    const issued = generate(db, id)
    return { ...status(db, id), issued }
  })
}

export async function sendRecovery({ email, code }, site = '') {
  const env = schoolServices(site)
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return
  try {
    const reply = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.RESEND_API_KEY },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [email],
        subject: 'Classwell password reset',
        text:
          'Your one-time Classwell password reset code is ' +
          code +
          '. It expires in 15 minutes. Return to the school sign-in page and choose Forgot password. If you did not request this, you can ignore this email.',
      }),
    })
    if (!reply.ok) console.warn('Password recovery email could not be delivered.')
  } catch {
    console.warn('Password recovery email could not be delivered.')
  }
}

export async function recover(db, input, demo, files) {
  const env = services(db)
  const email = field(input.email, 'Email', true, 254).toLowerCase()
  const user = db
    .prepare(
      `SELECT id,name,email,password FROM users WHERE email=? AND password IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM inactive_students WHERE studentId=users.id)
 AND (role<>'transporter' OR EXISTS(SELECT 1 FROM transporter_accounts WHERE userId=users.id AND enabled=1))
 AND NOT EXISTS(SELECT 1 FROM office_members WHERE userId=users.id AND enabled=0)`,
    )
    .get(email)
  if (input.action === 'send') {
    if (demo || !env.RESEND_API_KEY || !env.EMAIL_FROM)
      throw new RequestError(
        'Email recovery is unavailable here. Use a saved recovery code or contact your school.',
        409,
      )
    const issued = now()
    if (
      user &&
      !db.prepare('SELECT 1 FROM auth_email WHERE userId=? AND issued>?').get(user.id, issued - 120000)
    ) {
      const code = randomBytes(6).toString('hex').toUpperCase()
      db.prepare('INSERT OR REPLACE INTO auth_email VALUES(?,?,?,?)').run(
        user.id,
        hash(code),
        issued + 900000,
        issued,
      )
      if (files?.afterRecovery) files.afterRecovery({ email, code }, siteId(db))
      else await sendRecovery({ email, code }, siteId(db))
    }
    return { requested: true }
  }
  if (input.action !== 'reset') throw new RequestError('Choose a password recovery action.')
  const code = normalize(input.code)
  if (!user) fail(db, null, 'recovery')
  checkLimit(db, user.id, 'recovery')
  const saved = db.prepare('SELECT 1 FROM auth_rescue WHERE userId=? AND digest=?').get(user.id, hash(code))
  const emailed =
    !demo &&
    (primarySchool(db) || (env.RESEND_API_KEY && env.EMAIL_FROM)) &&
    db
      .prepare('SELECT 1 FROM auth_email WHERE userId=? AND digest=? AND expires>?')
      .get(user.id, hash(code), now())
  if (!saved && !emailed) fail(db, user.id, 'recovery')
  if (!input.password) throw new RequestError('Enter a new password.')
  const { password } = accountFields({ password: input.password }, user, db)
  return transaction(db, () => {
    if (saved && !consumeRescue(db, user.id, code))
      throw new RequestError('This code is no longer valid.', 409)
    db.prepare('UPDATE users SET password=? WHERE id=?').run(password, user.id)
    db.prepare('DELETE FROM sessions WHERE userId=?').run(user.id)
    db.prepare('DELETE FROM login_failures WHERE userId=?').run(user.id)
    clear(db, user.id, 'recovery')
    db.prepare(
      `INSERT INTO audit_events(time,actorId,actor,role,resource,operation,target,changes,outcome)
    SELECT ?,id,name,role,'account','password reset',id,'','Success' FROM users WHERE id=?`,
    ).run(new Date().toISOString(), user.id)
    return { reset: true, enabled: status(db, user.id).enabled }
  })
}
