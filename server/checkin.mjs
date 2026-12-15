import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server'
import { schoolDate, schoolSession } from './academics.mjs'
import { nextId, transaction } from './database.mjs'
import { edit as editAttendance } from './attendance.mjs'
import { edit as editStaff } from './staff.mjs'
import { edit as editPeriod } from './timetable.mjs'
import { RequestError, field } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS attendance_window (
    slot INTEGER PRIMARY KEY CHECK(slot=1),
    seed TEXT NOT NULL,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    audience TEXT NOT NULL,
    mode TEXT NOT NULL,
    until INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS attendance_scans (
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL, method TEXT NOT NULL, stamp TEXT NOT NULL,
    PRIMARY KEY(sessionId,userId,date)
  );
  CREATE TABLE IF NOT EXISTS attendance_credentials (
    userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    credentialId TEXT UNIQUE NOT NULL, publicKey TEXT NOT NULL,
    counter INTEGER NOT NULL, rp TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS attendance_challenges (
    userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    options TEXT NOT NULL, purpose TEXT NOT NULL, origin TEXT NOT NULL,
    authHash TEXT NOT NULL, windowHash TEXT NOT NULL, until INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cover_requests (
    id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    teacherId TEXT NOT NULL REFERENCES users(id), substituteId TEXT REFERENCES users(id),
    periodId TEXT NOT NULL, date TEXT NOT NULL, startTime TEXT NOT NULL, endTime TEXT NOT NULL,
    room TEXT NOT NULL, subject TEXT NOT NULL, className TEXT NOT NULL, note TEXT NOT NULL,
    status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS cover_by_day ON cover_requests(date,periodId,status);
`

const digest = (value) => createHash('sha256').update(value).digest('hex')
const today = () => new Date().toISOString().slice(0, 10)
const dayNumber = (date) => new Date(date + 'T12:00Z').getUTCDay() || 7
const rotation = 45000
const assert = (test, message, status = 400) => {
  if (!test) throw new RequestError(message, status)
}
const denied = () => {
  throw new RequestError('Access denied.', 403)
}
function current(db, user) {
  const window = db
    .prepare(
      `SELECT w.* FROM attendance_window w JOIN academic_sessions a ON a.id=w.sessionId
    WHERE a.active=1 AND w.date=? AND w.date BETWEEN a.startDate AND a.endDate AND w.until>?`,
    )
    .get(today(), Date.now())
  if (!window) return
  if (user.role === 'admin') return window
  if (user.role === 'teacher') return window.audience === 'teachers' ? window : undefined
  const student = db.prepare("SELECT classId FROM users WHERE id=? AND role='student'").get(user.id)
  if (student?.classId && ['students', student.classId].includes(window.audience)) return window
}
function signed(window) {
  const slot = Math.floor(Date.now() / rotation)
  const code = createHmac('sha256', window.seed).update(String(slot)).digest('hex').slice(0, 16).toUpperCase()
  return { code, refreshAt: Math.min(window.until, (slot + 1) * rotation) }
}
function covers(db, user) {
  if (user.role === 'student') return []
  return db
    .prepare(
      `
    SELECT c.*,t.name AS teacher,s.name AS substitute FROM cover_requests c JOIN users t ON t.id=c.teacherId
    LEFT JOIN users s ON s.id=c.substituteId WHERE ?='admin' OR c.teacherId=? OR c.substituteId=?
    ORDER BY date DESC, startTime`,
    )
    .all(user.role, user.id, user.id)
    .map((r) => ({ ...r, note: user.id === r.substituteId ? '' : r.note }))
}
export function read(db, user) {
  if (!['teacher', 'student', 'admin'].includes(user.role)) return {}
  const admin = user.role === 'admin'
  const date = today()
  const session = db.prepare('SELECT id,name,startDate,endDate FROM academic_sessions WHERE active=1').get()
  const currentWindow = current(db, user)
  const checkin = { date, session, covers: covers(db, user) }
  if (currentWindow) {
    const { seed, ...window } = currentWindow
    checkin.window = { ...window, ...(admin && window.mode !== 'passkey' ? signed(currentWindow) : {}) }
  }
  if (admin) {
    checkin.scans = db
      .prepare(
        `SELECT s.userId,u.name,u.role,s.method,s.stamp
      FROM attendance_scans s JOIN users u ON s.userId=u.id
      WHERE s.date=? AND s.sessionId=? ORDER BY stamp DESC`,
      )
      .all(date, session.id)
    checkin.devices = db
      .prepare(
        `SELECT c.userId,c.created,u.name,u.role FROM attendance_credentials c JOIN users u ON u.id=c.userId ORDER BY c.created DESC`,
      )
      .all()
  } else {
    const key = db.prepare('SELECT created FROM attendance_credentials WHERE userId=?').get(user.id)
    if (key) checkin.registered = key.created
    const challenge = db
      .prepare('SELECT options FROM attendance_challenges WHERE userId=? AND until>?')
      .get(user.id, Date.now())
    if (challenge) checkin.options = JSON.parse(challenge.options)
    const sql =
      user.role === 'teacher'
        ? 'SELECT status FROM teacher_attendance WHERE teacherId=?'
        : 'SELECT status FROM attendance WHERE studentId=?'
    checkin.status = db.prepare(sql + ' AND sessionId=? AND date=?').get(user.id, session.id, date)?.status
  }
  return { checkin }
}

function openCheckin(db, input) {
  const session = db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
  const date = today()
  assert(
    session.startDate <= date && date <= session.endDate,
    'Today is outside the active academic session.',
  )
  assert(['passkey', 'qr', 'both'].includes(input.mode), 'Choose a check-in method.')
  assert([5, 10, 15, 30, 60].includes(input.minutes), 'Choose a check-in duration.')
  const audience = field(input.audience, 'Audience', true)
  assert(
    ['students', 'teachers'].includes(audience) ||
      db.prepare('SELECT 1 FROM classes WHERE id=?').get(audience),
    'Choose a class or audience.',
  )
  db.prepare('INSERT OR REPLACE INTO attendance_window VALUES (1,?,?,?,?,?,?)').run(
    randomBytes(32).toString('hex'),
    session.id,
    date,
    audience,
    input.mode,
    Date.now() + input.minutes * 60000,
  )
}
function verifyWindow(db, user, code, expected) {
  const window = current(db, user)
  assert(
    window && (!expected || digest(window.seed) === expected),
    'This check-in has closed or does not apply to your account.',
    403,
  )
  if (!expected && window.mode !== 'passkey') {
    const supplied = field(code, 'Check-in code', true).toUpperCase()
    assert(
      /^[A-F0-9]{16}$/.test(supplied) &&
        timingSafeEqual(Buffer.from(supplied), Buffer.from(signed(window).code)),
      'This code is invalid or expired. Scan the current code.',
      403,
    )
  }
  return window
}
function record(db, user, window) {
  const { date, sessionId, mode } = window
  const duplicate = db
    .prepare('SELECT 1 FROM attendance_scans WHERE userId=? AND sessionId=? AND date=?')
    .get(user.id, sessionId, date)
  assert(!duplicate, 'You have already checked in today.', 409)
  if (user.role === 'teacher') {
    editStaff(db, 'POST', 'staffattendance', null, {
      date,
      sessionId,
      records: [{ teacherId: user.id, status: 'present', previous: null }],
    })
  } else {
    const { classId } = db.prepare('SELECT classId FROM users WHERE id=?').get(user.id)
    editAttendance(db, 'POST', 'attendance', null, {
      date,
      sessionId,
      classId,
      records: [{ studentId: user.id, status: 'present', previous: null }],
    })
  }
  db.prepare('INSERT INTO attendance_scans VALUES (?,?,?,?,?)').run(
    sessionId,
    user.id,
    date,
    mode,
    new Date().toISOString(),
  )
}
function originFor(req) {
  const header = req?.headers?.origin
  let url
  try {
    url = new URL(header)
  } catch {
    throw new RequestError('Check-in requires a secure browser.', 403)
  }
  const host = req.headers.host
  assert(
    header === url.origin &&
      url.host === host &&
      (url.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname)),
    'Use this school’s secure website for passkeys.',
    403,
  )
  const token = req.headers.cookie?.match(/(?:^|;\s*)classwell_auth=([0-9a-f]{64})(?:;|$)/)?.[1]
  assert(token, 'Sign in again.', 401)
  return { origin: url.origin, rpID: url.hostname, authHash: digest(token) }
}

async function device(db, user, input, req) {
  const { origin, rpID, authHash } = originFor(req)
  const key = db.prepare('SELECT * FROM attendance_credentials WHERE userId=?').get(user.id)
  const register = input.action === 'enroll' || input.action === 'enrolled'
  const purpose = register ? 'enroll' : 'verify'
  assert(
    register ? !key : key?.rp === rpID,
    register ? 'A passkey is already registered.' : 'Register a passkey on this school website first.',
    409,
  )
  const webauthn = { rpID, userVerification: 'required' }
  if (input.action === purpose) {
    const window = !register && verifyWindow(db, user, input.code)
    if (window) assert(window.mode !== 'qr', 'Use the QR code for this check-in.')
    const options = register
      ? await generateRegistrationOptions({
          rpName: 'Classwell attendance',
          rpID,
          userName: user.id,
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          preferredAuthenticatorType: 'localDevice',
        })
      : await generateAuthenticationOptions({ ...webauthn, allowCredentials: [{ id: key.credentialId }] })
    return transaction(db, () =>
      db
        .prepare('INSERT OR REPLACE INTO attendance_challenges VALUES (?,?,?,?,?,?,?)')
        .run(
          user.id,
          JSON.stringify(options),
          purpose,
          origin,
          authHash,
          window ? digest(window.seed) : '',
          Date.now() + 90000,
        ),
    )
  }
  const pending = db
    .prepare(
      'SELECT * FROM attendance_challenges WHERE userId=? AND purpose=? AND origin=? AND authHash=? AND until>?',
    )
    .get(user.id, purpose, origin, authHash, Date.now())
  assert(pending, 'This passkey challenge expired. Try again.', 409)
  const proof = {
    response: input.response,
    expectedChallenge: JSON.parse(pending.options).challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  }
  let result
  try {
    result = register
      ? await verifyRegistrationResponse(proof)
      : await verifyAuthenticationResponse({
          ...proof,
          credential: {
            id: key.credentialId,
            publicKey: Buffer.from(key.publicKey, 'base64url'),
            counter: key.counter,
          },
        })
  } catch {
    throw new RequestError('Passkey verification failed. Please try again.', 403)
  }
  assert(result.verified, 'This passkey could not be verified.', 403)
  return transaction(db, () => {
    const used = db
      .prepare('DELETE FROM attendance_challenges WHERE userId=? AND options=? AND authHash=? AND until>?')
      .run(user.id, pending.options, authHash, Date.now())
    assert(used.changes === 1, 'This challenge is no longer valid.', 409)
    if (register) {
      const { credential } = result.registrationInfo
      const inserted = db
        .prepare('INSERT OR IGNORE INTO attendance_credentials VALUES (?,?,?,?,?,?)')
        .run(
          user.id,
          credential.id,
          Buffer.from(credential.publicKey).toString('base64url'),
          credential.counter,
          rpID,
          new Date().toISOString(),
        )
      assert(inserted.changes === 1, 'A passkey has already been registered.', 409)
    } else {
      const changed = db
        .prepare(
          'UPDATE attendance_credentials SET counter=? WHERE userId=? AND credentialId=? AND counter=?',
        )
        .run(result.authenticationInfo.newCounter, user.id, key.credentialId, key.counter)
      assert(changed.changes === 1, 'Passkey changed. Please try again.', 409)
      record(db, user, verifyWindow(db, user, null, pending.windowHash))
    }
  })
}

function generate(db, input) {
  const { periods } = input
  assert(
    Array.isArray(periods) && periods.length > 0 && periods.length <= 300,
    'Preview up to 300 periods at a time.',
  )
  const session = schoolSession(db, input.sessionId)
  const conflict = db.prepare(`
    SELECT 1 FROM periods p WHERE p.id<>? AND p.sessionId=? AND p.day=? AND p.startTime<? AND p.endTime>?
    AND ((?<>'') AND p.room=? COLLATE NOCASE OR EXISTS (
      SELECT 1 FROM teacher_subjects t JOIN teacher_subjects u ON t.teacherId=u.teacherId
      WHERE t.subjectId=p.subjectId AND u.subjectId=?))
  `)
  for (const row of periods) {
    assert(row && typeof row === 'object', 'Invalid period.')
    const item = { ...row, sessionId: session.id }
    editPeriod(db, 'POST', 'periods', null, item)
    const saved = db.prepare('SELECT * FROM periods ORDER BY rowid DESC LIMIT 1').get()
    const duplicate = conflict.get(
      saved.id,
      saved.sessionId,
      saved.day,
      saved.endTime,
      saved.startTime,
      saved.room,
      saved.room,
      saved.subjectId,
    )
    assert(!duplicate, 'A teacher or room is already busy. Generate a new preview.', 409)
  }
}

const pendingStatuses = ['Requested', 'Offered', 'Accepted']
function teacherPeriod(db, id, teacherId, date) {
  const p = db
    .prepare(
      `SELECT p.*,s.name AS subject,c.name AS className
    FROM periods p JOIN teacher_subjects t ON t.subjectId=p.subjectId JOIN subjects s ON s.id=p.subjectId
    JOIN classes c ON c.id=p.classId JOIN academic_sessions a ON a.id=p.sessionId
    WHERE p.id=? AND t.teacherId=? AND a.active=1 AND ? BETWEEN a.startDate AND a.endDate`,
    )
    .get(id, teacherId, date)
  assert(
    date >= today() && p && p.day === dayNumber(date),
    'Choose an upcoming date for a period taught by this teacher in the active session.',
  )
  return p
}
function available(db, row, substituteId) {
  assert(
    row.teacherId !== substituteId &&
      db.prepare("SELECT 1 FROM users WHERE role='teacher' AND id=?").get(substituteId),
    'Choose a different teacher.',
  )
  const busy = db
    .prepare(
      `
    SELECT 1 FROM periods p JOIN teacher_subjects t ON t.subjectId=p.subjectId
    WHERE p.sessionId=? AND t.teacherId=? AND p.day=? AND p.startTime<? AND p.endTime>?
    UNION ALL SELECT 1 FROM cover_requests WHERE date=? AND substituteId=? AND startTime<? AND endTime>? AND status IN ('Offered','Accepted') AND id<>?
    UNION ALL SELECT 1 FROM leave_requests WHERE teacherId=? AND status='approved' AND ? BETWEEN startDate AND endDate
  `,
    )
    .get(
      row.sessionId,
      substituteId,
      dayNumber(row.date),
      row.endTime,
      row.startTime,
      row.date,
      substituteId,
      row.endTime,
      row.startTime,
      row.id,
      substituteId,
      row.date,
    )
  assert(!busy, 'This teacher has a lesson, another assignment or approved leave at that time.', 409)
}
function substitute(db, user, method, id, input) {
  const admin = user.role === 'admin'
  if (method === 'POST' && !id) {
    const teacherId = admin ? field(input.teacherId, 'Teacher', true) : user.id
    if (!admin && input.teacherId && input.teacherId !== user.id) denied()
    const date = schoolDate(input.date)
    const p = teacherPeriod(db, field(input.periodId, 'Period', true), teacherId, date)
    const existing = db
      .prepare(
        "SELECT 1 FROM cover_requests WHERE periodId=? AND date=? AND status IN ('Requested','Offered','Accepted')",
      )
      .get(p.id, date)
    assert(!existing, 'A request already exists for this lesson.', 409)
    const note = field(input.note, 'Note', false, 300)
    const key = nextId(db, 'substitute')
    const assigned = admin && input.substituteId ? field(input.substituteId, 'Substitute', true) : null
    if (assigned) available(db, { ...p, id: key, date, teacherId }, assigned)
    db.prepare(
      `INSERT INTO cover_requests(id,teacherId,substituteId,periodId,date,sessionId,startTime,endTime,room,subject,className,note,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      key,
      teacherId,
      assigned,
      p.id,
      date,
      p.sessionId,
      p.startTime,
      p.endTime,
      p.room,
      p.subject,
      p.className,
      note,
      assigned ? 'Offered' : 'Requested',
    )
    return
  }
  assert(method === 'PATCH' && id, 'Invalid substitute action.', 405)
  const row = db.prepare('SELECT * FROM cover_requests WHERE id=?').get(id)
  assert(
    row && (admin || user.id === row.teacherId || user.id === row.substituteId),
    'Request unavailable.',
    404,
  )
  assert(
    row.revision === input.revision && pendingStatuses.includes(row.status) && row.date >= today(),
    'This assignment changed or expired.',
    409,
  )
  const status = input.status
  let target = row.substituteId
  if (status === 'Offered' && admin) {
    target = field(input.substituteId, 'Substitute', true)
    teacherPeriod(db, row.periodId, row.teacherId, row.date)
    available(db, row, target)
  } else if (status === 'Cancelled' && (admin || (row.teacherId === user.id && row.status === 'Requested'))) {
    // Cancel one specific request without altering the recurring timetable.
  } else if (status === 'Declined' && admin && row.status === 'Requested') {
    // Administrator declines the initial request.
  } else if (['Accepted', 'Declined'].includes(status) && row.status === 'Offered' && user.id === target) {
    if (status === 'Accepted') {
      teacherPeriod(db, row.periodId, row.teacherId, row.date)
      available(db, row, target)
    }
  } else denied()
  db.prepare('UPDATE cover_requests SET status=?,substituteId=?,revision=revision+1 WHERE id=?').run(
    status,
    target,
    id,
  )
}
export async function edit(db, user, method, collection, id, input, req) {
  const admin = user.role === 'admin'
  if (collection === 'substitutes' && ['teacher', 'admin'].includes(user.role))
    return transaction(db, () => substitute(db, user, method, id, input))
  assert(method === 'POST' && !id, 'Method not allowed.', 405)
  if (collection === 'generate' && admin) return transaction(db, () => generate(db, input))
  if (collection !== 'checkin') denied()
  const action = input.action
  if (admin)
    return transaction(db, () => {
      if (action === 'open') openCheckin(db, input)
      else if (action === 'close') db.exec('DELETE FROM attendance_window')
      else if (action === 'revoke') {
        const userId = field(input.userId, 'Account', true)
        db.prepare('DELETE FROM attendance_credentials WHERE userId=?').run(userId)
        db.prepare('DELETE FROM attendance_challenges WHERE userId=?').run(userId)
      } else denied()
    })
  if (!['student', 'teacher'].includes(user.role)) denied()
  if (['enroll', 'enrolled', 'verify', 'verified'].includes(action)) return device(db, user, input, req)
  if (action !== 'scan') denied()
  return transaction(db, () => {
    const window = verifyWindow(db, user, input.code)
    assert(window.mode === 'qr', 'Use your passkey for this check-in.', 403)
    record(db, user, window)
  })
}
