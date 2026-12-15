import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { read, edit } from './checkin.mjs'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  for (const name of ['Oak', 'Ash']) add('classes', { name })
  for (const name of ['Math', 'Art']) add('subjects', { name, classIds: ['CLS-001', 'CLS-002'] })
  add('teachers', { name: 'Alex', subjectIds: ['SUB-001'] })
  add('teachers', { name: 'Casey', subjectIds: ['SUB-002'] })
  add('teachers', { name: 'Dana' })
  add('students', { name: 'Sam', classId: 'CLS-001' })
  add('students', { name: 'Chris', classId: 'CLS-002' })
  const [admin, t1, t2, t3, s1, s2] = db.prepare('SELECT id,role FROM users ORDER BY rowid').all()
  const { session, date } = read(db, admin).checkin
  const sessionId = session.id
  const period = {
    sessionId,
    classId: 'CLS-001',
    subjectId: 'SUB-001',
    room: 'East',
    day: new Date(date + 'T12:00Z').getUTCDay() || 7,
    startTime: '09:00',
    endTime: '09:40',
  }
  const save = (u, collection, data, id, req) => edit(db, u, id ? 'PATCH' : 'POST', collection, id, data, req)
  const window = (audience, mode = 'qr') =>
    save(admin, 'checkin', { action: 'open', mode, audience, minutes: 10 })
  const info = (u) => read(db, u).checkin
  return { db, add, admin, t1, t2, t3, s1, s2, sessionId, date, period, save, window, info }
}

test('rotating QR codes are restricted to the correct roster and mark each signed-in user once', async (t) => {
  const { db, admin, s1, s2, t1, sessionId, date, save, window, info, add } = setup(t)
  await assert.rejects(save(s1, 'checkin', { action: 'open' }), { status: 403 })
  assert.equal(info({ role: 'parent' }), undefined)
  await window('CLS-001')
  const { code } = info(admin).window
  assert.equal(code.length, 16)
  assert.equal(info(s1).window.code, undefined)
  assert.equal(info(s2).window, undefined)
  assert.equal(info(t1).window, undefined)
  assert.equal(info(s1).scans, undefined)
  await assert.rejects(save(s2, 'checkin', { action: 'scan', code }), { status: 403 })
  await assert.rejects(save(s1, 'checkin', { action: 'scan', code: '0000000000000000' }), { status: 403 })
  const scan = (user) => save(user, 'checkin', { action: 'scan', code: info(admin).window.code })
  await scan(s1)
  assert.equal(info(s1).status, 'present')
  await assert.rejects(scan(s1), { status: 409 })
  db.exec('DELETE FROM attendance')
  await assert.rejects(scan(s1), { status: 409 })
  add('attendance', {
    sessionId,
    date,
    classId: 'CLS-002',
    records: [{ studentId: s2.id, status: 'absent' }],
  })
  await window('students')
  await assert.rejects(scan(s2), { status: 409 })
  assert.equal(info(s2).status, 'absent')
  await window('teachers')
  await assert.rejects(save(t1, 'checkin', { action: 'scan', code }), { status: 403 })
  await scan(t1)
  assert.equal(info(t1).status, 'present')
  assert.equal(info(admin).scans.length, 2)
  await save(admin, 'checkin', { action: 'close' })
  assert.equal(info(admin).window, undefined)
})
test('passkey challenges require a secure matching origin, bound login and valid device signature', async (t) => {
  const { admin, s1, save, info, window } = setup(t)
  const req = {
    headers: {
      origin: 'https://school.example',
      host: 'school.example',
      cookie: 'classwell_auth=' + randomBytes(32).toString('hex'),
    },
  }
  const register = (data, headers = req.headers) => save(s1, 'checkin', data, null, { headers })
  await assert.rejects(register({ action: 'enroll' }, { ...req.headers, origin: 'https://other.example' }), {
    status: 403,
  })
  await register({ action: 'enroll' })
  const opt = info(s1).options
  assert.equal(opt.rp.id, 'school.example')
  assert.equal(opt.authenticatorSelection.userVerification, 'required')
  assert.equal(info(admin).options, undefined)
  await assert.rejects(
    register(
      { action: 'enrolled', response: {} },
      { ...req.headers, cookie: 'classwell_auth=' + randomBytes(32).toString('hex') },
    ),
    { status: 409 },
  )
  await assert.rejects(register({ action: 'enrolled', response: {} }), { status: 403 })
  await window('students', 'both')
  await assert.rejects(save(s1, 'checkin', { action: 'scan', code: info(admin).window.code }), {
    status: 403,
  })
  assert.equal(info(s1).status, undefined)
})
test('timetable generation validates rooms, subject-linked teachers and classes atomically', async (t) => {
  const { admin, save, sessionId, t1, period, db } = setup(t)
  const generate = (periods) => save(admin, 'generate', { periods, sessionId })
  await assert.rejects(save(t1, 'generate', { periods: [period], sessionId }), { status: 403 })
  await assert.rejects(generate([period, { ...period, classId: 'CLS-002', room: 'Other' }]), { status: 409 })
  await assert.rejects(
    generate([period, { ...period, classId: 'CLS-002', subjectId: 'SUB-002', room: 'east' }]),
    { status: 409 },
  )
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM periods').get().n, 0)
  await generate([period, { ...period, startTime: '09:40', endTime: '10:10' }])
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM periods').get().n, 2)
  await assert.rejects(generate([period]), { status: 409 })
})
test('one-off substitute requests validate date, leave, schedule conflicts, privacy and acceptance', async (t) => {
  const { admin, t1, t2, t3, s1, date, save, period, add, info, db } = setup(t)
  add('periods', period)
  add('periods', { ...period, classId: 'CLS-002', subjectId: 'SUB-002', room: 'West' })
  const submit = { periodId: 'PRD-001', date, note: 'Private note' }
  await assert.rejects(save(t3, 'substitutes', submit), { status: 400 })
  await assert.rejects(save(t2, 'substitutes', { ...submit, teacherId: t1.id }), { status: 403 })
  await save(t1, 'substitutes', submit)
  await assert.rejects(save(t1, 'substitutes', submit), { status: 409 })
  const [row] = info(admin).covers
  assert.equal(info(t2).covers.length, 0)
  assert.throws(() => editRecord(db, 'DELETE', 'periods', submit.periodId, {}), { status: 409 })
  const offer = (teacher) =>
    save(admin, 'substitutes', { status: 'Offered', substituteId: teacher.id, revision: 1 }, row.id)
  await assert.rejects(offer(t2), { status: 409 })
  db.prepare("INSERT INTO leave_requests VALUES ('LEV-001',?,'sick',?,?,'Private',?,'approved','',?)").run(
    t3.id,
    date,
    date,
    date,
    date,
  )
  await assert.rejects(offer(t3), { status: 409 })
  db.exec('DELETE FROM leave_requests')
  await offer(t3)
  assert.equal(info(t3).covers[0].note, '')
  assert.equal(info(s1).covers.length, 0)
  await assert.rejects(save(t2, 'substitutes', { status: 'Accepted', revision: 2 }, row.id), { status: 404 })
  await save(t3, 'substitutes', { status: 'Accepted', revision: 2 }, row.id)
  assert.equal(info(t1).covers[0].status, 'Accepted')
  assert.equal(db.prepare('SELECT 1 FROM teacher_subjects WHERE teacherId=?').get(t3.id), undefined)
  await save(admin, 'substitutes', { status: 'Cancelled', revision: 3 }, row.id)
  editRecord(db, 'DELETE', 'periods', submit.periodId, {})
  assert.equal(info(t3).covers[0].status, 'Cancelled')
})
