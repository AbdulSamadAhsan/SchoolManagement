// Run after npm run build. All records and credentials are disposable.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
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
    viewport: { width: 1440, height: 900 },
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByLabel(new RegExp('^' + name + '\\b', 'i'))
  const session = main.getByLabel('Academic session', { exact: true })
  const rows = main.locator('.finance-row').filter({ visible: true })
  const title = 'Income & expenses'
  const heading = main.getByRole('heading', { name: title, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  async function write(path, data, method = 'POST') {
    const response = await page.request.fetch('/api/' + path, { method, data })
    assert.ok(response.ok(), method + ' ' + path + ' returned ' + response.status())
    return response.json()
  }
  async function totals(...expected) {
    const values = main.locator('.finance-summary strong')
    await values.first().waitFor()
    assert.deepEqual(
      (await values.allTextContents()).map((v) => v.trim().replace('−', '-')),
      expected,
    )
  }
  async function checkWidth() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible()) {
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    }
  }
  async function submit(label) {
    await button(label, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function downloadCSV() {
    const [download] = await Promise.all([page.waitForEvent('download'), button('Export CSV', main).click()])
    const text = await readFile(await download.path(), 'utf8')
    await download.delete()
    return text.split('\r\n')
  }
  async function add(type, name, category, amount, date) {
    await button('Add ' + type, main)
      .first()
      .click()
    await field('Description').fill(name)
    await field('Category').fill(category)
    await field('Amount').fill(amount)
    await field('Date').fill(date)
    await field('Reference').fill('Register 124')
    await checkWidth()
    await submit('Save ' + type)
    await button('Actions for ' + name).waitFor()
  }
  async function action(name, label) {
    await button('Actions for ' + name).click()
    await button(label).click()
    await dialog.waitFor()
  }

  const school = await write('login', accounts.admin)
  const active = school.academicSessions.find((s) => s.active)
  const { id: sessionId, startDate: date } = active
  const years = await write('academics', {
    name: 'Previous year',
    startDate: '2020-08-01',
    endDate: '2021-07-31',
  })
  const previous = years.academicSessions.find((s) => !s.active)

  // The ledger should include one partial payment and one paid net salary.
  // The remainder due, voided receipt and pending payslip must not affect it.
  const charge = await write('fees', {
    sessionId,
    studentId: school.students[0].id,
    name: 'Tuition',
    amountMinor: 20000,
    dueDate: active.endDate,
  })
  const payment = { sessionId, date, feeId: charge.fees[0].id }
  const mistaken = await write('payments', { ...payment, amountMinor: 1234 })
  await write('payments/' + mistaken.fees[0].payments[0].id, { sessionId, voided: true }, 'PATCH')
  await write('payments', { ...payment, amountMinor: 8234 })
  const pay = {
    sessionId,
    month: date.slice(0, 7),
    baseMinor: 9500,
    allowancesMinor: 1000,
    deductionsMinor: 3025,
  }
  const { payroll } = await write('payroll', { ...pay, teacherId: school.teachers[0].id })
  await write('payroll', { ...pay, teacherId: school.teachers[1].id })
  await write(
    'payroll/' + payroll[0].id,
    {
      sessionId,
      revision: payroll[0].revision,
      status: 'paid',
      paidOn: date,
    },
    'PATCH',
  )

  await page.goto('/')
  await expandModules(page)
  await button(title, page.getByRole('navigation')).click()
  await heading.waitFor()
  await totals('82.34', '74.75', '7.59')
  assert.equal(await rows.count(), 2)
  assert.equal((await state()).transactions.length, 0)
  await rows.filter({ hasText: 'Tuition' }).click()
  assert.equal(await button('Edit entry', dialog).count(), 0)
  assert.equal(await button('Void entry', dialog).count(), 0)
  await button('Done', dialog).click()
  await add('income', 'Alumni gift', 'Donations', '50.61', date)
  await totals('132.95', '74.75', '58.20')
  await page.setViewportSize({ width: 360, height: 760 })
  await add('expense', 'Printer paper', 'Supplies', '12.99', active.endDate)
  await totals('132.95', '87.74', '45.21')
  await checkWidth()
  await button('Filters', main).click()
  const extra = main.locator('#more-filters')
  await extra.getByLabel('Source').selectOption('Manual')
  assert.equal(await rows.count(), 2)
  await extra.getByLabel('From').fill(active.endDate)
  await extra.getByLabel('Category').selectOption('Supplies')
  await main.getByLabel('Transaction type').selectOption('expense')
  assert.equal(await rows.count(), 1)
  await checkWidth()
  const csv = await downloadCSV()
  assert.equal(csv.length, 2)
  assert.match(csv[1], /"Printer paper".*,"Active",12\.99,-12\.99$/)
  await button('Clear filters', main).click()
  const search = main.getByLabel('Search transactions')
  await search.fill('printer')
  assert.equal(await rows.count(), 1)
  await action('Printer paper', 'Edit entry')
  assert.equal(await field('Reference').inputValue(), 'Register 124')
  await field('Amount').fill('17.40')
  await submit('Save changes')
  await search.clear()
  await page.reload()
  await totals('132.95', '92.15', '40.80')
  await action('Printer paper', 'Void entry')
  await submit('Void entry')
  await totals('132.95', '74.75', '58.20')
  assert.equal(await rows.filter({ hasText: 'Printer paper' }).count(), 0)
  const status = main.getByLabel('Entry status')
  await status.selectOption('voided')
  await rows.filter({ hasText: 'Printer paper' }).first().waitFor()
  const voided = await downloadCSV()
  assert.equal(voided.length, 3)
  assert.ok(voided.slice(1).every((line) => line.endsWith(',0.00')))
  assert.equal(await button('Actions for Printer paper').count(), 0)
  await status.selectOption('active')
  await checkWidth()

  await session.selectOption(previous.id)
  await button('Actions for Alumni gift').waitFor({ state: 'hidden' })
  await totals('0.00', '0.00', '0.00')
  await add('expense', 'Water bill', 'Utilities', '23.05', previous.startDate)
  await totals('0.00', '23.05', '-23.05')
  await page.reload()
  await button('Actions for Water bill').waitFor()
  assert.equal(await session.inputValue(), previous.id)
  await action('Water bill', 'Edit entry')
  await field('Reference').fill('=1+1, "invoice"')
  await submit('Save changes')
  assert.ok((await downloadCSV())[1].includes(`"'=1+1, ""invoice"""`))
  await session.selectOption(sessionId)
  await button('Actions for Alumni gift').waitFor()
  await totals('132.95', '74.75', '58.20')
  await session.selectOption(previous.id)
  await button('Actions for Water bill').waitFor()
  await totals('0.00', '23.05', '-23.05')
  assert.equal((await state()).feeSessionId, sessionId)

  await page.setViewportSize({ width: 1366, height: 768 })
  for (const role of ['teacher', 'student', 'parent']) {
    const user = await write('login', accounts[role])
    assert.equal(user.transactions, undefined)
    await page.goto('/#finance')
    await page.reload()
    await button('Account menu').waitFor()
    assert.equal(await button(title).count(), 0)
    assert.equal(await heading.count(), 0)
    assert.equal((await page.request.post('/api/transactions', { data: {} })).status(), 403)
    assert.equal((await page.request.get('/api/fees/' + previous.id)).status(), 403)
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed income and expenses, receipts, net payroll, session isolation, mobile and access checks.',
  )
} finally {
  await browser?.close()
  server.close()
}
