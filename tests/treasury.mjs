// Run after npm run build. All records and credentials are disposable.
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
    viewport: { width: 1440, height: 900 },
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByLabel(new RegExp('^' + name + '\\b', 'i'))

  const visit = async (key) => {
    await page.goto('/#' + key)
    await main.locator('h1').waitFor()
  }
  const save = async (label) => {
    await button(label, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const login = async (data) => assert.ok((await page.request.post('/api/login', { data })).ok())
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await login(accounts.admin)
  const post = async (path, data) => {
    const response = await page.request.post('/api/' + path, { data })
    assert.equal(response.status(), 200, path)
  }
  const state = async () => await (await page.request.get('/api/state')).json()
  const setup = await state()
  const session = setup.academicSessions.find((s) => s.active)
  const sessionId = session.id
  const teacherId = 'TCH-001',
    studentId = 'STU-001'
  await post('payroll', { sessionId, month: session.startDate.slice(0, 7), teacherId, baseMinor: 130045 })
  await post('fees', {
    sessionId,
    name: 'School fair',
    studentId,
    amountMinor: 2112,
    dueDate: session.startDate,
  })
  await visit('budgets')
  await button('Set budget for Salaries', main).click()
  await field('Expense limit').fill('1000')
  await save('Save budget')
  await main.getByText('300.45 over budget').waitFor()
  await button('Edit Salaries', main).click()
  await field('Expense limit').fill('1800')
  await save('Save budget')
  await main.getByText('499.55 remaining').waitFor()
  const [exported] = await Promise.all([page.waitForEvent('download'), button('Export CSV', main).click()])
  assert.equal(exported.suggestedFilename(), 'budget-' + sessionId + '.csv')
  await exported.delete()
  await page.setViewportSize({ width: 360, height: 760 })
  await fits()
  await visit('payouts')
  await main.getByRole('checkbox').first().check()
  await button('Review transfers', main).click()
  await dialog.getByRole('checkbox').check()
  await save('Schedule transfers')
  await main.getByText('Scheduled', { exact: true }).waitFor()
  await fits()
  await button('Cancel transfer', main).click()
  await save('Cancel transfer')
  await main.getByRole('checkbox').first().check()
  await button('Review transfers', main).click()
  await dialog.getByRole('checkbox').check()
  await save('Schedule transfers')
  await button('Run due transfers', main).click()
  await dialog.getByRole('checkbox').check()
  await save('Process transfers')
  await main.getByText('Paid', { exact: true }).waitFor()
  assert.equal((await state()).payroll[0].status, 'paid')
  await visit('budgets')
  await main.getByText('1,300.45 spent', { exact: true }).waitFor()
  await visit('wallet')
  await main.getByLabel('Student wallet owner').selectOption(studentId)
  await button('Record deposit', main).click()
  await field('Amount').fill('30.25')
  await field('Reference').fill('RF-517')
  await dialog.getByRole('checkbox').check()
  await save('Record deposit')
  await main.getByText(/RF-517/).waitFor()
  await fits()
  await post('logout', {})
  await login(accounts.student)
  await page.reload()
  await button('Pay from wallet', main).first().click()
  assert.equal(await field('Amount').inputValue(), '21.12')
  await dialog.getByRole('checkbox').check()
  await save('Pay from wallet')
  await main
    .getByText(/Fee payment/, { exact: true })
    .first()
    .waitFor()
  const student = await state()
  assert.equal(student.treasury.entries.length, 2)
  const entry = student.treasury.entries[0]
  assert.equal(entry.amountMinor, -2112)
  assert.ok(entry.paymentId)
  assert.equal(student.treasury.payouts, undefined)
  assert.equal(await button('Record deposit', main).count(), 0)
  await fits()
  await button('Fees & receipts', main).click()
  await page.waitForURL(/#myfees/)
  await post('logout', {})
  await login(accounts.admin)
  const voided = await page.request.patch('/api/payments/' + entry.paymentId, {
    data: { sessionId, voided: true },
  })
  assert.equal(voided.status(), 200)
  const school = await state()
  assert.equal(school.treasury.entries[0].kind, 'reversal')
  assert.deepEqual(errors, [])
  console.log('Treasury budget, payroll batch, student wallet, fee reversal and mobile checks passed.')
} finally {
  await browser?.close()
  server.close()
}
