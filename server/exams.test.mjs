import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function fixture(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'test@school.example', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const { id } = db.prepare("SELECT id FROM users WHERE role='admin'").get()
  const state = () => readState(db, false, id)
  const add = (collection, data) => editRecord(db, 'POST', collection, null, data)
  const patch = (collection, id, data) => editRecord(db, 'PATCH', collection, id, data)
  const remove = (collection, id) => editRecord(db, 'DELETE', collection, id)
  add('classes', { name: 'Grade 2' })
  add('classes', { name: 'Grade 3' })
  const [a, b] = state().classes
  add('subjects', { name: 'Math', classIds: [a.id, b.id] })
  add('subjects', { name: 'Art', classIds: [a.id] })
  const [math, art] = state().subjects
  add('students', { name: 'Ali', classId: a.id })
  add('students', { name: 'Sam', classId: a.id })
  add('students', { name: 'Zara', classId: b.id })
  add('teachers', { name: 'Pat' })
  add('parents', { name: 'Riley' })
  const [ali, sam, zara] = state().students
  const [year] = state().academicSessions
  const details = {
    name: 'Midterm',
    subjectId: math.id,
    classId: a.id,
    sessionId: year.id,
    date: year.startDate,
    time: '09:00',
    totalMarks: 100,
  }
  return { db, state, add, patch, remove, a, b, art, ali, sam, zara, year, details }
}

test('exam dates, class-subject links, time conflicts and session boundaries are enforced', (t) => {
  const { state, add, patch, remove, b, art, year, details } = fixture(t)
  for (const invalid of [
    { name: ' ' },
    { date: '2001-02-29' },
    { date: '1900-01-01' },
    { time: '9:00' },
    { time: '24:00' },
    { classId: b.id, subjectId: art.id },
    { subjectId: 'unknown' },
    { totalMarks: 0 },
    { totalMarks: 5.987 },
    { totalMarks: '5' },
  ]) {
    assert.throws(() => add('exams', { ...details, ...invalid }), { status: 400 })
  }
  assert.throws(() => add('exams', { ...details, sessionId: 'ACY-998' }), { status: 404 })
  assert.deepEqual(state().exams, [])
  add('exams', details)
  const [exam] = state().exams
  assert.deepEqual({ ...exam }, { ...details, id: 'EXM-001', results: [] })
  assert.equal(state().activity[0].kind, 'exam')
  assert.throws(() => add('exams', { ...details, subjectId: art.id }), { status: 409 })
  add('exams', { ...details, classId: b.id })
  assert.throws(() => patch('subjects', details.subjectId, { classIds: [b.id] }), { status: 409 })
  assert.throws(() => remove('classes', details.classId), { status: 409 })
  assert.throws(() => remove('subjects', details.subjectId), { status: 409 })
  assert.throws(() => patch('academics', year.id, { startDate: year.startDate.slice(0, 8) + '02' }), {
    status: 409,
  })
  add('academics', { name: 'Future', startDate: '2300-01-01', endDate: '2300-12-31' })
  const next = state().academicSessions.find((s) => s.name === 'Future')
  assert.throws(() => patch('exams', exam.id, { sessionId: next.id, date: next.startDate }), { status: 400 })
  patch('exams', exam.id, { name: 'Final', date: year.endDate })
  assert.equal(state().exams.find((e) => e.id === exam.id).name, 'Final')
  remove('exams', exam.id)
  assert.throws(() => patch('exams', exam.id, { name: 'Another' }), { status: 404 })
})

test('exam marks support partial saves, zero, decimals and explicit clearing, with atomic validation', (t) => {
  const { state, add, patch, ali, sam, zara, art, details } = fixture(t)
  add('exams', details)
  const [exam] = state().exams
  const save = (results) => patch('exams', exam.id, { results })
  const one = { studentId: ali.id, marks: 0 }
  const two = { studentId: sam.id, marks: 87.5 }
  save([one])
  save([two])
  const before = state()
  assert.deepEqual(before.exams[0].results, [one, two])
  for (const invalid of [
    null,
    {},
    [two, two],
    [null],
    [{ studentId: zara.id, marks: 12 }],
    [{ studentId: before.teachers[0].id, marks: 14 }],
    ...[-1, 100.01, 40.123, '12', undefined].map((marks) => [
      { ...one, marks: 20 },
      { ...two, marks },
    ]),
  ]) {
    assert.throws(() => save(invalid), { status: 400 })
  }
  assert.throws(() => patch('exams', exam.id, { name: 'Wrong', totalMarks: 85 }), { status: 409 })
  assert.throws(() => patch('exams', exam.id, { subjectId: art.id }), { status: 409 })
  assert.deepEqual(state(), before)
  save([{ ...one, marks: null }])
  assert.deepEqual(state().exams[0].results, [two])
})

test('transferred students keep their scores and only administrators receive exam records', (t) => {
  const { db, state, add, patch, remove, ali, b, details } = fixture(t)
  const result = { studentId: ali.id, marks: 96 }
  add('exams', { ...details, results: [result] })
  const [exam] = state().exams
  for (const id of [null, ali.id, state().teachers[0].id, state().parents[0].id]) {
    assert.ok(!Object.hasOwn(readState(db, false, id), 'exams'))
  }
  patch('students', ali.id, { classId: b.id })
  assert.deepEqual(state().exams[0].results, [result])
  assert.throws(() => remove('students', ali.id), { status: 409 })
  patch('exams', exam.id, { results: [{ ...result, marks: null }] })
  assert.deepEqual(state().exams[0].results, [])
  assert.throws(() => patch('exams', exam.id, { results: [result] }), { status: 400 })
  patch('students', ali.id, { classId: details.classId })
  patch('exams', exam.id, { results: [result] })
  remove('exams', exam.id)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM exam_results').get().n, 0)
  remove('students', ali.id)
})

test('direct admin saves compare reviewed values atomically, including ungraded and zero', (t) => {
  const { state, add, patch, ali, sam, details } = fixture(t)
  add('exams', details)
  const save = (marks, previous, extra = []) =>
    patch('exams', 'EXM-001', { results: [...extra, { studentId: ali.id, marks, previous }] })
  save(72, null)
  save(85, 72)
  const before = state()
  assert.throws(() => save(73, 72, [{ studentId: sam.id, marks: 24, previous: null }]), { status: 409 })
  assert.throws(() => save(null, 72), { status: 409 })
  assert.throws(() => save(0, null), { status: 409 })
  assert.deepEqual(state(), before)
  save(0, 85)
  assert.throws(() => save(90, null), { status: 409 })
  assert.equal(state().exams[0].results[0].marks, 0)
  save(null, 0)
  assert.throws(() => save(80, 0), { status: 409 })
  assert.deepEqual(state().exams[0].results, [])
  save(73, null)
  assert.equal(state().exams[0].results[0].marks, 73)
})
