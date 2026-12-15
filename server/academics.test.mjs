import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { schoolDate, schoolSession } from './academics.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function school(t) {
  const admin = { email: 'admin@academy.example', password: randomBytes(3).toString('hex') }
  const db = openDatabase({ dbPath: ':memory:', demo: false, admin })
  t.after(() => db.close())
  const state = (sessionId) => readState(db, false, 'ADM-001', sessionId)
  const write = (method, collection, id, input) => {
    editRecord(db, method, collection, id, input)
    return state(collection === 'fees' || collection === 'payments' ? input.sessionId : undefined)
  }
  return {
    db,
    state,
    add: (collection, input) => write('POST', collection, undefined, input),
    patch: (collection, id, input) => write('PATCH', collection, id, input),
    remove: (collection, id) => write('DELETE', collection, id, {}),
  }
}

const term = { name: 'Autumn', startDate: '2031-08-01', endDate: '2031-12-31' }

test('academic sessions validate calendar dates and always retain one active session', (t) => {
  const { db, state, add, patch, remove } = school(t)
  const [initial] = state().academicSessions
  assert.equal(initial.active, true)
  assert.deepEqual(schoolSession(db, initial.id), initial)
  assert.equal(schoolDate('2028-02-29'), '2028-02-29')
  for (const invalid of ['2029-02-29', '2028-02-30', '2028-00-01', '2028-04-31', '2028-4-1', null, 0]) {
    assert.throws(() => schoolDate(invalid), { status: 400 })
  }
  for (const input of [
    { name: ' ' },
    { startDate: term.endDate },
    { endDate: '2030-03-01' },
    { active: 1 },
  ]) {
    assert.throws(() => add('academics', { ...term, ...input }), { status: 400 })
  }
  assert.throws(() => remove('academics', initial.id), { status: 409 })
  assert.throws(() => patch('academics', initial.id, { active: false }), { status: 409 })
  const created = add('academics', term)
  const [, second] = created.academicSessions
  assert.deepEqual(second, { ...term, id: 'ACY-002', active: false })
  assert.equal(created.activity[0].kind, 'session')
  assert.throws(() => add('academics', { ...term, name: ' autumn ', active: true }), { status: 409 })
  assert.throws(() => patch('academics', second.id, { name: initial.name, active: true }), { status: 409 })
  assert.deepEqual(state(), created)
  const switched = patch('academics', second.id, { active: true })
  assert.deepEqual(
    switched.academicSessions.filter((s) => s.active),
    [{ ...second, active: true }],
  )
  const third = add('academics', {
    name: 'Winter',
    startDate: '2032-01-01',
    endDate: '2032-04-30',
    active: true,
  })
  assert.deepEqual(
    third.academicSessions.map((s) => s.active),
    [false, false, true],
  )
  remove('academics', second.id)
  assert.throws(() => schoolSession(db, second.id), { status: 404 })
})

test('attendance, fees and receipts retain their dates and student across enrollment changes', (t) => {
  const { state, add, patch, remove } = school(t)
  const sessionId = add('academics', term).academicSessions.at(-1).id
  const [group] = add('classes', { name: 'Grade A' }).classes
  const [student] = add('students', { name: 'Jo', classId: group.id }).students
  const studentId = student.id
  const register = { sessionId, date: term.startDate, classId: group.id }
  add('attendance', { ...register, records: [{ studentId, status: 'late' }] })
  assert.throws(() => remove('classes', group.id), { status: 409 })
  assert.throws(() => remove('students', studentId), { status: 409 })
  assert.throws(() => remove('academics', sessionId), { status: 409 })
  assert.throws(() => patch('academics', sessionId, { startDate: '2031-08-02' }), { status: 409 })
  const [fee] = add('fees', {
    sessionId,
    studentId,
    name: 'Tuition',
    amountMinor: 5000,
    dueDate: term.endDate,
  }).fees
  const ledger = add('payments', { sessionId, feeId: fee.id, amountMinor: 1000, date: '2032-01-02' })
  assert.equal(ledger.activity[0].kind, 'fee')
  assert.equal(ledger.fees[0].payments[0].id, 'PAY-001')
  const transferred = patch('students', studentId, { classId: null })
  assert.deepEqual(transferred.fees, [])
  assert.deepEqual(state(sessionId).fees, ledger.fees)
  assert.deepEqual(transferred.attendance, ledger.attendance)
  const cleared = add('attendance', { ...register, records: [{ studentId, status: null }] })
  assert.throws(() => remove('students', studentId), { status: 409 })
  assert.throws(() => remove('academics', sessionId), { status: 409 })
  assert.throws(() => patch('academics', sessionId, { endDate: '2031-12-30' }), { status: 409 })
  assert.deepEqual(state(), cleared)
  patch('academics', sessionId, { startDate: '2031-12-01' })
  remove('classes', group.id)
})

test('periods and exams protect the class and subject link from both directions', (t) => {
  const { state, add, patch, remove } = school(t)
  const sessionId = add('academics', term).academicSessions.at(-1).id
  const classId = add('classes', { name: 'Grade A' }).classes[0].id
  const subjectId = add('subjects', { name: 'Music', classIds: [classId] }).subjects[0].id
  const studentId = add('students', { name: 'Jo', classId }).students[0].id
  const pair = { sessionId, classId, subjectId }
  const checkLinks = () => {
    const before = state()
    assert.throws(() => remove('academics', sessionId), { status: 409 })
    assert.throws(() => remove('classes', classId), { status: 409 })
    assert.throws(() => remove('subjects', subjectId), { status: 409 })
    assert.throws(() => patch('subjects', subjectId, { name: 'Changed', classIds: [] }), { status: 409 })
    assert.throws(() => patch('classes', classId, { subjectIds: [] }), { status: 409 })
    assert.deepEqual(state(), before)
  }
  const timetable = add('periods', { ...pair, day: 1, startTime: '08:30', endTime: '09:30' })
  assert.equal(timetable.activity[0].kind, 'timetable')
  checkLinks()
  remove('periods', timetable.periods[0].id)
  const graded = add('exams', {
    ...pair,
    name: 'Final',
    date: term.endDate,
    time: '10:00',
    totalMarks: 100,
    results: [{ studentId, marks: 0 }],
  })
  assert.equal(graded.activity[0].kind, 'exam')
  checkLinks()
  assert.throws(() => patch('academics', sessionId, { endDate: '2031-12-30' }), { status: 409 })
  assert.throws(() => remove('students', studentId), { status: 409 })
  const transferred = patch('students', studentId, { classId: null })
  assert.deepEqual(transferred.exams, graded.exams)
})
