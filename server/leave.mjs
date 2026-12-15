import { schoolDate } from './academics.mjs'
import { nextId, transaction } from './database.mjs'
import { RequestError } from './validation.mjs'

// Leave can span school years. Decisions are kept here independently of the
// attendance register and payroll, which administrators reconcile separately.
// Retain existing teacher records and the LEV sequence across upgrades.
const sources = {
  teacher: { table: 'leave_requests', owner: 'teacherId', index: 'leave_by_teacher' },
  student: { table: 'student_leave_requests', owner: 'studentId', index: 'leave_by_student' },
}
const applicants = Object.values(sources)
export const schema =
  applicants
    .map(
      ({ table, owner, index }) => `
  CREATE TABLE IF NOT EXISTS ${table} (
    id TEXT PRIMARY KEY,
    ${owner} TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK(type IN ('personal','sick','family','other')),
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL CHECK(endDate >= startDate),
    reason TEXT NOT NULL,
    submittedAt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined','cancelled')),
    response TEXT NOT NULL DEFAULT '',
    resolvedAt TEXT,
    CHECK((status = 'pending') = (resolvedAt IS NULL))
  );
  CREATE INDEX IF NOT EXISTS ${index} ON ${table}(${owner}, status, startDate, endDate);
`,
    )
    .join('\n') +
  `
  CREATE TABLE IF NOT EXISTS parent_leave (
    requestId TEXT PRIMARY KEY REFERENCES student_leave_requests(id) ON DELETE CASCADE,
    parentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
  );
`

function markParentRequests(db, rows) {
  const check = db.prepare('SELECT 1 FROM parent_leave WHERE requestId=?')
  for (const record of rows) if (record.studentId && check.get(record.id)) record.viaParent = true
  return rows
}

export function readLeave(db, user) {
  if (user?.role === 'admin') {
    const all = applicants.flatMap(({ table }) => db.prepare(`SELECT * FROM ${table}`).all())
    all.sort(
      (a, b) =>
        Number(b.status === 'pending') - Number(a.status === 'pending') ||
        Number(b.id.slice(4)) - Number(a.id.slice(4)),
    )
    return { leaveRequests: markParentRequests(db, all) }
  }
  if (!Object.hasOwn(sources, user?.role)) return {}
  const { table, owner } = sources[user.role]
  const requests = db.prepare(
    `SELECT * FROM ${table} WHERE ${owner}=? ORDER BY status='pending' DESC,rowid DESC`,
  )
  return { leaveRequests: markParentRequests(db, requests.all(user.id)) }
}

function note(input, label, required) {
  if (input === undefined && !required) return ''
  if (typeof input !== 'string') throw new RequestError('Invalid ' + label.toLowerCase() + '.')
  const text = input.replace(/\r\n?/g, '\n').trim()
  if (required && !text) throw new RequestError(label + ' is required.')
  if (text.length > 1000 || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(text))
    throw new RequestError(label + ' must contain up to 1,000 characters of plain text.')
  return text
}

function apply(db, user, input) {
  const { table, owner } = sources[user.role]
  if (Object.keys(input).some((key) => !['type', 'startDate', 'endDate', 'reason'].includes(key)))
    throw new RequestError('Unexpected leave request fields.')
  if (!['personal', 'sick', 'family', 'other'].includes(input.type))
    throw new RequestError('Choose a leave type.')
  const start = schoolDate(input.startDate, 'Start date')
  const end = schoolDate(input.endDate, 'End date')
  if (end < start) throw new RequestError('The end date cannot precede the start date.')
  const reason = note(input.reason, 'Reason', true)
  const overlap = db
    .prepare(
      `
    SELECT 1 FROM ${table}
    WHERE ${owner}=? AND status IN ('pending','approved') AND startDate<=? AND endDate>=?
  `,
    )
    .get(user.id, end, start)
  if (overlap) throw new RequestError('These dates overlap a pending or approved leave request.', 409)
  const id = nextId(db, 'leave')
  db.prepare(
    `
    INSERT INTO ${table}(id,${owner},type,startDate,endDate,reason,submittedAt)
    VALUES (?,?,?,?,?,?,?)
  `,
  ).run(id, user.id, input.type, start, end, reason, new Date().toISOString())
  return id
}

function resolve(db, user, id, input) {
  const admin = user.role === 'admin'
  const allowed = admin ? ['approved', 'declined'] : ['cancelled']
  if (!allowed.includes(input.status)) throw new RequestError('You cannot make this decision.', 403)
  if (Object.keys(input).some((key) => key !== 'status' && (!admin || key !== 'response')))
    throw new RequestError('Leave details cannot be edited.')
  // Applicants never query another role's records, even with a known request ID.
  const visible = admin ? applicants : [sources[user.role]]
  for (const { table, owner } of visible) {
    const entry = db.prepare(`SELECT ${owner},status FROM ${table} WHERE id=?`).get(id)
    if (!entry || (!admin && entry[owner] !== user.id)) continue
    if (entry.status !== 'pending')
      throw new RequestError('This request is no longer pending. Reload to see its status.', 409)
    const response = admin ? note(input.response, 'Response', false) : ''
    db.prepare(`UPDATE ${table} SET status=?,response=?,resolvedAt=? WHERE id=?`).run(
      input.status,
      response,
      new Date().toISOString(),
      id,
    )
    return
  }
  throw new RequestError('Leave request not found.', 404)
}

export function editLeave(db, user, method, collection, id, input) {
  if (!Object.hasOwn(sources, user?.role) && user?.role !== 'admin')
    throw new RequestError('Access denied.', 403)
  if (collection !== 'leave') throw new RequestError('Unknown endpoint.', 404)
  if (method === 'POST' && !id) {
    if (user.role === 'admin') throw new RequestError('Only teachers and students can apply for leave.', 403)
    return transaction(db, () => apply(db, user, input))
  }
  if (method === 'PATCH' && id)
    return transaction(db, () => {
      if (
        user.role === 'student' &&
        db
          .prepare(
            'SELECT 1 FROM parent_leave p JOIN student_leave_requests l ON p.requestId=l.id WHERE p.requestId=? AND l.studentId=?',
          )
          .get(id, user.id)
      )
        throw new RequestError('Only the parent who applied can withdraw this request.', 403)
      return resolve(db, user, id, input)
    })
  throw new RequestError('Method not allowed.', 405)
}

// Link each parent application to its student request. A parent never sees
// applications placed independently by a student or another guardian.
export function readChildLeave(db, user) {
  if (user.role !== 'parent') throw new RequestError('Parent access required.', 403)
  return db
    .prepare(
      `SELECT l.* FROM student_leave_requests l
    JOIN parent_leave p ON l.id=p.requestId
    JOIN parent_students ps ON ps.studentId=l.studentId AND ps.parentId=p.parentId
    WHERE p.parentId=? ORDER BY l.status='pending' DESC,l.rowid DESC`,
    )
    .all(user.id)
}
export function editChildLeave(db, user, method, id, input) {
  if (user.role !== 'parent') throw new RequestError('Parent access required.', 403)
  return transaction(db, () => {
    if (method === 'POST' && !id) {
      const { studentId, ...values } = input
      if (
        typeof studentId !== 'string' ||
        !db.prepare('SELECT 1 FROM parent_students WHERE parentId=? AND studentId=?').get(user.id, studentId)
      )
        throw new RequestError('Select a linked child.', 403)
      const requestId = apply(db, { role: 'student', id: studentId }, values)
      db.prepare('INSERT INTO parent_leave VALUES (?,?)').run(requestId, user.id)
    } else if (method === 'PATCH' && id) {
      const row = readChildLeave(db, user).find((r) => r.id === id)
      if (!row) throw new RequestError('Leave request not found.', 404)
      resolve(db, { role: 'student', id: row.studentId }, id, input)
    } else throw new RequestError('Method not allowed.', 405)
  })
}
