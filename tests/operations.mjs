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
  async function post(p, url, data) {
    const response = await p.request.post('/api/' + url, { data })
    assert.equal(response.status(), 200, url)
    return response.json()
  }
  const open = async (options = {}) => {
    const page = await (await browser.newContext({ baseURL, ...options })).newPage()
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => errors.push(e.message))
    return page
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const modal = (page) => page.getByRole('dialog')
  const save = async (page, name) => {
    await button(modal(page), name).click()
    await modal(page).waitFor({ state: 'hidden' })
  }
  const state = async (page) => (await page.request.get('/api/state')).json()
  async function widths(page) {
    for (const width of [320, 390, 900, 1440]) {
      await page.setViewportSize({ width, height: 880 })
      await page.evaluate(() => document.fonts.ready)
      const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(excess <= 1, page.url() + ' exceeds ' + width + ' by ' + excess)
    }
  }
  const admin = await open()
  const school = await post(admin, 'login', accounts.admin)
  const heading = async (page, title) => {
    await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor()
  }
  const visit = async (page, key, title) => {
    await page.goto('/#' + key)
    await heading(page, title)
    await widths(page)
  }
  const fill = async (page, fields) => {
    for (const [name, text] of Object.entries(fields))
      await modal(page)
        .locator('[name="' + name + '"]')
        .fill(text)
  }
  await visit(admin, 'network', 'School network')
  await button(admin, 'Add school').click()
  const profile = { email: 'office@north.example', password: randomBytes(3).toString('hex') }
  await fill(admin, {
    name: 'North School',
    code: 'north',
    adminName: 'West',
    ...profile,
    currentPassword: accounts.admin.password,
  })
  await save(admin, 'Create school')
  await admin.getByRole('heading', { name: 'North School' }).waitFor()
  const north = await admin.context().newPage()
  await north.goto(baseURL + '/?school=north')
  await north.getByLabel('Email address', { exact: true }).fill(profile.email)
  await north.locator('input[name=password]').fill(profile.password)
  await button(north, 'Sign in').click()
  await heading(north, 'Dashboard')
  assert.equal(
    (await (await north.request.get('/api/state', { headers: { 'x-classwell-school': 'north' } })).json())
      .network,
    undefined,
  )
  assert.equal((await state(admin)).user.email, accounts.admin.email)
  await north.close()
  await visit(admin, 'policy', 'Security policy')
  await button(admin, 'Edit policy').click()
  await modal(admin).getByLabel('Password length').selectOption('12')
  await fill(admin, { currentPassword: accounts.admin.password })
  await save(admin, 'Save policy')
  await admin.getByText(/12 to 128 characters/).waitFor()
  await visit(admin, 'oversight', 'School overview')
  await visit(admin, 'graduates', 'Alumni portal')
  const term = school.academicSessions.find((s) => s.active)
  const person = school.students.find((s) => s.classId)
  const course = school.subjects.find((s) => s.classIds.includes(person.classId))
  await post(admin, 'exams', {
    sessionId: term.id,
    classId: person.classId,
    subjectId: course.id,
    name: 'End of term',
    date: term.startDate,
    time: '10:00',
    totalMarks: 50,
  })
  await visit(admin, 'assessment', 'Exam review')
  await button(admin, 'Draft marks').click()
  await modal(admin)
    .getByLabel('Marks for ' + person.name, { exact: true })
    .fill('45')
  await save(admin, 'Save draft')
  for (const action of ['Submit for approval', 'Approve marks', 'Publish marks']) {
    const current = (await state(admin)).exams[0]
    assert.equal(current.results.length, 0)
    await button(admin, action).click()
    await save(admin, action)
  }
  assert.equal((await state(admin)).exams[0].results[0].marks, 45)
  await visit(admin, 'personnel', 'Employee records')
  await visit(admin, 'purchasing', 'Purchasing')
  await visit(admin, 'carry', 'Fee carry-forward')
  await visit(admin, 'wellbeing', 'Health & wellbeing')
  await visit(admin, 'fleet', 'Fleet & trips')
  const officer = await open()
  for (const [roleId, title] of [
    ['alumni-member', 'Alumni portal'],
    ['super-admin', 'School network'],
    ['principal', 'School overview'],
  ]) {
    const credentials = { email: roleId + '@example.test', password: randomBytes(10).toString('hex') }
    const staff = await post(admin, 'officers', {
      name: 'Sample ' + roleId,
      roleId: 'preset:' + roleId,
      ...credentials,
      enabled: true,
    })
    if (roleId === 'alumni-member') {
      const data = await post(admin, 'alumni', {
        name: 'Example graduate',
        className: 'Grade 12',
        year: 2024,
      })
      const alumnus = data.graduates.roster.find((person) => person.name === 'Example graduate').id
      const userId = staff.graduates.accounts.find((person) => person.email === credentials.email).id
      await post(admin, 'graduates', { action: 'link', userId, alumnus, previous: null })
    }
    const session = await post(officer, 'login', credentials)
    if (roleId === 'principal') {
      assert.equal(session.students.length, school.students.length)
      assert.ok(session.students.every((s) => !s.email))
      assert.equal(session.fees, undefined)
      assert.equal(session.wellbeing, undefined)
    } else assert.equal(session.students.length, 0)
    assert.equal(session.accessControl, undefined)
    await officer.goto('/?view=' + roleId)
    await heading(officer, title)
    await widths(officer)
    if (roleId === 'alumni-member') {
      await button(officer, 'Request a transcript').click()
      await fill(officer, { detail: 'My final exam results' })
      await save(officer, 'Send request')
      await visit(admin, 'graduates', 'Alumni portal')
      await button(admin, 'Review & issue').click()
      await fill(admin, { statement: 'Math 87 / 100' })
      await modal(admin).getByRole('checkbox').check()
      await save(admin, 'Issue transcript')
      await officer.reload()
      await button(officer, 'Open transcript').click()
      await modal(officer).getByText('Math 87 / 100').waitFor()
      const link = await modal(officer).locator('a').getAttribute('href')
      const download = officer.waitForEvent('download')
      await button(modal(officer), 'Download original').click()
      const file = await (await download).path()
      const visitor = await open()
      await visitor.goto(link)
      await visitor.getByText('Valid issuance code').waitFor()
      await widths(visitor)
      await visitor.locator('input[type=file]').setInputFiles(file)
      await visitor.getByText(/Verified. The file matches/).waitFor()
      await visitor
        .locator('input[type=file]')
        .setInputFiles({ name: 'altered.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
      await visitor.getByText(/Mismatch/).waitFor()
      assert.ok(!(await visitor.locator('body').innerText()).includes('Math 87'))
      await button(admin, 'Revoke transcript').click()
      await fill(admin, { reason: 'Reissue requested' })
      await save(admin, 'Revoke')
      await visitor.reload()
      await visitor.getByText(/Revoked on/).waitFor()
      await visitor.close()
    }
    await post(officer, 'logout', {})
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed school isolation, scoped dashboards, password rules, mark approval and mobile layouts of new pages.',
  )
} finally {
  await browser?.close()
  server.close()
}
