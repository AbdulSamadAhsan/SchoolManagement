// Browser regression for manual salary payments. Uses a disposable school and no transfer provider.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  async function save(path, data, method = 'POST') {
    const response = await page.request.fetch('/api/' + path, { data, method })
    assert.equal(response.status(), 200, method + ' ' + path)
    return response.json()
  }
  async function fits() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible()) {
      assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
    }
  }
  async function submit(name) {
    await button(dialog, name).click()
    await dialog.waitFor({ state: 'hidden' })
  }

  const school = await save('login', accounts.admin)
  const teacher = school.teachers[0]
  const year = school.academicSessions.find((s) => s.active)
  const vacancy = await save('vacancies', {
    type: 'Support',
    name: 'Cook',
    department: 'Catering',
    openings: 1,
  })
  const employee = (
    await save('applicants', {
      vacancyId: vacancy.vacancies[0].id,
      name: 'Sam Baker',
      email: 'sam.baker@example.test',
    })
  ).applicants[0]
  await save('applicants/' + employee.id, { stage: 'Hired' }, 'PATCH')
  await page.goto('/#salaries')
  await main.getByRole('heading', { name: 'Salary payments', exact: true }).waitFor()
  const row = (person) => main.getByRole('article').filter({ hasText: person.name })
  async function create(person, base) {
    await button(main, 'Create payslip').first().click()
    await dialog.getByRole('combobox', { name: 'Employee', exact: true }).selectOption(person.id)
    await dialog.getByLabel('Base salary').fill(base)
    await dialog.getByLabel('Allowances').fill('75.10')
    await dialog.getByLabel('Deductions').fill('25.05')
    await fits()
    await submit('Create payslip')
    await button(row(person), 'Record payment').waitFor()
  }

  await create(employee, '800')
  await page.setViewportSize({ width: 320, height: 720 })
  await create(teacher, '2500.02')
  await fits()
  const reference = 'BANK-TX-8091'
  await button(row(teacher), 'Record payment').click()
  await dialog.getByRole('heading', { name: 'Record salary payment' }).waitFor()
  assert.match(await dialog.innerText(), /2,550\.07/)
  await dialog.getByLabel('Payment method').selectOption('bank')
  const ref = dialog.getByLabel(/Payment reference/i)
  const paidOn = await dialog.getByLabel('Payment date').inputValue()
  assert.ok(await ref.evaluate((input) => input.validity.valueMissing))
  await button(dialog, 'Record payment').click()
  assert.equal((await state()).payroll[0].status, 'pending')
  await ref.fill(reference)
  await fits()
  await submit('Record payment')
  await page.reload()
  await button(row(teacher), 'View payslip').waitFor()
  assert.match(await row(teacher).innerText(), /Bank transfer/i)
  assert.equal(await button(row(teacher), 'Record payment').count(), 0)
  await fits()
  const data = await state()
  const [paid] = data.payroll
  assert.equal(paid.sessionId, year.id)
  assert.equal(paid.netMinor, 255007)
  assert.equal(paid.paidOn, paidOn)
  assert.equal(paid.paymentMethod, 'bank')
  assert.equal(paid.reference, reference)
  assert.equal(data.supportPayroll[0].status, 'pending')
  await main.getByLabel('Search salaries').fill(reference)
  assert.equal(await row(employee).count(), 0)
  await button(main, 'Clear filters').click()
  await main.getByLabel('Payment status').selectOption('pending')
  assert.equal(await row(teacher).count(), 0)
  await button(main, 'Clear filters').click()
  await button(row(teacher), 'View payslip').click()
  await button(dialog, 'Print payslip').waitFor()
  await fits()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ media: 'print' })
  assert.equal(await button(dialog, 'Print payslip').isVisible(), false)
  const pdf = await page.pdf({ format: 'A4' })
  assert.ok(pdf.length > 1000)
  if (existsSync('/usr/bin/pdftotext')) {
    const text = execFileSync('/usr/bin/pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' })
    assert.ok(text.includes('2,550.07') && text.includes(teacher.name) && text.includes(reference))
    assert.doesNotMatch(text, /Dashboard|Print payslip|Sam Baker/)
  }
  await page.emulateMedia({ media: 'screen' })
  await button(dialog, 'Close').click()

  // Another staff member edits the pending slip while the payment form is open.
  const pending = data.supportPayroll[0]
  await button(row(employee), 'Record payment').click()
  await dialog.getByLabel('Payment method').selectOption('cash')
  await save(
    'payroll/' + pending.id,
    {
      sessionId: pending.sessionId,
      revision: pending.revision,
      baseMinor: pending.baseMinor + 100,
      deductionsMinor: pending.deductionsMinor + 100,
    },
    'PATCH',
  )
  await button(dialog, 'Record payment').click()
  await dialog.getByRole('alert').waitFor()
  assert.ok(await button(dialog, 'Record payment').isDisabled())
  assert.equal((await state()).supportPayroll[0].status, 'pending')
  await button(dialog, 'Cancel').click()

  // A support employee can be paid separately. Neither salary creates a second, manual expense.
  await button(row(employee), 'Record payment').click()
  await dialog.getByLabel('Payment method').selectOption('cash')
  await submit('Record payment')
  const after = await state()
  assert.equal(after.supportPayroll[0].paymentMethod, 'cash')
  assert.equal(after.supportPayroll[0].netMinor, 85005)
  assert.equal(after.transactions.length, school.transactions.length)
  await page.goto('/#finance')
  const rows = main.locator('.finance-row').filter({ visible: true })
  await rows.first().waitFor()
  assert.equal(await rows.count(), 2)
  assert.match(await main.locator('.finance-summary').innerText(), /3,400\.12/)

  await page.goto('about:blank')
  const own = await save('login', accounts.teacher)
  assert.equal(own.myStaff.slips.length, 1)
  assert.equal(own.myStaff.slips[0].id, paid.id)
  assert.equal(own.myStaff.slips[0].paymentMethod, 'bank')
  const student = await save('login', accounts.student)
  assert.equal(student.payroll, undefined)
  assert.equal(student.supportPayroll, undefined)
  await page.goto('/#salaries')
  await page.locator('[data-module="dashboard"] [aria-current="page"]').waitFor({ state: 'attached' })
  assert.equal(await main.getByRole('heading', { name: 'Salary payments' }).count(), 0)
  assert.equal(await page.locator('[data-module="salaries"]').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Salary payment, reference validation, payroll expenses, printing and role visibility passed.')
} finally {
  await browser?.close()
  server.close()
}
