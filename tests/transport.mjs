// Run after npm run build. All accounts and school records live only in this process.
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
  const password = role[0] + randomBytes(3).toString('hex').slice(0, 5)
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
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const actions = (name) => button('Actions for ' + name)
  const state = async () => (await page.request.get('/api/state')).json()
  const select = (label) => dialog.getByRole('combobox', { name: new RegExp('^' + label + '\\b', 'i') })
  const option = (label, text) => select(label).locator('option').filter({ hasText: text })
  const collections = ['vehicles', 'routes', 'riders']

  async function signIn(role) {
    await page.getByLabel('Email address').fill(accounts[role].email)
    await page.locator('input[name="password"]').fill(accounts[role].password)
    await button('Sign in').click()
    await button('Account menu').waitFor()
    const data = await state()
    assert.equal(data.user.role, role)
    return data
  }
  async function signOut() {
    await button('Account menu').click()
    await button('Sign out').click()
    await button('Sign in').waitFor()
  }
  async function choose(label, text) {
    const value = await option(label, text).getAttribute('value')
    assert.ok(value, 'Missing option for ' + label)
    await select(label).selectOption(value)
  }
  async function submit(action) {
    await button(action, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function rowAction(name, action) {
    await actions(name).click()
    await button(action).click()
    await dialog.waitFor()
  }
  async function remove(name, action) {
    await rowAction(name, action)
    await submit(action)
    await actions(name).waitFor({ state: 'hidden' })
  }
  async function addStop(index, name, pickup, dropOff) {
    await button('Add stop', dialog).click()
    await dialog.getByLabel('Stop ' + index + ' name').fill(name)
    await dialog.getByLabel('Pickup ' + index).fill(pickup)
    await dialog.getByLabel('Drop-off ' + index).fill(dropOff)
  }
  async function chooseStudent(student) {
    await button('Assign student').first().click()
    await dialog.getByLabel('Find a student').fill(student.name)
    await dialog.getByText(student.name, { exact: true }).click()
  }
  async function checkWidth() {
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(width <= page.viewportSize().width, 'Transport page overflows the viewport')
    if (await dialog.isVisible()) {
      const box = await dialog.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, 'Dialog overflows viewport')
    }
  }

  await page.goto('/#transport')
  await button('Sign in').waitFor()
  const guest = await state()
  for (const key of collections) assert.ok(!Object.hasOwn(guest, key))
  const initial = await signIn('admin')
  for (const key of collections) assert.ok(Array.isArray(initial[key]))
  const assigned = new Set(initial.riders.map((r) => r.studentId))
  const [first, second] = initial.students.filter((s) => !assigned.has(s.id))
  assert.ok(first && second, 'The sample school needs two unassigned students.')
  await expandModules(page)
  await button('Transport').click()
  await page.waitForURL('**/#transport')
  await button('Add route').first().waitFor()

  await button('Vehicles').click()
  await button('Add vehicle').first().click()
  await dialog.getByLabel('Vehicle name').fill('Maple Van')
  await dialog.getByLabel('License plate').fill('QA-7042')
  await dialog.getByLabel('Seat capacity').fill('1')
  await dialog.getByLabel('Driver name').fill('Morgan Lee')
  await dialog.getByLabel('Driver phone').fill('2025550147')
  await submit('Add vehicle')
  const vehicle = 'Maple Shuttle'
  await rowAction('Maple Van', 'Edit vehicle')
  await dialog.getByLabel('Vehicle name').fill(vehicle)
  await submit('Save changes')
  await actions(vehicle).waitFor()

  const route = 'Orchard Loop'
  const firstStop = 'Laurel Park'
  const secondStop = 'Orchard Square'
  await button('Routes').click()
  await button('Add route').first().click()
  await dialog.getByLabel('Route name').fill('Maple Loop')
  await choose('Vehicle', vehicle)
  await dialog.getByRole('heading', { name: 'Driver details' }).waitFor()
  assert.match(await dialog.innerText(), /Morgan Lee/)
  assert.equal(await dialog.locator('a[href="tel:2025550147"]').count(), 1)
  await addStop(1, firstStop, '07:10', '15:30')
  await submit('Add route')
  await rowAction('Maple Loop', 'Edit route')
  assert.equal(await dialog.getByLabel('Stop 1 name').inputValue(), firstStop)
  await dialog.getByLabel('Route name').fill(route)
  await addStop(2, secondStop, '07:35', '15:55')
  await submit('Save changes')
  await actions(route).waitFor()

  await button('Riders').click()
  await chooseStudent(first)
  await choose('Route', route)
  await choose('Stop', firstStop)
  await submit('Assign student')
  await rowAction(first.name, 'Edit assignment')
  await choose('Stop', secondStop)
  await submit('Save changes')
  await page.reload()
  await button('Riders').click()
  await rowAction(first.name, 'Edit assignment')
  assert.ok((await select('Stop').locator('option:checked').textContent()).includes(secondStop))
  await button('Cancel', dialog).click()
  const populated = await state()
  for (const key of collections) assert.equal(populated[key].length, initial[key].length + 1)
  const van = populated.vehicles.find((v) => v.name === vehicle)
  const loop = populated.routes.find((r) => r.name === route)
  assert.equal(van.capacity, 1)
  assert.equal(loop.vehicleId, van.id)
  assert.deepEqual(
    loop.stops.map((s) => s.name),
    [firstStop, secondStop],
  )
  const rider = populated.riders.find((r) => r.studentId === first.id)
  assert.equal(rider.routeId, loop.id)
  assert.equal(rider.stopId, loop.stops[1].id)

  // A full route may be hidden, disabled or rejected at submission.
  if (await button('Assign student').isEnabled()) {
    await chooseStudent(second)
    const full = option('Route', route)
    if ((await full.count()) && (await full.isEnabled())) {
      await choose('Route', route)
      if (await select('Stop').isEnabled()) await choose('Stop', firstStop)
      const save = button('Assign student', dialog)
      if (await save.isEnabled()) {
        await save.click()
        await dialog.getByRole('alert').waitFor()
      }
    }
    await button('Cancel', dialog).click()
  }
  assert.deepEqual((await state()).riders, populated.riders)
  await signOut()

  // Check access while the administrator's transport records still exist.
  for (const role of ['teacher', 'student', 'parent']) {
    await signIn(role)
    assert.equal(await button('Transport').count(), 0)
    await page.goto('/#transport')
    await page.reload()
    await button('Account menu').waitFor()
    for (const label of ['Transport', 'Vehicles', 'Routes', 'Riders', 'Add route']) {
      assert.equal(await button(label).count(), 0, role + ' can access ' + label)
    }
    assert.equal(await page.getByRole('heading', { name: /^Transport$/i }).count(), 0)
    const data = await state()
    for (const key of collections) assert.ok(!Object.hasOwn(data, key), role + ' can read ' + key)
    const denied = await page.request.patch('/api/vehicles/' + van.id, { data: { capacity: 5 } })
    assert.equal(denied.status(), 403)
    await signOut()
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await signIn('admin')
  await button('Open menu').click()
  await button('Transport').click()
  await actions(route).waitFor()
  await checkWidth()
  await button('Riders').click()
  await actions(first.name).waitFor()
  await checkWidth()
  await remove(first.name, 'Remove rider')
  await button('Routes').click()
  await rowAction(route, 'Edit route')
  await checkWidth()
  assert.equal(await dialog.getByLabel('Pickup 2').inputValue(), '07:35')
  assert.equal(await dialog.getByLabel('Drop-off 2').inputValue(), '15:55')
  await button('Cancel', dialog).click()
  await remove(route, 'Delete route')
  await button('Vehicles').click()
  await actions(vehicle).waitFor()
  await checkWidth()
  // The contact belongs to the vehicle even after the route is removed.
  await rowAction(vehicle, 'View details')
  const contact = dialog.getByRole('region', { name: 'Driver details' })
  assert.match(await contact.innerText(), /Morgan Lee/)
  assert.equal(await contact.locator('a[href="tel:2025550147"]').count(), 1)
  await button('Edit vehicle', dialog).click()
  await dialog.getByLabel('Driver name').fill('')
  await dialog.getByLabel('Driver phone').fill('')
  await submit('Save changes')
  await rowAction(vehicle, 'View details')
  assert.match(await contact.innerText(), /No driver details on file/)
  assert.equal(await contact.locator('a').count(), 0)
  await button('Close', dialog).click()
  await remove(vehicle, 'Delete vehicle')
  await page.reload()
  await button('Routes').waitFor()
  const final = await state()
  for (const key of collections) assert.deepEqual(final[key], initial[key])
  assert.deepEqual(errors, [])
  console.log('Passed transport management, seat limits, role restrictions and mobile checks.')
} finally {
  await browser?.close()
  server.close()
}
