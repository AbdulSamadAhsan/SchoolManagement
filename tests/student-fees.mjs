// Run after npm run build. The student and all charges belong to an in-memory school.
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
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 1366, height: 800 },
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const main = page.getByRole('main')
  const modal = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const session = main.getByLabel('Academic session', { exact: true })
  async function api(path, data, method = data ? 'POST' : 'GET', expected = 200) {
    const response = await page.request.fetch('/api/' + path, { method, data })
    assert.equal(response.status(), expected, path)
    return response.json()
  }
  async function checkSize() {
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('.my-fees,dialog[open] .form-body')].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
      ),
    )
  }
  async function totals(...values) {
    const amounts = main.locator('.fee-totals strong')
    await amounts.first().waitFor()
    assert.deepEqual(await amounts.allTextContents(), values)
  }
  const admin = await api('login', accounts.admin)
  const current = admin.academicSessions.find((s) => s.active)
  const [student, other] = admin.students
  const years = await api('academics', {
    name: 'Earlier session',
    startDate: '2019-08-01',
    endDate: '2020-07-31',
  })
  const previous = years.academicSessions.find((s) => !s.active)
  const charge = async (year, name, amountMinor, studentId = student.id) => {
    const { fees } = await api('fees', {
      sessionId: year.id,
      studentId,
      name,
      amountMinor,
      dueDate: year.endDate,
    })
    return fees.find((f) => f.name === name)
  }
  const pay = async (fee, amountMinor, reference) => {
    const { fees } = await api('payments', {
      sessionId: fee.sessionId,
      feeId: fee.id,
      date: current.startDate,
      amountMinor,
      reference,
    })
    return fees.find((f) => f.id === fee.id).payments.find((p) => p.reference === reference)
  }
  const scholarship = async (fee, amountMinor, reason) =>
    api('adjustments', {
      sessionId: fee.sessionId,
      feeId: fee.id,
      date: current.startDate,
      type: 'scholarship',
      amountMinor,
      reason,
    })
  const tuition = await charge(current, 'Tuition', 12500)
  await scholarship(tuition, 2500, 'Merit award')
  const mistaken = await pay(tuition, 1200, 'Voided payment')
  await api('payments/' + mistaken.id, { sessionId: current.id, voided: true }, 'PATCH')
  const first = await pay(tuition, 3800, 'First payment')
  const second = await pay(tuition, 1205, 'Second payment')
  await scholarship(await charge(current, 'Lab fee', 2500), 2500, 'Full scholarship')
  const late = await pay(await charge(previous, 'Past fee', 2000), 2000, 'Paid late')
  for (const year of [current, previous]) {
    await pay(await charge(year, 'Another student', 5500, other.id), 4200, 'Private receipt')
  }
  const signedIn = await api('login', accounts.student)
  assert.equal(signedIn.fees, undefined)
  for (const year of [current, previous]) {
    const { learning } = await api('myfees/' + year.id)
    assert.equal(learning.feeSessionId, year.id)
    assert.ok(learning.fees.every((f) => f.studentId === student.id && f.sessionId === year.id))
    assert.doesNotMatch(JSON.stringify(learning.fees), /Private receipt|Another student/)
    await api('fees/' + year.id, undefined, 'GET', 403)
  }
  await api('payments', { sessionId: current.id, feeId: tuition.id, amountMinor: 123 }, 'POST', 403)
  await page.goto('/#myfees')
  await totals('100.00', '50.05', '49.95')
  assert.equal(await session.inputValue(), current.id)
  await main.getByText('Covered', { exact: true }).waitFor()
  await main.getByText('Partial', { exact: true }).waitFor()
  await button('View details for Tuition ' + tuition.id).click()
  await modal.getByText('Merit award').waitFor()
  assert.equal(await button('View receipt ' + mistaken.id).count(), 0)
  assert.equal(await button('Record payment').count(), 0)
  await page.setViewportSize({ width: 320, height: 680 })
  await checkSize()
  async function checkReceipt(payment, year, amount) {
    await button('View receipt ' + payment.id).click()
    await main.getByRole('heading', { name: 'Fee receipt' }).waitFor()
    await checkSize()
    await page.evaluate(() => {
      window.print = () => {
        window.requestedPDF = true
      }
    })
    await button('Print / Save PDF').click()
    assert.ok(await page.evaluate(() => window.requestedPDF))
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
    const text = execFileSync('pdftotext', ['-', '-'], { input: pdf }).toString().replace(/\s+/g, ' ')
    for (const v of [student.name, student.id, year.name, payment.id, payment.reference, amount]) {
      assert.ok(text.includes(v), 'Missing receipt value ' + v)
    }
    assert.doesNotMatch(text, /Private receipt|Print \/ Save|Dashboard|Voided payment|Back to fee/)
    await button('Back to fee').click()
  }
  await checkReceipt(first, current, '38.00')
  await button('Done', modal).click()
  await checkSize()
  await main.getByRole('button', { name: /^Receipts/ }).click()
  assert.equal(await main.locator('.my-receipt').count(), 2)
  await checkSize()
  await checkReceipt(second, current, '12.05')
  await session.selectOption(previous.id)
  await main.getByText('Past fee', { exact: true }).waitFor()
  await totals('20.00', '20.00', '0.00')
  await page.reload()
  await main.getByText('Past fee', { exact: true }).waitFor()
  assert.equal(await session.inputValue(), previous.id)
  await page.setViewportSize({ width: 1100, height: 780 })
  await main.getByRole('button', { name: /^Receipts/ }).click()
  await checkReceipt(late, previous, '20.00')
  await session.selectOption(current.id)
  await main.getByText('Tuition', { exact: true }).waitFor()
  await totals('100.00', '50.05', '49.95')
  for (const role of ['teacher', 'parent', 'admin']) {
    await api('login', accounts[role])
    await api('myfees/' + current.id, undefined, 'GET', 403)
    await page.reload()
    await button('Account menu').waitFor()
    assert.equal(await main.locator('.my-fees').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed student fee privacy, session history, awards, voids, mobile and individual PDF receipts.',
  )
} finally {
  await browser?.close()
  server.close()
}
