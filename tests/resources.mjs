// Use a disposable school with no real accounts or data.
import { strict as assert } from 'node:assert'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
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
    viewport: { width: 1440, height: 960 },
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const state = async () => (await page.request.get('/api/state')).json()
  const dialog = page.getByRole('dialog')
  const button = (name, where = page) => where.getByRole('button', { name, exact: true })
  const field = (label) => dialog.getByLabel(new RegExp('^' + label + '\\b', 'i'))
  async function submit(label) {
    await button(label, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function action(name, label) {
    await button('Actions for ' + name).click()
    await button(label).click()
    await dialog.waitFor()
  }
  async function checkWidth() {
    const width = page.viewportSize().width
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= width, 'Page overflows')
    if (await dialog.isVisible()) {
      const box = await dialog.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= width, 'Dialog overflows')
    }
  }
  for (const [path, data] of [
    ['login', admin],
    ['students', { name: 'Avery Green' }],
    ['teachers', { name: 'Eli Gray' }],
  ]) {
    const response = await page.request.post('/api/' + path, { data })
    assert.ok(response.ok(), path + ' returned ' + response.status())
  }
  await page.goto('/#library')
  const book = 'Beyond the Horizon'
  await button('Add book').click()
  await field('Title').fill(book)
  await field('Author').fill('Alex River')
  await field('ISBN').fill('978-0-306-40615-7')
  await field('Copies').fill('1')
  await submit('Add book')
  await action(book, 'Edit book')
  await field('Copies').fill('2')
  await submit('Save changes')
  assert.equal((await state()).books[0].copies, 2)
  await action(book, 'Issue book')
  await field('Find a borrower').fill('Avery')
  await dialog.getByText('Avery Green', { exact: true }).click()
  await field('Issue date').fill('2020-11-02')
  await field('Due date').fill('2020-11-03')
  await submit('Issue book')
  await button('1 overdue').click()
  await page.getByRole('cell', { name: 'Overdue' }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await checkWidth()
  await button('Return book').click()
  await checkWidth()
  await submit('Return book')
  assert.ok((await state()).loans[0].returnedDate)
  await button('Loans').click()
  await button('Issue book').click()
  await dialog.getByLabel('Book', { exact: true }).selectOption({ index: 1 })
  await field('Find a borrower').fill('Eli Gray')
  await dialog.getByText('Eli Gray', { exact: true }).click()
  await checkWidth()
  await submit('Issue book')
  await button('Return book').click()
  await submit('Return book')
  await button('Catalog').click()
  await action(book, 'View details')
  await dialog.getByText('Loan history (2)').waitFor()
  await page.keyboard.press('Escape')
  await action(book, 'Archive book')
  await submit('Archive book')
  await button('View archived books').click()
  await action(book, 'Restore book')
  await submit('Restore book')
  assert.equal((await state()).books[0].archived, false)

  await page.goto('/#inventory')
  const item = 'Black markers'
  await button('Add item').click()
  await field('Item name').fill(item)
  await field('Location').fill('Room 20')
  await field('Opening quantity').fill('5')
  await dialog.getByLabel('Low stock level').fill('3')
  await checkWidth()
  await submit('Add item')
  await action(item, 'Stock out')
  await field('Quantity').fill('2')
  await field('Note').fill('Art class')
  await submit('Stock out')
  await page.getByRole('cell', { name: 'Low stock' }).waitFor()
  await checkWidth()
  await action(item, 'Stock in')
  await field('Quantity').fill('6')
  await submit('Stock in')
  await page.getByRole('cell', { name: 'In stock' }).waitFor()
  await action(item, 'View details')
  await dialog.getByText('Stock history (3)').waitFor()
  await dialog.getByText('Art class').waitFor()
  await checkWidth()
  await page.keyboard.press('Escape')
  const { inventory } = await state()
  assert.equal(inventory[0].quantity, 9)
  assert.equal(inventory[0].movements.length, 3)
  assert.deepEqual(errors, [])
  console.log('Library and inventory workflows passed on desktop and mobile.')
} finally {
  await browser?.close()
  server.close()
}
