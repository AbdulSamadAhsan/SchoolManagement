import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'
const accounts = {},
  bootstrap = {}
for (const role of ['admin', 'teacher', 'parent', 'student']) {
  const email = role + '@classwell.example',
    password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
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
  const page = await browser.newPage({ baseURL, viewport: { width: 360, height: 780 } })
  const student = await browser.newPage({ baseURL })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const post = async (p, path, data) => {
    const res = await p.request.post('/api/' + path, { data })
    assert.ok(res.ok(), path + ' request ' + res.status())
    return res.json()
  }
  const state = () => page.request.get('/api/state').then((r) => r.json())
  const initial = await post(page, 'login', accounts.admin)
  await post(student, 'login', accounts.student)
  const s = initial.academicSessions.find((s) => s.active)
  await post(page, 'online', {
    action: 'configure',
    transfer: true,
    instructions: 'School account',
    currency: 'USD',
    card: false,
    revision: 0,
  })
  await post(page, 'fees', {
    sessionId: s.id,
    dueDate: s.startDate,
    studentId: 'STU-001',
    name: 'Tuition',
    amountMinor: 10000,
  })
  await post(student, 'online', {
    action: 'submit',
    method: 'transfer',
    feeId: 'FEE-001',
    amountMinor: 4000,
    reference: 'BNK990',
    revision: 1,
  })
  await page.goto('/#fees', { waitUntil: 'commit' })
  const button = (name, p = page) => p.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  await button('Actions for Tuition').click()
  await button('Record payment').click()
  await dialog.getByText(/transfer for this fee awaits review/).waitFor()
  await dialog.getByRole('combobox', { name: 'Payment method' }).selectOption('transfer')
  await dialog.getByLabel('Payment amount').fill('40')
  await dialog.locator('[name=reference]').fill('Transfer BNK-990')
  await button('Record payment', dialog).click()
  await dialog
    .getByRole('alert')
    .filter({ hasText: /awaiting review/ })
    .waitFor()
  assert.ok(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
  assert.equal((await state()).fees[0].payments.length, 0)
  await dialog.locator('[name=reference]').fill('BNK991')
  await button('Record payment', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  const account = await state()
  assert.equal(account.fees[0].payments.length, 1)
  assert.equal(account.fees[0].payments[0].manualTransfer, true)
  assert.equal(account.extras.tills.receipts.length, 0)
  await page.goto('/#online', { waitUntil: 'commit' })
  await button('Payment settings').click()
  assert.equal(await dialog.getByLabel('School fee currency').isDisabled(), true)
  assert.deepEqual(errors, [])
  console.log(
    'Mobile 360 px confirmed pending notice, conflict, distinct bank receipt, till exclusions and locked currency.',
  )
} finally {
  await browser?.close()
  server.close()
}
