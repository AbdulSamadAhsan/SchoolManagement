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
