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
  await visit('access')
  await button('New role').click()
  await field('Role name').fill('Finance reviewer')
  await field('Review expense requests').check()
  await field('Read audit history').check()
  await save('Create role')
  await button('Add staff').click()
  const email = 'reviewer@school.example',
    password = randomBytes(3).toString('hex')
  await field('Full name').fill('School purchaser')
  await field('Email address').fill(email)
  await field('Password').fill(password)
  await dialog.locator('select[name=roleId]').selectOption({ label: 'Finance reviewer' })
  await save('Create account')
  await visit('approvals')
  await button('Change policy').click()
  await save('Require approvals')
  await visit('finance')
  await button('Add expense', main).first().click()
  await field('Amount').fill('130')
  await field('Category').fill('Repairs')
  await field('Description').fill('Classroom windows')
  await save('Submit for approval')
  await visit('approvals')
  await main.getByText(/Classroom windows/).waitFor()
  assert.equal(await button('Approve').count(), 0)
  // A direct API session change bypasses the UI sign-out event. Leave the
  // previous document before changing accounts so its refresh cannot race navigation.
  await page.goto('about:blank')
  await page.request.post('/api/logout', { data: {} })
  await page.goto('/#dashboard')
  await page.reload()
  await page.getByLabel('Email address', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await button('Sign in').click()
  await main.getByRole('heading', { name: 'Finance reviewer' }).waitFor()
  assert.equal(await button('School tools').count(), 0)
  await main.getByText('Expense approvals', { exact: true }).click()
  await button('Approve', main).click()
  await save('Approve expense')
  await main.getByText(/Approved by School purchaser/).waitFor()
  await page.setViewportSize({ width: 360, height: 780 })
  await fits()
  await visit('audit')
  await main.getByText(/approve · expenses/).waitFor()
  await main.getByLabel('Find activity').fill('School purchaser')
  await button('Search', main).click()
  await main.getByText(/approve · expenses/).waitFor()
  await fits()
  const [download] = await Promise.all([page.waitForEvent('download'), button('Export page', main).click()])
  assert.match(download.suggestedFilename(), /^audit-.*csv$/)
  await download.delete()
  await page.goto('about:blank')
  await login(accounts.teacher)
  await page.goto('/#approvals')
  await page.reload()
  await button('Request expense').click()
  await field('Description').fill('Pencils')
  await field('Category').fill('Supplies')
  await field('Amount').fill('5.65')
  await save('Submit request')
  await main.getByText(/Pencils/).waitFor()
  assert.equal(await main.getByText(/Classroom windows/).count(), 0)
  await button('Withdraw').click()
  await save('Withdraw expense')
  await main.getByText(/Withdrawn by/).waitFor()
  await fits()
  await page.goto('about:blank')
  await login(accounts.admin)
  await page.goto('/#finance')
  await page.reload()
  await button('Actions for Classroom windows').click()
  assert.equal(await button('Edit entry').count(), 0)
  await page.goto('about:blank')
  const staffBranch = await page.request.post('/api/branches', {
    data: { name: 'West campus', classIds: ['CLS-001'], teacherIds: [] },
  })
  assert.ok(staffBranch.ok())
  await visit('access')
  await fits()
  await button('New role').click()
  await field('Start with a preset').selectOption({ label: 'School nurse' })
  assert.ok(await field('Manage confidential clinic records').isChecked())
  assert.ok(!(await field('Manage confidential counseling cases').isChecked()))
  await button('Cancel', dialog).click()
  await main.getByRole('button', { name: /Branch manager/ }).click()
  const manager = { email: 'manager@school.example', password: randomBytes(3).toString('hex') }
  await field('Full name').fill('West manager')
  await field('Email address').fill(manager.email)
  await field('Password').fill(manager.password)
  assert.ok(await field('Branch access').evaluate((s) => s.required))
  await field('Branch access').selectOption({ label: 'West campus' })
  await save('Create account')
  await page.goto('about:blank')
  await login(manager)
  await visit('oversight')
  await main.getByText(/West campus/).waitFor()
  await fits()
  await visit('reports')
  assert.equal(await button('Grading scale', main).count(), 0)
  assert.equal((await page.request.post('/api/grading', { data: {} })).status(), 403)
  assert.deepEqual(errors, [])
  console.log(
    'Delegated role sign-in, policy, approvals, ledger lock, audit search and export, teacher withdrawals and mobile checks passed.',
  )
} finally {
  await browser?.close()
  server.close()
}
