import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit } from './quizzes.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (kind, input) => editRecord(db, 'POST', kind, null, input)
  const change = (kind, id, input) => editRecord(db, 'PATCH', kind, id, input)
  add('classes', { name: 'One' })
  add('classes', { name: 'Two' })
  add('subjects', { name: 'Science', classIds: ['CLS-001'] })
  add('subjects', { name: 'Art', classIds: ['CLS-001', 'CLS-002'] })
  add('teachers', { name: 'Ava', subjectIds: ['SUB-001'] })
  add('teachers', { name: 'Ali', subjectIds: ['SUB-001'] })
  add('students', { name: 'Sara', classId: 'CLS-001' })
  add('students', { name: 'Luis', classId: 'CLS-001' })
  add('students', { name: 'Nora', classId: 'CLS-002' })
  add('parents', { name: 'Anu', studentIds: ['STU-001'] })
  const read = (id = 'TCH-001') => readState(db, false, id).quizzes
  const body = {
    title: 'Water',
    sessionId: 'ACY-001',
    subjectId: 'SUB-001',
    classId: 'CLS-001',
    questions: [
      { prompt: 'Freezing point?', choices: ['0', '100'], correct: 0, points: 2 },
      { prompt: 'Boiling point?', choices: ['0', '100'], correct: 1, points: 1 },
    ],
  }
  const create = (input = {}, id = 'TCH-001') =>
    edit(db, { role: 'teacher', id }, 'POST', 'quizzes', null, { ...body, ...input })
  const update = (input, id = 'TCH-001', method = 'PATCH') =>
    edit(db, { role: 'teacher', id }, method, 'quizzes', 'QIZ-001', input)
  const submit = (answers, id = 'STU-001', input = {}) =>
    edit(db, { role: 'student', id }, 'POST', 'attempts', null, { quizId: 'QIZ-001', answers, ...input })
  return { db, add, change, read, body, create, update, submit }
}

test('quiz answers and scores are private until release, and visible only to the right class and family', (t) => {
  const { read, create, update, submit, change } = setup(t)
  create()
  assert.equal(read()[0].status, 'draft')
  assert.deepEqual(read('STU-001'), [])
  assert.deepEqual(read('TCH-002'), [])
  assert.deepEqual(read('PAR-001'), [])
  assert.throws(() => submit([1, 1]), { status: 409 })
  assert.throws(() => update({ revision: 1, status: 'open' }, 'TCH-002'), { status: 404 })
  update({ revision: 1, title: 'Water temperatures' })
  assert.throws(() => update({ revision: 1, status: 'open' }), { status: 409 })
  update({ revision: 2, status: 'open' })
  assert.equal(read('STU-001')[0].title, 'Water temperatures')
  assert.deepEqual(read('STU-003'), [])
  assert.throws(() => submit([0, 0], 'STU-003'), { status: 409 })
  assert.throws(() => submit([0, 0], 'STU-001', { score: 3 }), { status: 400 })
  for (const answers of [[], [1], [1, null], [1, 2], [1, true], ['1', 1]])
    assert.throws(() => submit(answers), { status: 400 })
  submit([0, 0])
  assert.throws(() => submit([0, 1]), { status: 409 })
  assert.deepEqual(read('STU-002')[0].attempts, [])
  submit([1, 0], 'STU-002')
  assert.equal(read()[0].attempts[0].score, 0)
  assert.equal(read()[0].attempts[1].score, 2)
  assert.equal(read()[0].total, 3)
  const pending = read('STU-001')[0]
  assert.equal(pending.attempts.length, 1)
  assert.equal(pending.attempts[0].studentId, 'STU-001')
  assert.doesNotMatch(JSON.stringify(pending), /correct|answers|score/)
  assert.throws(() => update({ revision: 3, questions: [] }), { status: 400 })
  assert.throws(() => update({ revision: 3 }, 'TCH-001', 'DELETE'), { status: 409 })
  update({ revision: 3, status: 'closed' })
  assert.deepEqual(read('PAR-001'), [])
  assert.throws(() => submit([1, 1]), { status: 409 })
  update({ revision: 4, status: 'released' })
  assert.throws(() => update({ revision: 5, status: 'open' }), { status: 409 })
  const result = read('STU-001')[0]
  assert.deepEqual(result.attempts[0].answers, [0, 0])
  assert.equal(result.questions[0].correct, 0)
  assert.equal(result.attempts[0].score, 2)
  const family = read('PAR-001')[0]
  assert.deepEqual(family.questions, [])
  assert.equal(family.attempts.length, 1)
  assert.equal(family.attempts[0].score, 2)
  assert.equal(family.attempts[0].answers, undefined)
  change('parents', 'PAR-001', { studentIds: [] })
  assert.deepEqual(read('PAR-001'), [])
})

test('teacher permissions follow subject links, attempts follow enrolment, released history survives transfers', (t) => {
  const { db, add, read, change, create, submit, update } = setup(t)
  assert.throws(() => create({ subjectId: 'SUB-002' }), { status: 403 })
  assert.throws(() => create({ classId: 'CLS-002' }), { status: 403 })
  create({ status: 'open' })
  change('teachers', 'TCH-001', { subjectIds: [] })
  assert.deepEqual(read(), [])
  assert.deepEqual(read('STU-001'), [])
  assert.throws(() => submit([0, 1]), { status: 409 })
  change('teachers', 'TCH-001', { subjectIds: ['SUB-001'] })
  submit([0, 1])
  change('students', 'STU-001', { classId: 'CLS-002' })
  assert.deepEqual(read()[0].attempts, [])
  assert.deepEqual(read('STU-001'), [])
  update({ status: 'released', revision: 1 })
  add('academics', { name: 'Next', active: true, startDate: '2030-01-01', endDate: '2030-12-31' })
  assert.deepEqual(read(), [])
  assert.equal(read('STU-001')[0].attempts[0].score, 3)
  assert.equal(read('PAR-001')[0].attempts[0].score, 3)
  assert.deepEqual(read('STU-002'), [])
  assert.throws(() => create(), { status: 409 })
  for (const [kind, id] of [
    ['teachers', 'TCH-001'],
    ['students', 'STU-001'],
    ['classes', 'CLS-001'],
    ['subjects', 'SUB-001'],
    ['academics', 'ACY-001'],
  ]) {
    assert.throws(() => editRecord(db, 'DELETE', kind, id), { status: 409 })
  }
  assert.throws(() => change('subjects', 'SUB-001', { classIds: [] }), { status: 409 })
})

test('quiz validation, role restrictions, draft deletion, and server-side deadlines', (t) => {
  const { db, create, read, update, body, submit } = setup(t)
  for (const patch of [
    { choices: ['A', ' a'] },
    { choices: ['A'] },
    { correct: 2 },
    { points: 0 },
    { points: 1.5 },
    { prompt: '' },
  ]) {
    assert.throws(() => create({ questions: [{ ...body.questions[0], ...patch }] }), { status: 400 })
  }
  for (const patch of [
    { teacherId: 'TCH-002' },
    { questions: [] },
    { questions: Array(31).fill(body.questions[0]) },
    { status: 'released' },
    { dueDate: '1900-01-01' },
  ]) {
    assert.throws(() => create(patch), { status: 400 })
  }
  for (const role of ['admin', 'parent', 'student'])
    assert.throws(() => edit(db, { role }, 'POST', 'quizzes', null, body), { status: 403 })
  for (const role of ['admin', 'teacher', 'parent'])
    assert.throws(() => edit(db, { role }, 'POST', 'attempts', null, {}), { status: 403 })
  create()
  update({ revision: 1 }, 'TCH-001', 'DELETE')
  assert.deepEqual(read(), [])
  create({ status: 'open' })
  db.exec("UPDATE quizzes SET dueDate='2001-01-01'")
  assert.equal(read()[0].closed, true)
  assert.deepEqual(read('STU-001'), [])
  assert.throws(() => submit([0, 1], 'STU-001', { quizId: 'QIZ-002' }), { status: 409 })
})
