import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { readFamily } from './family.mjs'
import { editRecord } from './records.mjs'

function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (kind, data) => editRecord(db, 'POST', kind, null, data)
  const parent = { id: 'PAR-001', role: 'parent' }
  const read = (id, session) => readFamily(db, parent, id, session)
  const active = db.prepare('SELECT id AS sessionId,startDate AS date FROM academic_sessions').get()
  add('academics', { name: 'Other year', startDate: '2031-01-01', endDate: '2031-12-31' })
  add('classes', { name: 'Grade 1' })
  add('subjects', { name: 'Art', classIds: ['CLS-001'] })
  for (const name of ['Sam', 'Kit', 'Alex']) add('students', { name, classId: 'CLS-001' })
  add('parents', { name: 'Parent', studentIds: ['STU-001', 'STU-002'] })
  add('parents', { name: 'Other parent', studentIds: ['STU-003'] })
  return { db, read, add, active }
}

test('family access follows live parent links and cannot be extended by guessing student or session IDs', (t) => {
  const { db, read } = school(t)
  for (const user of [
    null,
    { role: 'admin' },
    { role: 'teacher' },
    { role: 'student', id: 'STU-001' },
    { role: 'parent', id: 'PAR-002' },
  ]) {
    assert.throws(() => readFamily(db, user, 'STU-001'), { status: 403 })
  }
  assert.equal(read('STU-001').student.name, 'Sam')
  for (const id of ['STU-003', 'STU-999', 'ADM-001', null, {}]) {
    assert.throws(() => read(id, 'ACY-777'), { status: 403 })
  }
  assert.throws(() => read('STU-001', 'ACY-777'), { status: 404 })
  editRecord(db, 'PATCH', 'parents', 'PAR-001', { studentIds: ['STU-002'] })
  assert.throws(() => read('STU-001'), { status: 403 })
  assert.throws(() => read('STU-001', 'ACY-002'), { status: 403 })
  assert.equal(read('STU-002').student.name, 'Kit')
})

test('family responses isolate each child’s attendance, reports, fees by year, receipts and transport', (t) => {
  const { read, add, active } = school(t)
  const studentId = 'STU-001'
  const other = 'STU-002'
  const subject = { ...active, classId: 'CLS-001', subjectId: 'SUB-001' }
  add('attendance', {
    ...subject,
    records: [
      { studentId, status: 'late' },
      { studentId: other, status: 'absent' },
    ],
  })
  add('periods', { ...subject, day: 1, startTime: '10:00', endTime: '11:00' })
  add('exams', {
    ...subject,
    name: 'Final',
    totalMarks: 30,
    time: '10:15',
    results: [
      { studentId, marks: 22 },
      { studentId: other, marks: 7 },
    ],
  })
  const amounts = { name: 'Tuition', amountMinor: 10000, sessionId: 'ACY-002', dueDate: '2031-03-15' }
  add('fees', { studentId, ...amounts })
  add('fees', { studentId: other, ...amounts })
  add('payments', {
    sessionId: 'ACY-002',
    feeId: 'FEE-001',
    amountMinor: 9000,
    date: '2031-02-14',
    reference: 'Own',
  })
  add('payments', {
    sessionId: 'ACY-002',
    feeId: 'FEE-002',
    amountMinor: 1200,
    date: '2031-02-14',
    reference: 'Sibling',
  })
  add('vehicles', { name: 'Bus 1', plate: 'ABC-123', driver: 'Driver', phone: '555-9999', capacity: 15 })
  add('routes', { name: 'North', vehicleId: 'VEH-001', stops: [{ name: 'Station' }, { name: 'Other stop' }] })
  add('riders', { studentId, routeId: 'RTE-001', stopId: 'STP-001' })
  const records = read(studentId)
  assert.equal(records.attendance[0].status, 'late')
  assert.equal(records.periods[0].subjectId, subject.subjectId)
  assert.deepEqual(records.exams[0].results, [{ studentId, marks: 22 }])
  assert.deepEqual(records.fees, [])
  assert.equal(records.transport.stop.name, 'Station')
  assert.equal(read(other).transport, null)
  const otherSession = read(studentId, 'ACY-002')
  assert.equal(otherSession.fees.length, 1)
  assert.equal(otherSession.fees[0].payments[0].reference, 'Own')
  assert.doesNotMatch(JSON.stringify(otherSession), /STU-002|STU-003|Sibling|Other stop|555-9999/)
})
