import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { prepare } from './assistant-actions.mjs'
import { plan } from './assistant-billing.mjs'
import { ask } from './assistant.mjs'
import { openDatabase } from './database.mjs'
import { edit as editOnline } from './online.mjs'
import { editRecord } from './records.mjs'

const now = new Date('2026-03-10T10:00:00Z')
const admin = { id: 'ADM-001', role: 'admin' }
const parent = { id: 'PAR-001', role: 'parent' }
const student = { id: 'STU-001', role: 'student' }
const studentId = student.id
const feeId = 'FEE-001'
const sessionId = 'ACY-001'
const date = '2026-03-10'
const receipt = { studentId, feeId, date, amount: '1.15' }
const transfer = { feeId, amount: '10.01', reference: 'TX-1234' }
const formValues = (result) => Object.fromEntries(result.fields.map((f) => [f.name, f.value]))
const changes = (db) => db.prepare('SELECT total_changes() AS n').get().n

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec(`
    UPDATE academic_sessions SET name='Spring',startDate='2026-01-01',endDate='2026-06-30';
    INSERT INTO academic_sessions VALUES ('ACY-002','Autumn','2025-09-01','2025-12-31',0);
    INSERT INTO users (id,role,name) VALUES
      ('STU-001','student','Ari'),('STU-002','student','Bea'),('STU-003','student','Cal'),
      ('PAR-001','parent','Parent'),('TCH-001','teacher','Teacher'),('OFC-001','admin','Delegate');
    INSERT INTO parent_students VALUES ('PAR-001','STU-001'),('PAR-001','STU-002');
    INSERT INTO fees VALUES
      ('FEE-001','ACY-001','STU-001','Tuition','2026-03-01',120000),
      ('FEE-002','ACY-002','STU-001','Tuition','2025-11-01',1545),
      ('FEE-003','ACY-001','STU-002','Library','2026-03-01',5000),
      ('FEE-004','ACY-001','STU-003','Transport','2026-03-01',5000);
    INSERT INTO online_settings VALUES (1,'PKR','School account',1,0,3);
  `)
  const add = (kind, values) => editRecord(db, 'POST', kind, null, { sessionId, feeId, date, ...values })
  add('adjustments', { type: 'discount', amountMinor: 5000, reason: 'Private' })
  add('adjustments', { type: 'fine', amountMinor: 50, reason: 'Private' })
  add('payments', { amountMinor: 10025, reference: 'Private' })
  add('payments', { amountMinor: 15000 })
  editRecord(db, 'PATCH', 'payments', 'PAY-002', { sessionId, voided: true })
  const collect = (values = {}, question = '') =>
    plan({ db, kind: 'payment', user: admin, values, question, now })
  const submit = (values = {}, user = parent, child = studentId) =>
    plan({ db, kind: 'transfer', user, values, studentId: child, now })
  return { db, add, collect, submit }
}

test('manual forms select exact fees and sessions, preserve cents, and only preview a payment', (t) => {
  const { db, collect } = setup(t)
  const before = changes(db)
  assert.equal(collect().fields[0].refresh, true)
  const ambiguous = collect({}, 'Collect full payment for Ari tuition')
  assert.equal(ambiguous.change, undefined)
  assert.equal(formValues(ambiguous).feeId, '')
  const charge = ambiguous.fields.find((f) => f.name === 'feeId')
  assert.ok(charge.options.some((o) => /Spring.*PKR 1,050\.25/.test(o.label)))
  assert.ok(charge.options.some((o) => /Autumn.*PKR 15\.45/.test(o.label)))
  const draft = collect({}, 'Collect PKR 1,000.15 from Ari for current session tuition yesterday ref R-345')
  assert.deepEqual(formValues(draft), {
    studentId,
    feeId,
    amount: '1000.15',
    date: '2026-03-09',
    reference: 'R-345',
  })
  assert.deepEqual(collect(formValues(draft)).change, draft.change)
  assert.deepEqual(draft.change.data, {
    sessionId,
    feeId,
    date: '2026-03-09',
    amountMinor: 100015,
    reference: 'R-345',
  })
  assert.equal(draft.change.path, 'payments')
  assert.equal(draft.change.method, 'POST')
  assert.equal(Object.fromEntries(draft.change.rows)['Balance after payment'], 'PKR 50.10')
  assert.match(draft.change.warning, /already received/)
  const historical = collect({}, 'Record full payment of tuition for Ari last session')
  assert.deepEqual(historical.change.data, {
    sessionId: 'ACY-002',
    feeId: 'FEE-002',
    amountMinor: 1545,
    date,
    reference: '',
  })
  assert.deepEqual(collect({}, 'Record FEE-002 in full').change, historical.change)
  assert.equal(collect({}, 'Collect fees 1.15 for FEE-001.').change.data.amountMinor, 115)
  assert.equal(changes(db), before)
  const { path, method, data } = historical.change
  editRecord(db, method, path, null, data)
  assert.equal(collect(formValues(historical)).change, undefined)
})

test('validation rejects invalid or ambiguous amounts, dates, mismatched students and stale receipts', (t) => {
  const { db, add, collect } = setup(t)
  for (const amount of ['', '0', '-1', '1.001', '100e1', '1,000.55', '1050.26', '1000000000']) {
    assert.equal(collect({ ...receipt, amount }).change, undefined)
  }
  for (const invalid of [
    { date: '2026-02-29' },
    { reference: 'a'.repeat(121) },
    { studentId: 'STU-002' },
    { feeId: 'FEE-004' },
  ])
    assert.equal(collect({ ...receipt, ...invalid }).change, undefined)
  for (const question of [
    'Record 20 or collect 30 for FEE-001',
    'Record 10.245 for FEE-001',
    'Record 1,000.60 for FEE-001 and FEE-002',
    'Record payment for FEE-001 for 2026-02-28 ref 200',
    'Record 10 for Ari FEE-999',
  ])
    assert.equal(collect({}, question).change, undefined)
  assert.equal(collect({ ...receipt, amount: '.01' }).change.data.amountMinor, 1)
  const original = collect(receipt).change
  assert.equal(original.data.amountMinor, 115)
  const auth = { current: admin, tokenHash: 'billing-test-session' }
  const review = () => prepare(db, auth, { kind: 'payment', stage: 'review', values: receipt }).review
  const confirm = (token) => prepare(db, auth, { kind: 'payment', stage: 'confirm', values: receipt, token })
  const previous = review()
  assert.deepEqual(previous.rows, original.rows)
  assert.ok(!Object.hasOwn(previous, 'guard'))
  add('payments', { amountMinor: 10025 })
  assert.notDeepEqual(original.guard, collect(receipt).change.guard)
  editRecord(db, 'PATCH', 'payments', 'PAY-001', { sessionId, voided: true })
  const replaced = collect(receipt).change
  assert.deepEqual(replaced.rows, original.rows)
  assert.notDeepEqual(replaced.guard, original.guard)
  assert.throws(() => confirm(previous.token), { status: 409 })
  assert.deepEqual(confirm(review().token).data, original.data)
})

test('card requests link to Online payments locally, scoped to the student or selected child', async (t) => {
  const { db } = setup(t)
  t.mock.property(process, 'env', {
    GEMINI_API_KEY: 'mock',
    SCHOOL_URL: 'https://school.example',
    STRIPE_SECRET_KEY: 'sk_live_' + randomBytes(12).toString('hex'),
  })
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider call'))
  db.exec('UPDATE online_settings SET card=1, transfer=0')
  const before = changes(db)
  const query = (user, question, child) => ask(db, user, { mode: 'gemini', question, studentId: child })
  const reply = await query(student, 'Pay my fees with a debit card')
  assert.equal(reply.mode, 'school')
  assert.equal(reply.action, undefined)
  assert.equal(reply.cards[0].page, 'online')
  assert.match(reply.cards[0].summary, /continue to Stripe/)
  assert.equal(reply.cards[0].items.length, 2)
  assert.match(reply.cards[0].items.join(' '), /PKR 1,050\.25/)
  assert.doesNotMatch(JSON.stringify(reply), /Library|Transport|Private/)
  const linked = await query(parent, 'How can I pay fee-002 via Stripe?', studentId)
  assert.equal(linked.cards[0].page, 'online')
  assert.equal(linked.cards[0].items.length, 1)
  assert.match(linked.cards[0].items[0], /FEE-002.*Autumn.*PKR 15\.45/)
  for (const id of ['FEE-003', 'FEE-004', 'FEE-999']) {
    const hidden = await query(parent, 'Pay ' + id + ' by card', studentId)
    assert.deepEqual(hidden.cards[0].items, [])
    assert.doesNotMatch(JSON.stringify(hidden), /Library|Transport|Private/)
  }
  await assert.rejects(query(parent, 'Pay fees by card', 'STU-003'), { status: 403 })
  await assert.rejects(query(student, 'Pay fees by card', 'STU-002'), { status: 403 })
  assert.equal(changes(db), before)
  db.exec('UPDATE online_settings SET card=0, transfer=1')
  const off = await query(parent, 'Make a card payment', studentId)
  assert.match(off.cards[0].summary, /Stripe is unavailable/)
  const bank = await query(parent, 'Submit a bank transfer for tuition', studentId)
  assert.equal(bank.action.kind, 'transfer')
  await editOnline(db, student, 'POST', 'online', null, {
    action: 'submit',
    method: 'transfer',
    revision: 3,
    feeId,
    amountMinor: 1001,
    reference: transfer.reference,
  })
  const pending = await query(parent, 'Pay FEE-001 by card', studentId)
  assert.match(pending.cards[0].summary, /already pending/)
  assert.ok(!JSON.stringify(pending).includes(transfer.reference))
  assert.equal(fetch.mock.callCount(), 0)
})

test('transfer reviews stay scoped to the selected family member and never start a checkout', async (t) => {
  const { db, submit, collect } = setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('No external payment service'))
  const before = changes(db)
  assert.equal(submit({ ...transfer, method: 'card' }).change, undefined)
  assert.equal(submit({ ...transfer, revision: '4' }).change, undefined)
  assert.equal(submit({ ...transfer, reference: '' }).change, undefined)
  assert.equal(submit({ ...transfer, reference: 'a'.repeat(71) }).change, undefined)
  for (const user of [student, parent]) {
    for (const feeId of ['FEE-003', 'FEE-004', 'FEE-999'])
      assert.equal(submit({ ...transfer, feeId }, user).change, undefined)
    assert.doesNotMatch(JSON.stringify(submit(transfer, user)), /Bea|Cal|Library|Transport|Private/)
  }
  const { change } = submit(transfer)
  assert.equal(change.path, 'online')
  assert.equal(change.method, 'POST')
  assert.deepEqual(change.data, {
    action: 'submit',
    method: 'transfer',
    revision: 3,
    feeId,
    amountMinor: 1001,
    reference: transfer.reference,
  })
  assert.match(change.warning, /school review.*No money moves/)
  assert.deepEqual(submit(transfer, student).change, change)
  assert.equal(changes(db), before)
  await editOnline(db, parent, change.method, change.path, null, change.data)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(db.prepare('SELECT status FROM online_requests').get().status, 'Pending')
  assert.equal(db.prepare('SELECT count(*) AS n FROM payments').get().n, 2)
  assert.equal(submit(transfer, student).change, undefined)
  assert.match(collect(receipt).change.warning, /awaits review/)
  const duplicate = submit({ ...transfer, feeId: 'FEE-002', reference: 'tx-1234' })
  assert.equal(duplicate.change, undefined)
  assert.match(duplicate.hint, /already/)
  db.exec("UPDATE online_requests SET method='card'")
  assert.equal(collect(receipt).change, undefined)
})

test('live roles, family links and school settings control every billing review', (t) => {
  const { db, submit } = setup(t)
  for (const user of [
    student,
    parent,
    { role: 'admin', id: 'OFC-001' },
    { role: 'admin', id: studentId },
    { role: 'teacher', id: 'TCH-001' },
  ])
    assert.throws(() => plan({ db, user, kind: 'payment', values: receipt }), { status: 403 })
  for (const user of [admin, { role: 'parent', id: studentId }, { role: 'teacher', id: 'TCH-001' }])
    assert.throws(() => submit(transfer, user), { status: 403 })
  assert.throws(() => submit(transfer, student, 'STU-002'), { status: 403 })
  assert.throws(() => submit(transfer, parent, 'STU-003'), { status: 403 })
  db.exec("DELETE FROM parent_students WHERE studentId='STU-001'")
  assert.throws(() => submit(transfer), { status: 403 })
  db.exec('UPDATE online_settings SET transfer=0')
  assert.equal(submit(transfer, student).change, undefined)
})
