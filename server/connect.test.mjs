import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { edit as appointment, read as readMeetings } from './contact.mjs'
import { edit, read, readDetail } from './connect.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const teacher = { id: 'TCH-001', role: 'teacher' }
const student = { id: 'STU-001', role: 'student' }
const outsider = { id: 'STU-030', role: 'student' }
const parent = { id: 'PAR-001', role: 'parent' }
const other = { id: 'PAR-002', role: 'parent' }
function minute(offset = 0) {
  return new Date((Math.floor(Date.now() / 60000) + offset) * 60000).toISOString()
}
function setup(t) {
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const db = openDatabase({
    dbPath: ':memory:',
    demo: true,
    bootstrap: { admin: hash, teacher: hash, student: hash, parent: hash },
  })
  t.after(() => db.close())
  const post = (user, collection, input) => edit(db, user, 'POST', collection, null, input)
  const patch = (user, collection, id, input) => edit(db, user, 'PATCH', collection, id, input)
  const remove = (user, collection, id, input = {}) => edit(db, user, 'DELETE', collection, id, input)
  const get = (user, collection, id) => readDetail(db, user, collection, id)
  const view = (user) => read(db, user).connect
  const group = { sessionId: view(teacher).session.id, classId: 'CLS-001', subjectId: 'SUB-001' }
  const lesson = { ...group, kind: 'live', title: 'Algebra', startsAt: minute(), minutes: 45 }
  return { db, post, patch, remove, get, view, group, lesson }
}

test('live lessons require a subject link, protect room access and allow safe recordings', (t) => {
  const { db, post, patch, remove, view, lesson } = setup(t)
  for (const user of [parent, student, admin])
    assert.throws(() => post(user, 'lessons', lesson), { status: 403 })
  assert.throws(() => post(teacher, 'lessons', { ...lesson, subjectId: 'SUB-002' }), { status: 403 })
  assert.throws(() => post(teacher, 'lessons', { ...lesson, sessionId: 'ACY-971' }), { status: 403 })
  assert.throws(() => post(teacher, 'lessons', { ...lesson, startsAt: minute(-60) }), { status: 400 })
  for (const room of [
    'javascript:alert(1)',
    'http://example.com/call',
    'https://user:pwd@example.com/call',
  ]) {
    assert.throws(() => post(teacher, 'lessons', { ...lesson, room }), { status: 400 })
    assert.throws(() => post(teacher, 'lessons', { ...lesson, kind: 'recording', recording: room }), {
      status: 400,
    })
  }
  post(teacher, 'lessons', lesson)
  const [first] = view(student).lessons
  assert.match(first.room, /^https:\/\/meet\.jit\.si\/Classwell-[a-z0-9-]{36}$/)
  assert.deepEqual(view(outsider).lessons, [])
  assert.equal(view(parent).lessons, undefined)
  assert.throws(() => post(teacher, 'lessons', lesson), { status: 409 })
  post(teacher, 'lessons', { ...lesson, startsAt: minute(120) })
  assert.notEqual(view(teacher).lessons[0].room, first.room)
  assert.equal(view(student).lessons[0].room, '')
  const recording = 'https://media.example/lesson.mp4'
  patch(teacher, 'lessons', first.id, { ...lesson, recording, room: first.room, revision: 1 })
  assert.equal(view(student).lessons[1].recording, recording)
  assert.throws(() => remove(teacher, 'lessons', first.id, { revision: 1 }), { status: 409 })
  remove(teacher, 'lessons', first.id, { revision: 2 })
  post(teacher, 'lessons', { ...lesson, kind: 'recording', recording })
  assert.equal(view(student).lessons[1].recording, recording)
  db.prepare('DELETE FROM teacher_subjects WHERE teacherId=?').run(teacher.id)
  assert.deepEqual(view(teacher).lessons, [])
  assert.deepEqual(view(student).lessons, [])
})

test('forum topics, replies, pagination and teacher moderation enforce current class boundaries', (t) => {
  const { db, post, patch, remove, get, view, group } = setup(t)
  const question = { ...group, title: 'Fractions', body: 'How does this work?' }
  post(student, 'discussions', question)
  const [topic] = view(teacher).discussions
  const reply = { discussionId: topic.id, body: 'Answer' }
  assert.equal(get(teacher, 'discussions', topic.id).body, question.body)
  assert.equal(view(teacher).discussions[0].body, undefined)
  assert.throws(() => post(outsider, 'discussions', question), { status: 403 })
  assert.throws(() => post(outsider, 'replies', reply), { status: 404 })
  assert.throws(() => get(outsider, 'discussions', topic.id), { status: 404 })
  assert.throws(() => get(parent, 'discussions', topic.id), { status: 403 })
  assert.throws(() => post(student, 'replies', { ...reply, body: ' ' }), { status: 400 })
  for (let i = 0; i < 31; i++) post(teacher, 'replies', { ...reply, body: 'Answer ' + i })
  const thread = get(student, 'discussions', topic.id)
  assert.equal(thread.replies.length, 30)
  assert.equal(get(student, 'replies', thread.previous).replies[0].body, 'Answer 0')
  assert.throws(() => get(outsider, 'replies', thread.previous), { status: 404 })
  assert.throws(() => remove(student, 'replies', thread.previous), { status: 403 })
  assert.throws(() => remove(student, 'discussions', topic.id, { revision: 32 }), { status: 403 })
  remove(teacher, 'replies', thread.previous)
  assert.throws(() => patch(student, 'discussions', topic.id, { revision: 33, locked: true }), {
    status: 403,
  })
  patch(teacher, 'discussions', topic.id, { revision: 33, locked: true })
  assert.throws(() => post(student, 'replies', reply), { status: 409 })
  patch(teacher, 'discussions', topic.id, { revision: 34, locked: false })
  post(student, 'replies', reply)
  db.prepare('UPDATE users SET classId=NULL WHERE id=?').run(student.id)
  assert.throws(() => get(student, 'discussions', topic.id), { status: 404 })
  remove(teacher, 'discussions', topic.id, { revision: 36 })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM discussion_replies').get().n, 0)
})

test('video meeting invitations generate unique HTTPS rooms for linked participants', (t) => {
  const { db } = setup(t)
  const input = {
    contactId: teacher.id,
    studentId: student.id,
    video: true,
    topic: 'Progress',
    minutes: 20,
    startsAt: minute(120),
  }
  assert.throws(
    () => appointment(db, parent, 'POST', 'meetings', null, { ...input, location: 'javascript:alert(1)' }),
    { status: 400 },
  )
  appointment(db, parent, 'POST', 'meetings', null, input)
  const [meeting] = readMeetings(db, teacher).meetings
  assert.match(meeting.location, /^https:\/\/meet\.jit\.si\/Classwell-/)
  appointment(db, teacher, 'PATCH', 'meetings', meeting.id, { revision: 1, action: 'accept' })
  assert.equal(readMeetings(db, parent).meetings[0].location, meeting.location)
  assert.deepEqual(readMeetings(db, other).meetings, [])
})

function calendar(t) {
  const { db, lesson, post, patch, remove, view } = setup(t)
  const start = Date.parse(minute(1440).slice(0, 10) + 'T16:00:00Z')
  const at = (offset) => new Date(start + offset * 60000).toISOString()
  const slot = (offset) => ({ location: 'Office', startsAt: at(offset), minutes: 30 })
  const request = (offset, extra) =>
    appointment(db, parent, 'POST', 'meetings', null, {
      contactId: teacher.id,
      studentId: student.id,
      topic: 'Progress',
      ...slot(offset),
      ...extra,
    })
  const meeting = () => readMeetings(db, parent).meetings[0]
  const change = (user, action, extra) => {
    const { id, revision } = meeting()
    appointment(db, user, 'PATCH', 'meetings', id, { revision, action, ...extra })
  }
  const schedule = (offset, extra) => post(teacher, 'lessons', { ...lesson, startsAt: at(offset), ...extra })
  return { db, slot, request, meeting, change, schedule, lesson, patch, remove, view }
}

test('accepted meetings block live class creation and edits, allowing adjacent classes or cancellation', (t) => {
  const { request, change, schedule, lesson, slot, view, patch } = calendar(t)
  request(0)
  change(teacher, 'accept')
  for (const offset of [-44, 0, 29]) {
    assert.throws(() => schedule(offset), { status: 409, message: /parent meeting.*16:00.*16:30 UTC/ })
  }
  assert.deepEqual(view(student).lessons, [])
  schedule(-45)
  schedule(30)
  const [after] = view(teacher).lessons
  const move = () =>
    patch(teacher, 'lessons', after.id, { ...lesson, startsAt: slot(15).startsAt, revision: after.revision })
  assert.throws(move, { status: 409, message: /parent meeting/ })
  assert.deepEqual(view(teacher).lessons[0], after)
  change(parent, 'cancel')
  move()
  assert.equal(view(student).lessons[0].startsAt, slot(15).startsAt)
})

test('a live class blocks overlapping requests, late acceptance and moves until the class is removed', (t) => {
  const { request, change, schedule, meeting, slot, view, remove } = calendar(t)
  request(0)
  schedule(0)
  assert.throws(() => change(teacher, 'accept'), { status: 409, message: /16:00.*16:45 UTC/ })
  assert.equal(meeting().status, 'Pending')
  change(teacher, 'decline')
  for (const offset of [-29, 0, 44]) {
    assert.throws(() => request(offset), { status: 409, message: /16:00.*16:45 UTC/ })
  }
  request(-30)
  change(teacher, 'accept')
  assert.throws(() => change(parent, 'reschedule', slot(15)), { status: 409 })
  change(parent, 'reschedule', slot(45))
  // The proposed time is still open, and the confirmed appointment stays reserved.
  schedule(45)
  assert.throws(() => schedule(-45), { status: 409, message: /parent meeting/ })
  const unchanged = meeting()
  assert.throws(() => change(teacher, 'acceptChange'), { status: 409, message: /16:45.*17:30 UTC/ })
  assert.deepEqual(meeting(), unchanged)
  const [later] = view(teacher).lessons
  remove(teacher, 'lessons', later.id, { revision: later.revision })
  change(teacher, 'acceptChange')
  assert.equal(meeting().startsAt, slot(45).startsAt)
  schedule(-45)
})

test('offers are hidden during a class and immediately protect their time once booked', (t) => {
  const { db, request, schedule, slot, view, remove } = calendar(t)
  appointment(db, teacher, 'POST', 'meetings', null, { ...slot(0), action: 'offer' })
  const offers = () => readMeetings(db, parent).meetingSlots
  const book = { action: 'book', slotId: offers()[0].id, timeZone: 'Asia/Karachi' }
  schedule(0)
  assert.deepEqual(offers(), [])
  assert.throws(() => request(0, book), { status: 409, message: /21:00.*21:45 Asia\/Karachi/ })
  const [live] = view(teacher).lessons
  remove(teacher, 'lessons', live.id, { revision: live.revision })
  request(0, book)
  assert.throws(() => schedule(0, { timeZone: 'invalid' }), { status: 409, message: /16:00.*16:30 UTC/ })
  schedule(0, { kind: 'recording', recording: 'https://media.example/recording.mp4' })
})

test('bus tracking is explicit, limited to linked riders and stale, stopped or reassigned trips cannot continue', (t) => {
  const { db, patch, get, view } = setup(t)
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  add('vehicles', { name: 'Yellow', plate: 'TEST-123', capacity: 30 })
  add('vehicles', { name: 'Red', plate: 'TEST-456', capacity: 30 })
  add('routes', { name: 'Park', vehicleId: 'VEH-001', stops: [{ name: 'North' }] })
  add('riders', { studentId: student.id, routeId: 'RTE-001', stopId: 'STP-001' })
  const bus = view(parent).buses[0]
  const route = bus.id
  const fix = {
    lease: randomUUID(),
    action: 'start',
    vehicleId: 'VEH-001',
    latitude: 30.1234,
    longitude: 50.9876,
    accuracy: 9,
    capturedAt: Date.now() - 1000,
  }
  assert.equal(get(parent, 'tracking', route).position, null)
  assert.throws(() => patch(parent, 'tracking', route, fix), { status: 403 })
  assert.throws(() => get(student, 'tracking', route), { status: 403 })
  assert.throws(() => get(other, 'tracking', route), { status: 404 })
  for (const invalid of [
    { latitude: 91 },
    { longitude: 181 },
    { accuracy: -1 },
    { capturedAt: Date.now() - 90000 },
  ])
    assert.throws(() => patch(admin, 'tracking', route, { ...fix, ...invalid }), { status: 400 })
  patch(admin, 'tracking', route, fix)
  assert.throws(() => patch(admin, 'tracking', route, fix), { status: 409 })
  const position = get(parent, 'tracking', route).position
  assert.equal(position.latitude, 30.1234)
  assert.equal(position.lease, undefined)
  assert.ok(!JSON.stringify(view(parent)).includes('30.1234'))
  const update = { ...fix, action: 'update', latitude: 30.2, capturedAt: Date.now() }
  assert.throws(() => patch(admin, 'tracking', route, { ...update, lease: randomUUID() }), { status: 409 })
  patch(admin, 'tracking', route, update)
  assert.equal(get(parent, 'tracking', route).position.latitude, 30.2)
  db.prepare('UPDATE bus_positions SET updatedAt=?').run(Date.now() - 76000)
  assert.equal(get(parent, 'tracking', route).position, null)
  assert.throws(() => patch(admin, 'tracking', route, update), { status: 409 })
  patch(admin, 'tracking', route, fix)
  assert.throws(() => patch(admin, 'tracking', route, { action: 'stop', tripId: position.id }), {
    status: 409,
  })
  patch(admin, 'tracking', route, { action: 'stop', lease: fix.lease })
  assert.equal(get(parent, 'tracking', route).position, null)
  assert.throws(() => patch(admin, 'tracking', route, update), { status: 409 })
  patch(admin, 'tracking', route, fix)
  editRecord(db, 'PATCH', 'routes', route, { vehicleId: 'VEH-002' })
  assert.equal(get(parent, 'tracking', route).position, null)
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.deepEqual(view(parent).buses, [])
  assert.throws(() => get(parent, 'tracking', route), { status: 404 })
})

test('directory and session edits cannot silently discard online learning history', (t) => {
  const { db, post, lesson, group } = setup(t)
  post(teacher, 'lessons', lesson)
  post(student, 'discussions', { ...group, title: 'Question', body: 'Please review exercise two.' })
  for (const [collection, id] of [
    ['classes', group.classId],
    ['subjects', group.subjectId],
    ['teachers', teacher.id],
    ['students', student.id],
  ]) {
    assert.throws(() => editRecord(db, 'DELETE', collection, id), { status: 409 })
  }
  assert.throws(() => editRecord(db, 'PATCH', 'classes', group.classId, { subjectIds: [] }), { status: 409 })
  editRecord(db, 'POST', 'academics', null, {
    name: 'Future',
    startDate: '2091-01-01',
    endDate: '2091-12-31',
    active: true,
  })
  assert.throws(() => editRecord(db, 'DELETE', 'academics', group.sessionId), /online classes/)
  assert.equal(db.prepare('SELECT count(*) AS total FROM discussions').get().total, 1)
  assert.equal(db.prepare('SELECT count(*) AS total FROM live_lessons').get().total, 1)
})
