// Each site has a complete SQLite database, independent logins, and a versioned snapshot.
// Store them alongside the school directory so Vercel's existing ETag also guards school updates.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync, gunzipSync } from 'node:zlib'
import { openDatabase, transaction } from './database.mjs'
import { RequestError, field, checkCredentials } from './validation.mjs'
import { delegation } from './control.mjs'
import { edit as configure } from './settings.mjs'
import { validCode, primarySchool, schoolServices, dailyEnabled } from './school-scope.mjs'
export { schoolCode, cookieName } from './school-scope.mjs'

export const schema = `
CREATE TABLE IF NOT EXISTS school_identity(code TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS network_schools(code TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created INTEGER NOT NULL,
enabled INTEGER NOT NULL,revision INTEGER NOT NULL, students INTEGER NOT NULL,teachers INTEGER NOT NULL,snapshot BLOB NOT NULL);`
function enabled(db, user) {
  return (
    user.role === 'admin' &&
    primarySchool(db) &&
    (!user.id.startsWith('OFC-') || delegation(db, user)?.allowed.includes('network'))
  )
}
function serviceStatus(code) {
  const env = schoolServices(code)
  return {
    card: Boolean(env.STRIPE_SECRET_KEY),
    webhook: Boolean(env.STRIPE_WEBHOOK_SECRET),
    email: Boolean(env.RESEND_API_KEY && env.EMAIL_FROM),
    sms: Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER),
    push: Boolean(env.VAPID_PRIVATE_KEY && env.VAPID_PUBLIC_KEY && env.VAPID_SUBJECT),
    payroll: Boolean(
      env.PAYROLL_TRANSFER_SECRET &&
      env.PAYROLL_TRANSFER_DESTINATIONS &&
      env.PAYROLL_TRANSFER_URL &&
      env.PAYROLL_TRANSFERS_ENABLED === 'true',
    ),
    traffic: Boolean(env.TRAFFIC_ENABLED === 'true' && env.GOOGLE_ROUTES_API_KEY),
    schedule: !dailyEnabled(code)
      ? 'Off'
      : env.RUN_DAILY === 'true' && process.env.CRON_SECRET
        ? 'Daily at 06:15 UTC'
        : 'Independent scheduler',
  }
}
export function read(db, user) {
  if (!enabled(db, user)) return {}
  return {
    network: {
      schools: db
        .prepare(
          'SELECT code,name,created,enabled,revision,students,teachers FROM network_schools ORDER BY name',
        )
        .all()
        .map((site) => ({ ...site, services: serviceStatus(site.code) })),
    },
  }
}
function pack(path) {
  return gzipSync(readFileSync(path), { level: 3 })
}
export function edit(db, user, method, collection, id, input) {
  if (!enabled(db, user) || method !== 'POST' || id)
    throw new RequestError('Only the network owner can manage schools.', 403)
  const current = db.prepare('SELECT id,password FROM users WHERE id=?').get(user.id)
  if (!checkCredentials(db, current, input.currentPassword))
    throw new RequestError('Check your current password.', 403)
  const code = field(input.code, 'School code', true, 32).toLowerCase()
  if (!validCode.test(code))
    throw new RequestError('Use 3–32 lowercase letters, numbers or hyphens beginning with a letter.')
  const previous = db.prepare('SELECT revision,enabled FROM network_schools WHERE code=?').get(code)
  if (input.action === 'create') {
    const name = field(input.name, 'School name', true, 64)
    if (previous || db.prepare('SELECT 1 FROM network_schools WHERE name=?').get(name))
      throw new RequestError('Choose a unique school name and code.', 409)
    const folder = mkdtempSync(join(tmpdir(), 'cw-new-'))
    try {
      const dbPath = join(folder, 'site.sqlite')
      const child = openDatabase({
        dbPath,
        demo: false,
        admin: {
          name: field(input.adminName, 'Administrator', true),
          email: field(input.email, 'Email', true, 254),
          password: field(input.password, 'Password', true, 128),
        },
      })
      try {
        child.prepare('INSERT INTO school_identity VALUES (?)').run(code)
        child.prepare('UPDATE school SET mode=?').run(db.prepare('SELECT mode FROM school').get().mode)
        configure(child, { role: 'admin' }, 'POST', 'branding', null, {
          name,
          accent: 'forest',
          tagline: 'School management portal',
          logo: '',
          revision: 0,
        })
      } finally {
        child.close()
      }
      db.prepare('INSERT INTO network_schools VALUES(?,?,?,1,1,0,0,?)').run(
        code,
        name,
        Date.now(),
        pack(dbPath),
      )
    } finally {
      rmSync(folder, { force: true, recursive: true })
    }
  } else if (input.action === 'toggle' && previous && input.revision === previous.revision) {
    return transaction(db, () => {
      if (previous.enabled) {
        const item = db.prepare('SELECT snapshot FROM network_schools WHERE code=?').get(code)
        const { folder, path, child } = unpack(
          item.snapshot,
          db.prepare('SELECT mode FROM school').get().mode === 'demo',
        )
        try {
          try {
            child.exec(
              'DELETE FROM sessions;DELETE FROM auth_pending;DELETE FROM auth_email;DELETE FROM bus_positions;',
            )
          } finally {
            child.close()
          }
          db.prepare('UPDATE network_schools SET snapshot=? WHERE code=?').run(pack(path), code)
        } finally {
          rmSync(folder, { force: true, recursive: true })
        }
      }
      db.prepare('UPDATE network_schools SET enabled=1-enabled,revision=revision+1 WHERE code=?').run(code)
    })
  } else throw new RequestError('Refresh the school list before changing access.', 409)
}
function unpack(bytes, demo) {
  const folder = mkdtempSync(join(tmpdir(), 'cw-site-'))
  try {
    const path = join(folder, 'site.sqlite')
    writeFileSync(path, gunzipSync(bytes), { mode: 0o600 })
    let migrated = false
    const child = openDatabase({
      dbPath: path,
      demo,
      onMigrate: () => {
        migrated = true
      },
    })
    return { folder, path, child, migrated }
  } catch (e) {
    rmSync(folder, { force: true, recursive: true })
    throw e
  }
}
export async function withSchool(db, code, run) {
  const item = db
    .prepare('SELECT snapshot,revision FROM network_schools WHERE code=? AND enabled=1')
    .get(code)
  if (!item) throw new RequestError('This school link is unavailable. Check with the school office.', 404)
  const { folder, path, child, migrated } = unpack(
    item.snapshot,
    db.prepare('SELECT mode FROM school').get().mode === 'demo',
  )
  try {
    let result, error, changed, counts
    try {
      if (child.prepare('SELECT code FROM school_identity').get()?.code !== code)
        throw new RequestError('Invalid school link.', 403)
      const total = child.prepare('SELECT total_changes() n')
      const start = total.get().n
      try {
        result = await run(child)
      } catch (e) {
        error = e
      }
      changed = migrated || total.get().n !== start
      if (changed)
        counts = child
          .prepare(
            "SELECT COUNT(*) FILTER(WHERE role='student') students, COUNT(*) FILTER(WHERE role='teacher') teachers FROM users",
          )
          .get()
    } finally {
      child.close()
    }
    if (
      changed &&
      !db
        .prepare(
          'UPDATE network_schools SET snapshot=?,students=?,teachers=?,revision=revision+1 WHERE code=? AND revision=? AND enabled=1',
        )
        .run(pack(path), counts.students, counts.teachers, code, item.revision).changes
    )
      throw new RequestError('School changed. Refresh and try again.', 409)
    if (error) throw error
    return result
  } finally {
    rmSync(folder, { force: true, recursive: true })
  }
}
