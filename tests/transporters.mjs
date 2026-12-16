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
  const open = async (options = {}) => {
    const page = await browser.newPage({ baseURL, ...options })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => errors.push(e.message))
    return page
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const modal = (page) => page.getByRole('dialog')
  const save = async (page, name) => {
    await button(modal(page), name).click()
    await modal(page).waitFor({ state: 'hidden' })
  }
  const state = async (page) => (await page.request.get('/api/state')).json()
  async function widths(page) {
    for (const width of [320, 390, 900, 1440]) {
      await page.setViewportSize({ width, height: 880 })
      await page.evaluate(() => document.fonts.ready)
      const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(excess <= 1, page.url() + ' exceeds ' + width + ' by ' + excess)
    }
  }
  const admin = await open()
  await post(admin, 'login', accounts.admin)
  await post(admin, 'vehicles', { name: 'Shuttle', plate: 'ABC-02', capacity: 14 })
  await post(admin, 'routes', {
    name: 'North loop',
    vehicleId: 'VEH-001',
    stops: [{ name: 'Oak Park', pickup: '07:35', dropoff: '15:20' }],
  })
  await post(admin, 'routes', { name: 'Private route', stops: [{ name: 'Birch Lane' }] })
  await post(admin, 'riders', { studentId: 'STU-001', routeId: 'RTE-001', stopId: 'STP-001' })
  // The dashboard counts accounts, independently of the two routes above.
  await admin.goto('/#dashboard')
  const total = admin.getByRole('button', { name: /^Total transporters\b/ })
  assert.equal(await total.locator('strong').innerText(), '0')
  await widths(admin)
  await admin.setViewportSize({ width: 320, height: 720 })
  await button(admin, 'Quick add').click()
  const menu = await admin.locator('.office-launch .pop-content').boundingBox()
  assert.ok(menu && menu.x >= 0 && menu.x + menu.width <= 320)
  await button(admin, 'Add transporter').click()
  await modal(admin).getByRole('heading', { name: 'Add transporter' }).waitFor()
  const email = 'riley@example.test'
  const password = randomBytes(3).toString('hex')
  await modal(admin).getByLabel('Full name').fill('Riley North')
  await modal(admin).getByLabel('Email address').fill(email)
  await modal(admin).locator('[name=password]').fill(password)
  await modal(admin).locator('label').filter({ hasText: 'North loop' }).click()
  await save(admin, 'Create account')
  assert.equal(await total.locator('strong').innerText(), '1')
  await total.click()
  await admin.waitForURL('**/#transporters')
  await button(admin, 'Edit Riley North').waitFor()
  await widths(admin)
  // The original Transport entry point still opens the account editor.
  await admin.goto('/#transport')
  await button(admin.locator('main'), 'Transporters').click()
  await button(admin, 'Add transporter').click()
  await button(modal(admin), 'Cancel').click()
  await modal(admin).waitFor({ state: 'hidden' })
  const operator = await open({
    permissions: ['geolocation'],
    geolocation: { latitude: 30.12345, longitude: 60.67891, accuracy: 5 },
  })
  await operator.goto('/')
  await operator.getByLabel('Email address').fill(email)
  await operator.locator('input[name=password]').fill(password)
  await button(operator, 'Sign in').click()
  await operator.getByRole('heading', { name: 'My routes' }).waitFor()
  await operator.getByRole('heading', { name: 'Oak Park' }).waitFor()
  const data = await state(operator)
  assert.equal(data.user.role, 'transporter')
  assert.deepEqual(
    data.students.map((s) => s.id),
    ['STU-001'],
  )
  assert.equal(data.routes.length, 1)
  assert.equal(data.students[0].email, '')
  assert.equal(await operator.getByText('Birch Lane').count(), 0)
  assert.equal(await button(operator, 'Classwell AI').count(), 0)
  assert.equal(await button(operator, 'Quick add').count(), 0)
  assert.equal(await operator.getByRole('button', { name: /^Total transporters\b/ }).count(), 0)
  assert.equal((await operator.request.post('/api/vehicles', { data: {} })).status(), 403)
  await widths(operator)
  await button(operator, 'GPS & stop alerts').click()
  await button(operator, 'Start trip').click()
  await save(operator, 'Share location')
  await operator.getByText('Live location', { exact: true }).waitFor()
  assert.equal(await button(operator, 'Set arrival zone').count(), 0)
  const parent = await open()
  await post(parent, 'login', accounts.parent)
  await parent.goto('/#tracking')
  await parent.getByText('30.12345, 60.67891', { exact: true }).waitFor()
  assert.equal(await button(operator, 'Confirm drop-off').count(), 0)
  assert.equal(await button(operator, 'Record drop-off').count(), 0)
  for (const action of ['Confirm arrival', 'Confirm pickup']) {
    await button(operator, action).click()
    await modal(operator).getByRole('checkbox').check()
    await save(operator, 'Record update')
  }
  await button(operator, 'Stop sharing').click()
  await operator.getByText('No live trip', { exact: true }).waitFor()
  await button(operator, 'Start trip').click()
  await modal(operator).getByLabel('Trip direction').selectOption('dropoff')
  await save(operator, 'Share location')
  await button(operator, 'Confirm drop-off').waitFor()
  assert.equal(await button(operator, 'Confirm pickup').count(), 0)
  assert.equal(await button(operator, 'Record pickup').count(), 0)
  await button(operator, 'Confirm drop-off').click()
  await modal(operator).getByRole('checkbox').check()
  await save(operator, 'Record update')
  await button(operator, 'Stop sharing').click()
  await operator.getByText('No live trip', { exact: true }).waitFor()
  await button(parent, 'Refresh location').click()
  await parent.getByText('No live trip', { exact: true }).waitFor()
  await button(operator, 'My routes').click()
  await button(operator, 'Report delay or issue').click()
  await button(operator, 'New report').click()
  assert.equal(await modal(operator).getByLabel('Route').inputValue(), 'RTE-001')
  await modal(operator).getByLabel('Details').fill('Road works near Oak Park.')
  await save(operator, 'Submit report')
  await operator.getByText('Road works near Oak Park.').waitFor()
  await widths(operator)
  await button(admin.locator('main'), 'Transport reports').click()
  await button(admin, 'Review').click()
  await modal(admin).getByLabel('Status').selectOption('Resolved')
  await modal(admin).getByLabel('Response').fill('The detour is now open.')
  await save(admin, 'Save response')
  await operator.reload()
  await operator.getByText('The detour is now open.').waitFor()
  await operator.goto('/#fees')
  await operator.getByRole('heading', { name: 'My routes' }).waitFor()
  await admin.goto('/#transporters')
  await button(admin, 'Edit Riley North').click()
  await modal(admin).locator('[name=enabled]').selectOption('no')
  await save(admin, 'Save changes')
  await operator.reload()
  await button(operator, 'Sign in').waitFor()
  assert.equal((await state(operator)).user, null)
  assert.deepEqual((await state(admin)).transporters[0].routeIds, [])
  await admin.goto('/#dashboard')
  assert.equal(await total.locator('strong').innerText(), '1', 'Disabled accounts remain in the total')
  assert.deepEqual(errors, [])
  console.log(
    'Passed dashboard quick add and totals, route scoping, synthetic GPS, parent tracking, stop alerts, reports, mobile layouts and account revocation.',
  )
} finally {
  await browser?.close()
  server.close()
}
