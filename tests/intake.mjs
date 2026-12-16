// Run against the compiled UI with disposable admissions, attachments and logins.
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
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const page = await browser.newPage({ baseURL, viewport: { width: 1350, height: 870 } })
  const visitor = await browser.newPage({ baseURL, viewport: { width: 355, height: 800 } })
  const clerk = await browser.newPage({ baseURL })
  const errors = []
  for (const client of [page, visitor, clerk]) {
    client.setDefaultTimeout(12000)
    client.on('pageerror', (e) => errors.push(e.message))
  }
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const save = async (name) => {
    await button(dialog, name).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function post(path, data, client = page) {
    const response = await client.request.post('/api/' + path, { data })
    const state = await response.json()
    assert.ok(response.ok(), path + ' ' + state.error)
    return state
  }
  const fits = async (client) =>
    assert.ok(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const upload = async (name) =>
    visitor
      .locator('input[type=file]')
      .setInputFiles({
        name,
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.5\n' + name + '\n%%EOF'),
      })

  await post('login', admin)
  await post('classes', { name: 'Grade One' })
  await post('classes', { name: 'Private class' })
  await post('students', { name: 'Private student', classId: 'CLS-002' })
  await post('branches', { name: 'West campus', classIds: ['CLS-001'], teacherIds: [] })
  await visitor.goto('/#apply')
  await visitor.getByLabel('Student name').fill('Nina Patel')
  await visitor.getByLabel('Parent or guardian').fill('Asha Patel')
  await visitor.getByLabel('Contact number').fill('555-1234567')
  await visitor.getByLabel('Date of birth').fill('2015-01-11')
  await upload('age.pdf')
  await visitor.getByRole('checkbox').check()
  await fits(visitor)
  await button(visitor, 'Submit application').click()
  const receipt = await visitor.getByRole('status').locator('strong').innerText()
  assert.match(receipt, /^WEB-[A-F0-9]{14}$/)
  await button(visitor, 'Track application').click()
  assert.equal(await visitor.getByLabel('Application reference').inputValue(), receipt)
  await visitor.getByLabel('Contact number').fill('5551234567')
  await button(visitor, 'Check status').click()
  await visitor.getByText('Pending review', { exact: true }).waitFor()
  await visitor.getByText('Awaiting review', { exact: true }).waitFor()
  await fits(visitor)
  await page.goto('/#admissions')
  await button(main, 'Review').click()
  assert.ok(await dialog.locator('option[value=enroll]').isDisabled())
  const link = button(dialog, 'Download')
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
  assert.equal(download.suggestedFilename(), 'age.pdf')
  assert.equal((await visitor.request.get('/api/intakefile/ADF-001')).status(), 401)
  await button(dialog, 'Request replacement').click()
  await dialog.getByText('Replacement requested', { exact: true }).waitFor()
  await visitor.goto('/#website')
  await button(visitor, 'Track application').click()
  await visitor.getByLabel('Application reference').fill(receipt)
  await visitor.getByLabel('Contact number').fill('5551234567')
  await button(visitor, 'Check status').click()
  await visitor.getByText('Replacement requested', { exact: true }).waitFor()
  await upload('replacement.pdf')
  await button(visitor, 'Upload document').click()
  await visitor.getByText('Proof of age uploaded').waitFor()
  await fits(visitor)
  await page.reload()
  await button(main, 'Review').click()
  await dialog.getByText(/replacement.pdf/).waitFor()
  await page.setViewportSize({ width: 355, height: 800 })
  await fits(page)
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth))
  await button(dialog, 'Verify').click()
  await dialog.getByText('Verified', { exact: true }).waitFor()
  await dialog.getByLabel('Decision').selectOption('enroll')
  await dialog.locator('[name=classId]').selectOption('CLS-001')
  await save('Enroll student')
  const result = await post('intake', { receipt, phone: '5551234567' }, visitor)
  assert.equal(result.status, 'enrolled')
  assert.doesNotMatch(JSON.stringify(result), /Patel|replacement|pdf|5551234567/)

  await page.setViewportSize({ width: 1350, height: 870 })
  await page.goto('/#branches')
  await button(main, 'Staff access').click()
  await button(main, 'New role').click()
  await dialog.getByLabel('Role name').fill('Campus registrar')
  await dialog.getByLabel('Manage student attendance').check()
  await dialog.getByLabel('Manage student fees and receipts').check()
  await save('Create role')
  await button(main, 'Add staff').click()
  const credentials = { email: 'campus@example.test', password: randomBytes(3).toString('hex') }
  await dialog.getByLabel('Full name').fill('Branch Clerk')
  await dialog.getByLabel('Email address').fill(credentials.email)
  await dialog.getByLabel('Password').fill(credentials.password)
  await dialog.locator('select[name=roleId]').selectOption({ label: 'Campus registrar' })
  await dialog.getByLabel('Branch access').selectOption({ label: 'West campus' })
  await save('Create account')
  const state = await post('login', credentials, clerk)
  assert.equal(state.classes.length, 1)
  assert.equal(state.students.length, 1)
  assert.equal(state.students[0].name, 'Nina Patel')
  assert.equal(state.admissions, undefined)
  assert.doesNotMatch(JSON.stringify(state), /Private student|Private class/)
  assert.equal((await clerk.request.get('/api/intakefile/ADF-001')).status(), 403)
  assert.equal((await clerk.request.post('/api/fees', { data: { studentId: 'STU-001' } })).status(), 403)
  assert.equal(
    (
      await clerk.request.post('/api/attendance', {
        data: { classId: 'CLS-001', records: [{ studentId: 'STU-001', status: 'present' }] },
      })
    ).status(),
    403,
  )
  await clerk.goto('/#attendance')
  await clerk.getByRole('main').getByText('Nina Patel', { exact: true }).waitFor()
  assert.doesNotMatch(await clerk.locator('body').innerText(), /Private student|Private class/)
  assert.deepEqual(errors, [])
  console.log('Public application status, supporting files, review and branch-specific staff access passed.')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
