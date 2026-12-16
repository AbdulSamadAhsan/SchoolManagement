// Disposable school, synthetic browser GPS and simulated providers only.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

const bootstrap = {}
const accounts = {}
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
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function post(p, url, data) {
    const response = await p.request.post('/api/' + url, { data })
    assert.equal(response.status(), 200, url)
    return response.json()
  }
  async function open(role) {
    const p = await browser.newPage({ baseURL })
    p.setDefaultTimeout(12000)
    p.on('pageerror', (e) => errors.push(e.message))
    await post(p, 'login', accounts[role])
    await p.goto('/#dispatch')
    await p.getByRole('heading', { name: 'Notification center', level: 1 }).waitFor()
    return p
  }
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const modal = (p) => p.getByRole('dialog')
  async function save(p, name) {
    await button(modal(p), name).click()
    await modal(p).waitFor({ state: 'hidden' })
  }
  async function width(p) {
    for (const width of [320, 390, 740, 992, 1280]) {
      await p.setViewportSize({ width, height: 840 })
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        p.url() + ' overflow at ' + width,
      )
    }
  }
  const entry = (p, text) => p.locator('.dispatch-entry').filter({ hasText: text })
  const parent = await open('parent')
  await parent.getByLabel('Performance period').selectOption('monthly')
  await button(parent, 'Preferences').click()
  await modal(parent).getByText('Browser push · Simulated').waitFor()
  for (const name of ['email', 'push', 'weekly', 'monthly'])
    await modal(parent)
      .locator('[name=' + name + ']')
      .check()
  await width(parent)
  await modal(parent).locator('[name=results-email]').check()
  await modal(parent).locator('[name=meetings-push]').check()
  await save(parent, 'Save preferences')
  await button(parent, 'Preferences').click()
  for (const key of ['results-email', 'meetings-push'])
    assert.ok(
      await modal(parent)
        .locator('[name=' + key + ']')
        .isChecked(),
    )
  await button(modal(parent), 'Cancel').click()
  await entry(parent, 'Your monthly performance summary').waitFor()
  await entry(parent, 'Your weekly performance summary').waitFor()
  await button(parent, 'Simulate test').click()
  await entry(parent, 'Notification settings confirmed').click()
  await modal(parent).getByText('External message preview').waitFor()
  await modal(parent).getByText('Email · Simulated').waitFor()
  await modal(parent).getByText('Push · Simulated').waitFor()
  await button(modal(parent), 'Done').click()
  await parent.getByLabel('Filter notifications').selectOption('test')
  assert.equal(await parent.locator('.dispatch-entry').count(), 1)
  await button(parent, 'Mark all as read (3)').click()
  await parent.locator('.dispatch-entry i').waitFor({ state: 'hidden' })
  await width(parent)
  const teacher = await open('teacher')
  const school = await (await teacher.request.get('/api/state')).json()
  await post(teacher, 'coursework', {
    sessionId: school.teaching.session.id,
    title: 'Algebra review',
    type: 'assignment',
    classId: 'CLS-001',
    subjectId: 'SUB-001',
    details: 'Share your work.',
    dueDate: new Date().toISOString().slice(0, 10),
  })
  await teacher.reload()
  await entry(teacher, 'Algebra review').waitFor()
  const student = await open('student')
  await entry(student, 'Algebra review').waitFor()
  await button(student, 'Preferences').click()
  await modal(student).locator('[name=homework]').uncheck()
  await save(student, 'Save preferences')
  assert.equal(await student.getByText('Upcoming deadlines').count(), 0)
  const admin = await open('admin')
  await button(admin, 'Run scheduled checks').click()
  await admin.getByText('Scheduled checks complete').waitFor()
  await width(admin)
  await post(admin, 'vehicles', { name: 'Yellow', plate: 'A-012', capacity: 35 })
  await post(admin, 'routes', { name: 'Route A', vehicleId: 'VEH-001', stops: [{ name: 'North stop' }] })
  await post(admin, 'riders', { studentId: 'STU-001', routeId: 'RTE-001', stopId: 'STP-001' })
  await admin.context().grantPermissions(['geolocation'], { origin: baseURL })
  await admin.context().setGeolocation({ latitude: 30.12345, longitude: 60.67891, accuracy: 4 })
  await admin.goto('/#tracking')
  await admin.reload()
  await button(admin, 'Set arrival zone').click()
  await modal(admin).getByLabel('Latitude').fill('30.12345')
  await modal(admin).getByLabel('Longitude').fill('60.67891')
  await save(admin, 'Save zone')
  for (const [leg, event, opposite] of [
    ['pickup', 'Confirm pickup', 'Confirm drop-off'],
    ['dropoff', 'Confirm drop-off', 'Confirm pickup'],
  ]) {
    await button(admin, 'Start trip').click()
    await modal(admin).getByLabel('Trip direction').selectOption(leg)
    await save(admin, 'Share location')
    await admin.getByText('Arrival recorded').waitFor()
    assert.equal(await button(admin, opposite).count(), 0)
    await button(admin, event).click()
    await modal(admin).getByRole('checkbox').check()
    await save(admin, 'Record update')
    await width(admin)
    await button(admin, 'Stop sharing').click()
    await button(admin, 'Start trip').waitFor()
  }
  await parent.reload()
  await entry(parent, 'Bus near North stop').first().waitFor()
  await entry(parent, 'Student pickup confirmed').waitFor()
  await entry(parent, 'Student drop-off confirmed').waitFor()
  await button(parent, 'Notifications').click()
  await button(parent, 'Open inbox').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed role-specific notification settings, simulated previews, deadline checks, performance reports, GPS arrivals, rider alerts and mobile widths.',
  )
} finally {
  await browser?.close()
  server.close()
}
