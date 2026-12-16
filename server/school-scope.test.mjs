import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as checkin } from './checkin.mjs'
import { recover } from './security.mjs'
import { edit as payments } from './online.mjs'
import { createApi } from './api.mjs'

function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  editRecord(db, 'POST', 'teachers', null, { name: 'Alex' })
  return db
}

test('child schools cannot use deployment providers or automatic jobs, even with matching teacher IDs', async (t) => {
  // Stub every network call. Only the provider status of the primary school is checked.
  const send = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network call'))
  const config = {
    SCHOOL_URL: 'https://school.example',
    CRON_SECRET: 'scheduler-test',
    STRIPE_SECRET_KEY: 'sk_live_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_placeholder',
    PAYROLL_TRANSFERS_ENABLED: 'true',
    PAYROLL_TRANSFER_SECRET: 'x'.repeat(32),
    PAYROLL_TRANSFER_URL: 'https://payroll.example',
    PAYROLL_TRANSFER_DESTINATIONS: JSON.stringify({ 'TCH-001': 'recipient_a' }),
    GEMINI_API_KEY: 'placeholder',
    BRAVE_SEARCH_API_KEY: 'placeholder',
    CLASSWELL_AI: 'openai',
    OPENAI_API_KEY: 'placeholder',
    TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32),
    TWILIO_AUTH_TOKEN: 'placeholder',
    TWILIO_FROM_NUMBER: '+12025550123',
    RESEND_API_KEY: 'placeholder',
    EMAIL_FROM: 'admin@example.test',
  }
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
  const db = school(t)
  const admin = db.prepare("SELECT id,role,email FROM users WHERE role='admin'").get()
  const settings = { action: 'configure', currency: 'USD', transfer: false, card: false, revision: 0 }
  const configure = (input) => payments(db, admin, 'POST', 'online', null, input)
  await configure(settings)
  const root = readState(db, false, admin.id)
  assert.equal(root.online.cardAvailable, true)
  assert.equal(root.treasury.payouts.mode, 'Live')
  assert.deepEqual(root.treasury.payouts.ready, ['TCH-001'])
  assert.equal(root.assistant.enabled, true)
  assert.equal(root.care.alerts.mode, 'Live')
  assert.equal(root.dispatch.automatized, true)
  db.exec("INSERT INTO school_identity VALUES('north')")
  const site = readState(db, false, admin.id)
  assert.equal(site.online.cardAvailable, false)
  assert.equal(site.online.settlement.webhook, false)
  assert.equal(site.online.settlement.scheduled, false)
  assert.equal(site.treasury.payouts.mode, 'Disabled')
  assert.deepEqual(site.treasury.payouts.ready, [])
  assert.equal(site.treasury.payouts.scheduler, false)
  assert.equal(site.dispatch.automatized, false)
  assert.equal(site.dispatch.email, 'Unconfigured')
  assert.equal(site.care.alerts.mode, 'Not configured')
  assert.equal(site.assistant.enabled, false)
  const teacher = readState(db, false, 'TCH-001')
  assert.equal(teacher.studio.web, false)
  assert.equal(teacher.mentor.ai, false)
  await assert.rejects(configure({ ...settings, revision: 1, card: true }), { status: 409 })
  await assert.rejects(recover(db, { action: 'send', email: admin.email }, false), { status: 409 })
  const req = { method: 'GET', headers: { authorization: 'Bearer ' + config.CRON_SECRET } }
  await assert.rejects(createApi(db, false)(req, {}, '/api/daily'), { status: 403 })
  db.exec("UPDATE school SET mode='demo'")
  process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder'
  const demo = readState(db, true, admin.id)
  assert.equal(demo.online.cardAvailable, false)
  assert.equal(demo.treasury.payouts.mode, 'Demo')
  assert.equal(demo.treasury.payouts.scheduler, false)
  assert.equal(demo.dispatch.email, 'Demo')
  assert.equal(demo.care.alerts.mode, 'Demo')
  assert.equal(demo.assistant.enabled, false)
  await configure({ ...settings, revision: 1, installments: true })
  assert.equal(readState(db, true, admin.id).online.installments, true)
  assert.equal(send.mock.callCount(), 0)
})

test('passkey enrollment binds the child school cookie, even alongside a primary session', async (t) => {
  const db = school(t)
  db.exec("INSERT INTO school_identity VALUES('north')")
  const user = { id: 'TCH-001', role: 'teacher' }
  const request = (cookie) => ({
    headers: {
      host: 'school.example',
      origin: 'https://school.example',
      'x-classwell-school': 'north',
      cookie,
    },
  })
  const enroll = (cookie) => checkin(db, user, 'POST', 'checkin', null, { action: 'enroll' }, request(cookie))
  const primary = 'classwell_auth=' + randomBytes(32).toString('hex')
  const token = randomBytes(32).toString('hex')
  const child = 'classwell_auth_north=' + token
  await assert.rejects(enroll(primary), { status: 401 })
  for (const cookies of [child, primary + '; ' + child]) {
    await enroll(cookies)
    const pending = db.prepare('SELECT authHash FROM attendance_challenges WHERE userId=?').get(user.id)
    assert.equal(pending.authHash, createHash('sha256').update(token).digest('hex'))
  }
})

test('independent provider credentials, payment redirects, jobs and delivery stay with their configured school', async (t) => {
  const { services } = await import('./school-scope.mjs')
  const network = await import('./network.mjs')
  const { stripeConfig } = await import('./online.mjs')
  const { deliver } = await import('./dispatch-delivery.mjs')
  const password = randomBytes(3).toString('hex')
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'root@example.test', password },
  })
  t.after(() => db.close())
  const root = db.prepare("SELECT id,role FROM users WHERE role='admin'").get()
  const env = {
    CRON_SECRET: 'scheduling-primary',
    SCHOOL_URL: 'https://school.example',
    RESEND_API_KEY: 'root-only',
    STRIPE_SECRET_KEY: 'sk_live_test_parent',
    CLASSWELL_SCHOOL_SERVICES: JSON.stringify({
      north: {
        CRON_SECRET: 'north-only',
        RUN_DAILY: 'true',
        RESEND_API_KEY: 'private-north',
        EMAIL_FROM: 'north@example.test',
        STRIPE_SECRET_KEY: 'sk_live_north_example',
        STRIPE_WEBHOOK_SECRET: 'whsec_north',
      },
      south: { RESEND_API_KEY: 'root-only', STRIPE_SECRET_KEY: 'sk_live_test_parent' },
    }),
  }
  for (const [k, v] of Object.entries(env)) {
    const before = process.env[k]
    process.env[k] = v
    t.after(() => {
      if (before === undefined) delete process.env[k]
      else process.env[k] = before
    })
  }
  for (const code of ['north', 'south'])
    network.edit(db, root, 'POST', 'network', null, {
      action: 'create',
      code,
      currentPassword: password,
      name: code,
      adminName: 'New admin',
      email: code + '@example.test',
      password,
    })
  assert.doesNotMatch(JSON.stringify(network.read(db, root)), /private-north|whsec_|sk_live_|north-only/)
  await network.withSchool(db, 'south', (child) => {
    assert.equal(stripeConfig(child), null)
    assert.equal(services(child).RESEND_API_KEY, undefined)
  })
  let sent
  await network.withSchool(db, 'north', async (child) => {
    assert.equal(stripeConfig(child).landing, 'https://school.example/?school=north')
    const state = readState(child, false, root.id)
    assert.equal(state.online.cardAvailable, true)
    assert.equal(state.online.settlement.webhook, true)
    assert.equal(state.dispatch.automatized, true)
    assert.doesNotMatch(JSON.stringify(state), /private-north|whsec_|sk_live_|north-only/)
    await deliver(
      child,
      [
        {
          id: 500,
          topic: 'test',
          channel: 'email',
          email: 'recipient@example.test',
          userId: root.id,
          code: 'test',
        },
      ],
      {
        fetcher: async (url, opts) => {
          sent = opts
          return { ok: true, json: async () => ({ id: 'message' }) }
        },
      },
    )
    assert.equal(sent.headers.Authorization, 'Bearer private-north')
    assert.match(sent.body, /school=north#dispatch/)
  })
  const api = createApi(db, false)
  const job = (code, secret) =>
    api(
      {
        method: 'GET',
        url: '/api/daily' + (code ? '?school=' + code : ''),
        headers: { authorization: 'Bearer ' + secret },
      },
      {},
      '/api/daily',
    )
  await assert.rejects(job('north', env.CRON_SECRET), { status: 403 })
  await assert.rejects(job('south', 'north-only'), { status: 403 })
  assert.deepEqual(await job('north', 'north-only'), { completed: 3, failed: [] })
  assert.deepEqual(await job('', env.CRON_SECRET), { completed: 6, failed: [] })
  db.exec("UPDATE network_schools SET enabled=0 WHERE code='north'")
  assert.deepEqual(await job('', env.CRON_SECRET), { completed: 3, failed: [] })
  await assert.rejects(job('north', 'north-only'), { status: 404 })
})
