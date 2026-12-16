// Disposable demo school and a fake Google endpoint. Never use live secrets in tests.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Build the portal first.')
const accounts = {},
  bootstrap = {}
const examples = {
  admin: ['How much is outstanding in fees this session?', 'Fees', 'fees'],
  teacher: ['Which assignments need my attention?', 'Homework', 'homework'],
  student: ['What should I revise for my next exam?', 'Upcoming exams', 'results'],
  parent: ['Has my child improved since last session?', 'Performance comparison', 'comparison'],
}
for (const role of Object.keys(examples)) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}

const realFetch = globalThis.fetch
const seen = []
const answer = 'Look for changes between assessments. Check the subject view for details.'
const fakeKey = 'mock-secret-for-browser-test'
process.env.GEMINI_API_KEY = fakeKey
globalThis.fetch = async (url, options) => {
  assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com')
  assert.equal(options.headers['x-goog-api-key'], fakeKey)
  seen.push(JSON.parse(options.body))
  return Response.json({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ topic: 'results', answer }) }] } }],
  })
}
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  for (const [role, [prompt, title, page]] of Object.entries(examples)) {
    const tab = await browser.newPage({ baseURL, viewport: { width: 1300, height: 900 } })
    tab.setDefaultTimeout(12000)
    tab.on('pageerror', (e) => errors.push(e.message))
    const login = await tab.request.post('/api/login', { data: accounts[role] })
    assert.ok(login.ok())
    const state = await login.json()
    assert.ok(!JSON.stringify(state).includes(fakeKey))
    await tab.goto('/')
    await tab
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('button', { name: 'Classwell AI', exact: true })
      .click()
    const main = tab.getByRole('main')
    const btn = (name) => main.getByRole('button', { name, exact: true })
    const input = main.getByLabel('Your question')
    await main.getByRole('heading', { name: 'Classwell AI', exact: true }).waitFor()
    const fits = async () => {
      for (const width of [320, 390, 768, 1024, 1360]) {
        await tab.setViewportSize({ width, height: 820 })
        assert.ok(
          await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          role + ' overflow ' + width,
        )
      }
    }
    await fits()
    if (role === 'parent') assert.equal(await main.getByLabel('Child').inputValue(), state.students[0].id)
    if (role === 'teacher') {
      const subject = state.teaching.subjects.find((s) => s.classIds.length)
      await main.getByLabel('Subject', { exact: true }).selectOption(subject.id)
      await main.getByLabel('Class', { exact: true }).selectOption(subject.classIds[0])
    }
    const start = seen.length
    await btn(prompt).click()
    assert.equal(await input.inputValue(), prompt)
    await btn('School only').click()
    await main.locator('.cw-ai-record h3').first().waitFor()
    assert.ok(
      (await main.locator('.cw-ai-record h3').first().innerText()).includes(title),
      role + ' title ' + (await main.locator('.cw-ai-record h3').first().innerText()),
    )
    assert.equal(seen.length, start)
    await fits()
    await input.fill('Summarize exam results')
    await btn('Ask Gemini').click()
    await main.getByText(answer, { exact: true }).waitFor()
    assert.equal(seen.length, start + 1)
    await fits()
    assert.ok(!(await main.innerText()).includes(fakeKey))
    if (process.env.CW_QA_DIR)
      await tab.screenshot({ path: process.env.CW_QA_DIR + '/' + role + '-reply.png', fullPage: true })
    await btn('New chat').click()
    assert.equal(await main.getByText(answer).count(), 0)
    if (process.env.CW_QA_DIR) {
      await tab.setViewportSize({ width: 375, height: 830 })
      await tab.screenshot({ path: process.env.CW_QA_DIR + '/' + role + '-intro.png', fullPage: true })
    }
    await input.fill('My email is admin@example.test')
    await btn('Ask Gemini').click()
    await main.getByRole('alert').waitFor()
    assert.equal(seen.length, start + 1)
    await btn(prompt).click()
    await btn('School only').click()
    await main.locator('.cw-ai-record button').first().click()
    await tab.waitForURL('**/#' + page)
    await tab.goto('/#assistant')
    await main.getByRole('heading', { name: 'Classwell AI' }).waitFor()
    await input.waitFor()
    assert.equal(await main.locator('.cw-ai-record').count(), 0)
    if (role === 'student' || role === 'parent') {
      await input.fill('Pay tuition by card through Stripe')
      await btn('Ask Gemini').click()
      await btn('Open Online payments').click()
      await tab.waitForURL('**/#online')
      await main.getByRole('heading', { name: 'Online payments', exact: true }).waitFor()
      assert.equal(seen.length, start + 1)
    }
    await tab.close()
    console.log(role, 'scoped live records, linked pages, Gemini mock, privacy and mobile checks passed')
  }
  assert.deepEqual(errors, [])
} finally {
  globalThis.fetch = realFetch
  await browser?.close()
  server.close()
}
