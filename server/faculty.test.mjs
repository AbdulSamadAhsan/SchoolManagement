import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { read, edit } from './faculty.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (kind, input) => editRecord(db, 'POST', kind, null, input)
  const update = (kind, id, input) => editRecord(db, 'PATCH', kind, id, input)
  add('classes', { name: 'One' })
  add('classes', { name: 'Two' })
  add('subjects', { name: 'Math', classIds: ['CLS-001'] })
  add('subjects', { name: 'Art', classIds: ['CLS-002'] })
  add('teachers', { name: 'Ava', subjectIds: ['SUB-001'] })
  add('teachers', { name: 'Ali', subjectIds: ['SUB-001'] })
  add('students', { name: 'Sara', classId: 'CLS-001' })
  add('students', { name: 'Luis', classId: 'CLS-001' })
  add('students', { name: 'Nora', classId: 'CLS-002' })
  add('parents', { name: 'Anu', studentIds: ['STU-001'] })
  const user = { id: 'TCH-001', role: 'teacher' }
  const view = (role = 'teacher', id = 'TCH-001') => read(db, { id, role }).faculty
  const save = (collection, input, id = null, method = id ? 'PATCH' : 'POST', as = user) =>
    edit(db, as, method, collection, id, input)
  const section = { sessionId: 'ACY-001', classId: 'CLS-001', subjectId: 'SUB-001' }
  const item = {
    subjectId: 'SUB-001',
    topic: 'Addition',
    level: 'Easy',
    points: 2,
    prompt: 'Two plus two?',
    choices: ['3', '4'],
    answer: '4',
  }
  const paper = { ...section, title: 'Term assessment', duration: 45, counts: [1, 0, 0] }
  return { db, view, save, update, add, item, paper, section }
}

test('teachers manage a private question bank and generate a balanced paper with frozen answers', (t) => {
  const { save, view, item, paper } = setup(t)
  assert.throws(() => save('questions', { ...item, subjectId: 'SUB-002' }), { status: 403 })
  assert.throws(() => save('questions', { ...item, answer: 'invalid' }), { status: 400 })
  save('questions', item)
  assert.throws(() => save('questions', item), { status: 409 })
  save('questions', { ...item, prompt: 'Three plus one?' })
  save('questions', { ...item, prompt: 'Four minus one?', topic: 'Subtraction', answer: '3' })
  save('questions', {
    ...item,
    prompt: 'Two times two?',
    topic: 'Multiplication',
    level: 'Standard',
    choices: [],
  })
  assert.deepEqual(view('teacher', 'TCH-002').questions, [])
  assert.equal(view('student', 'STU-001').questions, undefined)
  assert.equal(view('admin', 'ADM-001'), undefined)
  assert.throws(() => save('papers', { ...paper, counts: [3, 0, 1] }), { status: 400 })
  assert.throws(() => save('papers', { ...paper, classId: 'CLS-002' }), { status: 403 })
  save('papers', { ...paper, counts: [2, 1, 0] })
  const [doc] = view().papers
  assert.equal(doc.questions.length, 3)
  assert.equal(new Set(doc.questions.map((q) => q.topic)).size, 3)
  assert.equal(doc.total, 6)
  assert.equal(doc.status, 'Unsigned')
  for (const q of view().questions) save('questions', { revision: q.revision }, q.id, 'DELETE')
  assert.deepEqual(view().papers[0], doc)
  assert.equal(view().questions.length, 0)
  save('papers', { revision: 1 }, doc.id, 'DELETE')
  assert.equal(view().papers.length, 0)
})

test('paper signatures cover the immutable questions, answers, drawn ink, teacher and paper ID', (t) => {
  const { db, save, view, item, paper } = setup(t)
  save('questions', item)
  save('papers', paper)
  const [doc] = view().papers
  const input = {
    action: 'sign',
    revision: 1,
    name: 'Ava',
    digest: doc.digest,
    ink: [
      [
        [12, 8],
        [16, 24],
      ],
    ],
  }
  assert.throws(() => save('papers', { ...input, digest: 'mismatch' }, doc.id), { status: 409 })
  assert.throws(() => save('papers', { ...input, name: 'Ali' }, doc.id), { status: 400 })
  assert.throws(
    () =>
      save(
        'papers',
        {
          ...input,
          ink: [
            [
              [0, 0],
              [401, 0],
            ],
          ],
        },
        doc.id,
      ),
    { status: 400 },
  )
  assert.throws(() => save('papers', input, doc.id, 'PATCH', { role: 'teacher', id: 'TCH-002' }), {
    status: 404,
  })
  save('papers', input, doc.id)
  const [signed] = view().papers
  assert.equal(signed.status, 'Verified')
  assert.equal(signed.approval.name, 'Ava')
  assert.doesNotMatch(JSON.stringify(signed), /PRIVATE KEY|privateKey/)
  assert.throws(() => save('papers', { revision: 2 }, doc.id, 'DELETE'), { status: 409 })
  db.exec(`UPDATE faculty_papers SET document=replace(document,'Term assessment','Changed')`)
  assert.equal(view().papers[0].status, 'Invalid')
  db.exec(`UPDATE faculty_papers SET document=replace(document,'Changed','Term assessment')`)
  assert.equal(view().papers[0].status, 'Verified')
  save('papers', { revision: 2, action: 'revoke', reason: 'Replaced' }, doc.id)
  assert.equal(view().papers[0].status, 'Revoked')
  assert.throws(() => save('papers', { ...input, revision: 3 }, doc.id), { status: 409 })
})

test('syllabus progress and recommendations obey current subject, class, family and session links', (t) => {
  const { view, save, update, add, section } = setup(t)
  const topic = { ...section, title: 'Addition', planned: 6, taught: 0 }
  const plan = {
    ...section,
    studentId: 'STU-001',
    goal: 'Review math',
    advice: 'Practice for ten minutes each day.',
    done: false,
  }
  save('syllabus', topic)
  const [entry] = view().topics
  assert.throws(() => save('syllabus', { ...topic, taught: 7, revision: 1 }, entry.id), { status: 400 })
  save('syllabus', { ...topic, taught: 4, revision: 1 }, entry.id)
  assert.equal(view().topics[0].taught, 4)
  assert.throws(() => save('syllabus', { ...topic, taught: 3, revision: 1 }, entry.id), { status: 409 })
  for (const role of ['student', 'parent', 'admin'])
    assert.throws(() => save('recommendations', plan, null, 'POST', { role }), { status: 403 })
  assert.throws(() => save('recommendations', { ...plan, studentId: 'STU-003' }), { status: 403 })
  save('recommendations', plan)
  const [advice] = view().recommendations
  assert.deepEqual(view('student', 'STU-001').recommendations, [advice])
  assert.deepEqual(view('parent', 'PAR-001').recommendations, [advice])
  assert.deepEqual(view('student', 'STU-002').recommendations, [])
  assert.equal(view('student', 'STU-001').topics, undefined)
  assert.throws(() => save('recommendations', { ...plan, studentId: 'STU-002', revision: 1 }, advice.id), {
    status: 400,
  })
  save('recommendations', { ...plan, done: true, revision: 1 }, advice.id)
  assert.equal(view('student', 'STU-001').recommendations[0].done, true)
  update('parents', 'PAR-001', { studentIds: [] })
  assert.deepEqual(view('parent', 'PAR-001').recommendations, [])
  update('students', 'STU-001', { classId: 'CLS-002' })
  assert.deepEqual(view().recommendations, [])
  update('teachers', 'TCH-001', { subjectIds: [] })
  assert.deepEqual(view().topics, [])
  update('teachers', 'TCH-001', { subjectIds: ['SUB-001'] })
  add('academics', { name: 'Next', active: true, startDate: '2030-01-01', endDate: '2030-12-31' })
  assert.deepEqual(view().topics, [])
  assert.throws(() => save('syllabus', topic), { status: 403 })
})
