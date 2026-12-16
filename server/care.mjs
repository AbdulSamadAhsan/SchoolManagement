import { nextId, transaction } from './database.mjs'
import { schoolDate } from './academics.mjs'
import { field, RequestError } from './validation.mjs'
import { checkDelivery, preferences, readAlerts, schema as alerts } from './care-sms.mjs'
export { claimAlerts, deliverAlerts } from './care-sms.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS family_cases(
    id TEXT PRIMARY KEY, authorId TEXT NOT NULL, author TEXT NOT NULL, role TEXT NOT NULL,
    studentId TEXT, studentName TEXT, title TEXT NOT NULL, type TEXT NOT NULL, rating INTEGER,
    status TEXT NOT NULL, updated TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS family_cases_by_author ON family_cases(authorId);
  CREATE TABLE IF NOT EXISTS family_replies(
    caseId TEXT NOT NULL REFERENCES family_cases(id), author TEXT NOT NULL, role TEXT NOT NULL,
    status TEXT NOT NULL, message TEXT NOT NULL, time TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS family_replies_by_case ON family_replies(caseId);
  CREATE TABLE IF NOT EXISTS family_consents(
    id TEXT PRIMARY KEY, parentId TEXT NOT NULL, parentName TEXT NOT NULL, studentId TEXT NOT NULL, studentName TEXT NOT NULL,
    title TEXT NOT NULL, details TEXT NOT NULL, issued TEXT NOT NULL, deadline TEXT NOT NULL,
    decision TEXT, signature TEXT, signed TEXT, cancellation TEXT, cancelled TEXT
  );
  CREATE INDEX IF NOT EXISTS family_consents_by_parent ON family_consents(parentId,studentId);
  CREATE TABLE IF NOT EXISTS family_contacts(
    id TEXT PRIMARY KEY, parentId TEXT NOT NULL, parentName TEXT NOT NULL, studentId TEXT NOT NULL, studentName TEXT NOT NULL,
    name TEXT NOT NULL, relationship TEXT NOT NULL, phone TEXT NOT NULL, status TEXT NOT NULL,
    untilDate TEXT, reviewed TEXT, reviewer TEXT, note TEXT, updated TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS family_contacts_by_parent ON family_contacts(parentId,studentId);
  CREATE TRIGGER IF NOT EXISTS family_unlinked AFTER DELETE ON parent_students BEGIN
    UPDATE family_contacts SET status='Removed',revision=revision+1,updated=datetime('now')
      WHERE parentId=OLD.parentId AND studentId=OLD.studentId AND status<>'Removed';
    UPDATE family_consents SET cancellation='Link removed',cancelled=datetime('now')
      WHERE parentId=OLD.parentId AND studentId=OLD.studentId AND cancellation IS NULL;
  END;
  ${alerts}
`

const now = () => new Date().toISOString()
const today = () => now().slice(0, 10)
const missing = () => {
  throw new RequestError('Record unavailable.', 404)
}
const denied = () => {
  throw new RequestError('Access denied.', 403)
}
const changed = () => {
  throw new RequestError('This record changed. Refresh to review it.', 409)
}

function text(value, label) {
  if (typeof value !== 'string') throw new RequestError(label + ' is required.')
  const clean = value.trim().replace(/\r\n?/g, '\n')
  field(clean.replaceAll('\n', ' '), label, true, 2000)
  return clean
}

function child(db, parentId, studentId) {
  const student = db
    .prepare(
      `
    SELECT u.name FROM users u JOIN parent_students p ON p.studentId=u.id
    WHERE p.parentId=? AND u.role='student' AND u.id=?
  `,
    )
    .get(parentId, field(studentId, 'Student', true))
  if (!student) denied()
  return student.name
}

function readCases(db, user) {
  const scope = 'WHERE ? OR c.authorId=?'
  const args = [Number(user.role === 'admin'), user.id]
  const rows = db
    .prepare('SELECT * FROM family_cases c ' + scope + ' ORDER BY updated DESC,rowid DESC')
    .all(...args)
  const cases = new Map(rows.map((c) => [c.id, { ...c, replies: [] }]))
  for (const { caseId, ...reply } of db
    .prepare(
      'SELECT r.* FROM family_replies r JOIN family_cases c ON c.id=r.caseId ' + scope + ' ORDER BY r.rowid',
    )
    .iterate(...args)) {
    cases.get(caseId).replies.push(reply)
  }
  return [...cases.values()]
}

export function read(db, user) {
  if (!['admin', 'parent', 'student'].includes(user?.role)) return {}
  const concerns = readCases(db, user)
  if (user.role === 'student') return { care: { concerns } }
  const args = [Number(user.role === 'admin'), user.id]
  const scope = `WHERE ? OR (r.parentId=? AND EXISTS (
    SELECT 1 FROM parent_students p WHERE p.parentId=r.parentId AND p.studentId=r.studentId))
    ORDER BY r.rowid DESC`
  const consents = db
    .prepare(
      `
    SELECT r.*,coalesce(cancellation,decision,CASE WHEN deadline<date('now') THEN 'Expired' ELSE 'Pending' END) AS status
    FROM family_consents r ${scope}
  `,
    )
    .all(...args)
  const contacts = db
    .prepare('SELECT r.* FROM family_contacts r ' + scope)
    .all(...args)
    .map((r) =>
      ['Verified', 'Pending'].includes(r.status) && r.untilDate < today() ? { ...r, status: 'Expired' } : r,
    )
  return { care: { concerns, consents, contacts, alerts: readAlerts(db, user) } }
}

function caseEdit(db, user, id, data) {
  const admin = user.role === 'admin'
  const timestamp = now()
  const message = text(data.message, 'Message')
  const author = db.prepare('SELECT name FROM users WHERE id=?').get(user.id).name
  let status = 'Open'
  if (!id) {
    if (admin) denied()
    const { type } = data
    if (type !== 'Complaint' && !(user.role === 'parent' && type === 'Feedback'))
      throw new RequestError('Choose a valid submission type.')
    const rating = type === 'Feedback' ? data.rating : null
    if (type === 'Feedback' && !(Number.isInteger(rating) && rating >= 1 && rating <= 5))
      throw new RequestError('Choose a rating from 1 to 5.')
    const title = field(data.title, 'Subject', true)
    const studentId = user.role === 'student' ? user.id : field(data.studentId, 'Child') || null
    const studentName = user.role === 'student' ? author : studentId ? child(db, user.id, studentId) : null
    id = nextId(db, 'concern')
    db.prepare(
      `
      INSERT INTO family_cases(id,authorId,author,role,studentId,studentName,title,type,rating,status,updated)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `,
    ).run(id, user.id, author, user.role, studentId, studentName, title, type, rating, status, timestamp)
  } else {
    const current = db.prepare('SELECT * FROM family_cases WHERE id=?').get(id)
    if (!current || (!admin && current.authorId !== user.id)) missing()
    if (current.revision !== data.revision) changed()
    if (admin) {
      if (!['In review', 'Resolved'].includes(data.status)) throw new RequestError('Choose a case status.')
      status = data.status
    } else if (data.status !== undefined) denied()
    db.prepare('UPDATE family_cases SET status=?,updated=?,revision=revision+1 WHERE id=?').run(
      status,
      timestamp,
      id,
    )
  }
  db.prepare('INSERT INTO family_replies VALUES (?,?,?,?,?,?)').run(
    id,
    author,
    user.role,
    status,
    message,
    timestamp,
  )
}

function consentEdit(db, user, id, data) {
  const admin = user.role === 'admin'
  if (!id) {
    if (!admin) denied()
    const title = field(data.title, 'Form title', true)
    const details = text(data.details, 'Consent details')
    const deadline = schoolDate(data.deadline, 'Response deadline')
    if (deadline < today()) throw new RequestError('Choose today or a future date.')
    const { target } = data
    if (!['school', 'class', 'student'].includes(target))
      throw new RequestError('Choose who should receive the form.')
    const group = target === 'school' ? null : field(data.targetId, 'Recipient', true)
    const recipients = db
      .prepare(
        `
      SELECT s.id AS studentId,s.name AS student,p.id AS parentId,p.name AS parent FROM parent_students ps
      JOIN users s ON s.id=ps.studentId AND s.role='student'
      JOIN users p ON p.id=ps.parentId AND p.role='parent'
      WHERE ? IS NULL OR ${target === 'class' ? 's.classId' : 's.id'}=?
    `,
      )
      .all(group, group)
    if (!recipients.length) throw new RequestError('Link a parent to at least one selected student first.')
    const duplicate = db.prepare(
      'SELECT 1 FROM family_consents WHERE parentId=? AND studentId=? AND title=? AND deadline=? AND cancellation IS NULL',
    )
    const issue = db.prepare(`
      INSERT INTO family_consents (id,parentId,parentName,studentId,studentName,title,details,issued,deadline)
      VALUES(?,?,?,?,?,?,?,?,?)
    `)
    const timestamp = now()
    let count = 0
    for (const r of recipients) {
      if (duplicate.get(r.parentId, r.studentId, title, deadline)) continue
      issue.run(
        nextId(db, 'consent'),
        r.parentId,
        r.parent,
        r.studentId,
        r.student,
        title,
        details,
        timestamp,
        deadline,
      )
      count++
    }
    if (!count) throw new RequestError('This form was already issued for this deadline.', 409)
    return
  }
  const form = db.prepare('SELECT * FROM family_consents WHERE id=?').get(id)
  if (!form || (!admin && form.parentId !== user.id)) missing()
  if (form.cancellation || (data.previous ?? null) !== form.decision) changed()
  if (admin) {
    if (data.action !== 'cancel') denied()
    db.prepare("UPDATE family_consents SET cancellation='Cancelled',cancelled=? WHERE id=?").run(now(), id)
    return
  }
  child(db, user.id, form.studentId)
  if (data.action === 'withdraw' && form.decision === 'Approved') {
    db.prepare("UPDATE family_consents SET cancellation='Withdrawn',cancelled=? WHERE id=?").run(now(), id)
    return
  }
  if (form.decision || form.deadline < today()) changed()
  if (!['Approved', 'Declined'].includes(data.action))
    throw new RequestError('Choose whether to grant permission.')
  const signature = field(data.signature, 'Signature', true)
  const name = db.prepare('SELECT name FROM users WHERE id=?').get(user.id).name
  if (signature !== name) throw new RequestError('Type your full account name to sign.')
  db.prepare('UPDATE family_consents SET decision=?, signature=?,signed=? WHERE id=?').run(
    data.action,
    signature,
    now(),
    id,
  )
}

function contactEdit(db, user, id, data) {
  const admin = user.role === 'admin'
  const entry = id && db.prepare('SELECT * FROM family_contacts WHERE id=?').get(id)
  if (id && (!entry || (!admin && entry.parentId !== user.id))) missing()
  if (entry && (entry.revision !== data.revision || entry.status === 'Removed')) changed()
  // Contacts stay with the same family, even when the school edits their details.
  const parentId = entry?.parentId ?? (admin ? field(data.parentId, 'Linked parent', true) : user.id)
  const studentId = entry?.studentId ?? field(data.studentId, 'Student', true)
  if (
    (data.parentId !== undefined && data.parentId !== parentId) ||
    (data.studentId !== undefined && data.studentId !== studentId)
  )
    denied()
  const studentName = child(db, parentId, studentId)
  if (data.action === 'remove' && entry && !admin) {
    db.prepare("UPDATE family_contacts SET status='Removed',revision=revision+1,updated=? WHERE id=?").run(
      now(),
      id,
    )
    return
  }
  if (data.action !== undefined) {
    if (!admin || !entry || !['Verified', 'Declined', 'Revoked'].includes(data.action)) denied()
    if (['name', 'phone', 'relationship', 'pickup', 'untilDate'].some((key) => key in data))
      throw new RequestError('Save the contact details before reviewing pickup.')
    if (entry.status !== (data.action === 'Revoked' ? 'Verified' : 'Pending') || entry.untilDate < today())
      changed()
    if (data.action === 'Verified' && data.checked !== true)
      throw new RequestError('Confirm that you verified the pickup authorization.')
    const note = field(data.note, 'Review note', data.action !== 'Verified', 300)
    const name = db.prepare('SELECT name FROM users WHERE id=?').get(user.id).name
    db.prepare(
      `
      UPDATE family_contacts SET status=?,reviewed=?,reviewer=?,note=?,revision=revision+1,updated=? WHERE id=?
    `,
    ).run(data.action, now(), name, note, now(), id)
    return
  }
  if (['status', 'checked', 'reviewed', 'reviewer', 'note'].some((key) => key in data))
    throw new RequestError('Pickup decisions require a separate review.')
  const contact = field(data.name, 'Full name', true)
  const relationship = field(data.relationship, 'Relationship', true, 60)
  const phone = field(data.phone, 'Phone number', true, 32).replace(/[() \-]/g, '')
  if (!/^\+?\d{7,15}$/.test(phone)) throw new RequestError('Enter a valid contact phone number.')
  if (typeof data.pickup !== 'boolean') throw new RequestError('Choose whether to request pickup permission.')
  const untilDate = data.pickup ? schoolDate(data.untilDate, 'Pickup expiry') : null
  if (untilDate && untilDate < today()) throw new RequestError('Pickup expiry cannot be in the past.')
  const values = [contact, relationship, phone, data.pickup ? 'Pending' : 'Emergency only', untilDate, now()]
  if (entry) {
    // Changing any contact details invalidates the previous pickup check.
    db.prepare(
      `
      UPDATE family_contacts SET name=?,relationship=?,phone=?,status=?,untilDate=?,updated=?,reviewed=NULL,
        reviewer=NULL,note=NULL,revision=revision+1 WHERE id=?
    `,
    ).run(...values, id)
  } else {
    const parentName = db.prepare("SELECT name FROM users WHERE id=? AND role='parent'").get(parentId)?.name
    if (!parentName) denied()
    db.prepare(
      `
      INSERT INTO family_contacts (id,parentId,parentName,studentId,studentName,name,relationship,phone,status,untilDate,updated)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `,
    ).run(nextId(db, 'contactperson'), parentId, parentName, studentId, studentName, ...values)
  }
}

export function edit(db, user, method, collection, id, input) {
  if (
    !['admin', 'parent', 'student'].includes(user?.role) ||
    (user.role === 'student' && collection !== 'concerns')
  )
    denied()
  if (method !== (id ? 'PATCH' : 'POST')) throw new RequestError('Method not allowed.', 405)
  if (collection === 'alerts' && !id && input.action === 'check') return checkDelivery(db, user, input.logId)
  transaction(db, () => {
    if (collection === 'concerns') return caseEdit(db, user, id, input)
    if (collection === 'consents') return consentEdit(db, user, id, input)
    if (collection === 'safety') return contactEdit(db, user, id, input)
    if (collection === 'alerts' && !id) return preferences(db, user, input)
    missing()
  })
}
