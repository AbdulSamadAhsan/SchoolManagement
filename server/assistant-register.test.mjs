import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { plan } from './assistant-register.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { editTeaching } from './teaching.mjs'

const teacher = { id: 'TCH-001', role: 'teacher' }
const admin = { id: 'ADM-001', role: 'admin' }
const date = '2026-03-10'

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
    INSERT INTO classes VALUES ('CLS-001','West',''),('CLS-002','East','');
    INSERT INTO subjects VALUES ('SUB-001','Math','M'),('SUB-002','Art','A');
    INSERT INTO subject_classes VALUES ('SUB-001','CLS-001'),('SUB-002','CLS-001'),('SUB-002','CLS-002');
    INSERT INTO users (id,role,name,classId) VALUES
      ('TCH-001','teacher','Taylor',NULL),('TCH-002','teacher','Chris',NULL),
      ('OFC-001','admin','Delegate',NULL),('PAR-001','parent','Parent',NULL),
      ('STU-001','student','Ari','CLS-001'),('STU-002','student','Bea','CLS-001'),
      ('STU-003','student','Cal','CLS-001'),('STU-004','student','Dee','CLS-002');
    INSERT INTO teacher_subjects VALUES ('TCH-001','SUB-001'),('TCH-002','SUB-002');
    INSERT INTO attendance VALUES
      ('ACY-001','2026-03-10','CLS-001','STU-001','late'),
      ('ACY-001','2026-03-10','CLS-001','STU-002','present');
    INSERT INTO teacher_attendance VALUES ('ACY-001','TCH-001','2026-03-10','excused');
    INSERT INTO exams VALUES
      ('EXM-001','ACY-001','CLS-001','SUB-001','Fractions','2026-03-01','08:00',10),
      ('EXM-002','ACY-001','CLS-001','SUB-002','Drawing','2026-03-05','08:00',20),
      ('EXM-003','ACY-002','CLS-001','SUB-001','Archived','2025-12-01','08:00',10);
    INSERT INTO exam_results VALUES ('EXM-001','STU-001',0),('EXM-001','STU-002',7.5);
  `)
  const ask = (kind, question = '', values = {}, overrides = {}) =>
    plan({ db, user: teacher, kind, question, values, now: new Date(date + 'T09:00:00Z'), ...overrides })
  return { db, ask }
}

const day = { classId: 'CLS-001', date }
const marks = { classId: 'CLS-001', studentId: 'STU-001', examId: 'EXM-001', marks: '8.25' }
const selected = (form) => Object.fromEntries(form.fields.map((f) => [f.name, f.value]))

test('attendance uses the live register, previews SMS effects and preserves concurrent changes', (t) => {
  const { db, ask } = setup(t)
  const before = db.prepare('SELECT total_changes() n').get().n
  const preview = ask('attendance', 'Mark STU-001 absent today')
  assert.deepEqual(selected(preview), { ...day, studentId: 'STU-001', status: 'absent' })
  const { path, method, data, rows, warning } = preview.change
  assert.equal(path, 'register')
  assert.equal(method, 'POST')
  assert.deepEqual(data, {
    sessionId: 'ACY-001',
    ...day,
    records: [{ studentId: 'STU-001', status: 'absent', previous: 'late' }],
  })
  assert.match(rows.flat().join(' '), /Ari.*Late → Absent/)
  assert.match(warning, /text alert/)
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before)
  const adminDraft = ask('attendance', '', selected(preview), { user: admin })
  assert.equal(adminDraft.change.path, 'attendance')
  assert.deepEqual(adminDraft.change.data, data)
  editRecord(db, 'POST', 'attendance', null, {
    ...data,
    records: [{ studentId: 'STU-001', status: 'excused' }],
  })
  assert.throws(() => editTeaching(db, teacher.id, method, path, null, data), { status: 409 })
  const updated = ask('attendance', '', selected(preview)).change
  assert.equal(updated.data.records[0].previous, 'excused')
  editTeaching(db, teacher.id, method, path, null, updated.data)
  assert.equal(ask('attendance', '', selected(preview)).change, undefined)
})

test('whole-class reviews skip saved marks and keep transferred marks private', (t) => {
  const { db, ask } = setup(t)
  const all = () => ask('attendance', 'Mark West all present')
  const first = all()
  assert.equal(first.fields[0].refresh, true)
  assert.equal(selected(first).studentId, 'all')
  assert.deepEqual(first.change.data.records, [{ studentId: 'STU-003', status: 'present', previous: null }])
  assert.match(first.change.rows.flat().join(' '), /1 of 3.*Cal.*Ari.*skipped/)
  db.exec(`INSERT INTO attendance VALUES ('ACY-001','2026-03-10','CLS-002','STU-004','excused');
    UPDATE users SET classId='CLS-001' WHERE id='STU-004'`)
  const current = all()
  assert.match(current.change.warning, /another class/)
  assert.doesNotMatch(JSON.stringify(current.change), /CLS-002|East|excused/i)
  assert.notDeepEqual(current.change.guard, first.change.guard)
  const locked = ask('attendance', 'Mark Dee absent today')
  assert.equal(locked.change, undefined)
  assert.match(locked.hint, /another class/)
  editTeaching(db, teacher.id, 'POST', 'register', null, current.change.data)
  assert.equal(all().change, undefined)
  assert.equal(db.prepare("SELECT status FROM attendance WHERE studentId='STU-004'").get().status, 'excused')
})

test('ambiguous names, exceptions and invalid register choices require clarification', (t) => {
  const { db, ask } = setup(t)
  db.exec("UPDATE users SET name='Ari' WHERE id='STU-002'")
  for (const question of [
    'Mark all present',
    'Mark Ari absent',
    'Mark everyone except Cal in West present',
    'Mark STU-001 absent or present',
    'Mark STU-001 present today and tomorrow',
  ])
    assert.equal(ask('attendance', question).change, undefined)
  const valid = { ...day, studentId: 'STU-001', status: 'absent' }
  for (const fields of [
    { date: '2026-02-30' },
    { date: '2025-12-01' },
    { date: '' },
    { status: 'yes' },
    { studentId: '' },
    { studentId: 'STU-004' },
    { studentId: 'all', classId: '' },
    { classId: 'CLS-002' },
  ]) {
    const result = ask('attendance', 'Mark STU-001 absent', { ...valid, ...fields })
    assert.equal(result.change, undefined)
    assert.ok(result.hint)
  }
  const past = ask('attendance', 'Mark STU-001 absent yesterday')
  assert.equal(past.change.data.date, '2026-03-09')
  assert.equal(past.change.warning, undefined)
})

test('exam previews distinguish zero from ungraded and use the role-specific result endpoints', (t) => {
  const { db, ask } = setup(t)
  const before = db.prepare('SELECT total_changes() n').get().n
  const preview = ask('marks', 'Set marks for STU-001 in EXM-001 to 8.25')
  assert.deepEqual(selected(preview), marks)
  const { path, method, data, rows } = preview.change
  assert.equal(path, 'marks/EXM-001')
  assert.equal(method, 'PATCH')
  assert.deepEqual(data, { results: [{ studentId: 'STU-001', marks: 8.25, previous: 0 }] })
  assert.match(rows.flat().join(' '), /Ari.*West.*Math.*Fractions.*0 → 8.25 out of 10/)
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before)
  editTeaching(db, teacher.id, method, 'marks', 'EXM-001', data)
  assert.throws(() => editTeaching(db, teacher.id, method, 'marks', 'EXM-001', data), { status: 409 })
  assert.equal(ask('marks', '', marks).change, undefined)
  const zero = ask('marks', 'Give Cal 0/20 on Drawing', {}, { user: admin }).change
  assert.equal(zero.path, 'exams/EXM-002')
  assert.deepEqual(zero.data, { results: [{ studentId: 'STU-003', marks: 0, previous: null }] })
  editRecord(db, zero.method, 'exams', 'EXM-002', zero.data)
  const corrected = ask(
    'marks',
    '',
    { ...marks, examId: 'EXM-002', studentId: 'STU-003' },
    { user: admin },
  ).change
  assert.equal(corrected.data.results[0].previous, 0)
  assert.throws(() => editRecord(db, zero.method, 'exams', 'EXM-002', zero.data), { status: 409 })
})

test('marks require a valid score, active exam and current subject, class and student links', (t) => {
  const { db, ask } = setup(t)
  for (const value of ['', '10.01', '-1', '0.123', '7e0', 'NaN', 'Infinity', '0x9'])
    assert.equal(ask('marks', '', { ...marks, marks: value }).change, undefined)
  for (const suffix of ['', ' to 5/20', ' to 8%', ' from 2 to 8'])
    assert.equal(ask('marks', 'Set marks for STU-001 in EXM-001' + suffix).change, undefined)
  for (const invalid of [
    { studentId: 'STU-004' },
    { examId: 'EXM-002' },
    { examId: 'EXM-003' },
    { classId: 'CLS-002' },
  ]) {
    const result = ask('marks', '', { ...marks, ...invalid })
    assert.equal(result.change, undefined)
    assert.doesNotMatch(JSON.stringify(result), /Drawing|Archived|East|Dee/)
  }
  db.exec("INSERT INTO teacher_subjects VALUES ('TCH-001','SUB-002')")
  assert.ok(ask('marks', '', { ...marks, examId: 'EXM-002' }).change)
  assert.doesNotMatch(JSON.stringify(ask('marks', '', marks, { subjectId: 'SUB-001' })), /Drawing|East/)
  assert.equal(ask('marks', '', marks, { classId: 'CLS-002' }).change, undefined)
  db.exec("UPDATE users SET classId='CLS-002' WHERE id='STU-001'")
  assert.equal(ask('marks', '', marks).change, undefined)
  db.exec("DELETE FROM teacher_subjects WHERE teacherId='TCH-001'")
  assert.deepEqual(ask('attendance', 'Mark West all present').fields, [])
  assert.deepEqual(ask('marks', '', marks).fields, [])
})

test('an unavailable ID cannot silently fall back to a name and numeric class names do not alter marks', (t) => {
  const { db, ask } = setup(t)
  assert.equal(ask('attendance', 'Mark STU-004 Ari in West absent').change, undefined)
  assert.equal(ask('attendance', 'Mark all CLS-002 present', {}, { classId: 'CLS-001' }).change, undefined)
  assert.equal(ask('staffAttendance', 'Mark TCH-999 Taylor absent', {}, { user: admin }).change, undefined)
  assert.equal(ask('marks', 'Give Cal 6 in EXM-002 Fractions').change, undefined)
  db.exec("UPDATE classes SET name='1' WHERE id='CLS-001'")
  assert.equal(ask('marks', 'Set marks for STU-001 in EXM-001 to 1.5').change.data.results[0].marks, 1.5)
})

test('staff attendance is limited to real administrators, for one current teacher and session date', (t) => {
  const { db, ask } = setup(t)
  for (const user of [
    teacher,
    { id: 'TCH-001', role: 'admin' },
    { id: 'OFC-001', role: 'admin' },
    { id: 'STU-001', role: 'student' },
    { id: 'PAR-001', role: 'parent' },
    null,
  ])
    assert.throws(() => ask('staffAttendance', '', {}, { user }), { status: 403 })
  const staff = (values = {}) => ask('staffAttendance', 'Mark teacher Taylor late', values, { user: admin })
  for (const invalid of [{ teacherId: 'STU-001' }, { date: '2026-07-01' }, { status: 'excused' }])
    assert.equal(staff(invalid).change, undefined)
  const before = db.prepare('SELECT total_changes() n').get().n
  const { path, method, data, rows } = staff().change
  assert.equal(path, 'staffattendance')
  assert.deepEqual(data, {
    sessionId: 'ACY-001',
    date,
    records: [{ teacherId: 'TCH-001', status: 'late', previous: 'excused' }],
  })
  assert.match(rows.flat().join(' '), /Taylor.*Excused → Late/)
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before)
  editRecord(db, method, path, null, data)
  assert.equal(staff().change, undefined)
  assert.throws(() => editRecord(db, method, path, null, data), { status: 409 })
})

test('whole-class actions skip approved leave and allow individual corrections without exposing reasons', (t) => {
  const { db, ask } = setup(t)
  db.exec(`INSERT INTO student_leave_requests (id,studentId,type,startDate,endDate,reason,submittedAt,status,resolvedAt)
    VALUES('LEV-001','STU-003','sick','2026-03-10','2026-03-10','private reason','2026-03-10','approved','2026-03-10')`)
  for (const user of [teacher, admin]) {
    const preview = ask('attendance', 'Mark all West absent', {}, { user })
    assert.equal(preview.change, undefined)
    assert.match(preview.hint, /approved leave/)
    const single = ask('attendance', 'Mark STU-003 excused', {}, { user })
    assert.match(single.change.warning, /approved leave/)
    assert.doesNotMatch(JSON.stringify(single), /private reason/)
    db.exec("UPDATE student_leave_requests SET status='declined'")
    assert.deepEqual(ask('attendance', 'Mark all West absent', {}, { user }).change.data.records, [
      { studentId: 'STU-003', previous: null, status: 'absent' },
    ])
    db.exec("UPDATE student_leave_requests SET status='approved'")
  }
})
