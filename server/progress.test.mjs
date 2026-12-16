import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { read } from './progress.mjs'

test('teacher self-service scopes attendance, payslips and payment snapshots to one account', (t) => {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  const change = (collection, id, input) => editRecord(db, 'PATCH', collection, id, input)
  const { sessionId, date } = db
    .prepare('SELECT id AS sessionId,startDate AS date FROM academic_sessions WHERE active=1')
    .get()
  add('academics', { name: 'Earlier', startDate: '2001-01-01', endDate: '2001-12-31' })
  const bands = [
    { grade: 'Pass', min: 75.5 },
    { grade: 'Review', min: 0 },
  ]
  add('grading', { sessionId, bands })
  for (const name of ['Amber', 'Bill']) add('teachers', { name })
  const [a, b] = db.prepare("SELECT id,role,name FROM users WHERE role='teacher' ORDER BY name").all()
  add('staffattendance', {
    sessionId,
    date,
    records: [
      { teacherId: a.id, status: 'late' },
      { teacherId: b.id, status: 'absent' },
    ],
  })
  add('staffattendance', {
    sessionId: 'ACY-002',
    date: '2001-02-12',
    records: [{ teacherId: a.id, status: 'present' }],
  })
  const fields = {
    sessionId,
    month: date.slice(0, 7),
    baseMinor: 50000,
    allowancesMinor: 405,
    deductionsMinor: 150,
  }
  add('payroll', { ...fields, teacherId: a.id })
  add('payroll', { ...fields, teacherId: b.id, baseMinor: 98765 })
  const pending = read(db, a).myStaff
  assert.equal(pending.slips.length, 1)
  assert.equal(pending.slips[0].status, 'pending')
  assert.equal(pending.slips[0].revision, undefined)
  assert.equal(pending.slips[0].netMinor, 50255)
  assert.deepEqual(pending.bands, bands)
  assert.equal(pending.sessions.length, 2)
  assert.deepEqual(
    pending.attendance.map((r) => r.status),
    ['late', 'present'],
  )
  change('payroll', pending.slips[0].id, {
    sessionId,
    revision: 1,
    status: 'paid',
    paidOn: date,
    paymentMethod: 'bank',
    reference: 'Private transfer',
  })
  add('staffattendance', { sessionId, date, records: [{ teacherId: a.id, status: 'excused' }] })
  change('teachers', a.id, { name: 'Renamed' })
  const paid = read(db, a).myStaff
  assert.equal(paid.attendance[0].status, 'excused')
  assert.equal(paid.slips[0].paidName, a.name)
  assert.equal(paid.slips[0].attendanceSnapshot.late, 1)
  assert.equal(paid.slips[0].status, 'paid')
  assert.equal(paid.slips[0].paymentMethod, 'bank')
  assert.equal(paid.slips[0].reference, 'Private transfer')
  const other = read(db, b).myStaff
  assert.equal(other.slips.length, 1)
  assert.equal(Object.hasOwn(other.slips[0], 'paymentMethod'), false)
  assert.equal(other.slips[0].teacherId, b.id)
  assert.equal(other.attendance.length, 1)
  assert.equal(other.attendance[0].status, 'absent')
  assert.ok(!JSON.stringify(other).includes('Private transfer'))
  for (const role of ['admin', 'student', 'parent', undefined])
    assert.deepEqual(read(db, { id: a.id, role }), {})
})
