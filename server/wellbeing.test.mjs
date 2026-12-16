import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as campus } from './campus.mjs'
import { edit as control } from './control.mjs'
import { edit, read } from './wellbeing.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const student = { id: 'STU-001', role: 'student' }
const peer = { id: 'STU-002', role: 'student' }
const parent = { id: 'PAR-001', role: 'parent' }
const other = { id: 'PAR-002', role: 'parent' }
const teacher = { id: 'TCH-001', role: 'teacher' }
const today = new Date().toISOString().slice(0, 10)
const password = () => randomBytes(3).toString('hex')

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'school@example.test', password: password() },
  })
  t.after(() => db.close())
  const add = (collection, data) => editRecord(db, 'POST', collection, null, data)
  add('students', { name: 'Mina' })
  add('students', { name: 'Sam' })
  add('parents', { name: 'Mina Family', studentIds: [student.id] })
  add('parents', { name: 'Sam Family', studentIds: [peer.id] })
  add('teachers', { name: 'Tutor' })
  function officer(grant) {
    const name = 'Test ' + grant
    control(db, admin, 'POST', 'accessroles', null, { name, grants: [grant] })
    const roleId = db.prepare('SELECT id FROM access_roles WHERE name=?').get(name).id
    const email = grant + '@example.test'
    control(db, admin, 'POST', 'officers', null, { name, email, password: password(), roleId, enabled: true })
    return { ...db.prepare('SELECT id,role FROM users WHERE email=?').get(email), roleId }
  }
  const send = (user, action, data = {}) => edit(db, user, 'POST', 'wellbeing', null, { ...data, action })
  const state = (user) => readState(db, false, user.id).wellbeing
  return { db, send, state, officer }
}

test('clinic keeps internal notes private, rechecks family links and live staff grants', (t) => {
  const { db, send, state, officer } = setup(t)
  const nurse = officer('clinic')
  const profile = { studentId: student.id, allergies: 'Pollen', history: 'One\nTwo', revision: 0 }
  send(nurse, 'profile', profile)
  assert.throws(() => send(admin, 'profile', profile), { status: 409 })
  send(nurse, 'visit', { studentId: student.id, reason: 'Visit', treatment: 'Rest', privateNote: 'Internal' })
  send(nurse, 'visit', { studentId: peer.id, reason: 'Peer', treatment: 'Water' })
  for (const family of [student, parent]) {
    const data = state(family).clinic
    assert.equal(data.profiles[0].history, profile.history)
    assert.equal(data.visits.length, 1)
    assert.equal(data.visits[0].reason, 'Visit')
    assert.ok(!Object.hasOwn(data.visits[0], 'privateNote'))
    assert.throws(() => send(family, 'profile', profile), { status: 403 })
  }
  assert.deepEqual(Object.keys(state(nurse)), ['clinic'])
  assert.equal(state(nurse).clinic.visits[1].privateNote, 'Internal')
  assert.equal(state(peer).clinic.profiles.length, 0)
  assert.equal(state(other).clinic.visits[0].reason, 'Peer')
  assert.equal(state(teacher), undefined)
  assert.throws(() => editRecord(db, 'DELETE', 'students', student.id, {}), { status: 409 })
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.equal(state(parent).clinic.visits.length, 0)
  control(db, admin, 'PATCH', 'accessroles', nurse.roleId, {
    name: 'Warden test',
    grants: ['residence'],
    revision: 1,
  })
  assert.equal(state(nurse).clinic, undefined)
  assert.throws(() => send(nurse, 'profile', profile), { status: 403 })
  db.prepare('UPDATE office_members SET enabled=0 WHERE userId=?').run(nurse.id)
  assert.throws(() => read(db, nurse), { status: 403 })
  assert.throws(() => send(nurse, 'roll'), { status: 403 })
})

test('medication logs enforce current parental approval, revision, expiry, revocation and unlinking', (t) => {
  const { db, send, state } = setup(t)
  const plan = { studentId: student.id, medication: 'Example', directions: 'As directed', untilDate: today }
  const dose = { id: 1, revision: 1, detail: 'Recorded dose' }
  const consent = { id: 1, revision: 1, decision: 'Approved' }
  send(admin, 'medication', plan)
  for (const actor of [student, other, admin])
    assert.throws(() => send(actor, 'consent', consent), { status: 403 })
  assert.throws(() => send(admin, 'dose', dose), { status: 409 })
  send(parent, 'consent', consent)
  assert.throws(() => send(parent, 'consent', consent), { status: 409 })
  assert.throws(() => send(parent, 'dose', { ...dose, revision: 2 }), { status: 403 })
  send(admin, 'dose', { ...dose, revision: 2 })
  assert.throws(() => send(admin, 'dose', { ...dose, revision: 2 }), { status: 409 })
  assert.equal(state(student).clinic.doses.length, 1)
  assert.equal(state(other).clinic.doses.length, 0)
  assert.equal(state(parent).clinic.medications[0].signedBy, 'Mina Family')
  send(parent, 'withdraw', { id: 1, revision: 3 })
  assert.throws(() => send(admin, 'dose', { ...dose, revision: 4 }), { status: 409 })
  send(admin, 'medication', plan)
  send(parent, 'consent', { ...consent, id: 2, decision: 'Declined' })
  assert.throws(() => send(admin, 'dose', { ...dose, id: 2, revision: 2 }), { status: 409 })
  send(admin, 'medication', plan)
  send(parent, 'consent', { ...consent, id: 3 })
  db.prepare("UPDATE clinic_medications SET untilDate='2020-01-01' WHERE id=3").run()
  assert.equal(state(student).clinic.medications[0].status, 'Expired')
  assert.throws(() => send(admin, 'dose', { ...dose, id: 3, revision: 2 }), { status: 409 })
  send(admin, 'medication', plan)
  send(parent, 'consent', { ...consent, id: 4 })
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.equal(state(student).clinic.medications[0].status, 'Withdrawn')
  assert.equal(state(parent).clinic.doses.length, 0)
  assert.throws(() => send(admin, 'dose', { ...dose, id: 4, revision: 3 }), { status: 409 })
})

test('specialist queue prevents overlapping times and keeps notes with the assigned counselor', (t) => {
  const { db, send, state, officer } = setup(t)
  const counselor = officer('counseling')
  const start = Date.now() + 86400000
  const slot = { startsAt: new Date(start).toISOString(), place: 'Office' }
  const request = { topic: 'Exam stress' }
  send(student, 'request', request)
  assert.throws(() => send(student, 'request', request), { status: 409 })
  assert.throws(() => send(parent, 'request', request), { status: 403 })
  assert.equal(state(parent).counseling, undefined)
  assert.equal(state(counselor).counseling.appointments[0].topic, request.topic)
  assert.equal(state(counselor).clinic, undefined)
  send(counselor, 'schedule', { id: 1, revision: 1, ...slot })
  assert.throws(() => send(admin, 'schedule', { id: 1, revision: 1, ...slot }), { status: 403 })
  assert.throws(
    () =>
      send(counselor, 'schedule', {
        ...slot,
        studentId: peer.id,
        startsAt: new Date(start + 60000).toISOString(),
      }),
    { status: 409 },
  )
  assert.throws(() => send(admin, 'schedule', { ...slot, studentId: student.id }), { status: 409 })
  send(counselor, 'schedule', {
    ...slot,
    studentId: peer.id,
    startsAt: new Date(start + 30 * 60000).toISOString(),
  })
  const detail = { id: 1, revision: 2, detail: 'Protected note' }
  send(counselor, 'note', detail)
  assert.equal(state(counselor).counseling.notes[0].detail, detail.detail)
  for (const person of [student, parent, peer, admin, teacher]) {
    assert.throws(() => send(person, 'note', detail), { status: 403 })
    assert.ok(!JSON.stringify(readState(db, false, person.id)).includes(detail.detail))
  }
  assert.equal(state(student).counseling.appointments[0].place, 'Office')
  assert.throws(() => send(peer, 'cancel', detail), { status: 403 })
  assert.throws(() => send(counselor, 'complete', detail), { status: 409 })
  db.prepare("UPDATE counselor_appointments SET startsAt='2020-01-01T12:00:00.000Z' WHERE id=1").run()
  send(counselor, 'complete', detail)
  assert.equal(state(student).counseling.appointments[0].status, 'Completed')
  send(peer, 'cancel', { id: 2, revision: 1 })
  assert.equal(state(peer).counseling.appointments[0].status, 'Cancelled')
})

test('hostel roll calls are atomic, track current stays, and separate incidents from discipline', (t) => {
  const { db, send, state, officer } = setup(t)
  const warden = officer('residence')
  const deputy = officer('discipline')
  campus(db, admin, 'POST', 'rooms', null, { name: '102', building: 'East', capacity: 2 })
  campus(db, admin, 'POST', 'stays', null, { roomId: 'ROM-001', bed: 1, studentId: student.id })
  const row = { stayId: 'STY-001', status: 'Present', revision: 0 }
  const roll = { date: today, period: 'Morning', records: [row] }
  assert.throws(() => send(deputy, 'roll', roll), { status: 403 })
  assert.throws(() => send(warden, 'roll', { ...roll, records: [row, { ...row, stayId: 'STY-002' }] }), {
    status: 409,
  })
  assert.equal(state(warden).roll.length, 0)
  send(warden, 'roll', roll)
  assert.throws(() => send(warden, 'roll', roll), { status: 409 })
  send(warden, 'roll', { ...roll, records: [{ ...row, status: 'Excused', revision: 1 }] })
  assert.equal(state(warden).roll[0].status, 'Excused')
  const incident = {
    area: 'residence',
    studentId: student.id,
    stayId: row.stayId,
    title: 'Late arrival',
    detail: 'Reported',
    date: today,
  }
  send(warden, 'incident', incident)
  send(deputy, 'incident', { ...incident, area: 'discipline' })
  assert.equal(state(deputy).residence, undefined)
  assert.equal(state(warden).discipline, undefined)
  assert.equal(state(parent).residence, undefined)
  assert.equal(state(student).discipline, undefined)
  const resolution = { area: 'discipline', id: 2, resolution: 'Reviewed' }
  assert.throws(() => send(warden, 'resolve', resolution), { status: 403 })
  assert.throws(() => send(warden, 'resolve', { ...resolution, area: 'residence' }), { status: 409 })
  send(deputy, 'resolve', resolution)
  assert.equal(state(deputy).discipline[0].resolution, 'Reviewed')
  assert.throws(() => send(deputy, 'resolve', resolution), { status: 409 })
  campus(db, admin, 'PATCH', 'stays', row.stayId, { release: true })
  assert.throws(() => send(warden, 'roll', { ...roll, period: 'Evening' }), { status: 409 })
  assert.throws(() => send(warden, 'incident', incident), { status: 409 })
  assert.equal(state(warden).residence.length, 1)
})
