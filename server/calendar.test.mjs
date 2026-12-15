import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function calendar(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const adminId = db.prepare("SELECT id FROM users WHERE role='admin'").get().id
  const snapshot = () => readState(db, false, adminId)
  const create = (collection, data) => editRecord(db, 'POST', collection, null, data)
  create('academics', { name: 'Spring', startDate: '2031-12-01', endDate: '2032-06-30' })
  const sessionId = snapshot().academicSessions.at(-1).id
  const event = { sessionId, name: 'Open day', type: 'event', startDate: '2032-02-29' }
  const add = (data = {}) => create('events', { ...event, ...data })
  const update = (id, data) => editRecord(db, 'PATCH', 'events', id, data)
  return { db, snapshot, create, sessionId, event, add, update }
}

test('calendar stores inclusive multi-day holidays and sorts events by day and time', (t) => {
  const { db, snapshot, sessionId, event, add, update } = calendar(t)
  add({ time: '16:00', location: 'Hall', details: '   Open to all.\r\nBring ID.  ' })
  add()
  const holiday = {
    sessionId,
    name: 'Winter break',
    type: 'holiday',
    startDate: '2031-12-22',
    endDate: '2032-01-02',
  }
  add(holiday)
  const [winter, allDay, timed] = snapshot().events
  assert.deepEqual({ ...winter }, { id: 'EVT-003', ...holiday, time: '', location: '', details: '' })
  assert.deepEqual(
    { ...allDay },
    { id: 'EVT-002', ...event, endDate: event.startDate, time: '', location: '', details: '' },
  )
  assert.deepEqual(
    { ...timed },
    {
      id: 'EVT-001',
      ...event,
      endDate: event.startDate,
      time: '16:00',
      location: 'Hall',
      details: 'Open to all.\nBring ID.',
    },
  )
  update(timed.id, { startDate: '2032-03-01', location: '', details: '' })
  assert.deepEqual(
    { ...snapshot().events.at(-1) },
    { ...timed, startDate: '2032-03-01', endDate: '2032-03-01', location: '', details: '' },
  )
  update(winter.id, { startDate: '2031-12-23' })
  assert.equal(snapshot().events[0].endDate, holiday.endDate)
  editRecord(db, 'DELETE', 'events', winter.id)
  assert.equal(snapshot().events.length, 2)
  assert.equal(snapshot().activity[0].kind, 'event')
  assert.throws(() => update(winter.id, { name: 'Changed' }), { status: 404 })
})

test('calendar rejects invalid entries and protects both ends of the session range', (t) => {
  const { db, snapshot, add, sessionId, update } = calendar(t)
  for (const data of [
    { name: '' },
    { type: 'holidayy' },
    { startDate: '2031-02-29' },
    { endDate: '2032-02-28' },
    { startDate: '2031-11-30' },
    { endDate: '2032-07-01' },
    { time: '9:10' },
    { time: '24:00' },
    { time: '09:60' },
    { location: 3 },
    { details: 'x'.repeat(1201) },
    { details: '\u0000' },
    { details: [] },
  ])
    assert.throws(() => add(data), { status: 400 })
  assert.throws(() => add({ sessionId: 'missing' }), { status: 404 })
  assert.equal(snapshot().events.length, 0)
  add({ startDate: '2031-12-01', endDate: '2032-06-30' })
  const before = snapshot()
  const id = before.events[0].id
  assert.throws(
    () => update(id, { sessionId: before.academicSessions[0].id }),
    /another|other academic session/,
  )
  assert.throws(() => update(id, { endDate: '2032-07-01' }), { status: 400 })
  for (const change of [{ startDate: '2031-12-02' }, { endDate: '2032-06-29' }]) {
    assert.throws(() => editRecord(db, 'PATCH', 'academics', sessionId, change), { status: 409 })
  }
  assert.throws(() => editRecord(db, 'DELETE', 'academics', sessionId), { status: 409 })
  assert.deepEqual(snapshot(), before)
  editRecord(db, 'DELETE', 'events', id)
  editRecord(db, 'DELETE', 'academics', sessionId)
  assert.equal(snapshot().academicSessions.length, 1)
})

test('only administrators receive school calendar data', (t) => {
  const { db, create, add } = calendar(t)
  add()
  for (const role of ['student', 'parent', 'teacher']) {
    create(role + 's', { name: role })
    const user = db.prepare('SELECT id FROM users WHERE role=?').get(role)
    assert.equal(readState(db, false, user.id).events, undefined)
  }
  assert.equal(readState(db, false, null).events, undefined)
})
