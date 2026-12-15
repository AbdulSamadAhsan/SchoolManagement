import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const { id } = db.prepare("SELECT id FROM users WHERE role='admin'").get()
  const state = (sessionId) => readState(db, false, id, sessionId)
  const add = (kind, body) => editRecord(db, 'POST', kind, null, body)
  const patch = (kind, key, body) => editRecord(db, 'PATCH', kind, key, body)
  const remove = (kind, key, body) => editRecord(db, 'DELETE', kind, key, body)
  add('students', { name: 'Lee' })
  add('students', { name: 'River' })
  const [student] = state().students
  add('teachers', { name: 'Teacher' })
  add('parents', { name: 'Parent', studentIds: [student.id] })
  const [session] = state().academicSessions
  const charge = {
    studentId: student.id,
    sessionId: session.id,
    name: 'Bus fare',
    amountMinor: 1001,
    dueDate: session.startDate,
  }
  return { db, state, add, patch, remove, session, charge }
}

test('fees validate school records, due dates, amounts and duplicate charges per session', (t) => {
  const { db, state, add, patch, remove, charge, session } = school(t)
  for (const amountMinor of [0, -1, 3.5, '150', null, 100000000000]) {
    assert.throws(() => add('fees', { ...charge, amountMinor }), { status: 400 })
  }
  for (const dueDate of ['2025-02-31', '1600-01-01', '2999-01-01', null]) {
    assert.throws(() => add('fees', { ...charge, dueDate }), { status: 400 })
  }
  for (const studentId of ['STU-999', state().teachers[0].id]) {
    assert.throws(() => add('fees', { ...charge, studentId }), { status: 404 })
  }
  assert.throws(() => add('fees', { ...charge, sessionId: 'ACY-999' }), { status: 404 })
  assert.deepEqual(state().fees, [])
  add('fees', charge)
  const [fee] = state().fees
  assert.deepEqual({ ...fee }, { ...charge, id: 'FEE-001', payments: [] })
  assert.equal(state().activity[0].kind, 'fee')
  assert.throws(() => add('fees', { ...charge, name: ' Bus FARE ' }), { status: 409 })
  assert.throws(() => patch('fees', fee.id, { sessionId: session.id, studentId: state().students[1].id }), {
    status: 400,
  })
  assert.throws(() => remove('students', charge.studentId), { status: 409 })
  assert.throws(
    () => patch('academics', charge.sessionId, { startDate: session.endDate.slice(0, 4) + '-01-01' }),
    { status: 409 },
  )
  patch('fees', fee.id, { sessionId: session.id, amountMinor: 2500, name: 'Tuition' })
  assert.equal(state().fees[0].amountMinor, 2500)
  assert.equal(state().fees[0].name, 'Tuition')
  add('academics', { name: 'Other session', startDate: session.startDate, endDate: session.endDate })
  const other = state().academicSessions.find((s) => s.id !== session.id)
  add('fees', { ...charge, name: 'Tuition', sessionId: other.id })
  assert.equal(state().feeSessionId, session.id)
  assert.deepEqual(
    state().fees.map((f) => f.id),
    [fee.id],
  )
  assert.equal(state(other.id).feeSessionId, other.id)
  assert.deepEqual(
    state(other.id).fees.map((f) => f.sessionId),
    [other.id],
  )
  assert.equal(db.prepare('SELECT count(*) AS n FROM fees').get().n, 2)
  assert.throws(() => remove('academics', other.id), { status: 409 })
  assert.throws(() => patch('fees', fee.id, { sessionId: other.id }), { status: 400 })
  for (const person of [null, ...state().students, ...state().teachers, ...state().parents]) {
    const personal = readState(db, false, person?.id, other.id)
    assert.equal(Object.hasOwn(personal, 'fees'), false)
    assert.equal(Object.hasOwn(personal, 'feeSessionId'), false)
  }
  remove('fees', fee.id, { sessionId: session.id })
  assert.deepEqual(state().fees, [])
  assert.deepEqual(
    state(other.id).fees.map((f) => f.sessionId),
    [other.id],
  )
})

test('partial payments, settlement and voiding preserve exact balances and protect recorded charges', (t) => {
  const { db, state, add, patch, remove, charge } = school(t)
  add('fees', charge)
  const [fee] = state().fees
  const scope = { sessionId: charge.sessionId }
  const payment = { ...scope, feeId: fee.id, date: fee.dueDate, amountMinor: 999, reference: 'Receipt A' }
  const receipts = () => state().fees[0].payments
  const paid = () => receipts().reduce((sum, p) => (p.voided ? sum : sum + p.amountMinor), 0)
  assert.throws(() => add('payments', { ...payment, date: '2026-14-01' }), { status: 400 })
  assert.throws(() => add('payments', { ...payment, feeId: 'FEE-999' }), { status: 404 })
  assert.throws(() => add('payments', { ...payment, amountMinor: 0 }), { status: 400 })
  add('payments', payment)
  const [receipt] = receipts()
  assert.equal(receipt.reference, 'Receipt A')
  assert.equal(receipt.voided, false)
  assert.equal(paid(), 999)
  assert.throws(() => patch('fees', fee.id, { ...scope, amountMinor: 1500 }), { status: 409 })
  assert.throws(() => remove('fees', fee.id, scope), { status: 409 })
  assert.throws(() => remove('payments', receipt.id, scope), { status: 400 })
  assert.throws(() => patch('payments', receipt.id, { ...scope, amountMinor: 1 }), { status: 400 })
  assert.throws(() => add('payments', { ...payment, amountMinor: 3 }), { status: 409 })
  assert.equal(receipts().length, 1)
  add('payments', { ...payment, amountMinor: 2, reference: 'Receipt B' })
  assert.equal(paid(), fee.amountMinor)
  assert.throws(() => add('payments', { ...payment, amountMinor: 1 }), { status: 409 })
  patch('payments', receipt.id, { ...scope, voided: true })
  assert.equal(receipts().length, 2)
  assert.equal(paid(), 2)
  assert.throws(() => patch('payments', receipt.id, { ...scope, voided: true }), { status: 409 })
  assert.throws(() => remove('fees', fee.id, scope), { status: 409 })
  patch('payments', receipts().find((p) => !p.voided).id, { ...scope, voided: true })
  assert.equal(paid(), 0)
  remove('fees', fee.id, scope)
  assert.equal(db.prepare('SELECT count(*) AS n FROM payments').get().n, 0)
  remove('students', charge.studentId)
})

test('status transitions record only the difference and preserve exact correction history', (t) => {
  const { state, add, patch, charge, session } = school(t)
  add('fees', charge)
  const [fee] = state().fees
  const receipts = () => state().fees[0].payments
  const total = () => receipts().reduce((sum, payment) => sum + (payment.voided ? 0 : payment.amountMinor), 0)
  const change = (status, paidMinor, date, voidPaymentIds = [], reference) => {
    patch('fees', fee.id, {
      sessionId: session.id,
      status,
      paidMinor,
      date,
      reference,
      voidPaymentIds,
      expectedPaidMinor: total(),
      expectedAmountMinor: fee.amountMinor,
    })
    assert.equal(total(), paidMinor)
    const log = state().activity[0]
    assert.equal(log.name, fee.name)
    assert.ok(log.action.includes(status))
    assert.ok(log.action.includes(session.name))
    for (const id of voidPaymentIds) assert.ok(log.action.includes(id))
  }
  change('Partial', 202, '2031-11-10', [], '   ')
  change('Partial', 502, '2031-11-11', [], 'Transfer')
  change('Paid', 1001, '2031-11-11')
  assert.deepEqual(
    receipts().map((r) => r.amountMinor),
    [499, 300, 202],
  )
  assert.deepEqual(
    receipts().map((r) => r.reference),
    ['Fee status · Paid', 'Transfer', 'Fee status · Partial'],
  )
  const [topup, transfer, first] = receipts()
  const correction = [topup.id, transfer.id]
  change('Partial', 350, '2030-10-10', correction, 'Corrected receipt')
  const replacement = receipts().at(-1)
  assert.equal(replacement.amountMinor, 148)
  assert.equal(replacement.date, '2030-10-10')
  assert.equal(replacement.reference, 'Corrected receipt')
  assert.ok(state().activity[0].action.includes(replacement.id))
  assert.deepEqual(receipts(), [
    { ...topup, voided: true },
    { ...transfer, voided: true },
    first,
    replacement,
  ])

  // The later-issued replacement has an earlier date. The original receipt is
  // now the first active one, behind two voids on the same day.
  change('Partial', 148, '2031-11-12', [first.id])
  assert.equal(receipts().length, 4)
  change('Unpaid', 0, '2031-11-12', [replacement.id])
  assert.equal(receipts().length, 4)
  assert.ok(receipts().every((r) => r.voided))
  assert.deepEqual({ ...state().fees[0], payments: [] }, { ...fee })

  const scope = { sessionId: fee.sessionId }
  add('payments', { ...scope, feeId: fee.id, amountMinor: 25, date: '2031-11-12' })
  change('Paid', 1001, '2031-11-13')
  const [settlement] = receipts()
  assert.equal(settlement.amountMinor, 976)
  patch('payments', settlement.id, { ...scope, voided: true })
  assert.equal(total(), 25)
})

test('status edits reject inconsistent amounts, stale views, unrelated fields and duplicate submissions', (t) => {
  const { state, add, patch, remove, charge } = school(t)
  add('fees', charge)
  const [fee] = state().fees
  const status = {
    sessionId: fee.sessionId,
    status: 'Paid',
    paidMinor: fee.amountMinor,
    date: fee.dueDate,
    voidPaymentIds: [],
    expectedAmountMinor: fee.amountMinor,
    expectedPaidMinor: 0,
  }
  const before = state()
  for (const key of Object.keys(status)) {
    const partial = { ...status }
    delete partial[key]
    assert.throws(() => patch('fees', fee.id, partial), { status: 400 })
  }
  for (const extra of [
    { status: 'Overdue' },
    { status: 'Unpaid' },
    { status: 'Partial' },
    { status: 'Partial', paidMinor: 0 },
    { status: 'Partial', paidMinor: -1 },
    { status: 'Partial', paidMinor: 1.5 },
    { paidMinor: '1001' },
    { paidMinor: 1002 },
    { paidMinor: 0 },
    { expectedAmountMinor: null },
    { expectedPaidMinor: -1 },
    { date: '2026-02-30' },
    { reference: 123 },
    { reference: 'x'.repeat(121) },
    { voidPaymentIds: null },
    { voidPaymentIds: ['PAY-001', 'PAY-001'] },
    { voidPaymentIds: [1] },
    { amountMinor: fee.amountMinor },
    { studentId: fee.studentId },
    { name: 'Edited' },
    { dueDate: fee.dueDate },
  ])
    assert.throws(() => patch('fees', fee.id, { ...status, ...extra }), { status: 400 })
  assert.throws(() => remove('fees', fee.id, status), { status: 400 })
  assert.throws(() => add('fees', { ...charge, ...status }), { status: 400 })
  for (const extra of [
    { voidPaymentIds: ['PAY-001'] },
    { expectedPaidMinor: 200 },
    { status: 'Unpaid', paidMinor: 0 },
  ])
    assert.throws(() => patch('fees', fee.id, { ...status, ...extra }), { status: 409 })
  assert.deepEqual(state(), before)

  patch('fees', fee.id, { sessionId: fee.sessionId, amountMinor: 1100 })
  assert.throws(() => patch('fees', fee.id, status), { status: 409 })
  const current = { ...status, paidMinor: 1100, expectedAmountMinor: 1100 }
  patch('fees', fee.id, current)
  const paid = state()
  assert.throws(() => patch('fees', fee.id, current), { status: 409 })
  assert.throws(() => patch('fees', fee.id, { ...current, expectedPaidMinor: 1100 }), { status: 409 })
  assert.deepEqual(state(), paid)
})

test('a correction requires the exact minimal receipt prefix and is rolled back if insertion fails', (t) => {
  const { db, state, add, patch, charge } = school(t)
  add('fees', charge)
  const [fee] = state().fees
  const sessionId = fee.sessionId
  const date = fee.dueDate
  for (const amountMinor of [300, 200, 200]) {
    add('payments', { sessionId, feeId: fee.id, date, amountMinor })
  }
  const before = state()
  const [newest, second, oldest] = before.fees[0].payments.map((r) => r.id)
  const lower = (voidPaymentIds) =>
    patch('fees', fee.id, {
      sessionId,
      date,
      status: 'Partial',
      paidMinor: 450,
      expectedAmountMinor: fee.amountMinor,
      expectedPaidMinor: 700,
      voidPaymentIds,
    })
  for (const wrong of [
    [],
    [newest],
    [second, newest],
    [newest, oldest],
    [newest, second, oldest],
    [newest, 'PAY-999'],
  ]) {
    assert.throws(() => lower(wrong), { status: 409 })
  }
  assert.deepEqual(state(), before)
  db.exec(`CREATE TEMP TRIGGER fail_replacement BEFORE INSERT ON payments
           BEGIN SELECT RAISE(ABORT,'Simulated replacement error'); END;`)
  assert.throws(() => lower([newest, second]), /Simulated replacement error/)
  assert.deepEqual(state(), before)
  db.exec('DROP TRIGGER fail_replacement')
  lower([newest, second])
  const payment = state().fees[0].payments[0]
  assert.equal(payment.id, 'PAY-004')
  assert.equal(payment.amountMinor, 150)
})

test('multiple discounts, scholarships and fines preserve the base charge and void history', (t) => {
  const { db, state, add, patch, remove, charge, session } = school(t)
  add('fees', charge)
  const fee = () => state().fees[0]
  const feeId = fee().id
  const scope = { sessionId: session.id }
  const cancel = (id) => patch('adjustments', id, { ...scope, voided: true })
  const apply = (type, amountMinor, date = session.startDate) => {
    add('adjustments', { ...scope, feeId, type, amountMinor, date, reason: '  Tuition policy  ' })
    const log = state().activity[0]
    assert.equal(log.kind, 'fee')
    assert.ok(log.action.includes(type))
    assert.ok(log.action.includes(charge.name))
    assert.ok(log.action.includes(session.name))
  }
  apply('discount', 100, session.endDate)
  apply('fine', 70)
  apply('fine', 30)
  apply('scholarship', 500)
  apply('discount', 1)
  apply('scholarship', 500)
  const fullyCovered = fee()
  assert.equal(fullyCovered.amountMinor, 0)
  assert.equal(fullyCovered.baseMinor, charge.amountMinor)
  assert.equal(
    db.prepare('SELECT amountMinor FROM fees WHERE id=?').get(feeId).amountMinor,
    charge.amountMinor,
  )
  assert.deepEqual(
    fullyCovered.adjustments.map((a) => a.id),
    ['ADJ-001', 'ADJ-006', 'ADJ-005', 'ADJ-004', 'ADJ-003', 'ADJ-002'],
  )
  assert.deepEqual(fullyCovered.adjustments[0], {
    id: 'ADJ-001',
    type: 'discount',
    amountMinor: 100,
    date: session.endDate,
    reason: 'Tuition policy',
    voided: false,
  })
  const before = state()
  assert.throws(() => apply('discount', 1), { status: 409 })
  assert.throws(() => cancel('ADJ-002'), { status: 409 })
  assert.throws(() => patch('fees', feeId, { ...scope, name: 'New name' }), { status: 409 })
  assert.throws(() => remove('fees', feeId, scope), { status: 409 })
  assert.throws(() => add('payments', { ...scope, feeId, date: session.startDate, amountMinor: 1 }), {
    status: 409,
  })
  assert.throws(
    () =>
      patch('fees', feeId, {
        ...scope,
        status: 'Unpaid',
        date: session.startDate,
        expectedAmountMinor: 0,
        expectedPaidMinor: 0,
        paidMinor: 0,
        voidPaymentIds: [],
      }),
    { status: 409 },
  )
  assert.deepEqual(state(), before)

  for (const entry of fullyCovered.adjustments) cancel(entry.id)
  assert.equal(fee().amountMinor, charge.amountMinor)
  assert.equal(fee().baseMinor, charge.amountMinor)
  assert.deepEqual(
    fee().adjustments,
    fullyCovered.adjustments.map((a) => ({ ...a, voided: true })),
  )
  assert.match(state().activity[0].action, /voided/)
  assert.throws(() => cancel('ADJ-002'), { status: 409 })
  assert.throws(() => remove('fees', feeId, scope), { status: 409 })
  patch('fees', feeId, { ...scope, amountMinor: 1200 })
  assert.equal(fee().amountMinor, 1200)
  assert.equal(fee().baseMinor, 1200)
  assert.equal(fee().adjustments.length, 6)
})

test('adjustments require a valid fee, type, amount, reason and date and cannot be rewritten', (t) => {
  const { state, add, patch, remove, charge } = school(t)
  add('fees', charge)
  const [fee] = state().fees
  const entry = {
    sessionId: fee.sessionId,
    feeId: fee.id,
    date: fee.dueDate,
    type: 'discount',
    amountMinor: 1,
    reason: 'Sibling discount',
  }
  const initial = state()
  for (const key of Object.keys(entry)) {
    const partial = { ...entry }
    delete partial[key]
    assert.throws(() => add('adjustments', partial), { status: 400 })
  }
  for (const extra of [
    { type: 'refund' },
    { type: 'FINE' },
    { type: null },
    { amountMinor: 0 },
    { amountMinor: -10 },
    { amountMinor: '123' },
    { amountMinor: 0.1 },
    { amountMinor: 100000000000 },
    { reason: '   ' },
    { reason: 'x'.repeat(121) },
    { reason: 1 },
    { date: '2027-02-29' },
    { voided: true },
    { studentId: state().students[1].id },
  ])
    assert.throws(() => add('adjustments', { ...entry, ...extra }), { status: 400 })
  assert.throws(() => add('adjustments', { ...entry, feeId: 'FEE-999' }), { status: 404 })
  assert.throws(() => add('adjustments', { ...entry, sessionId: 'ACY-999' }), { status: 404 })
  assert.deepEqual(state(), initial)
  add('adjustments', entry)
  const saved = state()
  const [adjustment] = saved.fees[0].adjustments
  const voidEntry = { sessionId: entry.sessionId, voided: true }
  for (const body of [
    { voided: true },
    { ...voidEntry, voided: false },
    { ...voidEntry, amountMinor: 1 },
    { ...voidEntry, reason: 'Correct reason' },
    { ...voidEntry, feeId: fee.id },
  ])
    assert.throws(() => patch('adjustments', adjustment.id, body), { status: 400 })
  assert.throws(() => remove('adjustments', adjustment.id, voidEntry), { status: 400 })
  assert.throws(() => patch('adjustments', 'ADJ-999', voidEntry), { status: 404 })
  assert.deepEqual(state(), saved)
})

test('fee adjustments respect the maximum charge even when reversing an award', (t) => {
  const { state, add, patch, charge } = school(t)
  const max = 99999999999
  add('fees', { ...charge, amountMinor: max })
  const [fee] = state().fees
  const entry = {
    sessionId: fee.sessionId,
    feeId: fee.id,
    date: fee.dueDate,
    amountMinor: max,
    reason: 'Full award',
  }
  const fine = { ...entry, type: 'fine', reason: 'Replacement cost' }
  assert.throws(() => add('adjustments', fine), { status: 409 })
  add('adjustments', { ...entry, type: 'scholarship' })
  assert.equal(state().fees[0].amountMinor, 0)
  const [award] = state().fees[0].adjustments
  add('adjustments', fine)
  const full = state()
  assert.equal(full.fees[0].amountMinor, max)
  assert.throws(() => patch('adjustments', award.id, { sessionId: fee.sessionId, voided: true }), {
    status: 409,
  })
  assert.deepEqual(state(), full)
})

test('receipts and status edits use the adjusted amount and protect already paid balances', (t) => {
  const { state, add, patch, charge } = school(t)
  add('fees', charge)
  const [fee] = state().fees
  const feeId = fee.id
  const { sessionId, dueDate: date } = fee
  const payment = { sessionId, feeId, date, amountMinor: 300 }
  add('payments', payment)
  const award = { sessionId, feeId, date, type: 'scholarship', amountMinor: 701, reason: 'Academic award' }
  assert.throws(() => add('adjustments', { ...award, amountMinor: 702 }), { status: 409 })
  add('adjustments', award)
  assert.equal(state().fees[0].amountMinor, 300)
  assert.throws(() => add('payments', { ...payment, amountMinor: 1 }), { status: 409 })
  add('adjustments', { ...award, type: 'fine', amountMinor: 90, reason: 'Late fee' })
  const [fine] = state().fees[0].adjustments
  const settle = {
    sessionId,
    date,
    status: 'Paid',
    expectedAmountMinor: 390,
    expectedPaidMinor: 300,
    paidMinor: 390,
    voidPaymentIds: [],
  }
  assert.throws(() => patch('fees', feeId, { ...settle, expectedAmountMinor: 1001 }), { status: 409 })
  assert.throws(() => patch('fees', feeId, { ...settle, paidMinor: 391 }), { status: 400 })
  assert.throws(() => add('payments', { ...payment, amountMinor: 91 }), { status: 409 })
  patch('fees', feeId, settle)
  const paid = state()
  const [receipt] = paid.fees[0].payments
  assert.equal(receipt.amountMinor, 90)
  assert.equal(receipt.reference, 'Fee status · Paid')
  const cancel = { sessionId, voided: true }
  assert.throws(() => patch('adjustments', fine.id, cancel), { status: 409 })
  assert.throws(() => add('adjustments', { ...award, type: 'discount', amountMinor: 1 }), { status: 409 })
  assert.deepEqual(state(), paid)
  patch('payments', receipt.id, cancel)
  patch('adjustments', fine.id, cancel)
  const [settled] = state().fees
  assert.equal(settled.amountMinor, 300)
  assert.equal(settled.adjustments[0].voided, true)
  assert.equal(settled.payments[0].voided, true)
  assert.equal(settled.payments[1].voided, false)
})
