import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import {
  editCoursework,
  editSubmission,
  editFeedback,
  readSubmissions,
  readCoursework,
} from './coursework.mjs'
import * as connect from './connect.mjs'
import * as studio from './studio.mjs'
import * as quizzes from './quizzes.mjs'

const teacher = { id: 'TCH-001', role: 'teacher' }
const other = { id: 'TCH-002', role: 'teacher' }
const student = { id: 'STU-001', role: 'student' }
const peer = { id: 'STU-002', role: 'student' }
const unrelated = { id: 'STU-003', role: 'student' }
const parent = { id: 'PAR-001', role: 'parent' }
const group = { sessionId: 'ACY-001', classId: 'CLS-001', subjectId: 'SUB-001' }

function setup(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (name, input) => editRecord(db, 'POST', name, null, input)
  for (const name of ['One', 'Two']) add('classes', { name })
  add('subjects', { name: 'Science', classIds: ['CLS-001', 'CLS-002'] })
  for (const name of ['Ava', 'Nora']) add('teachers', { name, subjectIds: ['SUB-001'] })
  for (const name of ['Sue', 'Sam', 'Ali'])
    add('students', { name, classId: name === 'Ali' ? 'CLS-002' : 'CLS-001' })
  add('parents', { name: 'Ona', studentIds: [student.id] })
  return db
}

test('rubric templates are teacher-owned, validated and snapshotted with assessed work', (t) => {
  const db = setup(t)
  const template = {
    title: 'Research',
    criteria: [
      { label: 'Source quality', limit: 40 },
      { label: 'Reasoning', limit: 60 },
    ],
  }
  const create = (user, body) => studio.edit(db, user, 'POST', 'rubrics', null, body)
  assert.throws(() => create(student, template), { status: 403 })
  assert.throws(() => create(teacher, { ...template, criteria: template.criteria.slice(0, 1) }), {
    status: 400,
  })
  assert.throws(
    () => create(teacher, { ...template, criteria: [template.criteria[0], { label: 'Other', limit: 41 }] }),
    { status: 400 },
  )
  create(teacher, template)
  assert.deepEqual(studio.read(db, other).studio.rubrics, [])
  assert.deepEqual(studio.read(db, student), {})
  const [{ id, revision }] = studio.read(db, teacher).studio.rubrics
  const edit = (user, method, body) => studio.edit(db, user, method, 'rubrics', id, body)
  assert.throws(() => edit(other, 'DELETE', { revision }), { status: 404 })
  editCoursework(db, teacher, 'POST', null, {
    ...group,
    title: 'Report',
    type: 'assignment',
    details: 'Write a report.',
    dueDate: db.prepare('SELECT endDate FROM academic_sessions WHERE active=1').get().endDate,
  })
  editSubmission(db, student, 'POST', null, {
    courseworkId: readCoursework(db, student)[0].id,
    details: 'My work',
  })
  const answer = readSubmissions(db, teacher)[0]
  const grade = (rev, score, scores) =>
    editFeedback(db, teacher, 'PATCH', answer.id, { revision: rev, score, rubric: { id, revision, scores } })
  assert.throws(() => grade(1, 80, [41, 39]), { status: 400 })
  assert.throws(() => grade(1, 80, [39, 39]), { status: 400 })
  grade(1, 80, [30, 50])
  edit(teacher, 'PATCH', { revision, ...template, title: 'Updated report' })
  assert.throws(() => edit(teacher, 'DELETE', { revision }), { status: 409 })
  edit(teacher, 'DELETE', { revision: 2 })
  const expected = { ...template, id, revision, scores: [30, 50] }
  assert.deepEqual(readSubmissions(db, student)[0].feedback.rubric, expected)
  assert.deepEqual(readState(db, false, parent.id).familyWork[0].submissions[0].feedback.rubric, expected)
  assert.deepEqual(readSubmissions(db, peer), [])
  grade(2, 90, [35, 55])
  assert.equal(readSubmissions(db, student)[0].feedback.score, 90)
  editFeedback(db, teacher, 'DELETE', answer.id, { revision: 3 })
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM graded_rubrics').get().n, 0)
})

test('quiz shuffling remains stable by student and scores map back to the teacher order', (t) => {
  const db = setup(t)
  const questions = Array.from({ length: 16 }, (_, i) => ({
    prompt: String(i),
    choices: ['Even', 'Odd'],
    correct: i % 2,
    points: i + 1,
  }))
  const post = (shuffle) =>
    quizzes.edit(db, teacher, 'POST', 'quizzes', null, {
      ...group,
      questions,
      title: 'Parity',
      shuffle,
      status: 'open',
    })
  assert.throws(() => post('yes'), { status: 400 })
  post(true)
  db.prepare('UPDATE quiz_shuffle SET seed=?').run('fixed test seed')
  const get = (user) => quizzes.read(db, user).quizzes[0]
  const presented = get(student)
  assert.doesNotMatch(JSON.stringify(presented), /seed|correct|answers/)
  assert.notDeepEqual(presented.questions, get(peer).questions)
  assert.deepEqual(presented.questions, get(student).questions)
  const answers = presented.questions.map((q) => Number(q.prompt) % 2)
  quizzes.edit(db, student, 'POST', 'attempts', null, { quizId: presented.id, answers })
  assert.deepEqual(
    get(teacher).attempts[0].answers,
    questions.map((q) => q.correct),
  )
  assert.equal(get(teacher).attempts[0].score, presented.total)
  assert.throws(
    () => quizzes.edit(db, teacher, 'PATCH', 'quizzes', presented.id, { revision: 1, shuffle: false }),
    { status: 400 },
  )
  quizzes.edit(db, teacher, 'PATCH', 'quizzes', presented.id, { revision: 1, status: 'released' })
  assert.deepEqual(get(student).attempts[0].answers, answers)
  assert.deepEqual(
    get(student).questions.map((q) => q.correct),
    answers,
  )
  assert.deepEqual(get(parent).questions, [])
})

for (const external of [true, false])
  test(
    'recordings use ' +
      (external ? 'private attachments' : 'local storage') +
      ' and enforce current enrollment',
    async (t) => {
      const db = setup(t)
      const store = new Map()
      const files = external
        ? {
            replace(key, part) {
              if (key) store.delete(key)
              if (part) store.set(part.fileKey, part.bytes)
            },
            read(key) {
              return store.get(key)
            },
          }
        : undefined
      const call = (user, action, body = {}) => studio.lectures(db, user, { action, ...body }, files)
      const begin = { title: 'Lecture', mime: 'video/webm', size: 2 * 1024 * 1024 + 10 }
      assert.throws(() => call(student, 'begin', begin), { status: 403 })
      assert.throws(() => call(teacher, 'begin', { ...begin, size: 128 * 1024 * 1024 + 1 }), { status: 400 })
      const { id, unit } = call(teacher, 'begin', begin)
      const upload = (index, bytes) => call(teacher, 'part', { id, index, data: bytes.toString('base64') })
      const read = (user) => call(user, 'read', { id, index: 1 })
      const publish = (user, method = 'POST', lessonId, body = {}) =>
        connect.edit(
          db,
          user,
          method,
          'lessons',
          lessonId,
          { ...group, kind: 'recording', title: begin.title, videoId: id, ...body },
          null,
          files,
        )
      const first = Buffer.alloc(unit)
      assert.throws(() => upload(0, first), { status: 400 })
      first.write('1a45dfa3', 'hex')
      upload(0, first)
      assert.throws(() => publish(teacher), { status: 409 })
      const tail = randomBytes(10)
      upload(1, tail)
      assert.throws(() => publish(other), { status: 404 })
      assert.throws(() => call(other, 'discard', { id }), { status: 404 })
      await assert.rejects(read(student), { status: 404 })
      publish(teacher)
      assert.equal(call(teacher, 'drafts').drafts.length, 0)
      const [lesson] = connect.read(db, student).connect.lessons
      assert.deepEqual(lesson.video, { id, parts: 2, size: begin.size, mime: begin.mime })
      assert.equal(lesson.recording, '')
      const expected = tail.toString('base64')
      assert.equal((await read(student)).data, expected)
      assert.equal((await read(teacher)).data, expected)
      assert.throws(() => read(parent), { status: 403 })
      await assert.rejects(read(unrelated), { status: 404 })
      await assert.rejects(read(other), { status: 404 })
      assert.throws(() => call(teacher, 'discard', { id }), { status: 404 })
      assert.throws(() => upload(1, tail), { status: 404 })
      db.prepare('UPDATE users SET classId=? WHERE id=?').run('CLS-002', student.id)
      await assert.rejects(read(student), { status: 404 })
      publish(teacher, 'PATCH', lesson.id, { revision: 1, title: 'Updated lecture' })
      assert.equal((await read(peer)).data, expected)
      publish(teacher, 'DELETE', lesson.id, { revision: 2 })
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM studio_parts').get().n, 0)
      assert.equal(store.size, 0)
      await assert.rejects(read(peer), { status: 404 })
      const draft = call(teacher, 'begin', begin)
      assert.equal(call(teacher, 'drafts').drafts[0].id, draft.id)
      call(teacher, 'discard', { id: draft.id })
      assert.equal(call(teacher, 'drafts').drafts.length, 0)
    },
  )

test('optional search sends only a teacher-approved phrase and filters unsafe links', async (t) => {
  const db = setup(t)
  const old = process.env.BRAVE_SEARCH_API_KEY
  t.after(() => {
    if (old === undefined) delete process.env.BRAVE_SEARCH_API_KEY
    else process.env.BRAVE_SEARCH_API_KEY = old
  })
  delete process.env.BRAVE_SEARCH_API_KEY
  let sent = 0
  const mock = async (url, options) => {
    sent++
    assert.equal(url.searchParams.get('q'), 'School library')
    assert.doesNotMatch(url.href, /sensitive|STU-/)
    assert.equal(options.headers['X-Subscription-Token'], 'mock')
    return Response.json({
      web: {
        results: [
          { url: 'javascript:alert(1)', description: 'unsafe' },
          { url: 'https://example.org/', title: 'Library', description: 'School library' },
        ],
      },
    })
  }
  const check = (user, approved) =>
    studio.webcheck(
      db,
      user,
      { approved, query: 'School library', studentId: 'STU-001', details: 'sensitive' },
      mock,
    )
  await assert.rejects(check(teacher, true), { status: 409 })
  process.env.BRAVE_SEARCH_API_KEY = 'mock'
  await assert.rejects(check(student, true), { status: 403 })
  await assert.rejects(check(teacher, false), { status: 400 })
  assert.equal(sent, 0)
  assert.deepEqual((await check(teacher, true)).sources, [
    { url: 'https://example.org/', title: 'Library', text: 'School library' },
  ])
  assert.equal(sent, 1)
})
