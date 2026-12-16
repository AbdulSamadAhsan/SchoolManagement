import { schoolDate, schoolSession } from './academics.mjs'
import { nextId } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS teacher_attendance (
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
    PRIMARY KEY(sessionId, date, teacherId)
  );
  CREATE INDEX IF NOT EXISTS staff_by_teacher ON teacher_attendance(teacherId, sessionId, date);

  CREATE TABLE IF NOT EXISTS payroll (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    month TEXT NOT NULL,
    baseMinor INTEGER NOT NULL CHECK (baseMinor > 0),
    allowancesMinor INTEGER NOT NULL CHECK (allowancesMinor >= 0),
    deductionsMinor INTEGER NOT NULL CHECK (deductionsMinor BETWEEN 0 AND baseMinor + allowancesMinor),
    revision INTEGER NOT NULL DEFAULT 1,
    paidOn TEXT,
    reference TEXT NOT NULL DEFAULT '',
    paidName TEXT,
    attendanceSnapshot TEXT,
    UNIQUE(sessionId, month, teacherId)
  );
  CREATE INDEX IF NOT EXISTS payroll_by_teacher ON payroll(teacherId);
  CREATE TABLE IF NOT EXISTS support_attendance (
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    teacherId TEXT NOT NULL REFERENCES job_applicants(id) ON DELETE RESTRICT,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
    PRIMARY KEY(sessionId, date, teacherId)
  );
  CREATE INDEX IF NOT EXISTS support_by_hire ON support_attendance(teacherId, sessionId, date);

  CREATE TABLE IF NOT EXISTS support_payroll (
    contractId TEXT REFERENCES employee_contracts(id),
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    teacherId TEXT NOT NULL REFERENCES job_applicants(id) ON DELETE RESTRICT,
    month TEXT NOT NULL,
    baseMinor INTEGER NOT NULL CHECK (baseMinor > 0),
    allowancesMinor INTEGER NOT NULL CHECK (allowancesMinor >= 0),
    deductionsMinor INTEGER NOT NULL CHECK (deductionsMinor BETWEEN 0 AND baseMinor + allowancesMinor),
    revision INTEGER NOT NULL DEFAULT 1,
    paidOn TEXT,
    reference TEXT NOT NULL DEFAULT '',
    paidName TEXT,
    attendanceSnapshot TEXT,
    UNIQUE(month, teacherId)
  );
  CREATE INDEX IF NOT EXISTS support_payroll_by_teacher ON support_payroll(teacherId);
  -- Both payroll tables use the same payslip ID sequence. Older payments and
  -- scheduled transfers have no manual method and need no backfill.
  CREATE TABLE IF NOT EXISTS payroll_payment_methods (
    slipId TEXT PRIMARY KEY,
    paymentMethod TEXT NOT NULL CHECK (paymentMethod IN ('cash','bank','cheque','other'))
  );
`

// Support hires retain their applicant ID. Neither salaries nor attendance
// require a teacher profile, login or academic permissions. Keep the existing
// payslip shape to reuse the payroll review and printing components.
function payrollRows(db, table) {
  return db
    .prepare(
      `SELECT p.*, m.paymentMethod,
         p.id IN (SELECT slipId FROM payroll_payouts WHERE status IN ('Scheduled','Review')) AS paymentReserved
       FROM ${table} p
       LEFT JOIN payroll_payment_methods m ON m.slipId=p.id ORDER BY p.month DESC, p.rowid DESC`,
    )
    .all()
    .map(({ attendanceSnapshot, paymentMethod, paymentReserved, ...row }) => ({
      ...row,
      ...(paymentMethod && { paymentMethod }),
      ...(paymentReserved && { paymentReserved: true }),
      status: row.paidOn ? 'paid' : 'pending',
      netMinor: row.baseMinor + row.allowancesMinor - row.deductionsMinor,
      attendanceSnapshot: attendanceSnapshot ? JSON.parse(attendanceSnapshot) : null,
    }))
}

export function read(db) {
  const teacherAttendance = db.prepare('SELECT * FROM teacher_attendance ORDER BY date DESC, teacherId').all()
  const supportStaff = db
    .prepare("SELECT id, name FROM employee_candidates WHERE type='Support' ORDER BY name")
    .all()
  return {
    teacherAttendance: teacherAttendance.map((row) => ({ ...row })),
    payroll: payrollRows(db, 'payroll'),
    supportStaff,
    supportAttendance: db.prepare('SELECT * FROM support_attendance ORDER BY date DESC, teacherId').all(),
    supportPayroll: payrollRows(db, 'support_payroll'),
  }
}

const statuses = new Set(['present', 'absent', 'late', 'excused'])

// A filtered register writes only changed rows. Null explicitly clears a mark.
function register(db, session, input) {
  const date = schoolDate(input.date, 'Attendance date')
  if (date < session.startDate || date > session.endDate) {
    throw new RequestError('Choose a date within the selected academic session.')
  }
  if (!Array.isArray(input.records) || !input.records.length) {
    throw new RequestError('Mark at least one teacher before saving attendance.')
  }
  const teacher = db.prepare(`
    SELECT a.status FROM users u LEFT JOIN teacher_attendance a
    ON a.teacherId=u.id AND a.sessionId=? AND a.date=? WHERE u.id=? AND u.role='teacher'
  `)
  const hire = db.prepare(`
    SELECT a.status FROM employee_candidates u LEFT JOIN support_attendance a
    ON a.teacherId=u.id AND a.sessionId=? AND a.date=? WHERE u.id=? AND u.type='Support'
  `)
  const changes = new Map()
  for (const record of input.records) {
    const teacherId = field(record?.teacherId, 'Teacher', true)
    if (changes.has(teacherId)) throw new RequestError('Each teacher can appear only once per day.')
    if (record.status !== null && !statuses.has(record.status)) {
      throw new RequestError('Choose Present, Absent, Late or Excused.')
    }
    const current = (teacherId.startsWith('APL-') ? hire : teacher).get(session.id, date, teacherId)
    if (!current) throw new RequestError('The selected teacher could not be found.', 404)
    if (record.previous !== undefined && record.previous !== current.status) {
      throw new RequestError('This register has changed. Reload to review it before saving.', 409)
    }
    changes.set(teacherId, record.status)
  }
  const save = db.prepare(`
    INSERT INTO teacher_attendance(sessionId,date,teacherId,status) VALUES (?,?,?,?)
    ON CONFLICT(sessionId,date,teacherId) DO UPDATE SET status=excluded.status
  `)
  const clear = db.prepare('DELETE FROM teacher_attendance WHERE sessionId=? AND date=? AND teacherId=?')
  const clearSupport = db.prepare(
    'DELETE FROM support_attendance WHERE sessionId=? AND date=? AND teacherId=?',
  )
  const markSupport = db.prepare(`
    INSERT INTO support_attendance(sessionId,date,teacherId,status) VALUES (?,?,?,?)
    ON CONFLICT(sessionId,date,teacherId) DO UPDATE SET status=excluded.status
  `)
  for (const [teacherId, status] of changes) {
    if (teacherId.startsWith('APL-')) {
      if (status === null) clearSupport.run(session.id, date, teacherId)
      else markSupport.run(session.id, date, teacherId, status)
      continue
    }
    if (status === null) clear.run(session.id, date, teacherId)
    else save.run(session.id, date, teacherId, status)
  }
  return { name: 'Teacher attendance', action: 'was saved for ' + date }
}

function amount(value, label, min = 0) {
  if (!Number.isSafeInteger(value) || value < min || value > 99999999999) {
    throw new RequestError(label + ' must be between ' + (min / 100).toFixed(2) + ' and 999,999,999.99.')
  }
  return value
}

function amounts({ baseMinor, allowancesMinor = 0, deductionsMinor = 0 }) {
  const base = amount(baseMinor, 'Base salary', 1)
  const allowances = amount(allowancesMinor, 'Allowances')
  const deductions = amount(deductionsMinor, 'Deductions')
  if (deductions > base + allowances) throw new RequestError('Deductions cannot exceed total earnings.')
  return [base, allowances, deductions]
}

function allowOnly(input, fields) {
  if (Object.keys(input).some((key) => !fields.includes(key))) {
    throw new RequestError('These fields cannot be changed on this payslip.')
  }
}

const payFields = ['baseMinor', 'allowancesMinor', 'deductionsMinor']
const revisionFields = ['sessionId', 'revision']

function createSlip(db, session, input) {
  allowOnly(input, ['sessionId', 'month', 'teacherId', ...payFields])
  const teacherId = field(input.teacherId, 'Teacher', true)
  const support = teacherId.startsWith('APL-')
  const teacher = db
    .prepare(
      support
        ? "SELECT name FROM employee_candidates WHERE id=? AND type='Support'"
        : "SELECT name FROM users WHERE id=? AND role='teacher'",
    )
    .get(teacherId)
  if (!teacher) throw new RequestError('The selected teacher could not be found.', 404)
  const month = field(input.month, 'Pay month', true)
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    month < session.startDate.slice(0, 7) ||
    month > session.endDate.slice(0, 7)
  ) {
    throw new RequestError('Choose a pay month within the selected academic session.')
  }
  if (
    db
      .prepare('SELECT 1 FROM payroll WHERE sessionId=? AND month=? AND teacherId=?')
      .get(session.id, month, teacherId)
  ) {
    throw new RequestError('This teacher already has a payslip for this month.', 409)
  }
  const values = amounts(input)
  if (support) {
    if (db.prepare('SELECT 1 FROM support_payroll WHERE month=? AND teacherId=?').get(month, teacherId))
      throw new RequestError('This employee already has a payslip for this month.', 409)
    db.prepare(
      `INSERT INTO support_payroll(id,sessionId,teacherId,month,baseMinor,allowancesMinor,deductionsMinor)
      VALUES (?,?,?,?,?,?,?)`,
    ).run(nextId(db, 'payroll'), session.id, teacherId, month, ...values)
    return { name: teacher.name, action: 'had a support payslip created for ' + month }
  }
  db.prepare(
    `INSERT INTO payroll(id,sessionId,teacherId,month,baseMinor,allowancesMinor,deductionsMinor)
    VALUES (?,?,?,?,?,?,?)`,
  ).run(nextId(db, 'payroll'), session.id, teacherId, month, ...values)
  return { name: teacher.name, action: 'had a payslip created for ' + month }
}

// Payment is a manual confirmation, not a transfer. Preserve the teacher's
// name and attendance at payment even if the live register is corrected.
function recordPayment(db, current, input, table) {
  allowOnly(input, [...revisionFields, 'status', 'paidOn', 'reference', 'paymentMethod'])
  if (input.status !== 'paid') throw new RequestError('Choose Paid to confirm a payment.')
  const paidOn = schoolDate(input.paidOn, 'Payment date')
  const { paymentMethod } = input
  if (paymentMethod !== undefined && !['cash', 'bank', 'cheque', 'other'].includes(paymentMethod))
    throw new RequestError('Choose a valid salary payment method.')
  if (paymentMethod && paidOn > new Date().toISOString().slice(0, 10))
    throw new RequestError('A salary payment date cannot be in the future.')
  const reference = field(
    input.reference,
    'Payment reference',
    paymentMethod === 'bank' || paymentMethod === 'cheque',
  )
  const stats = { present: 0, absent: 0, late: 0, excused: 0 }
  const marks = db
    .prepare(
      `
    SELECT status,COUNT(*) AS total FROM ${table === 'payroll' ? 'teacher_attendance' : 'support_attendance'}
    WHERE teacherId=? AND sessionId=? AND date BETWEEN ? AND ? GROUP BY status
  `,
    )
    .all(current.teacherId, current.sessionId, current.month + '-01', current.month + '-31')
  for (const { status, total } of marks) stats[status] = total
  db.prepare(
    `
    UPDATE ${table} SET paidOn=?,reference=?,paidName=?,attendanceSnapshot=?,revision=revision+1 WHERE id=?
  `,
  ).run(paidOn, reference, current.name, JSON.stringify(stats), current.id)
  if (paymentMethod)
    db.prepare('INSERT INTO payroll_payment_methods(slipId,paymentMethod) VALUES (?,?)').run(
      current.id,
      paymentMethod,
    )
  return { name: current.name, action: 'had a payment recorded for ' + current.month }
}

function changeSlip(db, session, method, id, input) {
  const support = db.prepare('SELECT 1 FROM support_payroll WHERE id=?').get(id)
  const table = support ? 'support_payroll' : 'payroll'
  const current = db
    .prepare(
      `
    SELECT p.*, u.name FROM ${table} p JOIN ${support ? 'job_applicants' : 'users'} u ON p.teacherId=u.id
    WHERE p.id=? AND p.sessionId=?
  `,
    )
    .get(id, session.id)
  if (!current) throw new RequestError('Payslip not found in this academic session.', 404)
  if (current.paidOn) throw new RequestError('Paid payslips cannot be changed or deleted.', 409)
  if (db.prepare("SELECT 1 FROM payroll_payouts WHERE slipId=? AND status IN ('Scheduled','Review')").get(id))
    throw new RequestError(
      'This payslip is reserved for an authorized transfer. Check Payroll transfers.',
      409,
    )
  if (input.revision !== current.revision) {
    throw new RequestError('This payslip has changed. Reload before making changes.', 409)
  }
  if (method === 'DELETE') {
    allowOnly(input, revisionFields)
    db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(id)
    return { name: current.name, action: 'had a pending payslip removed for ' + current.month }
  }
  if (input.status !== undefined) return recordPayment(db, current, input, table)
  allowOnly(input, [...revisionFields, ...payFields])
  if (!payFields.some((key) => Object.hasOwn(input, key)))
    throw new RequestError('Enter the updated salary amounts.')
  const values = amounts({ ...current, ...input })
  db.prepare(
    `UPDATE ${table} SET baseMinor=?,allowancesMinor=?,deductionsMinor=?,revision=revision+1
    WHERE id=?`,
  ).run(...values, id)
  return { name: current.name, action: 'had a payslip updated for ' + current.month }
}

export function edit(db, method, collection, id, input) {
  const session = schoolSession(db, input.sessionId)
  if (collection === 'staffattendance' && method === 'POST' && !id) return register(db, session, input)
  if (collection === 'payroll') {
    if (method === 'POST' && !id) return createSlip(db, session, input)
    if ((method === 'PATCH' || method === 'DELETE') && id) return changeSlip(db, session, method, id, input)
  }
  throw new RequestError('Unsupported staff operation.', 405)
}
