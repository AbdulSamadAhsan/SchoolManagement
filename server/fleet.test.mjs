import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import * as dispatch from './dispatch.mjs'
import * as connect from './connect.mjs'
import { edit, read } from './fleet.mjs'

const admin = { role: 'admin', id: 'ADM-001' }
const driver = { role: 'transporter', id: 'DRV-001' }
const parent = { role: 'parent', id: 'PAR-001' }
const student = { role: 'student', id: 'STU-001' }
const day = (n = 0) => new Date(Date.now() + 86400000 * n).toISOString().slice(0, 10)
const vehicleId = 'VEH-001',
  routeId = 'RTE-001',
  stopId = 'STP-001',
  studentId = 'STU-001'
const ride = { vehicleId, routeId, stopId, studentId, day: day(), leg: 'pickup' }
const other = { ...ride, stopId: 'STP-002', studentId: 'STU-031' }

function setup(t) {
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const db = openDatabase({
    dbPath: ':memory:',
    demo: true,
    bootstrap: { admin: hash, teacher: hash, student: hash, parent: hash, transporter: hash },
  })
  t.after(() => db.close())
  const add = (k, data) => editRecord(db, 'POST', k, null, data)
  add('vehicles', { name: 'Shuttle', plate: '123', driver: 'Alex', capacity: 45 })
  add('vehicles', { name: 'Out of scope', plate: '456', capacity: 25 })
  add('routes', {
    name: 'North',
    vehicleId,
    stops: [
      { name: 'Park', pickup: '07:00', dropoff: '15:30' },
      { name: 'Lake', pickup: '07:20', dropoff: '15:15' },
      { name: 'Church', pickup: '07:30', dropoff: '15:00' },
    ],
  })
  add('routes', { name: 'South', vehicleId: 'VEH-002', stops: [{ name: 'Mall' }] })
  add('riders', { routeId, stopId, studentId })
  add('riders', { routeId, stopId: other.stopId, studentId: other.studentId })
  db.prepare('INSERT INTO transporter_routes VALUES (?,?)').run(driver.id, routeId)
  const post = (user, action, args = {}) => edit(db, user, 'POST', 'fleet', null, { ...args, action })
  const view = (user) => read(db, user).fleet
  const send = (action, input) => dispatch.edit(db, driver, 'POST', 'dispatch', null, { ...input, action })
  const start = (leg = 'pickup') => {
    connect.edit(db, driver, 'PATCH', 'tracking', routeId, {
      action: 'start',
      vehicleId,
      leg,
      lease: randomUUID(),
      latitude: 0,
      longitude: 0,
      accuracy: 2,
      capturedAt: Date.now(),
    })
    return connect.readDetail(db, driver, 'tracking', routeId).position.id
  }
  return { db, post, view, start, send }
}

test('stop changes preserve cancellations, original pickup, alerts and rider counts', (t) => {
  const { db, post, view, start, send } = setup(t)
  const changed = { ...ride, stopId: 'STP-002' }
  const move = (stopId) => editRecord(db, 'PATCH', 'riders', studentId, { routeId, stopId })
  const inbox = () => dispatch.read(db, parent).dispatch.items
  const mark = (user) => view(user).routes[0].marks.find((m) => m.studentId === studentId)
  post(parent, 'cancel', ride)
  const tripId = start()
  move(changed.stopId)
  for (const who of [admin, driver, parent]) {
    assert.equal(mark(who).status, 'cancelled')
    assert.equal(mark(who).place, 'Park')
  }
  send('trip', { ...changed, event: 'arrival', tripId })
  assert.equal(inbox().length, 0)
  assert.throws(() => send('trip', { ...changed, event: 'pickup', tripId }), { status: 409 })
  assert.throws(() => post(driver, 'confirm', changed), { status: 409 })
  post(parent, 'restore', changed)
  send('trip', { ...changed, event: 'pickup', tripId })
  const original = inbox()
  assert.equal(original.length, 1)
  move(stopId)
  for (const who of [admin, driver, parent]) {
    assert.equal(mark(who).status, 'confirmed')
    assert.equal(mark(who).place, 'Lake')
    assert.equal(mark(who).moved, true)
  }
  assert.equal(view(parent).routes[0].plans.pickup.visits[0].done, true)
  assert.throws(() => send('trip', { ...ride, event: 'pickup', tripId }), { status: 409 })
  assert.deepEqual(inbox(), original)
  assert.equal(view(driver).routes[0].sessions[0].pickups, 1)
  post(driver, 'no-show', other)
  post(driver, 'close', ride)
  assert.equal(view(driver).routes[0].runs[0].confirmed, 1)
})

test('changing routes or reassigning a rider retains decisions by day and direction', (t) => {
  const { db, post, view } = setup(t)
  const south = { ...ride, routeId: 'RTE-002', vehicleId: 'VEH-002', stopId: 'STP-004' }
  post(parent, 'cancel', { ...ride, day: day(2) })
  post(driver, 'confirm', ride)
  post(driver, 'no-show', { ...ride, leg: 'dropoff' })
  editRecord(db, 'PATCH', 'riders', studentId, south)
  assert.deepEqual(view(driver).routes[0].marks, [])
  const marks = view(parent).routes[0].marks
  assert.equal(marks.length, 3)
  assert.ok(marks.every((m) => m.place === 'North · Park'))
  assert.throws(() => post(admin, 'confirm', south), { status: 409 })
  post(parent, 'restore', { ...south, day: day(2) })
  post(admin, 'restore', { ...south, leg: 'dropoff' })
  post(admin, 'confirm', { ...south, leg: 'dropoff' })
  editRecord(db, 'DELETE', 'riders', studentId)
  editRecord(db, 'POST', 'riders', null, ride)
  assert.throws(() => post(driver, 'confirm', { ...ride, leg: 'dropoff' }), { status: 409 })
  const transferred = view(driver).routes[0].marks.find((m) => m.leg === 'dropoff')
  assert.equal(transferred.place, 'Previous route')
  assert.equal(transferred.stopId, null)
})

test('reconciliation locks a transferred cancellation through further assignment changes', (t) => {
  const { db, post, view } = setup(t)
  const south = { ...ride, routeId: 'RTE-002', vehicleId: 'VEH-002', stopId: 'STP-004' }
  post(parent, 'cancel', ride)
  editRecord(db, 'PATCH', 'riders', studentId, south)
  post(admin, 'close', south)
  assert.equal(view(admin).routes[1].runs[0].cancelled, 1)
  editRecord(db, 'PATCH', 'riders', studentId, ride)
  assert.equal(view(parent).routes[0].marks[0].locked, true)
  assert.throws(() => post(parent, 'restore', ride), { status: 409 })
  post(driver, 'confirm', other)
  post(driver, 'close', ride)
  assert.equal(view(driver).routes[0].runs[0].cancelled, 0)
})

test('a live direction governs dispatch and fleet for admin and driver, even with weak GPS', (t) => {
  const { db, post, view, start, send } = setup(t)
  for (const [leg, wrong] of [
    ['pickup', 'dropoff'],
    ['dropoff', 'pickup'],
  ]) {
    const tripId = start(leg)
    const wrongEvent = { ...other, leg: wrong, event: wrong, tripId, action: 'trip' }
    db.exec('UPDATE bus_positions SET accuracy=1000')
    assert.equal(view(driver).routes[0].liveLeg, leg)
    assert.equal(connect.readDetail(db, driver, 'tracking', routeId).position.leg, leg)
    for (const who of [driver, admin]) {
      for (const action of ['no-show', 'confirm', 'close']) {
        assert.throws(() => post(who, action, wrongEvent), { status: 409 })
      }
      assert.throws(() => dispatch.edit(db, who, 'POST', 'dispatch', null, wrongEvent), { status: 409 })
    }
    if (leg === 'pickup') {
      assert.throws(() => send('trip', { ...ride, event: wrong, tripId }), { status: 409 })
      assert.deepEqual(dispatch.read(db, parent).dispatch.items, [])
      post(parent, 'cancel', { ...ride, leg: wrong })
      post(parent, 'restore', { ...ride, leg: wrong })
    }
    assert.ok(!view(driver).routes[0].marks.some((m) => m.studentId === other.studentId))
    send('trip', { ...ride, event: leg, tripId })
    const session = view(driver).routes[0].sessions.find((s) => s.tripId === tripId)
    assert.equal(session[leg + 's'], 1)
    assert.equal(session[wrong + 's'], 0)
    connect.edit(db, driver, 'PATCH', 'tracking', routeId, { action: 'stop', tripId })
  }
  assert.deepEqual(
    dispatch.read(db, parent).dispatch.items.map((m) => m.topic),
    ['dropoff', 'pickup'],
  )
})
test('linked rides can be cancelled and restored for one day and leg only', (t) => {
  const { db, post, view } = setup(t)
  assert.equal(view(student), undefined)
  assert.equal(view(parent).routes.length, 1)
  assert.equal(view(parent).vehicles, undefined)
  assert.equal(view(parent).sos, undefined)
  assert.equal(view(parent).routes[0].plans.pickup.visits.length, 1)
  assert.doesNotMatch(JSON.stringify(view(parent)), /Lake|Church|STU-031/)
  assert.throws(() => post(parent, 'cancel', other), { status: 403 })
  assert.throws(() => post(parent, 'confirm', ride), { status: 403 })
  assert.throws(() => post(driver, 'cancel', ride), { status: 403 })
  assert.throws(() => post(parent, 'cancel', { ...ride, day: day(-1) }), { status: 400 })
  post(parent, 'cancel', { ...ride, day: day(1) })
  post(parent, 'cancel', ride)
  assert.equal(view(driver).routes[0].marks.length, 2)
  assert.equal(view(driver).alerts.length, 1)
  assert.throws(() => post(driver, 'confirm', ride), { status: 409 })
  assert.throws(() => post(driver, 'restore', ride), { status: 409 })
  post(driver, 'confirm', { ...ride, leg: 'dropoff' })
  post(parent, 'restore', ride)
  post(driver, 'confirm', ride)
  assert.throws(() => post(parent, 'cancel', ride), { status: 409 })
  assert.throws(() => post(driver, 'close', ride), { status: 409 })
  post(driver, 'no-show', other)
  post(driver, 'restore', other)
  post(driver, 'no-show', other)
  post(driver, 'close', ride)
  const run = view(driver).routes[0].runs[0]
  assert.equal(run.confirmed, 1)
  assert.equal(run.missing, 1)
  assert.equal(view(parent).routes[0].runs[0].missing, undefined)
  assert.throws(() => post(driver, 'restore', other), { status: 409 })
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.deepEqual(view(parent).routes, [])
  assert.throws(() => post(parent, 'restore', { ...ride, day: day(1) }), { status: 403 })
})
test('route order, arrival prediction, cancelled GPS checks, dispatch reconciliation and coordinate-free history', (t) => {
  const { db, post, view, start, send } = setup(t)
  const plan = (user) => view(user).routes[0].plans.pickup
  assert.equal(plan(driver).visits[0].time, '07:00')
  assert.equal(plan(parent).visits[0].eta, null)
  for (const [stopId, lon] of [
    ['STP-001', 0],
    ['STP-002', 0.04],
    ['STP-003', 0.01],
  ])
    dispatch.edit(db, admin, 'POST', 'dispatch', null, {
      action: 'pin',
      routeId,
      stopId,
      lat: 0,
      lon,
      radius: 100,
    })
  assert.deepEqual(
    plan(driver).visits.map((s) => s.name),
    ['Park', 'Church', 'Lake'],
  )
  assert.ok(plan(driver).saved > 0)
  const tripId = start()
  assert.equal(plan(parent).visits[0].eta, 0)
  assert.equal(view(parent).routes[0].plans.dropoff.visits[0].eta, null)
  post(parent, 'cancel', ride)
  dispatch.arrivals(db, routeId)
  assert.equal(dispatch.read(db, parent).dispatch.items.length, 0)
  assert.throws(() => send('trip', { ...ride, event: 'pickup', tripId }), { status: 409 })
  post(parent, 'restore', ride)
  send('trip', { ...ride, event: 'pickup', tripId })
  assert.throws(() => post(driver, 'no-show', ride), { status: 409 })
  assert.equal(view(driver).routes[0].marks[0].status, 'confirmed')
  db.prepare('UPDATE bus_positions SET updatedAt=?').run(Date.now() - 76000)
  assert.equal(view(driver).routes[0].signal, 'Location expired')
  assert.equal(plan(driver).visits[0].eta, null)
  connect.edit(db, driver, 'PATCH', 'tracking', routeId, { action: 'stop', tripId })
  const session = view(driver).routes[0].sessions[0]
  assert.equal(session.pickups, 1)
  assert.equal(session.arrivals, 1)
  assert.doesNotMatch(JSON.stringify(view(driver)), /latitude|longitude|lease/)
  assert.equal(view(parent).routes[0].sessions, undefined)
})
test('ordered mileage, upkeep reminders, document revisions and expiry by vehicle and current driver', (t) => {
  const { db, post, view } = setup(t)
  const fuel = { vehicleId, kind: 'Fuel', day: day(), km: 10000, litres: 45.5, costMinor: 9000 }
  assert.throws(() => post(driver, 'log', { ...fuel, vehicleId: 'VEH-002' }), { status: 403 })
  assert.throws(() => post(driver, 'log', { ...fuel, costMinor: 0 }), { status: 400 })
  assert.throws(() => post(parent, 'log', fuel), { status: 403 })
  post(driver, 'log', fuel)
  assert.throws(() => post(driver, 'log', { ...fuel, km: 9900 }), { status: 409 })
  assert.throws(() => post(driver, 'log', { ...fuel, day: day(-1), km: 10100 }), { status: 409 })
  post(driver, 'log', { ...fuel, kind: 'Service', note: 'Oil changed', nextKm: 10400, nextDay: day(180) })
  post(admin, 'log', { ...fuel, kind: 'Inspection', note: 'Passed', nextDay: day(3) })
  const docs = { vehicleId, driver: 'Alex', revision: 0, licence: day(-1), insurance: day(30) }
  post(driver, 'documents', docs)
  assert.throws(() => post(driver, 'documents', docs), { status: 409 })
  const [vehicle] = view(driver).vehicles
  assert.equal(vehicle.logs.length, 3)
  assert.equal(vehicle.reminders.length, 4)
  db.prepare('UPDATE vehicles SET driver=? WHERE id=?').run('Casey', vehicleId)
  assert.equal(view(driver).vehicles[0].licence, '')
})
test('SOS is in-app only and restricted to the assigned driver and office', (t) => {
  const { db, post, view } = setup(t)
  assert.throws(() => post(driver, 'contact', { phone: '12345678' }), { status: 403 })
  post(admin, 'contact', { phone: '+1 (202) 555-0140' })
  assert.equal(view(driver).phone, '+12025550140')
  assert.equal(view(parent).phone, undefined)
  assert.throws(() => post(driver, 'sos', { routeId: 'RTE-002' }), { status: 403 })
  post(driver, 'sos', { routeId, note: 'Vehicle stopped' })
  assert.throws(() => post(driver, 'sos', { routeId }), { status: 409 })
  assert.equal(view(admin).alerts[0].detail, 'Vehicle stopped')
  assert.equal(dispatch.claim(db).length, 0)
  assert.throws(() => post(driver, 'acknowledge', { alertId: 1 }), { status: 403 })
  post(admin, 'acknowledge', { alertId: 1 })
  assert.ok(view(driver).sos[0].acknowledged)
  assert.equal(view(admin).alerts.length, 0)
  db.exec('DELETE FROM transporter_routes')
  assert.deepEqual(view(driver).vehicles, [])
  assert.deepEqual(view(driver).routes, [])
  assert.deepEqual(view(driver).sos, [])
  assert.throws(() => post(driver, 'sos', { routeId }), { status: 403 })
})

test('a fleet office grant is rechecked on every read and write', (t) => {
  const { db, view, post } = setup(t)
  const staff = { role: 'admin', id: 'OFC-101' }
  db.exec(`
 INSERT INTO users(id,name,role) VALUES('OFC-101','Coordinator','admin');
 INSERT INTO access_roles(id,name,grants) VALUES('OFF-1','Coordinators','["fleet"]');
 INSERT INTO office_members(userId,roleId,enabled) VALUES('OFC-101','OFF-1',1);
 `)
  assert.equal(view(staff).routes.length, 2)
  post(staff, 'confirm', ride)
  db.exec(`UPDATE access_roles SET grants='["library"]' WHERE id='OFF-1'`)
  assert.equal(view(staff), undefined)
  assert.throws(() => post(staff, 'confirm', other), { status: 403 })
})

test('traffic requests use only fresh stop coordinates and share filtered estimates until expiry', async (t) => {
  const { db, view, start } = setup(t)
  const { updateTraffic } = await import('./fleet.mjs')
  for (const [i, id] of ['STP-001', 'STP-002', 'STP-003'].entries())
    db.prepare('INSERT INTO dispatch_sites VALUES (?,?,?,?,100)').run(id, routeId, 0, 0.01 * (i + 1))
  const env = { TRAFFIC_ENABLED: 'true', GOOGLE_ROUTES_API_KEY: 'mock-key' }
  for (const [k, v] of Object.entries(env)) {
    const prev = process.env[k]
    process.env[k] = v
    t.after(() => {
      if (prev === undefined) delete process.env[k]
      else process.env[k] = prev
    })
  }
  const tripId = start()
  let calls = 0,
    payload
  const send = async (url, opts) => {
    calls++
    payload = JSON.parse(opts.body)
    return {
      ok: true,
      json: async () => ({
        routes: [{ legs: [{ duration: '300s' }, { duration: '120s' }, { duration: '60s' }] }],
      }),
    }
  }
  await updateTraffic(db, routeId, send)
  assert.equal(calls, 0)
  db.exec("UPDATE school SET mode='live'")
  await updateTraffic(db, routeId, send)
  await updateTraffic(db, routeId, send)
  assert.equal(calls, 1)
  assert.equal(payload.routingPreference, 'TRAFFIC_AWARE')
  assert.doesNotMatch(JSON.stringify(payload), /STU-|Lake|Park|tripId|stopId/)
  const plan = (u) => view(u).routes[0].plans.pickup
  assert.deepEqual(
    plan(driver).visits.map((v) => v.eta),
    [5, 9, 12],
  )
  assert.equal(plan(parent).visits.length, 1)
  assert.equal(plan(parent).visits[0].eta, 5)
  assert.ok(plan(parent).trafficAt)
  db.exec('UPDATE traffic_times SET asOf=0,requested=0')
  assert.equal(plan(parent).trafficAt, undefined)
  await updateTraffic(db, routeId, async () => {
    throw new Error('Timeout')
  })
  assert.equal(plan(parent).trafficAt, undefined)
  connect.edit(db, driver, 'PATCH', 'tracking', routeId, { action: 'stop', tripId })
  assert.equal(db.prepare('SELECT count(*) n FROM traffic_times').get().n, 0)
})

test('SOS escalation respects delay, backup scope, one-time acknowledgment and private office resolution', async (t) => {
  const { db, view, post } = setup(t)
  const teacher = { id: 'TCH-001', role: 'teacher' }
  const send = (user, input) => dispatch.edit(db, user, 'POST', 'dispatch', null, input)
  const backup = { userId: teacher.id, minutes: 1, revision: 0 }
  assert.throws(() => post(driver, 'backup', backup), { status: 403 })
  assert.throws(() => post(admin, 'backup', { ...backup, userId: parent.id }), { status: 400 })
  post(admin, 'backup', backup)
  assert.throws(() => post(admin, 'backup', backup), { status: 409 })
  assert.equal(view(driver).backup, undefined)
  send(teacher, {
    action: 'settings',
    revision: 0,
    email: true,
    routing: { sos: { email: true, push: false } },
  })
  post(driver, 'sos', { routeId, note: 'Private note' })
  dispatch.claim(db)
  assert.ok(view(driver).sos[0].backupDue)
  const alerts = () => dispatch.read(db, teacher).dispatch
  assert.deepEqual(alerts().backup, [])
  db.prepare('UPDATE fleet_sos SET created=?').run(new Date(Date.now() - 61000).toISOString())
  const { createApi } = await import('./api.mjs')
  const api = createApi(db, true)
  const old = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'temporary-only'
  t.after(() => {
    if (old === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = old
  })
  const check = (token) =>
    api(
      { method: 'GET', url: '/api/daily?task=sos', headers: { authorization: 'Bearer ' + token } },
      {},
      '/api/daily',
    )
  await assert.rejects(() => check('wrong'), { status: 403 })
  assert.deepEqual(await check('temporary-only'), { completed: 1, failed: [] })
  dispatch.claim(db)
  assert.equal(alerts().backup.length, 1)
  assert.equal(alerts().items.length, 1)
  assert.doesNotMatch(JSON.stringify(alerts()), /Private note/)
  assert.equal(alerts().items[0].mailStatus, 'Demo')
  assert.equal(view(admin).sos[0].backupId, teacher.id)
  assert.equal(view(driver).sos[0].backupId, undefined)
  assert.ok(view(driver).sos[0].escalated)
  const action = { action: 'respondSOS', alertId: 1 }
  assert.throws(() => send({ ...teacher, id: 'TCH-002' }, action), { status: 409 })
  assert.throws(() => send(parent, action), { status: 403 })
  assert.throws(() => post(admin, 'resolve', { alertId: 1, summary: 'Done' }), { status: 409 })
  send(teacher, action)
  assert.deepEqual(alerts().backup, [])
  assert.ok(view(driver).sos[0].acknowledged)
  assert.throws(() => send(teacher, action), { status: 409 })
  post(admin, 'resolve', { alertId: 1, summary: 'Dispatcher responded' })
  assert.equal(view(admin).sos[0].summary, 'Dispatcher responded')
  assert.ok(view(driver).sos[0].resolved)
  assert.equal(view(driver).sos[0].summary, undefined)
  assert.throws(() => post(admin, 'resolve', { alertId: 1, summary: 'Again' }), { status: 409 })
  post(driver, 'sos', { routeId })
  post(admin, 'acknowledge', { alertId: 2 })
  dispatch.schedule(db, Date.now() + 120000)
  assert.equal(alerts().items.length, 1)
})
