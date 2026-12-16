// Run after npm run build. All participants are disposable local accounts.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'student', 'parent', 'teacher']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const errors = []
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const btn = (page, name) => page.getByRole('button', { name, exact: true })
  const dialog = (page) => page.getByRole('dialog')
  const state = async (page) => (await page.request.get('/api/state')).json()
  async function open(role, width, path) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 800 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    await page.goto('/#' + path)
    await page
      .getByRole('heading', {
        level: 1,
        name: path === 'meetings' ? 'Parent meetings' : role === 'teacher' ? 'Student chat' : 'Teacher chat',
      })
      .waitFor()
    return page
  }
  async function layout(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog(page).isVisible())
      assert.ok(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  async function submit(page, label) {
    await layout(page)
    await btn(dialog(page), label).click()
    await dialog(page).waitFor({ state: 'hidden' })
  }
  async function send(page, text) {
    await page.getByLabel('Message', { exact: true }).fill(text)
    await btn(page, 'Send message').click()
    await page.getByRole('log').getByText(text).waitFor()
    await layout(page)
  }
  const student = await open('student', 360, 'chat')
  await student.locator('.chat-item').click()
  await send(student, 'Can I see my homework?')
  const teacher = await open('teacher', 1366, 'chat')
  await teacher.getByText('1 unread', { exact: true }).waitFor()
  await teacher.locator('.chat-item').click()
  await teacher.getByRole('log').getByText('Can I see my homework?').waitFor()
  await send(teacher, 'Please check Homework.')
  await btn(student, 'Refresh messages').click()
  await student.getByRole('log').getByText('Please check Homework.').waitFor()
  const parent = await open('parent', 360, 'meetings')
  assert.equal((await parent.request.get('/api/chat/CHT-001')).status(), 403)
  assert.equal((await student.request.post('/api/meetings', { data: {} })).status(), 403)
  assert.equal((await state(parent)).conversations[0].latest, undefined)
  await btn(parent, 'Request a meeting').click()
  await dialog(parent).getByLabel('Teacher and student').selectOption({ index: 1 })
  await dialog(parent).getByLabel('Topic').fill('Discuss progress')
  const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
  await dialog(parent)
    .getByLabel('Meeting time')
    .fill(future + 'T12:00')
  await dialog(parent).getByLabel('Location').fill('Room 1')
  await submit(parent, 'Send request')
  await parent.locator('.meeting-row').getByText('Pending').waitFor()
  await layout(parent)
  await teacher.goto('/#meetings')
  await btn(teacher, 'Review').click()
  await dialog(teacher).getByLabel('Decision').selectOption('propose')
  await dialog(teacher)
    .getByLabel('Meeting time')
    .fill(future + 'T13:00')
  await dialog(teacher).getByLabel('Location').fill('Room 2')
  await submit(teacher, 'Send response')
  await parent.reload()
  await btn(parent, 'Review').click()
  await dialog(parent).getByText('Room 2').waitFor()
  await dialog(parent).getByLabel('Decision').selectOption('accept')
  await submit(parent, 'Send response')
  await parent.locator('.meeting-row').getByText('Scheduled').waitFor()
  await teacher.reload()
  await teacher.locator('.meeting-row').getByText('Scheduled').waitFor()
  await btn(teacher, 'Cancel').click()
  await submit(teacher, 'Confirm cancellation')
  await teacher.locator('.meeting-row').getByText('Cancelled').waitFor()
  await btn(teacher, 'Offer a slot').click()
  await dialog(teacher)
    .getByLabel('Meeting time')
    .fill(future + 'T15:00')
  await dialog(teacher).getByLabel('Video meeting').check()
  await submit(teacher, 'Publish slot')
  await teacher.locator('.meeting-slot').getByText('30 minutes · Video meeting').waitFor()
  await parent.reload()
  await btn(parent, 'Book').click()
  await dialog(parent).getByLabel('Topic').fill('Midterm goals')
  await submit(parent, 'Confirm booking')
  await parent.locator('.meeting-row').getByText('Join video').waitFor()
  await layout(parent)
  await teacher.reload()
  await teacher.locator('.meeting-row').getByText('Midterm goals').waitFor()
  assert.equal(await teacher.locator('.meeting-slot').count(), 0)
  await btn(teacher, 'Reschedule').click()
  await dialog(teacher)
    .getByLabel('Meeting time')
    .fill(future + 'T16:00')
  await submit(teacher, 'Propose change')
  await parent.reload()
  await btn(parent, 'Review change').click()
  await dialog(parent).getByLabel('Decision').selectOption('acceptChange')
  await submit(parent, 'Send response')
  await layout(parent)
  const [confirmed] = (await state(parent)).meetings.filter((m) => m.status === 'Scheduled')
  assert.equal(confirmed.startsAt, await parent.evaluate((s) => new Date(s).toISOString(), future + 'T16:00'))
  assert.deepEqual(errors, [])
  console.log(
    'Passed teacher and student chat, private parent scheduling, alternate times, cancellation and mobile layouts.',
  )
} finally {
  await browser?.close()
  server.close()
}
