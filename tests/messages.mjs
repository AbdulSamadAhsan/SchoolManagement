// Run after npm run build. All messages are exchanged on a disposable local server.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium, request } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}

const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser, admin
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  admin = await request.newContext({ baseURL })
  assert.ok((await admin.post('/api/login', { data: accounts.admin })).ok())
  const link = async (studentIds) => {
    const r = await admin.patch('/api/parents/PAR-001', { data: { studentIds } })
    assert.ok(r.ok())
    return r.json()
  }
  const school = await link(['STU-001', 'STU-002'])
  const [first, other] = school.students
  const errors = []
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  async function open(role, width) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 780 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    await page.goto('/#messages')
    await button(page, 'Account menu').waitFor()
    return page
  }
  const contact = (page, child) => page.locator('.chat-item').filter({ hasText: child.name })
  const draft = (page) => page.getByLabel('Message', { exact: true })
  const note = (page, body) => page.getByRole('log').getByText(body, { exact: true })
  const checkWidth = async (page) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await page.locator('.inbox').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  async function send(page, body) {
    await draft(page).fill(body)
    await button(page, 'Send message').click()
    await note(page, body).waitFor()
    assert.equal(await draft(page).inputValue(), '')
  }
  const teacher = await open('teacher', 1366)
  await teacher.getByLabel('Search contacts').fill(other.name)
  assert.equal(await teacher.locator('.chat-item').count(), 1)
  await contact(teacher, other).click()
  await draft(teacher).fill('Draft for the second child')
  await teacher.getByLabel('Search contacts').clear()
  await contact(teacher, first).click()
  assert.equal(await draft(teacher).inputValue(), '')
  assert.ok(await button(teacher, 'Send message').isDisabled())
  const message = 'Please return the permission slip by Friday.'
  await send(teacher, message)
  await checkWidth(teacher)
  const parent = await open('parent', 360)
  await contact(parent, first).getByText('1 unread').waitFor()
  await checkWidth(parent)
  await contact(parent, first).click()
  await note(parent, message).waitFor()
  const reply = 'Thank you. I will send it tomorrow.'
  await send(parent, reply)
  await checkWidth(parent)
  await button(parent, 'Back to contacts').click()
  await contact(parent, other).click()
  assert.equal(await parent.getByRole('log').count(), 0)

  await button(teacher, 'Refresh messages').click()
  await note(teacher, reply).waitFor()
  await contact(teacher, first).locator('.chat-count').waitFor({ state: 'hidden' })
  await teacher.reload()
  await contact(teacher, first).click()
  await note(teacher, reply).waitFor()
  await contact(teacher, other).click()
  assert.equal(await draft(teacher).inputValue(), '')
  await teacher.setViewportSize({ width: 320, height: 660 })
  await send(teacher, 'x'.repeat(2000))
  await checkWidth(teacher)
  await link([first.id])
  await draft(teacher).fill('This should be rejected')
  await button(teacher, 'Send message').click()
  await teacher.getByRole('alert').filter({ hasText: 'unavailable' }).waitFor()
  await button(teacher, 'Refresh messages').click()
  await contact(teacher, first).waitFor()
  assert.equal(await contact(teacher, other).count(), 0)
  for (const role of ['admin', 'student']) {
    const denied = await open(role, 1366)
    assert.equal(await denied.locator('.inbox').count(), 0)
    assert.equal(await button(denied, 'Messages').count(), 0)
    assert.equal((await denied.request.post('/api/messages', { data: {} })).status(), 403)
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed private parent and teacher messages, replies, child boundaries, access and mobile checks.',
  )
} finally {
  await browser?.close()
  await admin?.dispose()
  server.close()
}
