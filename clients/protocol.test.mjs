import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  canOfferCheckout,
  createTrip,
  expired,
  inPortal,
  latest,
  login,
  origin,
  portalUrl,
  release,
  sendFix,
  tripLimit,
} from './protocol.ts'

const route = { id: 'RTE-001', name: 'North', vehicle: 'Maple', vehicleId: 'VEH-001' }
const fields = { school: 'oak', email: 'test@example.test', password: 'synthetic', code: '123456' }
const cookie = 'classwell_auth_oak=' + 'a'.repeat(64)
const session = { school: 'oak', cookie, offset: 0, expiresAt: Date.now() + 86400000 }
const fix = (timestamp) => ({ timestamp, coords: { latitude: 10, longitude: 14, accuracy: 5 } })
const success = {
  status: 200,
  date: new Date().toUTCString(),
  cookie: cookie + '; Path=/; HttpOnly; SameSite=Lax; Secure',
  text: JSON.stringify({
    user: { role: 'transporter' },
    sessionExpiresAt: session.expiresAt,
    connect: { buses: [route] },
  }),
}

test('portal addresses contain only validated school codes and stay on the pinned HTTPS origin', () => {
  assert.equal(portalUrl(' OAK '), origin + '/?school=oak')
  for (const code of ['.', 'abc?token=abc', 'a@b', '../oak', 'abc#dashboard'])
    assert.throws(() => portalUrl(code))
  assert.equal(inPortal(origin + '/#tracking'), true)
  for (const url of [
    'https://example.com',
    origin + '.example.com',
    origin + '@other.test',
    'javascript:alert(1)',
    'file:///local',
  ])
    assert.equal(inPortal(url), false)
})

test('only portal top-level Stripe Checkout sessions qualify for browser confirmation', () => {
  const source = portalUrl('oak') + '#online'
  const host = 'https://checkout.stripe.com'
  const checkout = host + '/c/pay/cs_live_123ABC#opaque%2Ffragment'
  assert.equal(canOfferCheckout(source, checkout, true), true)
  assert.equal(canOfferCheckout(source, host + '/c/pay/cs_test_abc?prefilled=true#opaque', true), true)
  assert.equal(inPortal(checkout), false)
  assert.equal(canOfferCheckout(source, checkout, false), false)
  assert.equal(canOfferCheckout('', checkout, true), false)
  assert.equal(canOfferCheckout(origin + '.example.net', checkout, true), false)
  for (const url of [
    checkout.replace('https:', 'http:'),
    checkout.replace(host, host + '.example.net'),
    checkout.replace(host, host + '@example.net'),
    checkout.replace(host, host + ':9000'),
    checkout.replace('/c/pay/', '/other/'),
    host + '/c/pay/',
    host + '/c/pay/cs_live_abc/../../other',
    host + '/c/pay/cs_live_abc%2fother',
    'javascript:alert(1)',
  ])
    assert.equal(canOfferCheckout(source, url, true), false)
})

test('the headless protocol sends session data only as headers and trip leases only as body fields', async () => {
  const calls = []
  const fake = {
    async send(path, school, header, body) {
      calls.push({ path, school, header, body: JSON.parse(body) })
      return success
    },
  }
  const info = await login(fake, fields)
  assert.deepEqual(info.routes, [route])
  assert.equal(calls[0].header, '')
  assert.equal(calls[0].body.role, 'transporter')
  assert.equal(calls[0].body.code, fields.code)
  const trip = createTrip(info.session, route, 'dropoff', randomUUID())
  const now = Date.now()
  await sendFix(fake, trip, 'start', fix(now))
  await sendFix(fake, trip, 'update', fix(now + 5))
  await release(fake, trip)
  assert.deepEqual(
    calls.map((c) => c.path),
    ['login', 'tracking/RTE-001', 'tracking/RTE-001', 'tracking/RTE-001', 'logout'],
  )
  for (const c of calls.slice(1)) {
    assert.equal(c.header, cookie)
    assert.equal(c.school, 'oak')
    assert.doesNotMatch(JSON.stringify(c.body), /classwell_auth|password/)
  }
  assert.equal(calls[1].body.capturedAt, now + trip.offset)
  assert.deepEqual(calls[3].body, { action: 'stop', lease: trip.lease })
  assert.doesNotMatch(JSON.stringify(trip), /latitude|longitude|password/)
})

test('wrong-school or insecure cookies, stale fixes and expired sessions cannot start tracking', async () => {
  for (const header of [
    cookie,
    cookie + '; Secure',
    cookie + '; HttpOnly',
    success.cookie.replace('_oak', '_elm'),
  ])
    await assert.rejects(
      login({ send: async () => ({ ...success, cookie: header }) }, fields),
      /secure school session/,
    )
  await assert.rejects(login({ send: async () => ({ ...success, status: 428 }) }, fields), /two-step/)
  const now = Date.now()
  assert.throws(() => createTrip({ ...session, expiresAt: now }, route, 'pickup', randomUUID(), now))
  assert.throws(() => createTrip(session, { ...route, id: 'RTE-1?x' }, 'pickup', randomUUID(), now))
  const trip = createTrip(session, route, 'pickup', randomUUID(), now)
  assert.equal(expired(trip, now, now + 74999), false)
  assert.equal(expired(trip, now, now + 75000), true)
  assert.equal(expired(trip, now + tripLimit - 100, now + tripLimit), true)
  assert.equal(
    latest(
      [
        fix(now - 46000),
        fix(now + 11000),
        { timestamp: now, coords: { latitude: 91, longitude: 0, accuracy: 2 } },
      ],
      null,
      now,
    ),
    undefined,
  )
  assert.equal(latest([fix(now)], now - 10000, now), undefined)
  assert.equal(latest([fix(now), fix(now - 1000)], now - 20000, now).timestamp, now)
  await assert.rejects(sendFix({ send: async () => success }, trip, 'update', fix(now - 46000)), /GPS/)
})

test('an unsuccessful stop still revokes the native session', async () => {
  const calls = []
  const fake = {
    async send(path) {
      calls.push(path)
      return { ...success, status: path === 'logout' ? 200 : 409 }
    },
  }
  await assert.rejects(release(fake, createTrip(session, route, 'pickup', randomUUID())), /expired/)
  assert.deepEqual(calls, ['tracking/RTE-001', 'logout'])
})
