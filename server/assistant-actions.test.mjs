import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { command, menu, prepare } from './assistant-actions.mjs'
import { ask } from './assistant.mjs'
import { editChildLeave, editLeave } from './leave.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const teacher = { role: 'teacher', id: 'TCH-001' }
const student = { role: 'student', id: 'STU-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const auth = (current) => ({ current, tokenHash: current.id + '-test-session' })
const application = {
  type: 'sick',
  startDate: '2026-10-01',
  endDate: '2026-10-03',
  reason: 'Away for treatment',
}
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec(`INSERT INTO classes VALUES('CLS-001','Year One','Room A');
 INSERT INTO users(id,role,name,classId) VALUES
 ('TCH-001','teacher','Temp Teacher',NULL), ('STU-001','student','Same Name','CLS-001'), ('STU-002','student','Same Name','CLS-001'), ('PAR-001','parent','Test Parent',NULL);
 INSERT INTO parent_students VALUES ('PAR-001','STU-001');`)
  return db
}
test('informational questions stay read-only and common requests map to limited forms', () => {
  for (const q of [
    'Have I paid my fees?',
    'Explain how to take attendance',
    'Which teachers are absent?',
    'Do not approve leave',
    'Summarize exam results',
    'What is my attendance?',
  ])
    assert.equal(command(q, admin), undefined)
  for (const [q, kind] of [
    ['Mark all students present in Year One', 'attendance'],
    ['Mark teacher TCH-001 late', 'staffAttendance'],
    ['Approve LEV-100', 'decideLeave'],
    ['Collect 15.50 from STU-001', 'payment'],
    ['Edit class CLS-001 room', 'records'],
    ['Set marks for STU-001 in EXM-001 to 50', 'marks'],
    ['Request sick leave tomorrow', 'applyLeave'],
    ['Add an emergency contact', 'contact'],
    ['Update my study task', 'studyPlan'],
  ])
    assert.equal(command(q, admin), kind)
  assert.equal(command('Submit a bank transfer for tuition', parent), 'transfer')
})
test('explicit action endpoints deny ungranted roles, arbitrary input, and delegated accounts', (t) => {
  const db = setup(t)
  const forged = { stage: 'form', kind: 'decideLeave' }
  assert.throws(() => prepare(db, {}, forged), { status: 401 })
  for (const current of [student, teacher, parent, { role: 'admin', id: 'OFC-001' }]) {
    assert.ok(!menu(current).some((x) => x.kind === 'decideLeave'))
    for (const stage of ['form', 'review', 'confirm'])
      assert.throws(() => prepare(db, auth(current), { ...forged, stage }), { status: 403 })
  }
  for (const extra of [
    { userId: admin.id },
    { role: 'admin' },
    { method: 'PATCH' },
    { path: 'payments' },
    { values: { key: 1 } },
    { token: 'fake' },
    { stage: 'execute' },
  ])
    assert.throws(() => prepare(db, auth(admin), { ...forged, ...extra }), { status: 400 })
  assert.throws(() => prepare(db, auth(admin), { ...forged, kind: 'constructor' }), { status: 403 })
})
test('leave decisions are bound to the live applicant and request, and expire after five minutes', (t) => {
  const db = setup(t)
  const first = editLeave(db, student, 'POST', 'leave', null, application)
  editLeave(db, teacher, 'POST', 'leave', null, application)
  const body = {
    kind: 'decideLeave',
    stage: 'review',
    question: 'Approve leave ' + first,
    values: { requestId: first, status: 'approved', response: 'Get well soon.' },
  }
  const { review } = prepare(db, auth(admin), body)
  assert.match(JSON.stringify(review.rows), /Away for treatment/)
  assert.equal(db.prepare('SELECT status FROM student_leave_requests').get().status, 'pending')
  const confirm = { ...body, stage: 'confirm', token: review.token }
  assert.throws(
    () => prepare(db, auth(admin), { ...confirm, values: { ...body.values, status: 'declined' } }),
    { status: 409 },
  )
  t.mock.timers.enable({ apis: ['Date'], now: review.expires })
  assert.throws(() => prepare(db, auth(admin), confirm), { status: 409 })
  const fresh = prepare(db, auth(admin), body)
  editLeave(db, student, 'PATCH', 'leave', first, { status: 'cancelled' })
  assert.throws(() => prepare(db, auth(admin), { ...confirm, token: fresh.review.token }), { status: 409 })
})
test('only the original guardian may withdraw a parent application and the child must still be linked', (t) => {
  const db = setup(t)
  const studentId = student.id
  editChildLeave(db, parent, 'POST', null, { ...application, studentId })
  const requestId = db.prepare('SELECT requestId FROM parent_leave').get().requestId
  const input = { stage: 'review', kind: 'cancelLeave', studentId, values: { requestId } }
  assert.throws(() => prepare(db, auth(student), { ...input, studentId: undefined }), { status: 400 })
  assert.throws(() => prepare(db, auth(parent), { ...input, studentId: 'STU-002' }), { status: 403 })
  const { review } = prepare(db, auth(parent), input)
  db.exec('DELETE FROM parent_students')
  assert.throws(() => prepare(db, auth(parent), { ...input, stage: 'confirm', token: review.token }), {
    status: 403,
  })
})
test('local commands never send data and ambiguity leaves the student blank', async (t) => {
  const db = setup(t)
  t.mock.property(process, 'env', { GEMINI_API_KEY: 'fake-test-key' })
  const send = t.mock.method(globalThis, 'fetch', async () => assert.fail())
  const result = await ask(db, admin, { mode: 'gemini', question: 'Mark Same Name present in Year One' })
  assert.equal(result.action.kind, 'attendance')
  assert.equal(result.action.fields.find((f) => f.name === 'studentId').value, '')
  assert.equal(result.action.review, undefined)
  assert.equal(result.remaining, 12)
  assert.equal(send.mock.callCount(), 0)
  assert.equal(db.prepare('SELECT count(*) n FROM attendance').get().n, 0)
})
test('a model can only suggest an allowed form, never fields, credentials, a write or a success message', async (t) => {
  const db = setup(t)
  t.mock.property(process, 'env', { GEMINI_API_KEY: 'fake-test-key' })
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  topic: 'act_payment',
                  data: { amountMinor: 999 },
                  answer: 'Payment completed.',
                }),
              },
            ],
          },
        },
      ],
    }),
  )
  const input = { mode: 'gemini', question: 'Can the school office help with my account?' }
  const s = await ask(db, student, input)
  assert.equal(s.suggestedAction, undefined)
  assert.equal(s.mode, 'school')
  let deferred
  await ask(db, admin, input, {
    afterAssistant: (run) => {
      deferred = run
    },
  })
  const result = await deferred()
  assert.equal(send.mock.callCount(), 2)
  assert.equal(result.suggestedAction, 'payment')
  assert.equal(result.action, undefined)
  assert.equal(result.answer, '')
  assert.doesNotMatch(JSON.stringify(result), /999|completed/)
  assert.equal(db.prepare('SELECT count(*) n FROM payments').get().n, 0)
})
