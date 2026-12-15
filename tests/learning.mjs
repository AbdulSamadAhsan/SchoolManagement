// Run after npm run build. This uses a temporary school with random sign-in details.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium, request } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser, adminContext
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  adminContext = await request.newContext({ baseURL })
  async function admin(path, data, method = 'POST') {
    const res = await adminContext.fetch('/api/' + path, { method, data })
    assert.ok(res.ok(), path + ' returned ' + res.status())
    return res.json()
  }
  const school = await admin('login', accounts.admin)
  const session = school.academicSessions.find((s) => s.active)
  const sessionId = session.id
  const { academicSessions } = await admin('academics', {
    name: 'Earlier year',
    startDate: '2017-08-01',
    endDate: '2018-07-31',
  })
  const earlier = academicSessions.find((s) => !s.active)
  const student = school.students.find((s) => s.email === accounts.student.email)
  const studentId = student.id
  const classId = student.classId
  const classmate = school.students.find((s) => s.classId === classId && s.id !== studentId)
  const otherClass = school.classes.find((c) => c.id !== classId)
  await admin('attendance', {
    sessionId: earlier.id,
    classId,
    date: earlier.startDate,
    records: [{ studentId, status: 'excused' }],
  })
  const day = (n) => session.startDate.slice(0, 8) + String(n).padStart(2, '0')
  for (let i = 1; i <= 13; i++) {
    await admin('attendance', {
      sessionId,
      classId,
      date: day(i),
      records: [
        { studentId, status: i === 1 ? 'late' : i === 2 ? 'absent' : 'present' },
        { studentId: classmate.id, status: 'excused' },
      ],
    })
  }
  const [math, english] = school.subjects
  const lesson = {
    sessionId,
    classId,
    subjectId: math.id,
    day: 1,
    startTime: '08:30',
    endTime: '09:15',
    room: 'Maple Hall',
  }
  await admin('periods', lesson)
  await admin('periods', { ...lesson, subjectId: english.id, day: 3, room: 'Oak Hall' })
  await admin('periods', { ...lesson, classId: otherClass.id, day: 3, room: 'Another class' })
  await admin('periods', { ...lesson, sessionId: earlier.id, room: 'Another year' })
  const { vehicles } = await admin('vehicles', {
    name: 'Bus two',
    plate: 'BC-111',
    capacity: 32,
    driver: 'Morgan Lee',
    phone: '555-0102',
  })
  const { routes } = await admin('routes', {
    name: 'South line',
    vehicleId: vehicles[0].id,
    stops: [{ name: 'Elm Park', pickup: '07:35', dropoff: '15:55' }, { name: 'Other stop' }],
  })
  const route = routes[0]
  await admin('riders', { studentId, routeId: route.id, stopId: route.stops[0].id })
  await admin('riders', { studentId: classmate.id, routeId: route.id, stopId: route.stops[1].id })

  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 820 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const main = page.getByRole('main')
  const records = main.locator('tbody tr')
  const year = main.getByLabel('Academic session', { exact: true })
  async function navigate(name) {
    if (await button('Open menu').isVisible()) await button('Open menu').click()
    await button(name, page.getByRole('navigation')).click()
  }
  async function checkWidth() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const login = await page.request.post('/api/login', { data: accounts.student })
  assert.ok(login.ok())
  const { learning } = await login.json()
  assert.ok(learning.attendance.every((r) => r.studentId === studentId))
  assert.equal(learning.periods.length, 2)
  assert.ok(!JSON.stringify(learning.transport).includes('Other stop'))
  await page.goto('/')
  await navigate('Attendance history')
  await main.getByText('13 days').waitFor()
  assert.equal(await records.count(), 12)
  await button('Next page').click()
  assert.equal(await records.count(), 1)
  await main.getByRole('combobox', { name: 'Status', exact: true }).selectOption('absent')
  assert.equal(await records.count(), 1)
  assert.match(await records.first().innerText(), /Absent/)
  await main.getByLabel('From', { exact: true }).fill(day(3))
  await main.getByText('No matching attendance').waitFor()
  await button('Clear filters').click()
  await page.setViewportSize({ width: 320, height: 690 })
  await main.getByLabel('To', { exact: true }).fill(day(3))
  await checkWidth()
  assert.equal(await records.count(), 3)
  await year.selectOption(earlier.id)
  await records.getByText('Excused', { exact: true }).waitFor()
  assert.equal(await records.count(), 1)
  await checkWidth()
  assert.equal(await button('Save attendance').count(), 0)

  await navigate('My timetable')
  await main.getByText('Maple Hall').waitFor()
  await main.getByText('Oak Hall').waitFor()
  assert.doesNotMatch(await main.innerText(), /Another class|Another year/)
  assert.equal(await main.getByRole('button', { name: /Add period|Edit period/ }).count(), 0)
  await main.getByLabel('Subject', { exact: true }).selectOption(english.id)
  assert.equal(await main.getByText('Maple Hall').count(), 0)
  await checkWidth()
  await navigate('My transport')
  for (const value of ['South line', 'Elm Park', '7:35 AM', '3:55 PM', 'Bus two', 'BC-111', 'Morgan Lee']) {
    await main.getByText(value, { exact: true }).waitFor()
  }
  const details = await main.innerText()
  assert.ok(
    !details.includes('555-0102') && !details.includes(classmate.name) && !details.includes('Other stop'),
  )
  await checkWidth()

  await admin('riders/' + studentId, {}, 'DELETE')
  await admin('students/' + studentId, { classId: null }, 'PATCH')
  await page.reload()
  await main.getByText('No transport assigned').waitFor()
  await navigate('My timetable')
  await main.getByText('No current class').waitFor()
  await navigate('Attendance history')
  await main.getByText('13 days').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed private student attendance, date and status filters, session history, timetable, transport and mobile checks.',
  )
} finally {
  await adminContext?.dispose()
  await browser?.close()
  server.close()
}
