import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit as admit } from './enrollment.mjs'
import { read, edit, applyPublic, publicSite } from './registry.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const admin = { id: 'ADM-001', role: 'admin' }
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  const write = (collection, input, id, method = id ? 'PATCH' : 'POST') =>
    edit(db, admin, method, collection, id, input)
  const state = () => readState(db, false, admin.id)
  const data = () => read(db, admin).registry
  add('classes', { name: 'Grade One', room: 'Private classroom' })
  add('classes', { name: 'Grade Two' })
  add('teachers', { name: 'Staff Member' })
  add('students', { name: 'Enrolled Student', email: 'student@example.test', classId: 'CLS-001' })
  add('parents', { name: 'Parent Name', studentIds: ['STU-001'] })
  const site = {
    title: 'Welcome',
    intro: 'Our school',
    sections: [{ heading: 'News', body: 'New term' }],
    classIds: ['CLS-001'],
    phone: '5555555',
    sessionId: 'ACY-001',
  }
  const applicant = {
    name: 'New Applicant',
    guardian: 'Applicant Parent',
    guardianEmail: 'student@example.test',
    birthDate: '2015-03-01',
    phone: '555-123456',
    consent: true,
    revision: 0,
  }
  const change = {
    kind: 'transfer',
    studentId: 'STU-001',
    expectedClassId: 'CLS-001',
    previousId: null,
    sessionId: 'ACY-001',
    date: new Date().toISOString().slice(0, 10),
    classId: 'CLS-002',
  }
  return { db, admin, state, add, write, data, site, applicant, change }
}

test('only explicitly published pages and selected class labels are public, drafts remain private', (t) => {
  const { db, site, write, applicant } = setup(t)
  assert.deepEqual(publicSite(db), { content: null, open: true, revision: 0 })
  write('site', { ...site, revision: 0, action: 'draft' })
  assert.equal(publicSite(db).content, null)
  assert.throws(() => write('site', { ...site, revision: 0, action: 'publish' }), { status: 409 })
  write('site', { ...site, revision: 1, action: 'publish' })
  const { content: published, revision } = publicSite(db)
  assert.deepEqual({ ...published.classes[0] }, { id: 'CLS-001', name: 'Grade One' })
  assert.equal(published.sections[0].body, 'New term')
  assert.doesNotMatch(
    JSON.stringify(published),
    /Grade Two|Private classroom|Enrolled Student|student@example|Staff Member|Parent Name|ACY-001/,
  )
  editRecord(db, 'PATCH', 'classes', 'CLS-001', { name: 'Renamed class' })
  write('site', { ...site, title: 'Private title', revision: 2, action: 'draft' })
  assert.deepEqual(publicSite(db).content, published)
  assert.equal(publicSite(db).revision, revision)
  assert.throws(() => applyPublic(db, { ...applicant, revision, classId: 'CLS-002' }), { status: 400 })
  assert.match(applyPublic(db, { ...applicant, revision, classId: 'CLS-001' }).receipt, /^WEB-/)
  write('site', { action: 'pause', revision: 3 })
  assert.throws(() => applyPublic(db, { ...applicant, revision: 4 }), { status: 409 })
  write('site', { action: 'unpublish', revision: 4 })
  assert.deepEqual(publicSite(db), { revision: 0, open: false, content: null })
  write('site', { action: 'resume', revision: 5 })
  assert.equal(publicSite(db).open, true)
})

test('web applications never touch accounts until enrollment, expose only a random receipt, and limit submissions', (t) => {
  const { db, admin, state, applicant } = setup(t)
  for (const patch of [
    { phone: 'wrong' },
    { password: 'notAllowed' },
    { status: 'enrolled' },
    { website: 'spam' },
    { guardian: '' },
    { birthDate: '2099-01-01' },
    { consent: false },
    { guardianEmail: 'bad' },
    { sessionId: 'ACY-001' },
  ]) {
    assert.throws(() => applyPublic(db, { ...applicant, ...patch }), { status: 400 })
  }
  const response = applyPublic(db, applicant)
  assert.deepEqual(Object.keys(response), ['receipt'])
  assert.match(response.receipt, /^WEB-[A-F0-9]{14}$/)
  assert.equal(state().students.length, 1)
  const [application] = state().admissions
  assert.equal(application.status, 'pending')
  assert.equal(application.email, null)
  assert.equal(application.guardianEmail, applicant.guardianEmail)
  assert.equal(application.receipt, response.receipt)
  assert.throws(() => applyPublic(db, applicant), { status: 409 })
  admit(db, admin, 'PATCH', 'admissions', application.id, {
    action: 'enroll',
    revision: application.revision,
    classId: 'CLS-001',
  })
  assert.equal(state().students.length, 2)
  assert.equal(state().students[1].email, '')
  for (let i = 0; i < 3; i++) applyPublic(db, { ...applicant, name: 'Student ' + i })
  assert.throws(() => applyPublic(db, { ...applicant, name: 'More student' }), { status: 429 })
  assert.equal(state().admissions.length, 4)
  for (const id of ['STU-001', 'PAR-001', 'TCH-001', null]) {
    const view = readState(db, false, id)
    assert.ok(!('admissions' in view || 'registry' in view))
    assert.doesNotMatch(JSON.stringify(view), new RegExp(response.receipt))
  }
})

test('branches assign each class and teacher once, keep subject links untouched and reject stale edits', (t) => {
  const { write, state, add, data } = setup(t)
  add('subjects', { name: 'Science', teacherIds: ['TCH-001'], classIds: ['CLS-001'] })
  const before = state().teachers
  const values = { name: 'West', teacherIds: ['TCH-001'], classIds: ['CLS-001'] }
  write('branches', values)
  assert.throws(() => write('branches', { ...values, name: 'East' }), { status: 409 })
  assert.throws(() => write('branches', { name: 'East', teacherIds: ['STU-001'] }), { status: 404 })
  assert.equal(data().branches.length, 1)
  const [branch] = data().branches
  assert.deepEqual(branch.classIds, values.classIds)
  assert.deepEqual(branch.teacherIds, values.teacherIds)
  assert.throws(() => write('branches', branch, branch.id, 'DELETE'), { status: 409 })
  write('branches', { ...branch, classIds: [], teacherIds: [] }, branch.id)
  assert.throws(() => write('branches', branch, branch.id), { status: 409 })
  write('branches', { ...branch, revision: 2 }, branch.id, 'DELETE')
  assert.equal(data().branches.length, 0)
  assert.deepEqual(state().teachers, before)
  assert.equal(state().students[0].classId, 'CLS-001')
})

test('transfers, withdrawals, return and graduation retain prior records, release services and end sessions atomically', (t) => {
  const { db, state, add, write, data, change } = setup(t)
  const year = state().academicSessions.find((s) => s.active)
  const { studentId } = change
  add('attendance', {
    date: year.startDate,
    sessionId: year.id,
    classId: 'CLS-001',
    records: [{ studentId, status: 'late' }],
  })
  add('fees', { name: 'Tuition', sessionId: year.id, studentId, amountMinor: 3000, dueDate: year.endDate })
  add('vehicles', { name: 'Coach', plate: 'COACH-1', capacity: 3 })
  add('routes', { name: 'Route', vehicleId: 'VEH-001', stops: [{ name: 'Corner' }] })
  add('riders', { routeId: 'RTE-001', stopId: 'STP-001', studentId })
  db.prepare("INSERT INTO sessions VALUES ('temporary',?,?)").run(studentId, Date.now() + 10000)
  const before = state()
  write('transfers', change)
  assert.equal(state().students[0].classId, 'CLS-002')
  assert.throws(() => write('transfers', change), { status: 409 })
  const act = (kind, extra = {}) =>
    write('transfers', {
      ...change,
      kind,
      expectedClassId: state().students[0].classId,
      previousId: data().movements[0].id,
      ...extra,
    })
  assert.throws(() => act('outgoing'), { status: 400 })
  act('outgoing', { destination: 'New school' })
  assert.deepEqual(data().inactive, [studentId])
  assert.equal(state().students[0].classId, null)
  assert.equal(state().riders.length, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0)
  assert.throws(() => editRecord(db, 'PATCH', 'students', studentId, { classId: 'CLS-001' }), { status: 409 })
  act('rejoin')
  act('withdraw')
  act('rejoin')
  act('graduate')
  assert.equal(data().movements.length, 6)
  assert.deepEqual(state().fees, before.fees)
  assert.deepEqual(state().attendance, before.attendance)
  const [record] = data().alumni
  assert.equal(record.studentId, studentId)
  assert.equal(record.className, 'Grade Two')
  write('alumni', { ...record, occupation: 'Student' }, record.id)
  assert.equal(data().alumni[0].occupation, 'Student')
  assert.throws(() => write('alumni', { revision: 2 }, record.id, 'DELETE'), { status: 409 })
  assert.throws(() => editRecord(db, 'DELETE', 'students', studentId), { status: 409 })
})

test('manual alumni support corrections and removal, and registry controls require administrator permissions', (t) => {
  const { db, write, data } = setup(t)
  const record = { name: 'Former Student', year: 2010, className: 'Grade 12', occupation: 'Designer' }
  write('alumni', record)
  const [alum] = data().alumni
  assert.equal(alum.studentId, null)
  write('alumni', { ...alum, email: 'alum@example.test' }, alum.id)
  assert.throws(() => write('alumni', alum, alum.id, 'DELETE'), { status: 409 })
  write('alumni', { revision: 2 }, alum.id, 'DELETE')
  assert.deepEqual(data().alumni, [])
  for (const role of ['student', 'teacher', 'parent']) {
    assert.deepEqual(read(db, { role }), {})
    for (const collection of ['site', 'branches', 'transfers', 'alumni'])
      assert.throws(() => edit(db, { role }, 'POST', collection, null, {}), { status: 403 })
  }
})
