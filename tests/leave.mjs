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
    viewport: { width: 1366, height: 768 },
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const button = (name, scope = main) => scope.getByRole('button', { name, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  const title = main.getByRole('heading', { name: 'Leave requests', exact: true, level: 1 })
  const status = main.getByLabel('Leave status')
  const row = (id) => main.locator('.leave-row').filter({ hasText: id })

  async function submit(name) {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function login(role) {
    const response = await page.request.post('/api/login', { data: accounts[role] })
    assert.equal(response.status(), 200)
    await page.goto('/')
    await page.reload()
    await button('Account menu', page).waitFor()
    if (role !== 'parent') {
      if (await button('Open menu', page).isVisible()) await button('Open menu', page).click()
      await expandModules(page)
      await button('Leave requests', nav).click()
      await title.waitFor()
    }
  }
  async function layout() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible())
      assert.ok(
        await dialog.evaluate(
          (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth,
        ),
      )
  }
  async function apply(start, end, reason) {
    await button('Apply for leave').click()
    await dialog.getByLabel('Leave type').selectOption('family')
    await dialog.getByLabel('Start date').fill(start)
    await dialog.getByLabel('End date').fill(end)
    await dialog.getByLabel('Reason').fill(reason)
    await layout()
    await submit('Submit request')
  }
  await login('teacher')
  await page.setViewportSize({ width: 360, height: 780 })
  await apply('2032-02-29', '2032-03-01', 'Family wedding')
  await row('LEV-001').getByText('2 days').waitFor()
  await layout()
  await apply('2032-03-10', '2032-03-10', 'Appointment')
  await button('View details', row('LEV-002')).click()
  await layout()
  await submit('Cancel request')
  await status.selectOption('cancelled')
  await row('LEV-002').getByText('Cancelled').waitFor()
  await apply('2032-03-10', '2032-03-10', 'Travel')
  await page.reload()
  await row('LEV-003').getByText('Pending').waitFor()
  assert.equal((await state()).leaveRequests.length, 3)
  await layout()

  await page.setViewportSize({ width: 1440, height: 960 })
  await login('admin')
  assert.equal(await button('Apply for leave').count(), 0)
  await main.getByLabel('Search leave requests').fill('LEV-001')
  assert.equal(await main.locator('.leave-row').count(), 1)
  await button('Review').click()
  await dialog.getByText('Family wedding').waitFor()
  assert.equal(await button('Save decision', dialog).isDisabled(), true)
  await dialog.getByLabel('Decision').selectOption('approved')
  await dialog.getByLabel('Response').fill('Cover arranged.')
  await submit('Save decision')
  await main.getByLabel('Search leave requests').clear()
  await status.selectOption('pending')
  await page.setViewportSize({ width: 320, height: 690 })
  await layout()
  await button('Review', row('LEV-003')).click()
  await dialog.getByLabel('Decision').selectOption('declined')
  await layout()
  await submit('Save decision')
  await button('Clear filters').click()
  await layout()
  await login('teacher')
  await row('LEV-003').getByText('Declined').waitFor()
  await button('View details', row('LEV-001')).click()
  await dialog.getByText('Cover arranged.').waitFor()
  assert.equal(await button('Cancel request', dialog).count(), 0)
  await submit('Done')
  await page.setViewportSize({ width: 1440, height: 900 })
  await login('student')
  assert.equal(await main.locator('.leave-row').count(), 0)
  await apply('2032-02-29', '2032-03-01', 'Student competition')
  await row('LEV-004').getByText('Pending').waitFor()
  await button('View details', row('LEV-004')).click()
  await submit('Cancel request')
  await page.setViewportSize({ width: 360, height: 760 })
  await apply('2032-02-29', '2032-03-01', 'Family trip')
  await layout()
  assert.equal((await state()).leaveRequests.length, 2)
  await login('admin')
  const roleFilter = main.getByLabel('Applicant role')
  await roleFilter.selectOption({ label: 'Students' })
  assert.equal(await main.locator('.leave-row').count(), 2)
  assert.match(await row('LEV-005').innerText(), /Student · Family leave/)
  await layout()
  await roleFilter.selectOption({ label: 'Teachers' })
  assert.equal(await main.locator('.leave-row').count(), 3)
  assert.match(await row('LEV-001').innerText(), /Teacher · Family leave/)
  await roleFilter.selectOption({ label: 'Students' })
  await button('Review', row('LEV-005')).click()
  await dialog.getByText('Family trip').waitFor()
  await dialog.getByLabel('Decision').selectOption('approved')
  await dialog.getByLabel('Response').fill('Please collect your assignments.')
  await submit('Save decision')
  await login('student')
  await row('LEV-005').getByText('Approved').waitFor()
  await button('View details', row('LEV-005')).click()
  await dialog.getByText('Please collect your assignments.').waitFor()
  await submit('Done')
  await page.setViewportSize({ width: 1440, height: 900 })
  await login('teacher')
  assert.equal(await main.locator('.leave-row').count(), 3)
  assert.equal(await row('LEV-005').count(), 0)
  await login('parent')
  await page.goto('/#leave')
  await page.reload()
  await button('Account menu', page).waitFor()
  assert.equal(await button('Leave requests', nav).count(), 0)
  assert.equal(await title.count(), 0)
  assert.ok(!('leaveRequests' in (await state())))
  assert.equal((await page.request.post('/api/leave', { data: {} })).status(), 403)
  assert.equal(
    (await page.request.patch('/api/leave/LEV-001', { data: { status: 'approved' } })).status(),
    403,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Passed student and teacher leave requests, cancellation, admin decisions, history, mobile and privacy checks.',
  )
} finally {
  await browser?.close()
  server.close()
}
