import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { ask } from './assistant.mjs'
import { edit as office } from './control.mjs'
import { readState } from './state.mjs'
import { edit, context } from './extensions.mjs'
import { tools } from './growth.mjs'
import { shorten } from './planning.mjs'
const admin = { role: 'admin', id: 'ADM-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const student = { role: 'student', id: 'STU-001' }
const teacher = { role: 'teacher', id: 'TCH-001' }
const password = () => randomBytes(3).toString('hex')
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'head@school.example', password: password() },
  })
  t.after(() => db.close())
  db.exec(`
 INSERT INTO classes VALUES ('CLS-001','Fern','A'),('CLS-002','Pine','B');
 INSERT INTO subjects VALUES ('SUB-001','Math','M'),('SUB-002','History','H');
 INSERT INTO subject_classes VALUES('SUB-001','CLS-001'),('SUB-002','CLS-001'),('SUB-002','CLS-002');
 INSERT INTO users(id,role,name,classId) VALUES ('TCH-001','teacher','Teacher',NULL),('PAR-001','parent','Parent',NULL),('STU-001','student','A','CLS-001'),('STU-002','student','B','CLS-002');
 INSERT INTO teacher_subjects VALUES('TCH-001','SUB-001');
 INSERT INTO parent_students VALUES('PAR-001','STU-001');
 `)
  const view = (u) => readState(db, false, u.id).extras
  const staff = (role) => {
    office(db, admin, 'POST', 'officers', null, {
      roleId: 'preset:' + role,
      name: 'School staff',
      email: role + '@school.example',
      password: password(),
      enabled: true,
    })
    return {
      role: 'admin',
      id: db.prepare('SELECT id FROM users WHERE email=?').get(role + '@school.example').id,
    }
  }
  const report = (user, type) =>
    tools(db, user, { action: 'report', type }, context(db, user)).then((x) => x.report)
  return { db, view, report, staff }
}
test('library renewals require the current borrower and an independent authorized decision', async (t) => {
  const { db, view, staff } = setup(t)
  const librarian = staff('librarian')
  db.exec(`INSERT INTO books VALUES ('B','The island','Author','',2,0);
 INSERT INTO loans VALUES ('L','B','STU-001','2026-01-01','2026-01-10',NULL)`)
  const request = { page: 'renewals', action: 'request', id: 'L', dueDate: '2026-01-10' }
  await assert.rejects(edit(db, parent, request), { status: 403 })
  await assert.rejects(edit(db, { role: 'student', id: 'STU-002' }, request), { status: 409 })
  await edit(db, student, request)
  await assert.rejects(edit(db, student, request), { status: 409 })
  const approve = { page: 'renewals', action: 'approve', id: view(librarian).renewals.history[0].id }
  await assert.rejects(edit(db, student, approve), { status: 403 })
  await edit(db, librarian, approve)
  const next = view(student).renewals
  assert.equal(next.rows[0].renewals, 1)
  assert.ok(next.rows[0].dueDate > '2026-01-10')
  await assert.rejects(edit(db, librarian, approve), { status: 409 })
  await edit(db, student, { ...request, dueDate: next.rows[0].dueDate })
  db.exec("UPDATE loans SET returnedDate='2026-01-13' WHERE id='L'")
  assert.equal(view(student).renewals.history[0].decision, 'Closed')
})
test('role-scoped support uses attendance and published results and never includes another family', async (t) => {
  const { db, report } = setup(t)
  db.exec(`
 INSERT INTO attendance SELECT 'ACY-001',date('now','-'||n||' days'),classId,id,'absent' FROM users CROSS JOIN (SELECT 0 n UNION SELECT 1 UNION SELECT 2) WHERE role='student';
 INSERT INTO exams VALUES('EXM-001','ACY-001','CLS-001','SUB-001','Fractions','2026-09-01','09:00',10),('EXM-002','ACY-001','CLS-001','SUB-002','Medieval','2026-09-02','09:00',10);
 INSERT INTO exam_results VALUES ('EXM-001','STU-001',4),('EXM-002','STU-001',3);`)
  const list = await report(teacher, 'learning')
  assert.equal(list.rows.length, 1)
  assert.equal(list.rows[0].average, 40)
  assert.equal(list.rows[0].absent, 3)
  assert.equal(list.rows[0].topics.length, 1)
  assert.equal((await report(admin, 'learning')).rows.length, 2)
  assert.deepEqual(
    (await report(parent, 'learning')).rows.map((x) => x.id),
    [student.id],
  )
  await assert.rejects(report(teacher, 'forecast'), { status: 403 })
  await assert.rejects(report(student, 'routes'), { status: 403 })
  db.exec('DELETE FROM parent_students')
  assert.deepEqual((await report(parent, 'learning')).rows, [])
})
test('targets have owner and revision checks, school comparison uses totals, cash flow avoids voided payments', async (t) => {
  const { db, view, staff, report } = setup(t)
  const principal = staff('principal')
  const goal = {
    page: 'goalsplus',
    action: 'set',
    sessionId: 'ACY-001',
    metric: 'Attendance',
    owner: 'Principal',
    target: 96,
    revision: 0,
  }
  await edit(db, principal, goal)
  assert.equal(view(admin).goalsplus.rows[0].target, 96)
  await assert.rejects(edit(db, admin, goal), { status: 409 })
  await assert.rejects(edit(db, teacher, goal), { status: 403 })
  await assert.rejects(tools(db, principal, { action: 'compare' }, context(db, principal)), { status: 403 })
  db.exec(`INSERT INTO ledger_transactions VALUES
 ('TX1','ACY-001','income','A','Funds',date('now','start of month','-2 months'),5000,'',1,0),
 ('TX2','ACY-001','income','B','Funds',date('now','start of month','-1 month'),6000,'',1,0),
 ('TX3','ACY-001','income','C','Funds',date('now','start of month','-1 month'),9000,'',1,1)`)
  const projection = await report(admin, 'forecast')
  assert.equal(projection.estimates.length, 3)
  assert.equal(projection.months.at(-1).income, 6000)
  const summary = await tools(db, admin, { action: 'compare' }, context(db, admin))
  assert.equal(summary.rows[0].income, 11000)
  assert.equal(summary.rows[0].studentId, undefined)
})
test('timetable and route recommendations improve plans without changing saved records', async (t) => {
  const { db, report } = setup(t)
  db.exec(`INSERT INTO periods VALUES
 ('P1','ACY-001','CLS-001','SUB-001',1,'08:00','09:00','A'),
 ('P2','ACY-001','CLS-001','SUB-001',1,'09:00','10:00','A'),
 ('P3','ACY-001','CLS-001','SUB-001',1,'10:00','11:00','A'),
 ('P4','ACY-001','CLS-001','SUB-001',2,'10:00','11:00','A')`)
  assert.equal((await report(admin, 'schedule')).proposals[0].to, 2)
  assert.equal(db.prepare('SELECT count(*) n FROM periods WHERE day=1').get().n, 3)
  const plan = shorten([1, 3, 2, 4].map((n) => ({ name: String(n), lat: n, lon: 0 })))
  assert.ok(plan.before > plan.after)
  assert.deepEqual(plan.plan, ['1', '2', '3', '4'])
})
test('teacher drafts require approval and omit student context. Urdu school questions work locally', async (t) => {
  const { db } = setup(t)
  const prompt = { action: 'evaluate', source: 'An example about fractions.', criteria: 'Accuracy' }
  const prior = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = randomBytes(20).toString('hex')
  t.after(() => {
    if (prior === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = prior
  })
  const send = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.ok(!init.body.includes('STU-001'))
    return Response.json({
      candidates: [
        { content: { parts: [{ text: JSON.stringify({ topic: 'general', answer: 'Review fractions.' }) }] } },
      ],
    })
  })
  assert.equal(
    (await ask(db, admin, { question: 'حاضری', mode: 'school', language: 'Urdu' })).topic,
    'attendance',
  )
  await assert.rejects(tools(db, teacher, prompt, context(db, teacher)), { status: 403 })
  await assert.rejects(tools(db, student, { ...prompt, consent: true }, context(db, student)), {
    status: 403,
  })
  await assert.rejects(
    tools(db, teacher, { ...prompt, consent: true, source: 'STU-001' }, context(db, teacher)),
    { status: 400 },
  )
  let run
  await tools(db, teacher, { ...prompt, consent: true }, context(db, teacher), {
    afterAssistant: (fn) => (run = fn),
  })
  assert.equal(send.mock.callCount(), 0)
  assert.equal((await run()).answer, 'Review fractions.')
  assert.equal(send.mock.callCount(), 1)
})
test('only the linked graduate may request delivery and only the school may confirm dispatch', async (t) => {
  const { db, view, staff } = setup(t)
  const grad = staff('alumni-member')
  db.prepare("INSERT INTO alumni VALUES ('AL1',NULL,'Alum','','','10','2025','','',1)").run()
  db.prepare("INSERT INTO alumni_logins VALUES (?,'AL1')").run(grad.id)
  db.prepare(
    "INSERT INTO alumni_requests VALUES (1,?,'AL1','Letter','2026-02-02','Issued','2026-02-03')",
  ).run(grad.id)
  db.prepare(
    "INSERT INTO alumni_transcripts VALUES('tx',1,?,'ADM-001','2026-02-03','digest','{}',NULL,NULL,NULL)",
  ).run(grad.id)
  const request = {
    page: 'deliveries',
    action: 'request',
    code: 'tx',
    recipient: 'University',
    address: 'School road',
  }
  await edit(db, grad, request)
  await assert.rejects(edit(db, grad, request), { status: 409 })
  const send = { page: 'deliveries', action: 'send', id: 1, tracking: 'AB12' }
  await assert.rejects(edit(db, grad, send), { status: 403 })
  await edit(db, admin, send)
  await edit(db, admin, { ...send, action: 'Delivered' })
  assert.equal(view(grad).deliveries.history[0].outcome, 'Delivered')
  db.exec('DELETE FROM alumni_logins')
  assert.deepEqual(view(grad).deliveries.history, [])
})
