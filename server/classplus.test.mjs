import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit } from './extensions.mjs'
import {
  editCoursework,
  editSubmission,
  readCoursework,
  readSubmissions,
  privateDrafts,
  downloadFile,
} from './coursework.mjs'
import { read as readDispatch } from './dispatch.mjs'
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const teacher = { id: 'TCH-001', role: 'teacher', name: 'Ana' }
const colleague = { ...teacher, id: 'TCH-002', name: 'Mo' }
const student = { id: 'STU-001', role: 'student', name: 'Sam' }
const friend = { ...student, id: 'STU-002', name: 'Jo' }
const outsider = { ...student, id: 'STU-003', name: 'Max' }
const parent = { id: 'PAR-001', role: 'parent', name: 'Pat' }
const admin = { id: 'ADM-001', role: 'admin', name: 'Admin' }
const head = { id: 'OFC-001', role: 'admin', name: 'Head' }
const coordinator = { id: 'OFC-002', role: 'admin', name: 'Coordinator' }
const roles = new Map([
  [head, 'departments'],
  [coordinator, 'learningplans'],
])
function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@class.example', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (kind, values) => editRecord(db, 'POST', kind, null, values)
  add('classes', { name: 'Maple' })
  add('classes', { name: 'Cedar' })
  add('subjects', { name: 'Mathematics', classIds: ['CLS-001'] })
  add('subjects', { name: 'Music', classIds: ['CLS-002'] })
  for (const person of [teacher, colleague]) add('teachers', { name: person.name, subjectIds: ['SUB-001'] })
  for (const person of [student, friend, outsider])
    add('students', { name: person.name, classId: person === outsider ? 'CLS-002' : 'CLS-001' })
  add('parents', { name: parent.name, studentIds: [student.id] })
  for (const [person, permission] of roles) {
    db.prepare("INSERT INTO users(id,name,role) VALUES(?,?,'admin')").run(person.id, person.name)
    db.prepare('INSERT INTO access_roles(id,name,grants) VALUES(?,?,?)').run(
      'R-' + person.id,
      person.name,
      JSON.stringify([permission]),
    )
    db.prepare('INSERT INTO office_members(userId,roleId,enabled) VALUES(?,?,1)').run(
      person.id,
      'R-' + person.id,
    )
  }
  db.prepare('UPDATE academic_sessions SET startDate=?,endDate=? WHERE active=1').run(day(-30), day(90))
  const view = (user) => readState(db, false, user.id).extras ?? {}
  const write = (user, page, action, fields = {}) => edit(db, user, { page, action, ...fields })
  return { db, view, write }
}
const task = {
  sessionId: 'ACY-001',
  classId: 'CLS-001',
  subjectId: 'SUB-001',
  type: 'homework',
  title: 'Practice',
  details: 'Solve',
  dueDate: day(-1),
}
test('extensions adjust only the chosen student and linked family, late status and reminders', (t) => {
  const { db } = school(t)
  editCoursework(db, teacher, 'POST', null, { ...task, type: 'assignment' })
  const set = (studentId, dueDate = day(), author = teacher, revision = 1) =>
    editCoursework(db, author, 'PATCH', 'CWK-001', { action: 'deadline', revision, studentId, dueDate })
  assert.throws(() => set(student.id, day(), colleague), { status: 404 })
  assert.throws(() => set(outsider.id), { status: 403 })
  assert.throws(() => set(student.id, day(-1)), { status: 400 })
  assert.throws(() => set(student.id, day(91)), { status: 400 })
  set(student.id)
  assert.throws(() => set(student.id), { status: 409 })
  assert.equal(readCoursework(db, student)[0].dueDate, day())
  assert.equal(readCoursework(db, friend)[0].dueDate, day(-1))
  assert.equal(readCoursework(db, friend)[0].extensions, undefined)
  assert.equal(readCoursework(db, teacher)[0].extensions.length, 1)
  assert.equal(readState(db, false, parent.id).familyWork[0].coursework[0].dueDate, day())
  assert.equal(readDispatch(db, student).dispatch.deadlines[0].dueDate, day())
  for (const person of [student, friend])
    editSubmission(db, person, 'POST', null, { courseworkId: 'CWK-001', details: 'Done' })
  assert.equal(readSubmissions(db, student)[0].late, false)
  assert.equal(readSubmissions(db, friend)[0].late, true)
  set(student.id, null, teacher, 2)
  assert.equal(readSubmissions(db, student)[0].late, true)
})
test('recurring homework is date-gated for list, submission, files and reminders, and future posts can be canceled', async (t) => {
  const { db } = school(t)
  const schedule = (cadence, total) =>
    editCoursework(db, teacher, 'POST', null, { ...task, dueDate: day(), schedule: { cadence, total } })
  for (const input of [
    [2, 2],
    [7, 1],
    [1, 53],
    [14, 8],
  ])
    assert.throws(() => schedule(...input), { status: 400 })
  schedule(7, 4)
  assert.equal(readCoursework(db, teacher).length, 4)
  assert.equal(readCoursework(db, student).length, 1)
  assert.equal(readCoursework(db, student)[0].schedule.seriesId, undefined)
  assert.throws(
    () => editSubmission(db, student, 'POST', null, { courseworkId: 'CWK-002', details: 'Early' }),
    { status: 404 },
  )
  editCoursework(db, teacher, 'PATCH', 'CWK-002', { revision: 1, file: { name: 'task.txt', data: 'YQ==' } })
  await assert.rejects(downloadFile(db, student, 'CWK-002'), { status: 404 })
  assert.equal(readDispatch(db, student).dispatch.deadlines.length, 1)
  db.prepare("UPDATE work_series SET publishDate=? WHERE courseworkId='CWK-002'").run(day())
  assert.equal((await downloadFile(db, student, 'CWK-002')).data, 'YQ==')
  editCoursework(db, teacher, 'PATCH', 'CWK-001', { action: 'stopSeries', revision: 1 })
  assert.equal(readCoursework(db, student).length, 2)
  assert.equal(readCoursework(db, teacher).length, 2)
})
test('private student drafts reject stale changes and disappear only after successful submission', (t) => {
  const { db, view } = school(t)
  editCoursework(db, teacher, 'POST', null, task)
  const save = (draftRevision = 0, person = student) =>
    editSubmission(db, person, 'POST', null, {
      courseworkId: 'CWK-001',
      action: 'save',
      draftRevision,
      details: 'Draft only ',
    })
  save()
  assert.equal(view(student).classplus.drafts[0].details, 'Draft only ')
  assert.equal(readSubmissions(db, teacher).length, 0)
  assert.equal(privateDrafts(db, friend).length, 0)
  for (const person of [parent, teacher, friend, admin])
    assert.doesNotMatch(JSON.stringify(readState(db, false, person.id)), /Draft only/)
  assert.throws(() => save(), { status: 409 })
  assert.throws(() => save(0, outsider), { status: 404 })
  assert.throws(() => save(0, teacher), { status: 403 })
  save(1)
  const submit = (draftRevision, details) =>
    editSubmission(db, student, 'POST', null, { courseworkId: 'CWK-001', draftRevision, details })
  assert.throws(() => submit(1, 'stale'), { status: 409 })
  assert.throws(() => submit(2, ''), { status: 400 })
  assert.equal(privateDrafts(db, student)[0].revision, 2)
  submit(2, 'Submitted')
  assert.equal(privateDrafts(db, student).length, 0)
  assert.throws(() => save(), { status: 409 })
  editSubmission(db, student, 'PATCH', 'ANS-001', { revision: 1, action: 'save', details: 'Second draft' })
  assert.equal(readSubmissions(db, teacher)[0].details, 'Submitted')
  editSubmission(db, student, 'PATCH', 'ANS-001', { revision: 1, draftRevision: 1, details: 'Revised' })
  assert.equal(privateDrafts(db, student).length, 0)
})
test('department reviews are restricted to the reviewer team and the specific teacher', async (t) => {
  const { db, view, write } = school(t)
  const change = (actor, action, fields) => write(actor, 'departments', action, fields)
  const fields = {
    name: 'Mathematics',
    subjectIds: ['SUB-001'],
    teacherIds: [teacher.id, colleague.id],
    objective: 'Coordinate assessment',
    headId: head.id,
  }
  await assert.rejects(change(coordinator, 'create', fields), { status: 403 })
  await assert.rejects(change(admin, 'create', { ...fields, subjectIds: ['SUB-002'] }), { status: 400 })
  await change(admin, 'create', fields)
  const department = (person) => view(person).departments?.departments[0]
  const target = () => ({ id: 1, revision: department(head).revision })
  assert.equal(department(head).teachers.length, 2)
  assert.equal(department(coordinator), undefined)
  assert.equal(department(student), undefined)
  await change(head, 'review', {
    ...target(),
    teacherId: teacher.id,
    date: day(),
    focus: 'Discussion',
    observations: 'Check individual participation',
    nextStep: 'Observe',
    due: day(7),
  })
  assert.equal(department(colleague).reviews.length, 0)
  assert.equal(department(teacher).reviews.length, 1)
  await assert.rejects(change(colleague, 'note', { ...target(), reviewId: 1, note: 'Private' }), {
    status: 403,
  })
  await change(teacher, 'note', { ...target(), reviewId: 1, note: 'My response' })
  await change(teacher, 'note', { ...target(), note: 'Team note' })
  assert.equal(department(colleague).notes[0].note, 'Team note')
  assert.doesNotMatch(JSON.stringify(department(colleague)), /My response/)
  await change(head, 'close', { ...target(), reviewId: 1, note: 'Done' })
  assert.equal(department(teacher).reviews[0].closed, day())
  await assert.rejects(change(teacher, 'note', { ...target(), reviewId: 1, note: 'Late response' }), {
    status: 403,
  })
  db.prepare('DELETE FROM teacher_subjects WHERE teacherId=?').run(teacher.id)
  assert.equal(department(teacher), undefined)
  await assert.rejects(change(teacher, 'note', { ...target(), note: 'No access' }), { status: 403 })
  await change(head, 'archive', target())
  assert.equal(department(colleague), undefined)
})
test('plans stay private until shared and live links control progress and family collaboration', async (t) => {
  const { db, view, write } = school(t)
  const change = (actor, action, fields) => write(actor, 'learningplans', action, fields)
  const fields = {
    studentId: student.id,
    teacherIds: [teacher.id],
    title: 'Reading',
    weeklyMinutes: 30,
    goals: ['Read independently'],
    accommodations: 'Large print',
    reviewDate: day(7),
  }
  const plan = (actor) => view(actor).learningplans?.plans[0]
  const target = () => ({ id: 1, revision: plan(coordinator).revision })
  await assert.rejects(change(head, 'create', fields), { status: 403 })
  await assert.rejects(change(admin, 'create', { ...fields, studentId: outsider.id }), { status: 400 })
  await change(coordinator, 'create', fields)
  assert.equal(plan(admin).status, 'Draft')
  for (const actor of [teacher, colleague, parent, student, friend]) assert.equal(plan(actor), undefined)
  await change(coordinator, 'publish', target())
  assert.equal(plan(student).status, 'Active')
  assert.equal(plan(friend), undefined)
  assert.equal(plan(colleague), undefined)
  const progress = { goal: 0, minutes: 15, progress: 50, date: day(), note: 'Halfway' }
  for (const actor of [parent, head, colleague, friend, student])
    await assert.rejects(change(actor, 'progress', { ...target(), ...progress }), { status: 403 })
  await assert.rejects(change(teacher, 'progress', { ...target(), ...progress, progress: 101 }), {
    status: 400,
  })
  await change(teacher, 'progress', { ...target(), ...progress })
  assert.equal(plan(parent).events[0].minutes, 15)
  await change(parent, 'note', { ...target(), note: 'Improved at home' })
  assert.equal(plan(coordinator).events[0].kind, 'Family feedback')
  await change(coordinator, 'review', { ...target(), note: 'Continue', reviewDate: day(21) })
  assert.equal(plan(student).reviewDate, day(21))
  await assert.rejects(change(coordinator, 'update', { ...target(), ...fields, goals: ['New goal'] }), {
    status: 400,
  })
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  db.prepare("UPDATE users SET classId='CLS-002' WHERE id=?").run(student.id)
  for (const actor of [parent, teacher]) {
    assert.equal(plan(actor), undefined)
    await assert.rejects(change(actor, 'note', { ...target(), note: 'Removed' }), { status: 403 })
  }
  assert.equal(plan(student).teachers.length, 0)
  await change(coordinator, 'complete', { ...target(), note: 'Final review' })
  assert.equal(plan(student).status, 'Completed')
  await assert.rejects(change(coordinator, 'progress', { ...target(), ...progress }), { status: 403 })
})
