import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { edit } from './workbooks.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const user = { id: 'ADM-001', role: 'admin' }
  const state = () => readState(db, false, user.id)
  const add = (kind, rows) => edit(db, user, 'POST', 'workbooks', null, { kind, rows })
  return { db, user, state, add }
}

test('imports all five directories with normal links and no new sign-in credentials', (t) => {
  const { db, state, add } = setup(t)
  add('classes', [
    { row: 2, name: 'Grade 1', room: '12' },
    { row: 4, name: 'Grade 2' },
  ])
  add('subjects', [{ row: 2, name: 'English', code: 'ENG', classIds: ['CLS-001', 'CLS-002'] }])
  add('classes', [{ row: 2, name: 'Grade 3', subjectIds: ['SUB-001'] }])
  add('teachers', [
    { row: 2, name: 'Lee', subjectIds: ['SUB-001'] },
    { row: 3, name: 'Sam' },
  ])
  add('students', [
    { row: 2, name: 'Avery', email: 'Avery@School.Test', classId: 'CLS-001' },
    { row: 3, name: 'Bea' },
  ])
  add('parents', [{ row: 2, name: 'James', studentIds: ['STU-001', 'STU-002'] }])
  const school = state()
  assert.deepEqual(school.subjects[0].classIds.sort(), ['CLS-001', 'CLS-002', 'CLS-003'])
  assert.deepEqual(school.teachers[0].subjectIds, ['SUB-001'])
  assert.deepEqual(school.teachers[1].subjectIds, [])
  assert.deepEqual(school.parents[0].studentIds.sort(), ['STU-001', 'STU-002'])
  assert.equal(school.students[0].email, 'avery@school.test')
  assert.equal(school.students[0].classId, 'CLS-001')
  assert.equal(school.students[1].classId, null)
  assert.equal(db.prepare('SELECT count(password) AS n FROM users').get().n, 1)
  assert.equal(school.activity.length, 6)
  assert.ok(school.activity.every((entry) => entry.kind === 'workbook'))
})

test('a bad row rolls back records, links, sequences and activity for the whole batch', (t) => {
  const { db, state, add } = setup(t)
  add('subjects', [{ row: 2, name: 'Language', code: 'LANG' }])
  const before = state()
  for (const invalid of [
    { name: 'Grade 1' },
    { name: 'Grade 2', subjectIds: ['SUB-002'] },
    { name: 'Grade 2', subjectIds: ['SUB-001', 'SUB-001'] },
    { name: 'Grade 2', room: 'a'.repeat(121) },
    { name: 'Grade 2', teacherIds: ['TCH-001'] },
  ]) {
    assert.throws(
      () =>
        add('classes', [
          { row: 2, name: 'Grade 1', subjectIds: ['SUB-001'] },
          { row: 7, ...invalid },
        ]),
      /Row 7/,
    )
    assert.deepEqual(state(), before)
  }
  assert.throws(() => add('subjects', [{ row: 2, name: 'Languages', code: 'lang' }]), { status: 409 })
  assert.equal(db.prepare('SELECT count(*) AS n FROM subject_classes').get().n, 0)
  add('classes', [{ row: 2, name: 'Grade 1' }])
  assert.equal(state().classes[0].id, 'CLS-001')
})

test('imports are admin-only and cannot override credentials, records or roles', (t) => {
  const { db, user, state, add } = setup(t)
  const row = { row: 2, name: 'Ali' }
  const body = { kind: 'teachers', rows: [row] }
  for (const role of ['student', 'teacher', 'parent', undefined]) {
    assert.throws(() => edit(db, { role }, 'POST', 'workbooks', null, body), { status: 403 })
  }
  assert.throws(() => edit(db, user, 'PATCH', 'workbooks', 'TCH-001', body), { status: 405 })
  for (const kind of ['admins', '__proto__', 'toString', 'fees', null])
    assert.throws(() => add(kind, [row]), { status: 400 })
  for (const bad of [
    { role: 'admin' },
    { id: 'ADM-001' },
    { password: 'secret' },
    { classId: 'CLS-001' },
    { email: 'invalid' },
    { subjectIds: 'SUB-001' },
    { row: 0 },
  ]) {
    assert.throws(() => add('teachers', [{ ...row, ...bad }]), { status: 400 })
  }
  assert.throws(() => add('students', []), { status: 400 })
  assert.throws(() => add('students', Array(501).fill(row)), { status: 400 })
  assert.throws(() => add('students', [{ ...row, email: 'ADMIN@example.test' }]), { status: 409 })
  assert.throws(() => add('students', [row, { ...row, row: 3 }]), { status: 409 })
  add('students', [row, { ...row, row: 3, email: 'ali@example.test' }])
  assert.throws(() => add('parents', [{ ...row, email: 'Ali@example.test' }]), { status: 409 })
  assert.equal(state().teachers.length, 0)
  assert.equal(state().students.length, 2)
})
