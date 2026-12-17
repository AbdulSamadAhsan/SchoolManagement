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
  const driver = { driver: 'Morgan Lake', phone: '2025550147' }
  const otherDriver = { driver: 'Drew Fields', phone: '2025550193' }
  async function checkDriverDetails(details) {
    await details.getByRole('heading', { name: 'Driver details', exact: true }).waitFor()
    const info = await details.innerText()
    assert.ok(info.includes('Riley North') && info.includes('+1 (202) 555-0130'))
    assert.equal(await details.locator('a[href="tel:+12025550130"]').count(), 1)
    assert.equal(await details.locator('a[href="tel:2025550147"]').count(), 1)
    assert.ok(info.includes(driver.driver) && info.includes(driver.phone))
    assert.ok(!info.includes(otherDriver.driver) && !info.includes(otherDriver.phone))
  }
  async function checkVehicleDrivers(page, readOnly) {
    const main = page.getByRole('main')
    await button(main, 'Vehicles').click()
    const rows = main.locator('table.transport-table.vehicles tbody tr')
    const shuttle = rows.filter({ hasText: 'Shuttle' })
    await shuttle.waitFor()
    assert.equal(await rows.count(), readOnly ? 1 : 2)
    if (readOnly) {
      assert.equal(await button(main, 'Add vehicle').count(), 0)
      assert.equal(await button(main, 'Actions for Shuttle').count(), 0)
      assert.equal(await rows.filter({ hasText: 'ABC-03' }).count(), 0)
    }
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 880 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (readOnly) {
        await button(shuttle, 'View details for Shuttle').click()
      } else {
        await button(shuttle, 'Actions for Shuttle').click()
        await button(shuttle, 'View details').click()
      }
      const details = page.getByRole('dialog', { name: 'Vehicle details', exact: true })
      await checkDriverDetails(details)
      assert.ok((await details.innerText()).includes('ABC-02'))
      assert.ok(await details.evaluate((el) => el.getBoundingClientRect().right <= innerWidth))
      assert.equal(await button(details, 'Edit vehicle').count(), readOnly ? 0 : 1)
      if (readOnly) {
        for (const action of ['Delete vehicle', 'Assign student', 'Add route']) {
          assert.equal(await button(details, action).count(), 0)
        }
      }
      await button(details, 'Close').click()
      await details.waitFor({ state: 'hidden' })
    }
  }
  async function checkRouteDrivers(page, readOnly) {
    await page.goto('/#transport')
    const rows = page.locator('table.transport-table.routes tbody tr')
    const north = rows.filter({ hasText: 'North loop' })
    await north.waitFor()
    assert.equal(await rows.count(), readOnly ? 1 : 2)
    if (readOnly) {
      assert.equal(await button(page, 'Add route').count(), 0)
      assert.equal(await button(page, 'Actions for North loop').count(), 0)
    } else {
      const other = await rows.filter({ hasText: 'Private route' }).innerText()
      assert.ok(other.includes(otherDriver.driver) && other.includes(otherDriver.phone))
    }
    const search = page.getByRole('searchbox', { name: 'Search routes' })
    for (const term of [driver.driver, driver.phone, 'Riley North']) {
      await search.fill(term)
      assert.equal(await rows.count(), 1)
      await north.waitFor()
    }
    await search.fill('')
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 880 })
      await page.evaluate(() => document.fonts.ready)
      const text = await north.innerText()
      assert.ok(text.includes(driver.driver) && text.includes(driver.phone), 'Driver contact at ' + width)
      assert.ok(!text.includes(otherDriver.driver) && !text.includes(otherDriver.phone))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await button(north, 'Driver details for North loop').click()
      const contact = page.getByRole('dialog', { name: 'Driver details', exact: true })
      await checkDriverDetails(contact)
      const info = await contact.innerText()
      assert.ok(info.includes('North loop') && info.includes('Shuttle') && info.includes('ABC-02'))
      assert.doesNotMatch(info, /Private route|ABC-03|Riders|STU-001/)
      assert.equal(await contact.getByRole('button', { name: /edit|delete|assign student/i }).count(), 0)
      assert.ok(await contact.evaluate((el) => el.scrollWidth <= el.clientWidth))
      await button(contact, 'Close').click()
      await contact.waitFor({ state: 'hidden' })
      await north.getByRole('button', { name: /^North loop/ }).click()
      const details = page.getByRole('dialog', { name: 'Route details', exact: true })
      await checkDriverDetails(details)
      if (readOnly) {
        assert.equal(await button(details, 'Edit route').count(), 0)
        assert.equal(await button(details, 'Assign student').count(), 0)
      }
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'hidden' })
    }
  }
  const admin = await open()
  await post(admin, 'login', accounts.admin)
  await post(admin, 'vehicles', { name: 'Shuttle', plate: 'ABC-02', capacity: 14, ...driver })
  await post(admin, 'vehicles', { name: 'Van', plate: 'ABC-03', capacity: 12, ...otherDriver })
  await post(admin, 'routes', {
    name: 'North loop',
    vehicleId: 'VEH-001',
    stops: [{ name: 'Oak Park', pickup: '07:35', dropoff: '15:20' }],
  })
  await post(admin, 'routes', {
    name: 'Private route',
    vehicleId: 'VEH-002',
    stops: [{ name: 'Birch Lane' }],
  })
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
  await modal(admin).getByLabel('Phone').fill('+1 (202) 555-0130')
  await modal(admin).getByLabel('Email address').fill(email)
  await modal(admin).locator('[name=password]').fill(password)
  await modal(admin).locator('label').filter({ hasText: 'North loop' }).click()
  await save(admin, 'Create account')
  assert.equal(await total.locator('strong').innerText(), '1')
  await total.click()
  await admin.waitForURL('**/#transporters')
  await button(admin, 'Edit Riley North').waitFor()
  await widths(admin)
  await checkRouteDrivers(admin, false)
  await checkVehicleDrivers(admin, false)
  // The original Transport entry point still opens the account editor.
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
  assert.equal(data.vehicles.length, 1)
  assert.equal(data.vehicles[0].driver, driver.driver)
  assert.equal(data.vehicles[0].phone, driver.phone)
  const serialized = JSON.stringify(data)
  assert.ok(!serialized.includes(otherDriver.driver) && !serialized.includes(otherDriver.phone))
  const dashboard = await operator.getByRole('main').innerText()
  assert.ok(dashboard.includes(driver.driver) && dashboard.includes(driver.phone))
  assert.equal(data.students[0].email, '')
  assert.equal(await operator.getByText('Birch Lane').count(), 0)
  assert.equal(await button(operator, 'Classwell AI').count(), 0)
  assert.equal(await button(operator, 'Quick add').count(), 0)
  assert.equal(await operator.getByRole('button', { name: /^Total transporters\b/ }).count(), 0)
  assert.equal((await operator.request.post('/api/vehicles', { data: {} })).status(), 403)
  await widths(operator)
  await button(operator, 'Driver details').click()
  await modal(operator).getByRole('heading', { name: 'Driver details', exact: true }).waitFor()
  assert.ok((await modal(operator).innerText()).includes(driver.driver))
  await button(modal(operator), 'Close').click()
  await button(operator.getByRole('navigation', { name: 'Main navigation' }), 'Routes & vehicles').click()
  await operator.waitForURL('**/#transport')
  await checkRouteDrivers(operator, true)
  await checkVehicleDrivers(operator, true)
  await operator.goto('/#dashboard')
  await button(operator, 'GPS & stop alerts').click()
  await button(operator, 'Start trip').click()
  const tracking = '/api/tracking/RTE-001'
  let locationReads = 0
  operator.on('request', (req) => {
    if (req.method() === 'GET' && req.url().endsWith(tracking)) locationReads++
  })
  const firstFix = operator.waitForResponse(
    (res) => res.request().method() === 'PATCH' && res.url().endsWith(tracking),
  )
  await save(operator, 'Share location')
  const update = await (await firstFix).json()
  assert.equal(update.tracking.route.id, 'RTE-001')
  assert.equal(update.tracking.position.leg, 'pickup')
  assert.equal(update.tracking.position.lease, undefined)
  assert.ok(update.tracking.position.expiresAt > update.tracking.position.updatedAt)
  assert.equal(update.students, undefined)
  assert.doesNotMatch(JSON.stringify(update), /Private route|ABC-03|Drew Fields/)
  await operator.getByText('Live location', { exact: true }).waitFor()
  await operator.getByText('30.12345, 60.67891', { exact: true }).waitFor()
  assert.equal(locationReads, 0, 'Saving GPS should not cause another location read')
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
  // Exercise the legacy full-state response during a rolling deployment.
  const readsBeforeDropoff = locationReads
  await operator.route(
    '**' + tracking,
    (route) => {
      const input = route.request().postDataJSON()
      delete input.returnTracking
      return route.continue({ postData: JSON.stringify(input) })
    },
    { times: 1 },
  )
  await save(operator, 'Share location')
  await button(operator, 'Confirm drop-off').waitFor()
  assert.equal(locationReads, readsBeforeDropoff + 1, 'A legacy response still needs a location read')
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
    'Passed dashboard quick add and totals, vehicle and route driver details and scoping, synthetic GPS, parent tracking, stop alerts, reports, mobile layouts and account revocation.',
  )
} finally {
  await browser?.close()
  server.close()
}
