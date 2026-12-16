import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit, read } from './carry.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const student = { role: 'student', id: 'STU-001' }
const source = 'ACY-001'
const target = 'ACY-002'
const next = { name: 'Spring', startDate: '2025-01-01', endDate: '2025-05-31', active: true }
const fee = {
  name: 'Materials',
  studentId: student.id,
  sessionId: source,
  amountMinor: 10000,
  dueDate: '2024-12-20',
}
const receipt = { feeId: 'FEE-001', sessionId: source, date: '2025-01-15', amountMinor: 2500 }
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (key, input) => editRecord(db, 'POST', key, null, input)
  const patch = (key, id, input) => editRecord(db, 'PATCH', key, id, input)
  patch('academics', source, { name: 'Autumn', startDate: '2024-09-01', endDate: '2024-12-31' })
  add('students', { name: 'Jan' })
  add('fees', fee)
  return {
    db,
    add,
    patch,
    state: () => readState(db, false, admin.id),
    save: (input) => edit(db, admin, 'POST', 'carry', null, input),
  }
}

test('automatic rollover links the adjusted outstanding balance once, preserving all receipts and charges', (t) => {
  const { db, state, save, add, patch } = setup(t)
  add('payments', receipt)
  add('adjustments', { ...receipt, type: 'fine', amountMinor: 300, reason: 'Late return' })
  add('adjustments', { ...receipt, type: 'scholarship', amountMinor: 1200, reason: 'Grant' })
  add('fees', { ...fee, name: 'Settled' })
  add('payments', { ...receipt, feeId: 'FEE-002', amountMinor: fee.amountMinor })
  const original = state().fees
  assert.equal(state().carry.enabled, false)
  save({ action: 'configure', revision: 0, enabled: true })
  add('academics', next)
  assert.deepEqual(state().fees, [])
  assert.deepEqual(readState(db, false, admin.id, source).fees, original)
  const [link] = state().carry.links
  assert.equal(state().carry.links.length, 1)
  assert.equal(link.originalMinor, 6600)
  assert.equal(link.balanceMinor, 6600)
  assert.equal(link.sessionId, target)
  assert.equal(link.sourceId, source)
  patch('academics', source, { active: true })
  patch('academics', target, { active: true })
  assert.deepEqual(state().carry.links, [link])
  assert.throws(() => patch('academics', source, { endDate: '2025-01-01' }), { status: 409 })
  assert.throws(() => patch('academics', target, { startDate: '2024-12-31' }), { status: 409 })
  add('payments', { ...receipt, amountMinor: 6600 })
  assert.equal(state().carry.links[0].balanceMinor, 0)
  patch('payments', 'PAY-003', { sessionId: source, voided: true })
  assert.equal(state().carry.links[0].balanceMinor, 6600)
  patch('adjustments', 'ADJ-001', { sessionId: source, voided: true })
  assert.equal(state().carry.links[0].balanceMinor, 6300)
  add('academics', { name: 'Summer', startDate: '2025-06-01', endDate: '2025-08-01', active: true })
  const links = state().carry.links
  assert.equal(links.length, 2)
  assert.equal(links.find((l) => l.sessionId === 'ACY-003').originalMinor, 6300)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fees').get().n, 2)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM payments').get().n, 3)
  assert.throws(() => editRecord(db, 'DELETE', 'academics', target, {}), { status: 409 })
})

test('manual catch-up checks policy, session and latest totals, excludes overlapping and future periods', (t) => {
  const { db, state, save, add, patch } = setup(t)
  add('academics', next)
  const preview = state().carry.preview
  assert.equal(preview.count, 1)
  assert.deepEqual(state().carry.links, [])
  const run = { action: 'apply', sessionId: target, revision: 0, ...preview }
  assert.throws(() => save(run), { status: 409 })
  save({ action: 'configure', revision: 0, enabled: true })
  assert.throws(() => save(run), { status: 409 })
  add('payments', receipt)
  assert.throws(() => save({ ...run, revision: 1 }), { status: 409 })
  save({ ...run, revision: 1, ...state().carry.preview })
  assert.equal(state().carry.links.length, 1)
  assert.equal(state().carry.preview.count, 0)
  add('academics', { name: 'Overlap', startDate: '2024-12-25', endDate: '2025-01-31', active: true })
  assert.equal(state().carry.links.length, 1)
  save({ action: 'configure', enabled: false, revision: 1 })
  add('academics', { name: 'Summer', startDate: '2025-06-01', endDate: '2025-08-01', active: true })
  assert.equal(state().carry.links.length, 1)
  patch('academics', source, { active: true })
  assert.equal(state().carry.preview.count, 0)
  assert.deepEqual(read(db, student), {})
  assert.throws(() => edit(db, student, 'POST', 'carry', null, run), { status: 403 })
  db.exec(`INSERT INTO users(id,role,name) VALUES('OFC-001','admin','Bursar');
   INSERT INTO access_roles(id,name,grants) VALUES('ACL-001','Billing','["billing"]');
   INSERT INTO office_members(userId,roleId,enabled) VALUES('OFC-001','ACL-001',1);`)
  const delegate = { role: 'admin', id: 'OFC-001' }
  assert.deepEqual(read(db, delegate), {})
  assert.throws(() => edit(db, delegate, 'POST', 'carry', null, run), { status: 403 })
})
