// A temporary school for read-only role checks. Printed PDFs stay in memory.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const password = randomBytes(3).toString('hex')
const login = (role) => ({ email: role + '@example.test', password })
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin: login('admin') })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const admin = await browser.newPage({ baseURL })
  const add = async (path, data) => {
    const response = await admin.request.post('/api/' + path, { data })
    assert.ok(response.ok(), path + ' failed with ' + response.status())
    return response.json()
  }
  const session = (await add('login', login('admin'))).academicSessions[0]
  await add('students', { name: 'Alex Student', ...login('student') })
  await add('students', { name: 'Drew Student' })
  await add('students', { name: 'Other student' })
  await add('teachers', { name: 'Casey Teacher', ...login('teacher') })
  await add('parents', { name: 'Sam Parent', studentIds: ['STU-001', 'STU-002'], ...login('parent') })
  await add('rooms', { name: 'East', building: 'Rose Hall', capacity: 2 })
  await add('stays', { studentId: 'STU-001', roomId: 'ROM-001', bed: 1 })
  await add('events', {
    name: 'School holiday',
    type: 'holiday',
    sessionId: session.id,
    startDate: session.endDate,
  })
  await add('books', { name: 'Collected poems', copies: 3 })
  for (const borrowerId of ['TCH-001', 'STU-001', 'STU-003']) {
    await add('loans', {
      bookId: 'BOK-001',
      borrowerId,
      issuedDate: '2020-01-02',
      dueDate: '2020-01-08',
    })
  }
  await add('certificates', {
    recipientId: 'STU-001',
    title: 'Art prize',
    statement: 'In recognition of creativity.',
    signatory: 'Principal',
  })
  const errors = []
  for (const role of ['student', 'teacher', 'parent']) {
    const page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 960 } })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    const response = await page.request.post('/api/login', { data: login(role) })
    assert.ok(response.ok())
    const data = await response.json()
    assert.equal(data.services.loans.length, 1)
    assert.equal(data.services.loans[0].borrowerId, role === 'teacher' ? 'TCH-001' : 'STU-001')
    assert.ok(!JSON.stringify(data.services).includes('STU-003'))
    for (const path of [
      'loans',
      'rooms',
      'events',
      'visitors',
      'applicants',
      'stays',
      'vacancies',
      'certificates',
    ]) {
      assert.equal((await page.request.post('/api/' + path, { data: {} })).status(), 403)
    }
    await page.goto('/#services')
    const content = page.locator('.service-page')
    const button = (name) => content.getByRole('button', { name, exact: true })
    async function mobile(width = 360) {
      await page.setViewportSize({ width, height: 840 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
    await content.getByLabel('Show calendar entries').selectOption('session')
    await content.getByRole('article', { name: 'School holiday' }).waitFor()
    assert.equal(await button('Add event').count(), 0)
    await mobile()
    await button('Library').click()
    await content.getByText('Collected poems').waitFor()
    await content.getByLabel('Library view').selectOption('Catalog')
    await content.getByText('On loan', { exact: true }).waitFor()
    await mobile(320)
    if (role === 'teacher') assert.equal(await button('Hostel').count(), 0)
    else {
      await button('Hostel').click()
      await content.getByText('East · Bed 1').waitFor()
      if (role === 'parent') {
        const child = content.getByLabel('Child')
        await child.selectOption('STU-002')
        await content.getByText('No hostel room assigned').waitFor()
        await child.selectOption('STU-001')
      }
    }
    await button('ID card').click()
    const card = content.getByRole('article')
    await card.waitFor()
    assert.ok((await card.innerText()).includes(role === 'teacher' ? 'TCH-001' : 'STU-001'))
    await mobile(390)
    await page.emulateMedia({ media: 'print' })
    assert.equal(await card.count(), 1)
    assert.equal(await button('Print / Save PDF').count(), 0)
    const pdf = await page.pdf({ format: 'A4' })
    assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 1)
    await page.emulateMedia({ media: 'screen' })
    await button('Certificates').click()
    if (role === 'teacher') {
      await content.getByText('No certificates issued').waitFor()
    } else {
      await content.getByRole('region', { name: 'Certificate preview' }).getByText('Art prize').waitFor()
      assert.equal(await button('Revoke certificate').count(), 0)
      await mobile()
      await page.emulateMedia({ media: 'print' })
      assert.equal(await content.getByRole('heading', { name: 'School services' }).count(), 0)
      await page.emulateMedia({ media: 'screen' })
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'School services passed for students, teachers and linked parents, including printing and mobile layouts.',
  )
} finally {
  await browser?.close()
  server.close()
}
