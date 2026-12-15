// Browser flows run on a fresh in-memory school after npm run build.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 1300, height: 900 },
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(7000)
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByLabel(new RegExp('^' + name, 'i'))
  const state = async () => (await page.request.get('/api/state')).json()
  async function save(name) {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function widths() {
    for (const width of [741, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
  }
  for (const [path, data] of [
    ['login', admin],
    ['students', { name: 'Val Jordan' }],
  ]) {
    const response = await page.request.post('/api/' + path, { data })
    assert.ok(response.ok(), path + ' failed with ' + response.status())
  }
  await page.goto('/#hostel')
  await button('Add room').click()
  await field('Hostel').fill('Elm Hall')
  await field('Room name').fill('North')
  await field('Capacity').fill('2')
  await save('Add room')
  await button('Assign bed').click()
  await field('Student').selectOption('STU-001')
  await field('Bed number').selectOption('2')
  await save('Assign bed')
  await page.getByText('North · Bed 2').waitFor()
  await widths()
  await button('Release bed').click()
  await save('Release bed')
  await page.locator('.camp-chip').filter({ hasText: 'Released' }).waitFor()
  await button('Rooms').click()
  await button('Actions for North').click()
  await button('Close room').click()
  await save('Close room')
  assert.equal((await state()).campusRooms[0].open, false)
  await button('View stays').click()
  await page.getByText('North · Bed 2').waitFor()

  await page.goto('/#recruitment')
  await button('Add vacancy').click()
  await field('Job title').fill('Art teacher')
  await field('Department').fill('Fine arts')
  await save('Add vacancy')
  await button('Add applicant').click()
  await field('Full name').fill('Devon Wood')
  await field('Email address').fill('devon@example.test')
  await save('Add applicant')
  await button('Review').click()
  await field('Stage').selectOption('Interview')
  await field('Notes').fill('Practical test on Thursday')
  await save('Save changes')
  await widths()
  await button('Hire').click()
  await save('Hire applicant')
  await button('Details').click()
  await dialog.getByText('Practical test on Thursday').waitFor()
  await save('Done')
  const { teachers, applicants } = await state()
  assert.equal(teachers[0].name, 'Devon Wood')
  assert.equal(applicants[0].teacherId, teachers[0].id)
  assert.deepEqual(teachers[0].subjectIds, [])
  await button('Vacancies').click()
  await page.getByText('Filled', { exact: true }).waitFor()

  await page.goto('/#visitors')
  await button('Check in visitor').click()
  await field('Full name').fill('Grace Lee')
  await field('Visiting').fill('School office')
  await field('Purpose').fill('Registration')
  await field('Badge number').fill('B-09')
  await save('Check in')
  await widths()
  await button('On campus').click()
  await button('Edit visit for Grace Lee').click()
  await field('Visiting').fill('Registrar')
  await save('Save changes')
  await button('Check out').click()
  await save('Check out')
  await button('Checked out').click()
  const query = page.getByRole('searchbox', { name: 'Search visitors, hosts or badges' })
  await query.fill('Library')
  await page.getByText('No matching visits').waitFor()
  await query.fill('B-09')
  await page.getByText('Visiting Registrar').waitFor()
  assert.ok((await state()).visitors[0].departure)
  assert.deepEqual(errors, [])
  console.log('Campus housing, recruitment and visitor flows passed on desktop and mobile.')
} finally {
  await browser?.close()
  server.close()
}
