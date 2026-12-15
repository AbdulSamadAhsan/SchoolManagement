import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { edit, read } from './enrollment.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { verifyPassword } from './validation.mjs'

function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const admin = db.prepare("SELECT id,role FROM users WHERE role='admin'").get()
  const state = (userId = admin.id) => readState(db, false, userId)
  const add = (kind, data) => editRecord(db, 'POST', kind, null, data)
  const remove = (kind, id) => editRecord(db, 'DELETE', kind, id, {})
  add('classes', { name: 'Grade 1' })
  add('classes', { name: 'Grade 2' })
  add('academics', { name: 'Next year', startDate: '2040-01-01', endDate: '2040-12-31' })
  const {
    classes: [first, second],
    academicSessions: [year, next],
  } = state()
  const input = {
    name: 'Applicant One',
    guardian: 'Contact One',
    phone: '+44 (0) 123456',
    sessionId: next.id,
    classId: first.id,
  }
  const apply = (extra = {}) => edit(db, admin, 'POST', 'admissions', null, { ...input, ...extra })
  const change = ({ id, revision }, action, extra = {}) =>
    edit(db, admin, action === 'remove' ? 'DELETE' : 'PATCH', 'admissions', id, {
      revision,
      action,
      ...extra,
    })
  const promote = (studentIds, extra = {}) =>
    edit(db, admin, 'POST', 'promotions', null, {
      fromClassId: first.id,
      toClassId: second.id,
      sessionId: next.id,
      studentIds,
      ...extra,
    })
  return { db, admin, state, add, remove, first, second, year, next, input, apply, change, promote }
}

test('admissions validate applications, detect duplicates and preserve decisions against stale edits', (t) => {
  const { state, apply, change, first, next, remove } = school(t)
  for (const invalid of [
    { name: '' },
    { phone: 'bad' },
    { birthDate: '2023-02-29' },
    { birthDate: '2999-01-01' },
    { email: 'invalid' },
    { status: 'enrolled' },
  ]) {
    assert.throws(() => apply(invalid), { status: 400 })
  }
  assert.throws(() => apply({ classId: 'CLS-999' }), { status: 404 })
  assert.throws(() => apply({ sessionId: 'ACY-999' }), { status: 404 })
  apply()
  const [initial] = state().admissions
  assert.equal(initial.id, 'APP-001')
  assert.equal(initial.status, 'pending')
  assert.throws(() => remove('classes', first.id), { status: 409 })
  assert.throws(() => remove('academics', next.id), { status: 409 })
  assert.throws(() => apply({ phone: '440123456', name: 'APPLICANT ONE' }), { status: 409 })
  assert.throws(() => change(initial, 'decline'), { status: 400 })
  change(initial, 'update', { notes: 'School transcript received', classId: '' })
  const [updated] = state().admissions
  assert.equal(updated.notes, 'School transcript received')
  assert.equal(updated.classId, null)
  assert.throws(() => change(initial, 'enroll'), { status: 409 })
  assert.throws(() => change(initial, 'remove'), { status: 409 })
  change(updated, 'decline', { decisionNote: 'No seats available' })
  const [declined] = state().admissions
  assert.equal(declined.status, 'declined')
  assert.equal(declined.decisionNote, 'No seats available')
  assert.throws(() => change(declined, 'enroll'), { status: 409 })
  change(declined, 'reopen')
  const [reopened] = state().admissions
  assert.equal(reopened.status, 'pending')
  assert.equal(reopened.decisionNote, null)
  change(reopened, 'remove')
  assert.deepEqual(state().admissions, [])
  assert.deepEqual(state().students, [])
  remove('classes', first.id)
  remove('academics', next.id)
})

test('enrollment creates one student with optional sign-in, keeps records private and guards enrollment history', (t) => {
  const { db, add, state, apply, change, second, remove, input } = school(t)
  const password = randomBytes(3).toString('hex')
  apply({ email: 'Applicant@Example.test' })
  const [initial] = state().admissions
  assert.throws(() => change(initial, 'enroll', { password: '1234567' }), { status: 400 })
  assert.throws(() => change(initial, 'enroll', { classId: 'CLS-999' }), { status: 404 })
  assert.equal(state().students.length, 0)
  change(initial, 'enroll', { classId: second.id, password })
  const {
    admissions: [approved],
    students: [student],
  } = state()
  assert.equal(student.id, 'STU-001')
  assert.equal(student.classId, second.id)
  assert.equal(student.name, input.name)
  assert.equal(student.email, 'applicant@example.test')
  assert.equal(approved.studentId, student.id)
  assert.equal(approved.status, 'enrolled')
  assert.equal(approved.classId, second.id)
  assert.ok(
    verifyPassword(password, db.prepare('SELECT password FROM users WHERE id=?').get(student.id).password),
  )
  assert.ok(!('password' in approved))
  for (const action of ['update', 'remove', 'enroll', 'decline', 'reopen'])
    assert.throws(() => change(approved, action), { status: 409 })
  assert.throws(() => remove('students', student.id), { status: 409 })
  assert.equal(state().students.length, 1)
  add('teachers', { name: 'Teacher' })
  add('parents', { name: 'Parent', studentIds: [student.id] })
  const {
    teachers: [teacher],
    parents: [parent],
  } = state()
  for (const user of [
    { ...teacher, role: 'teacher' },
    { ...parent, role: 'parent' },
    { ...student, role: 'student' },
    null,
  ]) {
    assert.deepEqual(read(db, user), {})
    assert.throws(() => edit(db, user, 'POST', 'admissions', null, input), { status: 403 })
    assert.throws(() => edit(db, user, 'POST', 'promotions', null, {}), { status: 403 })
    const own = state(user?.id || null)
    assert.ok(!('admissions' in own))
    assert.ok(!('promotions' in own))
  }
})

test('enrollment never takes over an existing account or requires a class or login', (t) => {
  const { state, apply, change, add } = school(t)
  const email = 'taken@example.test'
  apply({ email, classId: null })
  add('teachers', { name: 'Other user', email })
  const [initial] = state().admissions
  assert.throws(() => change(initial, 'enroll'), { status: 409 })
  change(initial, 'update', { email: '' })
  change(state().admissions[0], 'enroll')
  const [student] = state().students
  assert.equal(student.classId, null)
  assert.equal(student.email, '')
  assert.equal(state().teachers[0].email, email)
})

test('bulk promotions are atomic, run once per destination session and leave historical records intact', (t) => {
  const { state, db, admin, add, remove, promote, first, second, year, next } = school(t)
  const classId = first.id
  add('students', { name: 'One', classId })
  add('students', { name: 'Two', classId })
  add('students', { name: 'Three', classId: second.id })
  const {
    students: [one, two, three],
  } = state()
  const studentId = one.id
  const details = { sessionId: year.id, classId, date: year.startDate }
  add('subjects', { name: 'Writing', classIds: [classId] })
  add('attendance', { ...details, records: [{ studentId, status: 'late' }] })
  add('exams', {
    ...details,
    name: 'Essay',
    subjectId: state().subjects[0].id,
    time: '10:00',
    totalMarks: 40,
    results: [{ studentId, marks: 32 }],
  })
  add('fees', { sessionId: year.id, studentId, name: 'Tuition', amountMinor: 18000, dueDate: year.endDate })
  const original = state()
  for (const ids of [[], null, [one.id, one.id], [null]]) assert.throws(() => promote(ids), { status: 400 })
  assert.throws(() => promote([one.id], { toClassId: first.id }), { status: 400 })
  assert.throws(() => promote([one.id, three.id]), { status: 409 })
  assert.deepEqual(state(), original)
  promote([one.id, two.id])
  const updated = state()
  assert.equal(updated.promotions.length, 2)
  assert.equal(updated.promotions[1].id, 'PRM-001')
  assert.ok(updated.students.every((s) => s.classId === second.id))
  assert.deepEqual(updated.attendance, original.attendance)
  assert.deepEqual(updated.exams, original.exams)
  assert.deepEqual(updated.fees, original.fees)
  assert.throws(() => remove('students', two.id), { status: 409 })
  assert.throws(() => remove('academics', next.id), { status: 409 })
  assert.throws(() => promote([three.id, one.id], { fromClassId: second.id, toClassId: first.id }), {
    status: 409,
  })
  assert.deepEqual(state(), updated)
  assert.throws(() => edit(db, admin, 'DELETE', 'promotions', 'PRM-001'), { status: 405 })
  editRecord(db, 'PATCH', 'classes', second.id, { name: 'Renamed class' })
  assert.equal(state().promotions[0].toClassName, second.name)
})
