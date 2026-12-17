// Disposable school with real browser navigation and keyboard controls.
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
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(18000)
  async function login(role) {
    await page.goto('about:blank')
    const res = await page.request.post('/api/login', { data: accounts[role] })
    assert.equal(res.status(), 200)
    await page.goto('/#dashboard')
    await page.locator('aside .nav-btn[aria-current=page]').first().waitFor()
  }
  const menu = page.getByRole('navigation', { name: 'Main navigation' })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const focused = async (control) => assert.ok(await control.evaluate((el) => el === document.activeElement))
  const filter = page.getByLabel('Find a module')
  const trigger = button('Open menu')
  const close = button('Close menu')
  const pin = button('Open favorite Classes')
  await login('admin')
  // The account check and the dashboard both listen for a visible tab.
  let stateReads = 0
  page.on('request', (r) => {
    if (r.url() === baseURL + '/api/state') stateReads++
  })
  async function resume() {
    const result = page.waitForResponse((r) => r.url() === baseURL + '/api/state')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    return result
  }
  const unchanged = await resume()
  assert.equal(unchanged.status(), 304)
  assert.equal(unchanged.headers()['cache-control'], 'no-store')
  assert.equal(stateReads, 1, 'one authorized state check on tab resume')
  const add = await page.request.post('/api/classes', { data: { name: 'Refresh check' } })
  assert.equal(add.status(), 200)
  const changed = await resume()
  assert.equal(changed.status(), 200)
  await page.getByText('Refresh check', { exact: true }).first().waitFor()
  assert.equal((await resume()).status(), 304)
  assert.equal(stateReads, 3)
  const count = await menu.locator('[data-module]').count()
  assert.ok(count > 70)
  assert.equal(await menu.locator('[aria-expanded=false]').count(), 7)
  await button('Academics modules').click()
  await button('Add Classes to favorites').click()
  await pin.waitFor()
  await button('Academics modules').click()
  await page.reload()
  await pin.waitFor()
  assert.equal(await button('Classes').count(), 0)
  await pin.click()
  await page.waitForURL('**/#classes')
  await button('Classes').waitFor()
  assert.equal(await menu.locator('[aria-current="page"]').count(), 1)
  await button('Expand all').click()
  assert.equal(await menu.locator('[data-module]:visible').count(), count)
  await button('Collapse all').click()
  await filter.fill('missing-module-123')
  await menu.getByText('0 matches').waitFor()
  await button('Clear module search').click()
  await filter.fill('certificates')
  await menu.getByRole('button', { name: 'Certificates', exact: true }).click()
  await page.waitForURL('**/#certificates')
  await page.getByRole('button', { name: 'Issue certificate', exact: true }).waitFor()
  await button('Dashboard').click()
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 680 })
    if (width <= 900) {
      await trigger.focus()
      await page.keyboard.press('Enter')
      await close.waitFor()
      await focused(close)
      await page.keyboard.press('Shift+Tab')
      await focused(button('Help center'))
      await page.keyboard.press('Tab')
      await focused(close)
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab')
        assert.ok(await page.evaluate(() => document.activeElement.closest('aside') !== null))
      }
      await filter.fill('abc')
      await page.keyboard.press('Escape')
      assert.equal(await filter.inputValue(), '')
      await close.waitFor()
      await page.keyboard.press('Escape')
      await trigger.waitFor()
      await focused(trigger)
      await trigger.click()
    }
    assert.ok(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (width <= 900) {
      await pin.click()
      await trigger.waitFor()
      await page.waitForURL('**/#classes')
      await trigger.click()
      await button('Dashboard').click()
      await trigger.waitFor()
    }
  }
  await trigger.click()
  await close.waitFor()
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.locator('.workspace:not([inert])').waitFor()
  await login('teacher')
  assert.equal(await menu.locator('[data-shortcut]').count(), 0)
  assert.equal(await button('Add Teachers to favorites').count(), 0)
  await login('admin')
  await pin.waitFor()
  await button('Unpin Classes').click()
  await pin.waitFor({ state: 'hidden' })
  await page.reload()
  await menu.waitFor()
  assert.equal(await menu.locator('[data-shortcut]').count(), 0)
  assert.equal((await page.request.post('/api/logout', { data: {} })).status(), 200)
  assert.equal((await resume()).status(), 200)
  await page.locator('#login-email').waitFor()
  assert.equal(await menu.count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Passed module visibility, favorites, filtering, role scoping, keyboard focus and mobile layout.',
  )
} finally {
  await browser?.close()
  server.close()
}
