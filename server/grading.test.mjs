import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'school@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const admin = db.prepare("SELECT id FROM users WHERE role='admin'").get()
  const state = () => readState(db, false, admin.id)
  const add = (type, data) => editRecord(db, 'POST', type, null, data)
  const { id } = state().academicSessions[0]
  const save = (bands, sessionId = id) => add('grading', { sessionId, bands })
  return { db, state, add, id, save }
}

const custom = [
  { grade: 'Developing', min: 0 },
  { grade: 'Good', min: 66.67 },
  { grade: 'Excellent', min: 100 },
]

test('grading scales apply to a single session, retain exact thresholds and reset to defaults', (t) => {
  const { db, state, add, id, save } = setup(t)
  const original = state().gradingScales[0]
  assert.equal(original.sessionId, id)
  assert.deepEqual(
    original.bands.map((b) => b.min),
    [90, 80, 70, 60, 0],
  )
  add('academics', { name: 'Other year', startDate: '2096-01-01', endDate: '2096-12-31' })
  const other = state().academicSessions.find((a) => a.id !== id)
  save(custom)
  const changed = state()
  assert.deepEqual(changed.gradingScales.find((s) => s.sessionId === id).bands, custom.toReversed())
  assert.deepEqual(changed.gradingScales.find((s) => s.sessionId === other.id).bands, original.bands)
  save(null)
  assert.deepEqual(state().gradingScales[0], original)
  save(custom, other.id)
  assert.throws(() => editRecord(db, 'DELETE', 'academics', other.id), { status: 409 })
  save(null, other.id)
  editRecord(db, 'DELETE', 'academics', other.id)
  assert.deepEqual(state().gradingScales, [original])
  for (const role of ['teacher', 'student', 'parent']) {
    add(role + 's', { name: role })
    const user = db.prepare('SELECT id FROM users WHERE role=?').get(role)
    assert.ok(!Object.hasOwn(readState(db, false, user.id), 'gradingScales'))
  }
  assert.ok(!Object.hasOwn(readState(db, false, null), 'gradingScales'))
})

test('invalid or incomplete grade scales leave saved settings and activity intact', (t) => {
  const { db, id, save, state } = setup(t)
  save(custom)
  const before = state()
  const zero = { grade: 'F', min: 0 }
  for (const bad of [
    undefined,
    {},
    [],
    [zero],
    [zero, null],
    custom.slice(1),
    [zero, { grade: ' f ', min: 22 }],
    [zero, { grade: 'B', min: 0 }],
    [zero, { grade: ' ', min: 70 }],
    ...[NaN, Infinity, 100.01, -1, 66.666, '72', null].map((min) => [zero, { grade: 'B', min }]),
  ]) {
    assert.throws(() => save(bad), { status: 400 })
  }
  assert.throws(() => save(null, 'ACY-404'), { status: 404 })
  assert.throws(() => editRecord(db, 'DELETE', 'grading', id), { status: 405 })
  assert.deepEqual(state(), before)
})
