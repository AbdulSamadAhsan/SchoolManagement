import { createHash } from 'node:crypto'
import { field, RequestError, checkCredentials } from './validation.mjs'
import { transaction } from './database.mjs'
import { edit as attendance } from './attendance.mjs'
import { edit as staff } from './staff.mjs'
export const schema = `
CREATE TABLE IF NOT EXISTS auth_policy(id INTEGER PRIMARY KEY CHECK(id=1),minimum INTEGER NOT NULL,complex INTEGER NOT NULL, mfa TEXT NOT NULL,revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS school_terminals(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL,digest TEXT UNIQUE NOT NULL,active INTEGER NOT NULL DEFAULT 1,lastSeen INTEGER);
CREATE TABLE IF NOT EXISTS terminal_events(terminal INTEGER NOT NULL,event TEXT NOT NULL,subject TEXT NOT NULL,recorded INTEGER NOT NULL,PRIMARY KEY(terminal,event));`
function full(user) {
  return user?.role === 'admin' && !user.id.startsWith('OFC-')
}
const options = ['none', 'admins', 'staff', 'everyone']
const hash = (key) => createHash('sha256').update(key).digest('hex')
export function required(db, user) {
  const rule = db.prepare('SELECT mfa FROM auth_policy WHERE id=1').get()?.mfa
  return (
    rule === 'everyone' ||
    (rule === 'staff' && ['admin', 'teacher', 'transporter'].includes(user.role)) ||
    (rule === 'admins' && user.role === 'admin')
  )
}
export function needsEnrollment(db, user) {
  return required(db, user) && !db.prepare('SELECT 1 FROM auth_factors WHERE userId=?').get(user.id)
}
export function read(db, user) {
  if (!full(user)) return {}
  const row = db.prepare('SELECT * FROM auth_policy WHERE id=1').get()
  return {
    policy: {
      minimum: row?.minimum || 6,
      complex: !!row?.complex,
      mfa: row?.mfa || 'none',
      revision: row?.revision || 0,
      enrolled: !!db.prepare('SELECT 1 FROM auth_factors WHERE userId=?').get(user.id),
      terminals: db.prepare('SELECT id,name,active,lastSeen FROM school_terminals ORDER BY id').all(),
    },
  }
}
export function edit(db, user, method, collection, id, input) {
  if (!full(user) || method !== 'POST' || id)
    throw new RequestError('Full administrator access required.', 403)
  const record = db.prepare('SELECT id,password FROM users WHERE id=?').get(user.id)
  if (!checkCredentials(db, record, input.currentPassword))
    throw new RequestError('Check your current password.', 403)
  return transaction(db, () => {
    if (input.action === 'register') {
      const name = field(input.name, 'Terminal name', true, 70)
      if (typeof input.secret !== 'string' || !/^[a-f0-9]{64}$/.test(input.secret))
        throw new RequestError('Generate a new terminal key.')
      db.prepare('INSERT INTO school_terminals(name,digest) VALUES(?,?)').run(name, hash(input.secret))
    } else if (input.action === 'revoke') {
      if (
        !Number.isInteger(input.terminal) ||
        !db.prepare('UPDATE school_terminals SET active=0 WHERE id=? AND active=1').run(input.terminal)
          .changes
      )
        throw new RequestError('Invalid terminal.')
    } else if (input.action === 'configure') {
      const current = read(db, user).policy
      const { minimum, complex, mfa, revision } = input
      if (revision !== current.revision) throw new RequestError('Policy changed. Reload and review it.', 409)
      if (
        ![6, 10, 12, 14, 16, 20].includes(minimum) ||
        typeof complex !== 'boolean' ||
        (minimum === 6 && complex) ||
        !options.includes(mfa)
      )
        throw new RequestError('Choose a valid password and verification policy.')
      if (mfa !== 'none' && !current.enrolled)
        throw new RequestError('Set up two-step verification on your own account first.', 409)
      db.prepare('INSERT OR REPLACE INTO auth_policy VALUES(1,?,?,?,?)').run(
        minimum,
        +complex,
        mfa,
        current.revision + 1,
      )
    } else throw new RequestError('Unknown action.')
  })
}
// Signed-in students may use passkeys separately. Device integrations send school IDs only.
export function terminal(db, req, input) {
  const key = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')?.[1]
  const device =
    key && db.prepare('SELECT id FROM school_terminals WHERE digest=? AND active=1').get(hash(key))
  if (!device) throw new RequestError('Device authorization required.', 403)
  const now = Date.now(),
    event = field(input.event, 'Event', true, 100),
    subject = field(input.subject, 'School ID', true, 40)
  if (
    Object.keys(input).some((k) => !['event', 'subject', 'timestamp'].includes(k)) ||
    !Number.isSafeInteger(input.timestamp) ||
    Math.abs(now - input.timestamp) > 120000
  )
    throw new RequestError('Send a fresh check-in with only the event, school ID and timestamp.')
  return transaction(db, () => {
    const old = db
      .prepare('SELECT subject FROM terminal_events WHERE terminal=? AND event=?')
      .get(device.id, event)
    if (old) {
      if (old.subject !== subject) throw new RequestError('Event already used.', 409)
      return { accepted: true, duplicate: true }
    }
    const person = db
      .prepare(
        "SELECT id,role,classId FROM users WHERE id=? AND role IN ('student','teacher') AND id NOT IN (SELECT studentId FROM inactive_students)",
      )
      .get(subject)
    const date = new Date(input.timestamp).toISOString().slice(0, 10)
    const term = db
      .prepare('SELECT id FROM academic_sessions WHERE active=1 AND ? BETWEEN startDate AND endDate')
      .get(date)
    if (!term || !person || (person.role === 'student' && !person.classId))
      throw new RequestError('No eligible register for this check-in.', 409)
    const student = person.role === 'student',
      id = student ? 'studentId' : 'teacherId'
    const exists = db
      .prepare(
        'SELECT status FROM ' +
          (student ? 'attendance' : 'teacher_attendance') +
          ' WHERE sessionId=? AND date=? AND ' +
          id +
          '=?',
      )
      .get(term.id, date, subject)
    if (!exists)
      (student ? attendance : staff)(db, 'POST', student ? 'attendance' : 'staffattendance', null, {
        date,
        sessionId: term.id,
        classId: person.classId,
        records: [{ [id]: subject, status: 'present', previous: null }],
      })
    db.prepare('INSERT INTO terminal_events VALUES(?,?,?,?)').run(device.id, event, subject, now)
    db.prepare('UPDATE school_terminals SET lastSeen=? WHERE id=?').run(now, device.id)
    return { accepted: true, unchanged: !!exists }
  })
}
