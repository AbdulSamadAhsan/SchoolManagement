// Run after npm run build. All records and credentials are disposable.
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
    viewport: { width: 1366, height: 768 },
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const button = (name, scope = main) => scope.getByRole('button', { name, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  const go = async (role, route) => {
    const response = await page.request.post('/api/login', { data: accounts[role] })
    assert.ok(response.ok())
    await page.goto('/#' + route)
    await page.reload()
    await button('Account menu', page).waitFor()
    return response.json()
  }
  async function width() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  }
  const school = await go('admin', 'dashboard')
  await button('School tools').click()
  await button('School branding', dialog).click()
  await main.getByLabel('School name').fill('Forest Hill School')
  await main.getByLabel('School motto').fill('Explore together')
  await button('Indigo').click()
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 360
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#166252'
    ctx.fillRect(0, 0, 360, 360)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 260px sans-serif'
    ctx.fillText('F', 90, 266)
    return canvas.toDataURL().split(',')[1]
  })
  await main
    .getByLabel('School logo file')
    .setInputFiles({ name: 'crest.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await button('Remove logo').waitFor()
  await button('Save branding').click()
  await page.getByRole('status').filter({ hasText: 'School branding saved' }).waitFor()
  const current = (await state()).branding
  assert.equal(current.name, 'Forest Hill School')
  assert.equal(current.accent, 'indigo')
  assert.match(current.logo, /^data:image\/png;base64,/)
  await page.reload()
  await page.getByRole('heading', { name: 'School branding', level: 1 }).waitFor()
  assert.equal(await page.locator('.brand img').getAttribute('src'), current.logo)
  await page.setViewportSize({ width: 360, height: 780 })
  await width()
  await button('Search school', page).click()
  await dialog.getByLabel('Search school').fill('reminders')
  await dialog.getByLabel('Search school').press('Enter')
  await main.getByLabel('Days before each due date').fill('4')
  await main.getByLabel('Additional message').fill('Contact our school office')
  await width()
  await button('Save reminders').click()
  await page.getByRole('status').filter({ hasText: 'Fee reminders saved' }).waitFor()
  const session = school.academicSessions.find((s) => s.active)
  const child = school.students.find((s) => s.id === 'STU-001')
  const post = async (route, data) => {
    const response = await page.request.post('/api/' + route, { data })
    assert.equal(response.status(), 200)
    return response.json()
  }
  await post('fees', {
    name: 'Trip',
    dueDate: session.startDate,
    studentId: child.id,
    sessionId: session.id,
    amountMinor: 800,
  })
  await post('logout', {})
  await page.goto('/')
  await page.reload()
  await page.getByRole('heading', { name: current.name }).waitFor()
  await page.getByText(current.tagline).waitFor()
  await width()
  const teacher = await go('teacher', 'homework')
  const subject = teacher.teaching.subjects.find((s) => s.classIds.includes(child.classId))
  const [item] = (
    await post('coursework', {
      sessionId: session.id,
      title: 'Moon phases',
      type: 'homework',
      classId: child.classId,
      subjectId: subject.id,
      details: 'Draw a diagram.',
      dueDate: session.endDate,
    })
  ).coursework
  await go('student', 'dashboard')
  await main.getByText('Contact our school office').waitFor()
  for (const tool of [
    'Teacher chat',
    'Online quizzes',
    'Performance',
    'School services',
    'Online payments',
  ]) {
    await main.getByText(tool, { exact: true }).waitFor()
  }
  await button('Notifications', page).click()
  await page.locator('.school-notifications').getByText('Moon phases').waitFor()
  await width()
  await post('submissions', { courseworkId: item.id, details: 'First quarter' })
  await go('teacher', 'dashboard')
  for (const tool of ['Student chat', 'Class updates', 'Parent meetings', 'Attendance & payslips']) {
    await main.getByText(tool, { exact: true }).waitFor()
  }
  await main.getByText('Homework & assignments', { exact: true }).click()
  await button('View submissions (1)').click()
  await button('Grade submission', dialog).click()
  await dialog.getByLabel('Score out of 100').fill('87')
  await dialog.getByLabel('Feedback').fill('Excellent diagram')
  await width()
  await button('Save feedback', dialog).click()
  await dialog.getByText('Excellent diagram').waitFor()
  await go('student', 'homework')
  await main.getByText('Grade · 87/100').waitFor()
  assert.equal(await button('Edit submission').count(), 0)
  await go('parent', 'diary')
  await button('View details').click()
  await dialog.getByText('Excellent diagram').waitFor()
  await width()
  await button('Done', dialog).click()
  await button('Open menu', page).click()
  await button('Child leave', nav).click()
  await button('Apply for leave').click()
  await dialog.getByLabel('Child').selectOption(child.id)
  await dialog.getByLabel('Reason').fill('Doctor appointment')
  await button('Submit request', dialog).click()
  await button('View details').click()
  await button('Cancel request', dialog).click()
  await main.getByText('Cancelled', { exact: true }).last().waitFor()
  assert.equal((await state()).childLeave[0].status, 'cancelled')
  await width()
  assert.deepEqual(errors, [])
  console.log('Branding, automatic reminders, grading, family schoolwork and child leave passed.')
} finally {
  await browser?.close()
  server.close()
}
