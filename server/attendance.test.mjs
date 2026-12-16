import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function register(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const admin = db.prepare("SELECT id FROM users WHERE role='admin'").get()
  const snapshot = () => readState(db, false, admin.id)
  const add = (kind, data) => editRecord(db, 'POST', kind, null, data)
  add('classes', { name: 'Cedar' })
  add('classes', { name: 'Pine' })
  const [cedar, pine] = snapshot().classes
  for (const name of ['Alba', 'Ben', 'Chen', 'Deepa']) add('students', { name, classId: cedar.id })
  add('students', { name: 'Eli' })
  add('teachers', { name: 'Taylor' })
  add('parents', { name: 'Robin' })
  const { students, academicSessions } = snapshot()
  const session = academicSessions[0]
  const day = { sessionId: session.id, classId: cedar.id, date: session.startDate }
  const mark = (index, status) => ({ studentId: students[index].id, status })
  const save = (records, overrides = {}) => add('attendance', { ...day, records, ...overrides })
  return { db, snapshot, add, day, session, mark, save, students, cedar, pine }
}

test('daily attendance keeps filtered-out students and separates dates and academic sessions', (t) => {
  const { snapshot, add, day, session, mark, save } = register(t)
  const initial = [mark(0, 'present'), mark(1, 'absent'), mark(2, 'late'), mark(3, 'excused')]
  save(initial)
  assert.deepEqual(
    snapshot().attendance,
    initial.map((r) => ({ ...day, ...r })),
  )
  assert.equal(snapshot().activity[0].kind, 'attendance')
  save([{ ...mark(0, 'late'), previous: 'present' }, mark(3, null)])
  const corrected = [mark(0, 'late'), mark(1, 'absent'), mark(2, 'late')]
  assert.deepEqual(
    snapshot().attendance,
    corrected.map((r) => ({ ...day, ...r })),
  )
  save([mark(0, 'excused')], { date: session.endDate })
  add('academics', { name: 'Morning', startDate: session.startDate, endDate: session.endDate })
  const other = snapshot().academicSessions.find((s) => s.id !== session.id)
  save([mark(0, 'absent')], { sessionId: other.id })
  const { attendance } = snapshot()
  assert.equal(attendance.length, 5)
  assert.equal(attendance.find((r) => r.sessionId === other.id).status, 'absent')
  assert.equal(attendance.find((r) => r.date === session.endDate).status, 'excused')
  const stale = [mark(1, 'present'), { ...mark(0, 'present'), previous: 'absent' }]
  assert.throws(() => save(stale), { status: 409 })
  assert.deepEqual(snapshot().attendance, attendance)
})

test('invalid batches fail atomically and attendance remains private to administrators', (t) => {
  const { db, save, mark, snapshot, students } = register(t)
  const before = snapshot()
  const present = mark(0, 'present')
  for (const records of [
    undefined,
    [],
    {},
    [null],
    [present, present],
    [present, mark(1, 'unknown')],
    [present, { studentId: students[1].id }],
    [present, mark(4, 'late')],
    [present, { studentId: 'STU-999', status: 'absent' }],
    [present, { studentId: before.teachers[0].id, status: 'present' }],
  ])
    assert.throws(() => save(records))
  for (const overrides of [
    { date: '2025-02-29' },
    { date: '2026-1-1' },
    { date: '1900-01-01' },
    { date: '2999-01-01' },
    { sessionId: 'missing' },
    { classId: 'missing' },
    { classId: null },
  ])
    assert.throws(() => save([present], overrides))
  assert.deepEqual(snapshot(), before)
  save([present])
  for (const id of [null, students[0].id, before.teachers[0].id, before.parents[0].id]) {
    assert.equal(readState(db, false, id).attendance, undefined)
  }
})

test('a transfer preserves original attendance and prevents double counting', (t) => {
  const { db, save, mark, snapshot, students, session, cedar, pine } = register(t)
  save([mark(0, 'present')])
  editRecord(db, 'PATCH', 'students', students[0].id, { classId: pine.id })
  assert.equal(snapshot().attendance[0].classId, cedar.id)
  assert.throws(() => save([mark(0, 'absent')], { classId: pine.id }), { status: 409 })
  assert.throws(() => save([mark(0, 'present')], { date: session.endDate }), { status: 409 })
  save([mark(0, 'present')], { date: session.endDate, classId: pine.id })
  save([mark(0, 'excused')])
  assert.equal(snapshot().attendance.find((r) => r.classId === cedar.id).status, 'excused')
  assert.throws(() => editRecord(db, 'DELETE', 'classes', cedar.id))
  assert.throws(() => editRecord(db, 'DELETE', 'students', students[0].id))
  save([mark(0, null)])
  save([mark(0, 'late')], { classId: pine.id })
  assert.equal(snapshot().attendance.length, 2)
  assert.ok(snapshot().attendance.every((r) => r.classId === pine.id))
})

test('registers suggest approved leave only for the current roster without changing marks or sharing reasons', (t) => {
  const { db, add, day, session, students, cedar, pine, save, mark, snapshot } = register(t)
  const teacherId = snapshot().teachers[0].id
  add('subjects', { name: 'English', classIds: [cedar.id] })
  editRecord(db, 'PATCH', 'teachers', teacherId, { subjectIds: [snapshot().subjects[0].id] })
  const studentId = students[0].id
  const create = db.prepare(`INSERT INTO student_leave_requests
    (id,studentId,startDate,endDate,type,reason,submittedAt,status,resolvedAt)
    VALUES (?,?,?,?,'sick','Sensitive reason',?,?,?)`)
  create.run('LEV-111', studentId, '2000-01-01', '2999-01-01', day.date, 'approved', day.date)
  create.run('LEV-112', students[1].id, day.date, day.date, day.date, 'pending', null)
  create.run('LEV-113', students[2].id, day.date, day.date, day.date, 'declined', day.date)
  const teacher = () => readState(db, false, teacherId).teaching
  assert.deepEqual(
    teacher().approvedLeave.map((r) => ({ ...r })),
    [{ studentId, startDate: session.startDate, endDate: session.endDate }],
  )
  assert.deepEqual(snapshot().attendance, [])
  assert.equal(snapshot().approvedLeave.length, 1)
  assert.equal(readState(db, false, students[1].id).approvedLeave, undefined)
  save([mark(0, 'present')])
  assert.throws(() => save([{ ...mark(0, 'excused'), previous: null }]), { status: 409 })
  assert.equal(teacher().attendance[0].status, 'present')
  editRecord(db, 'PATCH', 'students', studentId, { classId: pine.id })
  assert.deepEqual(teacher().approvedLeave, [])
})
