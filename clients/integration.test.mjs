// Run from the source checkout. No ports, live accounts or network requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createApi } from '../server/api.mjs'
import { openDatabase } from '../server/database.mjs'
import { editRecord } from '../server/records.mjs'
import { accountFields } from '../server/validation.mjs'
import { createTrip, login, sendFix, release } from './protocol.ts'

test('the current Classwell server accepts native login, pickup, updates, stop and sign-out', async (t) => {
  const password = randomBytes(3).toString('hex')
  const email = 'transporter@classwell.example'
  const hash = accountFields({ email, password, name: 'Test' }).password
  const db = openDatabase({
    dbPath: ':memory:',
    demo: true,
    bootstrap: { admin: hash, teacher: hash, student: hash, parent: hash, transporter: hash },
  })
  t.after(() => db.close())
  editRecord(db, 'POST', 'vehicles', null, { name: 'Bus', plate: 'TEST-001', capacity: 25 })
  editRecord(db, 'POST', 'routes', null, { name: 'North', vehicleId: 'VEH-001', stops: [{ name: 'Stop A' }] })
  db.exec("INSERT INTO transporter_routes(userId,routeId) VALUES ('DRV-001','RTE-001')")
  const api = createApi(db, true)
  const transport = {
    async send(path, school, cookie, body) {
      let header = ''
      const state = await api(
        {
          method: path.startsWith('tracking/') ? 'PATCH' : 'POST',
          socket: { encrypted: true },
          headers: { cookie, 'content-type': 'application/json', 'x-classwell-school': school },
          body,
        },
        {
          setHeader: (key, value) => {
            if (key === 'Set-Cookie') header = value
          },
        },
        '/api/' + path,
      )
      return { status: 200, date: new Date().toUTCString(), cookie: header, text: JSON.stringify(state) }
    },
  }
  const { session, routes } = await login(transport, { school: '', email, password, code: '' })
  const trip = createTrip(session, routes[0], 'pickup', randomUUID())
  const coords = { latitude: 10, longitude: 20, accuracy: 4 }
  await sendFix(transport, trip, 'start', { coords, timestamp: Date.now() - 5000 })
  await sendFix(transport, trip, 'update', { coords: { ...coords, latitude: 11 }, timestamp: Date.now() })
  assert.equal(db.prepare('SELECT latitude FROM bus_positions').get().latitude, 11)
  await release(transport, trip)
  assert.equal(db.prepare('SELECT count(*) AS n FROM bus_positions').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0)
})
