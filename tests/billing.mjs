// Run after npm run build. All records and credentials are disposable.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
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
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  const label = (name) => dialog.getByLabel(name, { exact: true })
  const feeName = 'Tuition'
  const act = async (name) => {
    await button('Actions for ' + feeName).click()
    await button(name).click()
  }
  const submit = async (name) => {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const checkSize = async () => {
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog[open] .form-body')].every(
            (d) => d.scrollWidth <= d.clientWidth + 1,
          ),
      ),
    )
  }
  const apply = async (kind, amount, reason) => {
    await act('Adjust fee')
    await dialog.getByRole('combobox', { name: 'Adjustment type' }).selectOption(kind)
    await label('Amount').fill(amount)
    await label('Reason').fill(reason)
    await checkSize()
    await submit('Apply adjustment')
  }
  const totals = async (...expected) => {
    assert.deepEqual(await main.locator('.fee-totals strong').allTextContents(), expected)
  }
  await page.goto('/')
  const initial = await page.request.post('/api/login', { data: accounts.admin })
  const school = await initial.json()
  const session = school.academicSessions.find((s) => s.active)
  const student = school.students[0]
  const charge = {
    sessionId: session.id,
    studentId: student.id,
    name: feeName,
    amountMinor: 15000,
    dueDate: session.endDate,
  }
  assert.ok((await page.request.post('/api/fees', { data: charge })).ok())
  await page.reload()
  await expandModules(page)
  await page.getByRole('navigation').getByRole('button', { name: 'Fees', exact: true }).click()
  await button('Unpaid').waitFor()
  await apply('discount', '15.00', 'Family discount')
  await apply('scholarship', '120.00', 'Merit award')
  await apply('fine', '10.50', 'Late renewal')
  await totals('25.50', '0.00', '25.50')
  await act('View details')
  await dialog.getByText('Original fee').waitFor()
  await dialog.getByText('Family discount').waitFor()
  const entries = (await state()).fees[0].adjustments
  await button('Void adjustment ' + entries.find((a) => a.type === 'fine').id, dialog).click()
  await submit('Void adjustment')
  await totals('15.00', '0.00', '15.00')
  await page.setViewportSize({ width: 320, height: 690 })
  await apply('scholarship', '15.00', 'Additional award')
  await main.getByText('Covered', { exact: true }).filter({ visible: true }).waitFor()
  await totals('0.00', '0.00', '0.00')
  await checkSize()
  await apply('fine', '12.50', 'Correction')
  await act('Record payment')
  await label('Payment amount').fill('5.00')
  await dialog.locator('input[name="reference"]').fill('Cash register 15')
  await submit('Record payment')
  await page.reload()
  await button('Partial').waitFor()
  await totals('12.50', '5.00', '7.50')
  await act('Adjust fee')
  await label('Amount').fill('8.00')
  assert.ok(await button('Apply adjustment', dialog).isDisabled())
  await button('Cancel', dialog).click()
  await act('Print receipt')
  await main.getByRole('heading', { name: 'Fee receipt' }).waitFor()
  await checkSize()
  await page.evaluate(() => {
    window.print = () => {
      window.receiptRequested = true
    }
  })
  await button('Print / Save PDF').click()
  assert.ok(await page.evaluate(() => window.receiptRequested))
  const print = async (id, amount) => {
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
    const text = execFileSync('pdftotext', ['-', '-'], { input: pdf }).toString().replace(/\s+/g, ' ')
    for (const expected of ['Fee receipt', id, amount, student.name, student.id, session.name])
      assert.ok(text.includes(expected), expected + ' missing from receipt')
    assert.doesNotMatch(text, /Dashboard|Search school|Save PDF|Outstanding|Back to fee/)
  }
  await print('PAY-001', '5.00')
  await button('Back to fee').click()
  await button('Close', dialog).click()
  await page.setViewportSize({ width: 1366, height: 768 })
  await button('Partial').click()
  await dialog.getByRole('combobox', { name: 'Fee status' }).selectOption('Paid')
  await submit('Save status')
  await totals('12.50', '12.50', '0.00')
  await act('View receipts')
  await button('Print receipt PAY-002', dialog).click()
  await print('PAY-002', '7.50')
  assert.deepEqual(errors, [])
  console.log(
    'Passed fee adjustments, full coverage, payment safeguards and individual receipt printing on mobile and desktop.',
  )
} finally {
  await browser?.close()
  server.close()
}
