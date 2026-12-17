import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as send } from './extensions.mjs'
import { edit as family } from './care.mjs'
import { edit as wellbeing } from './wellbeing.mjs'
import { edit as campus } from './campus.mjs'
import { edit as bus, read as routes } from './connect.mjs'
import { edit as fleet } from './fleet.mjs'
import { daily } from './safetyplus.mjs'
import { trace } from './audit.mjs'
import { readDetail } from './connect.mjs'

const admin = { id: 'ADM-001', role: 'admin' },
  parent = { id: 'PAR-001', role: 'parent' },
  other = { id: 'PAR-002', role: 'parent' }
const studentId = 'STU-001',
  teacher = { id: 'TCH-001', role: 'teacher' }
const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
const when = (minutes) => new Date(Date.now() + minutes * 60000).toISOString()
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: true,
    bootstrap: { admin: hash, parent: hash, teacher: hash, student: hash, transporter: hash },
  })
  t.after(() => db.close())
  let next = 0
  function officer(...grants) {
    const n = ++next
    const id = 'OFC-00' + n,
      roleId = 'ACL-00' + n
    db.prepare("INSERT INTO users(id,name,role,password) VALUES(?,?,'admin',?)").run(id, 'Member ' + n, hash)
    db.prepare('INSERT INTO access_roles(id,name,grants) VALUES(?,?,?)').run(
      roleId,
      'Team ' + n,
      JSON.stringify(grants),
    )
    db.prepare('INSERT INTO office_members(userId,roleId,enabled) VALUES(?,?,1)').run(id, roleId)
    return { id, role: 'admin' }
  }
  const state = (u) => readState(db, true, u.id).extras ?? {}
  const post = (user, page, action, fields = {}) => send(db, user, { page, action, ...fields })
  const care = (u, a, i) => post(u, 'followups', a, i)
  const health = (u, action, input) => wellbeing(db, u, 'POST', 'wellbeing', null, { ...input, action })
  return { db, officer, state, post, care, health }
}

test('Gate requires current contact consent, verifiable release and receipts limited to linked parents', async (t) => {
  const { db, officer, state, post } = setup(t)
  const guard = officer('gate')
  const entry = (a, p) => post(guard, 'gate', a, p)
  const input = {
    studentId,
    name: 'Sam',
    relationship: 'Uncle',
    phone: '+12025550104',
    pickup: true,
    untilDate: '2099-12-31',
  }
  family(db, parent, 'POST', 'safety', null, input)
  await entry('entry', { studentId })
  await assert.rejects(entry('entry', { studentId }), { status: 409 })
  const release = { studentId, id: 1, contactId: 'ECT-001', checked: true, revision: 2 }
  await assert.rejects(entry('handoff', release), { status: 409 })
  family(db, admin, 'PATCH', 'safety', 'ECT-001', { action: 'Verified', revision: 1, checked: true })
  assert.equal(state(guard).gate.contacts[0].phone, undefined)
  await assert.rejects(entry('handoff', { ...release, checked: false }), { status: 400 })
  await assert.rejects(post(parent, 'gate', 'handoff', release), { status: 403 })
  await entry('handoff', release)
  await assert.rejects(entry('handoff', release), { status: 409 })
  assert.equal(state(parent).gate.receipts[0].contact, 'Sam')
  assert.equal(state(other).gate.receipts.length, 0)
  await entry('incident', { title: 'A', detail: 'Gate record' })
  await entry('resolve', { id: 1, detail: 'Completed' })
  assert.equal(state(parent).gate.incidents, undefined)
  await post(parent, 'gate', 'seen', { id: 1 })
  db.prepare('DELETE FROM parent_students WHERE parentId=? AND studentId=?').run(parent.id, studentId)
  assert.equal(state(parent).gate.receipts.length, 0)
  assert.equal(state(guard).gate.contacts.length, 0)
})
test('Restricted referral escalation changes reviewer access at deadline and retains recorded steps', async (t) => {
  const { db, officer, state, post } = setup(t)
  const a = officer('safeguarding'),
    b = officer('safeguarding'),
    c = officer('safeguarding')
  const step = (u, action, input) => post(u, 'safeguarding', action, input)
  await step(a, 'refer', {
    studentId,
    detail: 'Confidential',
    ownerId: a.id,
    reviewerId: b.id,
    deadline: when(10),
  })
  assert.equal(state(b).safeguarding.cases.length, 0)
  await assert.rejects(step(c, 'Action', { id: 1, revision: 1, detail: 'Denied' }), { status: 403 })
  await step(a, 'Action', { id: 1, revision: 1, detail: 'Checked' })
  db.prepare('UPDATE protection_cases SET deadline=?').run(when(-1))
  assert.equal(state(b).safeguarding.cases[0].steps[0].detail, 'Checked')
  daily(db)
  await step(b, 'Close', { id: 1, revision: 2, detail: 'Resolved' })
  assert.ok(state(a).safeguarding.cases[0].closed)
  assert.equal(state(c).safeguarding.cases.length, 0)
  assert.equal(state(admin).safeguarding.cases.length, 0)
})
test('Visitor check-in consumes one approved booking and only the designated host can review', async (t) => {
  const { db, officer, state, care } = setup(t)
  const desk = officer('visitors')
  await care(desk, 'book', {
    name: 'Visitor',
    phone: '1234',
    purpose: 'Appointment',
    expected: when(30),
    hostId: teacher.id,
  })
  db.prepare('UPDATE visitor_bookings SET expected=?').run(when(0))
  assert.equal(state(teacher).followups.bookings[0].phone, undefined)
  await assert.rejects(care(desk, 'arrive', { id: 1 }), { status: 409 })
  await assert.rejects(care(admin, 'review', { id: 1, decision: 'Approve' }), { status: 403 })
  await care(teacher, 'review', { id: 1, decision: 'Approve' })
  await care(desk, 'arrive', { id: 1, badge: 'V1' })
  await assert.rejects(care(desk, 'arrive', { id: 1 }), { status: 409 })
  assert.equal(
    db.prepare('SELECT name FROM campus_visits WHERE id=?').get(state(desk).followups.bookings[0].visitId)
      .name,
    'Visitor',
  )
})
test('Resident outing keeps bed assigned, discipline ownership is scoped and resolved cases close', async (t) => {
  const { db, officer, state, care, health } = setup(t)
  const warden = officer('residence'),
    deputy = officer('discipline')
  campus(db, admin, 'POST', 'rooms', null, { name: '1', building: 'East', capacity: 2 })
  campus(db, admin, 'POST', 'stays', null, { studentId, roomId: 'ROM-001', bed: 1 })
  await care(warden, 'pass', { stayId: 'STY-001', place: 'Library', due: when(60) })
  const release = () => campus(db, admin, 'PATCH', 'stays', 'STY-001', { release: true })
  assert.throws(release, { status: 409 })
  await care(warden, 'return', { id: 1 })
  release()
  const date = when(0).slice(0, 10)
  health(deputy, 'incident', { studentId, area: 'discipline', date, title: 'Case', detail: 'Record' })
  const assignment = { id: 1, revision: 0, ownerId: deputy.id, due: date }
  await assert.rejects(care(warden, 'assign', assignment), { status: 403 })
  await care(deputy, 'assign', assignment)
  await assert.rejects(care(deputy, 'assign', assignment), { status: 409 })
  assert.equal(state(deputy).followups.cases[0].ownerId, deputy.id)
  assert.equal(state(warden).followups.cases, undefined)
  health(deputy, 'resolve', { id: 1, area: 'discipline', resolution: 'Closed' })
  assert.equal(state(deputy).followups.cases.length, 0)
})
test('Recurring appointments respect duration and roll back the full series on a later conflict', async (t) => {
  const { officer, state, care, health } = setup(t)
  const counselor = officer('counseling')
  const first = when(60),
    second = new Date(Date.parse(first) + 7 * 86400000).toISOString()
  health(counselor, 'schedule', { studentId, startsAt: second, place: 'Room', duration: 60 })
  const series = {
    studentId,
    times: [first, second].map((x) => new Date(Date.parse(x) + 45 * 60000).toISOString()),
    duration: 45,
    period: 7,
    place: 'Room',
  }
  await assert.rejects(care(counselor, 'appointments', series), { status: 409 })
  assert.equal(state(counselor).followups.appointments.length, 1)
  await care(counselor, 'appointments', {
    ...series,
    times: series.times.map((x) => new Date(Date.parse(x) + 15 * 60000).toISOString()),
  })
  assert.equal(state(counselor).followups.appointments.length, 3)
})
test('Scheduled doses check current consent and cannot be double recorded', async (t) => {
  const { db, officer, state, care, health } = setup(t)
  const nurse = officer('clinic')
  health(nurse, 'medication', {
    studentId,
    medication: 'Medication',
    directions: 'As directed',
    untilDate: '2099-01-01',
  })
  const times = [when(60), when(1500), when(2940)]
  await assert.rejects(care(nurse, 'schedule', { id: 1, revision: 1, times }), { status: 409 })
  health(parent, 'consent', { id: 1, revision: 1, decision: 'Approved' })
  await care(nurse, 'schedule', { id: 1, revision: 2, times })
  assert.equal(state(nurse).followups.schedule.length, 3)
  const dose = { id: 1, revision: 3, detail: 'Recorded' }
  await assert.rejects(care(nurse, 'dose', dose), { status: 409 })
  assert.throws(() => health(nurse, 'dose', dose), { status: 409 })
  db.prepare('UPDATE clinic_schedule SET due=? WHERE id=1').run(when(-90))
  await care(nurse, 'dose', dose)
  await assert.rejects(care(nurse, 'dose', dose), { status: 409 })
  db.prepare('UPDATE clinic_schedule SET due=? WHERE id=2').run(when(-60))
  await care(nurse, 'missed', { ...dose, id: 2, revision: 4 })
  db.prepare('UPDATE clinic_schedule SET due=? WHERE id=3').run(when(-30))
  health(parent, 'withdraw', { id: 1, revision: 5 })
  await assert.rejects(care(nurse, 'dose', { ...dose, id: 3, revision: 6 }), { status: 409 })
  assert.ok(state(nurse).followups.schedule[1].skipped)
  assert.equal(state(parent).followups, undefined)
})
test('Substitute access, handover, leg checks, vehicle defect clearance and automatic restoration', async (t) => {
  const { db, officer, state, post } = setup(t)
  const manager = officer('fleet'),
    driver = { id: 'DRV-001', role: 'transporter' },
    cover = { id: 'DRV-002', role: 'transporter' }
  db.prepare("INSERT INTO users(id,name,role,password) VALUES(?,'Cover','transporter',?)").run(cover.id, hash)
  db.prepare('INSERT INTO transporter_accounts(userId,phone) VALUES(?,?)').run(cover.id, '2025550121')
  db.prepare('UPDATE transporter_accounts SET phone=? WHERE userId=?').run('2025550188', driver.id)
  const vehicleId = 'VEH-001',
    routeId = 'RTE-001'
  editRecord(db, 'POST', 'vehicles', null, { name: 'Shuttle', plate: 'ABC', capacity: 5 })
  editRecord(db, 'POST', 'routes', null, { name: 'North', vehicleId, stops: [{ name: 'Park' }] })
  editRecord(db, 'POST', 'riders', null, { routeId, stopId: 'STP-001', studentId })
  db.prepare('INSERT INTO transporter_routes VALUES(?,?)').run(driver.id, routeId)
  const change = (u, a, i) => post(u, 'shifts', a, i)
  const shift = {
    driverId: cover.id,
    routeId,
    starts: 'now',
    ends: when(90),
    leg: 'pickup',
    handover: 'Keys at office',
  }
  const assigned = (person) => readState(db, true, person.id).routes[0]?.transporter
  const regular = assigned(admin)
  assert.equal(regular.phone, '2025550188')
  assert.equal(regular.onShift, false)
  assert.deepEqual(assigned(driver), regular)
  assert.equal(assigned(officer('transport')), undefined)
  await change(manager, 'shift', shift)
  const replacement = { name: 'Cover', phone: '2025550121', onShift: true }
  assert.deepEqual(assigned(admin), replacement)
  assert.deepEqual(assigned(cover), replacement)
  assert.equal(assigned(driver), undefined)
  await assert.rejects(change(manager, 'shift', shift), { status: 409 })
  assert.equal(routes(db, driver).connect.buses.length, 0)
  assert.equal(state(driver).shifts.routes.length, 0)
  assert.equal(readState(db, true, cover.id).students.length, 1)
  const start = (leg) =>
    bus(db, cover, 'PATCH', 'tracking', routeId, {
      action: 'start',
      vehicleId,
      leg,
      lease: randomUUID(),
      latitude: 1,
      longitude: 2,
      accuracy: 5,
      capturedAt: Date.now(),
    })
  assert.throws(() => start('pickup'), { status: 409 })
  await change(cover, 'accept', { id: 1 })
  const inspect = { routeId, vehicleId, leg: 'pickup', checks: state(cover).shifts.items.map(() => 'Pass') }
  await change(cover, 'inspect', { ...inspect, checks: inspect.checks.with(2, 'Fail'), defect: 'Lights' })
  const repair = { id: 1, clearance: 'Replaced and verified' }
  await assert.rejects(change(cover, 'clear', repair), { status: 403 })
  assert.throws(() => start('pickup'), { status: 409 })
  await change(manager, 'clear', repair)
  assert.throws(() => start('pickup'), { status: 409 })
  await change(cover, 'inspect', inspect)
  assert.throws(() => start('dropoff'), { status: 409 })
  start('pickup')
  db.prepare('UPDATE driver_shifts SET ends=?').run(when(-1))
  assert.deepEqual(assigned(admin), regular)
  assert.deepEqual(assigned(driver), regular)
  assert.equal(assigned(cover), undefined)
  assert.equal(routes(db, driver).connect.buses.length, 1)
  assert.equal(readDetail(db, driver, 'tracking', routeId).position, null)
  assert.equal(readState(db, true, cover.id).students.length, 0)
  assert.throws(() => fleet(db, cover, 'POST', 'fleet', null, { action: 'sos', routeId }), { status: 403 })
})

test('Auditing restricted referrals omits the student and maps referential integrity conflicts', async (t) => {
  const { db } = setup(t)
  await trace(
    db,
    admin,
    '/api/safeguarding',
    'POST',
    { studentId, action: 'refer', detail: 'Private' },
    async () => ({}),
  )
  const row = db.prepare("SELECT * FROM audit_events WHERE resource='safeguarding'").get()
  assert.equal(row.target, '')
  assert.ok(!JSON.stringify(row).includes('Private'))
  await assert.rejects(
    trace(db, admin, '/api/students', 'POST', {}, async () => {
      db.prepare('INSERT INTO parent_students VALUES(?,?)').run('PAR-100000', 'STU-100000')
    }),
    { status: 409 },
  )
})
