import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readLearning } from './learning.mjs'
import { read as readFees } from './fees.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  const change = (collection, id, input) => editRecord(db, 'PATCH', collection, id, input)
  const active = db.prepare('SELECT id AS sessionId, startDate AS date FROM academic_sessions').get()
  const previous = { sessionId: 'ACY-002', date: '2020-09-01' }
  add('academics', { name: 'Previous year', startDate: previous.date, endDate: '2021-07-31' })
  for (const name of ['Cedar', 'Maple', 'Spruce', 'Pine']) add('classes', { name })
  add('subjects', { name: 'Math', classIds: ['CLS-001', 'CLS-004'] })
  add('subjects', { name: 'Science', classIds: ['CLS-002', 'CLS-003'] })
  add('subjects', { name: 'Music', classIds: ['CLS-001'] })
  add('subjects', { name: 'Art', classIds: ['CLS-002'] })
  add('students', { name: 'Ava', classId: 'CLS-001' })
  add('students', { name: 'Ben', classId: 'CLS-001' })
  add('students', { name: 'Chen', classId: 'CLS-002' })
  add('students', { name: 'Dee' })
  add('teachers', { name: 'Taylor' })
  add('parents', { name: 'Robin', studentIds: ['STU-001'] })
  const read = (year) => readLearning(db, 'STU-001', year)
  return { db, active, previous, add, change, read }
}

test('student records follow transfers, preserving personal report history without disclosing classmate marks', (t) => {
  const { active, previous, add, change, read } = setup(t)
  function exam(year, classId, subjectId, name, results = [], time = '09:00') {
    add('exams', { ...year, classId, subjectId, name, results, time, totalMarks: 20 })
  }
  const bands = [
    { grade: 'Complete', min: 60 },
    { grade: 'Retry', min: 0 },
  ]
  add('grading', { sessionId: previous.sessionId, bands })
  add('attendance', {
    ...previous,
    classId: 'CLS-001',
    records: [
      { studentId: 'STU-001', status: 'late' },
      { studentId: 'STU-002', status: 'excused' },
    ],
  })
  exam(previous, 'CLS-001', 'SUB-001', 'Test', [
    { studentId: 'STU-001', marks: 0 },
    { studentId: 'STU-002', marks: 19 },
  ])
  exam(previous, 'CLS-001', 'SUB-001', 'Pending', [{ studentId: 'STU-002', marks: 17 }], '11:00')
  exam(active, 'CLS-001', 'SUB-003', 'Former class')
  exam(previous, 'CLS-002', 'SUB-002', 'Unrelated year')
  exam(active, 'CLS-002', 'SUB-002', 'Current', [{ studentId: 'STU-003', marks: 9 }])
  exam(active, 'CLS-004', 'SUB-001', 'Unrelated class')
  for (const [sessionId, classId, subjectId] of [
    [active.sessionId, 'CLS-001', 'SUB-001'],
    [active.sessionId, 'CLS-002', 'SUB-002'],
    [previous.sessionId, 'CLS-002', 'SUB-002'],
  ])
    add('periods', { sessionId, classId, subjectId, day: 1, startTime: '10:00', endTime: '11:00' })
  change('students', 'STU-001', { classId: 'CLS-003' })
  add('attendance', { ...active, classId: 'CLS-003', records: [{ studentId: 'STU-001', status: 'present' }] })
  change('students', 'STU-001', { classId: 'CLS-002' })
  const data = read()
  assert.deepEqual(
    data.sessions.map((s) => s.id),
    [active.sessionId, previous.sessionId],
  )
  assert.deepEqual(
    data.classes.map((c) => c.name),
    ['Cedar', 'Maple', 'Spruce'],
  )
  assert.deepEqual(
    data.subjects.map((s) => [s.name, s.classIds]),
    [
      ['Math', ['CLS-001']],
      ['Science', ['CLS-002']],
      ['Art', ['CLS-002']],
    ],
  )
  assert.deepEqual(data.attendance.map((a) => a.status).sort(), ['late', 'present'])
  assert.ok(data.attendance.every((a) => a.studentId === 'STU-001'))
  assert.deepEqual(
    data.periods.map((p) => [p.classId, p.sessionId]),
    [['CLS-002', active.sessionId]],
  )
  assert.deepEqual(data.exams.map((e) => e.name).sort(), ['Current', 'Pending', 'Test'])
  assert.deepEqual(
    data.exams.flatMap((e) => e.results),
    [{ studentId: 'STU-001', marks: 0 }],
  )
  assert.deepEqual(data.gradingScales.find((g) => g.sessionId === previous.sessionId).bands, bands)
  assert.ok(!JSON.stringify(data).includes('STU-002'))
  change('students', 'STU-001', { classId: null })
  const moved = read()
  assert.deepEqual(moved.periods, [])
  assert.deepEqual(
    moved.exams.map((e) => e.name),
    ['Test', 'Pending'],
  )
  assert.deepEqual(
    moved.subjects.map((s) => s.name),
    ['Math'],
  )
})

test('fee session selects only personal charges, adjustments and payments and leaves the active year intact', (t) => {
  const { db, active, previous, add, change, read } = setup(t)
  for (const { sessionId, date } of [active, previous]) {
    for (const studentId of ['STU-001', 'STU-002']) {
      add('fees', { sessionId, studentId, name: 'Tuition', dueDate: date, amountMinor: 50000 })
    }
  }
  const own = { sessionId: previous.sessionId, feeId: 'FEE-003', date: active.date }
  const other = { ...own, feeId: 'FEE-004' }
  add('adjustments', { ...own, type: 'discount', reason: 'Aid', amountMinor: 5000 })
  add('adjustments', { ...other, type: 'fine', reason: 'Private', amountMinor: 2400 })
  add('payments', { ...own, amountMinor: 9000, reference: 'Correction' })
  change('payments', 'PAY-001', { sessionId: previous.sessionId, voided: true })
  add('payments', { ...own, amountMinor: 12500, reference: 'Personal' })
  add('payments', { ...other, amountMinor: 100, reference: 'Private' })
  const data = read(previous.sessionId)
  assert.equal(data.feeSessionId, previous.sessionId)
  assert.equal(data.fees.length, 1)
  assert.equal(data.fees[0].amountMinor, 45000)
  assert.deepEqual(
    data.fees[0].payments.map((p) => [p.reference, p.voided]),
    [
      ['Personal', false],
      ['Correction', true],
    ],
  )
  assert.deepEqual(
    data.fees,
    readFees(db, previous.sessionId).fees.filter((f) => f.studentId === 'STU-001'),
  )
  assert.ok(!JSON.stringify(data).includes('Private'))
  assert.equal(read().feeSessionId, active.sessionId)
  assert.deepEqual(
    read().fees.map((f) => f.id),
    ['FEE-001'],
  )
  assert.throws(() => read('ACY-999'), { status: 404 })
})

test('transport includes only the student’s own stop, route and driver', (t) => {
  const { db, add, read } = setup(t)
  assert.equal(read().transport, null)
  const vehicle = { name: 'Blue bus', plate: 'SCHOOL-1', driver: 'Morgan' }
  const stop = { name: 'North gate', pickup: '08:00', dropoff: '15:30' }
  add('vehicles', { ...vehicle, phone: '555-1234', capacity: 10 })
  add('routes', { name: 'Park route', vehicleId: 'VEH-001', stops: [stop, { name: 'South gate' }] })
  add('riders', { studentId: 'STU-001', routeId: 'RTE-001', stopId: 'STP-001' })
  add('riders', { studentId: 'STU-002', routeId: 'RTE-001', stopId: 'STP-002' })
  assert.deepEqual(read().transport, {
    route: { id: 'RTE-001', name: 'Park route' },
    stop: { id: 'STP-001', ...stop },
    vehicle: { id: 'VEH-001', ...vehicle },
  })
  editRecord(db, 'DELETE', 'riders', 'STU-001')
  assert.equal(read().transport, null)
})

test('only a student receives the projection and unenrolled students have no unrelated school records', (t) => {
  const { db } = setup(t)
  for (const id of [undefined, null, 'STU-999', 'TCH-001', 'PAR-001', 'ADM-001']) {
    assert.throws(() => readLearning(db, id), { status: 403 })
  }
  const data = readLearning(db, 'STU-004')
  for (const key of ['classes', 'subjects', 'attendance', 'exams', 'periods', 'fees'])
    assert.deepEqual(data[key], [])
  assert.equal(data.transport, null)
})
