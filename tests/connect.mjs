// All calls, recordings and GPS readings stay in a disposable local browser.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'student', 'parent', 'teacher']) {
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
  const errors = []
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const btn = (page, name) => page.getByRole('button', { name, exact: true })
  const dialog = (page) => page.getByRole('dialog')
  const state = async (page) => (await page.request.get('/api/state')).json()
  async function open(role, width) {
    const page = await browser.newPage({
      baseURL,
      viewport: { width, height: 800 },
      timezoneId: 'Asia/Karachi',
    })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
    )
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    return page
  }
  async function visit(page, path, title) {
    await page.goto('/#' + path)
    await page.getByRole('heading', { level: 1, name: title }).waitFor()
  }
  async function layout(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog(page).isVisible())
      assert.ok(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  async function submit(page, label) {
    await layout(page)
    await btn(dialog(page), label).click()
    await dialog(page).waitFor({ state: 'hidden' })
  }
  const teacher = await open('teacher', 1366)
  await visit(teacher, 'classroom', 'Online classes')
  await btn(teacher, 'Schedule class').click()
  await dialog(teacher).getByLabel('Class and subject').selectOption('CLS-001/SUB-001')
  await dialog(teacher).getByLabel('Lesson title').fill('Linear equations')
  await submit(teacher, 'Schedule class')
  const student = await open('student', 360)
  await visit(student, 'classroom', 'Online classes')
  const join = student.getByRole('link', { name: 'Join class' })
  await join.waitFor()
  assert.match(await join.getAttribute('href'), /^https:\/\/meet\.jit\.si\/Classwell-/)
  assert.equal(await btn(student, 'Schedule class').count(), 0)
  await layout(student)
  await btn(teacher, 'Add recording').click()
  await dialog(teacher).getByLabel('Class and subject').selectOption('CLS-001/SUB-001')
  await dialog(teacher).getByLabel('Lesson title').fill('Revision')
  const video = 'https://media.example/lesson.mp4'
  await dialog(teacher).getByLabel('Recording link').fill(video)
  await submit(teacher, 'Publish recording')
  await student.reload()
  await btn(student, 'Recordings').click()
  await btn(student, 'Watch').click()
  assert.equal(await dialog(student).locator('video').getAttribute('src'), video)
  assert.equal(await dialog(student).getByRole('link', { name: 'Download' }).getAttribute('href'), video)
  await layout(student)
  await btn(dialog(student), 'Close').click()
  await visit(student, 'forum', 'Discussion forum')
  await btn(student, 'New topic').click()
  await dialog(student).getByLabel('Class and subject').selectOption('CLS-001/SUB-001')
  await dialog(student).getByLabel('Topic title').fill('Solving equations')
  await dialog(student).getByLabel('Message').fill('What happens if both sides are equal?')
  await submit(student, 'Publish topic')
  await visit(teacher, 'forum', 'Discussion forum')
  await btn(teacher, 'View topic').click()
  await dialog(teacher).getByLabel('Reply').fill('The equation holds.')
  await btn(teacher, 'Post reply').click()
  await dialog(teacher).getByText('The equation holds.').waitFor()
  await btn(teacher, 'Lock topic').click()
  await btn(teacher, 'Reopen topic').waitFor()
  await student.reload()
  await btn(student, 'View topic').click()
  await dialog(student).getByText('The equation holds.').waitFor()
  assert.equal(await btn(student, 'Post reply').count(), 0)
  await layout(student)
  const parent = await open('parent', 360)
  await visit(parent, 'meetings', 'Parent meetings')
  await btn(parent, 'Request a meeting').click()
  await dialog(parent).getByLabel('Teacher and student').selectOption({ index: 1 })
  await dialog(parent).getByLabel('Topic').fill('Final review')
  const day = new Date(Date.now() + 86400000 * 4).toISOString().slice(0, 10)
  await dialog(parent)
    .getByLabel('Meeting time')
    .fill(day + 'T12:00')
  await dialog(parent).getByLabel('Video meeting').check()
  await submit(parent, 'Send request')
  await visit(teacher, 'meetings', 'Parent meetings')
  await btn(teacher, 'Review').click()
  await dialog(teacher).getByLabel('Decision').selectOption('accept')
  await submit(teacher, 'Send response')
  await parent.reload()
  const call = parent.getByRole('link', { name: 'Join video' })
  await call.waitFor()
  assert.match(await call.getAttribute('href'), /^https:\/\/meet\.jit\.si\/Classwell-/)
  await layout(parent)

  await visit(teacher, 'classroom', 'Online classes')
  await btn(teacher, 'Schedule class').click()
  await dialog(teacher).getByLabel('Class and subject').selectOption('CLS-001/SUB-001')
  await dialog(teacher).getByLabel('Lesson title').fill('Afternoon class')
  const start = dialog(teacher).getByLabel('Start time')
  await start.fill(day + 'T12:15')
  await btn(dialog(teacher), 'Schedule class').click()
  const conflict = dialog(teacher).getByRole('alert')
  await conflict.waitFor()
  assert.match(await conflict.innerText(), /parent meeting.*12:00.*12:30 Asia\/Karachi/)
  assert.equal(await dialog(teacher).getByLabel('Lesson title').inputValue(), 'Afternoon class')
  await start.fill(day + 'T12:30')
  await submit(teacher, 'Schedule class')
  await teacher.getByText('Afternoon class').waitFor()

  await btn(parent, 'Request a meeting').click()
  await dialog(parent).getByLabel('Teacher and student').selectOption({ index: 1 })
  await dialog(parent).getByLabel('Topic').fill('Follow-up')
  await dialog(parent)
    .getByLabel('Meeting time')
    .fill(day + 'T13:00')
  await dialog(parent).getByLabel('Video meeting').check()
  await btn(dialog(parent), 'Send request').click()
  const unavailable = dialog(parent).getByRole('alert')
  await unavailable.waitFor()
  assert.match(await unavailable.innerText(), /unavailable.*12:30.*13:15 Asia\/Karachi/)
  await layout(parent)
  await btn(dialog(parent), 'Cancel').click()

  const admin = await open('admin', 390)
  const add = async (collection, data) =>
    assert.ok((await admin.request.post('/api/' + collection, { data })).ok())
  await add('vehicles', { name: 'Yellow', plate: 'A-012', capacity: 35 })
  await add('routes', { name: 'Route A', vehicleId: 'VEH-001', stops: [{ name: 'North stop' }] })
  await add('riders', { studentId: 'STU-001', routeId: 'RTE-001', stopId: 'STP-001' })
  await admin.context().grantPermissions(['geolocation'], { origin: baseURL })
  await admin.context().setGeolocation({ latitude: 30.12345, longitude: 60.67891, accuracy: 4 })
  await visit(admin, 'tracking', 'Bus tracking')
  await btn(admin, 'Start trip').click()
  await dialog(admin)
    .getByText(/precise location/)
    .waitFor()
  assert.equal((await (await admin.request.get('/api/tracking/RTE-001')).json()).position, null)
  await submit(admin, 'Share location')
  await admin.getByText('Live location', { exact: true }).waitFor()
  assert.ok(!JSON.stringify(await state(admin)).includes('30.12345'))
  await layout(admin)
  await parent.reload()
  await visit(parent, 'tracking', 'Bus tracking')
  await parent.getByText('30.12345, 60.67891', { exact: true }).waitFor()
  assert.match(
    await parent.getByRole('link', { name: 'Open in Google Maps' }).getAttribute('href'),
    /^https:\/\/www.google.com\/maps\//,
  )
  assert.equal((await student.request.get('/api/tracking/RTE-001')).status(), 403)
  await layout(parent)
  await btn(admin, 'Stop sharing').click()
  await admin.getByText('No live trip', { exact: true }).waitFor()
  await btn(parent, 'Refresh location').click()
  await parent.getByText('No live trip', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed live room and recording access, forum moderation, video appointments, simulated bus GPS and mobile layouts.',
  )
} finally {
  await browser?.close()
  server.close()
}
