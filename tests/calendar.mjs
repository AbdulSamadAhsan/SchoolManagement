// Run after npm run build. Uses an isolated in-memory database.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'calendar@example.test', password: randomBytes(3).toString('hex') }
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
    viewport: { width: 1440, height: 900 },
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByLabel(name, { exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  async function submit(name) {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function fits() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    if (await dialog.isVisible()) assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await page.goto('/')
  await page.getByLabel('Email address').fill(admin.email)
  await page.locator('input[name="password"]').fill(admin.password)
  await button('Sign in').click()
  await expandModules(page)
  await button('School calendar', page.getByRole('navigation')).click()
  await button('Today').click()
  assert.ok(await button('Show full month').isVisible())
  await button('Add event').click()
  const year = (await state()).academicSessions[0].startDate.slice(0, 4)
  await field('Title').fill('Reading festival')
  await field('Start date').fill(year + '-08-31')
  assert.equal(await field('End date').inputValue(), year + '-08-31')
  await field('End date').fill(year + '-09-02')
  await field('Time').fill('10:45')
  await field('Location').fill('Reading room')
  await field('Details').fill('All grades welcome.\nBring a book.')
  await submit('Add event')
  const event = button('Edit event Reading festival')
  assert.match(await event.innerText(), /Reading room/)
  assert.ok(await button('Previous month').isDisabled())
  await button('Next month').click()
  await button('Sep 2, ' + year + ', Reading festival').click()
  await event.click()
  assert.equal(await field('Time').inputValue(), '10:45')
  assert.match(await field('Details').inputValue(), /\nBring a book./)
  await field('Location').fill('Sports hall')
  await submit('Save changes')
  assert.match(await event.innerText(), /Sports hall/)

  await page.setViewportSize({ width: 390, height: 844 })
  await button('Next month').click()
  await button('Sep 3, ' + year).click()
  await button('Add holiday').click()
  await fits()
  assert.equal(await field('Start date').inputValue(), year + '-09-03')
  await field('Title').fill('Founders Day')
  await submit('Add holiday')
  await button('Sep 3, ' + year + ', Founders Day').click()
  assert.equal(await event.count(), 0)
  await page.reload()
  const view = page.getByLabel('Show calendar entries')
  await view.selectOption('session')
  await event.waitFor()
  const holiday = button('Edit holiday Founders Day')
  await holiday.waitFor()
  assert.equal((await state()).events.length, 2)
  await fits()
  await page.setViewportSize({ width: 320, height: 640 })
  await fits()
  await holiday.click()
  await fits()
  await button('Delete holiday', dialog).click()
  await submit('Delete holiday')
  assert.equal((await state()).events.length, 1)
  assert.equal(await holiday.count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'School calendar creation, editing, month navigation, filtering, persistence and mobile deletion passed.',
  )
} finally {
  await browser?.close()
  server.close()
}
