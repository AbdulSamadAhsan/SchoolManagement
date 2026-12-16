import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit, read } from './publications.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const notice = { title: 'Arts festival', message: 'Open to everyone.\r\nDoors open at 10.' }
const certificate = {
  recipientId: 'STU-001',
  title: 'Participation',
  statement: 'In recognition of participation in the festival.',
  signatory: 'Principal',
}

function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  editRecord(db, 'POST', 'classes', null, { name: 'Grade 4' })
  editRecord(db, 'POST', 'students', null, { name: 'Casey', classId: 'CLS-001' })
  editRecord(db, 'POST', 'teachers', null, { name: 'Taylor' })
  editRecord(db, 'POST', 'parents', null, { name: 'Sam' })
  return db
}

test('notice board limits publication dates and audiences even when accessing state directly', (t) => {
  const db = school(t)
  const today = new Date().toISOString().slice(0, 10)
  const post = (data) => edit(db, admin, 'POST', 'notices', null, { ...notice, ...data })
  post({ endDate: today })
  post({ title: 'Staff meeting', audience: 'teacher' })
  post({ title: 'Open house', audience: 'parent' })
  post({ title: 'School trip', audience: 'student', publishDate: '9999-06-01' })
  post({ title: 'School play', publishDate: '2000-04-01', endDate: '2000-04-30' })
  const all = readState(db, false, admin.id).notices
  assert.equal(all.length, 5)
  assert.equal(all[0].status, 'Scheduled')
  assert.equal(all.at(-1).status, 'Expired')
  assert.equal(all.find((n) => n.id === 'NTC-001').message, 'Open to everyone.\nDoors open at 10.')
  const titles = (id) => readState(db, false, id).notices.map((n) => n.title)
  assert.deepEqual(titles('TCH-001'), ['Staff meeting', notice.title])
  assert.deepEqual(titles('PAR-001'), ['Open house', notice.title])
  assert.deepEqual(titles('STU-001'), [notice.title])
  assert.equal(readState(db, false).notices, undefined)
  edit(db, admin, 'PATCH', 'notices', 'NTC-004', { publishDate: today })
  assert.deepEqual(titles('STU-001'), ['School trip', notice.title])
  edit(db, admin, 'DELETE', 'notices', 'NTC-004')
  assert.deepEqual(titles('STU-001'), [notice.title])
  assert.throws(() => edit(db, admin, 'DELETE', 'notices', 'NTC-004'), { status: 404 })
})

test('malformed notices, invalid recipients and unauthorized publication leave no history', (t) => {
  const db = school(t)
  for (const role of ['teacher', 'student', 'parent']) {
    assert.throws(() => edit(db, { role }, 'POST', 'notices', null, notice), { status: 403 })
    assert.throws(() => edit(db, { role }, 'POST', 'certificates', null, certificate), { status: 403 })
  }
  for (const data of [
    { publishDate: '2030-02-29' },
    { publishDate: '2032-06-01', endDate: '2032-05-31' },
    { audience: 'teachers' },
    { title: '' },
    { message: 1 },
    { message: 'a'.repeat(2401) },
    { message: ' \n ' },
  ])
    assert.throws(() => edit(db, admin, 'POST', 'notices', null, { ...notice, ...data }), { status: 400 })
  for (const recipientId of ['ADM-001', 'PAR-001', 'TCH-002']) {
    assert.throws(() => edit(db, admin, 'POST', 'certificates', null, { ...certificate, recipientId }), {
      status: 404,
    })
  }
  assert.throws(() => edit(db, admin, 'POST', 'certificates', null, { ...certificate, statement: '' }), {
    status: 400,
  })
  assert.deepEqual(read(db, admin), { notices: [], certificates: [] })
  assert.equal(
    readState(db, false, admin.id).activity.some((a) => a.kind === 'publication'),
    false,
  )
})

test('issued certificates preserve recipient details, remain private and support one permanent revocation', (t) => {
  const db = school(t)
  edit(db, admin, 'POST', 'certificates', null, {
    ...certificate,
    recipient: 'Incorrect name',
    id: 'CRT-777',
  })
  edit(db, admin, 'POST', 'certificates', null, { ...certificate, recipientId: 'TCH-001' })
  const visible = (id) => readState(db, false, id).certificates.map((c) => c.id)
  assert.deepEqual(visible('STU-001'), ['CRT-001'])
  assert.deepEqual(visible('TCH-001'), ['CRT-002'])
  assert.deepEqual(visible('PAR-001'), [])
  editRecord(db, 'PATCH', 'parents', 'PAR-001', { studentIds: ['STU-001'] })
  assert.deepEqual(visible('PAR-001'), ['CRT-001'])
  editRecord(db, 'PATCH', 'students', 'STU-001', { name: 'New name', classId: null })
  editRecord(db, 'DELETE', 'teachers', 'TCH-001')
  const [teacher, student] = readState(db, false, admin.id).certificates
  assert.equal(teacher.recipient, 'Taylor')
  assert.equal(student.id, 'CRT-001')
  assert.equal(student.recipient, 'Casey')
  assert.equal(student.className, 'Grade 4')
  assert.throws(() => edit(db, admin, 'DELETE', 'certificates', student.id), { status: 405 })
  const revoke = (data) => edit(db, admin, 'PATCH', 'certificates', student.id, data)
  assert.throws(() => revoke({ reason: '' }), { status: 400 })
  assert.throws(() => revoke({ reason: 'Test', title: 'Invalid change' }), { status: 400 })
  revoke({ reason: 'Issued by mistake' })
  assert.throws(() => revoke({ reason: 'Second attempt' }), { status: 409 })
  assert.deepEqual(visible('PAR-001'), [])
  assert.deepEqual(visible('STU-001'), [])
  const updated = readState(db, false, admin.id)
  assert.equal(updated.activity[0].kind, 'publication')
  assert.ok(updated.certificates[1].revokedOn)
  assert.equal(updated.certificates[1].reason, 'Issued by mistake')
  assert.equal(updated.certificates[0].revokedOn, null)
})

test('school completion is student-only, snapshots the completion session and prints the original qualification', (t) => {
  const db = school(t)
  db.prepare(
    "INSERT INTO academic_sessions VALUES('ACY-025','Class of 2020','2019-09-01','2020-07-31',0)",
  ).run()
  db.prepare("INSERT INTO school_settings VALUES('branding',1,?)").run(
    JSON.stringify({ name: 'East Hill School' }),
  )
  const issue = (overrides) =>
    edit(db, admin, 'POST', 'certificates', null, {
      ...certificate,
      kind: 'completion',
      sessionId: 'ACY-025',
      qualification: 'Senior Diploma',
      completedOn: '2020-06-01',
      finalClass: 'Grade 12',
      ...overrides,
    })
  assert.throws(() => issue({ recipientId: 'TCH-001' }), /students/)
  assert.throws(() => issue({ completedOn: '2021-01-01' }), /completion date/)
  issue({})
  db.prepare("UPDATE school_settings SET data=? WHERE section='branding'").run(
    JSON.stringify({ name: 'Hill School' }),
  )
  const [issued] = readState(db, false, 'STU-001').certificates
  assert.equal(issued.title, 'School Completion Certificate')
  assert.equal(issued.className, 'Grade 12')
  assert.equal(issued.sessionName, 'Class of 2020')
  assert.deepEqual(
    { ...issued.completion },
    { schoolName: 'East Hill School', qualification: 'Senior Diploma', completedOn: '2020-06-01' },
  )
  assert.equal(readState(db, false, 'TCH-001').certificates.length, 0)
  assert.equal(readState(db, false, admin.id).students[0].classId, 'CLS-001')
  edit(db, admin, 'PATCH', 'certificates', issued.id, { reason: 'Replacement' })
  assert.equal(readState(db, false, 'STU-001').certificates.length, 0)
})
