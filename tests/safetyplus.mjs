// Run after the client build. Uses a disposable in-memory school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'teacher', 'student', 'parent', 'transporter']) {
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
  const post = async (page, path, data, method = 'POST') => {
    const response = await page.request.fetch('/api/' + path, { data, method })
    if (!response.ok()) throw Error(path + ' ' + (await response.text()))
    return response.json()
  }
  async function open(role) {
    const page = await browser.newPage({ baseURL, timezoneId: 'UTC' })
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => errors.push(e.message))
    await post(page, 'login', accounts[role])
    return page
  }
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const main = (p) => p.getByRole('main')
  const modal = (p) => p.getByRole('dialog')
  const save = async (p, name) => {
    await button(modal(p), name).click()
    await p.waitForFunction(
      () => !document.querySelector('dialog[open]') || !!document.querySelector('dialog [role=alert]'),
    )
    const error = modal(p).getByRole('alert')
    if (await error.count()) throw Error(name + ': ' + (await error.innerText()))
  }
  async function widths(p) {
    for (const width of [320, 390, 1280]) {
      await p.setViewportSize({ width, height: 880 })
      await p.evaluate(() => document.fonts.ready)
      const excess = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(excess <= 1, p.url() + ' exceeds ' + width + ' by ' + excess)
    }
  }
  const admin = await open('admin')
  const parent = await open('parent')
  const contact = {
    studentId: 'STU-001',
    name: 'Sam Family',
    relationship: 'Uncle',
    phone: '+12025550104',
    pickup: true,
    untilDate: '2099-12-31',
  }
  const created = await post(parent, 'safety', contact)
  await post(
    admin,
    'safety/' + created.care.contacts[0].id,
    { action: 'Verified', revision: 1, checked: true },
    'PATCH',
  )
  await admin.goto('/#gate')
  await button(main(admin), 'Record entry').click()
  await modal(admin).locator('[name=studentId]').selectOption('STU-001')
  await save(admin, 'Record entry')
  await button(main(admin), 'Record handoff').waitFor()
  await widths(admin)
  await button(main(admin), 'Record handoff').click()
  await modal(admin).locator('[name=contactId]').selectOption(created.care.contacts[0].id)
  await modal(admin).locator('[name=checked]').check()
  await save(admin, 'Record handoff')
  await parent.goto('/#gate')
  await main(parent).getByText('Collected by Sam Family').waitFor()
  await button(parent, 'Notifications').click()
  await parent
    .getByText(/Pickup confirmed ·/)
    .first()
    .waitFor()
  await widths(parent)
  await admin.goto('/#followups')
  for (const name of ['Counseling', 'Outings', 'Discipline', 'Visitors', 'Medication']) {
    await button(main(admin), name).click()
    await widths(admin)
  }
  await admin.goto('/#visitors')
  await button(main(admin), 'Pre-register visitors').click()
  await button(main(admin), 'Pre-register visitor').click()
  await modal(admin).locator('[name=name]').fill('Visitor example')
  await modal(admin).locator('[name=hostId]').selectOption('TCH-001')
  await modal(admin).locator('[name=purpose]').fill('Family meeting')
  const expected = new Date(Date.now() + 10 * 60000).toISOString().slice(0, 16)
  await modal(admin).locator('[name=expected]').fill(expected)
  await save(admin, 'Request approval')
  const teacher = await open('teacher')
  await teacher.goto('/#followups')
  await button(main(teacher), 'Review visit').click()
  await modal(teacher).locator('[name=decision]').selectOption('Approve')
  await save(teacher, 'Save decision')
  await widths(teacher)
  await admin.reload()
  await button(main(admin), 'Visitors').click()
  await main(admin).getByText('Approved', { exact: true }).waitFor()
  if (expected.slice(0, 10) === new Date().toISOString().slice(0, 10)) {
    await button(main(admin), 'Check in visitor').click()
    await modal(admin).locator('[name=badge]').fill('A4')
    await save(admin, 'Check in visitor')
    await main(admin).getByText('Checked in', { exact: true }).waitFor()
  }
  await post(admin, 'rooms', { building: 'West', name: '1', capacity: 2 })
  await post(admin, 'stays', { roomId: 'ROM-001', bed: 1, studentId: 'STU-001' })
  await post(admin, 'officers', {
    name: 'Safeguarding reviewer',
    email: 'reviewer@example.test',
    password: randomBytes(3).toString('hex'),
    roleId: 'preset:safeguarding-officer',
    enabled: true,
  })
  await post(admin, 'wellbeing', {
    action: 'medication',
    studentId: 'STU-001',
    medication: 'Medication',
    directions: 'As directed',
    untilDate: '2099-01-01',
  })
  await post(parent, 'wellbeing', { action: 'consent', id: 1, revision: 1, decision: 'Approved' })
  await admin.reload()
  await button(main(admin), 'Schedule doses').click()
  await modal(admin).locator('[name=plan]').selectOption('1')
  await modal(admin).locator('[name=start]').fill(expected)
  await save(admin, 'Schedule doses')
  await main(admin).getByText('Scheduled', { exact: true }).waitFor()
  await button(main(admin), 'Counseling').click()
  await button(main(admin), 'Book series').click()
  await modal(admin).locator('[name=studentId]').selectOption('STU-001')
  await modal(admin).locator('[name=place]').fill('Office')
  await modal(admin).locator('[name=start]').fill(expected)
  await save(admin, 'Book series')
  assert.equal(await main(admin).locator('article.wb-row').count(), 4)
  await button(main(admin), 'Outings').click()
  await button(main(admin), 'Approve outing').click()
  await modal(admin).locator('[name=stayId]').selectOption('STY-001')
  await modal(admin).locator('[name=place]').fill('Library')
  await modal(admin).locator('[name=due]').fill(expected)
  await save(admin, 'Issue pass')
  await button(main(admin), 'Check in').click()
  await save(admin, 'Confirm return')
  await admin.goto('/#safeguarding')
  await button(main(admin), 'New referral').click()
  await modal(admin).locator('[name=studentId]').selectOption('STU-001')
  await modal(admin).locator('[name=detail]').fill('Follow-up requested')
  await modal(admin).locator('[name=ownerId]').selectOption('ADM-001')
  await modal(admin).locator('[name=reviewerId]').selectOption('OFC-001')
  await modal(admin).locator('[name=deadline]').fill(expected)
  await save(admin, 'Save referral')
  await button(main(admin), 'Record action').waitFor()
  await widths(admin)
  await post(admin, 'vehicles', { name: 'Shuttle', plate: 'ABC', capacity: 20 })
  await post(admin, 'routes', { name: 'North', vehicleId: 'VEH-001', stops: [{ name: 'Park' }] })
  await admin.goto('/#shifts')
  await admin.reload()
  await button(main(admin), 'Pre-trip checks').click()
  await button(main(admin), 'Pre-trip checklist').click()
  for (const select of await modal(admin).locator('[name^=item]').all()) await select.selectOption('Pass')
  await save(admin, 'Save inspection')
  await main(admin).getByText('Pickup · Ready').waitFor()
  await widths(admin)
  assert.deepEqual(errors, [])
  console.log(
    'Passed gate handoff, family notification, visitor approval, care tabs, referral access, pre-trip inspection and mobile layouts.',
  )
} finally {
  await browser?.close()
  server.close()
}
