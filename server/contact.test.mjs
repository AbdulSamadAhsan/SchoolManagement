import assert from 'node:assert/strict'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { edit, read, readChat } from './contact.mjs'
import { readMessages } from './messages.mjs'

const teacher = { id: 'TCH-001', role: 'teacher' }
const student = { id: 'STU-001', role: 'student' }
const parent = { id: 'PAR-001', role: 'parent' }
const other = { id: 'STU-002', role: 'student' }
const admin = { id: 'ADM-001', role: 'admin' }
const tomorrow = (offset) => new Date((Math.floor(Date.now() / 60000) + 1440 + offset) * 60000).toISOString()
function setup(t) {
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const bootstrap = { admin: hash, teacher: hash, student: hash, parent: hash }
  const db = openDatabase({ dbPath: ':memory:', demo: true, bootstrap })
  t.after(() => db.close())
  const view = (user) => read(db, user)
  const post = (user, collection, input) => edit(db, user, 'POST', collection, null, input)
  const patch = (user, collection, id, input) => edit(db, user, 'PATCH', collection, id, input)
  const send = (user, body) =>
    post(user, 'chat', { studentId: student.id, contactId: user === teacher ? student.id : teacher.id, body })
  const request = {
    studentId: student.id,
    contactId: teacher.id,
    topic: 'Progress review',
    location: 'Office',
    startsAt: tomorrow(0),
    minutes: 30,
  }
  const enable = (id) => db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, id)
  return { db, view, post, patch, send, request, enable }
}

test('student chat is private by assignment, distinct from parent conversations, with paged history and read receipts', (t) => {
  const { db, view, send, patch, enable } = setup(t)
  enable(other.id)
  assert.equal(view(teacher).chats.length, 2)
  assert.equal(view(student).chats[0].contactId, teacher.id)
  assert.equal(view(parent).chats, undefined)
  assert.deepEqual(view(admin), {})
  for (let i = 1; i <= 52; i++) send(student, 'Message ' + i)
  const latest = view(teacher).chats[0].latest
  assert.equal(view(teacher).chats[0].unread, 52)
  assert.equal(view(other).chats[0].latest, undefined)
  assert.equal(readMessages(db, teacher).conversations[0].latest, undefined)
  assert.equal(readMessages(db, parent).conversations[0].latest, undefined)
  const recent = readChat(db, teacher, latest.id)
  assert.equal(recent.messages.length, 50)
  assert.equal(readChat(db, student, recent.previous).messages.length, 2)
  send(student, 'More')
  patch(teacher, 'chat', latest.id, { read: true })
  assert.equal(view(teacher).chats[0].unread, 1)
  send(teacher, 'Reply')
  assert.equal(view(student).chats[0].latest.body, 'Reply')
  assert.equal(view(student).chats[0].unread, 1)
  assert.throws(() => readChat(db, other, latest.id), { status: 404 })
  assert.throws(() => readChat(db, parent, latest.id), { status: 403 })
  assert.throws(() => patch(other, 'chat', latest.id, { read: true }), { status: 404 })
})

test('rejects impersonation and hides chat and meetings immediately on loss of a teaching relationship', (t) => {
  const { db, view, post, patch, send, request } = setup(t)
  for (const body of ['', '  ', null, 'x'.repeat(2001)])
    assert.throws(() => send(student, body), { status: 400 })
  assert.throws(() => post(student, 'chat', { studentId: other.id, contactId: teacher.id, body: 'Hello' }), {
    status: 403,
  })
  assert.throws(
    () =>
      post(teacher, 'chat', {
        studentId: student.id,
        contactId: student.id,
        sender: 'student',
        body: 'Hello',
      }),
    { status: 400 },
  )
  assert.throws(() => send(parent, 'Nothing'), { status: 403 })
  send(teacher, 'Welcome')
  post(parent, 'meetings', request)
  const message = view(student).chats[0].latest
  const meeting = view(parent).meetings[0]
  db.prepare('DELETE FROM teacher_subjects WHERE teacherId=?').run(teacher.id)
  assert.deepEqual(view(teacher).chats, [])
  assert.deepEqual(view(student).chats, [])
  assert.deepEqual(view(parent).meetings, [])
  assert.throws(() => send(student, 'More'), { status: 403 })
  assert.throws(() => readChat(db, teacher, message.id), { status: 404 })
  assert.throws(() => patch(teacher, 'meetings', meeting.id, { action: 'accept', revision: 1 }), {
    status: 404,
  })
  assert.throws(() => post(parent, 'meetings', request), { status: 403 })
})

test('both parties can request meetings and only recipients can accept, decline or make a counterproposal', (t) => {
  const { db, view, post, patch, request } = setup(t)
  assert.throws(() => post(student, 'meetings', request), { status: 403 })
  assert.throws(() => post(parent, 'meetings', { ...request, studentId: other.id }), { status: 403 })
  assert.throws(() => post(parent, 'meetings', { ...request, startsAt: tomorrow(-2000) }), { status: 400 })
  assert.throws(() => post(parent, 'meetings', { ...request, minutes: 21 }), { status: 400 })
  post(parent, 'meetings', request)
  const meeting = view(teacher).meetings[0]
  assert.equal(meeting.status, 'Pending')
  assert.equal(view(student).meetings, undefined)
  assert.throws(() => post(parent, 'meetings', request), { status: 409 })
  assert.throws(() => patch(parent, 'meetings', meeting.id, { action: 'accept', revision: 1 }), {
    status: 403,
  })
  assert.throws(() => patch(teacher, 'meetings', meeting.id, { action: 'cancel', revision: 1 }), {
    status: 403,
  })
  patch(teacher, 'meetings', meeting.id, {
    action: 'propose',
    revision: 1,
    startsAt: tomorrow(30),
    minutes: 20,
    location: 'Room 1',
  })
  const revised = view(parent).meetings[0]
  assert.equal(revised.requesterId, teacher.id)
  assert.equal(revised.location, 'Room 1')
  assert.throws(() => patch(parent, 'meetings', meeting.id, { action: 'accept', revision: 1 }), {
    status: 409,
  })
  patch(parent, 'meetings', meeting.id, { action: 'accept', revision: 2, response: 'See you there' })
  assert.equal(view(teacher).meetings[0].status, 'Scheduled')
  assert.equal(view(teacher).meetings[0].response, 'See you there')
  patch(parent, 'meetings', meeting.id, { action: 'cancel', revision: 3 })
  assert.equal(view(teacher).meetings[0].status, 'Cancelled')
  post(teacher, 'meetings', { ...request, contactId: parent.id })
  const next = view(parent).meetings[0]
  patch(parent, 'meetings', next.id, { action: 'decline', revision: 1 })
  assert.equal(view(teacher).meetings.find((r) => r.id === next.id).status, 'Declined')
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.deepEqual(view(teacher).meetings, [])
})

test('scheduled meetings prevent double booking during requests and confirmations', (t) => {
  const { db, enable, view, post, patch, request } = setup(t)
  const second = { id: 'PAR-002', role: 'parent' }
  enable(second.id)
  db.prepare('INSERT OR IGNORE INTO parent_students VALUES (?,?)').run(second.id, other.id)
  post(parent, 'meetings', request)
  const first = view(parent).meetings[0]
  post(second, 'meetings', { ...request, studentId: other.id, startsAt: tomorrow(20) })
  const next = view(second).meetings[0]
  assert.throws(() => patch(second, 'meetings', first.id, { action: 'cancel', revision: 1 }), { status: 404 })
  patch(teacher, 'meetings', first.id, { action: 'accept', revision: 1 })
  assert.throws(() => patch(teacher, 'meetings', next.id, { action: 'accept', revision: 1 }), { status: 409 })
  assert.throws(
    () => post(second, 'meetings', { ...request, studentId: other.id, startsAt: tomorrow(-15) }),
    { status: 409 },
  )
  post(parent, 'meetings', { ...request, startsAt: first.endsAt })
})

test('slots are scoped to current families, book once and become ordinary cancellable appointments', (t) => {
  const { db, view, post, patch, request, enable } = setup(t)
  const second = { id: 'PAR-002', role: 'parent' }
  enable(second.id)
  db.prepare('INSERT OR IGNORE INTO parent_students VALUES (?,?)').run(second.id, other.id)
  const offer = { action: 'offer', startsAt: request.startsAt, minutes: 30, video: true }
  const send = (as, body) => post(as, 'meetings', body)
  assert.throws(() => send(parent, offer), { status: 403 })
  send(teacher, offer)
  const [slot] = view(parent).meetingSlots
  assert.equal(slot.location, 'Video meeting')
  assert.equal(view(student).meetingSlots, undefined)
  assert.throws(() => send(teacher, offer), { status: 409 })
  assert.throws(() => send(parent, request), { status: 409 })
  const book = {
    action: 'book',
    slotId: slot.id,
    contactId: teacher.id,
    topic: 'Learning plan',
    studentId: student.id,
  }
  assert.throws(() => send(teacher, book), { status: 403 })
  assert.throws(() => send(parent, { ...book, studentId: other.id }), { status: 403 })
  assert.throws(() => send(parent, { action: 'withdraw', slotId: slot.id }), { status: 403 })
  send(parent, { ...book, startsAt: tomorrow(60), location: 'Tampered' })
  const [scheduled] = view(teacher).meetings
  assert.equal(scheduled.status, 'Scheduled')
  assert.equal(scheduled.startsAt, offer.startsAt)
  assert.match(scheduled.location, /^https:\/\/meet\.jit\.si\//)
  assert.deepEqual(view(second).meetingSlots, [])
  assert.deepEqual(view(second).meetings, [])
  assert.throws(() => send(second, { ...book, studentId: other.id }), { status: 409 })
  assert.throws(() => send(teacher, offer), { status: 409 })
  patch(parent, 'meetings', scheduled.id, { action: 'cancel', revision: scheduled.revision })
  assert.deepEqual(view(teacher).meetingSlots, [])
  send(teacher, offer)
  const [next] = view(parent).meetingSlots
  assert.notEqual(next.id, slot.id)
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.deepEqual(view(parent).meetingSlots, [])
  assert.throws(() => send(parent, { ...book, slotId: next.id }), { status: 403 })
  send(teacher, { action: 'withdraw', slotId: next.id })
  assert.deepEqual(view(teacher).meetingSlots, [])
})

test('new timetable and leave conflicts hide offers and prevent stale bookings or acceptance', (t) => {
  const { db, view, post, patch, request } = setup(t)
  const day = tomorrow(0).slice(0, 10)
  const start = day + 'T09:00:00.000Z'
  const offer = { action: 'offer', startsAt: start, minutes: 30, location: 'Office' }
  const send = (as, body) => post(as, 'meetings', body)
  send(teacher, offer)
  const [slot] = view(parent).meetingSlots
  const book = { ...request, action: 'book', slotId: slot.id }
  const { subjectId, classId } = db
    .prepare(
      'SELECT subjectId,classId FROM teacher_subjects JOIN subject_classes USING(subjectId) WHERE teacherId=?',
    )
    .get(teacher.id)
  db.prepare('UPDATE academic_sessions SET endDate=? WHERE active=1').run(day)
  db.prepare(
    `INSERT INTO periods (id,sessionId,classId,subjectId,day,startTime,endTime,room)
    VALUES ('TEST',(SELECT id FROM academic_sessions WHERE active=1),?,?,?,'09:15','10:00','A')`,
  ).run(classId, subjectId, new Date(day).getUTCDay() || 7)
  assert.deepEqual(view(parent).meetingSlots, [])
  assert.equal(view(teacher).meetingSlots[0].blocked, true)
  assert.throws(() => send(parent, book), { status: 409 })
  assert.throws(() => send(teacher, { ...offer, startsAt: day + 'T09:30:00.000Z' }), { status: 409 })
  send(parent, { ...request, startsAt: day + 'T10:00:00.000Z' })
  const [pending] = view(teacher).meetings
  db.exec("DELETE FROM periods WHERE id='TEST'")
  assert.equal(view(parent).meetingSlots.length, 1)
  db.prepare(
    `INSERT INTO leave_requests(id,teacherId,type,startDate,endDate,reason,submittedAt,status,resolvedAt)
      VALUES ('TEST',?,'sick',?,?,'Private reason',?,'approved',?)`,
  ).run(teacher.id, day, day, start, start)
  assert.deepEqual(view(parent).meetingSlots, [])
  assert.throws(() => send(parent, book), { status: 409 })
  assert.throws(() => patch(teacher, 'meetings', pending.id, { action: 'accept', revision: 1 }), {
    status: 409,
  })
  // Use the next midnight so the test stays independent of the current UTC time.
  const nextDay = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
  db.prepare("UPDATE leave_requests SET startDate=?,endDate=? WHERE id='TEST'").run(nextDay, nextDay)
  assert.throws(() => send(teacher, { ...offer, startsAt: day + 'T23:45:00.000Z' }), { status: 409 })
  send(teacher, { ...offer, startsAt: day + 'T23:30:00.000Z' })
})

test('confirmed meeting survives withdrawal, rejection and conflicts until a second person agrees', async (t) => {
  const { db, post, patch, view, request } = setup(t)
  const dispatch = await import('./dispatch.mjs')
  dispatch.edit(db, parent, 'POST', 'dispatch', null, {
    action: 'settings',
    revision: 0,
    push: true,
    email: true,
    routing: { meetings: { push: true, email: false } },
  })
  post(parent, 'meetings', request)
  const current = () => view(parent).meetings[0]
  const id = current().id
  const change = (user, action, other = {}) =>
    patch(user, 'meetings', id, { action, revision: current().revision, ...other })
  change(teacher, 'accept')
  const original = current()
  const next = { startsAt: tomorrow(120), minutes: 45, location: 'Library', response: 'Different time?' }
  change(teacher, 'reschedule', next)
  assert.equal(current().startsAt, original.startsAt)
  assert.equal(current().change.startsAt, next.startsAt)
  assert.equal(current().status, 'Scheduled')
  assert.equal(current().change.note, next.response)
  assert.throws(() => change(teacher, 'acceptChange'), { status: 403 })
  assert.throws(() => change(parent, 'withdrawChange'), { status: 403 })
  assert.throws(() => change(parent, 'reschedule', next), { status: 409 })
  assert.throws(() => post(parent, 'meetings', request), { status: 409 })
  post(teacher, 'meetings', { ...next, action: 'offer' })
  assert.throws(() => change(parent, 'acceptChange'), { status: 409 })
  post(teacher, 'meetings', { action: 'withdraw', slotId: view(teacher).meetingSlots[0].id })
  change(parent, 'declineChange')
  assert.equal(current().change, undefined)
  assert.equal(current().startsAt, original.startsAt)
  change(parent, 'reschedule', next)
  change(parent, 'withdrawChange')
  assert.equal(current().change, undefined)
  assert.equal(current().startsAt, original.startsAt)
  change(teacher, 'reschedule', next)
  change(parent, 'acceptChange')
  assert.equal(current().location, 'Library')
  assert.equal(current().startsAt, next.startsAt)
  assert.equal(current().change, undefined)
  assert.throws(() => change(parent, 'acceptChange'), { status: 409 })
  dispatch.claim(db)
  const inbox = (user) => dispatch.read(db, user).dispatch.items.filter((i) => i.topic === 'meetings')
  assert.ok(inbox(parent).length >= 2)
  assert.equal(inbox(parent)[0].mailStatus, 'Off')
  assert.equal(inbox(parent)[0].pushStatus, 'Demo')
  assert.match(inbox(teacher)[0].detail, /confirmed/)
  db.exec("DELETE FROM teacher_subjects WHERE teacherId='TCH-001'")
  assert.deepEqual(inbox(teacher), [])
  assert.deepEqual(inbox(parent), [])
})
