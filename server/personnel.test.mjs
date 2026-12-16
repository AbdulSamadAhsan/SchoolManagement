import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { editLeave } from './leave.mjs'
import { edit as campus } from './campus.mjs'
import { readState } from './state.mjs'
import { edit, read } from './personnel.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const teacher = { role: 'teacher', id: 'TCH-001' }
const contract = {
  action: 'contract',
  employeeId: teacher.id,
  title: 'Teacher',
  department: 'Music',
  startDate: '2024-02-01',
  endDate: '2024-06-30',
  baseMinor: 93000,
  allowance: 10,
  schedule: 'Full time',
}
const appraisal = {
  action: 'appraisal',
  contractId: 'CON-001',
  date: '2024-03-01',
  rating: 4,
  feedback: 'Positive',
  goal: 'Leadership',
}
const draft = { action: 'payslip', contractId: 'CON-001', sessionId: 'ACY-001', month: '2024-04' }
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  editRecord(db, 'PATCH', 'academics', 'ACY-001', { startDate: '2024-01-01', endDate: '2024-12-31' })
  editRecord(db, 'POST', 'teachers', null, { name: 'Lara' })
  return {
    db,
    state: () => readState(db, false, admin.id),
    save: (input, user = admin) => edit(db, user, 'POST', 'personnel', null, input),
  }
}

test('teacher contracts clip approved leave, preserve appraisals and create real pending payroll records', (t) => {
  const { db, state, save } = setup(t)
  assert.throws(() => save({ ...contract, employeeId: admin.id }), { status: 404 })
  assert.throws(() => save({ ...contract, allowance: 500 }), { status: 400 })
  save(contract)
  assert.throws(() => editRecord(db, 'DELETE', 'teachers', teacher.id, {}), { status: 409 })
  assert.throws(() => save({ ...contract, startDate: contract.endDate, allowance: 0 }), { status: 409 })
  const id = editLeave(db, teacher, 'POST', 'leave', null, {
    type: 'sick',
    startDate: '2024-01-29',
    endDate: '2024-02-03',
    reason: 'Private reason',
  })
  assert.equal(state().personnel.contracts[0].used, 0)
  editLeave(db, admin, 'PATCH', 'leave', id, { status: 'approved' })
  const personnel = state().personnel
  assert.equal(personnel.contracts[0].used, 3)
  assert(!JSON.stringify(personnel).includes('Private reason'))
  assert.throws(() => save({ ...appraisal, rating: 8 }), { status: 400 })
  save(appraisal)
  assert.throws(() => save(appraisal), { status: 409 })
  assert.equal(state().personnel.appraisals[0].reviewer, 'Administrator')
  assert.throws(() => save({ ...draft, month: '2024-07' }), { status: 400 })
  save({ ...draft, baseMinor: 1234 })
  const [slip] = state().payroll
  assert.equal(slip.baseMinor, contract.baseMinor)
  assert.equal(slip.status, 'pending')
  assert.equal(state().personnel.slips[0].slipId, slip.id)
  assert.throws(() => save(draft), { status: 409 })
  const end = { action: 'end', contractId: draft.contractId, endedOn: '2024-03-31', reason: 'Replacement' }
  assert.throws(() => save(end), { status: 409 })
  editRecord(db, 'DELETE', 'payroll', slip.id, { sessionId: draft.sessionId, revision: slip.revision })
  assert.deepEqual(state().personnel.slips, [])
  save(end)
  assert.throws(() => save(draft), { status: 400 })
  save({ ...contract, startDate: '2024-04-01' })
  assert.equal(state().personnel.contracts.length, 2)
  assert.deepEqual(read(db, teacher), {})
  assert.throws(() => save(contract, teacher), { status: 403 })
})

test('only hired support applicants are eligible for support contracts and manual leave', (t) => {
  const { db, state, save } = setup(t)
  campus(db, admin, 'POST', 'vacancies', null, {
    name: 'Cook',
    department: 'Catering',
    type: 'Support',
    openings: 1,
  })
  campus(db, admin, 'POST', 'applicants', null, {
    vacancyId: 'VAC-001',
    name: 'Jo',
    email: 'jo@example.test',
  })
  const hire = { ...contract, title: 'Cook', employeeId: 'APL-001' }
  assert.throws(() => save(hire), { status: 404 })
  campus(db, admin, 'PATCH', 'applicants', 'APL-001', { stage: 'Hired' })
  assert.equal(state().personnel.candidates.find((c) => c.id === 'APL-001').title, 'Cook')
  save(hire)
  const leave = { action: 'leave', contractId: 'CON-001', startDate: '2024-02-28', endDate: '2024-03-01' }
  save(leave)
  assert.equal(state().personnel.contracts[0].used, 3)
  assert.throws(() => save(leave), { status: 409 })
  save(draft)
  assert.equal(state().supportPayroll[0].teacherId, hire.employeeId)
  assert.equal(state().personnel.slips[0].slipId, state().supportPayroll[0].id)
  assert.equal(state().teachers.length, 1)
})

test('personnel access does not imply payroll access and vice versa', (t) => {
  const { db, save } = setup(t)
  db.exec(`INSERT INTO users(id,role,name) VALUES('OFC-001','admin','HR');
   INSERT INTO access_roles(id,name,grants) VALUES('ACL-001','HR','["personnel"]');
   INSERT INTO office_members(userId,roleId,enabled) VALUES('OFC-001','ACL-001',1);`)
  const person = { id: 'OFC-001', role: 'admin' }
  save(contract, person)
  assert.equal(readState(db, false, person.id).personnel.preparePay, false)
  assert.throws(() => save(draft, person), { status: 403 })
  db.exec(`UPDATE access_roles SET grants='["payroll"]'`)
  assert.deepEqual(read(db, person), {})
  assert.throws(() => save(draft, person), { status: 403 })
  db.exec(`UPDATE access_roles SET grants='["personnel","payroll"]'`)
  save(draft, person)
  assert.equal(readState(db, false, person.id).personnel.slips.length, 1)
})
