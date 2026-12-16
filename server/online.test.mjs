import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { edit, read } from './online.mjs'
import { readState } from './state.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const admin = db.prepare("SELECT id,role FROM users WHERE role='admin'").get()
  const student = { id: 'STU-001', role: 'student' }
  const other = { id: 'STU-002', role: 'student' }
  const parent = { id: 'PAR-001', role: 'parent' }
  const teacher = { id: 'TCH-001', role: 'teacher' }
  const add = (kind, input) => editRecord(db, 'POST', kind, null, input)
  add('students', { name: 'Asha' })
  add('students', { name: 'Lee' })
  add('parents', { name: 'Robin', studentIds: [student.id] })
  add('teachers', { name: 'Teacher' })
  const session = db.prepare('SELECT id,startDate FROM academic_sessions WHERE active=1').get()
  const scope = { sessionId: session.id, date: session.startDate }
  for (const studentId of [student.id, other.id]) {
    add('fees', {
      sessionId: session.id,
      dueDate: session.startDate,
      amountMinor: 12500,
      name: 'Tuition',
      studentId,
    })
  }
  const fee = { ...scope, feeId: 'FEE-001' }
  const config = {
    action: 'configure',
    transfer: true,
    instructions: 'School bank account',
    card: false,
    currency: 'PKR',
    revision: 0,
  }
  const transfer = {
    action: 'submit',
    method: 'transfer',
    feeId: fee.feeId,
    amountMinor: 7500,
    reference: 'Demo-12345',
    revision: 1,
  }
  const post = (user, input) => edit(db, user, 'POST', 'online', null, input)
  const patch = (user, action, id = 'OPN-001', note = '') =>
    edit(db, user, 'PATCH', 'online', id, { action, note })
  const view = (user) => read(db, user).online
  return { db, admin, student, parent, teacher, other, add, fee, config, transfer, post, patch, view }
}

test('a transfer is credited once across Fees, status edits, Online payments and Cash handover', async (t) => {
  const { db, admin, student, parent, fee, config, transfer, post, patch, view, add } = setup(t)
  editRecord(db, 'PATCH', 'fees', fee.feeId, { sessionId: fee.sessionId, amountMinor: 10000 })
  await post(admin, { ...config, currency: 'USD' })
  const item = { ...transfer, reference: 'BNK990', amountMinor: 4000 }
  await post(student, item)
  const ledger = () => readState(db, false, admin.id)
  const record = () => ledger().fees.find((row) => row.id === fee.feeId)
  assert.equal(record().pendingTransfer, true)
  const manual = { ...fee, reference: ' Bank transfer: bnk-990 ', amountMinor: 4000 }
  assert.throws(() => add('payments', manual), /awaiting review/)
  assert.throws(() => add('payments', { ...manual, manualTransfer: true }), { status: 409 })
  assert.throws(() => add('payments', { ...manual, amountMinor: 5000 }), /different amount/)
  assert.throws(
    () =>
      editRecord(db, 'PATCH', 'fees', fee.feeId, {
        sessionId: fee.sessionId,
        status: 'Partial',
        expectedAmountMinor: 10000,
        expectedPaidMinor: 0,
        paidMinor: 4000,
        voidPaymentIds: [],
        reference: 'BNK 990',
        date: fee.date,
      }),
    { status: 409 },
  )
  assert.equal(record().payments.length, 0)
  await patch(admin, 'approve')
  await assert.rejects(patch(admin, 'approve'), { status: 409 })
  assert.throws(() => add('payments', { ...manual, reference: 'Transfer BNK990' }), /already has a receipt/)
  await assert.rejects(post(parent, { ...item, reference: 'bnk-990' }), { status: 409 })
  assert.equal(record().payments.length, 1)
  assert.equal(view(student).balances[0].balanceMinor, 6000)
  assert.equal(ledger().treasury.actuals.find((a) => a.category === 'Student fees').actualMinor, 4000)
  assert.deepEqual(ledger().extras.tills.receipts, [])
  await post(parent, { ...item, reference: 'BNK991' })
  await patch(admin, 'approve', 'OPN-002')
  assert.equal(view(student).balances[0].balanceMinor, 2000)
  assert.deepEqual(ledger().extras.tills.receipts, [])
})

test('manual transfers stay out of cash and block duplicate online submissions until voided', async (t) => {
  const { db, admin, parent, fee, config, transfer, post, patch, view, add } = setup(t)
  await post(admin, config)
  const receipt = { ...fee, amountMinor: 3000, reference: 'AB-012', manualTransfer: true }
  const request = { ...transfer, amountMinor: 3000, reference: 'ab012' }
  assert.throws(() => add('payments', { ...receipt, reference: '' }), { status: 400 })
  add('payments', receipt)
  await assert.rejects(post(parent, request), /already records/)
  assert.throws(() => add('payments', receipt), { status: 409 })
  assert.equal(view(parent).requests.length, 0)
  const state = readState(db, false, admin.id)
  assert.deepEqual(state.extras.tills.receipts, [])
  assert.ok(state.extras.bankmatch.ledger.some((p) => p.id === 'PAY-001'))
  editRecord(db, 'PATCH', 'payments', 'PAY-001', { sessionId: fee.sessionId, voided: true })
  await post(parent, request)
  await patch(admin, 'decline', 'OPN-001', 'Please correct the reference.')
  add('payments', { ...fee, amountMinor: 3000, reference: 'AB-012' })
  await assert.rejects(post(parent, request), { status: 409 })
  for (let i = 0; i < 2; i++) add('payments', { ...fee, amountMinor: 500, reference: 'Cash' })
  assert.equal(view(parent).balances[0].balanceMinor, 8500)
})

test('bank IDs are unique across fees without exposing another student’s payment details', async (t) => {
  const { admin, student, other, fee, config, transfer, post, patch, view, add } = setup(t)
  await post(admin, config)
  const conflict = { status: 409, message: 'This transaction reference has already been submitted.' }
  const second = { ...fee, feeId: 'FEE-002', amountMinor: 1000 }
  const manual = { ...second, manualTransfer: true, reference: 'Bank transfer: bnk-990' }
  const online = { ...transfer, feeId: second.feeId, reference: ' bNk 990 ' }
  add('payments', { ...fee, amountMinor: 3000, reference: 'BNK990', manualTransfer: true })
  assert.throws(() => add('payments', manual), conflict)
  assert.throws(() => add('payments', { ...second, reference: 'BNK990' }), conflict)
  await assert.rejects(post(other, online), conflict)
  await post(student, { ...transfer, reference: 'Bank transfer: XYZ-007' })
  const duplicate = { ...manual, reference: 'xyz 007' }
  assert.throws(() => add('payments', duplicate), conflict)
  await assert.rejects(post(other, { ...online, reference: 'XYZ007' }), conflict)
  await patch(admin, 'approve')
  assert.throws(() => add('payments', duplicate), conflict)
  await assert.rejects(post(other, { ...online, reference: 'XYZ007' }), conflict)
  assert.equal(view(other).requests.length, 0)
  assert.equal(view(other).balances[0].balanceMinor, 12500)
  for (const fields of [fee, second]) add('payments', { ...fields, amountMinor: 500, reference: 'Cash' })
  await post(other, { ...online, reference: 'BNK991' })
  await patch(admin, 'approve', 'OPN-002')
  assert.equal(view(other).balances[0].balanceMinor, 4500)
})

test('approval rechecks pre-existing manual receipts and leaves conflicting requests available for review', async (t) => {
  const { db, admin, student, fee, config, transfer, post, patch, view } = setup(t)
  await post(admin, config)
  await post(student, { ...transfer, amountMinor: 2000, reference: 'AB120' })
  // An older database could already have a manual receipt beside a pending transfer.
  db.prepare(
    "INSERT INTO payments(id,feeId,date,amountMinor,reference) VALUES ('OLD',?,?,2000,'ab-120')",
  ).run(fee.feeId, fee.date)
  await assert.rejects(patch(admin, 'approve'), { status: 409 })
  assert.equal(view(student).requests[0].status, 'Pending')
  assert.equal(view(student).balances[0].balanceMinor, 10500)
  await patch(admin, 'decline', 'OPN-001', 'Already recorded by the school.')
  assert.equal(view(student).requests[0].status, 'Declined')
})

test('manual receipts lock the configured currency, including after voids, without blocking first setup', async (t) => {
  const { db, admin, student, fee, config, post, view, add } = setup(t)
  const change = (currency) => post(admin, { ...config, currency, revision: view(admin).revision })
  add('payments', { ...fee, amountMinor: 2500 })
  assert.equal(view(admin).currencyLocked, false)
  await change('USD')
  assert.equal(view(admin).currencyLocked, true)
  await assert.rejects(change('PKR'), { status: 409 })
  assert.equal(view(student).currency, 'USD')
  assert.equal(view(student).balances[0].balanceMinor, 10000)
  editRecord(db, 'PATCH', 'payments', 'PAY-001', { sessionId: fee.sessionId, voided: true })
  await assert.rejects(change('PKR'), { status: 409 })
  await change('USD')
})

test('first manual payment locks an existing fee currency even in a stale settings form', async (t) => {
  const { admin, fee, config, post, view, add, student, transfer } = setup(t)
  await post(admin, { ...config, currency: 'USD' })
  assert.equal(view(admin).currencyLocked, false)
  const stale = { ...config, revision: 1 }
  add('payments', { ...fee, amountMinor: 4000 })
  assert.equal(view(admin).currencyLocked, true)
  await assert.rejects(post(admin, stale), { status: 409 })
  await post(student, transfer)
  await assert.rejects(post(admin, stale), { status: 409 })
  assert.equal(view(student).currency, 'USD')
})

test('only admins configure transfers and record receipts, payer and child permissions remain scoped', async (t) => {
  const { db, admin, student, parent, teacher, other, add, fee, config, transfer, post, patch, view } =
    setup(t)
  await assert.rejects(post(parent, config), { status: 403 })
  await assert.rejects(post(admin, { ...config, instructions: '' }), { status: 400 })
  await assert.rejects(post(admin, { ...config, currency: 'JPY' }), { status: 400 })
  await assert.rejects(post(student, { ...transfer, revision: 0 }), { status: 409 })
  await post(admin, config)
  await assert.rejects(post(admin, config), { status: 409 })
  assert.equal(view(teacher), undefined)
  assert.equal(view(parent).balances.length, 1)
  await assert.rejects(post(teacher, transfer), { status: 403 })
  await assert.rejects(post(other, transfer), { status: 404 })
  await assert.rejects(post(parent, { ...transfer, feeId: 'FEE-002' }), { status: 404 })
  await assert.rejects(post(student, { ...transfer, amountMinor: 0 }), { status: 400 })
  await assert.rejects(post(student, { ...transfer, amountMinor: 12501 }), { status: 409 })
  add('adjustments', { ...fee, type: 'discount', reason: 'Grant', amountMinor: 5000 })
  await post(parent, transfer)
  assert.equal(view(admin).requests[0].payer, 'Robin')
  assert.equal(view(student).balances[0].pending, true)
  assert.equal(view(other).requests.length, 0)
  assert.equal(view(student).requests.length, 0)
  assert.equal(readState(db, false, admin.id).fees.find((f) => f.id === fee.feeId).payments.length, 0)
  await assert.rejects(post(student, { ...transfer, reference: 'Another' }), { status: 409 })
  await assert.rejects(post(other, { ...transfer, reference: 'demo-12345', feeId: 'FEE-002' }), {
    status: 409,
  })
  await assert.rejects(post(admin, { ...config, currency: 'GBP', revision: 1 }), { status: 409 })
  await assert.rejects(patch(parent, 'approve'), { status: 403 })
  await assert.rejects(patch(other, 'approve'), { status: 404 })
  await assert.rejects(patch(admin, 'decline'), { status: 400 })
  await patch(admin, 'approve')
  await assert.rejects(patch(admin, 'approve'), { status: 409 })
  const receipts = readState(db, false, student.id).learning.fees[0].payments
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0].amountMinor, 7500)
  assert.equal(receipts[0].reference, 'Bank transfer')
  assert.equal(view(parent).requests[0].reference, transfer.reference)
  assert.equal(view(admin).requests[0].reference, transfer.reference)
  assert.equal(view(parent).requests[0].paymentId, receipts[0].id)
  assert.equal(view(parent).balances.length, 0)
  editRecord(db, 'PATCH', 'payments', receipts[0].id, { sessionId: fee.sessionId, voided: true })
  assert.equal(view(parent).requests[0].status, 'Voided')
  assert.equal(view(parent).balances[0].balanceMinor, 7500)
  editRecord(db, 'PATCH', 'parents', parent.id, { studentIds: [] })
  assert.deepEqual(view(parent).requests, [])
  assert.deepEqual(view(parent).balances, [])
  assert.equal(view(parent).instructions, '')
  assert.equal(view(parent).transfer, false)
})

test('stale transfer approvals roll back, declined transfers retain history and can be corrected', async (t) => {
  const { db, admin, student, add, fee, config, transfer, post, patch, view } = setup(t)
  await post(admin, config)
  await post(student, transfer)
  assert.throws(() => editRecord(db, 'DELETE', 'fees', fee.feeId, { sessionId: fee.sessionId }), {
    status: 409,
  })
  add('payments', { ...fee, amountMinor: 6000 })
  await assert.rejects(patch(admin, 'approve'), { status: 409 })
  assert.equal(view(student).requests[0].status, 'Pending')
  await patch(admin, 'decline', 'OPN-001', 'Check your amount.')
  assert.equal(view(student).requests[0].note, 'Check your amount.')
  await post(student, { ...transfer, amountMinor: 5000 })
  await patch(admin, 'approve', 'OPN-002')
  assert.equal(view(student).balances[0].balanceMinor, 1500)
  assert.equal(view(admin).requests.length, 2)
})

function mockStripe(t) {
  const original = { ...process.env }
  t.after(() => {
    for (const key of ['SCHOOL_URL', 'STRIPE_SECRET_KEY']) {
      if (key in original) process.env[key] = original[key]
      else delete process.env[key]
    }
  })
  process.env.SCHOOL_URL = 'https://school.example'
  process.env.STRIPE_SECRET_KEY = 'sk_live_' + randomBytes(12).toString('hex')
  const session = {
    id: 'cs_live_mock123',
    mode: 'payment',
    livemode: true,
    status: 'open',
    payment_status: 'unpaid',
    currency: 'pkr',
    amount_total: 12500,
    url: 'https://checkout.stripe.com/c/pay/cs_live_mock123',
  }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { method, headers, body }) => {
    calls.push({ url, method, headers, body })
    if (url.endsWith('sessions')) session.client_reference_id = body.get('client_reference_id')
    if (url.endsWith('/expire')) session.status = 'expired'
    return Response.json(session)
  })
  return { session, calls }
}

test('Stripe Checkout reserves one fee and only verified matching paid sessions get one receipt', async (t) => {
  const { session, calls } = mockStripe(t)
  const { db, admin, student, parent, other, add, fee, config, post, patch, view } = setup(t)
  await post(admin, { ...config, card: true })
  const card = { action: 'submit', feeId: fee.feeId, amountMinor: 12500, method: 'card', revision: 1 }
  await assert.rejects(post(student, { ...card, amountMinor: 500 }), { status: 409 })
  await assert.rejects(post(other, card), { status: 404 })
  assert.equal(calls.length, 0)
  await post(student, card)
  assert.equal(calls[0].url, 'https://api.stripe.com/v1/checkout/sessions')
  assert.equal(calls[0].body.get('line_items[0][price_data][unit_amount]'), '12500')
  assert.equal(
    calls[0].body.get('success_url'),
    'https://school.example/?payment=' + session.client_reference_id + '#online',
  )
  assert.ok(!JSON.stringify(view(admin)).includes(process.env.STRIPE_SECRET_KEY))
  assert.equal(view(student).requests[0].checkoutUrl, session.url)
  assert.equal(view(admin).requests[0].checkoutUrl, null)
  assert.equal(view(parent).requests.length, 0)
  await assert.rejects(post(student, card), { status: 409 })
  await assert.rejects(patch(parent, 'verify'), { status: 404 })
  for (const feeId of [fee.feeId, '  ' + fee.feeId + '\t']) {
    assert.throws(() => add('payments', { ...fee, feeId, amountMinor: 500 }), { status: 409 })
    assert.throws(
      () => add('adjustments', { ...fee, feeId, amountMinor: 500, type: 'fine', reason: 'Late' }),
      {
        status: 409,
      },
    )
  }
  assert.throws(
    () => editRecord(db, 'PATCH', 'fees', fee.feeId, { sessionId: fee.sessionId, amountMinor: 14000 }),
    { status: 409 },
  )
  await assert.rejects(patch(admin, 'approve'), { status: 400 })
  await assert.rejects(patch(student, 'verify'), { status: 409 })
  Object.assign(session, { payment_status: 'paid', status: 'complete', payment_intent: 'pi_xyz123' })
  for (const [key, value] of Object.entries({
    mode: 'setup',
    client_reference_id: 'wrong',
    currency: 'usd',
    amount_total: 2000,
    id: 'cs_live_wrong',
    livemode: false,
  })) {
    const old = session[key]
    session[key] = value
    await assert.rejects(patch(student, 'verify'), { status: 409 })
    session[key] = old
  }
  assert.equal(view(student).balances[0].balanceMinor, 12500)
  await Promise.all([patch(student, 'verify'), patch(admin, 'verify')])
  await patch(student, 'verify')
  assert.equal(view(student).requests[0].status, 'Approved')
  assert.equal(view(student).requests[0].checkoutUrl, null)
  assert.equal(view(student).balances.length, 0)
  const payments = readState(db, false, student.id).learning.fees[0].payments
  assert.equal(payments.length, 1)
  assert.equal(payments[0].reference, 'Stripe pi_xyz123')
  assert.throws(
    () => editRecord(db, 'PATCH', 'payments', payments[0].id, { sessionId: fee.sessionId, voided: true }),
    /Refund the Stripe payment/,
  )
  assert.throws(
    () =>
      editRecord(db, 'PATCH', 'fees', fee.feeId, {
        sessionId: fee.sessionId,
        voidPaymentIds: [payments[0].id],
      }),
    /Refund the Stripe payment/,
  )
})

test('Stripe setup blocks live cards in demo mode and allows verified expiration without a charge', async (t) => {
  const { session, calls } = mockStripe(t)
  const { db, admin, student, fee, config, post, patch, view } = setup(t)
  db.prepare("UPDATE school SET mode='demo'").run()
  await assert.rejects(post(admin, { ...config, card: true }), { status: 409 })
  process.env.STRIPE_SECRET_KEY = 'sk_test_' + randomBytes(12).toString('hex')
  session.livemode = false
  await post(admin, { ...config, card: true })
  const card = { action: 'submit', feeId: fee.feeId, amountMinor: 12500, method: 'card', revision: 1 }
  // Reject a live session ID even when the response claims sandbox mode.
  await assert.rejects(post(student, card), { status: 409 })
  session.id = 'cs_test_mock123'
  session.url = 'https://checkout.stripe.com.example/'
  await assert.rejects(post(student, card), { status: 502 })
  assert.equal(view(admin).requests.length, 0)
  session.url = 'https://checkout.stripe.com/test'
  await post(student, card)
  await patch(admin, 'expire')
  assert.equal(calls.at(-1).method, 'POST')
  assert.equal(calls.at(-1).url, 'https://api.stripe.com/v1/checkout/sessions/' + session.id + '/expire')
  assert.equal(view(student).requests[0].status, 'Expired')
  assert.equal(view(student).balances[0].pending, false)
  assert.equal(readState(db, false, student.id).learning.fees[0].payments.length, 0)
})

test('partial card checkout uses the reviewed amount, rechecks the balance, and allows a later payment', async (t) => {
  const { session, calls } = mockStripe(t)
  const { admin, student, parent, config, post, patch, view } = setup(t)
  await post(admin, { ...config, card: true })
  const card = {
    action: 'submit',
    feeId: 'FEE-001',
    revision: 1,
    method: 'card',
    amountMinor: 2345,
    expectedBalanceMinor: 12500,
  }
  await assert.rejects(post(student, { ...card, expectedBalanceMinor: 12000 }), { status: 409 })
  await assert.rejects(post(parent, { ...card, amountMinor: 12501 }), { status: 409 })
  assert.equal(calls.length, 0)
  session.amount_total = card.amountMinor
  await post(parent, card)
  assert.equal(calls[0].body.get('line_items[0][price_data][unit_amount]'), '2345')
  assert.equal(view(student).balances[0].pending, true)
  Object.assign(session, { payment_status: 'paid', status: 'complete', payment_intent: 'pi_abc' })
  await Promise.all([patch(parent, 'verify'), patch(admin, 'verify')])
  assert.equal(view(student).balances[0].balanceMinor, 10155)
  await assert.rejects(post(student, card), { status: 409 })
  Object.assign(session, {
    id: 'cs_live_next',
    amount_total: 10155,
    payment_status: 'unpaid',
    status: 'open',
  })
  await post(student, { ...card, amountMinor: 10155, expectedBalanceMinor: 10155 })
  Object.assign(session, { payment_status: 'paid', status: 'complete', payment_intent: 'pi_def' })
  await patch(student, 'verify', 'OPN-002')
  assert.equal(view(student).balances.length, 0)
  assert.equal(view(admin).requests.length, 2)
  assert.equal(view(parent).requests.length, 1)
})

test('demo one-time cards are opt-in, cannot run live and never call an external service', async (t) => {
  const { db, admin, student, parent, config, other, post, view } = setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider call'))
  const simulate = { ...config, simulateCards: true }
  await assert.rejects(post(admin, simulate), { status: 409 })
  db.exec("UPDATE school SET mode='demo'")
  await post(admin, simulate)
  assert.equal(view(student).simulateCards, true)
  const card = {
    action: 'submit',
    feeId: 'FEE-001',
    revision: 1,
    method: 'card',
    amountMinor: 3000,
    expectedBalanceMinor: 12500,
    simulate: true,
  }
  await assert.rejects(post(student, { ...card, simulate: false }), { status: 409 })
  await assert.rejects(post(other, card), { status: 404 })
  await post(parent, card)
  await assert.rejects(post(parent, card), { status: 409 })
  const request = view(parent).requests[0]
  assert.equal(request.simulated, 1)
  assert.equal(request.checkoutUrl, null)
  assert.equal(view(student).balances[0].balanceMinor, 9500)
  const refund = {
    action: 'refund',
    requestId: request.id,
    paymentId: request.paymentId,
    amountMinor: 3000,
    refundMinor: 1000,
    reason: 'Simulation',
    confirm: true,
  }
  await post(admin, refund)
  assert.equal(view(student).balances[0].balanceMinor, 10500)
  assert.equal(view(parent).requests[0].refundableMinor, 2000)
  db.exec("UPDATE school SET mode='live'")
  assert.equal(view(student).simulateCards, false)
  await assert.rejects(post(parent, { ...card, expectedBalanceMinor: 10500 }), { status: 409 })
  assert.equal(fetch.mock.callCount(), 0)
})

test('partial transfer refunds reissue receipts, retain payer privacy and restore only the authorized amount', async (t) => {
  const { db, admin, student, parent, post, patch, view, config, transfer } = setup(t)
  await post(admin, config)
  await post(parent, transfer)
  await patch(admin, 'approve')
  const refund = {
    action: 'refund',
    requestId: 'OPN-001',
    paymentId: 'PAY-001',
    confirm: true,
    reason: 'One term returned',
    bankReference: 'ret-1',
    amountMinor: 7500,
    refundMinor: 1250,
  }
  await assert.rejects(post(parent, refund), { status: 403 })
  for (const refundMinor of [0, -10, 7501, 0.5, '1250', null])
    await assert.rejects(post(admin, { ...refund, refundMinor }), { status: 400 })
  await post(admin, refund)
  await assert.rejects(post(admin, refund), { status: 409 })
  assert.equal(view(parent).balances[0].balanceMinor, 6250)
  const approved = view(parent).requests[0]
  assert.equal(approved.refundableMinor, 6250)
  assert.equal(approved.refundHistory[0].reference, null)
  assert.equal(approved.refundHistory[0].paymentId, 'PAY-001')
  assert.equal(approved.paymentId, 'PAY-002')
  assert.equal(view(admin).requests[0].refundHistory[0].reference, 'Bank ret-1')
  assert.equal(view(student).requests.length, 0)
  const receipts = readState(db, false, student.id).learning.fees[0].payments
  assert.equal(receipts.length, 2)
  assert.equal(receipts[0].amountMinor, 6250)
  assert.equal(receipts[1].voided, true)
  assert.ok(receipts.every((p) => p.reference === 'Bank transfer'))
  const rest = { ...refund, paymentId: approved.paymentId, amountMinor: 6250, refundMinor: 6250 }
  await assert.rejects(post(admin, { ...rest, bankReference: 'RET-1' }), { status: 409 })
  await post(admin, { ...rest, bankReference: 'ret-2' })
  assert.equal(view(student).balances[0].balanceMinor, 12500)
  assert.equal(view(parent).requests[0].status, 'Refunded')
  assert.equal(view(parent).requests[0].refundHistory.length, 1)
  assert.equal(view(parent).requests[0].refundMinor, 6250)
})

test('Explicit Stripe rollout keeps school currency and transfers, respects later admin changes and never enables live charges', async (t) => {
  const { db, admin, post, view, config } = setup(t)
  const { activateSandbox } = await import('./online.mjs')
  mockStripe(t)
  process.env.CLASSWELL_STRIPE_SANDBOX_CURRENCY = 'PKR'
  process.env.CRON_SECRET = 'scheduler'
  t.after(() => {
    delete process.env.CLASSWELL_STRIPE_SANDBOX_CURRENCY
    delete process.env.CRON_SECRET
  })
  assert.equal(activateSandbox(db), false)
  await post(admin, { ...config, currency: 'USD' })
  db.exec("UPDATE school SET mode='demo'")
  assert.equal(activateSandbox(db), false)
  process.env.STRIPE_SECRET_KEY = 'sk_test_' + randomBytes(12).toString('hex')
  assert.equal(activateSandbox(db), true)
  const online = view(admin)
  assert.equal(online.currency, 'USD')
  assert.equal(online.transfer, true)
  assert.equal(online.instructions, config.instructions)
  assert.equal(online.installments, true)
  assert.equal(online.card, true)
  await post(admin, {
    ...config,
    currency: 'USD',
    revision: online.revision,
    installments: false,
    card: false,
  })
  assert.equal(activateSandbox(db), false)
  assert.equal(view(admin).card, false)
  assert.equal(view(admin).installments, false)
  const bootstrap = Object.fromEntries(
    ['admin', 'teacher', 'student', 'parent'].map((role) => [role, '0'.repeat(32) + ':' + '0'.repeat(128)]),
  )
  const fresh = openDatabase({ dbPath: ':memory:', demo: true, bootstrap })
  t.after(() => fresh.close())
  const state = read(fresh, admin).online
  assert.equal(state.currency, 'PKR')
  assert.ok(state.card && state.installments)
})
