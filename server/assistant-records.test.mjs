import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { plan } from './assistant-records.mjs'
import { edit as editCare } from './care.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { edit as editStudentLife } from './studentlife.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const student = { role: 'student', id: 'STU-001' }
const teacher = { role: 'teacher', id: 'TCH-001' }
const now = new Date('2026-03-10T16:30:00Z')
const formValues = (form) => Object.fromEntries(form.fields.map((f) => [f.name, f.value]))

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec(`
    INSERT INTO classes VALUES ('CLS-001','West','A'),('CLS-002','East','B');
    INSERT INTO subjects VALUES ('SUB-001','Art','ART'),('SUB-002','Math','M');
    INSERT INTO users(id,role,name,classId) VALUES
      ('STU-001','student','Anya','CLS-001'),('STU-002','student','Dev',NULL),('STU-003','student','Dev',NULL),
      ('TCH-001','teacher','Sam',NULL),('PAR-001','parent','Alex',NULL),('PAR-002','parent','Blake',NULL);
    INSERT INTO parent_students VALUES ('PAR-001','STU-001'),('PAR-001','STU-002'),('PAR-002','STU-001');
  `)
  const build = (kind, user, values = {}, question = '', studentId = '') => {
    const total = db.prepare('SELECT total_changes() AS n')
    const before = total.get().n
    const result = plan({ db, user, kind, question, values, studentId, now })
    assert.equal(total.get().n, before)
    if (result.change) {
      assert.ok(
        result.change.rows.every(([label, value]) => typeof label === 'string' && typeof value === 'string'),
      )
      assert.ok(result.fields.every((f) => typeof f.value === 'string'))
    }
    return result
  }
  return {
    db,
    build,
    records: (question, values) => build('records', admin, values, question),
    task: (question, values) => build('studyPlan', student, values, question),
    contact: (question, values, child = student.id) => build('contact', parent, values, question, child),
  }
}

test('record edits show the current target and only permitted changes', (t) => {
  const { records, db } = setup(t)
  const examples = [
    ['Move student Anya to class East', 'students/STU-001', { classId: 'CLS-002' }],
    ['Change class West room to C', 'classes/CLS-001', { room: 'C' }],
    ['Set subject Art code to A', 'subjects/SUB-001', { code: 'A' }],
    ['Rename teacher Sam to Samuel', 'teachers/TCH-001', { name: 'Samuel' }],
    ['Rename parent Alex to Alexandra', 'parents/PAR-001', { name: 'Alexandra' }],
  ]
  for (const [question, path, body] of examples) {
    const form = records(question)
    const { change } = records(question, formValues(form))
    assert.equal(change.path, path)
    assert.equal(change.method, 'PATCH')
    assert.deepEqual(change.data, body)
    assert.match(change.rows[1][1], / → /)
    assert.doesNotMatch(JSON.stringify(form), /email|password|avatar/)
    editRecord(db, change.method, ...path.split('/'), change.data)
    assert.equal(records(question).change, undefined)
  }
  assert.equal(formValues(records('Edit student Dev')).recordId, '')
  assert.equal(records('Rename student STU-002 to Lee').change.path, 'students/STU-002')
  assert.equal(records('Set subject Art code to m').change, undefined)
  assert.equal(records('Rename class East to WEST').change, undefined)
  assert.deepEqual(records('Edit student Anya', { classId: 'none' }).change.data, { classId: '' })
  const prior = records('Rename student Anya to Ann').change
  editRecord(db, 'PATCH', 'students', student.id, { classId: 'CLS-001' })
  assert.notDeepEqual(records('Rename student Anya to Ann').change.guard, prior.guard)
})

test('invalid record choices and protected fields cannot be turned into patches', (t) => {
  const { db, build, records } = setup(t)
  for (const user of [parent, teacher, student, { ...admin, id: 'OFC-001' }])
    assert.throws(() => build('records', user), { status: 403 })
  for (const values of [
    { password: 'x' },
    { email: 'x' },
    { classId: 'CLS-001' },
    { role: 'admin' },
    { subjectIds: 'SUB-001' },
    { recordId: parent.id },
    { collection: 'admins' },
    { name: '' },
    { name: 'X'.repeat(121) },
  ])
    assert.equal(records('Rename teacher Sam to Samuel', values).change, undefined)
  assert.equal(records('Rename class West to W', { teacherId: teacher.id }).change, undefined)
  assert.equal(records('Rename student Anya to Ann', { classId: 'CLS-999' }).change, undefined)
  assert.equal(records('Rename student Anya STU-999 to Ann').change, undefined)
  assert.equal(records('Move teacher Sam to class East').change, undefined)
  assert.equal(records('Change teacher Sam email').change, undefined)
  db.exec(`
    INSERT INTO student_movements VALUES ('M-001','STU-002','withdraw','Session',NULL,NULL,'','','2026-01-01','2026-01-01');
    INSERT INTO inactive_students VALUES ('STU-002','M-001');
  `)
  const inactive = records('Move student STU-002 to class West')
  assert.equal(inactive.change, undefined)
  assert.match(inactive.hint, /re-enroll/)
})

test('study planner defaults create real tasks, isolate owners and separate completion from edits', (t) => {
  const { db, build, task } = setup(t)
  const { change } = task('Add a study task to review fractions tomorrow at 5:15 pm for 45 minutes')
  assert.equal(change.path, 'studyplans')
  assert.equal(change.method, 'POST')
  assert.deepEqual(change.data, {
    name: 'review fractions',
    date: '2026-03-11',
    time: '17:15',
    duration: 45,
    notes: '',
    subject: '',
  })
  editStudentLife(db, student, change.method, change.path, null, change.data)
  assert.equal(task('Add atomic theory to my study plan for 1.5 hours').change.data.duration, 90)
  assert.equal(task('Add study task atomic theory tomorrow').change.data.name, 'atomic theory')
  assert.deepEqual(task('Rename study task PLN-001 to Review algebra').change.data, {
    name: 'Review algebra',
  })
  assert.equal(task('Add study task geometry today and tomorrow').change, undefined)
  editStudentLife(db, { ...student, id: 'STU-002' }, 'POST', 'studyplans', null, {
    ...change.data,
    name: 'Private title',
    notes: 'Private notes',
  })
  const update = task('Reschedule study task PLN-001 to 2026-04-01', { notes: 'First\nSecond' }).change
  assert.deepEqual(update.data, { date: '2026-04-01', notes: 'First\nSecond' })
  assert.equal(update.path, 'studyplans/PLN-001')
  editStudentLife(db, student, update.method, ...update.path.split('/'), update.data)
  const done = task('Mark study task PLN-001 complete').change
  assert.deepEqual(done.data, { done: true })
  assert.equal(task('Mark study task PLN-001 complete', { name: 'Different' }).change, undefined)
  editStudentLife(db, student, done.method, ...done.path.split('/'), done.data)
  assert.deepEqual(task('Reopen study task PLN-001').change.data, { done: false })
  const foreign = task('Edit study task PLN-002', { taskId: 'PLN-002', name: 'new title' })
  assert.equal(foreign.change, undefined)
  assert.doesNotMatch(JSON.stringify(foreign), /Private|PLN-002/)
  for (const user of [admin, parent, teacher]) assert.throws(() => build('studyPlan', user), { status: 403 })
  for (const values of [
    { duration: '0' },
    { duration: '1441' },
    { duration: '1.5' },
    { time: '25:01' },
    { date: '2026-02-29' },
    { studentId: 'STU-002' },
    { notes: 'x'.repeat(2001) },
  ])
    assert.equal(task('Add study task geometry', values).change, undefined)
})

test('parent plans only include their selected linked child and current emergency contacts', (t) => {
  const { db, build, contact } = setup(t)
  const { change } = contact('Add emergency contact Mel Young, Aunt, +1 (555) 123-4567')
  assert.equal(change.path, 'safety')
  assert.deepEqual(change.data, {
    studentId: student.id,
    name: 'Mel Young',
    relationship: 'Aunt',
    phone: '+15551234567',
    pickup: false,
  })
  editCare(db, parent, change.method, change.path, null, change.data)
  editCare(db, parent, 'POST', 'safety', null, {
    ...change.data,
    name: 'Sibling contact',
    studentId: 'STU-002',
  })
  editCare(db, { ...parent, id: 'PAR-002' }, 'POST', 'safety', null, {
    ...change.data,
    name: 'Other contact',
  })
  const edit = contact('Change emergency contact ECT-001 phone to 555-777-1234')
  assert.doesNotMatch(JSON.stringify(edit), /Other contact|Sibling contact/)
  assert.deepEqual(edit.change.data, {
    name: 'Mel Young',
    relationship: 'Aunt',
    phone: '5557771234',
    revision: 1,
    pickup: false,
  })
  for (const values of [
    { contactId: 'ECT-002' },
    { contactId: 'ECT-003' },
    { phone: 'abc' },
    { status: 'Verified' },
    { pickup: 'true' },
    { action: 'remove' },
    { parentId: 'PAR-002' },
    { studentId: 'STU-002' },
    { revision: '2' },
  ])
    assert.equal(contact('Change emergency contact ECT-001 phone to 555-777-1234', values).change, undefined)
  for (const user of [teacher, student]) assert.throws(() => build('contact', user), { status: 403 })
  assert.throws(() => contact('', {}, 'STU-003'), { status: 403 })
  editRecord(db, 'PATCH', 'parents', parent.id, { studentIds: ['STU-002'] })
  assert.throws(() => contact('', formValues(edit)), { status: 403 })
})

test('admin contacts stay with a linked family and edits invalidate existing approval', (t) => {
  const { db, build, contact } = setup(t)
  const values = {
    studentId: student.id,
    parentId: parent.id,
    name: 'Morgan',
    relationship: 'Friend',
    phone: '5551234567',
  }
  const add = build('contact', admin, values).change
  assert.deepEqual(add.data, { ...values, pickup: false })
  assert.equal(
    build('contact', admin, { ...values, studentId: 'STU-002', parentId: 'PAR-002' }).change,
    undefined,
  )
  assert.equal(
    formValues(build('contact', admin, {}, 'Add emergency contact for STU-002 PAR-002')).parentId,
    '',
  )
  editCare(db, admin, 'POST', 'safety', null, { ...add.data, pickup: true, untilDate: '2099-01-01' })
  editCare(db, admin, 'PATCH', 'safety', 'ECT-001', { action: 'Verified', revision: 1, checked: true })
  const update = build('contact', admin, { ...values, name: 'Morgan Lane', contactId: 'ECT-001' }).change
  assert.match(update.warning, /ends the current pickup approval/)
  assert.deepEqual(update.data, {
    name: 'Morgan Lane',
    relationship: 'Friend',
    phone: values.phone,
    revision: 2,
    pickup: true,
    untilDate: '2099-01-01',
  })
  editCare(db, admin, update.method, ...update.path.split('/'), update.data)
  const entry = db.prepare('SELECT status,revision FROM family_contacts WHERE id=?').get('ECT-001')
  assert.equal(entry.status, 'Pending')
  assert.equal(entry.revision, 3)
  editCare(db, parent, 'PATCH', 'safety', 'ECT-001', { action: 'remove', revision: 3 })
  assert.equal(contact('Edit contact ECT-001', { contactId: 'ECT-001', name: 'New' }).change, undefined)
})
