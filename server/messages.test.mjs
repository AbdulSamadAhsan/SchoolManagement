import assert from 'node:assert/strict'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { readMessages, editMessage, readThread } from './messages.mjs'

const teacher = { id: 'TCH-001', role: 'teacher' }
const parent = { id: 'PAR-001', role: 'parent' }
const secondTeacher = { id: 'TCH-010', role: 'teacher' }
const secondParent = { id: 'PAR-002', role: 'parent' }
const studentId = 'STU-001'

function setup(t) {
  // These tests never sign in. Only the presence of credentials matters.
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const bootstrap = { admin: hash, teacher: hash, student: hash, parent: hash }
  const db = openDatabase({ dbPath: ':memory:', demo: true, bootstrap })
  t.after(() => db.close())
  const enable = (user) => db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, user.id)
  const send = (user, recipient, body, student = studentId) =>
    editMessage(db, user, 'POST', 'messages', null, {
      contactId: recipient.id,
      studentId: student,
      body,
    })
  const contacts = (user) => readMessages(db, user).conversations
  return { db, enable, send, contacts }
}

test('teacher and parent inboxes are private to both participants and the specific child', (t) => {
  const { db, enable, send, contacts } = setup(t)
  const before = db.prepare('SELECT count(*) AS n FROM activity').get().n
  assert.equal(contacts(teacher).length, 1)
  assert.equal(contacts(parent).length, 1)
  assert.equal(contacts(teacher)[0].studentId, studentId)
  assert.ok(!JSON.stringify(contacts(teacher)).includes('@'))
  assert.equal(contacts(parent)[0].latest, undefined)
  enable(secondTeacher)
  enable(secondParent)
  db.prepare('INSERT INTO parent_students VALUES (?,?)').run(parent.id, 'STU-002')
  db.prepare('INSERT INTO parent_students VALUES (?,?)').run(secondParent.id, studentId)
  send(teacher, parent, '  Please return\r\nthe form.  ')
  const [first] = contacts(parent)
  assert.equal(first.latest.body, 'Please return\nthe form.')
  assert.equal(first.latest.sender, 'teacher')
  assert.equal(first.unread, 1)
  assert.equal(contacts(teacher)[0].unread, 0)
  for (const user of [secondParent, secondTeacher]) {
    assert.ok(contacts(user).every((c) => !c.latest))
    assert.throws(() => readThread(db, user, first.latest.id), { status: 404 })
    assert.throws(() => editMessage(db, user, 'PATCH', 'messages', first.latest.id, { read: true }), {
      status: 404,
    })
  }
  send(parent, teacher, 'Done.')
  send(teacher, parent, 'Other child', 'STU-002')
  const [other, reply] = contacts(teacher)
  assert.equal(reply.latest.sender, 'parent')
  assert.equal(reply.unread, 1)
  assert.equal(other.studentId, 'STU-002')
  assert.equal(readThread(db, parent, other.latest.id).messages.length, 1)
  assert.deepEqual(
    readThread(db, teacher, reply.latest.id).messages.map((m) => m.body),
    ['Please return\nthe form.', 'Done.'],
  )
  assert.equal(db.prepare('SELECT count(*) AS n FROM activity').get().n, before)
})

test('contact discovery, history and writes track enrollment, subject links and enabled accounts', (t) => {
  for (const sql of [
    "DELETE FROM parent_students WHERE parentId='PAR-001'",
    "DELETE FROM teacher_subjects WHERE teacherId='TCH-001'",
    "DELETE FROM subject_classes WHERE classId='CLS-001'",
    "UPDATE users SET classId=NULL WHERE id='STU-001'",
    "UPDATE users SET password=NULL WHERE id='PAR-001'",
    "UPDATE users SET password=NULL WHERE id='TCH-001'",
  ]) {
    const { db, send, contacts } = setup(t)
    send(parent, teacher, 'Question')
    const { id } = contacts(parent)[0].latest
    db.exec(sql)
    assert.deepEqual(contacts(teacher), [])
    assert.deepEqual(contacts(parent), [])
    assert.throws(() => send(teacher, parent, 'Hello'), { status: 403 })
    assert.throws(() => send(parent, teacher, 'Hello'), { status: 403 })
    assert.throws(() => readThread(db, parent, id), { status: 404 })
    assert.throws(() => readThread(db, teacher, id), { status: 404 })
    assert.throws(() => editMessage(db, teacher, 'PATCH', 'messages', id, { read: true }), { status: 404 })
  }
  const { db, send } = setup(t)
  send(parent, teacher, 'Question')
  db.prepare('DELETE FROM users WHERE id=?').run(parent.id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n, 0)
})

test('a thread pages backward without gaps and read markers stop at the displayed message', (t) => {
  const { db, send, contacts } = setup(t)
  for (let i = 1; i <= 55; i++) send(teacher, parent, 'Note ' + i)
  const { latest, unread } = contacts(parent)[0]
  assert.equal(unread, 55)
  const recent = readThread(db, parent, latest.id)
  const earlier = readThread(db, parent, recent.previous)
  assert.equal(recent.messages.length, 50)
  assert.equal(earlier.previous, null)
  assert.deepEqual(
    [...earlier.messages, ...recent.messages].map((m) => m.body),
    Array.from({ length: 55 }, (_, i) => 'Note ' + (i + 1)),
  )
  send(teacher, parent, 'New')
  editMessage(db, parent, 'PATCH', 'messages', latest.id, { read: true })
  assert.equal(contacts(parent)[0].unread, 1)
  const { id } = contacts(parent)[0].latest
  editMessage(db, teacher, 'PATCH', 'messages', id, { read: true })
  assert.equal(contacts(parent)[0].unread, 1)
  editMessage(db, parent, 'PATCH', 'messages', id, { read: true })
  assert.equal(contacts(parent)[0].unread, 0)
})

test('messages reject impersonation, invalid text, unauthorized recipients and edits', (t) => {
  const { db, send, contacts } = setup(t)
  for (const user of [
    { role: 'student', id: studentId },
    { role: 'admin', id: 'ADM-001' },
  ]) {
    assert.deepEqual(readMessages(db, user), {})
    assert.throws(() => send(user, parent, 'Hello'), { status: 403 })
    assert.throws(() => readThread(db, user, 'MSG-001'), { status: 403 })
  }
  for (const body of [null, true, '   ', 'x'.repeat(2001), 'a\u0000b']) {
    assert.throws(() => send(teacher, parent, body), { status: 400 })
  }
  assert.throws(() => send(teacher, secondParent, 'Wrong recipient'), { status: 403 })
  assert.throws(() => send(parent, teacher, 'Wrong child', 'STU-002'), { status: 403 })
  assert.throws(
    () =>
      editMessage(db, parent, 'POST', 'messages', null, {
        contactId: teacher.id,
        studentId,
        body: 'Hello',
        sender: 'teacher',
      }),
    { status: 400 },
  )
  send(teacher, parent, 'x'.repeat(2000))
  const { latest } = contacts(teacher)[0]
  assert.equal(latest.body.length, 100)
  assert.throws(() => editMessage(db, parent, 'PATCH', 'messages', latest.id, { read: true, body: 'New' }), {
    status: 400,
  })
  assert.throws(() => editMessage(db, parent, 'DELETE', 'messages', latest.id, {}), { status: 405 })
  assert.equal(readThread(db, parent, latest.id).messages[0].body.length, 2000)
})
