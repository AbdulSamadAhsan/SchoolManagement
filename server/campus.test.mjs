import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { edit, read } from './campus.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const room = { name: 'West', building: 'Rose Hall', capacity: 2 }
const stay = { roomId: 'ROM-001', studentId: 'STU-001', bed: 2 }
const vacancy = { name: 'Art teacher', type: 'Teaching', openings: 1 }
const candidate = { vacancyId: 'VAC-001', name: 'Asha Lane', email: 'asha@example.test' }
const visitor = { name: 'Chris', host: 'Office', purpose: 'Meeting', badge: 'B-03' }

function fixture(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  editRecord(db, 'POST', 'students', null, { name: 'Rita' })
  editRecord(db, 'POST', 'students', null, { name: 'Silas' })
  return {
    db,
    state: () => readState(db, false, admin.id),
    add: (key, data) => edit(db, admin, 'POST', key, null, data),
    patch: (key, id, data) => edit(db, admin, 'PATCH', key, id, data),
    remove: (key, id) => edit(db, admin, 'DELETE', key, id),
  }
}

test('hostel validates capacity and protects current and historical assignments', (t) => {
  const { db, add, patch, remove, state } = fixture(t)
  for (const capacity of [0, 1.2, 501, '2'])
    assert.throws(() => add('rooms', { ...room, capacity }), { status: 400 })
  add('rooms', room)
  assert.throws(() => add('rooms', { ...room, name: ' west ' }), { status: 409 })
  add('rooms', { ...room, name: 'East' })
  assert.throws(() => add('stays', { ...stay, studentId: admin.id }), { status: 404 })
  assert.throws(() => add('stays', { ...stay, bed: 3 }), { status: 400 })
  add('stays', stay)
  assert.throws(() => add('stays', { ...stay, studentId: 'STU-002' }), { status: 409 })
  assert.throws(() => add('stays', { ...stay, roomId: 'ROM-002' }), { status: 409 })
  assert.throws(() => patch('rooms', stay.roomId, { capacity: 1 }), { status: 409 })
  assert.throws(() => patch('rooms', stay.roomId, { open: false }), { status: 409 })
  assert.throws(() => remove('rooms', stay.roomId), { status: 409 })
  assert.throws(() => remove('stays', 'STY-001'), { status: 400 })
  patch('stays', 'STY-001', { release: true })
  assert.throws(() => patch('stays', 'STY-001', { release: true }), { status: 409 })
  assert.throws(() => remove('rooms', stay.roomId), { status: 409 })
  assert.throws(() => editRecord(db, 'DELETE', 'students', stay.studentId), { status: 409 })
  patch('rooms', stay.roomId, { open: false })
  assert.throws(() => add('stays', stay), { status: 409 })
  patch('rooms', stay.roomId, { open: true })
  add('stays', { ...stay, studentId: 'STU-002' })
  remove('rooms', 'ROM-002')
  assert.equal(state().campusRooms.length, 1)
  const [current, history] = state().campusStays
  assert.equal(current.departure, null)
  assert.equal(current.studentId, 'STU-002')
  assert.ok(history.departure >= history.arrival)
})

test('hiring creates one teaching profile and respects vacancy limits and prior applications', (t) => {
  const { db, add, patch, remove, state } = fixture(t)
  add('vacancies', vacancy)
  assert.throws(() => add('applicants', { ...candidate, stage: 'Hired' }), { status: 400 })
  assert.throws(() => add('applicants', { ...candidate, email: 'missing' }), { status: 400 })
  add('applicants', candidate)
  assert.throws(() => add('applicants', { ...candidate, email: candidate.email.toUpperCase() }), {
    status: 409,
  })
  add('applicants', { ...candidate, name: 'Ellen', email: 'ellen@example.test' })
  assert.throws(() => patch('vacancies', 'VAC-001', { type: 'Support' }), { status: 409 })
  assert.throws(() => remove('vacancies', 'VAC-001'), { status: 409 })
  patch('applicants', 'APL-001', { stage: 'Interview', notes: 'Second round' })
  patch('vacancies', 'VAC-001', { open: false })
  assert.throws(() => patch('applicants', 'APL-001', { stage: 'Hired' }), { status: 409 })
  assert.equal(state().teachers.length, 0)
  patch('vacancies', 'VAC-001', { open: true })
  patch('applicants', 'APL-001', { stage: 'Hired' })
  const { teachers, applicants } = state()
  assert.equal(teachers.length, 1)
  assert.equal(teachers[0].name, candidate.name)
  assert.deepEqual(teachers[0].subjectIds, [])
  assert.equal(applicants.find((a) => a.id === 'APL-001').teacherId, teachers[0].id)
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(teachers[0].id)
  assert.equal(user.classId, null)
  assert.equal(user.password, null)
  assert.throws(() => patch('applicants', 'APL-001', { stage: 'Hired' }), { status: 409 })
  assert.throws(() => patch('applicants', 'APL-002', { stage: 'Hired' }), { status: 409 })
  assert.throws(() => remove('applicants', 'APL-001'), { status: 409 })
  assert.throws(() => editRecord(db, 'DELETE', 'teachers', teachers[0].id), { status: 409 })
  patch('applicants', 'APL-002', { stage: 'Declined' })
  remove('applicants', 'APL-002')
  assert.equal(state().applicants.length, 1)
})

test('support hires do not gain school accounts and duplicate emails roll back teaching hires', (t) => {
  const { add, patch, state } = fixture(t)
  add('vacancies', vacancy)
  add('applicants', { ...candidate, email: 'admin@example.test' })
  const count = state().activity.length
  assert.throws(() => patch('applicants', 'APL-001', { stage: 'Hired' }), { status: 409 })
  assert.equal(state().activity.length, count)
  assert.equal(state().applicants[0].stage, 'Applied')
  add('vacancies', { name: 'Office assistant', type: 'Support', openings: 1 })
  add('applicants', { ...candidate, vacancyId: 'VAC-002' })
  patch('applicants', 'APL-002', { stage: 'Hired' })
  assert.equal(state().applicants[0].stage, 'Hired')
  assert.equal(state().applicants[0].teacherId, null)
  assert.equal(state().teachers.length, 0)
})

test('visitor badges and checkout timestamps are protected against conflicts and replays', (t) => {
  const { add, patch, remove, state } = fixture(t)
  assert.throws(() => add('visitors', { ...visitor, arrival: 'yesterday' }), { status: 400 })
  add('visitors', visitor)
  assert.throws(() => add('visitors', { ...visitor, badge: 'b-03' }), { status: 409 })
  patch('visitors', 'VIS-001', { host: 'Front office' })
  patch('visitors', 'VIS-001', { checkOut: true })
  assert.throws(() => patch('visitors', 'VIS-001', { checkOut: true }), { status: 409 })
  assert.throws(() => patch('visitors', 'VIS-001', { host: 'Change history' }), { status: 409 })
  assert.throws(() => remove('visitors', 'VIS-001'), { status: 400 })
  add('visitors', visitor)
  const [current, previous] = state().visitors
  assert.equal(current.departure, null)
  assert.equal(previous.host, 'Front office')
  assert.ok(previous.departure >= previous.arrival)
  assert.equal(state().activity[0].kind, 'campus')
})

test('non-admin roles never receive or modify campus administration records', (t) => {
  const { db, add, state } = fixture(t)
  editRecord(db, 'POST', 'teachers', null, { name: 'Sam' })
  editRecord(db, 'POST', 'parents', null, { name: 'Tom', studentIds: [stay.studentId] })
  add('visitors', visitor)
  add('rooms', room)
  add('stays', stay)
  add('vacancies', vacancy)
  add('applicants', candidate)
  for (const { id, role } of [...state().teachers, ...state().students, ...state().parents].map((user) =>
    db.prepare('SELECT id,role FROM users WHERE id=?').get(user.id),
  )) {
    assert.deepEqual(read(db, { id, role }), {})
    const data = readState(db, false, id)
    for (const key of Object.keys(read(db, admin))) assert.equal(Object.hasOwn(data, key), false)
    for (const key of ['rooms', 'stays', 'vacancies', 'applicants', 'visitors']) {
      assert.throws(() => edit(db, { id, role }, 'POST', key, null, {}), { status: 403 })
    }
  }
})
