import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit } from './planner.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (key, data) => editRecord(db, 'POST', key, null, data)
  const change = (key, id, data) => editRecord(db, 'PATCH', key, id, data)
  add('classes', { name: 'Bees' })
  add('classes', { name: 'Ants' })
  add('subjects', { name: 'Science', classIds: ['CLS-001'] })
  add('subjects', { name: 'English', classIds: ['CLS-001', 'CLS-002'] })
  add('teachers', { name: 'Taylor', subjectIds: ['SUB-001'] })
  add('teachers', { name: 'Lee', subjectIds: ['SUB-001', 'SUB-002'] })
  add('students', { name: 'Sam', classId: 'CLS-001' })
  add('students', { name: 'Ari', classId: 'CLS-001' })
  add('students', { name: 'Val', classId: 'CLS-002' })
  add('parents', { name: 'Chris', studentIds: ['STU-001', 'STU-003'] })
  add('parents', { name: 'Riley', studentIds: ['STU-002'] })
  const { id: sessionId, startDate: date, endDate } = db.prepare('SELECT * FROM academic_sessions').get()
  add('academics', { name: 'Other session', startDate: date, endDate })
  const teacher = { role: 'teacher', id: 'TCH-001' }
  const common = {
    sessionId,
    date,
    classId: 'CLS-001',
    subjectId: 'SUB-001',
    title: 'Reading',
    details: 'Bring your book',
    type: 'announcement',
  }
  const post = (overrides) => edit(db, teacher, 'POST', 'updates', null, { ...common, ...overrides })
  const patch = (input, actor = teacher) =>
    edit(db, actor, 'PATCH', 'updates', 'UPD-001', { revision: 1, ...input })
  const updates = (id) => readState(db, false, id).updates
  const titles = (id) => updates(id).map((n) => n.title)
  return { db, teacher, change, post, patch, updates, titles }
}

test('class updates protect drafts, enforce teacher ownership and scope each private remark to one child', (t) => {
  const { teacher, post, patch, titles, updates, change } = setup(t)
  post({ type: 'lesson', title: 'Plan', objectives: 'Explore solids' })
  post({ published: true })
  post({ published: true, type: 'remark', studentId: 'STU-001', category: 'Praise', title: 'Excellent work' })
  assert.deepEqual(titles('TCH-001'), ['Excellent work', 'Reading', 'Plan'])
  assert.deepEqual(titles('TCH-002'), [])
  assert.deepEqual(titles('STU-001'), ['Excellent work', 'Reading'])
  assert.deepEqual(titles('STU-002'), ['Reading'])
  assert.deepEqual(titles('STU-003'), [])
  assert.deepEqual(titles('PAR-001'), ['Excellent work', 'Reading'])
  assert.deepEqual(titles('PAR-002'), ['Reading'])
  assert.equal(updates('ADM-001'), undefined)
  assert.equal(updates('STU-001')[0].teacherName, 'Taylor')
  assert.throws(() => patch({ published: true }, { ...teacher, id: 'TCH-002' }), { status: 404 })
  patch({ published: true })
  assert.deepEqual(titles('STU-002'), ['Reading', 'Plan'])
  change('parents', 'PAR-001', { studentIds: ['STU-003'] })
  assert.deepEqual(titles('PAR-001'), [])
  change('students', 'STU-001', { classId: 'CLS-002' })
  assert.deepEqual(titles('STU-001'), [])
  assert.deepEqual(titles('TCH-001'), ['Reading', 'Plan'])
  change('teachers', 'TCH-001', { subjectIds: [] })
  assert.deepEqual(titles('TCH-001'), [])
  assert.deepEqual(titles('STU-002'), [])
  assert.throws(() => patch({ revision: 2, published: false }), { status: 404 })
})

test('planner rejects malformed and stale edits, class changes and invalid targets', (t) => {
  const { db, teacher, post, patch, titles, change } = setup(t)
  for (const invalid of [
    { subjectId: 'SUB-002' },
    { classId: 'CLS-002' },
    { type: 'remark', category: 'Concern', studentId: 'STU-003' },
  ])
    assert.throws(() => post(invalid), { status: 403 })
  for (const invalid of [
    { details: ' ' },
    { teacherId: 'TCH-002' },
    { type: 'lesson' },
    { date: '0001-01-01' },
    { published: 1 },
    { studentId: 'STU-001' },
    { type: 'remark', studentId: 'STU-001', category: 'Private' },
  ])
    assert.throws(() => post(invalid), { status: 400 })
  assert.throws(() => post({ sessionId: 'ACY-002' }), { status: 409 })
  post({ type: 'remark', category: 'Discipline', studentId: 'STU-001' })
  for (const role of ['student', 'parent', 'admin'])
    assert.throws(() => patch({}, { role, id: 'TCH-001' }), { status: 403 })
  for (const invalid of [{ studentId: 'STU-002' }, { type: 'announcement' }, { sessionId: 'ACY-002' }]) {
    assert.throws(() => patch(invalid), { status: 400 })
  }
  patch({ title: 'Revised', published: true })
  assert.throws(() => patch({ published: false }), { status: 409 })
  assert.deepEqual(titles('PAR-001'), ['Revised'])
  assert.deepEqual(titles('PAR-002'), [])
  const remove = (revision) => edit(db, teacher, 'DELETE', 'updates', 'UPD-001', { revision })
  assert.throws(() => remove(1), { status: 409 })
  assert.throws(() => change('classes', 'CLS-001', { subjectIds: ['SUB-002'] }), { status: 409 })
  change('academics', 'ACY-002', { active: true })
  assert.deepEqual(titles('TCH-001'), [])
  assert.throws(() => remove(2), { status: 404 })
  change('academics', 'ACY-001', { active: true })
  remove(2)
  assert.deepEqual(titles('TCH-001'), [])
  assert.deepEqual(titles('PAR-001'), [])
})
