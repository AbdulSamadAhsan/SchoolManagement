// Run after npm run build. All records and credentials are disposable.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const accounts = {}
const bootstrap = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}

const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 1440, height: 960 },
  })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  const label = (name, scope = dialog) => scope.getByLabel(name, { exact: true })
  async function submit(name) {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function login(role) {
    await page.getByLabel('Email address').fill(accounts[role].email)
    await page.locator('input[name="password"]').fill(accounts[role].password)
    await button('Sign in').click()
    await button('Account menu').waitFor()
    return state()
  }
  async function width() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible())
      assert.ok(
        await dialog.evaluate(
          (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth,
        ),
      )
  }
  async function mark() {
    await button('Save attendance').click()
    await button('Discard changes').waitFor({ state: 'hidden' })
  }
  await page.goto('/')

  const original = await login('admin')
  const year = original.academicSessions.find((s) => s.active)
  const date = year.startDate
  const post = async (path, data, method = 'POST') => {
    const res = await page.request.fetch('/api/' + path, { method, data })
    if (!res.ok()) throw Error(await res.text())
    return await res.json()
  }
  const vac = (
    await post('vacancies', { type: 'Support', name: 'Cook', department: 'Catering', openings: 1 })
  ).vacancies[0]
  const applicant = (
    await post('applicants', { vacancyId: vac.id, name: 'Sam Baker', email: 'sam.baker@example.test' })
  ).applicants[0]
  await post('applicants/' + applicant.id, { stage: 'Hired' }, 'PATCH')
  const i = (await post('inventory', { name: 'Pencil' })).inventory.find((x) => x.name === 'Pencil')
  const supp = (
    await post('purchasing', { action: 'supplier', name: 'Primary Supply', phone: '555', contact: 'Owner' })
  ).purchasing.suppliers[0]
  const order = (
    await post('purchasing', {
      action: 'order',
      supplierId: supp.id,
      lines: [{ itemId: i.id, quantity: 2, unitMinor: 300 }],
      date,
      expected: date,
    })
  ).purchasing.orders[0]
  await post('purchasing', {
    action: 'receive',
    orderId: order.id,
    revision: 1,
    itemId: i.id,
    quantity: 2,
    reference: 'delivery',
    date,
  })
  await post('purchasing', {
    action: 'invoice',
    orderId: order.id,
    revision: 2,
    reference: 'INV-S',
    amountMinor: 600,
    date,
    dueDate: date,
  })
  await page.reload()
  await expandModules(page)
  await button('Teacher attendance').click()
  await button('Support staff', main).click()
  await button('Present for Sam Baker').click()
  await mark()
  assert.equal((await state()).supportAttendance[0].status, 'present')
  await page.setViewportSize({ width: 375, height: 842 })
  await width()
  await page.goto('/#payroll')
  await button('Support staff', main).click()
  await button('Create payslip', main).click()
  await label('Support employee').selectOption(applicant.id)
  await label('Base salary').fill('230.11')
  await width()
  await submit('Create payslip')
  await button('View payslip for Sam Baker').click()
  await button('Mark paid', dialog).click()
  await label('Payment reference').fill('R99')
  await submit('Mark paid')
  assert.equal((await state()).supportPayroll[0].netMinor, 23011)
  await page.goto('/#finance')
  await main.getByText('Sam Baker', { exact: true }).first().waitFor()
  await width()
  await page.goto('/#purchasing')
  await button('Record payment', main).click()
  await dialog.locator('[name=mode]').selectOption('expense')
  await dialog.locator('[name=payment]').fill('TX1')
  await dialog.locator('[name=amount]').fill('2')
  await dialog.locator('[name=paidOn]').fill(date)
  await width()
  await submit('Post expense')
  await main.getByText(/Paid 2.00/).waitFor()
  await width()
  const updated = await state()
  assert.equal(updated.purchasing.invoices[0].remaining, 400)
  assert.equal(updated.transactions.find((t) => t.reference === 'TX1').amountMinor, 200)
  assert.deepEqual(errors, [])
  console.log('Verified staff and invoice workflows with a disposable school at desktop and mobile widths.')
} finally {
  await browser?.close()
  server.close()
}
