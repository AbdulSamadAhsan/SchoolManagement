import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { gzipSync, gunzipSync } from 'node:zlib'
import { BlobPreconditionFailedError } from '@vercel/blob'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { editTeaching } from './teaching.mjs'
import { edit, claimAlerts, deliverAlerts } from './care.mjs'
import { commitAlerts } from './care-delivery.mjs'
import { checkDelivery } from './care-sms.mjs'
import { readState } from './state.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const teacher = { role: 'teacher', id: 'TCH-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const other = { role: 'parent', id: 'PAR-002' }
const student = { role: 'student', id: 'STU-001' }
const contact = {
  studentId: student.id,
  name: 'Lee',
  relationship: 'Uncle',
  phone: '+12025550104',
  pickup: true,
  untilDate: '2099-01-01',
}
function setup(t, dbPath = ':memory:') {
  const db = openDatabase({
    dbPath,
    demo: false,
    admin: { email: 'admin@test.invalid', password: randomBytes(3).toString('hex') },
  })
  t.after(() => {
    if (db.isOpen) db.close()
  })
  const add = (kind, data) => editRecord(db, 'POST', kind, null, data)
  add('classes', { name: 'Grade 3' })
  add('subjects', { name: 'Science', classIds: ['CLS-001'] })
  add('teachers', { name: 'Taylor', subjectIds: ['SUB-001'] })
  add('students', { name: 'Morgan', classId: 'CLS-001' })
  add('students', { name: 'Ali', classId: 'CLS-001' })
  add('parents', { name: 'Pat', studentIds: ['STU-001'] })
  add('parents', { name: 'Ashley', studentIds: ['STU-002'] })
  const post = (user, key, data) => edit(db, user, 'POST', key, null, data)
  const update = (user, key, id, data) => edit(db, user, 'PATCH', key, id, data)
  const view = (user) => readState(db, false, user.id).care
  const session = db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
  function mark(status, asTeacher = false, date = new Date().toISOString().slice(0, 10)) {
    const data = {
      sessionId: session.id,
      classId: 'CLS-001',
      date,
      records: [{ studentId: student.id, status }],
    }
    if (asTeacher) editTeaching(db, teacher.id, 'POST', 'register', null, data)
    else add('attendance', data)
  }
  return { db, post, update, view, mark, session }
}

test('complaints are private to their authors and admins, and parent feedback can be tracked and reopened', (t) => {
  const { post, update, view } = setup(t)
  const input = { title: 'Transport', type: 'Complaint', message: 'Late bus' }
  post(student, 'concerns', { ...input, studentId: 'STU-002' })
  const item = view(admin).concerns[0]
  assert.equal(item.studentId, student.id)
  assert.equal(item.status, 'Open')
  assert.equal(view(parent).concerns.length, 0)
  assert.equal(view(teacher), undefined)
  const reply = { revision: 1, message: 'We followed up.', status: 'Resolved' }
  assert.throws(() => update(parent, 'concerns', item.id, reply), { status: 404 })
  assert.throws(() => update(student, 'concerns', item.id, reply), { status: 403 })
  update(admin, 'concerns', item.id, reply)
  assert.equal(view(student).concerns[0].status, 'Resolved')
  assert.throws(() => update(admin, 'concerns', item.id, reply), { status: 409 })
  update(student, 'concerns', item.id, { revision: 2, message: 'Late again' })
  assert.deepEqual(
    view(admin).concerns[0].replies.map((r) => r.status),
    ['Open', 'Resolved', 'Open'],
  )
  const feedback = { ...input, type: 'Feedback', studentId: student.id, rating: 5 }
  assert.throws(() => post(student, 'concerns', feedback), { status: 400 })
  assert.throws(() => post(other, 'concerns', feedback), { status: 403 })
  assert.throws(() => post(parent, 'concerns', { ...feedback, rating: 6 }), { status: 400 })
  post(parent, 'concerns', feedback)
  assert.equal(view(admin).concerns.length, 2)
  assert.equal(view(parent).concerns[0].rating, 5)
  assert.equal(view(student).concerns.length, 1)
})

test('parental consent requires a signed response for the linked child and supports withdrawal and cancellation', (t) => {
  const { post, update, view } = setup(t)
  const form = {
    target: 'class',
    targetId: 'CLS-001',
    deadline: '2099-04-30',
    title: 'School trip',
    details: 'Visit the museum',
  }
  assert.throws(() => post(parent, 'consents', form), { status: 403 })
  assert.throws(() => post(admin, 'consents', { ...form, deadline: '2001-01-01' }), { status: 400 })
  post(admin, 'consents', form)
  assert.throws(() => post(admin, 'consents', form), { status: 409 })
  assert.equal(view(admin).consents.length, 2)
  assert.equal(view(parent).consents.length, 1)
  assert.equal(view(student).consents, undefined)
  const id = view(parent).consents[0].id
  const sign = { action: 'Approved', signature: 'Pat' }
  assert.throws(() => update(other, 'consents', id, sign), { status: 404 })
  assert.throws(() => update(parent, 'consents', id, { ...sign, signature: 'Ashley' }), { status: 400 })
  update(parent, 'consents', id, sign)
  assert.throws(() => update(parent, 'consents', id, sign), { status: 409 })
  assert.equal(view(parent).consents[0].status, 'Approved')
  update(parent, 'consents', id, { action: 'withdraw', previous: 'Approved' })
  assert.equal(view(parent).consents[0].status, 'Withdrawn')
  assert.equal(view(parent).consents[0].signature, 'Pat')
  update(admin, 'consents', view(other).consents[0].id, { action: 'cancel' })
  assert.equal(view(other).consents[0].status, 'Cancelled')
})

test('pickup authorization requires verification and ends after contact edits or loss of the parent link', (t) => {
  const { db, post, update, view } = setup(t)
  assert.throws(() => post(student, 'safety', contact), { status: 403 })
  assert.throws(() => post(other, 'safety', contact), { status: 403 })
  post(parent, 'safety', contact)
  const { id, status } = view(admin).contacts[0]
  assert.equal(status, 'Pending')
  assert.deepEqual(view(other).contacts, [])
  const approval = { action: 'Verified', revision: 1, checked: true }
  assert.throws(() => update(admin, 'safety', id, { ...approval, checked: false }), { status: 400 })
  assert.throws(() => update(other, 'safety', id, approval), { status: 404 })
  update(admin, 'safety', id, approval)
  assert.equal(view(parent).contacts[0].status, 'Verified')
  update(parent, 'safety', id, { ...contact, revision: 2, name: 'Max' })
  assert.equal(view(admin).contacts[0].status, 'Pending')
  assert.throws(() => update(admin, 'safety', id, approval), { status: 409 })
  update(admin, 'safety', id, { ...approval, revision: 3 })
  editRecord(db, 'PATCH', 'parents', parent.id, { studentIds: [] })
  assert.equal(view(admin).contacts[0].status, 'Removed')
  assert.deepEqual(view(parent).contacts, [])
})

test('admins create contacts for a specific linked family without granting pickup', (t) => {
  const { db, post, update, view } = setup(t)
  const input = { ...contact, parentId: parent.id, phone: '+1 (202) 555-0104' }
  assert.throws(() => post(teacher, 'safety', input), { status: 403 })
  assert.throws(() => post(admin, 'safety', contact), { status: 400 })
  assert.throws(() => post(admin, 'safety', { ...input, parentId: other.id }), { status: 403 })
  assert.throws(() => post(admin, 'safety', { ...input, action: 'Verified', checked: true }), { status: 403 })
  assert.throws(() => post(admin, 'safety', { ...input, status: 'Verified' }), { status: 400 })
  assert.deepEqual(view(admin).contacts, [])

  // Two parents share the same student, but only one owns this contact.
  editRecord(db, 'PATCH', 'parents', other.id, { studentIds: [student.id, 'STU-002'] })
  post(admin, 'safety', input)
  const [entry] = view(parent).contacts
  assert.equal(entry.parentId, parent.id)
  assert.equal(entry.parentName, 'Pat')
  assert.equal(entry.studentName, 'Morgan')
  assert.equal(entry.phone, contact.phone)
  assert.equal(entry.status, 'Pending')
  assert.equal(entry.reviewed, null)
  assert.deepEqual(view(other).contacts, [])
  assert.equal(view(student).contacts, undefined)
  assert.throws(() => update(other, 'safety', entry.id, { ...contact, revision: 1 }), { status: 404 })
  const editContact = (fields) => update(admin, 'safety', entry.id, { ...input, revision: 1, ...fields })
  assert.throws(() => editContact({ parentId: other.id }), { status: 403 })
  assert.throws(() => editContact({ studentId: 'STU-002' }), { status: 403 })
  assert.throws(() => editContact({ action: 'Verified', checked: true }), { status: 400 })
  update(parent, 'safety', entry.id, { ...contact, pickup: false, revision: 1 })
  assert.equal(view(admin).contacts[0].status, 'Emergency only')
})

test('admin edits to a parent contact reset pickup review and respect revisions and removals', (t) => {
  const { post, update, view } = setup(t)
  post(parent, 'safety', contact)
  const { id } = view(parent).contacts[0]
  const editContact = (data) => update(admin, 'safety', id, data)
  editContact({ revision: 1, action: 'Verified', checked: true, note: 'Identity checked' })
  const changes = {
    revision: 2,
    name: 'Alex',
    relationship: 'Aunt',
    phone: '+12025550105',
    pickup: true,
    untilDate: '2099-02-05',
  }
  assert.throws(() => editContact({ ...changes, phone: 'bad' }), { status: 400 })
  assert.equal(view(parent).contacts[0].status, 'Verified')
  editContact(changes)
  const [edited] = view(parent).contacts
  assert.equal(edited.name, changes.name)
  assert.equal(edited.relationship, changes.relationship)
  assert.equal(edited.phone, changes.phone)
  assert.equal(edited.untilDate, changes.untilDate)
  assert.equal(edited.status, 'Pending')
  assert.equal(edited.reviewed, null)
  assert.equal(edited.reviewer, null)
  assert.equal(edited.note, null)
  assert.throws(() => editContact(changes), { status: 409 })
  assert.throws(() => editContact({ action: 'remove', revision: 3 }), { status: 403 })
  editContact({ ...changes, revision: 3, pickup: false })
  const [emergency] = view(parent).contacts
  assert.equal(emergency.status, 'Emergency only')
  assert.equal(emergency.untilDate, null)
  update(parent, 'safety', id, { revision: 4, action: 'remove' })
  assert.throws(() => editContact({ ...changes, revision: 5 }), { status: 409 })
  assert.equal(view(admin).contacts[0].status, 'Removed')
})

function mockConfig(t) {
  const values = {
    TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32),
    TWILIO_AUTH_TOKEN: 'mock-only',
    TWILIO_FROM_NUMBER: '+12025550100',
  }
  for (const [key, value] of Object.entries(values)) {
    const prev = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (prev === undefined) delete process.env[key]
      else process.env[key] = prev
    })
  }
}

function optIn(post) {
  post(parent, 'alerts', { revision: 0, enabled: true, phone: '+12025550101' })
  post(admin, 'alerts', { revision: 0, enabled: true })
}

test('absence texting honors opt-in, active-day attendance, demo isolation, privacy and daily deduplication', async (t) => {
  mockConfig(t)
  const { db, post, view, mark, session } = setup(t)
  db.exec("UPDATE school SET mode='demo'")
  mark('absent')
  assert.deepEqual(claimAlerts(db), [])
  assert.equal(view(admin).alerts.log.length, 0)
  mark('present')
  optIn(post)
  const past =
    session.startDate === new Date().toISOString().slice(0, 10) ? session.endDate : session.startDate
  mark('absent', false, past)
  mark('late')
  mark('excused')
  assert.equal(view(admin).alerts.log.length, 0)
  mark('absent', true)
  const jobs = claimAlerts(db)
  assert.deepEqual(jobs, [])
  assert.equal(view(parent).alerts.log[0].status, 'Demo')
  assert.equal(view(admin).alerts.log[0].ending, '0101')
  assert.equal(view(admin).alerts.phone, undefined)
  assert.deepEqual(view(other).alerts.log, [])
  assert.equal(view(student).alerts, undefined)
  mark('present', true)
  mark('absent')
  assert.deepEqual(claimAlerts(db), [])
  assert.equal(view(admin).alerts.log.length, 1)
  let calls = 0
  await deliverAlerts(db, [{ id: 1 }], () => {
    calls++
  })
  assert.equal(calls, 0)
  post(parent, 'alerts', { revision: 1, enabled: false })
  assert.equal(view(parent).alerts.phone, '')
})

test('mocked SMS sends only after attendance is recorded and preserves ambiguous provider outcomes', async (t) => {
  mockConfig(t)
  const { db, post, mark, view } = setup(t)
  optIn(post)
  mark('absent')
  const jobs = claimAlerts(db)
  assert.equal(jobs.length, 1)
  assert.deepEqual(claimAlerts(db), [])
  let first
  await deliverAlerts(db, jobs, async (url, options) => {
    first = { url, body: options.body }
    throw new Error('Timeout')
  })
  assert.ok(first.url.startsWith('https://api.twilio.com/'))
  assert.equal(first.body.get('To'), '+12025550101')
  assert.ok(!first.body.get('Body').includes('Morgan'))
  assert.equal(view(admin).alerts.log[0].status, 'Unknown')
  assert.deepEqual(claimAlerts(db), [])
})

test('snapshot delivery retries log conflicts without repeating a paid SMS', async (t) => {
  mockConfig(t)
  const folder = mkdtempSync(join(tmpdir(), 'classwell-care-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const dbPath = join(folder, 'school.sqlite')
  const { db, post, mark } = setup(t, dbPath)
  optIn(post)
  mark('absent', true)
  const jobs = claimAlerts(db)
  db.close()
  let blob = gzipSync(readFileSync(dbPath))
  let saves = 0,
    sends = 0
  const options = {
    key: 'test',
    folder,
    demo: false,
    load: async () => ({ stream: blob, blob: { etag: 'test' } }),
    save: async (key, data, { ifMatch }) => {
      if (!saves++) throw new BlobPreconditionFailedError()
      assert.equal(ifMatch, 'test')
      blob = data
    },
  }
  const send = async () => {
    sends++
    return { ok: true, json: async () => ({ sid: 'SM' + 'a'.repeat(32), status: 'queued' }) }
  }
  await commitAlerts(jobs, { ...options, demo: true }, send)
  assert.equal(sends, 0)
  await commitAlerts(jobs, options, send)
  assert.equal(sends, 1)
  assert.equal(saves, 2)
  writeFileSync(dbPath, gunzipSync(blob))
  const file = new DatabaseSync(dbPath)
  try {
    assert.equal(file.prepare('SELECT status FROM absence_log').get().status, 'Accepted')
  } finally {
    file.close()
  }
})

test('only administrators can refresh delivery, without sending another SMS or exposing provider identifiers', async (t) => {
  mockConfig(t)
  const { db, post, mark, view } = setup(t)
  optIn(post)
  mark('absent')
  const sid = 'SM' + 'a'.repeat(32)
  await deliverAlerts(db, claimAlerts(db), async () => ({
    ok: true,
    json: async () => ({ sid, status: 'queued' }),
  }))
  const [log] = view(admin).alerts.log
  assert.equal(log.status, 'Accepted')
  assert.equal(log.sid, undefined)
  let method
  const read = async (url, options) => {
    method = options.method
    return { ok: true, json: async () => ({ sid, status: 'delivered' }) }
  }
  await assert.rejects(() => checkDelivery(db, parent, log.id, read), { status: 403 })
  assert.equal(method, undefined)
  await checkDelivery(db, admin, log.id, read)
  assert.equal(method, 'GET')
  assert.equal(view(parent).alerts.log[0].status, 'Delivered')
})
