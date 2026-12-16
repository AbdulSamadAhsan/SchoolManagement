import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { editTeaching } from './teaching.mjs'
import { readState } from './state.mjs'
import { readFamily } from './family.mjs'
import { edit } from './assessment.mjs'

const examId = 'EXM-001',
  studentId = 'STU-001'
const admin = 'ADM-001',
  teacher = 'TCH-001',
  otherTeacher = 'TCH-002',
  parent = 'PAR-001'
const studentMark = { studentId, marks: 0, previous: null }

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'exam@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (collection, data) => editRecord(db, 'POST', collection, null, data)
  const patch = (collection, id, data) => editRecord(db, 'PATCH', collection, id, data)
  add('classes', { name: 'One' })
  add('classes', { name: 'Two' })
  add('subjects', { name: 'Art', classIds: ['CLS-001'] })
  add('subjects', { name: 'Science', classIds: ['CLS-001'] })
  add('teachers', { name: 'Ana', subjectIds: ['SUB-001'] })
  add('teachers', { name: 'Bao', subjectIds: ['SUB-002'] })
  add('students', { name: 'Kim', classId: 'CLS-001' })
  add('students', { name: 'Tara', classId: 'CLS-001' })
  add('students', { name: 'Ian', classId: 'CLS-002' })
  add('parents', { name: 'Dev', studentIds: [studentId] })
  const { id: sessionId, startDate: date } = db
    .prepare('SELECT * FROM academic_sessions WHERE active=1')
    .get()
  add('exams', {
    sessionId,
    classId: 'CLS-001',
    subjectId: 'SUB-001',
    name: 'Midterm',
    date,
    time: '09:00',
    totalMarks: 50,
  })
  const state = (id) => readState(db, false, id)
  const read = (id) => state(id).assessment
  const user = (id) => db.prepare('SELECT id,name,role FROM users WHERE id=?').get(id)
  const post = (id, action, data = {}) =>
    edit(db, user(id), 'POST', 'assessment', null, { examId, action, ...data })
  const draft = (results, revision = 0, id = teacher) => post(id, 'draft', { results, revision })
  const change = (action, revision, id = admin, extra = {}) => post(id, action, { revision, ...extra })
  const direct = (results) => patch('exams', examId, { results })
  return { db, user, patch, state, read, post, draft, change, direct }
}

test('draft edits and release are atomic, private and locked across both live entry paths', (t) => {
  const { db, read, post, draft, direct, change, user, state, patch } = setup(t)
  const second = { studentId: 'STU-002', marks: 47.25, previous: null }
  for (const bad of [
    { ...second, marks: 51 },
    { ...second, marks: 0.111 },
    studentMark,
    { ...second, studentId: 'STU-003' },
  ])
    assert.throws(() => draft([studentMark, bad]))
  assert.deepEqual(read(admin).releases, [])
  assert.throws(() => draft([studentMark], 0, otherTeacher), { status: 403 })
  assert.throws(() => draft([studentMark], 0, studentId), { status: 403 })
  change('enable', 0)
  draft([studentMark, second], 1)
  assert.equal(read(teacher).releases[0].results.length, 2)
  assert.deepEqual(read(otherTeacher).releases, [])
  assert.throws(() => draft([studentMark], 1), { status: 409 })
  assert.throws(() => direct([studentMark]), { status: 409 })
  assert.throws(() => editTeaching(db, teacher, 'PATCH', 'marks', examId, { results: [studentMark] }), {
    status: 409,
  })
  assert.throws(() => patch('exams', examId, { totalMarks: 70 }), { status: 409 })
  assert.throws(() => editRecord(db, 'DELETE', 'exams', examId), { status: 409 })
  assert.throws(() => change('publish', 2), { status: 409 })
  change('submit', 2, teacher)
  assert.throws(() => draft([{ ...studentMark, previous: 0, marks: 2 }], 3), { status: 409 })
  assert.throws(() => change('approve', 3, teacher), { status: 403 })
  change('return', 3, admin, { note: 'Double check art score.' })
  assert.equal(read(teacher).releases[0].note, 'Double check art score.')
  assert.equal(read(parent).releases, undefined)
  change('submit', 4, teacher)
  change('approve', 5)
  assert.deepEqual(read(studentId).results, [])
  assert.deepEqual(state(admin).exams[0].results, [])
  assert.deepEqual(readFamily(db, user(parent), studentId).exams[0].results, [])
  assert.throws(
    () => post(studentId, 'request', { studentId, kind: 'appeal', reason: 'Check', previous: 0 }),
    { status: 409 },
  )
  change('publish', 6)
  assert.equal(read(studentId).results[0].marks, 0)
  assert.equal(read(parent).results.length, 1)
  assert.equal(read('STU-002').results[0].marks, 47.25)
  assert.deepEqual(read(teacher).releases[0].results, [])
  draft([{ ...studentMark, previous: 0, marks: null }], 7)
  assert.equal(read(studentId).results[0].marks, 0)
  change('submit', 8, teacher)
  change('approve', 9)
  change('publish', 10)
  assert.deepEqual(read(studentId).results, [])
  assert.equal(read('STU-002').results[0].marks, 47.25)
})

test('rechecks, appeals and parent reviews are scoped, versioned, and resolved with validated corrections', (t) => {
  const { direct, read, post, patch } = setup(t)
  direct([
    { studentId, marks: 0 },
    { studentId: 'STU-002', marks: 17 },
  ])
  const ask = (actor, kind, input = {}) =>
    post(actor, 'request', {
      kind,
      studentId,
      previous: 0,
      reason: 'Please check the last question.',
      ...input,
    })
  assert.throws(() => ask('STU-002', 'appeal'), { status: 403 })
  assert.throws(() => ask(parent, 'appeal'), { status: 403 })
  assert.throws(() => ask(parent, 'review', { studentId: 'STU-002', previous: 17 }), { status: 403 })
  assert.throws(() => ask(studentId, 'recheck', { previous: 10 }), { status: 409 })
  ask(studentId, 'recheck')
  assert.throws(() => ask(studentId, 'recheck'), { status: 409 })
  ask(studentId, 'appeal')
  ask(parent, 'review')
  assert.equal(read(parent).requests.length, 1)
  assert.equal(read(studentId).requests.length, 2)
  assert.equal(read(teacher).requests.length, 3)
  assert.deepEqual(read(otherTeacher).requests, [])
  assert.deepEqual(read('STU-002').requests, [])
  const reply = { requestId: 1, revision: 1, reply: 'Five additional points due.' }
  assert.throws(() => post(otherTeacher, 'reply', reply), { status: 403 })
  post(teacher, 'reply', reply)
  const decision = {
    requestId: 1,
    decision: 'corrected',
    marks: 5,
    revision: 2,
    previous: 0,
    response: 'Correction approved.',
  }
  for (const data of [{ revision: 1 }, { marks: 55 }, { marks: 0 }, { previous: 42 }, { response: '' }])
    assert.throws(() => post(admin, 'resolve', { ...decision, ...data }))
  assert.throws(() => post(teacher, 'resolve', decision), { status: 403 })
  assert.equal(read(studentId).results[0].marks, 0)
  post(admin, 'resolve', decision)
  assert.throws(() => post(admin, 'resolve', decision), { status: 409 })
  const resolved = read(studentId).requests.find((row) => row.id === 1)
  assert.equal(resolved.reply, reply.reply)
  assert.equal(resolved.originalMarks, 0)
  assert.equal(resolved.finalMarks, 5)
  assert.equal(read(parent).results[0].marks, 5)
  patch('parents', parent, { studentIds: [] })
  assert.deepEqual(read(parent).requests, [])
  assert.deepEqual(read(parent).results, [])
  patch('students', studentId, { classId: 'CLS-002' })
  assert.deepEqual(read(teacher).requests, [])
  assert.equal(read(studentId).requests.length, 2)
  assert.equal(read(admin).requests.length, 3)
})

test('accommodations follow current students, family links and teacher assignments', (t) => {
  const { read, post, patch } = setup(t)
  const record = { studentId, minutes: 30, instructions: 'Use quiet room.', revision: 0 }
  for (const id of [studentId, otherTeacher, parent])
    assert.throws(() => post(id, 'accommodate', record), { status: 403 })
  for (const minutes of [-1, 0.1, 500])
    assert.throws(() => post(teacher, 'accommodate', { ...record, minutes }), { status: 400 })
  post(teacher, 'accommodate', record)
  assert.throws(() => post(admin, 'accommodate', record), { status: 409 })
  for (const id of [admin, teacher, studentId, parent]) assert.equal(read(id).accommodations[0].minutes, 30)
  for (const id of [otherTeacher, 'STU-002', 'STU-003']) assert.deepEqual(read(id).accommodations, [])
  post(admin, 'accommodate', { ...record, revision: 1, minutes: 40 })
  patch('teachers', teacher, { subjectIds: [] })
  assert.deepEqual(read(teacher).accommodations, [])
  assert.throws(() => post(teacher, 'remove', { studentId, revision: 2 }), { status: 403 })
  patch('students', studentId, { classId: 'CLS-002' })
  assert.deepEqual(read(parent).accommodations, [])
  post(admin, 'remove', { studentId, revision: 2 })
  assert.deepEqual(read(admin).accommodations, [])
})

test('delegated examination grants are checked on each read and write', (t) => {
  const { db, read, draft, change } = setup(t)
  const officer = 'OFC-001'
  db.exec(`INSERT INTO users(id,role,name) VALUES ('OFC-001','admin','Exam officer');
    INSERT INTO access_roles(id,name,grants) VALUES ('ACL-001','Examination','["assessment"]');
    INSERT INTO office_members(userId,roleId,enabled) VALUES ('OFC-001','ACL-001',1)`)
  draft([studentMark])
  change('submit', 1, teacher)
  assert.equal(read(officer).releases[0].status, 'submitted')
  change('approve', 2, officer)
  db.exec(`UPDATE access_roles SET grants='["academic"]'`)
  assert.equal(read(officer), undefined)
  assert.throws(() => change('publish', 3, officer), { status: 403 })
  assert.deepEqual(read(studentId).results, [])
})

for (const phase of ['approve', 'publish']) {
  test('transfer before ' + phase + ' preserves the entire draft until controller review', (t) => {
    const { read, draft, change, patch } = setup(t)
    const second = 'STU-002'
    draft([studentMark, { studentId: second, marks: 43, previous: null }])
    change('submit', 1, teacher)
    if (phase === 'publish') change('approve', 2)
    const revision = phase === 'approve' ? 2 : 3
    patch('students', second, { classId: 'CLS-002' })
    const release = () => read(admin).releases[0]
    const before = release()
    assert.deepEqual(before.transferIds, [second])
    assert.equal(read(teacher).releases[0].transferIds, undefined)
    assert.equal(read(teacher).releases[0].results.length, 1)
    assert.throws(() => change(phase, revision), { status: 409, message: /Tara.*STU-002/ })
    assert.deepEqual(release(), before)
    assert.deepEqual(read(studentId).results, [])
    assert.deepEqual(read(second).results, [])
    const remove = (studentIds = [second], who = admin) =>
      change('excludeTransfers', revision, who, { studentIds })
    assert.throws(() => remove([second], teacher), { status: 403 })
    assert.throws(() => remove([studentId]), { status: 409 })
    patch('students', second, { classId: 'CLS-001' })
    assert.throws(() => remove(), { status: 409 })
    assert.equal(release().results.length, 2)
    patch('students', second, { classId: '' })
    remove()
    assert.equal(release().status, 'draft')
    assert.deepEqual(
      release().results.map((r) => ({ ...r })),
      [{ studentId, marks: 0 }],
    )
    assert.throws(() => change('publish', revision + 1), { status: 409 })
    change('submit', revision + 1)
    change('approve', revision + 2)
    change('publish', revision + 3)
    assert.equal(read(studentId).results[0].marks, 0)
    assert.deepEqual(read(second).results, [])
  })
}

test('a controller may still publish a correction to an existing result after transfer', (t) => {
  const { direct, read, draft, change, patch } = setup(t)
  direct([{ studentId, marks: 0 }])
  draft([{ studentId, marks: 42, previous: 0 }])
  change('submit', 1, teacher)
  patch('students', studentId, { classId: 'CLS-002' })
  assert.equal(read(admin).releases[0].transferIds, undefined)
  change('approve', 2)
  change('publish', 3)
  assert.equal(read(studentId).results[0].marks, 42)
})
