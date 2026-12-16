import { checkFeeChange } from './online.mjs'
import { checkManualReference } from './transfer-references.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { nextId } from './database.mjs'
import { amount, field, maxAmount, RequestError } from './validation.mjs'

// All values are integer hundredths of the school's currency. Each receipt
// is recorded here after manual entry or online payment verification.
export const schema = `
  CREATE TABLE IF NOT EXISTS fees (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    name TEXT COLLATE NOCASE NOT NULL,
    dueDate TEXT NOT NULL,
    amountMinor INTEGER NOT NULL CHECK (amountMinor > 0),
    UNIQUE(sessionId, studentId, name, dueDate)
  );
  CREATE INDEX IF NOT EXISTS fees_by_student ON fees(studentId);
  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    feeId TEXT NOT NULL REFERENCES fees(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    amountMinor INTEGER NOT NULL CHECK (amountMinor > 0),
    reference TEXT NOT NULL,
    voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS payments_by_fee ON payments(feeId);
  CREATE TABLE IF NOT EXISTS manual_transfers (
    paymentId TEXT PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS fee_adjustments (
    id TEXT PRIMARY KEY,
    feeId TEXT NOT NULL REFERENCES fees(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK (type IN ('discount','scholarship','fine')),
    amountMinor INTEGER NOT NULL CHECK (amountMinor > 0),
    reason TEXT NOT NULL,
    date TEXT NOT NULL,
    voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS adjustments_by_fee ON fee_adjustments(feeId);
`

function adjustmentDelta({ type, amountMinor }) {
  return type === 'fine' ? amountMinor : -amountMinor
}

// Keep the stored charge intact. All balance checks and the admin ledger use
// the same adjusted amount, including when an award covers the entire charge.
function applyAdjustment(fee, { id, type, amountMinor, reason, date, voided }) {
  if (!fee.adjustments) {
    fee.baseMinor = fee.amountMinor
    fee.adjustments = []
  }
  const entry = { id, type, amountMinor, reason, date, voided: Boolean(voided) }
  fee.adjustments.push(entry)
  if (!entry.voided) fee.amountMinor += adjustmentDelta(entry)
}

export function read(db, selectedSessionId, studentId = null, viewerId = studentId) {
  const feeSessionId =
    selectedSessionId === undefined
      ? db.prepare('SELECT id FROM academic_sessions WHERE active=1').get().id
      : schoolSession(db, selectedSessionId).id
  const scope = [feeSessionId, studentId, studentId]
  const fees = db
    .prepare('SELECT * FROM fees WHERE sessionId=? AND (? IS NULL OR studentId=?) ORDER BY rowid DESC')
    .all(...scope)
  const ledger = new Map()
  for (const fee of fees) {
    fee.payments = []
    ledger.set(fee.id, fee)
  }
  if (!studentId) {
    const pending = db.prepare(`
      SELECT o.feeId FROM online_requests o JOIN fees f ON f.id=o.feeId
      WHERE f.sessionId=? AND o.method='transfer' AND o.status='Pending'
    `)
    for (const row of pending.iterate(feeSessionId)) ledger.get(row.feeId).pendingTransfer = true
  }
  // Receipts and adjustments belong to the charge's session regardless of date.
  const adjustments = db.prepare(`
    SELECT a.* FROM fee_adjustments a JOIN fees f ON f.id=a.feeId
    WHERE f.sessionId=? AND (? IS NULL OR f.studentId=?) ORDER BY a.date DESC, a.rowid DESC
  `)
  for (const entry of adjustments.iterate(...scope)) applyAdjustment(ledger.get(entry.feeId), entry)
  const receipts = db
    .prepare(
      `
    SELECT p.*, coalesce(o.payerId, prior.payerId) AS payerId, coalesce(o.method, prior.method) AS method,
      t.paymentId IS NOT NULL AS manualTransfer
    FROM payments p JOIN fees f ON f.id=p.feeId
    LEFT JOIN manual_transfers t ON t.paymentId=p.id
    LEFT JOIN online_requests o ON o.paymentId=p.id
    LEFT JOIN partial_refunds r ON r.paymentId=p.id
    LEFT JOIN online_requests prior ON prior.id=r.requestId
    WHERE f.sessionId=? AND (? IS NULL OR f.studentId=?) ORDER BY p.date DESC, p.rowid DESC
  `,
    )
    .all(...scope)
  for (const { feeId, voided, payerId, method, manualTransfer, ...payment } of receipts) {
    // Families can see that a charge was paid. Only the payer and administrator
    // see the bank or card provider's original reference.
    if (studentId && payerId && viewerId !== payerId)
      payment.reference = method === 'card' ? 'Card payment' : 'Bank transfer'
    if (manualTransfer) payment.manualTransfer = true
    ledger.get(feeId).payments.push({ ...payment, voided: Boolean(voided) })
  }
  return { feeSessionId, fees }
}

function findFee(db, id, sessionId) {
  const fee = db.prepare('SELECT * FROM fees WHERE id=? AND sessionId=?').get(id, sessionId)
  if (fee) {
    const adjustments = db.prepare('SELECT * FROM fee_adjustments WHERE feeId=?')
    for (const entry of adjustments.iterate(fee.id)) applyAdjustment(fee, entry)
    return fee
  }
  if (db.prepare('SELECT 1 FROM fees WHERE id=?').get(id)) {
    throw new RequestError('This fee belongs to a different academic session.')
  }
  throw new RequestError('Fee not found.', 404)
}

function paid(db, id) {
  return db
    .prepare('SELECT coalesce(sum(amountMinor),0) AS total FROM payments WHERE feeId=? AND voided=0')
    .get(id).total
}

function insertReceipt(db, feeId, date, amountMinor, reference, transfer = false, linked = false) {
  if (typeof transfer !== 'boolean') throw new RequestError('Choose a payment method.')
  if (!linked) checkManualReference(db, feeId, reference, amountMinor, transfer)
  const receipt = nextId(db, 'payment')
  db.prepare('INSERT INTO payments (id,feeId,date,amountMinor,reference) VALUES (?,?,?,?,?)').run(
    receipt,
    feeId,
    date,
    amountMinor,
    reference,
  )
  if (transfer) db.prepare('INSERT INTO manual_transfers(paymentId) VALUES (?)').run(receipt)
  return receipt
}

const statusFields = new Set([
  'status',
  'paidMinor',
  'expectedAmountMinor',
  'expectedPaidMinor',
  'voidPaymentIds',
  'date',
  'reference',
  'manualTransfer',
])

function changeStatus(db, fee, input) {
  if (Object.keys(input).some((key) => key !== 'sessionId' && !statusFields.has(key))) {
    throw new RequestError('Edit the fee details separately from its payment status.')
  }
  if (fee.amountMinor === 0) throw new RequestError('Adjustments already cover this fee in full.', 409)
  const { status, paidMinor, expectedAmountMinor, expectedPaidMinor, voidPaymentIds } = input
  const date = schoolDate(input.date, 'Payment date')
  if (input.reference !== undefined && typeof input.reference !== 'string') {
    throw new RequestError('Enter a valid payment reference.')
  }
  if (
    !Array.isArray(voidPaymentIds) ||
    voidPaymentIds.some((id) => typeof id !== 'string' || !id) ||
    new Set(voidPaymentIds).size !== voidPaymentIds.length
  ) {
    throw new RequestError('Provide the list of receipts to void without duplicates.')
  }
  amount(expectedAmountMinor)
  if (
    !Number.isSafeInteger(expectedPaidMinor) ||
    expectedPaidMinor < 0 ||
    expectedPaidMinor > expectedAmountMinor
  ) {
    throw new RequestError('Provide the previous paid amount.')
  }
  const current = paid(db, fee.id)
  if (expectedAmountMinor !== fee.amountMinor || expectedPaidMinor !== current) {
    throw new RequestError('This fee has changed. Reload and review the balance before saving.', 409)
  }
  if (!Number.isSafeInteger(paidMinor) || paidMinor < 0 || paidMinor > fee.amountMinor) {
    throw new RequestError('The paid amount must be between zero and the fee amount.')
  }
  const derived = paidMinor === 0 ? 'Unpaid' : paidMinor === fee.amountMinor ? 'Paid' : 'Partial'
  if (status !== derived) throw new RequestError('The status must match the paid amount.')
  if (paidMinor === current) throw new RequestError('The fee already has this paid amount.', 409)
  const reference = field(input.reference, 'Reference', input.manualTransfer === true) || 'Fee status · ' + status

  // Compute the minimum correction in the same order as the receipt list. Only
  // void the IDs confirmed by the administrator, even if another set would sum
  // to the same amount. The enclosing editRecord transaction also covers the log.
  let remaining = current
  const correction = []
  if (remaining > paidMinor) {
    const receipts = db.prepare(`
      SELECT id,amountMinor FROM payments
      WHERE feeId=? AND voided=0 ORDER BY date DESC, rowid DESC
    `)
    for (const receipt of receipts.iterate(fee.id)) {
      correction.push(receipt.id)
      remaining -= receipt.amountMinor
      if (remaining <= paidMinor) break
    }
  }
  if (correction.length !== voidPaymentIds.length || correction.some((id, i) => id !== voidPaymentIds[i])) {
    throw new RequestError(
      'The receipts to void do not match this correction. Review the latest payments.',
      409,
    )
  }
  const student = db.prepare('SELECT name FROM users WHERE id=?').get(fee.studentId)
  let action = 'was marked ' + status + ' for ' + student.name
  if (correction.length) {
    const cancel = db.prepare('UPDATE payments SET voided=1 WHERE feeId=? AND id=? AND voided=0')
    for (const id of correction) cancel.run(fee.id, id)
    action += ' · voided ' + correction.join(', ')
  }
  const difference = paidMinor - remaining
  if (difference > 0) {
    const receipt = insertReceipt(db, fee.id, date, difference, reference, input.manualTransfer)
    action +=
      (correction.length ? ' · replacement ' : ' · receipt ') +
      receipt +
      ' for ' +
      (difference / 100).toFixed(2)
  }
  return { name: fee.name, action }
}

function editFee(db, method, id, input, session) {
  const sessionId = session.id
  const current = id && findFee(db, id, sessionId)
  if (Object.keys(input).some((key) => statusFields.has(key))) {
    if (method !== 'PATCH' || !current) throw new RequestError('Change status on an existing fee.')
    return changeStatus(db, current, input)
  }
  if (current?.adjustments && method === 'DELETE') {
    throw new RequestError('This fee has adjustment history and cannot be deleted.', 409)
  }
  if (current?.adjustments?.some((entry) => !entry.voided)) {
    throw new RequestError('Void the active adjustments before changing this fee.', 409)
  }
  if (current && paid(db, id)) {
    throw new RequestError('This fee has payments. Void any incorrect payments before changing the fee.', 409)
  }
  if (method === 'DELETE') {
    db.prepare('DELETE FROM fees WHERE id=? AND sessionId=?').run(id, sessionId)
    return { name: current.name, action: 'was deleted from student fees' }
  }
  const data = { ...current, ...input }
  const studentId = field(data.studentId, 'Student ID', true)
  if (current && studentId !== current.studentId) {
    throw new RequestError('Create a new fee to change the student.')
  }
  const student = db.prepare("SELECT name FROM users WHERE id=? AND role='student'").get(studentId)
  if (!student) throw new RequestError('Student not found.', 404)
  const name = field(data.name, 'Fee name', true)
  const amountMinor = amount(data.amountMinor)
  const dueDate = schoolDate(data.dueDate, 'Due date')
  if (dueDate < session.startDate || dueDate > session.endDate) {
    throw new RequestError('The due date must fall within the selected academic session.')
  }
  const duplicate = db
    .prepare('SELECT id FROM fees WHERE sessionId=? AND studentId=? AND name=? AND dueDate=?')
    .get(sessionId, studentId, name, dueDate)
  if (duplicate && duplicate.id !== id)
    throw new RequestError('This student already has a fee with that name and due date.', 409)
  if (current) {
    db.prepare('UPDATE fees SET name=?,amountMinor=?,dueDate=? WHERE id=? AND sessionId=?').run(
      name,
      amountMinor,
      dueDate,
      id,
      sessionId,
    )
  } else {
    db.prepare('INSERT INTO fees (id,sessionId,studentId,name,amountMinor,dueDate) VALUES (?,?,?,?,?,?)').run(
      nextId(db, 'fee'),
      sessionId,
      studentId,
      name,
      amountMinor,
      dueDate,
    )
  }
  return { name, action: (current ? 'was updated for ' : 'was charged to ') + student.name }
}

function recordPayment(db, method, id, input, session, linked = false) {
  if (id) {
    if (method !== 'PATCH' || input.voided !== true || Object.keys(input).length !== 2) {
      throw new RequestError('Void an incorrect payment and record a new one instead of editing the receipt.')
    }
    const payment = db.prepare('SELECT feeId,voided FROM payments WHERE id=?').get(id)
    if (!payment) throw new RequestError('Payment not found.', 404)
    const fee = findFee(db, payment.feeId, session.id)
    if (payment.voided) throw new RequestError('This payment was already voided.', 409)
    db.prepare('UPDATE payments SET voided=1 WHERE id=? AND feeId=?').run(id, fee.id)
    return { name: id, action: 'was voided for ' + fee.name }
  }
  const fee = findFee(db, field(input.feeId, 'Fee ID', true), session.id)
  const amountMinor = amount(input.amountMinor)
  const date = schoolDate(input.date, 'Payment date')
  const reference = field(input.reference, 'Reference')
  if (amountMinor > fee.amountMinor - paid(db, fee.id)) {
    throw new RequestError('Payment exceeds the outstanding balance.', 409)
  }
  const receipt = insertReceipt(db, fee.id, date, amountMinor, reference, input.manualTransfer, linked)
  return { name: receipt, action: 'was recorded for ' + fee.name }
}

function checkAdjustment(db, fee, delta) {
  const total = fee.amountMinor + delta
  if (total < 0) throw new RequestError('The adjusted fee cannot be negative.', 409)
  if (total > maxAmount) throw new RequestError('The adjusted fee cannot exceed 999,999,999.99.', 409)
  if (total < paid(db, fee.id)) {
    throw new RequestError('The adjusted fee cannot be less than the amount already paid.', 409)
  }
}

const adjustmentFields = new Set(['sessionId', 'feeId', 'type', 'amountMinor', 'reason', 'date'])

function recordAdjustment(db, method, id, input, session) {
  let fee, entry
  if (id) {
    if (method !== 'PATCH' || input.voided !== true || Object.keys(input).length !== 2) {
      throw new RequestError('Void an incorrect adjustment and record a new one instead of editing it.')
    }
    entry = db.prepare('SELECT * FROM fee_adjustments WHERE id=?').get(id)
    if (!entry) throw new RequestError('Adjustment not found.', 404)
    fee = findFee(db, entry.feeId, session.id)
    if (entry.voided) throw new RequestError('This adjustment was already voided.', 409)
    checkAdjustment(db, fee, -adjustmentDelta(entry))
    db.prepare('UPDATE fee_adjustments SET voided=1 WHERE id=? AND feeId=?').run(id, fee.id)
  } else {
    if (method !== 'POST' || Object.keys(input).some((key) => !adjustmentFields.has(key))) {
      throw new RequestError('Provide only the fee, session, type, amount, reason and date.')
    }
    fee = findFee(db, field(input.feeId, 'Fee ID', true), session.id)
    const { type } = input
    if (!['discount', 'scholarship', 'fine'].includes(type)) {
      throw new RequestError('Choose a discount, scholarship or fine.')
    }
    const amountMinor = amount(input.amountMinor)
    const reason = field(input.reason, 'Reason', true)
    const date = schoolDate(input.date, 'Adjustment date')
    checkAdjustment(db, fee, adjustmentDelta({ type, amountMinor }))
    entry = { id: nextId(db, 'adjustment'), type, amountMinor }
    db.prepare(
      'INSERT INTO fee_adjustments (id,feeId,type,amountMinor,reason,date) VALUES (?,?,?,?,?,?)',
    ).run(entry.id, fee.id, type, amountMinor, reason, date)
  }
  const action =
    (id ? 'was voided' : 'was recorded') +
    ' for ' +
    fee.name +
    ' · ' +
    entry.type +
    ' of ' +
    (entry.amountMinor / 100).toFixed(2)
  return { name: entry.id, action }
}

// Only internal payment processors attach a receipt to a verified request,
// refund or wallet entry. A client-supplied field cannot select this path.
export function postLinkedPayment(db, input) {
  const session = schoolSession(db, input.sessionId)
  checkFeeChange(db, 'POST', 'payments', null, input)
  const change = recordPayment(db, 'POST', null, input, session, true)
  return { name: change.name, action: change.action + ' (' + session.name + ')' }
}

export function edit(db, method, collection, id, input) {
  const session = schoolSession(db, input.sessionId)
  checkFeeChange(db, method, collection, id, input)
  let change
  if (collection === 'fees') change = editFee(db, method, id, input, session)
  else if (collection === 'payments') change = recordPayment(db, method, id, input, session)
  else if (collection === 'adjustments') change = recordAdjustment(db, method, id, input, session)
  else throw new RequestError('Unknown fee record.', 404)
  return { name: change.name, action: change.action + ' (' + session.name + ')' }
}
