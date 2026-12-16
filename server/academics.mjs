import { nextId } from './database.mjs'
import { carryOnActivation, checkCarryDates } from './carry.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS academic_sessions (
    id TEXT PRIMARY KEY,
    name TEXT COLLATE NOCASE UNIQUE NOT NULL,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    active INTEGER NOT NULL CHECK (active IN (0,1)),
    CHECK (startDate < endDate)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_session ON academic_sessions(active) WHERE active=1;
`

export function initialize(db) {
  if (db.prepare('SELECT 1 FROM academic_sessions LIMIT 1').get()) return
  const now = new Date()
  const year = now.getFullYear() - (now.getMonth() < 7 ? 1 : 0)
  const name = process.env.VITE_ACADEMIC_YEAR?.trim() || year + ' – ' + (year + 1)
  db.prepare('INSERT INTO academic_sessions (id,name,startDate,endDate,active) VALUES (?,?,?,?,1)').run(
    nextId(db, 'session'),
    name,
    year + '-08-01',
    year + 1 + '-07-31',
  )
}

export function schoolSession(db, id) {
  const key = field(id, 'Academic session', true)
  const session = db.prepare('SELECT * FROM academic_sessions WHERE id=?').get(key)
  if (!session) throw new RequestError('Academic session not found.', 404)
  return { ...session, active: Boolean(session.active) }
}

export function schoolDate(value, label = 'Date') {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000')) {
    const date = new Date(value + 'T00:00:00Z')
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return value
  }
  throw new RequestError(label + ' must be a valid date in YYYY-MM-DD format.')
}

export function read(db) {
  const academicSessions = db
    .prepare('SELECT * FROM academic_sessions ORDER BY rowid')
    .all()
    .map((session) => ({ ...session, active: Boolean(session.active) }))
  return { academicSessions }
}

// Scheduled periods occupy a session but do not have an individual calendar date.
const dependencies = [
  ['fee_carry_links', null, 'carried balances'],
  ['budget_lines', null, 'financial budgets'],
  ['live_lessons', null, 'online classes or recordings'],
  ['discussions', null, 'discussion threads'],
  ['expense_requests', 'date', 'expense requests'],
  ['cover_requests', 'date', 'substitute requests'],
  ['faculty_papers', null, 'question papers'],
  ['faculty_topics', null, 'syllabus topics'],
  ['faculty_recommendations', null, 'progress recommendations'],
  ['admissions', null, 'admissions'],
  ['promotions', null, 'promotions'],
  ['attendance', 'date', 'attendance records'],
  ['period_attendance', 'date', 'period attendance records'],
  ['teacher_attendance', 'date', 'teacher attendance records'],
  ['payroll', 'month', 'payroll records'],
  ['support_attendance', 'date', 'support attendance records'],
  ['support_payroll', 'month', 'support payroll records'],
  ['fees', 'dueDate', 'fee due dates'],
  ['ledger_transactions', 'date', 'income and expense records'],
  ['exams', 'date', 'exams'],
  ['coursework', 'dueDate', 'coursework'],
  ['work_deadlines', 'dueDate', 'individual deadlines'],
  ['quizzes', 'dueDate', 'online quizzes'],
  ['class_updates', 'date', 'class updates'],
  ['calendar_events', 'startDate', 'calendar entries'],
  ['calendar_events', 'endDate', 'calendar entries'],
  ['grading_bands', null, 'custom grades'],
  ['periods', null, 'timetable entries'],
]

function checkUsage(db, id, range) {
  for (const [table, column, label] of dependencies) {
    const select = 'SELECT 1 FROM ' + table + ' WHERE sessionId=?'
    if (!range) {
      if (db.prepare(select + ' LIMIT 1').get(id)) {
        throw new RequestError('This session has ' + label + ' and cannot be deleted.', 409)
      }
    } else if (
      column &&
      db
        .prepare(select + ' AND ' + column + ' NOT BETWEEN ? AND ? LIMIT 1')
        .get(
          id,
          ...[range.startDate, range.endDate].map((date) => (column === 'month' ? date.slice(0, 7) : date)),
        )
    ) {
      throw new RequestError('Session dates must include all existing ' + label + '.', 409)
    }
  }
}

export function edit(db, method, collection, id, input) {
  const current = id && schoolSession(db, id)
  if (method === 'DELETE') {
    if (current.active) throw new RequestError('Activate another session before deleting this one.', 409)
    checkUsage(db, id)
    db.prepare('DELETE FROM academic_sessions WHERE id=?').run(id)
    return { name: current.name, action: 'was removed from academic sessions' }
  }

  const data = { active: false, ...current, ...input }
  const name = field(data.name, 'Session name', true)
  const existing = db.prepare('SELECT id FROM academic_sessions WHERE name=?').get(name)
  if (existing && existing.id !== id)
    throw new RequestError('An academic session with this name already exists.', 409)
  const startDate = schoolDate(data.startDate, 'Start date')
  const endDate = schoolDate(data.endDate, 'End date')
  if (startDate >= endDate) throw new RequestError('Start date must be earlier than end date.')
  if (typeof data.active !== 'boolean') throw new RequestError('Invalid active session setting.')
  if (current?.active && !data.active) {
    throw new RequestError('Activate another session to change the current one.', 409)
  }
  if (current && (startDate > current.startDate || endDate < current.endDate)) {
    checkUsage(db, id, { startDate, endDate })
  }
  if (current && (startDate < current.startDate || endDate > current.endDate))
    checkCarryDates(db, id, startDate, endDate)
  const activating = data.active && !current?.active
  const sessionId = current ? id : nextId(db, 'session')
  if (activating) db.exec('UPDATE academic_sessions SET active=0 WHERE active=1')
  if (current) {
    db.prepare('UPDATE academic_sessions SET name=?,startDate=?,endDate=?,active=? WHERE id=?').run(
      name,
      startDate,
      endDate,
      Number(data.active),
      id,
    )
  } else {
    db.prepare('INSERT INTO academic_sessions (id,name,startDate,endDate,active) VALUES (?,?,?,?,?)').run(
      sessionId,
      name,
      startDate,
      endDate,
      Number(data.active),
    )
  }
  const carried = activating ? carryOnActivation(db, sessionId) : 0
  const action = activating
    ? 'became the active academic session'
    : current
      ? 'was updated'
      : 'was added as an academic session'
  return { name, action: carried ? action + ' · carried forward ' + carried + ' outstanding fees' : action }
}
