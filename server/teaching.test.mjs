import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { readFamily } from './family.mjs'
import { readLearning } from './learning.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { editTeaching, readTeaching } from './teaching.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  const change = (collection, id, input) => editRecord(db, 'PATCH', collection, id, input)
  const { id: sessionId, startDate: date, endDate } = db.prepare('SELECT * FROM academic_sessions').get()
  add('academics', { name: 'Other session', startDate: date, endDate })
  add('classes', { name: 'Cedar' })
  add('classes', { name: 'Maple' })
  add('classes', { name: 'Spruce' })
  add('subjects', { name: 'Science', classIds: ['CLS-001', 'CLS-002'] })
  add('subjects', { name: 'Art', classIds: ['CLS-001', 'CLS-003'] })
  add('teachers', { name: 'Taylor', subjectIds: ['SUB-001'] })
  add('teachers', { name: 'Rory', subjectIds: ['SUB-002'] })
  add('teachers', { name: 'Jamie' })
  for (const [name, classId] of [
    ['Ava', 'CLS-001'],
    ['Ben', 'CLS-001'],
    ['Carol', 'CLS-002'],
    ['Drew', 'CLS-003'],
  ]) {
    add('students', { name, classId, email: name + '@example.test' })
  }
  const day = { sessionId, date, classId: 'CLS-001' }
  const lesson = { sessionId, classId: day.classId, subjectId: 'SUB-001' }
  for (const [index, overrides] of [{}, { subjectId: 'SUB-002' }, { sessionId: 'ACY-002' }].entries()) {
    const group = { ...lesson, ...overrides }
    add('periods', { ...group, day: index + 1, startTime: '09:00', endTime: '10:00' })
    add('exams', { ...group, name: 'Test ' + index, date, time: '0' + (index + 1) + ':00', totalMarks: 10 })
  }
  const read = (id = 'TCH-001') => readTeaching(db, id)
  const register = (records, overrides = {}) =>
    editTeaching(db, 'TCH-001', 'POST', 'register', null, { ...day, records, ...overrides })
  const grade = (results, id = 'EXM-001', extra = {}) =>
    editTeaching(db, 'TCH-001', 'PATCH', 'marks', id, { results, ...extra })
  return { db, add, change, read, register, grade, day }
}

test('teaching scope follows live subject links and never returns the full directory or other sessions', (t) => {
  const { db, day, read, add, register, change, grade } = setup(t)
  const present = { studentId: 'STU-001', status: 'present' }
  add('attendance', { ...day, records: [present] })
  add('attendance', { ...day, records: [present], sessionId: 'ACY-002' })
  const data = read()
  assert.equal(data.session.id, day.sessionId)
  assert.deepEqual(data.subjects, [
    { id: 'SUB-001', name: 'Science', code: '', classIds: ['CLS-001', 'CLS-002'] },
  ])
  assert.deepEqual(
    data.classes.map((c) => c.name),
    ['Cedar', 'Maple'],
  )
  assert.deepEqual(
    data.students.map((s) => s.name),
    ['Ava', 'Ben', 'Carol'],
  )
  for (const s of data.students) assert.deepEqual(Object.keys(s).sort(), ['classId', 'id', 'name'])
  assert.deepEqual(data.attendance, [{ ...day, ...present }])
  assert.deepEqual(
    data.periods.map((p) => p.subjectId),
    ['SUB-001'],
  )
  assert.deepEqual(
    data.exams.map((e) => e.id),
    ['EXM-001'],
  )
  assert.deepEqual(
    read('TCH-002').exams.map((e) => e.id),
    ['EXM-002'],
  )
  for (const id of ['ADM-001', 'STU-001', 'TCH-999']) {
    assert.throws(() => read(id), { status: 403 })
    assert.throws(() => editTeaching(db, id, 'POST', 'register', null, { ...day, records: [present] }), {
      status: 403,
    })
  }
  change('teachers', 'TCH-001', { subjectIds: [] })
  assert.deepEqual(read(), read('TCH-003'))
  for (const key of ['subjects', 'classes', 'students', 'attendance', 'lockedDates', 'exams', 'periods'])
    assert.deepEqual(read()[key], [])
  assert.throws(() => register([present]), { status: 403 })
  assert.throws(() => grade([{ studentId: 'STU-001', marks: 6 }]), { status: 403 })
})

test('teachers share the daily register, reject stale or mixed changes and respect transfers', (t) => {
  const { db, day, read, register, change } = setup(t)
  const first = { studentId: 'STU-001', status: 'late', previous: null }
  const second = { studentId: 'STU-002', status: 'absent', previous: null }
  register([first])
  assert.deepEqual(read().attendance, read('TCH-002').attendance)
  assert.equal(read().attendance[0].status, 'late')
  assert.throws(() => register([second, first]), { status: 409 })
  assert.throws(() => register([second, { ...first, studentId: 'STU-003' }]), { status: 403 })
  assert.throws(() => register([first], { sessionId: 'ACY-002' }), { status: 403 })
  assert.throws(() => register([{ ...first, studentId: 'STU-004' }], { classId: 'CLS-003' }), { status: 403 })
  assert.throws(() => register([second], { teacherId: 'TCH-002' }), { status: 400 })
  assert.equal(read().attendance.length, 1)
  register([{ ...first, status: null, previous: 'late' }])
  assert.deepEqual(read().attendance, [])
  register([first])
  change('students', 'STU-001', { classId: 'CLS-002' })
  assert.deepEqual(read().attendance, [])
  assert.deepEqual(read().lockedDates, [{ studentId: 'STU-001', date: day.date }])
  assert.deepEqual(read('TCH-002').lockedDates, [])
  assert.throws(() => register([{ ...first, status: null, previous: 'late' }]), { status: 403 })
  assert.throws(() => register([first], { classId: 'CLS-002' }), { status: 409 })
  assert.equal(db.prepare('SELECT status FROM attendance').get().status, 'late')
  const logs = db.prepare("SELECT action FROM activity WHERE kind='attendance'").all()
  assert.equal(logs.length, 3)
  assert.ok(logs.every((log) => log.action.includes('Taylor')))
})

test('teacher marks preserve zero, validate partial batches and exclude former students', (t) => {
  const { db, grade, change, read } = setup(t)
  const first = { studentId: 'STU-001', marks: 0, previous: null }
  const second = { studentId: 'STU-002', marks: 8.25, previous: null }
  grade([first])
  assert.throws(() => grade([second, first]), { status: 409 })
  assert.throws(() => grade([second, { ...first, marks: 11, previous: 0 }]), { status: 400 })
  assert.throws(() => grade([second, { ...first, studentId: 'STU-003' }]), { status: 403 })
  assert.deepEqual(read().exams[0].results, [{ studentId: 'STU-001', marks: 0 }])
  grade([second])
  grade([{ ...second, marks: null, previous: 8.25 }])
  assert.deepEqual(read().exams[0].results, [{ studentId: 'STU-001', marks: 0 }])
  change('students', 'STU-001', { classId: 'CLS-002' })
  assert.deepEqual(read().exams[0].results, [])
  assert.throws(() => grade([{ ...first, marks: 1, previous: 0 }]), { status: 403 })
  assert.equal(db.prepare('SELECT marks FROM exam_results').get().marks, 0)
})

test('mark permission cannot change scheduling, other subjects, or an inactive session', (t) => {
  const { db, read, grade, change, register } = setup(t)
  const result = { studentId: 'STU-001', marks: 9 }
  const initial = read()
  for (const id of ['EXM-002', 'EXM-003', 'EXM-999'])
    assert.throws(() => grade([result], id), { status: 403 })
  for (const extra of [
    { name: 'Changed' },
    { totalMarks: 12 },
    { classId: 'CLS-002' },
    { subjectId: 'SUB-002' },
  ]) {
    assert.throws(() => grade([result], 'EXM-001', extra), { status: 400 })
  }
  for (const [method, collection, id] of [
    ['DELETE', 'marks', 'EXM-001'],
    ['POST', 'marks', null],
    ['PATCH', 'exams', 'EXM-001'],
    ['POST', 'periods', null],
  ]) {
    assert.throws(() => editTeaching(db, 'TCH-001', method, collection, id, { results: [result] }), {
      status: 405,
    })
  }
  assert.deepEqual(read(), initial)
  change('academics', 'ACY-002', { active: true })
  assert.deepEqual(
    read().exams.map((e) => e.id),
    ['EXM-003'],
  )
  assert.throws(() => grade([result]), { status: 403 })
  assert.throws(() => register([{ studentId: 'STU-001', status: 'present' }]), { status: 403 })
})

test('period registers follow assigned lessons, stay separate from daily reports and retain old slots', (t) => {
  const { db, day, register, read, change, add } = setup(t)
  const monday = new Date(day.date + 'T12:00Z')
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7))
  const date = monday.toISOString().slice(0, 10)
  const lesson = db.prepare('SELECT * FROM periods WHERE day=1').get()
  const slot = 'SUB-001/09:00/10:00'
  const first = { studentId: 'STU-001', previous: null, status: 'absent' }
  const data = { periodId: lesson.id, slot, date }
  const payload = { ...day, ...data, records: [first] }
  assert.throws(() => editTeaching(db, 'TCH-002', 'POST', 'register', null, payload), { status: 403 })
  assert.throws(
    () =>
      register([first], {
        ...data,
        date: date.slice(0, 8) + String(monday.getUTCDate() + 1).padStart(2, '0'),
      }),
    { status: 409 },
  )
  assert.throws(() => register([first], { ...data, slot: 'stale' }), { status: 409 })
  register([first], data)
  register([{ ...first, status: 'present' }], { date })
  assert.equal(read().attendance[0].status, 'present')
  assert.equal(read().periodAttendance[0].status, 'absent')
  add('parents', { name: 'Sam', studentIds: ['STU-001'] })
  const family = { id: 'PAR-001', role: 'parent' }
  assert.deepEqual(readFamily(db, family, 'STU-001').periodAttendance[0], read().periodAttendance[0])
  assert.throws(() => readFamily(db, family, 'STU-002'), { status: 403 })
  assert.deepEqual(readLearning(db, 'STU-002').periodAttendance, [])
  assert.equal(readLearning(db, 'STU-001').periodAttendance[0].subjectName, 'Science')
  assert.equal(read('TCH-002').periodAttendance.length, 0)
  assert.throws(() => register([first], data), { status: 409 })
  assert.throws(() => register([{ ...first, studentId: 'STU-003' }], data), { status: 403 })
  const slots = { ...lesson, startTime: '11:00', endTime: '12:00' }
  add('periods', slots)
  const next = db.prepare("SELECT id FROM periods WHERE startTime='11:00'").get()
  add('attendance', { ...payload, periodId: next.id, slot: 'SUB-001/11:00/12:00' })
  assert.equal(read().periodAttendance.length, 2)
  change('periods', lesson.id, { endTime: '10:30' })
  assert.equal(read().periodAttendance[0].endTime, '10:00')
  assert.throws(
    () =>
      register([{ ...first, previous: 'absent', status: 'late' }], { ...data, slot: 'SUB-001/09:00/10:30' }),
    { status: 409 },
  )
  editRecord(db, 'DELETE', 'periods', lesson.id, {})
  assert.equal(read().periodAttendance.length, 2)
  change('students', 'STU-001', { classId: 'CLS-002' })
  assert.equal(read().periodAttendance.length, 0)
})

test('offline writes validate the owner, approved leave, grade scale and exam scope in addition to old values', (t) => {
  const { db, register, grade, read, day } = setup(t)
  const owner = 'TCH-001'
  const row = { studentId: 'STU-001', previous: null, status: 'present' }
  db.prepare(
    `INSERT INTO student_leave_requests (id,studentId,type,startDate,endDate,reason,submittedAt,status,resolvedAt)
 VALUES('LEV-001','STU-001','sick',?,?,'private','now','approved','now')`,
  ).run(day.date, day.date)
  assert.throws(() => register([row], { sync: { owner } }), { status: 409 })
  assert.throws(() => register([row], { sync: { owner: 'TCH-002', leave: [row.studentId] } }), {
    status: 409,
  })
  register([{ ...row, status: 'excused' }], { sync: { owner, leave: [row.studentId] } })
  const exam = read().exams[0],
    scores = [{ studentId: row.studentId, previous: null, marks: 10 }]
  assert.throws(() => grade(scores, exam.id, { sync: { owner, ...exam, totalMarks: 20 } }), { status: 409 })
  assert.throws(() => grade(scores, exam.id, { sync: { owner, ...exam, classId: 'CLS-002' } }), {
    status: 409,
  })
  grade(scores, exam.id, { sync: { owner, ...exam } })
  assert.equal(read().exams[0].results[0].marks, 10)
})
