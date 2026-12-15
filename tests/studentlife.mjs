// Exercise the integrated workflows in an isolated school. No external navigation or live records.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const password = randomBytes(3).toString('hex')
const login = (role) => ({ email: role + '@example.test', password })
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin: login('admin') })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const errors = []
  async function account(role) {
    const page = await browser.newPage({ baseURL, viewport: { width: 1360, height: 890 } })
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(12000)
    const post = async (path, data) => {
      const response = await page.request.post('/api/' + path, { data })
      assert.ok(response.ok(), path + ' returned ' + response.status())
      return response.json()
    }
    const state = await post('login', login(role))
    const dialog = page.getByRole('dialog')
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
    const click = async (name) => button(name).click()
    const input = (name) => dialog.locator('[name="' + name + '"]')
    const save = async (name) => {
      await button(name, dialog).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    const mobile = async (width = 360) => {
      await page.setViewportSize({ width, height: 820 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
    const goto = async (route = 'studentlife') => {
      await page.goto('/#' + route)
      if (route === 'studentlife') await page.locator('.sl-page').waitFor()
    }
    return { page, state, post, click, input, save, mobile, goto }
  }
  const admin = await account('admin')
  const year = admin.state.academicSessions[0]
  await admin.post('classes', { name: 'Year 6' })
  await admin.post('subjects', { name: 'Art', classIds: ['CLS-001'] })
  await admin.post('students', { name: 'Ari Student', classId: 'CLS-001', ...login('student') })
  await admin.post('teachers', { name: 'Sam Teacher', subjectIds: ['SUB-001'], ...login('teacher') })
  await admin.post('fees', {
    studentId: 'STU-001',
    sessionId: year.id,
    name: 'Tuition',
    dueDate: year.endDate,
    amountMinor: 10000,
  })
  await admin.post('books', { name: 'Art in nature', copies: 1 })
  await admin.goto()
  await admin.click('Activities')
  await admin.click('Add activity')
  await admin.input('name').fill('Art workshop')
  await admin.input('schedule').fill('Tuesday afternoons')
  await admin.input('location').fill('Studio B')
  await admin.save('Add activity')
  const student = await account('student')
  assert.equal((await student.page.request.post('/api/badges', { data: {} })).status(), 403)
  await student.goto()
  await student.click('Add task')
  await student.input('name').fill('Read chapter one')
  await student.save('Add task')
  await student.click('Mark complete')
  await student.save('Mark complete')
  await student.page.getByText('1 of 1 complete', { exact: false }).waitFor()
  await student.mobile()
  await student.click('Portfolio')
  await student.click('Add project')
  await student.input('name').fill('Illustrated journal')
  await student.input('category').fill('Drawing')
  await student.input('details').fill('I learned how to make a sketch.')
  await student.input('url').fill('https://example.test/journal')
  await student.save('Add project')
  await student.mobile(320)
  await student.page.emulateMedia({ media: 'print' })
  assert.equal(await student.page.getByRole('navigation').count(), 0)
  const pdf = await student.page.pdf({ format: 'A4' })
  assert.ok(pdf.length > 1000)
  await student.page.emulateMedia({ media: 'screen' })
  await student.click('Scholarships')
  await student.click('Apply for scholarship')
  await student.input('feeId').selectOption('FEE-001')
  await student.input('requestedMinor').fill('50')
  await student.input('statement').fill('Financial assistance')
  await student.save('Submit application')
  await student.mobile(390)
  await student.click('Activities')
  await student.click('Register')
  await student.save('Register')
  await student.page.getByText('Registered', { exact: true }).waitFor()
  await student.goto('services')
  await student.click('Library')
  await student.page.getByLabel('Library view').selectOption('Reservations')
  await student.click('Reserve book')
  await student.input('bookId').selectOption('BOK-001')
  await student.save('Reserve book')
  await student.page.getByText('Ready for pickup').waitFor()
  await student.mobile(320)

  await admin.page.reload()
  await admin.click('Award scholarship')
  await admin.input('amountMinor').fill('25.50')
  await admin.save('Award scholarship')
  const state = await (await admin.page.request.get('/api/state')).json()
  assert.equal(state.fees[0].amountMinor, 7450)
  assert.equal(state.studentlife.plans, undefined)
  assert.equal(state.studentlife.portfolio, undefined)
  await admin.click('Activities')
  await admin.click('Roster (1)')
  await admin.page.getByText('Ari Student · STU-001').waitFor()
  await admin.mobile()
  await admin.goto('library')
  await admin.click('Reservations')
  await admin.click('Issue reserved book')
  await admin.save('Issue reserved book')
  await admin.mobile(320)

  const teacher = await account('teacher')
  await teacher.goto()
  await teacher.click('Award badge')
  await teacher.input('studentId').selectOption('STU-001')
  await teacher.input('name').fill('Top artist')
  await teacher.input('reason').fill('Excellent sketches')
  await teacher.input('category').selectOption('Creativity')
  await teacher.save('Award badge')
  await teacher.mobile(320)
  await student.goto()
  await student.page.reload()
  await student.click('Badges & rewards')
  await student.page.getByText('Top artist').waitFor()
  await student.mobile(320)
  await student.click('Reservations')
  await student.page.getByRole('article').getByText('Issued', { exact: true }).waitFor()
  await student.click('Scholarships')
  await student.page.getByText('Awarded 25.50').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Study planner, portfolio, scholarship, activities, badges and reservations passed on desktop and mobile.',
  )
} finally {
  await browser?.close()
  server.close()
}
