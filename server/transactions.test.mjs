import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function ledger(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const adminId = db.prepare("SELECT id FROM users WHERE role='admin'").get().id
  editRecord(db, 'POST', 'academics', null, {
    name: 'Spring',
    startDate: '2032-01-01',
    endDate: '2032-06-30',
  })
  const { academicSessions, feeSessionId: activeId } = readState(db, false, adminId)
  const { id: sessionId, startDate, endDate } = academicSessions.find((s) => !s.active)
  const snapshot = () => readState(db, false, adminId, sessionId)
  const entry = {
    sessionId,
    name: 'New uniforms',
    category: 'Supplies',
    type: 'expense',
    date: '2032-02-29',
    amountMinor: 15005,
  }
  const add = (data = {}) => editRecord(db, 'POST', 'transactions', null, { ...entry, ...data })
  const update = (id, data) => editRecord(db, 'PATCH', 'transactions', id, { sessionId, ...data })
  return { db, sessionId, activeId, startDate, endDate, entry, add, update, snapshot }
}

test('manual entries validate amounts, dates, descriptions, categories and source fields', (t) => {
  const { entry, add, snapshot } = ledger(t)
  const before = snapshot()
  for (const amountMinor of [0, -1, 5.5, 100000000000, '100', null, true, NaN, Infinity]) {
    assert.throws(() => add({ amountMinor }), { status: 400 })
  }
  for (const invalid of [
    { sessionId: null },
    { type: 'fees' },
    { type: null },
    { name: '  ' },
    { name: 'x'.repeat(101) },
    { category: '' },
    { category: 'x'.repeat(51) },
    { date: '2032-02-30' },
    { date: '2031-12-31' },
    { date: '2032-07-01' },
    { reference: '\u0000' },
    { reference: 'x'.repeat(101) },
    { id: 'TXN-002' },
    { feeId: 'FEE-001' },
    { source: 'payroll' },
    { revision: 5 },
    { voided: true },
  ]) {
    assert.throws(() => add(invalid), { status: 400 })
  }
  assert.throws(() => add({ sessionId: 'ACY-999' }), { status: 404 })
  assert.deepEqual(snapshot(), before)
  add({ name: ' New uniforms ', category: ' Supplies ', reference: ' INV-10 ' })
  add({ type: 'income', amountMinor: 1 })
  add({ amountMinor: 99999999999, date: '2032-01-01' })
  const { transactions, activity } = snapshot()
  assert.deepEqual(transactions[1], {
    ...entry,
    id: 'TXN-001',
    reference: 'INV-10',
    revision: 1,
    voided: false,
  })
  assert.deepEqual(
    transactions.map((e) => e.amountMinor),
    [1, 15005, 99999999999],
  )
  assert.equal(activity[0].kind, 'transaction')
  assert.ok(activity[0].action.includes('Spring'))
})

test('manual edits cannot cross sessions, alter a voided entry or overwrite another revision', (t) => {
  const { db, add, activeId, update, snapshot } = ledger(t)
  add()
  const before = snapshot()
  const [entry] = before.transactions
  const { id, revision } = entry
  assert.throws(() => update(id, { revision, sessionId: activeId, amountMinor: 10 }), { status: 400 })
  assert.throws(() => update(id, { revision, sessionId: activeId, voided: true }), { status: 400 })
  assert.throws(() => update('PAY-001', { revision, voided: true }), { status: 404 })
  assert.throws(() => update('SAL-001', { revision, name: 'Change' }), { status: 404 })
  assert.throws(() => update(id, { amountMinor: 99 }), { status: 409 })
  for (const data of [
    {},
    { type: 'other' },
    { reference: false },
    { voided: false },
    { voided: true, name: 'Change' },
  ]) {
    assert.throws(() => update(id, { revision, ...data }), { status: 400 })
  }
  assert.throws(() => editRecord(db, 'DELETE', 'transactions', id), { status: 405 })
  assert.deepEqual(snapshot(), before)

  const changes = { type: 'income', category: 'Donations', amountMinor: 20000, name: 'Scout fundraiser' }
  update(id, { revision, ...changes })
  assert.throws(() => update(id, { revision, amountMinor: 1 }), { status: 409 })
  assert.deepEqual(snapshot().transactions, [{ ...entry, ...changes, revision: 2 }])
  update(id, { revision: 2, voided: true })
  const voided = snapshot()
  assert.deepEqual(voided.transactions, [{ ...entry, ...changes, revision: 3, voided: true }])
  for (const data of [{ voided: true }, { voided: false }, { amountMinor: 500 }]) {
    assert.throws(() => update(id, { revision: 3, ...data }), { status: 409 })
  }
  assert.deepEqual(snapshot(), voided)
})

test('session boundaries and deletion protect both recorded and voided transactions', (t) => {
  const { db, add, sessionId, startDate, endDate, update, snapshot } = ledger(t)
  add({ date: startDate })
  add({ date: endDate, type: 'income' })
  const shrink = (data) => editRecord(db, 'PATCH', 'academics', sessionId, data)
  const check = () => {
    assert.throws(() => shrink({ startDate: '2032-01-02' }), { status: 409 })
    assert.throws(() => shrink({ endDate: '2032-06-29' }), { status: 409 })
    assert.throws(() => editRecord(db, 'DELETE', 'academics', sessionId), { status: 409 })
  }
  check()
  for (const { id, revision } of snapshot().transactions) update(id, { revision, voided: true })
  check()
  assert.equal(snapshot().transactions.length, 2)
})
