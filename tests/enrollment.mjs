import assert from 'node:assert/strict'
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
    viewport: { width: 1400, height: 850 },
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  async function add(path, data) {
    const response = await page.request.post('/api/' + path, { data })
    const result = await response.json()
    assert.ok(response.ok(), result.error)
    return result
  }
  const state = async () => (await page.request.get('/api/state')).json()
  const dialog = page.getByRole('dialog')
  const main = page.getByRole('main')
  const button = (name, scope = main) => scope.getByRole('button', { name, exact: true })
  const submit = async (name) => {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const mobile = async () => {
    await page.setViewportSize({ width: 360, height: 760 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible()) assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth))
  }
  await add('login', admin)
  await add('classes', { name: 'Grade 1' })
  await add('classes', { name: 'Grade 2' })
  await add('students', { name: 'Existing Student', classId: 'CLS-001' })
  await add('academics', { name: 'Next year', startDate: '2030-01-01', endDate: '2030-12-31' })
  await page.goto('/#admissions')
  await button('Add application').click()
  await dialog.getByLabel('Student name').fill('Avery Test')
  await dialog.getByLabel('Contact number').fill('555 123 4567')
  await dialog.getByLabel('Requested class').selectOption('CLS-001')
  await dialog.locator('input[type="email"]').fill('avery@example.test')
  await submit('Add application')
  await button('Actions for Avery Test').click()
  await button('Edit application').click()
  await dialog.locator('input[name="notes"]').fill('Records verified')
  await submit('Save changes')
  await button('Review').click()
  await dialog.getByText('Records verified').waitFor()
  await dialog.getByLabel('Decision').selectOption('decline')
  await dialog.getByLabel('Reason').fill('Full class')
  await submit('Decline application')
  await mobile()
  await button('Details').click()
  await submit('Reopen application')
  await button('Review').click()
  await dialog.getByLabel('Decision').selectOption('enroll')
  await mobile()
  const password = randomBytes(3).toString('hex')
  await dialog.locator('input[name="password"]').fill(password)
  await submit('Enroll student')
  assert.equal((await state()).admissions[0].studentId, 'STU-002')
  assert.equal((await state()).students.length, 2)
  await button('Add application').click()
  await dialog.getByLabel('Student name').fill('Another Student')
  await dialog.getByLabel('Contact number').fill('555 111 2222')
  await mobile()
  await submit('Add application')
  await button('Actions for Another Student').click()
  await button('Delete application').click()
  await submit('Delete application')
  assert.equal((await state()).admissions.length, 1)
  await page.goto('/#promotions')
  await button('Promote students').click()
  await dialog.getByLabel('Destination session').selectOption('ACY-002')
  await dialog.getByLabel('Current class').selectOption('CLS-001')
  await dialog.getByLabel('Next class').selectOption('CLS-002')
  await dialog.getByRole('button', { name: /Select all eligible/ }).click()
  await mobile()
  await button('Review promotion', dialog).click()
  await dialog.getByText(/2 selected/).waitFor()
  await submit('Confirm promotion')
  await main.getByText('Avery Test').waitFor()
  await mobile()
  await page.reload()
  await main.getByText('Existing Student').waitFor()
  assert.equal((await state()).promotions.length, 2)
  assert.ok((await state()).students.every((s) => s.classId === 'CLS-002'))
  const signedIn = await add('login', { email: 'avery@example.test', password })
  assert.equal(signedIn.user.id, 'STU-002')
  assert.ok(!('admissions' in signedIn || 'promotions' in signedIn))
  for (const collection of ['admissions', 'promotions']) {
    assert.equal((await page.request.post('/api/' + collection, { data: {} })).status(), 403)
  }
  assert.deepEqual(errors, [])
  console.log('Admissions, decisions, student creation, bulk promotion, mobile and access checks passed.')
} finally {
  await browser?.close()
  server.close()
}
