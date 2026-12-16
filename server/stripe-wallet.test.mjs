import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { edit, read } from './online.mjs'
import { editRecord } from './records.mjs'
import { runDue, webhook } from './settlement.mjs'
import { reservedCredit } from './stripe-wallet.mjs'
import { edit as treasury } from './treasury.mjs'
import { maxAmount } from './validation.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const student = { role: 'student', id: 'STU-001' }
const delegated = { role: 'admin', id: 'OFC-001' }

async function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'school@test.example', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec("UPDATE school SET mode='demo'")
  editRecord(db, 'POST', 'classes', null, { name: 'Pine' })
  editRecord(db, 'POST', 'students', null, { name: 'Sam', classId: 'CLS-001' })
  editRecord(db, 'POST', 'parents', null, { name: 'Jo', studentIds: [student.id] })
  const secret = 'whsec_' + randomBytes(16).toString('hex')
  const env = {
    SCHOOL_URL: 'https://school.example',
    STRIPE_SECRET_KEY: 'sk_test_' + randomBytes(12).toString('hex'),
    STRIPE_WEBHOOK_SECRET: secret,
  }
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (before === undefined) delete process.env[key]
      else process.env[key] = before
    })
  }

  const calls = []
  const provider = {
    id: 're_alpha',
    payment_intent: 'pi_wallet',
    amount: 1500,
    currency: 'usd',
    status: 'pending',
    livemode: false,
  }
  const session = {
    id: 'cs_test_wallet',
    mode: 'payment',
    status: 'open',
    livemode: false,
    currency: 'usd',
    amount_total: 4000,
    url: 'https://checkout.stripe.com/c/pay/cs_test_wallet',
  }
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/checkout/sessions')) {
      session.client_reference_id = opts.body.get('client_reference_id')
      return Response.json(session)
    }
    if (url.endsWith('/checkout/sessions/cs_test_wallet'))
      return Response.json({
        ...session,
        status: 'complete',
        payment_status: 'paid',
        payment_intent: 'pi_wallet',
      })
    calls.push({ url, opts })
    if (url.includes('/refunds?')) return Response.json({ has_more: false, data: [provider] })
    if (opts.body)
      provider.metadata = { classwell_wallet_refund: opts.body.get('metadata[classwell_wallet_refund]') }
    return Response.json(provider)
  })

  const post = (data, user = admin) => edit(db, user, 'POST', 'online', null, data)
  await post({ action: 'configure', revision: 0, currency: 'USD', transfer: false, card: true })
  await post({ action: 'fundWallet', revision: 1, studentId: student.id, amountMinor: 4000 }, parent)
  const card = (user = admin) => read(db, user).online.walletCards?.[0]
  await edit(db, parent, 'PATCH', 'online', card().id, { action: 'verify' })
  const request = {
    action: 'refundWallet',
    checkoutId: card().id,
    latest: card().latest,
    refundMinor: 1500,
    reason: 'Family request',
    confirm: true,
  }
  const balance = () => db.prepare('SELECT SUM(amountMinor) AS value FROM wallet_entries').get().value
  const transfer = (action, amountMinor, reference = 'Branch desk') =>
    treasury(db, admin, 'POST', 'wallets', null, {
      studentId: student.id,
      action,
      amountMinor,
      latest: card().latest,
      confirmed: true,
      reference,
    })
  const send = () => {
    const ts = Math.floor(Date.now() / 1000)
    const rawBody = Buffer.from(
      JSON.stringify({
        id: 'evt_refund1',
        type: 'refund.updated',
        livemode: false,
        data: { object: { id: provider.id, metadata: provider.metadata } },
      }),
    )
    const mac = createHmac('sha256', secret)
      .update(ts + '.')
      .update(rawBody)
      .digest('hex')
    return webhook(db, { rawBody, headers: { 'stripe-signature': 't=' + ts + ',v1=' + mac } })
  }
  return { db, calls, provider, card, post, request, balance, transfer, send }
}

test('Wallet card refunds reserve credit before Stripe, check authority, support partial refunds and reject stale approvals', async (t) => {
  const { db, calls, provider, card, post, request, balance, transfer, send } = await setup(t)
  for (const actor of [student, parent, delegated]) {
    await assert.rejects(post(request, actor), { status: 403 })
    await assert.rejects(post({ action: 'submitWalletRefund', refundKey: 'unknown' }, actor), { status: 403 })
  }
  await assert.rejects(post({ ...request, confirm: false }), { status: 400 })
  await assert.rejects(post({ ...request, refundMinor: 4001 }), { status: 409 })
  await post(request)
  await assert.rejects(post(request), { status: 409 })
  assert.equal(calls.length, 0)
  assert.equal(balance(), 2500)
  assert.equal(reservedCredit(db, student.id), 1500)
  await assert.rejects(transfer('return', 2501), { status: 409 })
  await assert.rejects(transfer('deposit', maxAmount - 2500), { status: 409 })
  const refundKey = card().refunds[0].refundKey
  assert.ok(refundKey)
  await post({ action: 'submitWalletRefund', refundKey })
  assert.equal(calls[0].opts.headers['Idempotency-Key'], 'classwell-wallet-refund-' + refundKey)
  assert.equal(calls[0].opts.body.get('payment_intent'), 'pi_wallet')
  assert.equal(calls[0].opts.body.get('amount'), '1500')
  assert.equal(card().refunds[0].status, 'Pending')
  assert.equal(card(parent).refunds[0].refundKey, undefined)
  assert.equal(card(parent).refunds[0].remoteId, undefined)
  assert.equal(card(parent).refundableMinor, undefined)
  assert.equal(card(student), undefined)
  assert.equal(card(delegated), undefined)
  provider.status = 'succeeded'
  await Promise.all([runDue(db), send(), post({ action: 'submitWalletRefund', refundKey })])
  await send()
  assert.equal(calls.filter((c) => c.opts.body).length, 1)
  assert.equal(card().refunds[0].status, 'Refunded')
  assert.equal(reservedCredit(db, student.id), 0)
  assert.equal(balance(), 2500)
  await transfer('deposit', 1000)
  assert.equal(card().refundableMinor, 2500)
  await assert.rejects(post(request), { status: 409 })
  await post({ ...request, latest: card().latest, refundMinor: 2500 })
  Object.assign(provider, { amount: 2500, id: 're_final' })
  await runDue(db)
  assert.equal(card().refundableMinor, 0)
  assert.equal(balance(), 1000)
  assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n, 0)
})

test('Wallet card refund failures restore the debit once, even after a lost response and invalid provider data', async (t) => {
  const { db, calls, provider, card, post, request, balance, send } = await setup(t)
  await post(request)
  const refundKey = card().refunds[0].refundKey
  const submit = () => post({ action: 'submitWalletRefund', refundKey })
  provider.amount = 1
  await assert.rejects(submit(), { status: 409 })
  assert.equal(balance(), 2500)
  db.exec("UPDATE wallet_refunds SET created='2020-01-01T00:00:00.000Z',submitted=NULL")
  Object.assign(provider, { amount: 1500, livemode: true, status: 'failed' })
  await assert.rejects(submit(), { status: 409 })
  provider.livemode = false
  await Promise.all([send(), submit(), runDue(db)])
  assert.equal(calls.filter((c) => c.opts.body).length, 1)
  assert.equal(card().refunds[0].status, 'Failed')
  assert.ok(card(parent).refunds[0].reversalId)
  assert.equal(balance(), 4000)
  assert.equal(card().refundableMinor, 4000)
  assert.equal(db.prepare("SELECT count(*) n FROM wallet_entries WHERE kind='reversal'").get().n, 1)
  await assert.rejects(post(request), { status: 409 })
})

test('Spent and disputed wallet deposits cannot be refunded, including a dispute before submission', async (t) => {
  const { db, calls, card, post, request, balance, transfer } = await setup(t)
  await transfer('return', 3000)
  request.latest = card().latest
  await assert.rejects(post(request), { status: 409 })
  db.exec(`INSERT INTO stripe_disputes(id,paymentIntent,status,reason,amountMinor,currency,updated)
    VALUES ('dp_wallet','pi_wallet','needs_response','duplicate',4000,'USD',CURRENT_TIMESTAMP)`)
  request.refundMinor = 1000
  assert.equal(card(parent).disputeStatus, 'needs_response')
  assert.equal(card().refundableMinor, 0)
  await assert.rejects(post(request), { status: 409 })
  db.exec("UPDATE stripe_disputes SET status='won'")
  await post(request)
  db.exec("UPDATE stripe_disputes SET status='lost'")
  await runDue(db)
  assert.equal(calls.filter((call) => call.opts.body).length, 0)
  assert.equal(card().refunds[0].status, 'Failed')
  assert.equal(balance(), 1000)
})

test('A lost wallet dispute only debits available credit and never creates a second card return', async (t) => {
  const { provider, post, card, balance, calls, transfer } = await setup(t)
  Object.assign(provider, { id: 'dp_wallet', status: 'lost', reason: 'duplicate', amount: 2000 })
  await post({ action: 'syncStripeRecord', id: 'dp_wallet' })
  const loss = {
    action: 'postChargeback',
    id: 'dp_wallet',
    confirm: true,
    note: 'Loss verified',
    amountMinor: 2000,
  }
  await transfer('return', 3000)
  await assert.rejects(post(loss), { status: 409 })
  assert.equal(balance(), 1000)
  assert.equal(card().chargebackMinor, 0)
  await transfer('deposit', 1200, 'Shortfall repayment')
  await post(loss)
  await assert.rejects(post(loss), { status: 409 })
  assert.equal(balance(), 200)
  assert.equal(card(parent).chargebackMinor, 2000)
  assert.equal(calls.filter((c) => c.opts.body).length, 0)
})
