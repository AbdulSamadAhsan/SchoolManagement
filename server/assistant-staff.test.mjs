import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { staffCards } from './assistant-staff.mjs'
import { openDatabase } from './database.mjs'

const now = new Date('2026-03-10T08:00:00Z')
const teacher = { role: 'teacher', id: 't' }
const admin = { role: 'admin', id: 'ADM-001' }

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec(`
    UPDATE academic_sessions SET id='active',name='Spring',startDate='2026-01-01',endDate='2026-06-30';
    INSERT INTO academic_sessions VALUES ('other','Autumn','2025-09-01','2025-12-31',0);
    INSERT INTO classes VALUES ('west','West',''),('east','East',''),('north','North','');
    INSERT INTO subjects VALUES ('math','Mathematics','M'),('art','Art','A'),('lit','Literature','L');
    INSERT INTO subject_classes VALUES ('math','west'),('art','east'),('lit','west'),('lit','north');
    INSERT INTO users (id,role,name,classId) VALUES
      ('t','teacher','Taylor',NULL),('colleague','teacher','Chris',NULL),
      ('OFC-001','admin','Delegate',NULL),('p','parent','Parent',NULL),
      ('a','student','Ari','west'),('b','student','Bea','west'),
      ('c','student','Cal','west'),('d','student','Dee','west'),
      ('e','student','Eli','east'),('f','student','Fay','north'),('g','student','Gio',NULL);
    INSERT INTO teacher_subjects VALUES ('t','math'),('t','art'),('colleague','lit'),('colleague','math');
    INSERT INTO attendance VALUES
      ('active','2026-03-10','west','a','absent'), ('active','2026-03-10','west','b','present'),
      ('active','2026-03-10','west','c','late'), ('active','2026-03-10','west','d','excused'),
      ('active','2026-03-10','east','e','absent'), ('active','2026-03-10','north','f','absent'),
      ('other','2025-12-10','west','a','absent'), ('active','2026-03-11','west','a','absent');
    INSERT INTO exams VALUES
      ('x1','active','west','math','Fractions','2026-03-01','08:00',10),
      ('x2','active','west','math','Ratios','2026-03-08','08:00',90),
      ('x3','active','west','math','Pending','2026-03-09','08:00',100),
      ('x4','active','west','math','Geometry','2026-03-11','08:00',100),
      ('x5','active','west','lit','Poetry','2026-03-05','08:00',100),
      ('x6','active','east','art','Drawing','2026-03-04','08:00',100),
      ('x7','other','west','math','Archived','2025-12-10','08:00',100);
    INSERT INTO exam_results VALUES
      ('x1','a',10),('x2','a',45.25),('x1','b',0),('x1','c',0),('x2','c',60),
      ('x4','a',100),('x5','a',100),('x6','e',1),('x7','a',100);
  `)
  return { db, ask: (filters = {}) => staffCards(db, teacher, { now, ...filters }) }
}

test('support uses weighted, graded subject results and the latest evidence, including zero', (t) => {
  const { ask } = setup(t)
  const answer = ask({ subjectId: 'math' })
  assert.deepEqual(Object.keys(answer).sort(), [
    'attendance',
    'exams',
    'homework',
    'results',
    'support',
    'timetable',
  ])
  assert.match(answer.support.title, /Mathematics/)
  assert.match(answer.support.summary, /2 students.*below 60%/)
  assert.equal(answer.support.items.length, 2)
  assert.match(answer.support.items.join(' '), /Ari.*55.25% \(55.25\/100\).*8 Mar 2026.*Ratios 45.25\/90/)
  assert.match(answer.support.items.join(' '), /Bea.*0% \(0\/10\).*Fractions 0\/10/)
  assert.doesNotMatch(JSON.stringify(answer), /Cal|Dee|Eli|Fay|Drawing|Poetry|Archived|Pending ·/)
  assert.match(answer.results.summary, /54.88%.*115.25 of 210/)
  assert.match(answer.exams.items[0], /11 Mar 2026.*Geometry/)
  assert.match(answer.attendance.summary, /66.67%.*1 present, 1 late, 1 absent, 1 excused/)
  assert.deepEqual(answer.attendance.items, ['Ari · West · absent today'])
  assert.match(ask().support.items.join(' '), /Eli.*Art/)
  assert.deepEqual(ask({ classId: 'west' }).support.items, answer.support.items)
})

test('live links scope all teacher answers, including submissions, attendance and transferred students', (t) => {
  const { db, ask } = setup(t)
  db.exec(`
    INSERT INTO periods VALUES
      ('p1','active','west','math',2,'10:00','11:00','Lab'),
      ('p2','active','east','art',3,'11:00','12:00','Studio');
    INSERT INTO coursework (id,teacherId,sessionId,classId,subjectId,type,title,details,dueDate,createdAt) VALUES
      ('one','t','active','west','math','homework','Shapes','Private details','2026-03-10','2026-03-09'),
      ('two','t','active','east','art','assignment','Sketch','','2026-03-10','2026-03-09'),
      ('three','colleague','active','west','math','homework','Decimals','','2026-03-10','2026-03-09');
    INSERT INTO submissions (id,courseworkId,studentId,details,submittedAt) VALUES
      ('s1','one','a','Private response','2026-03-09'), ('s2','one','b','Private response','2026-03-09'),
      ('s3','two','e','Private response','2026-03-09');
    INSERT INTO submission_feedback VALUES ('s2',0,'Private feedback','2026-03-09');
  `)
  const math = () => ask({ subjectId: 'math', classId: 'west' })
  assert.match(math().timetable.items[0], /Tuesday 10:00–11:00.*Lab/)
  assert.match(ask({ now: new Date('2026-03-10T11:00:00Z') }).timetable.items[0], /Wednesday.*Studio/)
  assert.match(math().homework.items[0], /Shapes.*2 submitted, 1 to review/)
  assert.doesNotMatch(JSON.stringify(math()), /Studio|Sketch|Decimals|Private/)
  db.exec("UPDATE users SET classId='east' WHERE id='a'")
  assert.doesNotMatch(JSON.stringify(math()), /Ari|45.25/)
  assert.deepEqual(math().attendance.items, [])
  assert.match(math().homework.items[0], /1 submitted, 0 to review/)
  db.exec("DELETE FROM teacher_subjects WHERE teacherId='t' AND subjectId='math'")
  assert.throws(math, { status: 403 })
  assert.doesNotMatch(JSON.stringify(ask()), /Mathematics|Lab|Shapes|West/)
  db.exec("DELETE FROM teacher_subjects WHERE teacherId='t'")
  assert.match(ask().support.summary, /No graded exams/)
  for (const answer of Object.values(ask())) assert.deepEqual(answer.items, [])
})

test('cards bound long lists without losing totals and follow a change of active session', (t) => {
  const { db, ask } = setup(t)
  for (let i = 0; i < 6; i++) {
    const id = 'extra-' + i
    db.prepare("INSERT INTO users (id,role,name,classId) VALUES (?,'student',?,'west')").run(id, id)
    db.prepare("INSERT INTO exam_results VALUES ('x1',?,4)").run(id)
  }
  const before = ask({ subjectId: 'math' }).support
  assert.equal(before.items.length, 6)
  assert.match(before.summary, /8 students.*Showing 6 of 8/)
  db.exec("UPDATE academic_sessions SET active=0; UPDATE academic_sessions SET active=1 WHERE id='other'")
  const after = ask({ subjectId: 'math' })
  assert.match(after.results.items[0], /Archived.*100%/)
  assert.match(after.support.summary, /No weighted subject scores below/)
  assert.deepEqual(after.support.items, [])
  assert.match(after.attendance.summary, /No attendance recorded.*Autumn to date · 0% attendance/)
})

test('rejects unauthorized subjects, classes, mismatched pairs, delegated, spoofed and non-staff roles', (t) => {
  const { db, ask } = setup(t)
  for (const selection of [
    { subjectId: 'lit' },
    { classId: 'north' },
    { subjectId: 'math', classId: 'east' },
    { subjectId: 'missing' },
  ])
    assert.throws(() => ask(selection), { status: 403 })
  for (const user of [
    { id: 'OFC-001', role: 'admin' },
    { id: 't', role: 'admin' },
    { id: 'a', role: 'teacher' },
    { id: 'a', role: 'student' },
    { id: 'p', role: 'parent' },
    null,
  ])
    assert.throws(() => staffCards(db, user, { now }), { status: 403 })
})

test('administrator totals reconcile adjusted charges, valid receipts, net payroll and ledger entries by source session', (t) => {
  const { db } = setup(t)
  db.exec(`
    INSERT INTO fees VALUES
      ('f1','active','a','Tuition','2026-03-09',10000), ('f2','active','a','Bus','2026-03-10',1504),
      ('f3','active','b','Tuition','2026-03-01',1000), ('f4','other','a','Other','2025-12-11',5000);
    INSERT INTO fee_adjustments VALUES
      ('d1','f1','discount',1000,'Private','2026-03-01',0), ('d2','f1','scholarship',500,'Private','2026-03-01',0),
      ('d3','f1','fine',220,'Private','2026-03-09',0), ('d4','f1','fine',340,'Private','2026-03-09',1),
      ('d5','f3','scholarship',1000,'Private','2026-03-01',0);
    INSERT INTO payments VALUES
      ('r1','f1','2025-12-31',1025,'Private',0), ('r2','f1','2026-03-09',200,'Private',1),
      ('r3','f4','2026-03-09',4000,'Private',0);
    INSERT INTO payroll (id,sessionId,teacherId,month,baseMinor,allowancesMinor,deductionsMinor,paidOn) VALUES
      ('paid','active','t','2026-02',3000,300,150,'2026-03-01'),
      ('pending','active','t','2026-03',7100,0,0,NULL),
      ('old','other','t','2025-12',3100,0,0,'2026-01-01');
    INSERT INTO ledger_transactions VALUES
      ('l1','active','income','Private','Other','2026-02-11',225,'',1,0),
      ('l2','active','expense','Private','Other','2026-02-11',334,'',1,0),
      ('l3','active','expense','Private','Other','2026-02-11',3000,'',1,1);
    INSERT INTO admissions (id,sessionId,name,guardian,phone,notes,appliedAt) VALUES
      ('adm1','active','Private','','','','2026-03-01'), ('adm2','other','Private','','','','2025-12-01');
  `)
  const answer = staffCards(db, admin, { now })
  assert.deepEqual(Object.keys(answer).sort(), [
    'attendance',
    'enrollment',
    'exams',
    'fees',
    'finance',
    'payroll',
    'results',
  ])
  assert.match(answer.fees.summary, /91.99 outstanding.*76.95 overdue.*10.25 of 102.24 billed/)
  assert.deepEqual(answer.fees.items, ['Ari · 91.99 outstanding · 76.95 overdue'])
  assert.match(answer.payroll.summary, /31.50 paid and 71.00 pending/)
  assert.match(answer.finance.summary, /12.50.*34.84.*-22.34/)
  assert.match(answer.enrollment.summary, /7 students.*1 unassigned.*1 application pending/)
  assert.match(answer.attendance.summary, /40%.*1 present, 1 late, 3 absent, 1 excused/)
  assert.match(answer.results.summary, /216.25 of 410/)
  assert.doesNotMatch(JSON.stringify(answer), /Private|Archived/)
  db.exec("UPDATE payments SET voided=1 WHERE id='r1'")
  assert.match(staffCards(db, admin, { now }).fees.summary, /102.24 outstanding/)
})
