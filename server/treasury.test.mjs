import assert from 'node:assert/strict'
import { randomBytes, createHmac } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit as expense } from './spending.mjs'
import { edit, read, runDue } from './treasury.mjs'

function school(t, demo = false) {
  const bootstrap = Object.fromEntries(
    ['admin', 'teacher', 'parent', 'student'].map((role) => [role, '0'.repeat(32) + ':' + '0'.repeat(128)]),
  )
  const db = openDatabase({
    dbPath: ':memory:',
    demo,
    bootstrap,
    admin: { email: 'treasury@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (kind, body) => editRecord(db, 'POST', kind, null, body)
  if (!demo) {
    for (const name of ['Dara', 'Will']) {
      add('teachers', { name })
      add('students', { name })
    }
    add('parents', { name: 'Parent' })
  }
  const user = (role, idx = 0) =>
    db.prepare('SELECT id,role FROM users WHERE role=? ORDER BY id').all(role)[idx]
  const admin = user('admin')
  const state = () => readState(db, demo, admin.id)
  const session = state().academicSessions.find((s) => s.active)
  const sessionId = session.id
  const month = session.startDate.slice(0, 7)
  const record = (kind, action, id, body) => edit(db, admin, action, kind, id, { sessionId, ...body })
  const payouts = () => read(db, admin).treasury.payouts
  const pay = (idx = 0) => {
    const teacherId = user('teacher', idx).id
    add('payroll', {
      sessionId,
      month,
      teacherId,
      baseMinor: 10100,
      allowancesMinor: 500,
      deductionsMinor: 130,
    })
    const s = state().payroll.find((s) => s.teacherId === teacherId)
    return { teacherId, id: s.id, revision: s.revision, amountMinor: s.netMinor }
  }
  const schedule = (records, overrides = {}) =>
    record('transferspay', 'POST', null, {
      action: 'schedule',
      confirmed: true,
      mode: payouts().mode,
      due: payouts().today,
      currency: state().online.currency,
      records,
      ...overrides,
    })
  return { db, user, add, admin, state, session, sessionId, record, payouts, pay, schedule }
}

test('session budgets track ledger postings, pending requests and salaries independently of planned amounts', async (t) => {
  const { db, state, session, sessionId, admin, add, pay, record } = school(t)
  const day = session.startDate
  const plan = { type: 'expense', category: 'Printing', amountMinor: 2011, notes: 'Supplies' }
  const change = (method, id, data) => record('budgets', method, id, data)
  for (const field of [{ type: 'unknown' }, { category: '  ' }, { amountMinor: 0 }, { amountMinor: 1.4 }])
    await assert.rejects(change('POST', null, { ...plan, ...field }), { status: 400 })
  await change('POST', null, plan)
  const line = state().treasury.budgets[0]
  await assert.rejects(change('POST', null, { ...plan, category: ' PRINTING ' }), { status: 409 })
  await change('POST', null, { ...plan, type: 'income' })
  add('academics', { name: 'Second session', startDate: day, endDate: session.endDate })
  const other = state().academicSessions.find((s) => s.id !== sessionId)
  await change('POST', null, { ...plan, sessionId: other.id })
  assert.equal(state().treasury.budgets.length, 3)
  const posted = {
    type: 'expense',
    category: 'printing',
    name: 'Paper',
    date: day,
    sessionId,
    amountMinor: 801,
  }
  add('transactions', posted)
  add('transactions', { ...posted, sessionId: other.id, amountMinor: 900 })
  expense(db, admin, 'POST', 'expenses', null, { ...posted, name: 'Ink', amountMinor: 733 })
  pay()
  const actuals = () => state().treasury.actuals
  const current = () =>
    actuals().find((r) => r.category.toLowerCase() === 'printing' && r.sessionId === sessionId)
  assert.equal(current().actualMinor, 801)
  assert.equal(current().plannedMinor, 733)
  assert.equal(actuals().find((r) => r.category === 'Salaries').plannedMinor, 10470)
  assert.equal(actuals().find((r) => r.sessionId === other.id).actualMinor, 900)
  await change('PATCH', line.id, { ...line, amountMinor: 1550 })
  await assert.rejects(change('DELETE', line.id, line), { status: 409 })
  await change('DELETE', line.id, { ...line, revision: 2 })
  assert.equal(current().actualMinor, 801)
})

test('wallet scope excludes parents, teachers and delegated accounts and prevents duplicate deposits or overdrafts', async (t) => {
  const { db, user, admin, state } = school(t)
  const student = user('student'),
    other = user('student', 1)
  const deposit = {
    studentId: student.id,
    action: 'deposit',
    amountMinor: 5000,
    reference: 'A-1',
    confirmed: true,
    latest: null,
  }
  const modify = (actor, data) => edit(db, actor, 'POST', 'wallets', null, { ...deposit, ...data })
  for (const actor of [user('parent'), user('teacher'), { id: 'OFC-001', role: 'admin' }]) {
    assert.deepEqual(read(db, actor), {})
    await assert.rejects(modify(actor), { status: 403 })
  }
  await assert.rejects(modify(student), { status: 403 })
  await assert.rejects(modify(other, { action: 'payment' }), { status: 403 })
  await assert.rejects(modify(admin, { confirmed: false }), { status: 400 })
  await modify(admin)
  assert.equal(read(db, other).treasury.entries.length, 0)
  assert.deepEqual(Object.keys(read(db, student).treasury), ['entries'])
  assert.equal(state().treasury.actuals.length, 0)
  const latest = read(db, student).treasury.entries[0].id
  await assert.rejects(modify(admin), { status: 409 })
  await assert.rejects(modify(admin, { latest, reference: 'a-1' }), { status: 409 })
  await assert.rejects(modify(admin, { action: 'return', amountMinor: 5001, reference: 'A-2', latest }), {
    status: 409,
  })
  await modify(admin, { action: 'return', reference: 'A-2', latest })
  assert.equal(
    read(db, student).treasury.entries.reduce((sum, row) => sum + row.amountMinor, 0),
    0,
  )
  await assert.rejects(edit(db, student, 'POST', 'budgets', null, {}), { status: 403 })
  await assert.rejects(edit(db, student, 'POST', 'transferspay', null, { confirmed: true, action: 'run' }), {
    status: 403,
  })
  assert.throws(() => editRecord(db, 'DELETE', 'students', student.id, {}), { status: 409 })
})

test('wallet settles the discounted balance once, respects checkout reservations and credits a voided receipt', async (t) => {
  const { db, user, add, admin, session, sessionId, state } = school(t)
  const student = user('student'),
    studentId = student.id
  const amountMinor = 1299
  add('fees', { name: 'Materials', sessionId, amountMinor, studentId, dueDate: session.startDate })
  const feeId = state().fees[0].id
  add('adjustments', {
    sessionId,
    feeId,
    type: 'discount',
    amountMinor: 299,
    date: session.startDate,
    reason: 'Sibling',
  })
  const send = (actor, data) =>
    edit(db, actor, 'POST', 'wallets', null, {
      studentId,
      sessionId,
      amountMinor,
      confirmed: true,
      latest: null,
      ...data,
    })
  await send(admin, { action: 'deposit', reference: 'DEP-01' })
  const latest = () => state().treasury.entries[0].id
  const pay = { action: 'payment', feeId, amountMinor: 300, balanceMinor: 1000, latest: latest() }
  db.prepare(
    "INSERT INTO online_requests(id,feeId,payerId,method,currency,amountMinor,reference,createdAt,status) VALUES ('O-1',?,?,'transfer','USD',1000,'T-1',?,'Pending')",
  ).run(feeId, studentId, new Date().toISOString())
  await assert.rejects(send(student, pay), { status: 409 })
  db.exec("UPDATE online_requests SET status='Declined'")
  await assert.rejects(send(student, { ...pay, amountMinor: 1001 }), { status: 409 })
  await assert.rejects(send(student, { ...pay, balanceMinor: 1299 }), { status: 409 })
  await send(student, pay)
  await assert.rejects(send(student, pay), { status: 409 })
  assert.equal(state().online.balances[0].balanceMinor, 700)
  await send(student, { ...pay, amountMinor: 700, balanceMinor: 700, latest: latest() })
  assert.equal(state().online.balances.length, 0)
  const treasury = () => state().treasury
  assert.equal(treasury().actuals[0].actualMinor, 1000)
  const paymentId = treasury().entries[0].paymentId
  const payments = state().fees[0].payments
  assert.equal(payments.length, 2)
  assert.equal(payments.find((p) => p.id === paymentId).reference, 'Wallet · ' + latest())
  const voidPayment = () => editRecord(db, 'PATCH', 'payments', paymentId, { sessionId, voided: true })
  voidPayment()
  assert.throws(voidPayment, { status: 409 })
  assert.equal(treasury().actuals[0].actualMinor, 300)
  assert.equal(treasury().entries[0].kind, 'reversal')
  assert.equal(treasury().entries[0].amountMinor, 700)
  assert.equal(
    treasury().entries.reduce((total, e) => total + e.amountMinor, 0),
    999,
  )
  assert.equal(state().online.balances[0].balanceMinor, 700)
})

test('authorized demo transfer batches reserve payslips atomically, allow cancellation and process due jobs once', async (t) => {
  const { db, pay, payouts, sessionId, state, record, schedule } = school(t, true)
  const one = pay(),
    two = pay(1)
  await assert.rejects(schedule([one], { confirmed: false }), { status: 400 })
  await assert.rejects(schedule([one, { ...two, amountMinor: 3 }]), { status: 409 })
  await assert.rejects(schedule([one, one]), { status: 409 })
  assert.equal(payouts().items.length, 0)
  await schedule([one, two])
  const second = payouts().items.find((p) => p.slipId === two.id)
  await assert.rejects(schedule([two]), { status: 409 })
  const remove = () => editRecord(db, 'DELETE', 'payroll', two.id, { sessionId, revision: two.revision })
  assert.throws(remove, { status: 409 })
  await record('transferspay', 'PATCH', second.id, { action: 'cancel' })
  await schedule([two], { due: '2099-05-12' })
  const blocked = () => {
    throw new Error('Network disabled')
  }
  await Promise.all([runDue(db, blocked), runDue(db, blocked)])
  assert.equal(payouts().items.find((p) => p.slipId === one.id).status, 'Paid')
  assert.equal(state().payroll.find((s) => s.id === one.id).status, 'paid')
  assert.equal(state().payroll.find((s) => s.id === two.id).status, 'pending')
  const own = readState(db, true, one.teacherId).myStaff.slips
  assert.equal(own.length, 1)
  assert.equal(own[0].paymentSource, 'simulated')
  assert.equal(readState(db, true, two.teacherId).myStaff.slips[0].paymentSource, undefined)
  const salary = state().treasury.actuals.find((r) => r.category === 'Salaries')
  assert.equal(salary.actualMinor, 10470)
  assert.equal(salary.plannedMinor, 10470)
  assert.equal(
    db.prepare("SELECT count(*) n FROM audit_events WHERE resource='transferspay' AND outcome='Paid'").get()
      .n,
    1,
  )
  await assert.rejects(schedule([one]), { status: 409 })
})

test('live transfers require configuration, verify the provider response and retry uncertain outcomes with one idempotency key', async (t) => {
  const { db, pay, payouts, schedule, state, sessionId } = school(t)
  const slip = pay()
  assert.equal(payouts().mode, 'Disabled')
  await assert.rejects(schedule([slip]), { status: 409 })
  const config = {
    PAYROLL_TRANSFERS_ENABLED: 'true',
    PAYROLL_TRANSFER_URL: 'https://payroll.example.test/pay',
    PAYROLL_TRANSFER_SECRET: randomBytes(32).toString('hex'),
    PAYROLL_TRANSFER_DESTINATIONS: JSON.stringify({ [slip.teacherId]: 'acct_teacher' }),
  }
  for (const [k, v] of Object.entries(config)) {
    const prev = process.env[k]
    process.env[k] = v
    t.after(() => {
      if (prev == null) delete process.env[k]
      else process.env[k] = prev
    })
  }
  db.prepare("INSERT INTO online_settings VALUES(1,'USD','',0,0,1)").run()
  assert.equal(payouts().mode, 'Live')
  assert.ok(!JSON.stringify(payouts()).includes('acct_teacher'))
  await schedule([slip])
  let attempts = []
  const stub = async (url, { headers, body }) => {
    attempts.push({ headers, body, url })
    return {
      ok: true,
      json: async () => ({
        ...JSON.parse(body),
        reference: 'provider_001',
        status: 'paid',
        currency: attempts.length === 1 ? 'EUR' : 'USD',
      }),
    }
  }
  await runDue(db, stub)
  assert.equal(payouts().items[0].status, 'Review')
  assert.throws(
    () =>
      editRecord(db, 'PATCH', 'payroll', slip.id, {
        sessionId,
        revision: slip.revision,
        status: 'paid',
        paidOn: payouts().today,
      }),
    { status: 409 },
  )
  process.env.PAYROLL_TRANSFER_DESTINATIONS = JSON.stringify({ [slip.teacherId]: 'different_account' })
  await runDue(db, stub)
  assert.equal(attempts.length, 1)
  process.env.PAYROLL_TRANSFER_DESTINATIONS = config.PAYROLL_TRANSFER_DESTINATIONS
  await runDue(db, stub)
  await runDue(db, stub)
  assert.equal(attempts.length, 2)
  const { headers, body, url } = attempts[0]
  const payload = JSON.parse(body)
  assert.equal(url, config.PAYROLL_TRANSFER_URL)
  assert.equal(payload.recipient, 'acct_teacher')
  assert.equal(payload.amountMinor, 10470)
  assert.equal(payload.requestKey, headers['Idempotency-Key'])
  assert.equal(
    headers['X-Payroll-Signature'],
    createHmac('sha256', config.PAYROLL_TRANSFER_SECRET)
      .update(headers['X-Payroll-Time'] + '.' + body)
      .digest('hex'),
  )
  assert.equal(attempts[1].headers['Idempotency-Key'], payload.requestKey)
  assert.equal(state().payroll[0].reference, 'provider_001')
  assert.equal(payouts().items[0].status, 'Paid')
})
