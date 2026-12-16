// Run after building the client. This school and its accounts exist only in memory.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const password = randomBytes(3).toString('hex')
const account = (role) => ({ email: role + '@school.example', password })
const server = createSchoolServer({ dbPath: ':memory:', demo: false, admin: account('admin') })
const errors = []
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  async function open(role, width = 1280) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 820 } })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (err) => errors.push(err.message))
    async function post(path, data) {
      const res = await page.request.post('/api/' + path, { data })
      assert.ok(res.ok(), path + ' returned ' + res.status())
    }
    await post('login', account(role))
    const desk = page.locator('.cp-desk')
    const dialog = page.getByRole('dialog')
    const click = (name, scope = desk) => scope.getByRole('button', { name, exact: true }).click()
    const field = (name) => dialog.locator('[name="' + name + '"]')
    const tab = (name) =>
      desk
        .locator('.cp-tabs')
        .getByRole('button', { name: new RegExp('^' + name) })
        .click()
    const row = (text) => desk.getByRole('article').filter({ hasText: text })
    async function save(label = 'Save') {
      await click(label, dialog)
      await dialog.waitFor({ state: 'hidden' })
    }
    async function fit() {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (await dialog.isVisible()) {
        assert.ok(await dialog.locator('.form-body').evaluate((node) => node.scrollWidth <= node.clientWidth))
      }
    }
    async function load() {
      if (page.url().endsWith('#labs')) await page.reload()
      else await page.goto('/#labs')
      await desk.getByRole('heading', { name: 'Laboratory', level: 1 }).waitFor()
    }
    return { page, desk, post, click, field, tab, row, save, fit, load }
  }

  const admin = await open('admin')
  await admin.post('classes', { name: 'Year 7' })
  await admin.post('subjects', { name: 'Science', classIds: ['CLS-001'] })
  await admin.post('teachers', { name: 'Alex Hart', subjectIds: ['SUB-001'], ...account('teacher') })
  await admin.post('students', { name: 'River Jones', classId: 'CLS-001', ...account('student') })
  await admin.load()
  await admin.tab('Laboratories')
  await admin.click('Add laboratory')
  await admin.field('name').fill('East laboratory')
  await admin.save()
  await admin.row('East laboratory').getByText('No equipment registered').waitFor()
  await admin.click('Add equipment')
  await admin.field('name').fill('Scale')
  await admin.field('quantity').fill('5')
  await admin.save()
  await admin.page.setViewportSize({ width: 320, height: 780 })
  await admin.click('Edit laboratory')
  assert.equal(await admin.field('name').inputValue(), 'East laboratory')
  await admin.field('name').fill('Science laboratory')
  await admin.fit()
  await admin.save()
  await admin.tab('Equipment')
  await admin.row('Science laboratory').waitFor()
  await admin.click('Edit equipment')
  assert.equal(await admin.field('quantity').inputValue(), '5')
  await admin.field('name').fill('Digital scale')
  await admin.field('quantity').fill('6')
  await admin.fit()
  await admin.save()
  await admin.tab('Experiments')
  await admin.click('Add experiment')
  await admin.field('name').fill('Mass')
  await admin.field('details').fill('Weigh two objects.')
  await admin.save()
  await admin.click('Edit experiment')
  assert.equal(await admin.field('details').inputValue(), 'Weigh two objects.')
  await admin.field('name').fill('Comparing mass')
  await admin.field('quantity').fill('2')
  await admin.field('details').fill('Compare the recorded weights.')
  await admin.fit()
  await admin.save()
  await admin.tab('Practicals')
  await admin.click('Schedule practical')
  await admin.field('start').fill('09:00')
  await admin.field('end').fill('10:00')
  await admin.save('Schedule practical')
  await admin.click('Edit practical')
  assert.equal(await admin.field('start').inputValue(), '09:00')
  await admin.field('start').fill('09:15')
  await admin.fit()
  await admin.save('Save changes')
  await admin.load()
  const scheduled = admin.row('09:15')
  await scheduled.getByText('Scheduled').waitFor()
  assert.match(await scheduled.innerText(), /Comparing mass.*Year 7/s)
  assert.match(await scheduled.innerText(), /Science laboratory.*Alex Hart.*2 × Digital scale/s)
  await admin.fit()

  const teacher = await open('teacher', 360)
  await teacher.load()
  await teacher.row('09:15').waitFor()
  assert.equal(await teacher.desk.getByRole('button', { name: /^Edit/ }).count(), 0)
  await teacher.click('Request practical')
  await teacher.field('start').fill('11:00')
  await teacher.field('end').fill('12:00')
  await teacher.save('Request practical')
  await teacher.row('11:00').getByText('Requested').waitFor()
  await teacher.tab('Experiments')
  await teacher.row('Comparing mass').waitFor()
  assert.equal(await teacher.desk.getByRole('button', { name: /^(Edit|Add)/ }).count(), 0)

  const student = await open('student', 360)
  await student.load()
  await student.row('09:15').waitFor()
  assert.equal(await student.desk.getByRole('article').count(), 1)
  assert.equal(await student.desk.getByRole('button', { name: /^(Edit|Add|Schedule|Request)/ }).count(), 0)
  await admin.load()
  await admin.click('Edit practical', admin.row('11:00'))
  await admin.field('start').fill('11:15')
  await admin.save('Save changes')
  await admin.row('11:15').getByText('Requested').waitFor()
  await admin.click('Approve')
  await admin.save('Approve')
  await admin.click('Complete', scheduled)
  await admin.field('report').fill('Measurements recorded.')
  await admin.save()
  await admin.tab('Experiments')
  await admin.click('Edit experiment')
  await admin.field('name').fill('Mass and units')
  await admin.save()
  await admin.load()
  await scheduled.getByText('Completed').waitFor()
  assert.match(await scheduled.innerText(), /Comparing mass.*Measurements recorded/s)
  assert.equal(await scheduled.getByRole('button').count(), 0)
  await student.load()
  await student
    .row('11:15')
    .getByText(/Mass and units/)
    .waitFor()
  await student
    .row('09:15')
    .getByText(/Measurements recorded/)
    .waitFor()
  await student.fit()
  assert.deepEqual(errors, [])
  console.log('Laboratory setup, edits, teacher requests, class visibility, and completed history passed.')
} finally {
  await browser?.close()
  server.close()
}
