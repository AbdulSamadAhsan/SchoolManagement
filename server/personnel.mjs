import { schoolDate, schoolSession } from './academics.mjs'
import { delegation } from './control.mjs'
import { nextId, transaction } from './database.mjs'
import { edit as editPayroll } from './staff.mjs'
import { amount, field, RequestError } from './validation.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS employee_contracts (
   id TEXT PRIMARY KEY,
   teacherId TEXT REFERENCES users(id) ON DELETE RESTRICT,
   applicantId TEXT REFERENCES job_applicants(id) ON DELETE RESTRICT,
   title TEXT NOT NULL, department TEXT NOT NULL,
   schedule TEXT NOT NULL CHECK(schedule IN ('Full time','Part time','Temporary')),
   startDate TEXT NOT NULL, endDate TEXT NOT NULL CHECK(endDate>=startDate),
   baseMinor INTEGER NOT NULL CHECK(baseMinor>0),
   allowance INTEGER NOT NULL CHECK(allowance>=0),
   endedOn TEXT, endReason TEXT,
   CHECK((teacherId IS NULL) != (applicantId IS NULL)),
   CHECK(endedOn BETWEEN startDate AND endDate)
 );
 CREATE INDEX IF NOT EXISTS contracts_for_teacher ON employee_contracts(teacherId);
 CREATE INDEX IF NOT EXISTS contracts_for_hire ON employee_contracts(applicantId);
 CREATE TABLE IF NOT EXISTS employee_appraisals (
   id TEXT PRIMARY KEY, contractId TEXT NOT NULL REFERENCES employee_contracts(id),
   date TEXT NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
   feedback TEXT NOT NULL, goal TEXT NOT NULL, reviewer TEXT NOT NULL,
   UNIQUE(contractId,date)
 );
 CREATE TABLE IF NOT EXISTS support_leave (
   contractId TEXT NOT NULL REFERENCES employee_contracts(id),
   startDate TEXT NOT NULL, endDate TEXT NOT NULL CHECK(endDate>=startDate),
   PRIMARY KEY(contractId,startDate)
 );
 CREATE TABLE IF NOT EXISTS contract_slips (
   slipId TEXT PRIMARY KEY REFERENCES payroll(id) ON DELETE CASCADE,
   contractId TEXT NOT NULL REFERENCES employee_contracts(id)
 );
 CREATE INDEX IF NOT EXISTS slips_for_contract ON contract_slips(contractId);
 CREATE VIEW IF NOT EXISTS employee_candidates AS
   SELECT u.id, u.name, 'Teaching' AS type, v.name AS title, v.department
   FROM users u LEFT JOIN job_applicants a ON a.teacherId=u.id AND a.stage='Hired'
   LEFT JOIN job_vacancies v ON v.id=a.vacancyId WHERE u.role='teacher'
   UNION ALL
   SELECT a.id, a.name, 'Support', v.name, v.department
   FROM job_applicants a JOIN job_vacancies v ON v.id=a.vacancyId
   WHERE a.stage='Hired' AND v.type='Support';
`
function can(db, user, grant) {
  if (user?.role !== 'admin') return false
  const access = delegation(db, user)
  return !access || access.allowed.includes(grant)
}
function conflict(message) {
  throw new RequestError(message, 409)
}

export function read(db, user) {
  if (!can(db, user, 'personnel')) return {}
  const preparePay = can(db, user, 'payroll')
  const candidates = db.prepare('SELECT * FROM employee_candidates ORDER BY name COLLATE NOCASE, id').all()
  // Count calendar days inclusive, clipping approvals that cross contract
  // boundaries. HR sees days used without the applicant's private reasons.
  const contracts = db
    .prepare(
      `
    SELECT c.*, e.name,e.type,e.id AS employeeId,
      CAST(COALESCE((
        SELECT SUM(julianday(min(r.endDate,coalesce(c.endedOn,c.endDate))) -
                   julianday(max(r.startDate,c.startDate))+1)
        FROM leave_requests r WHERE r.teacherId=c.teacherId AND r.status='approved'
        AND r.endDate>=c.startDate AND r.startDate<=coalesce(c.endedOn,c.endDate)
      ),(
        SELECT SUM(julianday(r.endDate)-julianday(r.startDate)+1)
        FROM support_leave r WHERE r.contractId=c.id
      ),0) AS INTEGER) AS used
    FROM employee_contracts c JOIN employee_candidates e ON e.id=coalesce(c.teacherId,c.applicantId)
    ORDER BY c.startDate DESC,c.rowid DESC
  `,
    )
    .all()
  const appraisals = db.prepare('SELECT * FROM employee_appraisals ORDER BY date DESC,rowid DESC').all()
  const leave = db.prepare('SELECT * FROM support_leave ORDER BY startDate DESC').all()
  const slips = preparePay
    ? db
        .prepare(
          `
    SELECT s.contractId,s.slipId,p.month,p.paidOn FROM contract_slips s JOIN payroll p ON p.id=s.slipId
    UNION ALL SELECT contractId,id AS slipId,month,paidOn FROM support_payroll WHERE contractId IS NOT NULL
    ORDER BY month DESC
  `,
        )
        .all()
    : []
  return { personnel: { candidates, contracts, appraisals, leave, preparePay, slips } }
}

function createContract(db, input) {
  const employee = db
    .prepare('SELECT * FROM employee_candidates WHERE id=?')
    .get(field(input.employeeId, 'Employee', true))
  if (!employee) throw new RequestError('Choose a teacher or a hired support applicant.', 404)
  const start = schoolDate(input.startDate, 'Start date')
  const end = schoolDate(input.endDate, 'End date')
  if (start > end) throw new RequestError('End date must be on or after the start date.')
  if (!['Full time', 'Part time', 'Temporary'].includes(input.schedule))
    throw new RequestError('Choose a work schedule.')
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1
  if (!Number.isInteger(input.allowance) || input.allowance < 0 || input.allowance > days)
    throw new RequestError('Enter whole leave days within the contract length.')
  const teaching = employee.type === 'Teaching'
  if (
    db
      .prepare(
        `SELECT 1 FROM employee_contracts WHERE (teacherId=? OR applicantId=?)
    AND startDate<=? AND COALESCE(endedOn,endDate)>=?`,
      )
      .get(employee.id, employee.id, end, start)
  )
    conflict('This employee already has a contract covering those dates.')
  db.prepare(
    `INSERT INTO employee_contracts
     (id,teacherId,applicantId,title,department,schedule,startDate,endDate,baseMinor,allowance)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    nextId(db, 'contract'),
    teaching ? employee.id : null,
    teaching ? null : employee.id,
    field(input.title, 'Job title', true),
    field(input.department, 'Department', true),
    input.schedule,
    start,
    end,
    amount(input.baseMinor),
    input.allowance,
  )
}

function within(contract, date, label) {
  const day = schoolDate(date, label)
  if (day < contract.startDate || day > (contract.endedOn || contract.endDate))
    throw new RequestError(label + ' must fall within the contract.')
  return day
}

function endContract(db, c, input) {
  const date = within(c, input.endedOn, 'Last working day')
  if (c.endedOn || date === c.endDate) conflict('This contract already has its final end date.')
  if (
    db
      .prepare(
        `
    SELECT 1 FROM employee_appraisals WHERE contractId=? AND date>?
    UNION ALL SELECT 1 FROM support_leave WHERE contractId=? AND endDate>?
    UNION ALL SELECT 1 FROM contract_slips s JOIN payroll p ON p.id=s.slipId
      WHERE s.contractId=? AND p.month>? UNION ALL SELECT 1 FROM support_payroll WHERE contractId=? AND month>? LIMIT 1
  `,
      )
      .get(c.id, date, c.id, date, c.id, date.slice(0, 7), c.id, date.slice(0, 7))
  )
    conflict('Keep the last working day after the recorded appraisals, leave and pay months.')
  db.prepare('UPDATE employee_contracts SET endedOn=?,endReason=? WHERE id=?').run(
    date,
    field(input.reason, 'Reason', true, 350),
    c.id,
  )
}

function draftPay(db, c, input) {
  const month = field(input.month, 'Pay month', true)
  const session = schoolSession(db, input.sessionId)
  const start = c.startDate > session.startDate ? c.startDate : session.startDate
  const last = c.endedOn || c.endDate
  const end = last < session.endDate ? last : session.endDate
  if (start > end || month < start.slice(0, 7) || month > end.slice(0, 7))
    throw new RequestError('Choose a session and pay month within the contract.')
  if (db.prepare('SELECT 1 FROM payroll WHERE month=? AND teacherId=?').get(month, c.teacherId))
    conflict('A payslip already exists for this teacher and month.')
  let baseMinor = c.baseMinor
  if (input.prorate === 'calendar') {
    const first = Date.parse(month + '-01T00:00:00Z')
    if (!Number.isFinite(first)) throw new RequestError('Choose a valid pay month.')
    const next = new Date(first)
    next.setUTCMonth(next.getUTCMonth() + 1)
    const worked = Math.min(+next, Date.parse(last) + 86400000) - Math.max(first, Date.parse(c.startDate))
    baseMinor = Math.round((c.baseMinor * worked) / (+next - first))
    if (baseMinor < 1) throw new RequestError('The contract does not cover a payable day in this month.')
  }
  editPayroll(db, 'POST', 'payroll', null, {
    sessionId: session.id,
    month,
    teacherId: c.teacherId || c.applicantId,
    baseMinor,
  })
  if (c.applicantId) {
    db.prepare('UPDATE support_payroll SET contractId=? WHERE teacherId=? AND month=?').run(
      c.id,
      c.applicantId,
      month,
    )
    return
  }
  db.prepare(
    `INSERT INTO contract_slips(slipId,contractId)
    SELECT id,? FROM payroll WHERE sessionId=? AND teacherId=? AND month=?`,
  ).run(c.id, session.id, c.teacherId, month)
}

export function edit(db, user, method, collection, id, input) {
  if (!can(db, user, 'personnel')) throw new RequestError('Personnel access required.', 403)
  if (collection !== 'personnel' || method !== 'POST' || id)
    throw new RequestError('Method not allowed.', 405)
  return transaction(db, () => {
    if (input.action === 'contract') return createContract(db, input)
    const c = db
      .prepare('SELECT * FROM employee_contracts WHERE id=?')
      .get(field(input.contractId, 'Contract', true))
    if (!c) throw new RequestError('Contract not found.', 404)
    if (input.action === 'end') return endContract(db, c, input)
    if (input.action === 'payslip') {
      if (!can(db, user, 'payroll')) throw new RequestError('Payroll preparation access required.', 403)
      return draftPay(db, c, input)
    }
    if (input.action === 'leave') {
      if (c.teacherId) throw new RequestError('Use Leave requests to approve teacher leave.')
      const start = within(c, input.startDate, 'Leave start')
      const end = within(c, input.endDate, 'Leave end')
      if (end < start) throw new RequestError('Leave end must be on or after the start date.')
      if (
        db
          .prepare('SELECT 1 FROM support_leave WHERE contractId=? AND startDate<=? AND endDate>=?')
          .get(c.id, end, start)
      )
        conflict('This leave overlaps a recorded period.')
      db.prepare('INSERT INTO support_leave VALUES(?,?,?)').run(c.id, start, end)
      return
    }
    if (input.action === 'appraisal') {
      const date = within(c, input.date, 'Review date')
      if (date > new Date().toISOString().slice(0, 10))
        throw new RequestError('Enter a completed review date.')
      if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5)
        throw new RequestError('Rate performance from 1 to 5.')
      if (db.prepare('SELECT 1 FROM employee_appraisals WHERE contractId=? AND date=?').get(c.id, date))
        conflict('This employee already has a review on this date.')
      const reviewer = db.prepare('SELECT name FROM users WHERE id=?').get(user.id).name
      db.prepare('INSERT INTO employee_appraisals VALUES(?,?,?,?,?,?,?)').run(
        nextId(db, 'appraisal'),
        c.id,
        date,
        input.rating,
        field(input.feedback, 'Feedback', true, 500),
        field(input.goal, 'Next goal', true, 350),
        reviewer,
      )
      return
    }
    throw new RequestError('Choose a personnel action.')
  })
}
