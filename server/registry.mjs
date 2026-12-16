import { checkSeats } from './enrollment-rules.mjs'
import { feeSettings } from './application-fees.mjs'
import { saveDocument } from './intake.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { schoolDate, schoolSession } from './academics.mjs'
import { nextId, transaction } from './database.mjs'
import { saveApplication } from './enrollment.mjs'
import { accountFields, field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS website (
    id INTEGER PRIMARY KEY CHECK (id=1),
    draft TEXT, publication TEXT, revision INTEGER NOT NULL,
    paused INTEGER NOT NULL CHECK(paused IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS application_limits (
    origin TEXT NOT NULL,
    phoneHash TEXT NOT NULL,
    time INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS applications_time ON application_limits(time);
  CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    address TEXT NOT NULL,
    phone TEXT NOT NULL,
    head TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS branch_classes (
    branchId TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    classId TEXT PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS branch_teachers (
    branchId TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    teacherId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS student_movements (
    id TEXT PRIMARY KEY,
    studentId TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK(kind IN ('transfer','outgoing','withdraw','graduate','rejoin')),
    sessionName TEXT NOT NULL,
    previousClass TEXT,
    nextClass TEXT,
    destination TEXT NOT NULL,
    reason TEXT NOT NULL,
    date TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS movements_student ON student_movements(studentId);
  CREATE TABLE IF NOT EXISTS inactive_students (
    studentId TEXT PRIMARY KEY REFERENCES users(id),
    movementId TEXT NOT NULL REFERENCES student_movements(id)
  );
  CREATE TABLE IF NOT EXISTS alumni (
    id TEXT PRIMARY KEY,
    studentId TEXT REFERENCES users(id),
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT NOT NULL,
    className TEXT NOT NULL,
    year INTEGER NOT NULL,
    occupation TEXT NOT NULL,
    notes TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    UNIQUE(studentId,year)
  );
`
const conflict = (message) => {
  throw new RequestError(message, 409)
}
const today = () => new Date().toISOString().slice(0, 10)
const email = (value) => accountFields({ name: 'Contact', email: value }).email || ''
function site(db) {
  const row = db?.prepare('SELECT * FROM website').get()
  return {
    draft: row?.draft && JSON.parse(row.draft),
    publication: row?.publication && JSON.parse(row.publication),
    paused: Boolean(row?.paused),
    revision: row?.revision || 0,
  }
}

// Publish snapshots of the selected labels. Renaming a class never publishes
// its new name automatically. The public feed contains no directory records.
export function publicSite(db) {
  const { publication, paused } = site(db)
  let content = null
  let available = true
  if (publication) {
    const { sessionId, classes, ...copy } = publication
    const valid = db.prepare('SELECT 1 FROM classes WHERE id=?')
    if (sessionId)
      available = Boolean(db.prepare('SELECT 1 FROM academic_sessions WHERE id=?').get(sessionId))
    content = { ...copy, classes: classes.filter((c) => valid.get(c.id)) }
  }
  // Only public changes should require an in-progress application to reload.
  const { amountMinor, currency } = feeSettings(db)
  const fee = amountMinor ? { amountMinor, currency } : undefined
  const revision =
    content || fee ? parseInt(digest(JSON.stringify(fee ? [content, fee] : content)).slice(0, 12), 16) : 0
  return { content, open: !paused && available, revision, ...(fee && { fee }) }
}

const day = 86400000
const digest = (value) => createHash('sha256').update(value).digest('hex')
function limit(db, req, phone) {
  const now = Date.now()
  const ip =
    (process.env.VERCEL && req?.headers?.['x-vercel-forwarded-for']) || req?.socket?.remoteAddress || 'local'
  const origin = digest('origin-' + ip)
  const contact = digest('phone-' + phone.replace(/\D/g, ''))
  db.prepare('DELETE FROM application_limits WHERE time<?').run(now - day)
  const usage = db
    .prepare(
      `SELECT COUNT(*) AS total,
    SUM(origin=? AND time>=?) AS network, SUM(phoneHash=?) AS contact FROM application_limits`,
    )
    .get(origin, now - 3600000, contact)
  if (usage.network >= 8 || usage.contact >= 4 || usage.total >= 1000)
    throw new RequestError(
      'Too many applications. Please contact the admissions office or try again later.',
      429,
    )
  db.prepare('INSERT INTO application_limits VALUES (?,?,?)').run(origin, contact, now)
}

export function applyPublic(db, input, req, files) {
  const allowed = [
    'name',
    'guardian',
    'phone',
    'guardianEmail',
    'birthDate',
    'notes',
    'classId',
    'consent',
    'document',
    'website',
    'revision',
  ]
  if (Object.keys(input).some((key) => !allowed.includes(key)) || input.website || input.consent !== true)
    throw new RequestError('Please complete the application form and confirm consent.')
  return transaction(db, () => {
    const { content, open, revision, fee } = publicSite(db)
    if (!open) conflict('Applications are closed. Contact the school for assistance.')
    if (input.revision !== revision)
      conflict('Application options changed. Reload the application and review the details.')
    const classId = field(input.classId, 'Class')
    if (classId && !content?.classes.some((c) => c.id === classId))
      throw new RequestError('Choose an available class.')
    const guardian = field(input.guardian, 'Parent or guardian', true)
    const guardianEmail = email(input.guardianEmail)
    const birthDate = schoolDate(input.birthDate, 'Date of birth')
    const phone = field(input.phone, 'Contact number', true, 30)
    limit(db, req, phone)
    const sessionId =
      site(db).publication?.sessionId ||
      db.prepare('SELECT id FROM academic_sessions WHERE active=1').get().id
    const now = new Date().toISOString()
    // Guardian contact is never checked against or provisioned as a student login.
    const receipt = 'WEB-' + randomBytes(7).toString('hex').toUpperCase()
    let record
    try {
      record = saveApplication(
        db,
        null,
        { sessionId, classId, name: input.name, guardian, birthDate, phone, notes: input.notes },
        now,
      )
    } catch (error) {
      if (error.status === 409) conflict('Please contact the school to check your application details.')
      throw error
    }
    db.prepare('INSERT INTO web_applications VALUES (?,?,?)').run(record.id, receipt, guardianEmail)
    if (fee)
      db.prepare(
        "INSERT INTO application_payments(admissionId,amountMinor,currency,status) VALUES (?,?,?,'Due')",
      ).run(record.id, fee.amountMinor, fee.currency)
    if (input.document != null) saveDocument(db, record.id, input.document, files)
    db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('student',?,?,?)").run(
      record.name,
      'applied for admission online',
      now,
    )
    return { receipt }
  })
}

function paragraph(value, label, required = false) {
  if (value == null) value = ''
  if (typeof value !== 'string') throw new RequestError('Invalid text.')
  const text = value.trim().replace(/\r\n?/g, '\n')
  field(text.replaceAll('\n', ' '), label, required, 1800)
  return text
}

function ids(values, label) {
  if (!Array.isArray(values)) throw new RequestError('Choose ' + label + '.')
  const list = values.map((id) => field(id, label, true))
  if (new Set(list).size !== list.length) throw new RequestError('Remove duplicate ' + label + '.')
  return list
}

function updateSite(db, input) {
  let { revision, draft, publication, paused } = site(db)
  if (input.revision !== revision) conflict('Website settings changed. Reload to review them.')
  const { action } = input
  if (action === 'pause') paused = true
  else if (action === 'resume') paused = false
  else if (action === 'unpublish') publication = null
  else if (['draft', 'publish'].includes(action)) {
    const sections = input.sections
    if (!Array.isArray(sections) || sections.length > 8) throw new RequestError('Use up to eight sections.')
    const sessionId = field(input.sessionId, 'Intake session')
    if (sessionId) schoolSession(db, sessionId)
    draft = {
      title: field(input.title, 'Headline', true, 100),
      intro: paragraph(input.intro, 'Introduction', true),
      address: field(input.address, 'Address', false, 250),
      phone: field(input.phone, 'Contact number', false, 40),
      email: email(input.email),
      instructions: paragraph(input.instructions, 'Instructions'),
      sections: sections.map((s) => ({
        heading: field(s?.heading, 'Section heading', true, 90),
        body: paragraph(s?.body, 'Body', true),
      })),
      classIds: ids(input.classIds, 'classes'),
      sessionId,
    }
    const classes = draft.classIds.map((id) => classFor(db, id))
    if (action === 'publish') {
      const { classIds, ...copy } = draft
      publication = { ...copy, classes, publishedAt: new Date().toISOString() }
    }
  } else throw new RequestError('Choose a website action.')
  db.prepare('INSERT OR REPLACE INTO website VALUES(1,?,?,?,?)').run(
    JSON.stringify(draft || null),
    JSON.stringify(publication || null),
    revision + 1,
    Number(paused),
  )
}

function classFor(db, id) {
  const row = db.prepare('SELECT id,name FROM classes WHERE id=?').get(field(id, 'Class', true))
  if (!row) throw new RequestError('Class unavailable.', 404)
  return row
}

function branch(db, method, id, input) {
  const row = id && db.prepare('SELECT * FROM branches WHERE id=?').get(id)
  if (id && !row) throw new RequestError('Branch unavailable.', 404)
  if (row && row.revision !== input.revision) conflict('Branch assignments changed. Reload and try again.')
  if (method === 'DELETE') {
    if (
      db
        .prepare(
          'SELECT 1 FROM branch_classes WHERE branchId=? UNION SELECT 1 FROM branch_teachers WHERE branchId=?',
        )
        .get(id, id)
    )
      conflict('Release assigned classes and teachers before removing a branch.')
    if (db.prepare('SELECT 1 FROM office_scopes WHERE branchId=?').get(id))
      conflict('Reassign branch staff accounts before removing this branch.')
    if (db.prepare('SELECT 1 FROM branch_records WHERE branchId=?').get(id))
      conflict('Keep this branch for its office records.')
    db.prepare('DELETE FROM branches WHERE id=?').run(id)
    return
  }
  const name = field(input.name, 'Branch name', true)
  const address = field(input.address, 'Address', false, 250)
  const phone = field(input.phone, 'Contact number', false, 40)
  const head = field(input.head, 'Branch head')
  if (db.prepare('SELECT 1 FROM branches WHERE name=? AND id<>?').get(name, id || ''))
    conflict('Branch name is already in use.')
  if (row)
    db.prepare('UPDATE branches SET name=?,address=?,phone=?,head=?,revision=revision+1 WHERE id=?').run(
      name,
      address,
      phone,
      head,
      id,
    )
  else {
    id = nextId(db, 'branch')
    db.prepare('INSERT INTO branches (id,name,address,phone,head) VALUES(?,?,?,?,?)').run(
      id,
      name,
      address,
      phone,
      head,
    )
  }
  for (const [table, key, check, values] of [
    ['branch_classes', 'classId', 'SELECT 1 FROM classes WHERE id=?', input.classIds],
    ['branch_teachers', 'teacherId', "SELECT 1 FROM users WHERE id=? AND role='teacher'", input.teacherIds],
  ]) {
    db.prepare('DELETE FROM ' + table + ' WHERE branchId=?').run(id)
    const assigned = db.prepare('SELECT 1 FROM ' + table + ' WHERE ' + key + '=?')
    const member = db.prepare(check)
    const link = db.prepare('INSERT INTO ' + table + ' VALUES(?,?)')
    for (const target of ids(values || [], key === 'classId' ? 'classes' : 'teachers')) {
      if (!member.get(target)) throw new RequestError('One of the selected records is unavailable.', 404)
      if (assigned.get(target))
        conflict('A selected record belongs to another branch. Release it there first.')
      link.run(id, target)
    }
  }
}

function saveAlumnus(db, id, input) {
  const previous = id && db.prepare('SELECT * FROM alumni WHERE id=?').get(id)
  if (id && !previous) throw new RequestError('Alumni record unavailable.', 404)
  if (previous && input.revision !== previous.revision) conflict('This alumni record has changed.')
  const { name, email, year } = input
  if (!Number.isInteger(year) || year < 1800 || year > new Date().getUTCFullYear())
    throw new RequestError('Enter a valid graduation year.')
  if (previous?.studentId && year !== previous.year)
    throw new RequestError('The recorded graduation year cannot be changed.')
  const person = accountFields({ name, email })
  const fields = [
    person.name,
    person.email,
    field(input.phone, 'Phone', false, 40),
    field(input.className, 'Final class'),
    year,
    field(input.occupation, 'Occupation'),
    field(input.notes, 'Notes', false, 400),
  ]
  if (id)
    db.prepare(
      'UPDATE alumni SET name=?,email=?,phone=?,className=?,year=?,occupation=?,notes=?,revision=revision+1 WHERE id=?',
    ).run(...fields, id)
  else
    db.prepare(
      'INSERT INTO alumni(id,name,email,phone,className,year,occupation,notes) VALUES(?,?,?,?,?,?,?,?)',
    ).run(nextId(db, 'alumnus'), ...fields)
}

function move(db, input) {
  const { kind } = input
  if (!['withdraw', 'outgoing', 'transfer', 'graduate', 'rejoin'].includes(kind))
    throw new RequestError('Choose a transfer action.')
  const studentId = field(input.studentId, 'Student', true)
  const student = db
    .prepare(
      `SELECT u.id,u.name,u.classId,u.email,c.name AS className,i.movementId
    FROM users u LEFT JOIN classes c ON c.id=u.classId LEFT JOIN inactive_students i ON i.studentId=u.id
    WHERE u.id=? AND u.role='student'`,
    )
    .get(studentId)
  if (!student) throw new RequestError('Student not found.', 404)
  const previous = db
    .prepare('SELECT id,date FROM student_movements WHERE studentId=? ORDER BY rowid DESC LIMIT 1')
    .get(studentId)
  if (student.classId !== input.expectedClassId || (previous?.id || null) !== input.previousId)
    conflict('Enrollment changed. Reload to review the current roster.')
  if (Boolean(student.movementId) !== (kind === 'rejoin'))
    conflict('Re-enroll inactive students before making another change.')
  const date = schoolDate(input.date)
  if (date > today() || (previous && date < previous.date))
    throw new RequestError('Choose a date from the last change through today.')
  const reason = field(input.reason, 'Reason', false, 350)
  const destination = kind === 'outgoing' ? field(input.destination, 'Destination school', true) : ''
  const next = kind === 'transfer' || kind === 'rejoin' ? classFor(db, input.classId) : null
  if (next && student.classId !== next.id) checkSeats(db, next.id)
  if (next && student.classId === next.id) throw new RequestError('Choose a different class.')
  const now = new Date().toISOString()
  const session = schoolSession(db, input.sessionId)
  const id = nextId(db, 'movement')
  db.prepare(
    `INSERT INTO student_movements(id,studentId,kind,sessionName,previousClass,nextClass,destination,reason,date,createdAt)
  VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    studentId,
    kind,
    session.name,
    student.className,
    next?.name || null,
    destination,
    reason,
    date,
    now,
  )
  if (!next) {
    db.prepare('INSERT INTO inactive_students VALUES (?,?)').run(studentId, id)
    db.prepare('DELETE FROM sessions WHERE userId=?').run(studentId)
    db.prepare('DELETE FROM riders WHERE studentId=?').run(studentId)
    db.prepare('UPDATE hostel_stays SET departure=? WHERE studentId=? AND departure IS NULL').run(
      now,
      studentId,
    )
    if (kind === 'graduate') {
      const year = Number(date.slice(0, 4))
      if (year < 1800) throw new RequestError('Choose a valid graduation date.')
      if (db.prepare('SELECT 1 FROM alumni WHERE studentId=? AND year=?').get(studentId, year))
        conflict('Graduation is already recorded for this year.')
      db.prepare(
        "INSERT INTO alumni(id,studentId,name,email,phone,className,year,occupation,notes) VALUES(?,?,?,?,'',?,?,'','')",
      ).run(nextId(db, 'alumnus'), studentId, student.name, student.email, student.className || '', year)
    }
  } else if (kind === 'rejoin') db.prepare('DELETE FROM inactive_students WHERE studentId=?').run(studentId)
  db.prepare('UPDATE users SET classId=? WHERE id=?').run(next?.id || null, studentId)
}

export function read(db, user) {
  if (user?.role !== 'admin') return {}
  const classes = db.prepare('SELECT classId FROM branch_classes WHERE branchId=?')
  const teachers = db.prepare('SELECT teacherId FROM branch_teachers WHERE branchId=?')
  return {
    registry: {
      site: site(db),
      branches: db
        .prepare('SELECT * FROM branches ORDER BY name')
        .all()
        .map((b) => ({
          ...b,
          classIds: classes.all(b.id).map((c) => c.classId),
          teacherIds: teachers.all(b.id).map((t) => t.teacherId),
        })),
      inactive: db
        .prepare('SELECT studentId FROM inactive_students')
        .all()
        .map((s) => s.studentId),
      movements: db.prepare('SELECT * FROM student_movements ORDER BY rowid DESC').all(),
      alumni: db.prepare('SELECT * FROM alumni ORDER BY year DESC,name').all(),
    },
  }
}
export function edit(db, user, method, collection, id, input) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (id ? !['PATCH', 'DELETE'].includes(method) : method !== 'POST')
    throw new RequestError('Method not allowed.', 405)
  transaction(db, () => {
    if (collection === 'site' && !id) updateSite(db, input)
    else if (collection === 'transfers' && !id) move(db, input)
    else if (collection === 'branches') branch(db, method, id, input)
    else if (collection === 'alumni' && method === 'DELETE') {
      const removed = db
        .prepare('DELETE FROM alumni WHERE id=? AND studentId IS NULL AND revision=?')
        .run(id, Number.isInteger(input.revision) ? input.revision : 0)
      if (!removed.changes) conflict('Only unchanged, manually added alumni records can be removed.')
    } else if (collection === 'alumni') saveAlumnus(db, id, input)
    else throw new RequestError('Unsupported action.', 405)
  })
}
