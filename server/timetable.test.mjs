import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function timetable(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const adminId = db.prepare("SELECT id FROM users WHERE role='admin'").get().id
  const snapshot = () => readState(db, false, adminId)
  const create = (collection, data) => editRecord(db, 'POST', collection, null, data)
  create('classes', { name: 'Orange' })
  create('classes', { name: 'Blue' })
  const [orange, blue] = snapshot().classes
  create('subjects', { name: 'Geography', classIds: [orange.id, blue.id] })
  create('subjects', { name: 'Literature', classIds: [orange.id] })
  const [geography, literature] = snapshot().subjects
  const period = {
    sessionId: snapshot().academicSessions[0].id,
    classId: orange.id,
    subjectId: geography.id,
    day: 1,
    startTime: '08:00',
    endTime: '09:30',
    room: 'East Wing',
  }
  const add = (values = {}) => create('periods', { ...period, ...values })
  const update = (id, values) => editRecord(db, 'PATCH', 'periods', id, values)
  return { db, snapshot, create, period, add, update, blue, literature }
}

test('timetable inserts, updates, orders and removes periods without exposing them to other roles', (t) => {
  const { db, snapshot, create, period, add, update, literature } = timetable(t)
  add({ day: 7 })
  add()
  const [monday, sunday] = snapshot().periods
  assert.deepEqual({ ...monday }, { id: 'PRD-002', ...period })
  assert.equal(sunday.day, 7)
  update(monday.id, { subjectId: literature.id, room: '' })
  assert.deepEqual({ ...snapshot().periods[0] }, { ...monday, subjectId: literature.id, room: '' })
  assert.equal(snapshot().activity[0].kind, 'timetable')
  for (const role of ['teacher', 'student', 'parent']) {
    create(role + 's', { name: role })
    const userId = db.prepare('SELECT id FROM users WHERE role=?').get(role).id
    assert.equal(readState(db, false, userId).periods, undefined)
  }
  assert.equal(readState(db, false, null).periods, undefined)
  editRecord(db, 'DELETE', 'periods', monday.id)
  assert.deepEqual(snapshot().periods, [sunday])
  assert.throws(() => update(monday.id, { day: 2 }), { status: 404 })
})

test('periods require exact times, an academic session and subjects linked to the selected class', (t) => {
  const { db, snapshot, period, add, blue, literature } = timetable(t)
  for (const values of [
    { day: 8 },
    { day: 0 },
    { day: 2.5 },
    { day: '1' },
    { startTime: '9:15' },
    { endTime: '24:00' },
    { endTime: '09:60' },
    { startTime: period.endTime },
    { endTime: '06:15' },
    { startTime: null },
    { room: 123 },
    { teacherId: 'TCH-001' },
    { classId: blue.id, subjectId: literature.id },
  ])
    assert.throws(() => add(values), { status: 400 })
  assert.throws(() => add({ sessionId: 'ACY-9999' }))
  assert.deepEqual(snapshot().periods, [])
  add()
  const unlink = () => editRecord(db, 'PATCH', 'classes', period.classId, { subjectIds: [] })
  assert.throws(unlink)
  assert.throws(() => editRecord(db, 'DELETE', 'subjects', period.subjectId))
  assert.throws(() => editRecord(db, 'DELETE', 'classes', period.classId))
  assert.equal(snapshot().periods.length, 1)
  editRecord(db, 'DELETE', 'periods', snapshot().periods[0].id)
  unlink()
  assert.throws(() => add(), { status: 400 })
})

test('overlap checks apply to inserts and edits within one class, day and academic session', (t) => {
  const { snapshot, add, update, blue, literature, create } = timetable(t)
  add()
  for (const [startTime, endTime] of [
    ['08:00', '09:30'],
    ['07:45', '08:15'],
    ['09:00', '10:00'],
    ['08:30', '09:00'],
    ['07:00', '11:00'],
  ]) {
    assert.throws(() => add({ subjectId: literature.id, startTime, endTime }), { status: 409 })
  }
  add({ startTime: '09:30', endTime: '10:15' })
  add({ startTime: '07:00', endTime: '08:00' })
  add({ classId: blue.id })
  add({ day: 2 })
  const tuesday = snapshot().periods.find((p) => p.day === 2)
  const before = snapshot()
  assert.throws(() => update(tuesday.id, { day: 1 }), { status: 409 })
  assert.deepEqual(snapshot(), before)
  create('academics', { name: 'Next year', startDate: '2090-01-01', endDate: '2090-12-31' })
  const other = snapshot().academicSessions.find((s) => s.name === 'Next year')
  add({ sessionId: other.id })
  assert.equal(snapshot().periods.length, 6)
  assert.throws(() => update(tuesday.id, { sessionId: other.id }), { status: 400 })
})
