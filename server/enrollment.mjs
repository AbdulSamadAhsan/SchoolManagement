import {
  schema as rulesSchema,
  checkSeats,
  clearPlacement,
  holdForEnrollment,
  placement,
} from './enrollment-rules.mjs'
import { schema as feeSchema, checkApplicationFee } from './application-fees.mjs'
import { schema as intakeSchema, readDocuments } from './intake.mjs'
import { nextId, transaction } from './database.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { accountFields, field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS admissions (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    classId TEXT REFERENCES classes(id),
    name TEXT COLLATE NOCASE NOT NULL,
    birthDate TEXT,
    guardian TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT COLLATE NOCASE,
    notes TEXT NOT NULL,
    appliedAt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','declined','enrolled')),
    decisionNote TEXT,
    decidedAt TEXT,
    studentId TEXT UNIQUE REFERENCES users(id),
    revision INTEGER NOT NULL DEFAULT 1,
    CHECK ((studentId IS NOT NULL) = (status = 'enrolled'))
  );
  CREATE INDEX IF NOT EXISTS admissions_by_session ON admissions(sessionId, name);
  CREATE TABLE IF NOT EXISTS web_applications (
    admissionId TEXT PRIMARY KEY REFERENCES admissions(id) ON DELETE CASCADE,
    receipt TEXT UNIQUE NOT NULL,
    guardianEmail TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS promotions (
    id TEXT PRIMARY KEY,
    studentId TEXT NOT NULL REFERENCES users(id),
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    fromClassId TEXT NOT NULL,
    fromClassName TEXT NOT NULL,
    toClassId TEXT NOT NULL,
    toClassName TEXT NOT NULL,
    promotedAt TEXT NOT NULL,
    UNIQUE(sessionId, studentId)
  );
  CREATE INDEX IF NOT EXISTS promotions_by_student ON promotions(studentId);
  ${intakeSchema}
  ${rulesSchema}
  ${feeSchema}
`

export function read(db, user) {
  if (user?.role !== 'admin') return {}
  const documents = readDocuments(db)
  return {
    admissions: db
      .prepare(
        'SELECT a.*, w.receipt, w.guardianEmail FROM admissions a LEFT JOIN web_applications w ON w.admissionId=a.id ORDER BY a.rowid DESC',
      )
      .all()
      .map((a) => (documents.has(a.id) ? { ...a, documents: documents.get(a.id) } : a)),
    promotions: db.prepare('SELECT * FROM promotions ORDER BY rowid DESC').all(),
  }
}

function classroom(db, value) {
  const id = field(value, 'Class', true)
  const row = db.prepare('SELECT id,name FROM classes WHERE id=?').get(id)
  if (!row) throw new RequestError('Class not found.', 404)
  return row
}

export function saveApplication(db, current, input, now) {
  const values = { ...current, ...input }
  const { name, email } = accountFields({ name: values.name, email: values.email })
  const sessionId = schoolSession(db, values.sessionId).id
  const classId = field(values.classId, 'Class') ? classroom(db, values.classId).id : null
  const guardian = field(values.guardian, 'Guardian')
  const phone = field(values.phone, 'Contact number', true, 30)
  if (!/^\+?[0-9 ()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 6) {
    throw new RequestError('Enter a valid contact number, including at least six digits.')
  }
  const notes = field(values.notes, 'Notes', false, 350)
  const birthDate = field(values.birthDate, 'Date of birth')
    ? schoolDate(values.birthDate, 'Date of birth')
    : null
  if (birthDate && birthDate > now.slice(0, 10))
    throw new RequestError('Date of birth cannot be in the future.')
  if (email && db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) {
    throw new RequestError('That student email is already in the directory.', 409)
  }
  const matches = db
    .prepare('SELECT name,phone,email FROM admissions WHERE sessionId=? AND id<>? AND (name=? OR email=?)')
    .all(sessionId, current?.id || '', name, email)
  if (
    matches.some(
      (row) => (email && row.email === email) || row.phone.replace(/\D/g, '') === phone.replace(/\D/g, ''),
    )
  ) {
    throw new RequestError('This applicant already has an application in this session.', 409)
  }
  const fields = [sessionId, classId, name, birthDate, guardian, phone, email, notes]
  const id = current?.id || nextId(db, 'admission')
  if (current) {
    if ((current.classId !== classId || current.sessionId !== sessionId) && placement(db, current.id))
      throw new RequestError('Release the waiting list entry before changing class or session.', 409)
    db.prepare(
      `UPDATE admissions SET sessionId=?,classId=?,name=?,birthDate=?,guardian=?,phone=?,
      email=?,notes=?,revision=revision+1 WHERE id=?`,
    ).run(...fields, current.id)
  } else {
    db.prepare(
      `INSERT INTO admissions
      (sessionId,classId,name,birthDate,guardian,phone,email,notes,appliedAt,id)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(...fields, now, id)
  }
  return { id, name, action: current ? 'had an application updated' : 'applied for admission' }
}

function admission(db, method, id, input, now) {
  if (method === 'POST' && !id) {
    if (input.action || input.status || input.studentId || input.password) {
      throw new RequestError('Record the application before making a decision.')
    }
    return saveApplication(db, null, input, now)
  }
  if (!id || !['PATCH', 'DELETE'].includes(method)) throw new RequestError('Method not allowed.', 405)
  const current = db.prepare('SELECT * FROM admissions WHERE id=?').get(id)
  if (!current) throw new RequestError('Application not found.', 404)
  if (current.status === 'enrolled') throw new RequestError('This applicant is already enrolled.', 409)
  if (input.revision !== current.revision) {
    throw new RequestError('This application has changed. Reload before continuing.', 409)
  }
  const { name } = current
  if (method === 'PATCH' && current.status === 'declined' && input.action === 'reopen') {
    db.prepare(
      `UPDATE admissions SET status='pending',decisionNote=NULL,decidedAt=NULL,
      revision=revision+1 WHERE id=?`,
    ).run(id)
    return { name, action: 'had an application reopened' }
  }
  if (current.status !== 'pending') throw new RequestError('Reopen this application first.', 409)
  if (method === 'DELETE') {
    if (db.prepare('SELECT 1 FROM intake_documents WHERE admissionId=?').get(id))
      throw new RequestError('Remove the uploaded documents before deleting this application.', 409)
    checkApplicationFee(db, id, 'delete')
    db.prepare('DELETE FROM admissions WHERE id=?').run(id)
    return { name, action: 'had a pending application removed' }
  }
  if (input.action === 'update') return saveApplication(db, current, input, now)
  if (input.action === 'decline') {
    checkApplicationFee(db, id, 'decline')
    clearPlacement(db, id)
    const reason = field(input.decisionNote, 'Reason', true, 350)
    db.prepare(
      `UPDATE admissions SET status='declined',decisionNote=?,decidedAt=?,
      revision=revision+1 WHERE id=?`,
    ).run(reason, now, id)
    return { name, action: 'had an application declined' }
  }
  if (input.action !== 'enroll') throw new RequestError('Choose a valid admission action.')
  if (db.prepare("SELECT 1 FROM intake_documents WHERE admissionId=? AND status<>'verified'").get(id))
    throw new RequestError('Verify or remove the uploaded documents before enrollment.', 409)
  const selected = input.classId === undefined ? current.classId : input.classId
  const target = field(selected, 'Class') ? classroom(db, selected) : null
  checkApplicationFee(db, id, 'enroll')
  holdForEnrollment(db, current, target?.id)
  const { email, password } = accountFields({ name, email: current.email, password: input.password }, {}, db)
  if (email && db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) {
    throw new RequestError('That student email is already in the directory. Edit the application first.', 409)
  }
  const studentId = nextId(db, 'student')
  db.prepare("INSERT INTO users (id,role,name,classId,email,password) VALUES (?,'student',?,?,?,?)").run(
    studentId,
    name,
    target?.id || null,
    email,
    password,
  )
  db.prepare(
    `UPDATE admissions SET status='enrolled',classId=?,studentId=?,decidedAt=?,
    revision=revision+1 WHERE id=?`,
  ).run(target?.id || null, studentId, now, id)
  return { name, action: target ? 'was enrolled in ' + target.name : 'was enrolled as a student' }
}

export function promote(db, input, now) {
  const session = schoolSession(db, input.sessionId)
  const from = classroom(db, input.fromClassId)
  const to = classroom(db, input.toClassId)
  if (from.id === to.id) throw new RequestError('Choose a different destination class.')
  if (!Array.isArray(input.studentIds) || !input.studentIds.length) {
    throw new RequestError('Choose at least one student.')
  }
  const studentIds = input.studentIds.map((id) => field(id, 'Student', true))
  if (new Set(studentIds).size !== studentIds.length) throw new RequestError('Select each student only once.')

  checkSeats(db, to.id, studentIds.length)
  // Preserve the original class names even after a rename. Only the active roster changes.
  const moved = db.prepare('SELECT 1 FROM promotions WHERE sessionId=? AND studentId=?')
  const update = db.prepare("UPDATE users SET classId=? WHERE id=? AND classId=? AND role='student'")
  const record = db.prepare(`INSERT INTO promotions
    (id,studentId,sessionId,fromClassId,fromClassName,toClassId,toClassName,promotedAt)
    VALUES (?,?,?,?,?,?,?,?)`)
  for (const studentId of studentIds) {
    if (moved.get(session.id, studentId)) {
      throw new RequestError(
        'A selected student was already promoted for this session. Reload to check the roster.',
        409,
      )
    }
    if (!update.run(to.id, studentId, from.id).changes) {
      throw new RequestError(
        'A selected student is no longer in this class. Reload to check the roster.',
        409,
      )
    }
    record.run(nextId(db, 'promotion'), studentId, session.id, from.id, from.name, to.id, to.name, now)
  }
  return {
    name: from.name,
    action:
      'promoted ' +
      studentIds.length +
      (studentIds.length === 1 ? ' student' : ' students') +
      ' to ' +
      to.name +
      ' for ' +
      session.name,
  }
}

export function edit(db, user, method, collection, id, input = {}) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (collection !== 'admissions' && collection !== 'promotions')
    throw new RequestError('Unknown endpoint.', 404)
  if (collection === 'promotions' && (method !== 'POST' || id))
    throw new RequestError('Method not allowed.', 405)
  transaction(db, () => {
    const now = new Date().toISOString()
    const { name, action } =
      collection === 'admissions' ? admission(db, method, id, input, now) : promote(db, input, now)
    db.prepare("INSERT INTO activity (kind,name,action,time) VALUES ('student',?,?,?)").run(name, action, now)
  })
}
