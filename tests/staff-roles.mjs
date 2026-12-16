// Run after npm run build. The server and the staff accounts are disposable.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: role, email, password }).password
}
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const admin = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } })
  const staff = await browser.newPage({ baseURL, viewport: { width: 1270, height: 810 } })
  const errors = []
  for (const page of [admin, staff]) {
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(17000)
  }
  const fits = async (page) =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
  const staffAccount = { email: 'school-desk@roles.example', password: randomBytes(3).toString('hex') }
  assert.ok((await admin.request.post('/api/login', { data: accounts.admin })).ok())
  await admin.goto('/#access')
  await click(admin, 'Add staff')
  const form = admin.getByRole('dialog')
  await form.getByLabel('Full name').fill('School desk')
  await form.getByLabel('Email address').fill(staffAccount.email)
  await form.getByLabel('Password', { exact: true }).fill(staffAccount.password)
  await form.locator('select[name=roleId]').selectOption({ label: 'Librarian' })
  await form.locator('summary').click()
  await form.getByRole('checkbox', { name: /Receptionist/ }).check()
  await fits(admin)
  await click(form, 'Create account')
  await form.waitFor({ state: 'hidden' })
  await admin.getByText(/Librarian \/ Receptionist/).waitFor()
  assert.ok((await staff.request.post('/api/login', { data: staffAccount })).ok())
  await staff.goto('/#assistant')
  await click(staff, 'How many books are overdue?')
  await click(staff, 'School only')
  await staff.getByText(/active loans/).waitFor()
  assert.equal(await staff.getByRole('button', { name: 'Ask Gemini' }).count(), 0)
  await staff.setViewportSize({ width: 360, height: 780 })
  await fits(staff)
  await click(staff, 'Account menu')
  await click(staff, 'Switch role')
  const select = staff.getByRole('dialog')
  await select.getByLabel('Switch to').selectOption({ label: 'Receptionist' })
  await click(select, 'Switch role')
  await staff.getByRole('heading', { name: 'Receptionist', exact: true }).waitFor()
  await fits(staff)
  await staff.goto('/#assistant')
  await click(staff, 'How many visitors are on campus?')
  await click(staff, 'School only')
  await staff.getByText(/visitors are checked in/).waitFor()
  await fits(staff)
  assert.equal(await staff.getByText('How many books are overdue?').count(), 0)
  const data = await (await staff.request.get('/api/state')).json()
  assert.ok(data.visitors && !data.books && !data.fees)
  assert.deepEqual(errors, [])
  console.log('Passed multi-role staff assignment, role switch, scoped local assistant and mobile widths.')
} finally {
  await browser?.close()
  server.close()
}
