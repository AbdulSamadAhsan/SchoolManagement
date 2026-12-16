import { randomBytes } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createApi } from './api.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { otp } from './security.mjs'
test('mandatory verification restricts an existing session until enrollment and prevents downgrade', async (t) => {
  const password = randomBytes(3).toString('hex')
  const admin = { email: 'office@example.test', password }
  const db = openDatabase({ dbPath: ':memory:', demo: false, admin })
  t.after(() => db.close())
  const teacher = { name: 'Teacher A', email: 'teacher@example.test', password }
  editRecord(db, 'POST', 'teachers', null, teacher)
  const api = createApi(db, false)
  function browser() {
    let cookie = ''
    return (route = 'state', body) =>
      api(
        { method: body ? 'POST' : 'GET', body, headers: { cookie, 'content-type': 'application/json' } },
        {
          setHeader: (k, v) => {
            if (k === 'Set-Cookie') cookie = v.split(';')[0]
          },
        },
        '/api/' + route,
      )
  }
  const office = browser(),
    faculty = browser()
  await office('login', admin)
  const logged = await faculty('login', teacher)
  assert.ok(logged.teaching)
  const secret = randomBytes(20)
  db.prepare('INSERT INTO auth_factors VALUES(?,?,?)').run('ADM-001', secret, 0)
  await office('policy', {
    action: 'configure',
    minimum: 12,
    complex: true,
    mfa: 'staff',
    revision: 0,
    currentPassword: password,
  })
  const locked = await faculty()
  assert.equal(locked.enrollFactor, true)
  assert.equal(locked.teaching, undefined)
  await assert.rejects(faculty('leave', {}), { status: 403 })
  await assert.rejects(faculty('assistant', { stage: 'form', kind: 'attendance' }), { status: 403 })
  await faculty('security', { action: 'begin', password })
  const pending = db.prepare('SELECT secret FROM auth_pending WHERE userId=?').get(logged.user.id)
  const code = otp(pending.secret, Math.floor(Date.now() / 30000))
  const done = await faculty('security', { action: 'enable', code })
  assert.equal(done.enabled, true)
  assert.ok((await faculty()).teaching)
  await assert.rejects(faculty('security', { action: 'disable', password, code: done.issued[0] }), {
    status: 403,
  })
})
