import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editLeave, readLeave, schema } from './leave.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const teacher = { id: 'TCH-001', role: 'teacher' }
const another = { id: 'TCH-002', role: 'teacher' }
const application = { startDate: '2032-02-29', endDate: '2032-03-04', type: 'family', reason: 'Family event' }

function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'test@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  editRecord(db, 'POST', 'teachers', null, { name: 'Teacher A' })
  editRecord(db, 'POST', 'teachers', null, { name: 'Teacher B' })
  const submit = (user = teacher, data = {}) =>
    editLeave(db, user, 'POST', 'leave', null, { ...application, ...data })
  const patch = (user, input, id = 'LEV-001') => editLeave(db, user, 'PATCH', 'leave', id, input)
  const view = (user) => readState(db, false, user.id).leaveRequests
  return { db, submit, patch, view }
}

test('leave is private to each applicant and administrator, with decisions preserved', (t) => {
  const { db, submit, patch, view } = school(t)
  submit(teacher, { reason: '  Family event\r\nTravel  ' })
  assert.equal(view(teacher)[0].reason, 'Family event\nTravel')
  assert.deepEqual(view(another), [])
  assert.equal(view(admin)[0].teacherId, teacher.id)
  assert.equal(view(admin)[0].status, 'pending')
  assert.throws(() => patch(another, { status: 'cancelled' }), { status: 404 })
  assert.throws(() => patch(teacher, { status: 'approved' }), { status: 403 })
  assert.throws(() => patch(teacher, { status: 'cancelled', response: 'forged' }), { status: 400 })
  assert.throws(() => patch(admin, { status: 'cancelled' }), { status: 403 })
  assert.throws(() => patch(admin, { status: 'approved', reason: 'amended' }), { status: 400 })
  assert.throws(() => patch(admin, { status: 'approved', response: 'x'.repeat(1001) }), { status: 400 })
  patch(admin, { status: 'approved', response: '  Cover arranged.  ' })
  assert.throws(() => patch(teacher, { status: 'cancelled' }), { status: 409 })
  assert.throws(() => patch(admin, { status: 'declined' }), { status: 409 })
  const [approved] = view(teacher)
  assert.equal(approved.status, 'approved')
  assert.equal(approved.response, 'Cover arranged.')
  assert.ok(approved.resolvedAt >= approved.submittedAt)
  assert.throws(() => editRecord(db, 'DELETE', 'teachers', teacher.id), { status: 409 })
  assert.deepEqual(view(teacher), view(admin))
  const state = readState(db, false, admin.id)
  assert.deepEqual(state.teacherAttendance, [])
  assert.deepEqual(state.payroll, [])
})

test('leave requests enforce dates, role permissions and ownership', (t) => {
  const { db, submit, patch, view } = school(t)
  for (const entry of [
    { type: 'sabbatical' },
    { startDate: '2031-02-29' },
    { endDate: '2032-02-28' },
    { reason: '' },
    { reason: '  ' },
    { reason: 'a\u0000b' },
    { reason: 'z'.repeat(1001) },
    { teacherId: another.id },
    { status: 'approved' },
    { submittedAt: 'yesterday' },
  ])
    assert.throws(() => submit(teacher, entry), { status: 400 })
  assert.deepEqual(view(admin), [])
  assert.throws(() => submit(admin), { status: 403 })
  submit()
  const parent = { id: 'other', role: 'parent' }
  assert.deepEqual(readLeave(db, parent), {})
  assert.throws(() => submit(parent), { status: 403 })
  assert.throws(() => patch(parent, { status: 'approved' }), { status: 403 })
  assert.throws(() => editLeave(db, admin, 'DELETE', 'leave', 'LEV-001', {}), { status: 405 })
  assert.equal(view(teacher)[0].status, 'pending')
})

test('leave overlap is inclusive for active requests per teacher, and declines and cancellations release dates', (t) => {
  const { submit, patch, view } = school(t)
  submit()
  submit(another)
  assert.throws(() => submit(teacher, { startDate: application.endDate }), { status: 409 })
  assert.throws(() => submit(teacher, { endDate: application.startDate }), { status: 409 })
  assert.throws(() => submit(teacher, { startDate: '2032-02-01', endDate: '2032-05-01' }), { status: 409 })
  patch(teacher, { status: 'cancelled' })
  assert.throws(() => patch(admin, { status: 'approved' }), { status: 409 })
  submit()
  patch(admin, { status: 'declined' }, 'LEV-003')
  submit()
  patch(admin, { status: 'approved' }, 'LEV-004')
  assert.throws(() => submit(), { status: 409 })
  submit(teacher, { startDate: '2032-03-05', endDate: '2032-03-05' })
  assert.deepEqual(
    view(teacher).map((r) => r.status),
    ['pending', 'approved', 'declined', 'cancelled'],
  )
  assert.equal(view(another).length, 1)
  assert.equal(view(admin).length, 5)
})

test('students request and cancel their own leave privately alongside existing teacher requests', (t) => {
  const { db, submit, patch, view } = school(t)
  editRecord(db, 'POST', 'students', null, { name: 'Student A' })
  editRecord(db, 'POST', 'students', null, { name: 'Student B' })
  const student = { role: 'student', id: 'STU-001' }
  const classmate = { role: 'student', id: 'STU-002' }
  submit()
  assert.deepEqual(view(student), [])
  assert.throws(() => submit(student, { studentId: classmate.id }), { status: 400 })
  assert.throws(() => submit(student, { teacherId: teacher.id }), { status: 400 })
  submit(student)
  assert.equal(view(student)[0].studentId, student.id)
  assert.equal(view(student)[0].teacherId, undefined)
  assert.deepEqual(
    view(student).map((r) => r.id),
    ['LEV-002'],
  )
  assert.deepEqual(
    view(teacher).map((r) => r.id),
    ['LEV-001'],
  )
  assert.equal(view(admin).length, 2)
  assert.deepEqual(view(classmate), [])
  assert.throws(() => patch(teacher, { status: 'cancelled' }, 'LEV-002'), { status: 404 })
  assert.throws(() => patch(classmate, { status: 'cancelled' }, 'LEV-002'), { status: 404 })
  assert.throws(() => patch(student, { status: 'cancelled' }, 'LEV-001'), { status: 404 })
  assert.throws(() => patch(student, { status: 'approved' }, 'LEV-002'), { status: 403 })
  assert.throws(() => submit(student), { status: 409 })
  patch(student, { status: 'cancelled' }, 'LEV-002')
  submit(student)
  patch(admin, { status: 'approved', response: 'See you next week.' }, 'LEV-003')
  assert.deepEqual(
    view(student).map((r) => r.status),
    ['approved', 'cancelled'],
  )
  assert.equal(view(student)[0].response, 'See you next week.')
  assert.equal(view(teacher)[0].status, 'pending')
  assert.equal(view(admin).length, 3)
  assert.deepEqual(readState(db, false, admin.id).attendance, [])
  assert.throws(() => editRecord(db, 'DELETE', 'students', student.id), { status: 409 })
})

test('the student leave schema upgrade preserves existing teacher decisions and sequence IDs', (t) => {
  const { db, submit, patch, view } = school(t)
  // Simulate the previous teacher-only version of this in-memory database.
  db.exec('DROP TABLE student_leave_requests')
  submit()
  patch(admin, { status: 'declined', response: 'Reschedule' })
  const before = view(teacher)
  db.exec(schema)
  db.exec(schema)
  assert.deepEqual(view(teacher), before)
  editRecord(db, 'POST', 'students', null, { name: 'Student A' })
  const student = { role: 'student', id: 'STU-001' }
  assert.deepEqual(view(student), [])
  submit(student)
  assert.equal(view(student)[0].id, 'LEV-002')
  assert.equal(view(admin)[1].response, 'Reschedule')
})
