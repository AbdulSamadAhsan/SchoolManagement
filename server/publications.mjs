import { nextId, transaction } from './database.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { publicBranding } from './settings.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS notices (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    audience TEXT NOT NULL CHECK (audience IN ('all','teacher','student','parent')),
    publishDate TEXT NOT NULL,
    endDate TEXT CHECK (endDate >= publishDate)
  );
  CREATE INDEX IF NOT EXISTS notices_by_date ON notices(publishDate);

  -- These are issued documents. Preserve what was certified through changes
  -- to a recipient's profile, class, employment or academic session.
  CREATE TABLE IF NOT EXISTS certificates (
    id TEXT PRIMARY KEY,
    recipientId TEXT NOT NULL,
    recipient TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student','teacher')),
    className TEXT,
    sessionName TEXT NOT NULL,
    title TEXT NOT NULL,
    statement TEXT NOT NULL,
    signatory TEXT NOT NULL,
    issuedOn TEXT NOT NULL,
    revokedOn TEXT,
    reason TEXT
  );
  CREATE INDEX IF NOT EXISTS certificates_by_recipient ON certificates(recipientId);
  CREATE TABLE IF NOT EXISTS completion_certificates (
    certificateId TEXT PRIMARY KEY REFERENCES certificates(id),
    schoolName TEXT NOT NULL, completedOn TEXT NOT NULL, qualification TEXT NOT NULL
  );
`

const today = () => new Date().toISOString().slice(0, 10)

export function read(db, user) {
  if (!user || !['admin', 'student', 'teacher', 'parent'].includes(user.role)) return {}
  const admin = user.role === 'admin'
  const day = today()
  const notices = db
    .prepare(
      `
    SELECT *, CASE WHEN publishDate > ? THEN 'Scheduled'
      WHEN endDate < ? THEN 'Expired' ELSE 'Published' END AS status
    FROM notices
    WHERE ? OR (audience IN ('all', ?) AND publishDate <= ? AND (endDate IS NULL OR endDate >= ?))
    ORDER BY publishDate DESC, rowid DESC
  `,
    )
    .all(day, day, Number(admin), user.role, day, day)
  const certificates = admin
    ? db.prepare('SELECT * FROM certificates ORDER BY rowid DESC').all()
    : db
        .prepare(
          `
        SELECT * FROM certificates WHERE revokedOn IS NULL AND
          (recipientId=? OR recipientId IN (SELECT studentId FROM parent_students WHERE parentId=?))
        ORDER BY rowid DESC
      `,
        )
        .all(user.id, user.id)
  const details = db.prepare(
    'SELECT schoolName,completedOn,qualification FROM completion_certificates WHERE certificateId=?',
  )
  for (const c of certificates) {
    const completion = details.get(c.id)
    if (completion) c.completion = completion
  }
  return { notices, certificates }
}

function changeNotice(db, method, id, input) {
  const existing = id && db.prepare('SELECT * FROM notices WHERE id=?').get(id)
  if (id && !existing) throw new RequestError('Notice not found.', 404)
  if (method === 'DELETE' && existing) {
    db.prepare('DELETE FROM notices WHERE id=?').run(id)
    return [existing.title, 'was removed from the notice board']
  }

  const data = { publishDate: today(), audience: 'all', ...existing, ...input }
  const title = field(data.title, 'Title', true)
  if (typeof data.message !== 'string') throw new RequestError('Enter a message.')
  const message = data.message.trim().replace(/\r\n?/g, '\n')
  field(message.replaceAll('\n', ' '), 'Message', true, 2400)
  const { audience } = data
  if (!['all', 'teacher', 'student', 'parent'].includes(audience)) {
    throw new RequestError('Choose who can see this notice.')
  }
  const publishDate = schoolDate(data.publishDate, 'Publish date')
  const endDate = data.endDate == null || data.endDate === '' ? null : schoolDate(data.endDate, 'End date')
  if (endDate && endDate < publishDate) throw new RequestError('The end date cannot precede publication.')
  const values = [title, message, audience, publishDate, endDate]
  if (existing) {
    db.prepare('UPDATE notices SET title=?, message=?, audience=?, publishDate=?, endDate=? WHERE id=?').run(
      ...values,
      id,
    )
    return [title, 'was updated on the notice board']
  }
  db.prepare('INSERT INTO notices (id,title,message,audience,publishDate,endDate) VALUES (?,?,?,?,?,?)').run(
    nextId(db, 'notice'),
    ...values,
  )
  return [
    title,
    publishDate > today() ? 'was scheduled for the notice board' : 'was added to the notice board',
  ]
}

function changeCertificate(db, method, id, input) {
  if (method === 'PATCH') {
    if (Object.keys(input).some((key) => key !== 'reason')) {
      throw new RequestError('Issued certificates can only be revoked.')
    }
    const reason = field(input.reason, 'Reason', true, 240)
    const existing = db.prepare('SELECT * FROM certificates WHERE id=?').get(id)
    if (!existing) throw new RequestError('Certificate not found.', 404)
    if (existing.revokedOn) throw new RequestError('This certificate was already revoked.', 409)
    db.prepare('UPDATE certificates SET revokedOn=?, reason=? WHERE id=?').run(today(), reason, id)
    return [id, 'was revoked for ' + existing.recipient]
  }
  if (method !== 'POST') throw new RequestError('Issued certificates cannot be deleted.', 405)

  const person = db
    .prepare(
      `
    SELECT u.id, u.name, u.role, c.name AS className FROM users u
    LEFT JOIN classes c ON c.id=u.classId
    WHERE u.id=? AND u.role IN ('teacher','student')
  `,
    )
    .get(field(input.recipientId, 'Recipient', true))
  if (!person) throw new RequestError('Choose an existing student or teacher.', 404)
  const completion = input.kind === 'completion' || input.title === 'School Completion Certificate'
  const session =
    completion && input.sessionId
      ? schoolSession(db, input.sessionId)
      : db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
  if (!session) throw new RequestError('Activate an academic session to issue certificates.')
  let details
  if (completion) {
    if (person.role !== 'student') throw new RequestError('School completion certificates are for students.')
    const completedOn = schoolDate(input.completedOn, 'Completion date')
    if (completedOn > today() || completedOn < session.startDate || completedOn > session.endDate)
      throw new RequestError(
        'Choose a completion date in the selected academic session, no later than today.',
      )
    const qualification = field(input.qualification, 'Qualification')
    const schoolName =
      publicBranding(db).branding?.name || process.env.VITE_SCHOOL_NAME?.trim() || 'Greenfield Academy'
    const record = db
      .prepare(
        "SELECT previousClass FROM student_movements WHERE studentId=? AND kind='graduate' AND sessionName=? ORDER BY rowid DESC LIMIT 1",
      )
      .get(person.id, session.name)
    person.className =
      field(input.finalClass, 'Final class') ||
      record?.previousClass ||
      (session.active ? person.className : null)
    details = [schoolName, completedOn, qualification]
  }
  const title = completion
    ? 'School Completion Certificate'
    : field(input.title, 'Certificate title', true, 80)
  const statement = field(input.statement, 'Statement', true, 400)
  const signatory = field(input.signatory, 'Signatory', true)
  const number = nextId(db, 'certificate')
  db.prepare(
    `
    INSERT INTO certificates
      (id, recipientId, recipient, role, className, sessionName, title, statement, signatory, issuedOn)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    number,
    person.id,
    person.name,
    person.role,
    person.className,
    session.name,
    title,
    statement,
    signatory,
    today(),
  )
  if (details) db.prepare('INSERT INTO completion_certificates VALUES(?,?,?,?)').run(number, ...details)
  return [number, 'was issued to ' + person.name]
}

export function edit(db, user, method, collection, id, input = {}) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (id ? !['PATCH', 'DELETE'].includes(method) : method !== 'POST') {
    throw new RequestError('Method not allowed.', 405)
  }
  if (!['notices', 'certificates'].includes(collection)) throw new RequestError('Unknown collection.', 404)
  const change = collection === 'notices' ? changeNotice : changeCertificate
  transaction(db, () => {
    const [name, action] = change(db, method, id, input)
    db.prepare("INSERT INTO activity (kind,name,action,time) VALUES ('publication',?,?,?)").run(
      name,
      action,
      new Date().toISOString(),
    )
  })
}
