import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import * as connect from './connect.mjs'
import { openDatabase } from './database.mjs'
import * as dispatch from './dispatch.mjs'
import { editRecord } from './records.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const parent = { id: 'PAR-001', role: 'parent' }
const driver = { id: 'DRV-001', role: 'transporter' }
const north = { routeId: 'RTE-001', stopId: 'STP-001', studentId: 'STU-001' }
const south = { routeId: 'RTE-002', stopId: 'STP-002', studentId: 'STU-031' }

function setup(t) {
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const db = openDatabase({
    demo: true,
    dbPath: ':memory:',
    bootstrap: { admin: hash, parent: hash, teacher: hash, student: hash, transporter: hash },
  })
  t.after(() => db.close())
  const add = (kind, data) => editRecord(db, 'POST', kind, null, data)
  for (const [name, vehicleId, rider] of [
    ['North', 'VEH-001', north],
    ['South', 'VEH-002', south],
  ]) {
    add('vehicles', { name, plate: vehicleId, capacity: 30 })
    add('routes', { name, vehicleId, stops: [{ name }] })
    add('riders', rider)
  }
  db.prepare('INSERT INTO transporter_routes(userId,routeId) VALUES (?,?)').run(driver.id, north.routeId)
  const buses = () => connect.read(db, driver).connect.buses.map((b) => b.id)
  const location = (user, route) => connect.readDetail(db, user, 'tracking', route.routeId).position
  const send = (user, route, input) => connect.edit(db, user, 'PATCH', 'tracking', route.routeId, input)
  const post = (user, data) => dispatch.edit(db, user, 'POST', 'dispatch', null, data)
  const events = () => dispatch.read(db, driver).dispatch.events
  const fix = {
    action: 'start',
    lease: randomUUID(),
    vehicleId: 'VEH-001',
    latitude: 30.143,
    longitude: 51.54,
    accuracy: 5,
    capturedAt: Date.now() - 1000,
  }
  return { db, buses, location, send, post, events, fix }
}

test('transporter GPS requires the current route, vehicle, lease and enabled account', (t) => {
  const { db, buses, location, send, fix } = setup(t)
  assert.deepEqual(buses(), [north.routeId])
  const other = { ...fix, vehicleId: 'VEH-002', lease: randomUUID() }
  assert.throws(() => send(driver, south, other), { status: 404 })
  send(admin, south, other)
  const trip = location(admin, south)
  assert.throws(() => location(driver, south), { status: 404 })
  assert.throws(() => send(driver, south, { action: 'stop', tripId: trip.id }), { status: 404 })
  assert.throws(() => send(driver, south, { ...other, action: 'update', capturedAt: Date.now() }), {
    status: 404,
  })
  assert.throws(() => send(driver, north, other), { status: 409 })
  send(driver, north, fix)
  assert.equal(location(parent, north).latitude, fix.latitude)
  assert.equal(location(driver, north).lease, undefined)
  const update = { ...fix, action: 'update', capturedAt: Date.now(), latitude: 30.144 }
  assert.throws(() => send(driver, north, { ...update, lease: other.lease }), { status: 409 })
  send(driver, north, update)
  assert.equal(location(parent, north).latitude, update.latitude)
  send(driver, north, { action: 'stop', lease: fix.lease })
  assert.equal(location(parent, north), null)

  send(driver, north, fix)
  db.prepare('UPDATE transporter_accounts SET enabled=0 WHERE userId=?').run(driver.id)
  assert.deepEqual(buses(), [])
  assert.throws(() => location(driver, north), { status: 404 })
  db.prepare('UPDATE transporter_accounts SET enabled=1 WHERE userId=?').run(driver.id)
  db.prepare('DELETE FROM transporter_routes WHERE userId=?').run(driver.id)
  assert.equal(location(parent, north), null)
  assert.throws(() => send(driver, north, update), { status: 404 })
  assert.equal(location(admin, south).id, trip.id)
  db.prepare('INSERT INTO transporter_routes(userId,routeId) VALUES (?,?)').run(driver.id, south.routeId)
  assert.equal(location(driver, south), null)
  assert.throws(() => send(driver, south, { ...other, action: 'update', capturedAt: Date.now() }), {
    status: 409,
  })
})

test('transporters can confirm only current riders and stops, with no notification controls or inbox', (t) => {
  const { db, send, post, events, location, fix } = setup(t)
  for (const action of ['pin', 'clear', 'settings', 'test', 'seen', 'school', 'run']) {
    assert.throws(() => post(driver, { action, ...north }), { status: 403 })
  }
  send(driver, north, fix)
  send(admin, south, { ...fix, vehicleId: 'VEH-002', lease: randomUUID() })
  const record = { ...north, action: 'trip', event: 'pickup', tripId: location(driver, north).id }
  const other = { ...record, ...south, tripId: location(admin, south).id }
  post(admin, other)
  assert.deepEqual(dispatch.read(db, driver), { dispatch: { events: [] } })
  assert.throws(() => post(driver, { ...other, event: 'arrival' }), { status: 404 })
  assert.throws(() => post(driver, { ...record, stopId: south.stopId }), { status: 404 })
  assert.throws(() => post(driver, { ...record, tripId: other.tripId }), { status: 409 })
  assert.throws(() => post(driver, { ...record, studentId: south.studentId }), { status: 409 })
  assert.throws(() => post(driver, { ...record, event: 'unknown' }), { status: 400 })
  const topics = ['arrival', 'pickup', 'dropoff']
  for (const event of topics) {
    post(driver, { ...record, event })
    assert.throws(() => post(driver, { ...record, event }), { status: 409 })
  }
  assert.deepEqual(
    events()
      .map((e) => e.event)
      .sort(),
    topics.toSorted(),
  )
  assert.deepEqual(
    dispatch
      .read(db, parent)
      .dispatch.items.map((e) => e.topic)
      .sort(),
    topics.toSorted(),
  )
  assert.equal(dispatch.read(db, { id: north.studentId, role: 'student' }).dispatch.items.length, 0)
  db.prepare('UPDATE transporter_accounts SET enabled=0 WHERE userId=?').run(driver.id)
  assert.deepEqual(events(), [])
  assert.throws(() => post(driver, record), { status: 404 })
  db.prepare('UPDATE transporter_accounts SET enabled=1 WHERE userId=?').run(driver.id)
  editRecord(db, 'PATCH', 'riders', north.studentId, { routeId: south.routeId, stopId: south.stopId })
  assert.deepEqual(
    events().map((e) => e.event),
    ['arrival'],
  )
  db.prepare('UPDATE bus_positions SET updatedAt=? WHERE routeId=?').run(Date.now() - 76000, north.routeId)
  assert.deepEqual(events(), [])
  assert.throws(() => post(driver, { ...record, event: 'arrival' }), { status: 409 })
})

test('transporter GPS triggers configured arrivals and delivers only assigned route alerts', (t) => {
  const { db, send, post, events, location, fix } = setup(t)
  db.prepare('INSERT INTO parent_students VALUES (?,?)').run(parent.id, south.studentId)
  post(parent, { action: 'settings', revision: 0, email: true })
  post(parent, { action: 'test' })
  send(admin, south, { ...fix, vehicleId: 'VEH-002', lease: randomUUID() })
  post(admin, { ...south, action: 'trip', event: 'pickup', tripId: location(admin, south).id })
  post(admin, { ...north, action: 'pin', lat: fix.latitude, lon: fix.longitude, radius: 100 })
  send(driver, north, fix)
  dispatch.arrivals(db, north.routeId)
  dispatch.arrivals(db, north.routeId)
  assert.deepEqual(
    events().map((e) => e.event),
    ['arrival'],
  )
  assert.deepEqual(dispatch.claim(db, driver), [])
  const status = Object.fromEntries(
    dispatch.read(db, parent).dispatch.items.map((x) => [x.topic, x.mailStatus]),
  )
  assert.deepEqual(status, { test: 'Pending', pickup: 'Pending', arrival: 'Demo' })
})
