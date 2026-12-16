// Run with node tests/new-roles.mjs after npm run build.
// All accounts, permissions, and sessions belong to a disposable, in-memory school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const fixtures = [
  ['Security Guard', ['gate', 'lostfound']],
  ['IT Support Technician', ['helpdesk']],
  ['Sports Coordinator', ['sports']],
  ['Laboratory Manager', ['labs']],
  ['Canteen Manager', ['canteen']],
  ['Department Head', ['departments']],
  ['Facilities Manager', ['facilities']],
  ['Special Education Coordinator', ['learningplans']],
  ['Safeguarding Officer', ['safeguarding']],
  ['Event Coordinator', ['eventsplus']],
]
const labels = {
  gate: ['Gate & pickup'],
  lostfound: ['Lost & found', 'Lost and found'],
  helpdesk: ['IT support'],
  sports: ['Sports teams', 'School sports'],
  labs: ['Laboratories', 'Laboratory'],
  canteen: ['Canteen'],
  departments: ['Departments'],
  facilities: ['Facilities'],
  learningplans: ['Learning plans'],
  safeguarding: ['Safeguarding'],
  eventsplus: ['Event planning', 'School events'],
}
const credentials = (id) => ({
  email: id + '@roles.example',
  password: randomBytes(3).toString('hex'),
})
const admin = credentials('admin')
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
const errors = []
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const state = async (page) => {
  const response = await page.request.get('/api/state')
  assert.equal(response.status(), 200)
  return response.json()
}
async function checkAccess(page, role, tools) {
  const { user, extras, officeAccess, accessControl, fees, treasury } = await state(page)
  assert.equal(user.customTitle, role)
  assert.deepEqual([...user.pages].sort(), [...tools].sort(), role + ' pages')
  assert.deepEqual(Object.keys(extras).sort(), [...tools].sort(), role + ' data')
  assert.deepEqual(officeAccess.grants, tools)
  assert.equal(accessControl, undefined)
  assert.equal(fees, undefined)
  assert.equal(treasury, undefined)
  const denied = tools.includes('helpdesk') ? 'eventsplus' : 'helpdesk'
  const outside = await page.request.post('/api/extensions', { data: { page: denied, action: 'create' } })
  assert.equal(outside.status(), 403, role + ' must not access ' + denied)
  return officeAccess.roleId
}
async function checkScreens(page, role, tools) {
  for (const [index, key] of tools.entries()) {
    if (index) await page.goto('/#dashboard')
    await heading(page, role)
    const [label, title = label] = labels[key]
    await button(page.locator('.assigned-office'), label).click()
    await heading(page, title)
    assert.equal(new URL(page.url()).hash, '#' + key)
    await page.setViewportSize({ width: 360, height: 800 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      role + ' mobile layout',
    )
    await page.setViewportSize({ width: 1250, height: 860 })
  }
}
async function switchRole(page, role) {
  await button(page, 'Account menu').click()
  await button(page, 'Switch role').click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Switch to').selectOption({ label: role })
  await button(form, 'Switch role').click()
  await heading(page, role)
}
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const office = await browser.newPage({ baseURL })
  assert.equal((await office.request.post('/api/login', { data: admin })).status(), 200)
  const { accessControl } = await state(office)
  const technician = 'IT Support Technician'
  for (const [role, tools] of fixtures) {
    const preset = accessControl.presets.find((p) => p.name === role)
    assert.ok(preset, 'Missing preset ' + role)
    assert.deepEqual(preset.grants, tools)
    const account = credentials(tools[0])
    const additionalRoleIds = []
    if (role === 'Event Coordinator') {
      const saved = (await state(office)).accessControl.roles.find((r) => r.name === technician)
      additionalRoleIds.push(saved.id)
    }
    const created = await office.request.post('/api/officers', {
      data: {
        ...account,
        name: 'School staff ' + tools[0],
        enabled: true,
        roleId: preset.id,
        additionalRoleIds,
      },
    })
    assert.equal(created.status(), 200, 'Create ' + role)
    const page = await browser.newPage({ baseURL, viewport: { width: 1250, height: 860 } })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => errors.push(role + ' · ' + e.message))
    await page.goto('/')
    await page.getByLabel('Email address', { exact: true }).fill(account.email)
    await page.getByLabel('Password', { exact: true }).fill(account.password)
    await button(page, 'Sign in').click()
    await heading(page, role)
    const previous = await checkAccess(page, role, tools)
    await checkScreens(page, role, tools)
    if (additionalRoleIds.length) {
      await switchRole(page, technician)
      const current = await checkAccess(page, technician, ['helpdesk'])
      assert.equal(current, additionalRoleIds[0])
      const stale = await page.request.post('/api/extensions', {
        headers: { 'x-classwell-role': previous },
        data: { page: 'eventsplus', action: 'create' },
      })
      assert.equal(stale.status(), 409)
      await checkScreens(page, technician, ['helpdesk'])
      await page.reload()
      await heading(page, 'IT support')
      await checkAccess(page, technician, ['helpdesk'])
      await switchRole(page, role)
      assert.equal(await checkAccess(page, role, tools), previous)
      await checkScreens(page, role, tools)
    }
    await page.close()
    console.log('Verified', role, tools.join(', '))
  }
  assert.deepEqual(errors, [])
  console.log('Passed all ten specialist sign-ins, role pages, mobile widths and session role switches.')
} finally {
  await browser?.close()
  server.close()
}
