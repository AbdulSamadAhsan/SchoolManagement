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

test('private quiz drafts resume in shuffled order and reject stale tabs, transfers and closed quizzes', (t) => {
  const { db, read, create, update, submit, change } = setup(t)
  create({ status: 'open', shuffle: true })
  const student = () => read('STU-001')[0]
  const questions = student().questions
  const answers = questions.map((q) => (q.prompt === 'Freezing point?' ? 0 : 1))
  const save = (values, draftRevision = 0) => submit(values, 'STU-001', { action: 'save', draftRevision })
  for (const values of [[true, null], [2, null], [0], ['0', null]]) {
    assert.throws(() => save(values), { status: 400 })
  }
  const partial = [answers[0], null]
  save(partial)
  assert.deepEqual(student().questions, questions)
  assert.deepEqual(student().draft.answers, partial)
  assert.equal(student().draft.revision, 1)
  assert.deepEqual(student().attempts, [])
  assert.doesNotMatch(JSON.stringify(student()), /correct|score/)
  assert.equal(read()[0].draft, undefined)
  assert.equal(read('STU-002')[0].draft, undefined)
  assert.deepEqual(read('PAR-001'), [])
  assert.throws(() => save(answers), { status: 409 })
  assert.throws(() => submit(answers), { status: 409 })
  assert.throws(() => submit(partial, 'STU-001', { draftRevision: 1 }), { status: 400 })
  change('students', 'STU-001', { classId: 'CLS-002' })
  assert.equal(student(), undefined)
  assert.throws(() => save(answers, 1), { status: 409 })
  change('students', 'STU-001', { classId: 'CLS-001' })
  save(answers, 1)
  assert.deepEqual(student().draft.answers, answers)
  assert.throws(() => submit(answers, 'STU-001', { draftRevision: 1 }), { status: 409 })
  submit(answers, 'STU-001', { draftRevision: 2 })
  assert.equal(student().draft, undefined)
  assert.equal(read()[0].attempts[0].score, 3)
  assert.throws(() => save(partial), { status: 409 })
  submit([null, 1], 'STU-002', { action: 'save' })
  update({ status: 'closed', revision: 1 })
  assert.equal(db.prepare('SELECT count(*) AS n FROM quiz_answer_drafts').get().n, 0)
  assert.throws(() => submit(partial, 'STU-002', { action: 'save' }), { status: 409 })
  update({ status: 'released', revision: 2 })
  assert.deepEqual(student().attempts[0].answers, answers)
})

test('retakes are opt-in, capped and immutable, retain attempt history and release only the best to family', (t) => {
  const { read, create, update, submit } = setup(t)
  for (const maxAttempts of [0, 6, 2.5, '2', null])
    assert.throws(() => create({ maxAttempts }), { status: 400 })
  create()
  assert.equal(read()[0].maxAttempts, 1)
  update({ maxAttempts: 3, revision: 1 })
  update({ status: 'open', revision: 2 })
  assert.throws(() => update({ revision: 3, maxAttempts: 5 }), { status: 400 })
  const student = () => read('STU-001')[0]
  const retake = (attemptNumber, answers, options = {}) =>
    submit(answers, 'STU-001', { attemptNumber, ...options })
  assert.equal(student().maxAttempts, 3)
  submit([1, 0])
  assert.throws(() => submit([0, 1]), { status: 409 })
  assert.throws(() => retake(3, [1, 0]), { status: 409 })
  retake(2, [0, null], { action: 'save' })
  assert.equal(student().attempts.length, 1)
  assert.deepEqual(student().draft.answers, [0, null])
  retake(2, [0, 1], { draftRevision: 1 })
  assert.throws(() => retake(2, [0, 1], { draftRevision: 1 }), { status: 409 })
  retake(3, [0, 0])
  assert.throws(() => retake(4, [0, 0]), { status: 409 })
  assert.throws(() => retake(4, [null, 0], { action: 'save' }), { status: 409 })
  assert.doesNotMatch(JSON.stringify(student()), /correct|score|counts|answers/)
  assert.equal(student().attempts.length, 3)
  assert.deepEqual(read('PAR-001'), [])
  assert.deepEqual(read('STU-002')[0].attempts, [])
  submit([1, 1], 'STU-002')
  assert.equal(read()[0].attempts.length, 4)
  const history = read()[0].attempts.filter((a) => a.studentId === 'STU-001')
  assert.deepEqual(
    history.map((a) => [a.number, a.score, a.counts]),
    [
      [1, 0, false],
      [2, 3, true],
      [3, 2, false],
    ],
  )
  update({ status: 'released', revision: 3 })
  assert.deepEqual(student().attempts, history)
  const family = read('PAR-001')[0].attempts
  assert.equal(family.length, 1)
  assert.equal(family[0].score, 3)
  assert.equal(family[0].number, 2)
  assert.equal(family[0].answers, undefined)
  assert.throws(() => submit([0, 1], 'STU-002', { attemptNumber: 2 }), { status: 409 })
})

test('mixed questions preserve private shuffled drafts, match text and require exact selections', (t) => {
  const { read, create, update, submit } = setup(t)
  const multi = {
    type: 'multiple',
    prompt: 'Even numbers?',
    choices: ['1', '2', '4'],
    correct: [1, 2],
    points: 3,
  }
  const short = { type: 'short', prompt: 'Capital of India?', correct: 'New Delhi', points: 2 }
  for (const correct of [[1], [1, 1], [1, 3], ['1', 2]])
    assert.throws(() => create({ questions: [{ ...multi, correct }] }), { status: 400 })
  assert.throws(() => create({ questions: [{ ...short, correct: ' ' }] }), { status: 400 })
  create({ questions: [multi, short], status: 'open', shuffle: true })
  const student = 'STU-001'
  const questions = read(student)[0].questions
  assert.doesNotMatch(JSON.stringify(questions), /correct|Delhi/)
  const answers = (id, choice, text) => read(id)[0].questions.map((q) => (q.type === 'short' ? text : choice))
  for (const invalid of [[1, 1], [1, 4], [], 1, '1'])
    assert.throws(() => submit(answers(student, invalid, 'ok')), { status: 400 })
  assert.throws(() => submit(answers(student, [1], '   ')), { status: 400 })
  const partial = answers(student, [2], null)
  submit(partial, student, { action: 'save' })
  assert.deepEqual(read(student)[0].draft.answers, partial)
  const correct = answers(student, [2, 1], ' new   DELHI ')
  submit(correct, student, { draftRevision: 1 })
  submit(answers('STU-002', [0, 1, 2], 'Delhi'), 'STU-002')
  assert.deepEqual(
    read()[0]
      .attempts.map((a) => a.score)
      .sort(),
    [0, 5],
  )
  assert.equal(read(student)[0].attempts[0].earned, undefined)
  update({ status: 'released', revision: 1 })
  assert.deepEqual(read(student)[0].attempts[0].answers, correct)
  assert.deepEqual(
    read(student)[0].attempts[0].earned,
    questions.map((q) => q.points),
  )
  assert.equal(read('PAR-001')[0].attempts[0].earned, undefined)
})
