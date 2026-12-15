// Disposable accounts and in-memory database. Run after npm run build.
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
  async function open(role, route) {
    const p = await browser.newPage({ baseURL })
    p.setDefaultTimeout(12000)
    p.on('pageerror', (error) => errors.push(error.message))
    const login = await p.request.post('/api/login', { data: accounts[role] })
    assert.ok(login.ok())
    await go(p, route)
    return p
  }
  const headings = {
    alerts: 'Absence alerts',
    safety: 'Contacts & pickup',
    consents: 'Consent forms',
    concerns: 'Complaints & feedback',
  }
  async function go(p, route) {
    await p.goto('/#' + route)
    await p.getByRole('heading', { name: headings[route], exact: true }).waitFor()
  }
  const click = (scope, name) => scope.getByRole('button', { name, exact: true }).click()
  const modal = (p) => p.getByRole('dialog')
  const save = async (p, name) => {
    await click(modal(p), name)
    await modal(p).waitFor({ state: 'hidden' })
  }
  const entry = (p, text) => p.locator('button.care-summary').filter({ hasText: text })
  async function width(p) {
    for (const width of [320, 390, 741, 920, 1260]) {
      await p.setViewportSize({ width, height: 830 })
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        p.url() + ' overflow at ' + width,
      )
    }
  }
  const student = await open('student', 'concerns')
  await click(student, 'New complaint')
  await modal(student).getByLabel('Subject').fill('Homework question')
  await modal(student).getByLabel('Message').fill('I need help finding the deadline.')
  await save(student, 'Submit complaint')
  await entry(student, 'Homework question').waitFor()
  assert.equal((await student.request.post('/api/alerts', { data: { enabled: true } })).status(), 403)
  const parent = await open('parent', 'concerns')
  assert.equal(await entry(parent, 'Homework question').count(), 0)
  await click(parent, 'New submission')
  await modal(parent).getByLabel('Submission type').selectOption('Feedback')
  await modal(parent).getByLabel('Student', { exact: true }).selectOption('STU-001')
  await modal(parent).getByLabel('Rating').selectOption('5')
  await modal(parent).getByLabel('Subject').fill('Annual picnic')
  await modal(parent).getByLabel('Message').fill('The children loved it!')
  await save(parent, 'Send feedback')
  await entry(parent, 'Annual picnic').waitFor()
  const admin = await open('admin', 'concerns')
  assert.equal(await admin.locator('.care-summary').count(), 2)
  await entry(admin, 'Homework question').click()
  await modal(admin).getByLabel('Case status').selectOption('Resolved')
  await modal(admin).getByLabel('Response').fill('Please check your assignments page.')
  await save(admin, 'Send response')
  await width(admin)
  await student.reload()
  await entry(student, 'Resolved').click()
  await modal(student).getByText('Please check your assignments page.').waitFor()
  await click(modal(student), 'Cancel')
  await go(admin, 'consents')
  await click(admin, 'Issue form')
  await modal(admin).getByLabel('Student', { exact: true }).selectOption('STU-001')
  await modal(admin).getByLabel('Form title').fill('Trail trip')
  await modal(admin).getByLabel('Consent details').fill('Please allow your child to join us on the walk.')
  await modal(admin).getByLabel('Response deadline').fill('2099-02-01')
  await save(admin, 'Issue form')
  await width(admin)
  await parent.reload()
  await go(parent, 'consents')
  await entry(parent, 'Trail trip').click()
  await modal(parent).getByLabel('Decision').selectOption('Approved')
  await modal(parent).getByLabel('Signature').fill('Emma Thompson')
  await save(parent, 'Sign and submit')
  await entry(parent, 'Approved').waitFor()
  await admin.reload()
  await entry(admin, 'Approved').waitFor()
  await go(parent, 'safety')
  await click(parent, 'Add contact')
  await modal(parent).getByLabel('Student').selectOption('STU-001')
  await modal(parent).getByLabel('Full name').fill('Chris')
  await modal(parent).getByLabel('Relationship').fill('Uncle')
  await modal(parent).getByLabel('Phone number').fill('+12025550121')
  await modal(parent).getByLabel('Request pickup authorization').check()
  await modal(parent).getByLabel('Pickup expiry').fill('2099-03-04')
  await save(parent, 'Save contact')
  await entry(parent, 'Pending').waitFor()
  await admin.reload()
  await go(admin, 'safety')
  await entry(admin, 'Chris').click()
  await modal(admin).getByRole('checkbox').check()
  await save(admin, 'Verify pickup')
  await entry(admin, 'Verified').waitFor()
  await width(admin)
  await parent.reload()
  await entry(parent, 'Verified').waitFor()
  await go(parent, 'alerts')
  await parent.getByRole('main').getByRole('checkbox').check()
  await parent.getByLabel('Mobile number').fill('+12025550122')
  await click(parent, 'Save preferences')
  await parent.getByText('SMS preferences saved', { exact: true }).waitFor()
  await admin.reload()
  await go(admin, 'alerts')
  await admin.getByRole('main').getByRole('checkbox').check()
  await click(admin, 'Save preferences')
  await admin.getByText('SMS preferences saved', { exact: true }).waitFor()
  const teacher = await browser.newPage({ baseURL })
  const login = await teacher.request.post('/api/login', { data: accounts.teacher })
  assert.ok(login.ok())
  const { teaching } = await login.json()
  const mark = await teacher.request.post('/api/register', {
    data: {
      sessionId: teaching.session.id,
      classId: 'CLS-001',
      date: new Date().toISOString().slice(0, 10),
      records: [{ studentId: 'STU-001', status: 'absent' }],
    },
  })
  assert.ok(mark.ok())
  assert.equal((await mark.json()).care, undefined)
  await parent.reload()
  await parent.locator('.care-log').getByText('Demo', { exact: true }).waitFor()
  await width(parent)
  assert.deepEqual(errors, [])
  console.log(
    'Passed role-restricted complaints, online feedback, signatures, pickup verification and simulated attendance alerts.',
  )
} finally {
  await browser?.close()
  server.close()
}
