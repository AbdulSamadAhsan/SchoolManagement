// Run after npm run build. All records and credentials are disposable.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const accounts = {}
const bootstrap = {}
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
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 360, height: 760 },
  })
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const login = async (client, role) => {
    const r = await client.post('/api/login', { data: accounts[role] })
    assert.equal(r.status(), 200)
    return r.json()
  }
  const client = page.request
  const student = await login(client, 'student')
  const classId = student.students[0].classId
  // Keep the teacher in a separate context while the learner goes offline.
  const teacher = await browser.newContext({ baseURL: 'http://127.0.0.1:' + server.address().port })
  const { teaching } = await login(teacher.request, 'teacher')
  const subject = teaching.subjects.find((s) => s.classIds.includes(classId))
  const share = async (data) => {
    const r = await teacher.request.post('/api/coursework', {
      data: { type: 'material', classId, subjectId: subject.id, sessionId: teaching.session.id, ...data },
    })
    assert.equal(r.status(), 200)
    return (await r.json()).coursework.find((w) => w.title === data.title)
  }
  const lesson = 'Ordering decimals'
  const original = 'Start with page six.'
  const revised = 'Read pages six and seven before practice.'
  const text = await share({ title: lesson, details: original })
  const worksheet = 'Decimal practice sheet'
  const filename = 'decimal-practice-assignment-number-lines-and-ordering-decimals-year-6-school-math.txt'
  const bytes = Buffer.from('Order 3.4, 3.14, 3.04 and 3.414.\nUse the number line.')
  await share({
    title: worksheet,
    details: 'Work in pairs.',
    file: { name: filename, data: bytes.toString('base64') },
  })
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const entry = (title) => page.getByRole('article').filter({ has: heading(title) })
  const status = (label) => page.getByText(label, { exact: true })
  const fits = async (stage) => {
    const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.equal(width, 0, stage)
  }
  // Model an upgrade in a browser that still has cached installation files.
  await page.goto('/classwell.svg')
  await page.evaluate(async () => {
    const legacy = await caches.open('classwell-static-v1')
    await legacy.put('/manifest.webmanifest', new Response('{}'))
  })
  // A service outage should not be presented as a bad password or a lost connection.
  await page.route(
    '**/api/state',
    (route) => route.fulfill({ status: 503, json: { error: 'School storage is temporarily unavailable.' } }),
    { times: 1 },
  )
  await page.goto('/#mobile')
  await heading('School portal temporarily unavailable').waitFor()
  await fits('Storage unavailable')
  assert.equal(await page.locator('#login-password').count(), 0)
  await page.getByText('Access work saved on this device').click()
  await heading('Private offline library').waitFor()
  await button('Retry').click()
  await page.locator('[data-module="dashboard"] [aria-current="page"]').waitFor({ state: 'attached' })
  await fits('Dashboard from retired link')
  assert.equal(await page.locator('link[rel="manifest"],link[rel="apple-touch-icon"]').count(), 0)
  assert.equal(await page.locator('[data-module="mobile"]').count(), 0)
  await button('Account menu').click()
  await button('Sign-in security').waitFor()
  assert.equal(await button('Mobile app').count(), 0)
  await button('Account menu').click()
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller)
  assert.equal(await page.evaluate(() => caches.has('classwell-static-v1')), false)
  assert.equal((await client.get('/manifest.webmanifest')).status(), 404)
  await button('Open menu').click()
  await button('Offline library', page.getByRole('navigation')).click()
  await button('Create library').waitFor()
  await fits('Create library')
  const passphrase = randomBytes(12).toString('hex')
  const password = page.getByLabel('Offline passphrase')
  const unlock = async () => {
    await password.fill(passphrase)
    await button('Unlock library').click()
    await heading('Saved lessons').waitFor()
  }
  await password.fill(passphrase)
  await page.getByLabel('Repeat passphrase').fill(passphrase)
  await button('Create library').click()
  for (const title of [lesson, worksheet]) {
    await button('Save offline', entry(title)).click()
    await entry(title).getByText('Saved', { exact: true }).waitFor()
  }
  await status(original).waitFor()
  await page.setViewportSize({ width: 320, height: 740 })
  await fits('Saved lessons')
  await button('Lock library').click()
  await button('Unlock library').waitFor()
  assert.equal(await status(original).count(), 0)
  await password.fill(passphrase + 'x')
  await button('Unlock library').click()
  await page.getByText(/Incorrect offline passphrase/).waitFor()
  assert.equal(await status(original).count(), 0)
  await unlock()
  await status(original).waitFor()

  // Restoring connectivity while unlocked must refresh changed text without dropping other files.
  const context = page.context()
  await context.setOffline(true)
  const edit = await teacher.request.patch('/api/coursework/' + text.id, {
    data: { revision: text.revision, details: revised },
  })
  assert.equal(edit.status(), 200)
  await context.setOffline(false)
  await status(revised).waitFor()
  await button(filename).waitFor()
  await teacher.close()
  const publicCache = await page.evaluate(async () => {
    const entries = []
    for (const key of await caches.keys()) {
      const storage = await caches.open(key)
      for (const request of await storage.keys()) entries.push(new URL(request.url).pathname)
    }
    return entries
  })
  assert.ok(publicCache.includes('/'))
  assert.ok(
    !publicCache.some((path) => ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png'].includes(path)),
  )
  assert.ok(!publicCache.some((path) => path.startsWith('/api/')))
  // The browser should boot from a cached public shell with no web server access.
  await context.setOffline(true)
  const boot = await page.reload()
  assert.equal(boot.fromServiceWorker(), true)
  await button('Unlock library').waitFor()
  assert.equal(await status(revised).count(), 0)
  assert.equal(await button(filename).count(), 0)
  await fits('Locked offline reader')
  await unlock()
  await status(revised).waitFor()
  await status('Work in pairs.').waitFor()
  await fits('Offline reader')
  const [download] = await Promise.all([page.waitForEvent('download'), button(filename).click()])
  assert.equal(download.suggestedFilename(), filename)
  assert.deepEqual(await readFile(await download.path()), bytes)
  await download.delete()
  await button('Remove copy', entry(worksheet)).click()
  await status('Removed from this device.').waitFor()
  await page.reload()
  await unlock()
  await status(revised).waitFor()
  assert.equal(await button(filename).count(), 0)
  page.once('dialog', (dialog) => dialog.accept())
  await button('Delete device library').click()
  await status('Offline copies removed.').waitFor()
  await page.reload()
  await page.getByText(/No study materials have been saved/).waitFor()
  assert.equal(await button('Unlock library').count(), 0)
  await context.setOffline(false)
  await button('Retry').click()
  await button('Create library').waitFor()
  assert.equal((await (await client.get('/api/state')).json()).coursework.length, 2)
  assert.deepEqual(errors, [])
  console.log('Retired app links, cache upgrade, private library, offline boot and saved attachments passed.')
} finally {
  await browser?.close()
  server.close()
}
