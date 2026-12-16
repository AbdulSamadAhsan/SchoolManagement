import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { coach, edit, read } from './mentor.mjs'
import * as faculty from './faculty.mjs'

const student = { role: 'student', id: 'STU-001' }
const peer = { role: 'student', id: 'STU-002' }
const teacher = { role: 'teacher', id: 'TCH-001' }
const second = { role: 'teacher', id: 'TCH-002' }
const parent = { role: 'parent', id: 'PAR-001' }
const admin = { role: 'admin', id: 'ADM-001' }
const password = () => randomBytes(3).toString('hex')
const study = { kind: 'study', mode: 'local', question: 'Explain photosynthesis.' }
const drafts = {
  kind: 'drafts',
  mode: 'local',
  subjectId: 'SUB-001',
  topic: 'Division',
  level: 'Easy',
  count: 3,
}

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: password() },
  })
  t.after(() => db.close())
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  add('classes', { name: 'Birch' })
  add('classes', { name: 'Pine' })
  add('subjects', { name: 'Math', classIds: ['CLS-001'] })
  add('subjects', { name: 'French', classIds: ['CLS-002'] })
  add('teachers', { name: 'Ava', subjectIds: ['SUB-001'], email: 'ava@example.test', password: password() })
  add('teachers', { name: 'Sam', subjectIds: ['SUB-001'], email: 'sam@example.test', password: password() })
  add('teachers', { name: 'Eli', subjectIds: ['SUB-001'] })
  add('students', { name: 'Lee', classId: 'CLS-001' })
  add('students', { name: 'Kai', classId: 'CLS-001' })
  add('parents', { name: 'Alex', studentIds: [student.id] })
  return db
}

test('academic goals belong only to their owner and check progress, dates and stale updates', (t) => {
  const db = setup(t)
  const save = (user, data, id = null, method = id ? 'PATCH' : 'POST') =>
    edit(db, user, method, 'goals', id, data)
  const goal = {
    title: 'Read each morning',
    target: 10,
    progress: 2,
    unit: 'pages',
    dueDate: '2030-01-15',
    plan: 'Start at 8.',
  }
  for (const user of [teacher, parent, admin]) assert.throws(() => save(user, goal), { status: 403 })
  for (const input of [{ target: 0 }, { progress: 11 }, { progress: 0.5 }, { dueDate: '2030-02-30' }]) {
    assert.throws(() => save(student, { ...goal, ...input }), { status: 400 })
  }
  save(student, { ...goal, studentId: peer.id })
  const [row] = read(db, student).mentor.goals
  assert.equal(row.studentId, student.id)
  assert.deepEqual(read(db, peer).mentor.goals, [])
  assert.equal(read(db, teacher).mentor.goals, undefined)
  assert.equal(read(db, parent).mentor, undefined)
  assert.equal(read(db, admin).mentor, undefined)
  const update = { revision: row.revision, progress: 10 }
  assert.throws(() => save(peer, update, row.id), { status: 404 })
  save(student, update, row.id)
  assert.equal(read(db, student).mentor.goals[0].progress, 10)
  assert.throws(() => save(student, update, row.id, 'DELETE'), { status: 409 })
  save(student, { revision: 2 }, row.id, 'DELETE')
  assert.deepEqual(read(db, student).mentor.goals, [])
})

test('only a selected current teacher can see or answer a career request', (t) => {
  const db = setup(t)
  const ask = (teacherId = teacher.id) =>
    edit(db, student, 'POST', 'counseling', null, {
      teacherId,
      pathway: 'Technology',
      question: 'Which subjects are useful?',
    })
  const patch = (who, id, action = 'respond') =>
    edit(db, who, 'PATCH', 'counseling', id, { action, response: 'Try a mathematics club.' })
  const inbox = (who) => read(db, who).mentor.requests
  assert.deepEqual(
    read(db, student).mentor.teachers.map((x) => x.id),
    [teacher.id, second.id],
  )
  assert.throws(() => ask('TCH-003'), { status: 403 })
  ask()
  assert.throws(() => ask(), { status: 409 })
  assert.deepEqual(inbox(second), [])
  assert.deepEqual(inbox(peer), [])
  const [{ id }] = inbox(teacher)
  assert.throws(() => patch(parent, id), { status: 403 })
  assert.throws(() => patch(student, id), { status: 403 })
  assert.throws(() => patch(second, id), { status: 404 })
  assert.throws(() => patch(peer, id, 'withdraw'), { status: 404 })
  patch(teacher, id)
  assert.equal(inbox(student)[0].response, 'Try a mathematics club.')
  assert.throws(() => patch(teacher, id), { status: 409 })
  ask()
  const next = inbox(teacher)[0]
  editRecord(db, 'PATCH', 'teachers', teacher.id, { subjectIds: ['SUB-002'] })
  assert.deepEqual(inbox(teacher), [])
  assert.throws(() => ask(), { status: 403 })
  assert.throws(() => patch(teacher, next.id), { status: 404 })
  assert.equal(inbox(student)[0].connected, 0)
  patch(student, next.id, 'withdraw')
  editRecord(db, 'PATCH', 'teachers', teacher.id, { subjectIds: ['SUB-001'] })
  assert.deepEqual(
    inbox(teacher).map((x) => x.id),
    [id],
  )
})

test('local study help and teacher drafts work in demo without fetching or writing to the bank', async (t) => {
  const db = setup(t)
  db.exec("UPDATE school SET mode='demo'")
  const none = {
    env: { CLASSWELL_AI: 'openai', OPENAI_API_KEY: 'mock' },
    send: () => assert.fail('Unexpected send'),
  }
  assert.equal(read(db, student).mentor.ai, false)
  await assert.rejects(coach(db, student, { ...study, mode: 'ai', consent: true }, none), { status: 403 })
  for (const [question, match] of [
    ['Explain photosynthesis', /carbon dioxide/],
    ['18 * 7', /126/],
    ['What is 19 plus 3?', /19 \+ 3 = 22/],
    ['21 / 0', /undefined/],
    ['How do I add fractions?', /denominator/],
  ]) {
    const result = await coach(db, student, { ...study, question }, none)
    assert.equal(result.mode, 'local')
    assert.match(result.explanation, match)
    assert.ok(result.practice && result.answer)
  }
  const notes =
    'A desert receives very little rainfall. Tundra is a cold habitat with a short growing season.'
  const custom = await coach(db, student, { ...study, question: 'Explain tundra', notes }, none)
  assert.match(custom.explanation, /notes\nTundra/)
  assert.match(custom.practice, /_____/)
  await assert.rejects(coach(db, student, { ...study, question: 'Unfamiliar topic' }, none), { status: 400 })
  await assert.rejects(coach(db, student, drafts, none), { status: 403 })
  await assert.rejects(coach(db, teacher, study, none), { status: 403 })
  await assert.rejects(coach(db, teacher, { ...drafts, subjectId: 'SUB-002' }, none), { status: 403 })
  await assert.rejects(coach(db, teacher, { ...drafts, count: 5 }, none), { status: 400 })
  const result = await coach(db, teacher, drafts, none)
  assert.equal(result.drafts.length, 3)
  assert.equal(result.drafts[0].answer, '3')
  const generated = await coach(db, teacher, { ...drafts, topic: 'Habitat', notes, level: 'Challenge' }, none)
  assert.equal(new Set(generated.drafts.map((x) => x.prompt)).size, 3)
  assert.deepEqual(faculty.read(db, teacher).faculty.questions, [])
  faculty.edit(db, teacher, 'POST', 'questions', null, {
    ...generated.drafts[0],
    subjectId: drafts.subjectId,
    choices: [],
  })
  assert.equal(faculty.read(db, teacher).faculty.questions.length, 1)
})

test('online assistant requires school opt-in and per-prompt consent, sends only learning material and limits calls', async (t) => {
  const db = setup(t)
  const sent = []
  const reply = { explanation: 'Example', practice: 'Practise', answer: 'Answer' }
  const options = {
    env: { CLASSWELL_AI: 'openai', OPENAI_API_KEY: 'mock' },
    send: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/chat/completions')
      const body = JSON.parse(init.body)
      assert.equal(body.store, false)
      const data = JSON.parse(body.messages.at(-1).content)
      sent.push(data)
      const content = data.kind === 'study' ? reply : { drafts: [{ prompt: 'Divide 4 by 2.', answer: '2' }] }
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
    },
  }
  const online = {
    ...study,
    mode: 'ai',
    consent: true,
    studentId: student.id,
    history: ['Private'],
    marks: 98,
  }
  await assert.rejects(coach(db, student, online, { ...options, env: {} }), { status: 403 })
  await assert.rejects(coach(db, student, { ...online, consent: 'yes' }, options), { status: 403 })
  await assert.rejects(coach(db, student, { ...online, notes: 'STU-001' }, options), { status: 400 })
  await assert.rejects(coach(db, student, { ...online, notes: 'person@example.test' }, options), {
    status: 400,
  })
  assert.equal(sent.length, 0)
  assert.deepEqual(await coach(db, student, online, options), { mode: 'ai', ...reply })
  await coach(db, teacher, { ...drafts, count: 1, consent: true, mode: 'ai' }, options)
  assert.deepEqual(sent, [
    { kind: 'study', question: study.question, notes: '' },
    { kind: 'drafts', topic: drafts.topic, level: drafts.level, count: 1, notes: '' },
  ])
  await assert.rejects(
    coach(db, student, online, { ...options, send: async () => Response.json({ unexpected: true }) }),
    { status: 502 },
  )
  db.prepare('UPDATE mentor_usage SET count=20 WHERE userId=?').run(student.id)
  await assert.rejects(coach(db, student, online, options), { status: 429 })
  assert.equal((await coach(db, student, study, options)).mode, 'local')
  assert.equal(sent.length, 2)
})
