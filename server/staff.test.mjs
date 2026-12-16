import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from './database.mjs'
import { edit as campus } from './campus.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function school(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const admin = db.prepare("SELECT id FROM users WHERE role='admin'").get()
  const state = (id = admin.id) => readState(db, false, id)
  const edit = (method, kind, id, data = {}) => editRecord(db, method, kind, id, data)
  const add = (kind, data) => edit('POST', kind, null, data)
  for (const name of ['Alex', 'Riley']) add('teachers', { name })
  add('students', { name: 'Lee' })
  add('parents', { name: 'Kai' })
  const period = { startDate: '2025-03-12', endDate: '2025-06-21' }
  for (const name of ['Spring', 'Evening']) add('academics', { name, ...period })
  const { teachers, students, parents, academicSessions } = state()
  const sessionId = academicSessions.find((s) => s.name === 'Spring').id
  const other = academicSessions.find((s) => s.name === 'Evening').id
  const [a, b] = teachers
  const save = (records, overrides = {}) =>
    add('staffattendance', { sessionId, date: period.startDate, records, ...overrides })
  const pay = (overrides = {}) =>
    add('payroll', { sessionId, teacherId: a.id, month: '2025-03', baseMinor: 10001, ...overrides })
  return { db, state, edit, a, b, sessionId, other, save, pay, student: students[0], parent: parents[0] }
}

test('teacher marks allow partial changes, corrections and clearing without crossing dates or sessions', (t) => {
  const { state, a, b, sessionId, other, save, student, edit } = school(t)
  const one = { teacherId: a.id, status: 'present' }
  const two = { teacherId: b.id, status: 'absent' }
  save([one, two])
  save([{ ...two, status: 'late', previous: 'absent' }])
  save([{ ...one, status: 'excused' }], { date: '2025-06-21' })
  save([{ ...one, status: 'absent' }], { sessionId: other })
  const marks = state().teacherAttendance
  assert.equal(marks.length, 4)
  assert.equal(marks.find((r) => r.sessionId === other).status, 'absent')
  assert.equal(marks.find((r) => r.teacherId === b.id).status, 'late')
  assert.equal(marks.find((r) => r.date === '2025-06-21').status, 'excused')
  assert.equal(
    marks.find((r) => r.sessionId === sessionId && r.date === '2025-03-12' && r.teacherId === a.id).status,
    'present',
  )
  for (const date of ['2025-03-11', '2025-06-22', '2025-04-31', '2025-06', ''])
    assert.throws(() => save([one], { date }), { status: 400 })
  for (const batch of [null, [], [null], [one, one], [one, { ...two, status: 'bad' }], [{ teacherId: a.id }]])
    assert.throws(() => save(batch), { status: 400 })
  assert.throws(
    () =>
      save([
        { ...one, status: null },
        { ...two, previous: 'absent' },
      ]),
    { status: 409 },
  )
  assert.throws(() => save([{ ...one, teacherId: student.id }]), { status: 404 })
  assert.throws(() => edit('DELETE', 'teachers', b.id), { status: 409 })
  assert.throws(() => edit('DELETE', 'academics', sessionId), { status: 409 })
  assert.throws(() => edit('PATCH', 'academics', sessionId, { startDate: '2025-03-13' }), { status: 409 })
  assert.deepEqual(state().teacherAttendance, marks)
  save([{ ...two, status: null, previous: 'late' }])
  assert.equal(state().teacherAttendance.length, 3)
  edit('DELETE', 'teachers', b.id)
})

test('payslips validate amounts and month, reject duplicates, separate sessions and protect related records', (t) => {
  const { state, pay, sessionId, other, student, edit, a } = school(t)
  for (const month of ['2025-02', '2025-07', '2025-03-12', '2025-3', '2025-13', null])
    assert.throws(() => pay({ month }), { status: 400 })
  for (const fields of [
    { baseMinor: 0 },
    { baseMinor: 0.1 },
    { baseMinor: '100' },
    { baseMinor: 100000000000 },
    { deductionsMinor: 10002 },
    { allowancesMinor: -1 },
    { deductionsMinor: null },
    { netMinor: 9999 },
    { status: 'paid' },
    { paidOn: '2025-04-12' },
  ])
    assert.throws(() => pay(fields), { status: 400 })
  assert.throws(() => pay({ teacherId: student.id }), { status: 404 })
  assert.equal(state().payroll.length, 0)
  pay({ allowancesMinor: 300, deductionsMinor: 101 })
  const [slip] = state().payroll
  assert.equal(slip.netMinor, 10200)
  assert.equal(slip.status, 'pending')
  assert.throws(() => pay(), { status: 409 })
  pay({ sessionId: other })
  assert.equal(state().payroll.length, 2)
  assert.throws(() => edit('DELETE', 'teachers', a.id), { status: 409 })
  assert.throws(() => edit('DELETE', 'academics', sessionId), { status: 409 })
  assert.throws(() => edit('PATCH', 'academics', sessionId, { startDate: '2025-04-01' }), { status: 409 })
  edit('PATCH', 'academics', sessionId, { startDate: '2025-03-31' })
  const remove = (values = {}) => edit('DELETE', 'payroll', slip.id, { sessionId, revision: 1, ...values })
  assert.throws(() => remove({ sessionId: other }), { status: 404 })
  assert.throws(() => remove({ revision: 0 }), { status: 409 })
  remove()
  assert.deepEqual(
    state().payroll.map((p) => p.sessionId),
    [other],
  )
  edit('DELETE', 'academics', sessionId)
})

test('manual payment locks the reviewed amounts and captures attendance for the correct teacher, month and session', (t) => {
  const { state, pay, sessionId, other, save, a, b, edit, student, parent } = school(t)
  const late = { teacherId: a.id, status: 'late' }
  save([late, { teacherId: b.id, status: 'excused' }])
  save([{ ...late, status: 'present' }], { date: '2025-03-31' })
  save([late], { date: '2025-04-01' })
  save([late], { sessionId: other })
  pay()
  const [{ id }] = state().payroll
  const change = (fields) => edit('PATCH', 'payroll', id, { sessionId, revision: 1, ...fields })
  const payment = { status: 'paid', paidOn: '2025-07-02', reference: ' Manual 12 ' }
  for (const bad of [
    { ...payment, baseMinor: 999 },
    { ...payment, paidOn: '2025-02-29' },
    { teacherId: b.id },
    { month: '2025-04' },
    { status: 'pending' },
  ])
    assert.throws(() => change(bad), { status: 400 })
  change({ baseMinor: 10203, allowancesMinor: 400, deductionsMinor: 100 })
  assert.equal(state().payroll[0].netMinor, 10503)
  assert.throws(() => change(payment), { status: 409 })
  change({ ...payment, revision: 2 })
  const [paid] = state().payroll
  assert.equal(paid.status, 'paid')
  assert.equal(Object.hasOwn(paid, 'paymentMethod'), false)
  assert.equal(paid.reference, 'Manual 12')
  assert.equal(paid.paidName, a.name)
  assert.equal(paid.netMinor, 10503)
  assert.deepEqual(paid.attendanceSnapshot, { present: 1, absent: 0, late: 1, excused: 0 })
  assert.throws(() => change({ baseMinor: 500, revision: paid.revision }), { status: 409 })
  assert.throws(() => edit('DELETE', 'payroll', id, { sessionId, revision: paid.revision }), { status: 409 })
  save([{ ...late, status: null }])
  edit('PATCH', 'teachers', a.id, { name: 'Alex Renamed' })
  assert.deepEqual(state().payroll[0], paid)
  for (const id of [student.id, parent.id, a.id, null]) {
    const view = state(id)
    assert.equal(view.payroll, undefined)
    assert.equal(view.teacherAttendance, undefined)
  }
})

test('salary payments validate method, date and reference and never create a second ledger expense', (t) => {
  const { state, pay, edit, sessionId } = school(t)
  assert.throws(() => pay({ paymentMethod: 'cash' }), { status: 400 })
  for (const [index, paymentMethod] of ['cash', 'bank', 'cheque', 'other'].entries()) {
    pay({ month: '2025-0' + (3 + index) })
    const [slip] = state().payroll
    const record = (data = {}) =>
      edit('PATCH', 'payroll', slip.id, {
        sessionId,
        revision: slip.revision,
        status: 'paid',
        paidOn: new Date().toISOString().slice(0, 10),
        paymentMethod,
        ...data,
      })
    for (const invalid of [null, '', 'BANK', 'unknown', ['cash']])
      assert.throws(() => record({ paymentMethod: invalid }), { status: 400 })
    assert.throws(() => record({ paidOn: '9999-01-01', reference: 'Payment' }), { status: 400 })
    assert.throws(() => record({ revision: 0, reference: 'Payment' }), { status: 409 })
    const needsReference = paymentMethod === 'bank' || paymentMethod === 'cheque'
    if (needsReference) {
      assert.throws(() => record(), { status: 400 })
      assert.throws(() => record({ reference: '  ' }), { status: 400 })
    }
    assert.deepEqual(state().payroll[0], slip)
    record(needsReference ? { reference: '  TX-' + index + ' ' } : {})
    const [paid] = state().payroll
    assert.equal(paid.paymentMethod, paymentMethod)
    assert.equal(paid.reference, needsReference ? 'TX-' + index : '')
    assert.equal(paid.netMinor, 10001)
    assert.throws(() => record({ revision: paid.revision }), { status: 409 })
    const charge = state().treasury.actuals.find(
      (r) => r.sessionId === sessionId && r.category === 'Salaries',
    )
    assert.equal(charge.actualMinor, (index + 1) * 10001)
    assert.equal(charge.plannedMinor, 0)
  }
})

test('support salary shows transfer reservations and permits manual payment only after cancellation', (t) => {
  const { db, state, pay, sessionId, edit } = school(t)
  const admin = { role: 'admin', id: 'ADM-001' }
  campus(db, admin, 'POST', 'vacancies', null, { name: 'Reception', type: 'Support', openings: 1 })
  campus(db, admin, 'POST', 'applicants', null, {
    vacancyId: 'VAC-001',
    name: 'Sam',
    email: 'reception@school.example',
  })
  campus(db, admin, 'PATCH', 'applicants', 'APL-001', { stage: 'Hired' })
  pay({ teacherId: 'APL-001' })
  const [slip] = state().supportPayroll
  const record = () =>
    edit('PATCH', 'payroll', slip.id, {
      sessionId,
      revision: 1,
      paidOn: '2025-04-01',
      status: 'paid',
      paymentMethod: 'cheque',
      reference: 'CH-1',
    })
  db.prepare(
    `INSERT INTO payroll_payouts
    (id,slipId,teacherId,sessionId,month,amountMinor,revision,mode,currency,fingerprint,requestKey,due,approvedBy,created,status)
    VALUES ('PAYOUT-1',?,'APL-001',?,'2025-03',10001,1,'Live','USD','fixture','test','2025-04-01','ADM-001','2025-03-30','Scheduled')`,
  ).run(slip.id, sessionId)
  for (const status of ['Scheduled', 'Review']) {
    db.prepare('UPDATE payroll_payouts SET status=?').run(status)
    assert.deepEqual(state().supportPayroll[0], { ...slip, paymentReserved: true })
    assert.throws(record, { status: 409 })
  }
  db.exec("UPDATE payroll_payouts SET status='Cancelled'")
  assert.deepEqual(state().supportPayroll[0], slip)
  record()
  const [paid] = state().supportPayroll
  assert.equal(paid.paymentMethod, 'cheque')
  assert.equal(paid.paidName, 'Sam')
  assert.equal(paid.reference, 'CH-1')
  assert.equal(state().payroll.length, 0)
  assert.equal(state().treasury.actuals.find((r) => r.category === 'Salaries').actualMinor, paid.netMinor)
})

test('legacy payslips remain unchanged and new payment details survive a database restart', (t) => {
  const { db, state, pay, sessionId, edit } = school(t)
  pay()
  const payment = { sessionId, status: 'paid', revision: 1, paidOn: '2025-04-01' }
  edit('PATCH', 'payroll', state().payroll[0].id, payment)
  pay({ month: '2025-04' })
  const old = state().payroll
  const folder = mkdtempSync(join(tmpdir(), 'classwell-payroll-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const dbPath = join(folder, 'school.sqlite')
  db.exec('DROP TABLE payroll_payment_methods')
  db.prepare('VACUUM INTO ?').run(dbPath)
  let migrations = 0
  const options = { dbPath, demo: false, onMigrate: () => migrations++ }
  const upgraded = openDatabase(options)
  try {
    assert.deepEqual(readState(upgraded, false, 'ADM-001').payroll, old)
    editRecord(upgraded, 'PATCH', 'payroll', old[0].id, { ...payment, paymentMethod: 'cash' })
  } finally {
    upgraded.close()
  }
  const reopened = openDatabase(options)
  try {
    const [fresh, legacy] = readState(reopened, false, 'ADM-001').payroll
    assert.equal(fresh.paymentMethod, 'cash')
    assert.deepEqual(legacy, old[1])
    assert.equal(migrations, 1)
  } finally {
    reopened.close()
  }
})
