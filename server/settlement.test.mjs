import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { handler } from '../api/school.js'
import { createHmac, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { edit, read } from './online.mjs'
import { runDue, webhook } from './settlement.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const other = { role: 'parent', id: 'PAR-002' }
const student = { role: 'student', id: 'STU-001' }
const today = () => new Date().toISOString().slice(0, 10)
const refund = {
  action: 'refund',
  requestId: 'OPN-001',
  paymentId: 'PAY-001',
  reason: 'Returned at parent request',
  amountMinor: 4166,
  confirm: true,
}
const config = {
  action: 'configure',
  revision: 0,
  currency: 'USD',
  transfer: true,
  instructions: 'Bank account',
  card: false,
  installments: true,
}
function setup(t, { live = false } = {}) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@test.example', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  if (!live) db.exec("UPDATE school SET mode='demo'")
  const add = (c, data) => editRecord(db, 'POST', c, null, data)
  add('classes', { name: 'Pine' })
  add('students', { name: 'Sam', classId: 'CLS-001' })
  add('parents', { name: 'Leo', studentIds: ['STU-001'] })
  add('parents', { name: 'Jean' })
  const { id: sessionId, startDate } = db
    .prepare('SELECT id,startDate FROM academic_sessions WHERE active=1')
    .get()
  add('fees', { name: 'Tuition', studentId: student.id, sessionId, dueDate: startDate, amountMinor: 12500 })
  const feeId = 'FEE-001'
  const post = (user, input) => edit(db, user, 'POST', 'online', null, input)
  const view = (user = parent) => read(db, user).online
  const enroll = {
    action: 'enroll',
    revision: 1,
    feeId,
    totalMinor: 12500,
    starts: today(),
    cycles: 3,
    consent: true,
  }
  const manual = () => add('payments', { sessionId, feeId, date: startDate, amountMinor: 1 })
  const plan = () => view().settlement.plans[0]
  return { db, post, view, plan, enroll, manual }
}
test('only linked parents can opt in to an exact recurring amount, and cancel before more charges', async (t) => {
  const { db, post, view, plan, enroll, manual } = setup(t)
  await assert.rejects(post(parent, enroll), { status: 409 })
  await post(admin, config)
  for (const role of [admin, student]) await assert.rejects(post(role, enroll), { status: 403 })
  await assert.rejects(post(other, enroll), { status: 404 })
  await assert.rejects(post(parent, { ...enroll, consent: false }), { status: 400 })
  await assert.rejects(post(parent, { ...enroll, cycles: 0 }), { status: 400 })
  await assert.rejects(post(parent, { ...enroll, totalMinor: 100 }), { status: 409 })
  await post(parent, enroll)
  await assert.rejects(post(parent, enroll), { status: 409 })
  await assert.rejects(post(admin, { ...config, revision: 1, installments: false }), { status: 409 })
  await assert.rejects(post(admin, { ...config, revision: 1, currency: 'PKR' }), { status: 409 })
  await assert.rejects(post(parent, { action: 'reconcile' }), { status: 403 })
  assert.equal(view(other).settlement.plans.length, 0)
  assert.equal(view(student).settlement, undefined)
  assert.equal(plan().amountMinor, 4166)
  assert.equal(view(student).balances[0].pending, true)
  assert.throws(manual, { status: 409 })
  const stop = { action: 'cancelPlan', planId: plan().id, completed: 0 }
  await assert.rejects(post(other, stop), { status: 404 })
  await Promise.all([runDue(db), runDue(db)])
  assert.equal(view().requests.length, 1)
  assert.equal(view().requests[0].amountMinor, 4166)
  assert.equal(view().balances[0].balanceMinor, 8334)
  await assert.rejects(post(admin, refund), { status: 409 })
  await assert.rejects(post(parent, stop), { status: 409 })
  await post(parent, { ...stop, completed: 1 })
  assert.equal(plan().status, 'Cancelled')
  await assert.rejects(post(parent, refund), { status: 403 })
  await assert.rejects(post(admin, { ...refund, amountMinor: 100 }), { status: 409 })
  await post(admin, refund)
  assert.equal(view().requests[0].status, 'Refunded')
  assert.equal(view().balances[0].balanceMinor, 12500)
  assert.equal(view().balances[0].pending, false)
  assert.equal(view().settlement.history, undefined)
  assert.ok(view(admin).settlement.history.length >= 3)
  await assert.rejects(post(admin, refund), { status: 409 })
  manual()
})
test('month-end billing clamps dates, collects the rounding remainder, and stops at the agreed balance', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 31, 12) })
  const { db, post, view, plan, enroll } = setup(t)
  await post(admin, config)
  await post(parent, enroll)
  await runDue(db)
  assert.equal(plan().due, '2027-02-28')
  t.mock.timers.setTime(Date.UTC(2027, 1, 28))
  await runDue(db)
  assert.equal(plan().due, '2027-03-31')
  assert.equal(plan().amountMinor, 4168)
  t.mock.timers.setTime(Date.UTC(2027, 2, 31))
  await runDue(db)
  await runDue(db)
  assert.equal(view().balances.length, 0)
  assert.equal(plan().status, 'Completed')
  assert.deepEqual(
    view().requests.map((r) => r.amountMinor),
    [4168, 4166, 4166],
  )
})
test('removing a family link stops due payments, and transfers need verified bank refunds', async (t) => {
  const { db, post, view, enroll } = setup(t)
  await post(admin, config)
  await post(parent, enroll)
  db.exec('DELETE FROM parent_students')
  await runDue(db)
  assert.equal(view(admin).settlement.plans[0].status, 'Cancelled')
  assert.equal(view(admin).requests.length, 0)
  await post(student, {
    action: 'submit',
    feeId: enroll.feeId,
    amountMinor: 4166,
    reference: 'offline-1',
    method: 'transfer',
    revision: 1,
  })
  await runDue(db)
  assert.equal(view(admin).requests[0].status, 'Pending')
  await edit(db, admin, 'PATCH', 'online', 'OPN-001', { action: 'approve' })
  await assert.rejects(post(admin, refund), { status: 400 })
  await post(admin, { ...refund, bankReference: 'bank-2' })
  assert.equal(view(student).requests[0].status, 'Refunded')
  assert.equal(view(student).balances[0].balanceMinor, 12500)
})

function provider(t, live = false) {
  const secret = 'whsec_' + randomBytes(16).toString('hex')
  process.env.STRIPE_WEBHOOK_SECRET = secret
  process.env.STRIPE_SECRET_KEY = (live ? 'sk_live_' : 'sk_test_') + randomBytes(12).toString('hex')
  process.env.SCHOOL_URL = 'https://school.example'
  process.env.CRON_SECRET = randomBytes(12).toString('hex')
  t.after(() => {
    for (const key of ['STRIPE_WEBHOOK_SECRET', 'STRIPE_SECRET_KEY', 'SCHOOL_URL', 'CRON_SECRET'])
      delete process.env[key]
  })
  return (type, id, { ts = Math.floor(Date.now() / 1000), invalid = false, livemode = live } = {}) => {
    const body = JSON.stringify({
      type,
      id: 'evt_abc123' + id.replaceAll('_', ''),
      livemode,
      data: { object: { id } },
    })
    const mac = createHmac('sha256', secret)
      .update(ts + '.' + body)
      .digest('hex')
    const req = Readable.from([Buffer.from(body + (invalid ? ' ' : ''))])
    req.headers = { 'stripe-signature': 't=' + ts + ',v1=' + mac }
    return req
  }
}
test('Stripe webhooks authenticate raw bytes, verify actual Checkout totals, and issue exactly one receipt', async (t) => {
  const event = provider(t)
  const { db, post, view, enroll } = setup(t)
  const checkout = {
    id: 'cs_test_abc',
    mode: 'payment',
    livemode: false,
    status: 'open',
    amount_total: 12500,
    currency: 'usd',
    url: 'https://checkout.stripe.com/c/pay/cs_test_abc',
  }
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++
    if (opts.body) checkout.client_reference_id = opts.body.get('client_reference_id')
    return Response.json(checkout)
  })
  await post(admin, { ...config, card: true })
  await post(student, {
    action: 'submit',
    feeId: enroll.feeId,
    method: 'card',
    amountMinor: 12500,
    revision: 1,
  })
  const send = (opts) => webhook(db, event('checkout.session.completed', checkout.id, opts))
  await assert.rejects(send({ ts: 1 }), { status: 400 })
  await assert.rejects(send({ invalid: true }), { status: 400 })
  await assert.rejects(send({ livemode: true }), { status: 400 })
  assert.equal(calls, 1)
  Object.assign(checkout, {
    status: 'complete',
    payment_status: 'paid',
    payment_intent: 'pi_def',
    amount_total: 12499,
  })
  await assert.rejects(send(), { status: 409 })
  assert.equal(view(student).requests[0].status, 'Pending')
  checkout.amount_total = 12500
  const temp = await mkdtemp(join(tmpdir(), 'settlement-test-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const path = join(temp, 'demo.sqlite')
  db.prepare('VACUUM INTO ?').run(path)
  let snapshot = gzipSync(await readFile(path))
  await send()
  await send()
  await runDue(db)
  assert.equal(calls, 3)
  // Exercise the actual Vercel route against a private in-memory blob mock.
  // A signed delivery persists across requests even if there is no login cookie.
  let saved = 0
  const route = handler({
    demo: true,
    async load() {
      return { stream: snapshot, blob: { etag: String(saved) } }
    },
    async save(key, bytes, options) {
      assert.equal(options.ifMatch, String(saved))
      snapshot = bytes
      saved++
    },
  })
  const deliver = async (invalid = false) => {
    const req = event('checkout.session.completed', checkout.id, { invalid })
    req.url = '/api/school?route=stripehook'
    req.method = 'POST'
    Object.defineProperty(req, 'body', {
      get() {
        throw Error('JSON parser consumed signed bytes')
      },
    })
    const res = {
      setHeader() {},
      removeHeader() {},
      writeHead(status) {
        res.status = status
      },
      end() {},
    }
    await route(req, res)
    return res.status
  }
  assert.equal(await deliver(true), 400)
  assert.equal(await deliver(), 200)
  assert.equal(await deliver(), 200)
  assert.equal(calls, 4)
  assert.equal(saved, 1)
  assert.equal(view(student).requests[0].status, 'Approved')
  assert.equal(view(student).balances.length, 0)
})

for (const live of [false, true])
  test(
    'mock ' +
      (live ? 'live' : 'test') +
      ' Stripe enrollment, scheduled charge, cancellation and pending refund',
    async (t) => {
      const event = provider(t, live)
      const { db, post, view, plan, enroll, manual } = setup(t, { live })
      const setupSession = {
        id: live ? 'cs_live_abc' : 'cs_test_abc',
        mode: 'setup',
        status: 'open',
        livemode: live,
        url: 'https://checkout.stripe.com/c/pay/abc',
        customer: 'cus_A',
      }
      const refundResponse = {
        id: 're_a',
        payment_intent: 'pi_1',
        status: 'pending',
        amount: 4166,
        currency: 'usd',
        metadata: { classwell_request: 'OPN-001' },
      }
      let current
      let confirms = 0,
        creates = 0,
        refunds = 0
      const calls = []
      t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
        const path = url.replace('https://api.stripe.com/v1/', '')
        calls.push(path)
        if (body) assert.ok(headers['Idempotency-Key'])
        if (path === 'customers') return Response.json({ id: 'cus_A', livemode: live })
        if (path === 'checkout/sessions') {
          assert.equal(body.get('mode'), 'setup')
          setupSession.client_reference_id = body.get('client_reference_id')
          return Response.json(setupSession)
        }
        if (path === 'checkout/sessions/' + setupSession.id + '?expand[]=setup_intent') {
          return Response.json({
            ...setupSession,
            status: 'complete',
            setup_intent: {
              customer: 'cus_A',
              payment_method: 'pm_a',
              usage: 'off_session',
              status: 'succeeded',
              metadata: { classwell_plan: plan().id },
            },
          })
        }
        if (path === 'payment_intents') {
          current = {
            id: 'pi_' + ++creates,
            amount: Number(body.get('amount')),
            status: 'requires_confirmation',
            currency: 'usd',
            customer: 'cus_A',
            payment_method: 'pm_a',
            livemode: live,
            metadata: {
              cycle: body.get('metadata[cycle]'),
              classwell_plan: body.get('metadata[classwell_plan]'),
            },
          }
          return Response.json(current)
        }
        if (path === 'payment_intents/pi_1/confirm') {
          confirms++
          assert.equal(body.get('off_session'), 'true')
          Object.assign(current, { status: 'succeeded', amount_received: current.amount })
          // Simulate a lost response. The next sweep must recover the same intent.
          throw new Error('Transient network failure')
        }
        if (path === 'payment_intents/pi_2/cancel') {
          current.status = 'canceled'
          return Response.json(current)
        }
        if (path === 'payment_intents/' + current?.id) return Response.json(current)
        if (path === 'refunds') {
          refunds++
          assert.equal(body.get('amount'), '4166')
          assert.equal(body.get('payment_intent'), 'pi_1')
          return Response.json(refundResponse)
        }
        if (path === 'refunds/re_a') return Response.json(refundResponse)
        assert.fail(path)
      })
      await post(admin, { ...config, card: true })
      await assert.rejects(post(parent, { ...enroll, consent: false }), { status: 400 })
      assert.deepEqual(calls, [])
      await post(parent, enroll)
      assert.equal(plan().status, 'Setup')
      assert.equal(plan().setupUrl, setupSession.url)
      assert.equal(view(admin).settlement.plans[0].setupUrl, null)
      await webhook(db, event('checkout.session.completed', setupSession.id))
      assert.equal(plan().status, 'Active')
      assert.equal(plan().setupUrl, null)
      assert.equal(confirms, 0)
      assert.equal((await runDue(db)).attention, 1)
      assert.equal(view().requests.length, 0)
      await runDue(db)
      assert.equal(view().requests.length, 1)
      assert.equal(view().requests[0].reference, 'pi_1')
      assert.equal(confirms, 1)
      await runDue(db)
      assert.equal(creates, 2)
      assert.equal(confirms, 1)
      await post(parent, { action: 'cancelPlan', planId: plan().id, completed: 1 })
      assert.equal(current.status, 'canceled')
      await post(admin, refund)
      assert.equal(refunds, 0)
      assert.throws(manual, { status: 409 })
      await post(admin, { action: 'submitRefund', requestId: 'OPN-001' })
      assert.equal(view().requests[0].refundStatus, 'Pending')
      assert.equal(view().balances[0].balanceMinor, 8334)
      refundResponse.status = 'succeeded'
      await webhook(db, event('refund.updated', refundResponse.id))
      await runDue(db)
      await post(admin, { action: 'submitRefund', requestId: 'OPN-001' })
      assert.equal(refunds, 1)
      assert.equal(view().requests[0].status, 'Refunded')
      assert.equal(view().balances[0].balanceMinor, 12500)
    },
  )

test('partial Stripe refunds validate each operation, release only confirmed amounts and deduplicate retries', async (t) => {
  const event = provider(t)
  const { db, post, view, manual } = setup(t)
  const checkout = {
    id: 'cs_test_a',
    mode: 'payment',
    livemode: false,
    status: 'open',
    amount_total: 4166,
    currency: 'usd',
    url: 'https://checkout.stripe.com/c/pay/cs_test_a',
  }
  const responses = []
  const keys = []
  t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    if (url.includes('checkout/sessions')) {
      if (body) checkout.client_reference_id = body.get('client_reference_id')
      return Response.json(checkout)
    }
    if (url.endsWith('/refunds')) {
      keys.push(headers['Idempotency-Key'])
      const response = {
        id: 're_' + keys.length,
        payment_intent: body.get('payment_intent'),
        currency: 'usd',
        amount: Number(body.get('amount')),
        metadata: {
          classwell_request: body.get('metadata[classwell_request]'),
          classwell_refund: body.get('metadata[classwell_refund]'),
        },
        status: 'pending',
      }
      responses.push(response)
      if (keys.length === 2) throw new Error('connection lost')
      return Response.json(response)
    }
    if (url.includes('/refunds?')) return Response.json({ data: responses, has_more: false })
    return Response.json(responses.find((r) => url.endsWith('/refunds/' + r.id)))
  })
  await post(admin, { ...config, card: true })
  await post(parent, {
    action: 'submit',
    method: 'card',
    feeId: 'FEE-001',
    revision: 1,
    amountMinor: 4166,
    expectedBalanceMinor: 12500,
  })
  Object.assign(checkout, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_123' })
  await webhook(db, event('checkout.session.completed', checkout.id))
  const issue = { ...refund, refundMinor: 1000 }
  await post(admin, issue)
  await assert.rejects(post(admin, issue), { status: 409 })
  assert.throws(manual, { status: 409 })
  assert.equal(view().requests[0].refundMinor, 1000)
  assert.equal(keys.length, 0)
  const submit = () => post(admin, { action: 'submitRefund', requestId: refund.requestId })
  await submit()
  assert.equal(responses[0].amount, 1000)
  assert.ok(responses[0].metadata.classwell_refund)
  responses[0].status = 'succeeded'
  responses[0].amount = 999
  await assert.rejects(submit(), { status: 409 })
  assert.equal(view().balances[0].balanceMinor, 8334)
  responses[0].amount = 1000
  await Promise.all([submit(), submit()])
  assert.equal(view().balances[0].balanceMinor, 9334)
  const second = { ...issue, amountMinor: 3166, paymentId: 'PAY-002' }
  await post(admin, second)
  await submit()
  assert.notEqual(keys[0], keys[1])
  assert.equal(view().requests[0].refundStatus, 'Pending')
  responses[1].status = 'succeeded'
  await webhook(db, event('refund.updated', responses[1].id))
  await runDue(db)
  assert.equal(view().requests[0].refundableMinor, 2166)
  assert.equal(view().requests[0].refundHistory.length, 2)
  assert.equal(view().balances[0].balanceMinor, 10334)
  assert.equal(keys.length, 2)
  assert.equal(view(admin).requests[0].refundHistory[0].reference, 're_2')
  assert.equal(db.prepare('SELECT count(*) n FROM payments WHERE voided=0').get().n, 1)
})
