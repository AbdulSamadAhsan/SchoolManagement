import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createSchoolServer } from './index.mjs'

async function school(t) {
  const admin = { email: 'admin@transport.example', password: randomBytes(3).toString('hex') }
  const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  let cookie = ''
  async function request(method, path, data, expected = 200) {
    const response = await fetch(base + path, {
      method,
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie
    const state = await response.json()
    assert.equal(response.status, expected, method + ' ' + path + ' ' + (state.error || ''))
    if (expected !== 200) assert.equal(typeof state.error, 'string')
    return state
  }
  await request('POST', 'login', admin)
  return {
    state: () => request('GET', 'state'),
    post: (...args) => request('POST', ...args),
    patch: (...args) => request('PATCH', ...args),
    remove: (path, status) => request('DELETE', path, undefined, status),
  }
}

const bus = { name: 'Bus A', plate: 'CW-10', capacity: 2, driver: 'Jean Kim', phone: '555-0100' }
const stops = [{ name: 'Library', pickup: '07:25', dropoff: '15:15' }, { name: 'Market' }]

test('transport records start empty and reject invalid vehicles, routes and stops atomically', async (t) => {
  const api = await school(t)
  const blank = await api.state()
  assert.deepEqual([blank.vehicles, blank.routes, blank.riders], [[], [], []])
  for (const capacity of [0, -2, 1.5, 201, '3', null, undefined]) {
    await api.post('vehicles', { ...bus, capacity }, 400)
  }
  await api.post('vehicles', { ...bus, plate: ' ' }, 400)
  await api.post('vehicles', { ...bus, phone: 10 }, 400)
  const [vehicle] = (await api.post('vehicles', bus)).vehicles
  assert.deepEqual(vehicle, { ...bus, id: 'VEH-001' })
  await api.post('vehicles', { ...bus, plate: 'cw-10 ' }, 409)
  const [route] = (await api.post('routes', { name: 'North' })).routes
  assert.deepEqual(route, { id: 'RTE-001', name: 'North', vehicleId: null, stops: [] })
  await api.post('routes', { name: 'NORTH' }, 409)
  await api.post('routes', { name: 'South', vehicleId: 'VEH-999' }, 404)
  const path = 'routes/' + route.id
  const ready = await api.patch(path, { vehicleId: vehicle.id, stops })
  const [library, market] = ready.routes[0].stops
  assert.deepEqual(market, { id: 'STP-002', name: 'Market', pickup: '', dropoff: '' })
  await api.post('routes', { name: 'West', vehicleId: vehicle.id }, 409)
  for (const invalid of [
    null,
    [null],
    [{}],
    [library, library],
    [{ ...library, id: 'STP-999' }],
    [{ ...library, pickup: '7:30' }],
    [{ ...market, dropoff: '24:00' }],
    [{ ...library, pickup: '09:60' }],
    [{ ...library, dropoff: '07:25' }],
    [{ ...library, dropoff: '05:00' }],
  ]) {
    await api.patch(path, { name: 'Invalid', stops: invalid }, 400)
  }
  await api.patch(path, { stops: [library, { name: 'library' }] }, 409)
  assert.deepEqual(await api.state(), ready)
  const edited = await api.patch('vehicles/' + vehicle.id, { capacity: 200, driver: 'Leo Jones' })
  assert.deepEqual(edited.vehicles[0], { ...vehicle, capacity: 200, driver: 'Leo Jones' })
  const renamed = await api.patch(path, { name: 'Northern' })
  assert.deepEqual(renamed.routes[0].stops, ready.routes[0].stops)
  assert.equal(renamed.activity[0].kind, 'transport')
  assert.equal(renamed.activity[0].name, 'Northern')
})

test('rider moves honor capacity, preserve occupied stops and release seats on student deletion', async (t) => {
  const api = await school(t)
  for (const name of ['Jo', 'Zara', 'Eli']) await api.post('students', { name })
  const [jo, zara, eli] = (await api.state()).students
  const [teacher] = (await api.post('teachers', { name: 'Ana Lee' })).teachers
  await api.post('vehicles', bus)
  const [large, small] = (await api.post('vehicles', { name: 'Van', plate: 'CW-11', capacity: 1 })).vehicles
  await api.post('routes', { name: 'North', vehicleId: large.id, stops })
  const [north, south] = (await api.post('routes', { name: 'South', stops })).routes
  const [library, market] = north.stops
  const toNorth = { studentId: jo.id, routeId: north.id, stopId: library.id }
  const toSouth = { routeId: south.id, stopId: south.stops[0].id }
  const path = 'routes/' + north.id
  const riderPath = 'riders/' + jo.id
  await api.post('riders', { ...toSouth, studentId: jo.id }, 409)
  await api.post('riders', { ...toNorth, studentId: teacher.id }, 404)
  await api.post('riders', { ...toNorth, stopId: toSouth.stopId }, 400)
  await api.patch(path, { stops: south.stops }, 400)
  await api.post('riders', toNorth)
  const full = await api.post('riders', { ...toNorth, studentId: zara.id })
  assert.equal(full.activity[0].name, zara.name)
  await api.post('riders', toNorth, 409)
  await api.post('riders', { ...toNorth, studentId: eli.id }, 409)
  await api.patch(path, { stops: [market] }, 409)
  await api.patch(path, { vehicleId: null }, 409)
  await api.patch(path, { vehicleId: small.id }, 409)
  await api.patch('vehicles/' + large.id, { capacity: 1 }, 409)
  await api.patch(riderPath, { studentId: eli.id }, 400)
  await api.remove(path, 409)
  await api.remove('vehicles/' + large.id, 409)
  assert.deepEqual(await api.state(), full)

  const reordered = [
    { ...market, name: 'Library' },
    { ...library, name: 'Market' },
  ]
  const updated = await api.patch(path, { stops: reordered })
  assert.deepEqual(updated.routes[0].stops, reordered)
  assert.deepEqual(updated.riders, full.riders)
  const moved = await api.patch(riderPath, { stopId: market.id })
  assert.deepEqual(moved.riders[0], { ...toNorth, stopId: market.id })
  await api.patch('routes/' + south.id, { vehicleId: small.id })
  const switched = await api.patch(riderPath, toSouth)
  assert.deepEqual(switched.riders[0], { studentId: jo.id, ...toSouth })
  await api.patch('riders/' + zara.id, toSouth, 409)
  await api.remove('students/' + jo.id)
  const filled = await api.post('riders', { studentId: eli.id, ...toSouth })
  assert.deepEqual(
    filled.riders.map((r) => r.studentId),
    [zara.id, eli.id],
  )
  await api.remove('riders/' + zara.id)
  await api.remove('vehicles/' + large.id, 409)
  await api.remove(path)
  const result = await api.remove('vehicles/' + large.id)
  assert.deepEqual(result.vehicles, [small])
  assert.deepEqual(result.riders, [{ studentId: eli.id, ...toSouth }])
})

test('guests and every non-admin role cannot read or alter private transport data', async (t) => {
  const api = await school(t)
  const profiles = []
  for (const role of ['teacher', 'student', 'parent']) {
    const account = {
      name: role,
      email: role + '@transport.example',
      password: randomBytes(3).toString('hex'),
    }
    await api.post(role + 's', account)
    profiles.push(account)
  }
  const [vehicle] = (await api.post('vehicles', bus)).vehicles
  const [route] = (await api.post('routes', { name: 'South', vehicleId: vehicle.id, stops })).routes
  const [student] = (await api.state()).students
  const assignment = { studentId: student.id, routeId: route.id, stopId: route.stops[0].id }
  await api.post('riders', assignment)
  for (const profile of [null, ...profiles]) {
    const status = profile ? 403 : 401
    const login = profile ? await api.post('login', profile) : await api.post('logout', {})
    for (const result of [login, await api.state()]) {
      for (const key of ['vehicles', 'routes', 'riders']) assert.ok(!Object.hasOwn(result, key))
      assert.deepEqual(result.activity, [])
      assert.ok(!JSON.stringify(result).includes(bus.phone))
    }
    await api.post('vehicles', bus, status)
    await api.patch('routes/' + route.id, { name: 'Changed' }, status)
    await api.remove('riders/' + student.id, status)
  }
})
