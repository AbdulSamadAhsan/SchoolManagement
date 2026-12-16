import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { readRevisions } from './directory-revisions.mjs'
import { edit as control } from './control.mjs'

const password = () => randomBytes(3).toString('hex')
const admin = { id: 'ADM-001', role: 'admin' }

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'principal@school.example', password: password() },
  })
  t.after(() => db.close())
  const state = (id = admin.id) => readState(db, false, id)
  const add = (key, data) => editRecord(db, 'POST', key, null, data)
  const change = (key, id, data) => editRecord(db, 'PATCH', key, id, data)
  const stale = (key, id, revision, data) =>
    assert.throws(() => editRecord(db, data ? 'PATCH' : 'DELETE', key, id, { ...data, revision }), {
      status: 409,
      message: /record changed/,
    })
  return { db, state, add, change, stale }
}

test('directory edits reject stale changes atomically and accept a reviewed revision', (t) => {
  const { db, add, change, stale, state } = setup(t)
  const id = add('students', { name: 'Alex' })
  change('students', id, { name: 'Alex Lee', revision: 0 })
  const first = state()
  stale('students', id, 0, { name: 'Alex Li' })
  stale('students', id, null)
  assert.deepEqual(state().activity, first.activity)
  assert.equal(state().students[0].name, 'Alex Lee')
  const revision = first.directoryRevisions[id]
  assert.throws(() => change('students', id, { name: 'Alex Green', classId: 'missing', revision }))
  assert.deepEqual(readRevisions(db), first.directoryRevisions)
  change('students', id, { name: 'Alex Green', revision })
  assert.equal(state().students[0].name, 'Alex Green')
})

test('links invalidate both sides and protect deletion, including transfers and cascades', (t) => {
  const { db, add, change, stale, state } = setup(t)
  const grade = add('classes', { name: 'Year 1' })
  const math = add('subjects', { name: 'Math' })
  const teacher = add('teachers', { name: 'Sky' })
  const student = add('students', { name: 'Jo' })
  const parent = add('parents', { name: 'River' })
  change('subjects', math, { teacherIds: [teacher], classIds: [grade], revision: 0 })
  stale('teachers', teacher, 0, { subjectIds: [] })
  stale('classes', grade, 0)
  stale('subjects', math, 0, { classIds: [] })
  const old = readRevisions(db)
  db.prepare('UPDATE users SET classId=? WHERE id=?').run(grade, student)
  stale('classes', grade, old[grade])
  stale('students', student, 0, { classId: '' })
  const enrolled = readRevisions(db)
  change('parents', parent, { studentIds: [student], revision: 0 })
  stale('students', student, enrolled[student])
  stale('parents', parent, 0, { studentIds: [] })
  const current = readRevisions(db)
  editRecord(db, 'DELETE', 'students', student, { revision: current[student] })
  stale('classes', grade, current[grade])
  stale('parents', parent, current[parent])
  assert.deepEqual(state().parents[0].studentIds, [])
  assert.equal(state().directoryRevisions[student], undefined)
  assert.deepEqual(state().teachers[0].subjectIds, [math])
})

test('credential-only edits invalidate stale forms without exposing credentials or directory revisions to viewers', (t) => {
  const { db, add, change, stale, state } = setup(t)
  const id = add('teachers', { name: 'Sky', email: 'sky@school.example' })
  change('teachers', id, { password: password() })
  stale('teachers', id, 0, { password: password() })
  const owner = state()
  assert.equal(typeof owner.directoryRevisions[id], 'number')
  assert.ok(
    !JSON.stringify(owner).includes(db.prepare('SELECT password FROM users WHERE id=?').get(id).password),
  )
  assert.equal(state(id).directoryRevisions, undefined)
  for (const grant of ['people', 'library']) {
    control(db, admin, 'POST', 'accessroles', null, { name: grant, grants: [grant] })
    const roleId = state().accessControl.roles.find((r) => r.name === grant).id
    const email = grant + '@school.example'
    control(db, admin, 'POST', 'officers', null, {
      name: grant,
      email,
      roleId,
      password: password(),
      enabled: true,
    })
    const officer = state().accessControl.accounts.find((a) => a.email === email)
    assert.deepEqual(
      state(officer.id).directoryRevisions,
      grant === 'people' ? owner.directoryRevisions : undefined,
    )
  }
})
