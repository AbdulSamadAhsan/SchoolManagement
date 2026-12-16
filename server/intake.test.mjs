import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as enroll } from './enrollment.mjs'
import { applyPublic, edit as registry } from './registry.mjs'
import { edit as control, authorize } from './control.mjs'
import { track, manage } from './intake.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const password = () => randomBytes(3).toString('hex')
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@school.example', password: password() },
  })
  t.after(() => db.close())
  const state = (user = admin) => readState(db, false, user.id)
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  return { db, state, add }
}
const applicant = {
  name: 'Mira West',
  guardian: 'Mira Guardian',
  phone: '+1 555-000009',
  guardianEmail: 'guardian@example.test',
  birthDate: '2015-02-01',
  notes: 'Confidential notes',
  consent: true,
  revision: 0,
}
const file = {
  category: 'Proof of age',
  name: 'certificate.pdf',
  data: Buffer.from('%PDF-1.5\nsample\n%%EOF').toString('base64'),
}
test('admission tracking requires the reference and phone, and never returns personal data, files or decision notes', async (t) => {
  const { db, state } = setup(t)
  for (const document of [
    { ...file, name: '../doc.pdf' },
    { ...file, name: 'bad.png' },
    { ...file, data: 'invalid' },
    { ...file, category: 'unknown' },
    { ...file, data: 'A'.repeat(4 * 1024 * 1024 + 4) },
  ]) {
    assert.throws(() => applyPublic(db, { ...applicant, document }), { status: 400 })
  }
  assert.equal(state().admissions.length, 0)
  const receipt = applyPublic(db, { ...applicant, document: file }).receipt
  const query = { receipt: receipt.toLowerCase(), phone: '1555000009' }
  assert.throws(() => track(db, { ...query, phone: '000000' }), { status: 404 })
  assert.throws(() => track(db, { ...query, receipt: 'WEB-MISSING' }), { status: 404 })
  const current = track(db, query)
  assert.deepEqual(Object.keys(current).sort(), ['appliedAt', 'decidedAt', 'documents', 'status'])
  assert.deepEqual({ ...current.documents[0] }, { category: file.category, status: 'pending' })
  const row = state().admissions[0],
    doc = row.documents[0]
  assert.ok(!('fileKey' in doc))
  assert.ok(!JSON.stringify(row).includes(file.data))
  for (const user of [
    { role: 'teacher', id: 'TCH-001' },
    { role: 'student', id: 'STU-001' },
    { role: 'parent', id: 'PAR-001' },
    { role: 'admin', id: 'OFC-001' },
  ]) {
    await assert.rejects(() => manage(db, user, 'GET', doc.id), { status: 403 })
  }
  assert.deepEqual(await manage(db, admin, 'GET', doc.id), { name: file.name, data: file.data })
  assert.throws(() => track(db, { ...query, document: file }), { status: 409 })
  assert.throws(() => enroll(db, admin, 'PATCH', 'admissions', row.id, { revision: 1, action: 'enroll' }), {
    status: 409,
  })
  assert.throws(() => enroll(db, admin, 'DELETE', 'admissions', row.id, { revision: 1 }), { status: 409 })
  await manage(db, admin, 'PATCH', doc.id, { revision: 1, status: 'rejected' })
  assert.equal(track(db, query).documents[0].status, 'rejected')
  const second = { ...file, name: 'new.pdf', data: Buffer.from('%PDF-resubmission').toString('base64') }
  assert.equal(track(db, { ...query, document: second }).documents[0].status, 'pending')
  assert.deepEqual(await manage(db, admin, 'GET', doc.id), { name: second.name, data: second.data })
  await assert.rejects(() => manage(db, admin, 'PATCH', doc.id, { revision: 1, status: 'verified' }), {
    status: 409,
  })
  await manage(db, admin, 'PATCH', doc.id, { revision: 3, status: 'verified' })
  assert.throws(() => enroll(db, admin, 'PATCH', 'admissions', row.id, { revision: 1, action: 'enroll' }), {
    status: 409,
  })
  const decision = (action, decisionNote) =>
    enroll(db, admin, 'PATCH', 'admissions', row.id, {
      revision: state().admissions[0].revision,
      action,
      decisionNote,
    })
  decision('decline', 'Private explanation')
  assert.equal(track(db, query).status, 'declined')
  assert.doesNotMatch(
    JSON.stringify(track(db, query)),
    /Private|Mira|new.pdf|Confidential|guardian|555000009|ADF-|WEB-/i,
  )
  assert.throws(() => track(db, { ...query, document: { ...file, category: 'Other document' } }), {
    status: 409,
  })
  decision('reopen')
  decision('enroll')
  assert.equal(track(db, query).status, 'enrolled')
  await manage(db, admin, 'DELETE', doc.id, { revision: 4 })
  assert.equal(db.prepare('SELECT count(*) AS n FROM local_intake_files').get().n, 0)
  await assert.rejects(() => manage(db, admin, 'GET', doc.id), { status: 404 })
})

test('private uploads rotate on replacement and are retired on removal', async (t) => {
  const { db, state } = setup(t)
  const files = new Map()
  const store = {
    read: (key) => files.get(key),
    replace(previous, upload) {
      if (previous) assert.ok(files.delete(previous))
      if (upload) files.set(upload.fileKey, upload.bytes)
    },
  }
  const { receipt } = applyPublic(db, applicant)
  const query = { receipt, phone: applicant.phone, document: file }
  track(db, query, null, store)
  const [doc] = state().admissions[0].documents
  const [original] = files.keys()
  assert.equal(db.prepare('SELECT count(*) AS n FROM local_intake_files').get().n, 0)
  await manage(db, admin, 'PATCH', doc.id, { revision: 1, status: 'rejected' }, store)
  track(db, query, null, store)
  assert.equal(files.size, 1)
  assert.ok(!files.has(original))
  assert.equal((await manage(db, admin, 'GET', doc.id, {}, store)).data, file.data)
  await manage(db, admin, 'DELETE', doc.id, { revision: 3 }, store)
  assert.equal(files.size, 0)
  assert.equal(track(db, { receipt, phone: applicant.phone }).documents.length, 0)
})

test('branch officers can only see and write current members, including indirect fee and exam records', (t) => {
  const { db, state, add } = setup(t)
  const year = state().academicSessions.find((s) => s.active)
  const sessionId = year.id,
    date = year.startDate
  const officer = { role: 'admin', id: 'OFC-001' }
  const classId = 'CLS-001',
    studentId = 'STU-001',
    teacherId = 'TCH-001'
  const outside = 'STU-002'
  for (const code of ['001', '002']) {
    const classId = 'CLS-' + code,
      studentId = 'STU-' + code,
      teacherId = 'TCH-' + code
    add('classes', { name: 'Class ' + code })
    add('students', { name: 'Pupil ' + code, classId })
    add('teachers', { name: 'Teacher ' + code })
    add('fees', { name: 'Tuition', sessionId, studentId, amountMinor: 4500, dueDate: date })
    add('attendance', { classId, sessionId, date, records: [{ studentId, status: 'present' }] })
    add('staffattendance', { sessionId, date, records: [{ teacherId, status: 'present' }] })
    registry(db, admin, 'POST', 'branches', null, {
      name: 'Branch ' + code,
      classIds: [classId],
      teacherIds: [teacherId],
    })
  }
  add('subjects', { name: 'Shared subject', classIds: [classId, 'CLS-002'] })
  add('subjects', { name: 'Private subject', classIds: ['CLS-002'], teacherIds: [teacherId] })
  for (const code of ['001', '002']) {
    const classId = 'CLS-' + code,
      studentId = 'STU-' + code,
      subjectId = 'SUB-001'
    add('exams', {
      classId,
      subjectId,
      sessionId,
      date,
      time: '09:00',
      name: 'Exam ' + code,
      totalMarks: 100,
      results: [{ studentId, marks: 75 }],
    })
    add('periods', { classId, subjectId, sessionId, day: 1, startTime: '09:00', endTime: '10:00' })
    const feeId = state().fees.find((f) => f.studentId === studentId).id
    add('payments', { sessionId, date, feeId, amountMinor: 100 })
    add('adjustments', { sessionId, date, feeId, type: 'fine', amountMinor: 10, reason: 'Late' })
  }
  const grants = ['staff', 'attendance', 'academic', 'billing']
  const create = (collection, input) => control(db, admin, 'POST', collection, null, input)
  create('accessroles', { name: 'Branch clerk', grants })
  create('accessroles', { name: 'Global', grants: ['people'] })
  const account = {
    name: 'Clerk',
    roleId: 'ACL-001',
    email: 'clerk@example.test',
    enabled: true,
    password: password(),
    branchId: 'BRN-001',
  }
  assert.throws(() => create('officers', { ...account, roleId: 'ACL-002' }), { status: 409 })
  assert.throws(() => create('officers', { ...account, branchId: 'BRN-999' }), { status: 400 })
  create('officers', account)
  assert.throws(
    () =>
      control(db, admin, 'PATCH', 'accessroles', account.roleId, {
        revision: 1,
        name: 'Branch clerk',
        grants: [...grants, 'people'],
      }),
    { status: 409 },
  )
  const view = state(officer)
  assert.match(view.user.customTitle, /Branch 001/)
  assert.ok(!view.user.pages.includes('reports'))
  assert.equal(view.registry, undefined)
  assert.equal(view.accessControl, undefined)
  assert.equal(view.admissions, undefined)
  assert.doesNotMatch(JSON.stringify(view), /CLS-002|STU-002|TCH-002|Private subject|Exam 002/)
  for (const key of [
    'attendance',
    'teacherAttendance',
    'exams',
    'subjects',
    'periods',
    'fees',
    'students',
    'classes',
    'teachers',
  ])
    assert.equal(view[key].length, 1, key)
  const guard = (collection, input = {}, id, method = id ? 'PATCH' : 'POST') =>
    authorize(db, officer, collection, method, input, id)
  const denied = (...args) => assert.throws(() => guard(...args), { status: 403 })
  for (const route of [
    'audit',
    'grading',
    'students',
    'intakefile',
    'branches',
    'officers',
    'people',
    'accessroles',
  ])
    denied(route)
  guard('attendance', { classId, records: [{ studentId }] })
  guard('staffattendance', { records: [{ teacherId }] })
  guard('fees', { studentId })
  guard('fees', {}, sessionId, 'GET')
  guard('payments', { feeId: view.fees[0].id })
  guard('exams', { results: [{ studentId }] }, view.exams[0].id)
  guard('periods', { classId }, view.periods[0].id)
  denied('attendance', { classId, records: [{ studentId }, { studentId: outside }] })
  denied('attendance', { classId: 'CLS-002', records: [{ studentId }] })
  denied('staffattendance', { records: [{ teacherId: 'TCH-002' }] })
  denied('exams', { classId }, 'EXM-002')
  denied('periods', { classId }, state().periods.find((p) => p.classId === 'CLS-002').id)
  denied('exams', { results: [{ studentId: outside }] }, view.exams[0].id)
  denied('fees', { studentId: outside })
  const fee = state().fees.find((f) => f.studentId === outside)
  denied('fees', { studentId }, fee.id)
  denied('fees', { voidPaymentIds: [fee.payments[0].id] }, view.fees[0].id)
  denied('payments', { feeId: fee.id })
  denied('payments', { feeId: view.fees[0].id }, fee.payments[0].id)
  denied('adjustments', {}, fee.adjustments[0].id)
  editRecord(db, 'PATCH', 'students', studentId, { classId: 'CLS-002' })
  const moved = state(officer)
  assert.equal(moved.students.length, 0)
  assert.equal(moved.exams[0].results.length, 0)
  assert.equal(moved.fees.length, 0)
  denied('fees', {}, view.fees[0].id)
  denied('exams', {}, view.exams[0].id, 'DELETE')
  const member = state().accessControl.accounts[0]
  const { branchId, ...other } = member
  control(db, admin, 'PATCH', 'officers', member.id, other)
  assert.equal(state().accessControl.accounts[0].branchId, branchId)
  registry(db, admin, 'PATCH', 'branches', branchId, {
    name: 'Clear',
    classIds: [],
    teacherIds: [],
    revision: 1,
  })
  assert.equal(state(officer).classes.length, 0)
  assert.throws(() => registry(db, admin, 'DELETE', 'branches', branchId, { revision: 2 }), { status: 409 })
  control(db, admin, 'PATCH', 'officers', member.id, { ...member, revision: 2, branchId: 'BRN-002' })
  assert.equal(state(officer).classes[0].id, 'CLS-002')
})

test('an administrator resetting staff credentials retires old recovery codes and keeps the authenticator', (t) => {
  const { db, state } = setup(t)
  control(db, admin, 'POST', 'accessroles', null, { name: 'Clerk', grants: ['attendance'] })
  control(db, admin, 'POST', 'officers', null, {
    name: 'Clerk',
    roleId: 'ACL-001',
    enabled: true,
    email: 'first@example.test',
    password: password(),
  })
  const { id } = state().accessControl.accounts[0]
  const update = (values) =>
    control(db, admin, 'PATCH', 'officers', id, { ...state().accessControl.accounts[0], ...values })
  const issue = () =>
    db.prepare('INSERT INTO auth_rescue VALUES (?,?)').run(id, randomBytes(32).toString('hex'))
  const count = () => db.prepare('SELECT COUNT(*) n FROM auth_rescue WHERE userId=?').get(id).n
  db.prepare('INSERT INTO auth_factors VALUES (?,?,?)').run(id, randomBytes(20), 0)
  issue()
  update({ name: 'Renamed Clerk' })
  assert.equal(count(), 1)
  update({ email: 'second@example.test' })
  assert.equal(count(), 0)
  issue()
  update({ password: password() })
  assert.equal(count(), 0)
  assert.ok(db.prepare('SELECT 1 FROM auth_factors WHERE userId=?').get(id))
})
