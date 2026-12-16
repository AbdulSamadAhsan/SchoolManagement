// Run against a local build with an isolated in-memory school and no external services.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const admin = { email: 'finance@example.test', password: randomBytes(3).toString('hex') }
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 360, height: 760 },
  })
  page.setDefaultTimeout(15000)
  const failures = []
  page.on('pageerror', (e) => failures.push(e.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, container = main) => container.getByRole('button', { name, exact: true })
  const post = async (path, data) => {
    const response = await page.request.post('/api/' + path, { data })
    assert.equal(response.status(), 200, path)
    return response.json()
  }
  const visit = async (id, title) => {
    await page.goto('/#' + id)
    await main.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), title)
  }
  const submit = async (name) => {
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth), name)
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const data = await post('login', admin)
  const session = data.academicSessions.find((s) => s.active)
  await post('transactions', {
    sessionId: session.id,
    type: 'expense',
    date: session.startDate,
    amountMinor: 1200,
    category: 'Office',
    name: 'Supplies',
    reference: 'BP-123',
  })
  await post('inventory', { name: 'Pencils', location: 'Stores', quantity: 12 })
  for (const name of ['Maple Supplies', 'Atlas Suppliers'])
    await post('purchasing', { action: 'supplier', name, phone: '123', contact: 'Manager' })
  await visit('bankmatch', 'Bank reconciliation')
  await button('Import statement').click()
  await dialog.getByLabel('Bank account label').fill('Operating')
  await dialog
    .locator('input[type=file]')
    .setInputFiles({
      name: 'data.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Date,Reference,Amount\n' + session.startDate + ',BP-123,-12.00'),
    })
  await submit('Import statement')
  await button('Find match').click()
  await dialog.getByRole('radio').check()
  await submit('Confirm match')
  await button('Undo match').waitFor()
  await visit('tills', 'Cash handover')
  await button('Open shift').click()
  await submit('Open shift')
  await main.getByRole('button', { name: /Balance shift/ }).click()
  await dialog.getByLabel('Cash counted including float').fill('0')
  await dialog.locator('input[name=signature]').fill(data.user.name)
  await submit('Sign and hand over')
  await main.getByText('Awaiting receipt', { exact: true }).waitFor()
  await visit('stocks', 'Stock counts')
  await button('New stocktake').click()
  await dialog.getByPlaceholder('Count', { exact: true }).fill('11')
  await submit('Submit for approval')
  await main.getByText(/Variance -1/).waitFor()
  await visit('quotes', 'Compare quotations')
  await button('New request').click()
  await dialog.getByLabel('Quantity').fill('8')
  await submit('Create request')
  for (const index of [1, 2]) {
    await button('Add quotation').click()
    await dialog.locator('select').selectOption({ index })
    await dialog.getByLabel('Quote reference').fill('P' + index)
    await dialog.getByLabel('Unit price').fill(String(index))
    await dialog.getByLabel('Delivery date').fill('2099-01-01')
    await submit('Save quotation')
  }
  await button('Award').first().click()
  await dialog.getByLabel('Award reason').fill('Lowest unit price')
  await submit('Award and create order')
  await main.getByText(/PUR-001/).waitFor()
  assert.deepEqual(failures, [])
  console.log(
    'Bank reconciliation, cash handover, physical stock count and quote award passed at mobile width.',
  )
} finally {
  await browser?.close()
  server.close()
}
