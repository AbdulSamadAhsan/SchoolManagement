import { staffCards } from './assistant-staff.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as registry } from './registry.mjs'
import { edit as campus } from './campus.mjs'
import { edit as personnel } from './personnel.mjs'
import { edit as purchasing } from './purchasing.mjs'
import { edit as expenses, checkLedger } from './spending.mjs'
import { edit as control, authorize } from './control.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const password = () => randomBytes(3).toString('hex')
const day = '2024-03-10'
const sessionId = 'ACY-001'
function setup(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: password() },
  })
  t.after(() => db.close())
  editRecord(db, 'PATCH', 'academics', sessionId, { startDate: '2024-01-01', endDate: '2024-12-31' })
  const state = (who) => readState(db, false, who.id)
  for (const name of ['East', 'West'])
    registry(db, admin, 'POST', 'branches', null, { name, classIds: [], teacherIds: [] })
  let count = 0
  function staff(branchId, grants) {
    const name = 'Staff ' + ++count
    control(db, admin, 'POST', 'accessroles', null, { name, grants, branchRequired: true })
    const roleId = state(admin).accessControl.roles.find((r) => r.name === name).id
    control(db, admin, 'POST', 'officers', null, {
      name,
      email: 'staff' + count + '@school.example',
      password: password(),
      enabled: true,
      branchId,
      roleId,
    })
    return { role: 'admin', id: state(admin).accessControl.accounts.find((a) => a.name === name).id }
  }
  function save(who, collection, data, id, method = id ? 'PATCH' : 'POST') {
    data = structuredClone(data)
    authorize(db, who, collection, method, data, id)
    if (collection === 'transactions') checkLedger(db, id, data)
    const handler = { vacancies: campus, applicants: campus, personnel, purchasing, expenses }[collection]
    if (handler) return handler(db, who, method, collection, id, data)
    return editRecord(db, method, collection, id, data)
  }
  return { db, staff, state, save }
}

test('support hires, contracts, attendance and payroll follow their branch without creating users', (t) => {
  const { staff, state, save, db } = setup(t)
  const east = staff('BRN-001', ['recruitment', 'personnel', 'staff', 'payroll', 'salaryReview'])
  const west = staff('BRN-002', ['recruitment', 'personnel', 'staff', 'payroll', 'salaryReview'])
  const accountant = staff('BRN-001', ['finance'])
  const job = { name: 'Reception', type: 'Support', openings: 2, department: 'Office' }
  save(east, 'vacancies', job)
  assert.throws(() => save(west, 'vacancies', { ...job, branchId: 'BRN-001' }), { status: 403 })
  assert.throws(() => save(west, 'applicants', { vacancyId: 'VAC-001' }), { status: 403 })
  const applicant = { name: 'Sami', email: 'receptionist@school.example', vacancyId: 'VAC-001' }
  save(east, 'applicants', applicant)
  const employeeId = 'APL-001'
  const records = [{ teacherId: employeeId, status: 'late', previous: null }]
  const register = { sessionId, date: day, records }
  assert.throws(() => save(admin, 'staffattendance', register), { status: 404 })
  save(east, 'applicants', { stage: 'Hired' }, employeeId)
  const data = state(east)
  assert.equal(data.supportStaff[0].name, 'Sami')
  assert.equal(data.teachers.length, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE email=?').get(applicant.email).n, 0)
  const contract = {
    action: 'contract',
    title: 'Reception',
    employeeId,
    department: 'Office',
    schedule: 'Full time',
    startDate: '2024-02-01',
    endDate: '2024-12-31',
    baseMinor: 10000,
    allowance: 5,
  }
  save(east, 'personnel', contract)
  save(east, 'personnel', {
    action: 'appraisal',
    contractId: 'CON-001',
    date: day,
    rating: 4,
    feedback: 'Good',
    goal: 'Training',
  })
  save(east, 'personnel', {
    action: 'leave',
    contractId: 'CON-001',
    startDate: '2024-05-01',
    endDate: '2024-05-02',
  })
  save(east, 'staffattendance', register)
  assert.throws(() => save(east, 'staffattendance', register), { status: 409 })
  save(east, 'personnel', { action: 'payslip', contractId: 'CON-001', sessionId, month: '2024-03' })
  const slip = state(east).supportPayroll[0]
  assert.equal(slip.baseMinor, 10000)
  assert.equal(state(accountant).supportPayroll.length, 0)
  assert.throws(() => save(west, 'staffattendance', register), { status: 403 })
  assert.throws(() => save(west, 'personnel', contract), { status: 403 })
  assert.throws(() => save(west, 'personnel', { action: 'end', contractId: 'CON-001' }), { status: 403 })
  assert.throws(() => save(west, 'payroll', { sessionId, revision: 1, deductionsMinor: 100 }, slip.id), {
    status: 403,
  })
  save(east, 'payroll', { sessionId, revision: 1, deductionsMinor: 100 }, slip.id)
  save(east, 'payroll', { sessionId, revision: 2, status: 'paid', paidOn: day, reference: 'Check' }, slip.id)
  assert.equal(state(east).supportPayroll[0].attendanceSnapshot.late, 1)
  assert.equal(state(accountant).supportPayroll[0].netMinor, 9900)
  const cards = staffCards(db, admin, { now: new Date(day) })
  assert.match(cards.payroll.summary, /99.00 paid/)
  assert.match(cards.finance.summary, /99.00/)
  assert.equal(state(accountant).supportPayroll[0].baseMinor, undefined)
  assert.equal(state(accountant).personnel, undefined)
  assert.equal(state(accountant).supportAttendance, undefined)
  assert.equal(state(east).personnel.slips[0].paidOn, day)
  assert.throws(() => save(east, 'payroll', { sessionId, revision: 3 }, slip.id, 'DELETE'), { status: 409 })
  const outside = state(west)
  for (const rows of [
    outside.supportStaff,
    outside.supportPayroll,
    outside.supportAttendance,
    outside.applicants,
    outside.vacancies,
    ...Object.values(outside.personnel).filter(Array.isArray),
  ])
    assert.deepEqual(rows, [])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('supplier installments reserve payment during review and follow approval, ledger voiding and branch access', (t) => {
  const { staff, state, save } = setup(t)
  const grants = ['finance', 'expenses', 'approve', 'stores', 'purchasing']
  const east = staff('BRN-001', grants)
  const west = staff('BRN-002', grants)
  const review = staff('BRN-001', ['approve'])
  const savePO = (input) => save(east, 'purchasing', input)
  save(east, 'inventory', { name: 'Tape', location: 'Shop' })
  save(west, 'inventory', { name: 'Tape', location: 'Shop' })
  savePO({ action: 'supplier', name: 'City Supplies', phone: '12345', contact: 'Rami' })
  const order = {
    action: 'order',
    date: day,
    expected: day,
    supplierId: 'SUP-001',
    lines: [{ itemId: 'ITM-001', quantity: 5, unitMinor: 100 }],
  }
  assert.throws(() => savePO({ ...order, lines: [{ ...order.lines[0], itemId: 'ITM-002' }] }), {
    status: 403,
  })
  assert.throws(() => save(west, 'purchasing', order), { status: 403 })
  assert.throws(() => save(west, 'stock', { itemId: 'ITM-001' }), { status: 403 })
  savePO(order)
  const orderId = 'PUR-001'
  savePO({
    action: 'receive',
    orderId,
    revision: 1,
    itemId: 'ITM-001',
    quantity: 5,
    date: day,
    reference: 'Truck',
  })
  savePO({
    action: 'invoice',
    orderId,
    revision: 2,
    date: day,
    dueDate: day,
    reference: 'R01',
    amountMinor: 500,
  })
  const invoice = (who) => state(who).purchasing.invoices[0]
  const pay = {
    action: 'settle',
    orderId,
    invoiceId: 'INV-001',
    mode: 'approval',
    amountMinor: 300,
    sessionId,
    payment: 'First',
    paidOn: day,
    revision: 3,
  }
  assert.throws(() => save(west, 'purchasing', pay), { status: 403 })
  savePO(pay)
  assert.equal(invoice(east).reserved, 300)
  assert.equal(invoice(east).remaining, 200)
  assert.throws(() => savePO({ ...pay, payment: 'Duplicate', revision: 4 }), { status: 409 })
  assert.throws(() => save(east, 'expenses', { action: 'approve' }, 'EXP-001'), { status: 403 })
  assert.throws(() => save(west, 'expenses', { action: 'approve' }, 'EXP-001'), { status: 403 })
  assert.deepEqual(state(west).spending.requests, [])
  save(review, 'expenses', { action: 'approve' }, 'EXP-001')
  assert.equal(invoice(east).paid, 300)
  assert.equal(invoice(east).history[0].transactionId, 'TXN-001')
  assert.equal(state(east).transactions[0].amountMinor, 300)
  assert.deepEqual(state(west).transactions, [])
  assert.throws(() => save(west, 'transactions', { sessionId, revision: 1, voided: true }, 'TXN-001'), {
    status: 403,
  })
  assert.throws(() => savePO({ ...pay, revision: 5, action: 'void' }), { status: 409 })
  savePO({ ...pay, mode: 'expense', revision: 5, amountMinor: 200, payment: 'Final' })
  assert.equal(invoice(east).paidOn, day)
  assert.equal(state(east).transactions.length, 2)
  assert.throws(() => save(east, 'transactions', { sessionId, revision: 1, amountMinor: 1 }, 'TXN-002'), {
    status: 409,
  })
  save(east, 'transactions', { sessionId, revision: 1, voided: true }, 'TXN-002')
  assert.equal(invoice(east).remaining, 200)
  save(east, 'transactions', { sessionId, revision: 1, voided: true }, 'TXN-001')
  assert.equal(invoice(east).remaining, 500)
  savePO({ ...pay, revision: 8 })
  save(review, 'expenses', { action: 'decline', note: 'Incorrect reference' }, 'EXP-002')
  assert.equal(invoice(east).remaining, 500)
  savePO({ ...pay, revision: 10, mode: 'external', amountMinor: 500 })
  assert.equal(invoice(east).remaining, 0)
  assert.equal(state(east).transactions.length, 2)
  const { purchasing, inventory } = state(west)
  assert.equal(inventory.length, 1)
  for (const rows of Object.values(purchasing).filter(Array.isArray)) assert.deepEqual(rows, [])
  save(west, 'purchasing', { action: 'supplier', name: 'City Supplies', phone: '555', contact: 'West' })
  assert.equal(state(west).purchasing.suppliers[0].name, 'City Supplies')
  assert.equal(state(east).purchasing.suppliers[0].contact, 'Rami')
  assert.equal(state(west).inventory[0].name, 'Tape')
  assert.equal(state(east).purchasing.lines[0].name, 'Tape')
  assert.equal(state(west).inventory[0].quantity, 0)
  assert.equal(state(east).inventory[0].quantity, order.lines[0].quantity)
})
