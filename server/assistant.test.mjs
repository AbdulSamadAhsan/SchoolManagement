import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { ask, read } from './assistant.mjs'

const key = 'mock-server-key-for-unit-testing'
const admin = { id: 'ADM-001', role: 'admin' }
const prompt = { question: 'What are our outstanding fees this session?', mode: 'gemini' }
function setup(t) {
  t.mock.property(process, 'env', { GEMINI_API_KEY: key })
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  return db
}
const response = (topic = 'fees', answer = 'Review the balance.') =>
  Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ topic, answer }) }] } }] })
test('school questions, missing configuration and invalid prompts never contact a provider or spend quota', async (t) => {
  const db = setup(t)
  const send = t.mock.method(globalThis, 'fetch', async () => response())
  for (const question of [
    '',
    ' '.repeat(30),
    'z'.repeat(601),
    'STU-001 fees',
    'Contact +1 234-567-8901',
    'password: secret',
    'https://example.test',
    'a@b.example',
  ]) {
    await assert.rejects(ask(db, admin, { ...prompt, question }), { status: 400 })
  }
  for (const extra of [
    { previousTopic: 'constructor' },
    { previousTopic: 'homework' },
    { mode: 'auto' },
    { recordId: '123' },
  ]) {
    await assert.rejects(ask(db, admin, { ...prompt, ...extra }), { status: 400 })
  }
  const local = await ask(db, admin, { ...prompt, mode: 'school' })
  assert.equal(local.cards[0].page, 'fees')
  assert.equal(
    (await ask(db, admin, { mode: 'school', question: 'Tell me more', previousTopic: local.topic })).topic,
    'fees',
  )
  process.env.GEMINI_API_KEY = ' '
  const result = await ask(db, admin, prompt)
  assert.match(result.notice, /not configured/)
  assert.deepEqual(result.cards, local.cards)
  assert.equal(send.mock.callCount(), 0)
  assert.equal(read(db, admin).assistant.enabled, false)
  assert.equal(read(db, admin).assistant.remaining, 12)
})
test('provider errors, timeouts, blocked or malformed answers preserve school data without leaking provider details', async (t) => {
  const db = setup(t)
  const local = await ask(db, admin, { ...prompt, mode: 'school' })
  const failures = [
    () => {
      throw new DOMException(key, 'TimeoutError')
    },
    () => Response.json({ error: { message: key } }, { status: 403 }),
    () => Response.json({ error: { message: key } }, { status: 429 }),
    () => Response.json({ error: { message: key } }, { status: 500 }),
    () => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }),
    () => new Response('invalid json'),
    () => response('constructor'),
    () => response('fees', key),
    () => response('fees', ' '.repeat(10)),
    () => response('fees', 'x'.repeat(2401)),
  ]
  let fail
  t.mock.method(globalThis, 'fetch', async () => fail())
  for (fail of failures) {
    db.exec('UPDATE assistant_usage SET lastCall=0')
    const reply = await ask(db, admin, prompt)
    assert.equal(reply.mode, 'school')
    assert.ok(reply.notice)
    assert.ok(!JSON.stringify(reply).includes(key))
    assert.deepEqual(reply.cards, local.cards)
  }
  assert.equal(read(db, admin).assistant.remaining, 12 - failures.length)
})
test('a missing model retries and a validated topic can select only an authorized card', async (t) => {
  const db = setup(t)
  let calls = 0
  const send = t.mock.method(globalThis, 'fetch', async () =>
    ++calls === 1 ? new Response(null, { status: 404 }) : response('finance'),
  )
  const result = await ask(db, admin, {
    mode: 'gemini',
    question: 'What did we spend?',
    previousTopic: 'fees',
  })
  assert.equal(result.cards[0].page, 'finance')
  assert.equal(result.remaining, 11)
  assert.equal(send.mock.callCount(), 2)
  const req = send.mock.calls[1].arguments[1]
  assert.equal(req.redirect, 'error')
  const body = JSON.parse(req.body)
  assert.match(body.systemInstruction.parts[0].text, /last local topic was fees/)
  assert.equal(body.contents.length, 1)
  assert.ok(!body.generationConfig.responseSchema.properties.topic.enum.includes('homework'))
  db.exec('UPDATE assistant_usage SET lastCall=0')
  assert.equal((await ask(db, admin, prompt)).topic, 'fees')
})
test('cooldown and daily limits apply to both account and school, then reset by UTC day', async (t) => {
  const db = setup(t)
  const send = t.mock.method(globalThis, 'fetch', async () => response())
  const first = await ask(db, admin, prompt)
  await assert.rejects(ask(db, admin, prompt), { status: 429 })
  assert.equal(first.remaining, 11)
  db.exec('UPDATE assistant_usage SET count=12,lastCall=0')
  assert.equal((await ask(db, admin, prompt)).remaining, 0)
  db.exec(
    "UPDATE assistant_usage SET count=1; INSERT INTO assistant_usage SELECT 'another',day,59,0 FROM assistant_usage",
  )
  assert.match((await ask(db, admin, prompt)).notice, /Daily Gemini limit/)
  assert.deepEqual((await ask(db, admin, { ...prompt, mode: 'school' })).cards, first.cards)
  assert.equal(send.mock.callCount(), 1)
  db.exec("UPDATE assistant_usage SET day='2001-01-01'")
  assert.equal((await ask(db, admin, prompt)).remaining, 11)
  assert.equal(send.mock.callCount(), 2)
})

test('temporary overload uses a second model while key, billing and quota failures do not retry', async (t) => {
  const db = setup(t)
  let failure
  let status = 503
  const send = t.mock.method(globalThis, 'fetch', async () =>
    failure ? Response.json({ error: { message: failure } }, { status }) : response(),
  )
  send.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
  const first = await ask(db, admin, prompt)
  assert.equal(first.mode, 'gemini')
  assert.equal(send.mock.callCount(), 2)
  assert.notEqual(send.mock.calls[0].arguments[0], send.mock.calls[1].arguments[0])
  assert.equal(first.remaining, 11)
  for (const [code, message, expected] of [
    [403, 'Your API key was reported as leaked', 'disabled'],
    [400, 'API key not valid', 'refused'],
    [400, 'User location is not supported', 'region'],
    [400, 'Billing must be enabled', 'billing'],
    [400, 'Invalid schema', 'format'],
    [429, 'Resource exhausted', 'provider limit'],
    [503, 'Overloaded', 'overloaded'],
  ]) {
    db.exec('UPDATE assistant_usage SET lastCall=0')
    const before = send.mock.callCount()
    status = code
    failure = message + ' ' + key
    const reply = await ask(db, admin, prompt)
    assert.ok(reply.notice.includes(expected))
    assert.equal(reply.mode, 'school')
    assert.ok(!JSON.stringify(reply).includes(key))
    assert.equal(send.mock.callCount() - before, code === 503 ? 2 : 1)
  }
})

test('a secondary school uses its own Gemini key and never inherits or shares a key', async (t) => {
  const db = setup(t)
  db.exec("INSERT INTO school_identity VALUES ('north')")
  const fetcher = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['x-goog-api-key'], 'north-key')
    assert.ok(!options.body.includes(admin.id))
    return response()
  })
  assert.equal(read(db, admin).assistant.enabled, false)
  for (const map of [
    { north: { GEMINI_API_KEY: key } },
    { north: { GEMINI_API_KEY: 'north-key' }, south: { GEMINI_API_KEY: 'north-key' } },
  ]) {
    process.env.CLASSWELL_SCHOOL_SERVICES = JSON.stringify(map)
    assert.equal(read(db, admin).assistant.enabled, false)
    assert.equal((await ask(db, admin, prompt)).mode, 'school')
  }
  assert.equal(fetcher.mock.callCount(), 0)
  process.env.CLASSWELL_SCHOOL_SERVICES = JSON.stringify({ north: { GEMINI_API_KEY: 'north-key' } })
  assert.equal(read(db, admin).assistant.enabled, true)
  assert.equal((await ask(db, admin, prompt)).mode, 'gemini')
  assert.equal(fetcher.mock.callCount(), 1)
})
