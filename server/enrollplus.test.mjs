import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as enroll } from './enrollment.mjs'
import { edit as workbook } from './workbooks.mjs'
import { edit as control } from './control.mjs'
import { edit as registry, applyPublic, publicSite } from './registry.mjs'
import { edit } from './extensions.mjs'
import { daily } from './enrollplus.mjs'
import { track } from './intake.mjs'
import { verifyApplication } from './application-fees.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const password = () => randomBytes(3).toString('hex')
const today = new Date().toISOString().slice(0, 10)
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'school@example.test', password: password() },
  })
  t.after(() => db.close())
  const add = (kind, values) => editRecord(db, 'POST', kind, null, values)
  const state = (user = admin) => readState(db, false, user.id)
  const sessionId = state().academicSessions[0].id
  const save = (action, values, user = admin) => edit(db, user, { page: 'enrollplus', action, ...values })
  for (const name of ['A', 'B', 'C']) add('classes', { name })
  return { db, add, state, save, sessionId }
}

test('edit workbooks bind directory and version, protect credentials and roll back stale or invalid rows', (t) => {
  const { db, add, state } = setup(t)
  const classId = 'CLS-001'
  for (const name of ['Ava', 'Max']) add('students', { name, classId })
  const patch = (rows) =>
    workbook(db, admin, 'POST', 'workbooks', null, { kind: 'students', action: 'update', rows })
  const rows = state().students.map(({ id, name, email }, i) => ({
    id,
    name: name + ' Doe',
    email,
    classId: 'CLS-002',
    row: i + 2,
    version: createHash('sha256')
      .update(JSON.stringify([id, name, email, [classId]]))
      .digest('hex'),
  }))
  assert.throws(() => patch([rows[0], { ...rows[1], password: 'unsafe' }]), /Row 3/)
  assert.throws(() => patch([rows[0], { ...rows[1], version: 'stale' }]), /Record changed/)
  assert.throws(() => patch([rows[0], { ...rows[0], row: 3 }]), /Duplicate ID/)
  assert.equal(state().students[0].classId, classId)
  patch(rows)
  assert.equal(state().students[0].classId, 'CLS-002')
  assert.equal(state().students[1].name, 'Max Doe')
  assert.throws(() => patch(rows), /Record changed/)
})

test('waiting list order, reserved seats, public responses and expiry protect the roster', async (t) => {
  const { db, add, state, save, sessionId } = setup(t)
  const classId = 'CLS-001'
  await save('capacity', { classId, capacity: 1, alert: 1, revision: 0 })
  for (const name of ['Ava', 'Max'])
    enroll(db, admin, 'POST', 'admissions', null, { name, classId, sessionId, phone: '123456' })
  const first = 'APP-001',
    second = 'APP-002'
  db.prepare("INSERT INTO web_applications VALUES (?,'WEB-ABC','guardian@example.test')").run(first)
  const query = { receipt: 'WEB-ABC', phone: '123456' }
  for (const admissionId of [first, second]) await save('wait', { admissionId, revision: 1 })
  assert.equal(track(db, query).offer.position, 1)
  await assert.rejects(save('offer', { admissionId: second, revision: 2, expires: today }), /first applicant/)
  await save('offer', { admissionId: first, revision: 2, expires: today })
  assert.throws(() => add('students', { name: 'Another', classId }), /seats/)
  assert.throws(() => track(db, { ...query, action: 'accept', revision: 3, expires: today, phone: '00' }), {
    status: 404,
  })
  db.prepare("UPDATE admission_queue SET expires='2000-01-01' WHERE admissionId=?").run(first)
  assert.equal(track(db, query).offer.stage, 'Expired')
  assert.equal(state().extras.enrollplus.classes[0].seats, 1)
  assert.throws(() => track(db, { ...query, action: 'accept', revision: 3, expires: today }), { status: 409 })
  await save('release', { admissionId: second, revision: 2 })
  await save('wait', { admissionId: first, revision: 3 })
  await save('offer', { admissionId: first, revision: 4, expires: today })
  assert.equal(track(db, { ...query, action: 'accept', revision: 5, expires: today }).offer.stage, 'Accepted')
  enroll(db, admin, 'PATCH', 'admissions', first, { action: 'enroll', revision: 6 })
  const c = state().extras.enrollplus.classes[0]
  assert.equal(c.held, 0)
  assert.equal(c.enrolled, 1)
  assert.throws(() => add('students', { name: 'Another', classId }), /seats/)
})

test('scheduled promotions are atomic, retain history, assign rolls automatically and enforce current branch access', async (t) => {
  const { db, add, state, save, sessionId } = setup(t)
  const fromClassId = 'CLS-001',
    toClassId = 'CLS-002'
  registry(db, admin, 'POST', 'branches', null, {
    name: 'Main',
    classIds: [fromClassId, toClassId],
    teacherIds: [],
  })
  control(db, admin, 'POST', 'officers', null, {
    name: 'Manager',
    email: 'manager@example.test',
    roleId: 'preset:branch-manager',
    enabled: true,
    password: password(),
    branchId: 'BRN-001',
  })
  const manager = { id: 'OFC-001', role: 'admin' }
  for (const name of ['Lin', 'Tim']) add('students', { name, classId: fromClassId })
  add('students', { name: 'Other', classId: 'CLS-003' })
  const view = state(manager).extras.enrollplus
  assert.equal(view.classes.length, 2)
  assert.doesNotMatch(JSON.stringify(view), /Other|CLS-003|STU-003/)
  await assert.rejects(
    save('capacity', { classId: 'CLS-003', capacity: 1, alert: 1, revision: 0 }, manager),
    { status: 403 },
  )
  await save('capacity', { classId: toClassId, capacity: 1, alert: 1, revision: 0 }, manager)
  await save(
    'roll',
    { classId: toClassId, prefix: 'B-', width: 3, start: 4, ordering: 'name', studentIds: [], revision: 0 },
    manager,
  )
  const schedule = { fromClassId, toClassId, due: today, sessionId, studentIds: ['STU-001', 'STU-002'] }
  await save('schedule', schedule, manager)
  daily(db)
  assert.equal(state().promotions.length, 0)
  assert.equal(state().extras.enrollplus.plans[0].status, 'Blocked')
  await save('capacity', { classId: toClassId, capacity: 3, alert: 1, revision: 1 }, manager)
  await save('schedule', schedule, manager)
  daily(db)
  daily(db)
  assert.equal(state().promotions.length, 2)
  assert.deepEqual(
    state().extras.enrollplus.classes[1].students.map((s) => s.roll),
    ['B-004', 'B-005'],
  )
  add('students', { name: 'Alex', classId: toClassId })
  assert.equal(state().extras.enrollplus.classes[1].students[0].roll, 'B-006')
})

test('exam plans require one place per student and reject overlapping invigilation duties', async (t) => {
  const { db, add, sessionId } = setup(t)
  const classIds = ['CLS-001', 'CLS-002']
  add('subjects', { name: 'Art', classIds })
  add('teachers', { name: 'Teacher' })
  for (const classId of classIds) {
    add('students', { name: 'Student ' + classId, classId })
    add('exams', {
      classId,
      sessionId,
      subjectId: 'SUB-001',
      name: 'Art',
      date: today,
      time: '09:00',
      totalMarks: 50,
    })
  }
  const plan = (i, overrides = {}) =>
    edit(db, admin, {
      page: 'seating',
      action: 'plan',
      examId: 'EXM-00' + i,
      classId: 'CLS-00' + i,
      revision: 0,
      date: today,
      time: '09:00',
      endTime: '10:00',
      rooms: [
        { name: 'Room ' + i, capacity: 1, teacherId: 'TCH-001', studentIds: ['STU-00' + i], ...overrides },
      ],
    })
  await assert.rejects(plan(1, { studentIds: ['STU-002'] }), { status: 409 })
  await plan(1)
  assert.throws(() => editRecord(db, 'DELETE', 'teachers', 'TCH-001'), /invigilator/)
  assert.throws(() => editRecord(db, 'DELETE', 'students', 'STU-001'), /seating plan/)
  await assert.rejects(plan(2), /invigilator/)
  assert.throws(() => editRecord(db, 'PATCH', 'exams', 'EXM-001', { time: '10:01' }), /seating plan/)
})

test('application fees use the published amount, verify Stripe server-side and close exactly once', async (t) => {
  const { db, save, state } = setup(t)
  const old = { ...process.env }
  process.env.SCHOOL_URL = 'https://school.example'
  process.env.STRIPE_SECRET_KEY = 'sk_live_fixture'
  t.after(() => {
    for (const k of ['SCHOOL_URL', 'STRIPE_SECRET_KEY']) {
      if (old[k] === undefined) delete process.env[k]
      else process.env[k] = old[k]
    }
  })
  db.prepare("INSERT INTO online_settings VALUES(1,'USD','',0,1,1)").run()
  await save('fee', { amountMinor: 1800, revision: 0 })
  const form = {
    name: 'Ava',
    birthDate: '2016-09-24',
    phone: '5551234',
    guardian: 'Family',
    guardianEmail: 'family@example.test',
    consent: true,
  }
  assert.throws(() => applyPublic(db, { ...form, revision: 0 }), { status: 409 })
  const { fee, revision } = publicSite(db)
  assert.equal(fee.amountMinor, 1800)
  const { receipt } = applyPublic(db, { ...form, revision })
  const query = { receipt, phone: form.phone }
  await save('fee', { amountMinor: 2200, revision: 1 })
  assert.equal(track(db, query).fee.amountMinor, 1800)
  assert.throws(
    () => enroll(db, admin, 'PATCH', 'admissions', 'APP-001', { action: 'enroll', revision: 1 }),
    /fee/,
  )
  let reference,
    amount = 1800,
    calls = 0
  t.mock.method(globalThis, 'fetch', async (url, params) => {
    calls++
    if (params.body) reference = params.body.get('client_reference_id')
    return Response.json({
      id: 'cs_live_abc',
      mode: 'payment',
      client_reference_id: reference,
      livemode: true,
      amount_total: amount,
      currency: 'usd',
      url: 'https://checkout.stripe.com/c/pay/abc',
      status: params.body ? 'open' : 'complete',
      payment_status: 'paid',
      payment_intent: 'pi_abc',
    })
  })
  const { checkoutUrl } = await track(db, { ...query, action: 'pay', amountMinor: 1 })
  assert.equal((await track(db, { ...query, action: 'pay' })).checkoutUrl, checkoutUrl)
  assert.equal(calls, 1)
  amount = 600
  await assert.rejects(track(db, { ...query, action: 'verify' }), { status: 409 })
  amount = 1800
  await verifyApplication(db, 'cs_live_abc')
  await verifyApplication(db, 'cs_live_abc')
  assert.equal(calls, 3)
  assert.equal(track(db, query).fee.status, 'Approved')
  assert.doesNotMatch(JSON.stringify(state().extras.enrollplus), /cs_live|pi_abc|checkoutUrl/)
  enroll(db, admin, 'PATCH', 'admissions', 'APP-001', { action: 'enroll', revision: 3 })
  assert.equal(track(db, query).status, 'enrolled')
})
