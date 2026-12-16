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
  return (
    type,
    id,
    { ts = Math.floor(Date.now() / 1000), invalid = false, livemode = live, metadata } = {},
  ) => {
    const body = JSON.stringify({
      type,
      id: 'evt_abc123' + id.replace(/[^a-zA-Z0-9]/g, ''),
      livemode,
      data: { object: { id, metadata } },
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

for (const partial of [false, true])
  test(
    partial
      ? 'a signed partial refund recovers a lost response without resubmitting'
      : 'a signed full refund can settle before the submission response arrives',
    async (t) => {
      const event = provider(t)
      const { db, post, view } = setup(t)
      const checkout = {
        id: 'cs_test_race',
        mode: 'payment',
        livemode: false,
        status: 'open',
        amount_total: refund.amountMinor,
        currency: 'usd',
        url: 'https://checkout.stripe.com/c/pay/cs_test_race',
      }
      const received = Promise.withResolvers()
      const response = Promise.withResolvers()
      const gets = []
      let submits = 0
      t.mock.method(globalThis, 'fetch', async (url, { body, method }) => {
        if (url.includes('checkout/sessions')) {
          if (body) checkout.client_reference_id = body.get('client_reference_id')
          return Response.json(checkout)
        }
        if (method === 'POST') {
          submits++
          received.resolve({
            id: 're_race',
            payment_intent: body.get('payment_intent'),
            amount: Number(body.get('amount')),
            currency: 'usd',
            status: 'succeeded',
            metadata: {
              classwell_request: body.get('metadata[classwell_request]'),
              ...(partial && { classwell_refund: body.get('metadata[classwell_refund]') }),
            },
          })
          if (partial) throw Error('Lost response')
          return response.promise
        }
        if (url.includes('/refunds?')) throw Error('Lookup temporarily unavailable')
        gets.push(url)
        return Response.json(await received.promise)
      })
      await post(admin, { ...config, card: true })
      await post(parent, {
        action: 'submit',
        method: 'card',
        feeId: 'FEE-001',
        revision: 1,
        amountMinor: refund.amountMinor,
        expectedBalanceMinor: 12500,
      })
      Object.assign(checkout, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_race' })
      await webhook(db, event('checkout.session.completed', checkout.id))
      const refundMinor = partial ? 1000 : refund.amountMinor
      await post(admin, { ...refund, refundMinor })
      const submission = post(admin, { action: 'submitRefund', requestId: refund.requestId })
      if (partial) await assert.rejects(submission, { status: 502 })
      const ref = await received.promise
      const deliver = (id = ref.id, metadata = ref.metadata) =>
        webhook(db, event('refund.updated', id, { metadata }))
      assert.equal(view(admin).requests[0].refundReference, null)
      await deliver(ref.id, { ...ref.metadata, classwell_refund: 'older-operation' })
      await deliver('re_invalid/path')
      assert.deepEqual(gets, [])
      await assert.rejects(deliver('re_different'), { status: 409 })
      assert.equal(view().requests[0].refundStatus, 'Pending')
      await deliver()
      if (!partial) {
        response.resolve(Response.json({ ...ref, status: 'pending' }))
        await submission
      }
      await deliver()
      await runDue(db)
      assert.equal(submits, 1)
      assert.deepEqual(
        gets,
        ['re_different', ref.id].map((id) => 'https://api.stripe.com/v1/refunds/' + id),
      )
      assert.equal(view().balances[0].balanceMinor, 8334 + refundMinor)
      const row = view(admin).requests[0]
      if (partial)
        assert.deepEqual(
          row.refundHistory.map((item) => item.reference),
          [ref.id],
        )
      else assert.equal(row.status, 'Refunded')
    },
  )

test('Wallet credits are scoped to the payer and posted once across callbacks, return and daily reconciliation', async (t) => {
  const event = provider(t)
  const { db, post, view } = setup(t)
  const checkout = {
    id: 'cs_test_wallet123',
    mode: 'payment',
    livemode: false,
    status: 'open',
    amount_total: 4000,
    currency: 'usd',
    url: 'https://checkout.stripe.com/c/pay/cs_test_wallet123',
  }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push({ url, opts })
    if (opts.body) checkout.client_reference_id = opts.body.get('client_reference_id')
    return Response.json(checkout)
  })
  const data = { action: 'fundWallet', studentId: student.id, amountMinor: 4000, revision: 1 }
  await assert.rejects(post(parent, data), { status: 409 })
  await post(admin, { ...config, card: true })
  for (const user of [other, admin]) await assert.rejects(post(user, data), { status: 403 })
  await assert.rejects(post(student, { ...data, studentId: 'STU-002' }), { status: 403 })
  await assert.rejects(post(student, { ...data, amountMinor: 100000000 }), { status: 400 })
  assert.equal(calls.length, 0)
  await post(parent, data)
  const row = view().walletCards[0]
  assert.equal(row.checkoutUrl, checkout.url)
  assert.equal(view(admin).walletCards[0].checkoutUrl, null)
  assert.equal(view(admin).walletCards[0].returnToken, null)
  assert.equal(view(student).walletCards.length, 0)
  assert.equal(view(other).walletCards.length, 0)
  assert.equal(
    calls[0].opts.body.get('success_url'),
    'https://school.example/?walletPayment=' + row.returnToken + '#online',
  )
  assert.equal(
    calls[0].opts.body.get('line_items[0][price_data][product_data][name]'),
    'Student wallet credit',
  )
  await assert.rejects(post(parent, data), { status: 409 })
  await assert.rejects(post(admin, { ...config, revision: 1, currency: 'EUR', card: true }), { status: 409 })
  const verify = (actor) => edit(db, actor, 'PATCH', 'online', row.id, { action: 'verify' })
  await assert.rejects(verify(student), { status: 404 })
  await assert.rejects(verify(other), { status: 404 })
  assert.equal(calls.length, 1)
  const send = () => webhook(db, event('checkout.session.completed', checkout.id))
  Object.assign(checkout, {
    status: 'complete',
    payment_status: 'paid',
    amount_total: 3999,
    payment_intent: 'pi_wallet123',
  })
  await assert.rejects(send(), { status: 409 })
  const entries = () => db.prepare('SELECT * FROM wallet_entries').all()
  assert.equal(entries().length, 0)
  checkout.amount_total = 4000
  await Promise.all([send(), verify(parent), runDue(db)])
  await send()
  assert.equal(entries().length, 1)
  assert.equal(entries()[0].studentId, student.id)
  assert.equal(entries()[0].amountMinor, 4000)
  assert.equal(entries()[0].actorId, parent.id)
  assert.equal(view().walletCards[0].entryId, entries()[0].id)
  assert.equal(view().walletCards[0].returnToken, null)
  assert.equal(view().balances[0].balanceMinor, 12500)
  assert.equal(view().requests.length, 0)
  assert.equal(db.prepare('SELECT count(*) c FROM payments').get().c, 0)
  Object.assign(checkout, { id: 'cs_test_wallet456', status: 'open', payment_status: 'unpaid' })
  await post(student, data)
  checkout.status = 'expired'
  await runDue(db)
  assert.equal(view(student).walletCards[0].status, 'Expired')
  assert.equal(entries().length, 1)
})

async function combinedSetup(t) {
  const event = provider(t)
  const { db, post, view } = setup(t)
  editRecord(db, 'POST', 'students', null, { name: 'Mei', classId: 'CLS-001' })
  editRecord(db, 'PATCH', 'parents', parent.id, { studentIds: [student.id, 'STU-002'] })
  const session = db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
  editRecord(db, 'POST', 'fees', null, {
    name: 'Books',
    studentId: 'STU-002',
    sessionId: session.id,
    dueDate: session.startDate,
    amountMinor: 7000,
  })
  await post(admin, { ...config, card: true })
  const input = {
    action: 'submit',
    method: 'card',
    revision: 1,
    amountMinor: 7500,
    allocations: [
      { feeId: 'FEE-001', amountMinor: 5000, expectedBalanceMinor: 12500 },
      { feeId: 'FEE-002', amountMinor: 2500, expectedBalanceMinor: 7000 },
    ],
  }
  const sessionInfo = {
    id: 'cs_test_group',
    mode: 'payment',
    livemode: false,
    status: 'open',
    amount_total: 7500,
    currency: 'usd',
    url: 'https://checkout.stripe.com/c/pay/group',
  }
  const keys = []
  const calls = []
  const objects = new Map()
  t.mock.method(globalThis, 'fetch', async (url, { headers, body }) => {
    calls.push({ url, body })
    if (url.includes('/checkout/sessions')) {
      if (body) sessionInfo.client_reference_id = body.get('client_reference_id')
      return Response.json(sessionInfo)
    }
    if (url.endsWith('/refunds')) {
      keys.push(headers['Idempotency-Key'])
      return Response.json({
        id: 're_' + keys.length,
        amount: Number(body.get('amount')),
        currency: 'usd',
        status: 'succeeded',
        payment_intent: body.get('payment_intent'),
        metadata: { classwell_request: body.get('metadata[classwell_request]') },
      })
    }
    const path = new URL(url).pathname.slice(4)
    if (!objects.has(path)) throw Error(path)
    return Response.json(objects.get(path))
  })
  const send = () => webhook(db, event('checkout.session.completed', sessionInfo.id))
  function paid() {
    Object.assign(sessionInfo, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_group' })
  }
  return { db, post, view, event, input, send, paid, sessionInfo, keys, calls, objects }
}
test('one verified family checkout reserves two fees and refunds each allocation independently', async (t) => {
  const { db, post, view, input, send, paid, sessionInfo, keys, calls } = await combinedSetup(t)
  await assert.rejects(post(other, input), { status: 404 })
  await assert.rejects(post(student, input), { status: 403 })
  await assert.rejects(post(parent, { ...input, amountMinor: 7501 }), { status: 409 })
  await assert.rejects(
    post(parent, { ...input, allocations: [input.allocations[0], input.allocations[0]] }),
    { status: 400 },
  )
  assert.equal(calls.length, 0)
  await post(parent, input)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.get('line_items[1][price_data][unit_amount]'), '2500')
  assert.equal(view().requests.length, 2)
  assert.ok(view().balances.every((row) => row.pending))
  assert.ok(view().requests.every((row) => row.checkoutUrl === sessionInfo.url && row.checkoutTotal === 7500))
  assert.ok(view(admin).requests.every((row) => !row.checkoutUrl))
  assert.equal(view(student).requests.length, 0)
  assert.equal(view(other).requests.length, 0)
  paid()
  sessionInfo.amount_total = 7499
  await assert.rejects(send(), { status: 409 })
  assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n, 0)
  sessionInfo.amount_total = 7500
  await Promise.all([
    send(),
    runDue(db),
    edit(db, parent, 'PATCH', 'online', 'OPN-002', { action: 'verify' }),
  ])
  assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n, 2)
  assert.deepEqual(
    view().balances.map((b) => b.balanceMinor),
    [7500, 4500],
  )
  for (const r of view().requests) {
    assert.throws(
      () => editRecord(db, 'PATCH', 'payments', r.paymentId, { sessionId: r.sessionId, voided: true }),
      { status: 409 },
    )
    await post(admin, { ...refund, requestId: r.id, paymentId: r.paymentId, amountMinor: r.amountMinor })
  }
  await runDue(db)
  assert.equal(new Set(keys).size, 2)
  assert.ok(view().requests.every((row) => row.status === 'Refunded'))
  assert.deepEqual(
    view().balances.map((b) => b.balanceMinor),
    [12500, 7000],
  )
})

test('Stripe reports match only verified school balances, isolate foreign rows and require exact bank deposits', async (t) => {
  const { db, post, view, event, input, send, paid, objects } = await combinedSetup(t)
  await post(parent, input)
  paid()
  await send()
  const txn = {
    id: 'txn_grp',
    type: 'charge',
    source: { livemode: false, payment_intent: 'pi_group' },
    amount: 7500,
    fee: 300,
    net: 7200,
    currency: 'usd',
    created: 1700000000,
  }
  const list = {
    data: [txn, { ...txn, id: 'txn_other', source: { payment_intent: 'pi_foreign' } }],
    has_more: false,
  }
  objects.set('balance_transactions', list)
  const sync = { action: 'syncFees' }
  await assert.rejects(post(parent, sync), { status: 403 })
  await assert.rejects(post({ role: 'admin', id: 'OFC-001' }, sync), { status: 403 })
  await post(admin, sync)
  const reports = () => view(admin).settlement.reports
  assert.equal(reports().balances.length, 1)
  assert.equal(reports().balances[0].feeMinor, 300)
  assert.equal(view().settlement.reports, undefined)
  const p = {
    id: 'po_group',
    status: 'paid',
    automatic: true,
    currency: 'usd',
    livemode: false,
    amount: 7200,
    arrival_date: 1700000001,
  }
  objects.set('payouts/po_group', p)
  const match = {
    action: 'matchPayout',
    id: p.id,
    date: today(),
    amountMinor: 7200,
    currency: 'USD',
    reference: 'B-123',
  }
  await post(admin, { action: 'syncStripeRecord', id: p.id })
  await assert.rejects(post(admin, match), { status: 409 })
  list.data.pop()
  await webhook(db, event('payout.paid', p.id))
  assert.equal(reports().payouts[0].complete, 1)
  await assert.rejects(post(admin, { ...match, amountMinor: 7201 }), { status: 409 })
  await post(admin, match)
  await assert.rejects(post(admin, match), { status: 409 })
  assert.equal(reports().payouts[0].bankReference, match.reference)
  assert.equal(reports().balances[0].payoutId, p.id)
  assert.equal(db.prepare('SELECT sum(amountMinor) n FROM payments').get().n, 7500)
})

test('signed disputes block refunds and apply a confirmed loss only once across selected receipts', async (t) => {
  const { db, post, view, event, input, send, paid, objects, keys } = await combinedSetup(t)
  await post(parent, input)
  paid()
  await send()
  const d = {
    id: 'dp_group',
    payment_intent: 'pi_group',
    status: 'needs_response',
    amount: 3500,
    currency: 'usd',
    livemode: false,
    reason: 'fraudulent',
    evidence_details: { due_by: 1700000000 },
  }
  objects.set('disputes/' + d.id, d)
  await webhook(db, event('charge.dispute.created', d.id))
  assert.equal(view().requests[0].disputeStatus, d.status)
  await assert.rejects(post(admin, { ...refund, amountMinor: 5000 }), { status: 409 })
  const loss = {
    action: 'postChargeback',
    id: d.id,
    confirm: true,
    note: 'Reviewed',
    amountMinor: 3500,
    allocations: [
      { id: 'OPN-001', paymentId: 'PAY-001', amountMinor: 1000 },
      { id: 'OPN-002', paymentId: 'PAY-002', amountMinor: 2500 },
    ],
  }
  await assert.rejects(post(admin, loss), { status: 409 })
  d.status = 'lost'
  await post(admin, { action: 'syncStripeRecord', id: d.id })
  await assert.rejects(post(parent, loss), { status: 403 })
  await assert.rejects(post(admin, { ...loss, allocations: loss.allocations.slice(0, 1) }), { status: 409 })
  await post(admin, loss)
  await assert.rejects(post(admin, loss), { status: 409 })
  assert.equal(view().requests.find((r) => r.id === 'OPN-002').status, 'Chargeback')
  assert.equal(view().requests.find((r) => r.id === 'OPN-001').refundableMinor, 4000)
  assert.deepEqual(
    view().balances.map((b) => b.balanceMinor),
    [8500, 7000],
  )
  assert.equal(keys.length, 0)
})

test('authorized temporary installment declines retry on the same intent after two and five days, never on event replay', async (t) => {
  const event = provider(t)
  const { db, post, view, plan } = setup(t)
  await post(admin, { ...config, card: true })
  const day = today()
  db.prepare(
    `INSERT INTO installment_plans(id,feeId,payerId,currency,totalMinor,cycles,starts,due,created,status,simulated,customer,method,intent)
    VALUES('plan','FEE-001',?,'USD',12500,2,?,?,?,'Active',0,'cus_1','pm_1','pi_plan')`,
  ).run(parent.id, day, day, day)
  db.prepare("INSERT INTO installment_retries(planId) VALUES('plan')").run()
  const pi = {
    id: 'pi_plan',
    status: 'requires_confirmation',
    livemode: false,
    currency: 'usd',
    amount: 6250,
    customer: 'cus_1',
    payment_method: 'pm_1',
    metadata: { classwell_plan: 'plan', cycle: '1' },
  }
  const keys = []
  t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    if (url.endsWith('/confirm')) {
      keys.push(headers['Idempotency-Key'])
      if (keys.length > 1) assert.equal(body.get('payment_method'), 'pm_1')
      if (keys.length === 3)
        Object.assign(pi, { status: 'succeeded', payment_method: 'pm_1', amount_received: 6250 })
      else
        Object.assign(pi, {
          status: 'requires_payment_method',
          payment_method: null,
          last_payment_error: {
            payment_method: { id: 'pm_1' },
            decline_code: 'insufficient_funds',
            charge: 'ch_' + keys.length,
          },
        })
    }
    return Response.json(pi)
  })
  const daysAhead = (n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10)
  for (const [i, delay] of [2, 5].entries()) {
    await runDue(db)
    assert.equal(plan().nextAttempt, daysAhead(delay))
    await webhook(db, event('payment_intent.payment_failed', pi.id))
    await runDue(db)
    assert.equal(keys.length, i + 1)
    assert.equal(view().requests.length, 0)
    db.prepare('UPDATE installment_retries SET nextAttempt=?').run(day)
  }
  await runDue(db)
  assert.equal(new Set(keys).size, 3)
  assert.equal(plan().completed, 1)
  assert.equal(plan().nextAttempt, null)
  assert.equal(view().requests[0].amountMinor, 6250)
})

test('Closing a combined checkout releases every fee, and a removed family link hides the shared URL', async (t) => {
  const { db, post, view, input, sessionInfo } = await combinedSetup(t)
  await post(parent, input)
  editRecord(db, 'PATCH', 'parents', parent.id, { studentIds: [student.id] })
  assert.equal(view().requests.length, 1)
  assert.equal(view().requests[0].checkoutUrl, null)
  await assert.rejects(edit(db, parent, 'PATCH', 'online', 'OPN-001', { action: 'verify' }), { status: 404 })
  Object.assign(sessionInfo, { status: 'expired', payment_status: 'unpaid' })
  await runDue(db)
  assert.ok(view(admin).balances.every((b) => !b.pending))
  assert.ok(view(admin).requests.every((r) => r.status === 'Expired'))
  assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n, 0)
})

test('event setup is additive, scoped to the configured school and requires a full administrator', async (t) => {
  const { post } = setup(t)
  provider(t)
  const input = { action: 'syncEvents', confirm: true }
  let writes = 0
  const endpoint = {
    id: 'we_01',
    url: 'https://school.example/api/stripehook',
    status: 'enabled',
    livemode: false,
    enabled_events: ['customer.updated'],
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!init.body)
      return Response.json({ data: [{ ...endpoint, url: 'https://other.example/api/stripehook' }, endpoint] })
    assert.equal(url, 'https://api.stripe.com/v1/webhook_endpoints/we_01')
    writes++
    endpoint.enabled_events = [...init.body.values()]
    return Response.json(endpoint)
  })
  await assert.rejects(post(parent, input), { status: 403 })
  await assert.rejects(post(admin, { action: 'syncEvents' }), { status: 400 })
  await post(admin, input)
  await post(admin, input)
  assert.equal(writes, 1)
  assert.equal(endpoint.enabled_events.length, 20)
  assert.ok(endpoint.enabled_events.includes('customer.updated'))
  endpoint.livemode = true
  await assert.rejects(post(admin, input), { status: 409 })
})
