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
  const label = (name, scope = dialog) => scope.getByLabel(name, { exact: true })
  const actions = (t) => button('Actions for ' + t.name)
  async function submit(name) {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function login(role) {
    await page.getByLabel('Email address').fill(accounts[role].email)
    await page.locator('input[name="password"]').fill(accounts[role].password)
    await button('Sign in').click()
    await button('Account menu').waitFor()
    return state()
  }
  async function logout() {
    await button('Account menu').click()
    await button('Sign out').click()
    await button('Sign in').waitFor()
  }
  async function width() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible())
      assert.ok(
        await dialog.evaluate(
          (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth,
        ),
      )
  }
  async function mark() {
    await button('Save attendance').click()
    await button('Discard changes').waitFor({ state: 'hidden' })
  }
  await page.goto('/')
  const { teachers } = await login('admin')
  const [a, b] = teachers
  await expandModules(page)
  await button('Teacher attendance').click()
  const date = await label('Attendance date', main).inputValue()
  await button('Mark all present').click()
  await button('Late for ' + a.name).click()
  await label('Search teachers', main).fill(b.name)
  await button('Absent for ' + b.name).click()
  await mark()
  assert.equal((await state()).teacherAttendance.length, teachers.length)
  await page.reload()
  await button('History').click()
  await label('Filter by attendance status', main).selectOption('absent')
  await label('Search teachers', main).fill(b.name)
  const day = button('Open attendance for ' + date)
  assert.match(await day.innerText(), /1 recorded/)
  await page.setViewportSize({ width: 375, height: 810 })
  await width()
  await day.click()
  assert.equal(await button('Late for ' + a.name).getAttribute('aria-pressed'), 'true')
  await button('Excused for ' + b.name).click()
  await mark()
  await width()
  await page.setViewportSize({ width: 1440, height: 960 })
  await button('Payroll').click()
  assert.equal(await label('Pay month', main).inputValue(), date.slice(0, 7))
  async function create(teacher) {
    await button('Create payslip', main).click()
    await label('Teacher').selectOption(teacher.id)
    await label('Base salary').fill('2500.07')
    await label('Allowances').fill('300')
    await label('Deductions').fill('100.03')
    await width()
    await submit('Create payslip')
    await actions(teacher).waitFor()
  }
  await create(a)
  assert.equal((await state()).payroll[0].netMinor, 270004)
  await actions(a).click()
  await button('Edit payslip').click()
  await label('Deductions').fill('3000')
  await button('Save changes', dialog).click()
  await dialog.getByRole('alert').waitFor()
  await label('Deductions').fill('200')
  await submit('Save changes')
  await page.setViewportSize({ width: 375, height: 810 })
  await width()
  await create(b)
  await actions(b).click()
  await button('Delete payslip').click()
  await submit('Delete payslip')
  assert.equal((await state()).payroll.length, 1)
  await button('View payslip for ' + a.name).click()
  await width()
  await button('Mark paid', dialog).click()
  await label('Payment reference').fill('Receipt 3641')
  await width()
  await submit('Mark paid')
  await page.reload()
  await actions(a).click()
  assert.equal(await button('Edit payslip').count(), 0)
  assert.equal(await button('Delete payslip').count(), 0)
  await button('View payslip').click()
  await width()
  const [slip] = (await state()).payroll
  assert.equal(slip.status, 'paid')
  assert.equal(slip.attendanceSnapshot.late, 1)
  assert.equal(slip.netMinor, 260007)
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.emulateMedia({ media: 'print' })
  assert.equal(await button('Print payslip').isVisible(), false)
  assert.ok(await dialog.getByText('Net pay', { exact: true }).isVisible())
  const pdf = await page.pdf({ format: 'A4' })
  if (existsSync('/usr/bin/pdftotext')) {
    const text = execFileSync('/usr/bin/pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' })
    assert.ok(text.includes('2,600.07') && text.includes('Receipt 3641') && text.includes(a.name))
    assert.ok(!text.includes('Dashboard') && !text.includes('Print payslip'))
  }
  await page.emulateMedia({ media: 'screen' })
  await button('Close', dialog).click()
  await logout()
  for (const role of ['teacher', 'parent', 'student']) {
    const data = await login(role)
    assert.equal(data.teacherAttendance, undefined)
    assert.equal(data.payroll, undefined)
    for (const [hash, title] of [
      ['staffattendance', 'Teacher attendance'],
      ['payroll', 'Payroll'],
    ]) {
      await page.goto('/#' + hash)
      await button('Account menu').waitFor()
      assert.equal(await button(title).count(), 0)
      assert.equal(await main.getByRole('heading', { name: title, exact: true }).count(), 0)
      assert.equal((await page.request.post('/api/' + hash, { data: {} })).status(), 403)
    }
    await logout()
  }
  assert.deepEqual(errors, [])
  console.log('Passed teacher attendance, payroll, payslip printing, mobile and access checks.')
} finally {
  await browser?.close()
  server.close()
}
