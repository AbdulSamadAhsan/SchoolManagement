import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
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
  return { state, edit, a, b, sessionId, other, save, pay, student: students[0], parent: parents[0] }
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
