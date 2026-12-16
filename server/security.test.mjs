import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from './database.mjs'
import { otp, recover } from './security.mjs'
import { manage, exhibit } from './showcase.mjs'

test('six-digit TOTP matches the RFC vector', () => {
  assert.equal(otp(Buffer.from('12345678901234567890'), 1), '287082')
})
test('email recovery is private, expires, is throttled, and revokes outstanding sessions', async () => {
  const email = 'example@example.test'
  const db = openDatabase({ dbPath: ':memory:', demo: false, admin: { email, password: 'Sample' } })
  const jobs = []
  const files = { afterRecovery: (job) => jobs.push(job) }
  const old = process.env.RESEND_API_KEY,
    from = process.env.EMAIL_FROM
  process.env.RESEND_API_KEY = 'mock'
  process.env.EMAIL_FROM = 'test@example.test'
  try {
    const ask = { action: 'send', email }
    await assert.rejects(recover(db, ask, true, files), /unavailable/)
    assert.deepEqual(await recover(db, { ...ask, email: 'missing@example.test' }, false, files), {
      requested: true,
    })
    assert.equal(jobs.length, 0)
    await recover(db, ask, false, files)
    await recover(db, ask, false, files)
    assert.equal(jobs.length, 1)
    const reset = { action: 'reset', email, password: 'Second', code: jobs[0].code }
    db.exec('UPDATE auth_email SET expires=1,issued=1')
    await assert.rejects(recover(db, reset, false, files), /expired/)
    await recover(db, ask, false, files)
    reset.code = jobs[1].code
    assert.ok((await recover(db, reset, false, files)).reset)
    await assert.rejects(recover(db, reset, false, files), /expired/)
    for (let i = 0; i < 4; i++) await assert.rejects(recover(db, reset, false, files), /expired/)
    await assert.rejects(recover(db, reset, false, files), /Too many/)
  } finally {
    if (old === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = old
    if (from === undefined) delete process.env.EMAIL_FROM
    else process.env.EMAIL_FROM = from
    db.close()
  }
})
test('expired and revoked links hide projects, and students cannot share each other’s work', () => {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: 'Sample' },
  })
  try {
    db.exec("INSERT INTO users(id,name,role) VALUES('STU-1','A','student'),('STU-2','B','student')")
    db.exec(
      "INSERT INTO portfolio_projects(id,studentId,name,category,date,details,url) VALUES('P-1','STU-1','Model','Math','2026-02-01','A model','http://example.test')",
    )
    const one = { id: 'STU-1', role: 'student' },
      two = { id: 'STU-2', role: 'student' }
    const create = { action: 'create', ids: ['P-1'], days: 1, consent: true }
    assert.throws(() => manage(db, two, create), /not found/)
    assert.throws(() => manage(db, one, { ...create, consent: false }), /Confirm/)
    const { token, links } = manage(db, one, create)
    const revoke = { action: 'revoke', id: links[0].id }
    assert.throws(() => manage(db, two, revoke), /not found/)
    assert.equal(exhibit(db, { token }).projects[0].url, '')
    assert.ok(!JSON.stringify(manage(db, one, { action: 'list' })).includes(token))
    manage(db, one, revoke)
    assert.throws(() => exhibit(db, { token }), /expired/)
    const link = manage(db, one, create)
    db.exec('UPDATE portfolio_links SET expires=1')
    assert.throws(() => exhibit(db, link), /expired/)
  } finally {
    db.close()
  }
})
