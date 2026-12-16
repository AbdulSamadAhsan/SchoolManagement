// Use a disposable demo school and simulated installments. No real charges.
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
delete process.env.STRIPE_SECRET_KEY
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
  async function open(role, width) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 800 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    await page.goto('/#online')
    await page.getByRole('heading', { level: 1, name: 'Online payments' }).waitFor()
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
  const admin = await open('admin', 1366)
  const current = (await state(admin)).academicSessions.find((s) => s.active)
  const fee = {
    sessionId: current.id,
    dueDate: current.startDate,
    studentId: 'STU-001',
    name: 'Tuition',
    amountMinor: 12500,
  }
  assert.ok((await admin.request.post('/api/fees', { data: fee })).ok())
  await btn(admin, 'Payment settings').click()
  await dialog(admin).getByLabel('School fee currency').selectOption('USD')
  await dialog(admin).getByLabel('Monthly installment plans').check()
  await submit(admin, 'Save settings')
  const parent = await open('parent', 360)
  await btn(parent, 'New installment plan').click()
  await dialog(parent).getByLabel('Monthly payments').selectOption('3')
  await dialog(parent).getByLabel('I agree to simulate this schedule.').check()
  await submit(parent, 'Start simulation')
  await parent.locator('.plan-row').getByText('Active').waitFor()
  await layout(parent)
  assert.equal((await state(parent)).online.settlement.plans[0].amountMinor, 4166)
  const student = await open('student', 360)
  assert.equal(await btn(student, 'New installment plan').count(), 0)
  assert.equal((await student.request.post('/api/online', { data: { action: 'reconcile' } })).status(), 403)
  await admin.setViewportSize({ width: 360, height: 780 })
  await admin.reload()
  for (let i = 0; i < 2; i++) {
    await btn(admin, 'Reconcile now').click()
    await submit(admin, 'Run reconciliation')
    await admin.locator('.plan-row').getByText('1 of 3 paid').waitFor()
  }
  await layout(admin)
  assert.equal((await state(admin)).online.requests.length, 1)
  await parent.reload()
  await parent.getByText('PAY-001').waitFor()
  await btn(parent, 'Cancel plan').click()
  await submit(parent, 'Stop payments')
  await parent.locator('.plan-row').getByText('Cancelled').waitFor()
  await admin.reload()
  await btn(admin, 'Refund').click()
  await dialog(admin).getByLabel('Reason shared with payer').fill('Changed payment method')
  await dialog(admin).getByLabel('I confirm the full refund.').check()
  await submit(admin, 'Simulate refund')
  await admin.locator('.online-row').getByText('Refunded', { exact: true }).waitFor()
  await admin.locator('.plans summary').click()
  await layout(admin)
  await parent.reload()
  await parent.getByText('Refund · Changed payment method').waitFor()
  const after = (await state(parent)).online
  assert.equal(after.balances[0].balanceMinor, 12500)
  assert.equal(after.balances[0].pending, false)
  assert.deepEqual(errors, [])
  console.log('Passed mobile enrollment, reconciliation, duplicate checks, cancellation and refund.')
} finally {
  await browser?.close()
  server.close()
}
