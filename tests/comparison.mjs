import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
const parent = { email: 'parent@example.test', password: randomBytes(3).toString('hex') }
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
    viewport: { width: 1366, height: 850 },
  })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  async function save(path, data) {
    const response = await page.request.post('/api/' + path, { data })
    const result = await response.json()
    assert.ok(response.ok(), path + ' ' + result.error)
    return result
  }
  const [session] = (await save('login', admin)).academicSessions
  const old = { startDate: '2010-01-01', endDate: '2010-12-31', name: 'Last year' }
  await save('academics', old)
  await save('classes', { name: 'Grade 5' })
  const classId = 'CLS-001',
    subjectId = 'SUB-001',
    studentId = 'STU-001'
  await save('subjects', { name: 'Math', classIds: [classId] })
  for (const name of ['Lee', 'Jo', 'Other child']) await save('students', { name, classId })
  await save('parents', { ...parent, name: 'Parent', studentIds: [studentId, 'STU-002'] })
  const current = { sessionId: session.id, date: session.startDate, classId, subjectId }
  const previous = { ...current, sessionId: 'ACY-002', date: old.startDate }
  await save('exams', {
    ...previous,
    name: 'Quiz 1',
    time: '09:00',
    totalMarks: 10,
    results: [{ studentId, marks: 2 }],
  })
  await save('exams', {
    ...current,
    name: 'Zero mark',
    time: '09:00',
    totalMarks: 10,
    results: [{ studentId, marks: 0 }],
  })
  await save('exams', {
    ...current,
    name: 'Quiz 2',
    time: '10:00',
    totalMarks: 40,
    results: [
      { studentId, marks: 25 },
      { studentId: 'STU-003', marks: 39 },
    ],
  })
  await save('exams', { ...current, name: 'Pending', time: '11:00', totalMarks: 50 })
  for (const [date, status] of [
    [old.startDate, 'late'],
    ['2010-01-02', 'absent'],
    ['2010-01-03', 'excused'],
  ])
    await save('attendance', { ...previous, date, records: [{ studentId, status }] })
  await save('attendance', { ...current, records: [{ studentId, status: 'present' }] })
  await save('login', parent)
  await page.goto('/#comparison')
  const main = page.getByRole('main')
  const table = main.getByRole('table', { name: 'Marks by subject' })
  await table.waitFor()
  assert.equal(await main.getByLabel('First session').inputValue(), 'ACY-002')
  assert.equal(await main.getByLabel('Second session').inputValue(), session.id)
  assert.match(await table.innerText(), /20%/)
  assert.match(await table.innerText(), /50%/)
  assert.match(await table.innerText(), /25 \/ 50/)
  assert.match(await table.innerText(), /\+30 pts/)
  assert.doesNotMatch(await main.innerText(), /Other child|39 \/ 40/)
  const attendance = main.getByRole('article', { name: 'Attendance' })
  assert.match(await attendance.innerText(), /1 of 2 days/)
  assert.match(await attendance.innerText(), /\+50 pts/)
  await main.getByRole('button', { name: 'Swap sessions' }).click()
  assert.match(await table.innerText(), /-30 pts/)
  await page.setViewportSize({ width: 340, height: 760 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await main.getByLabel('Child', { exact: true }).selectOption('STU-002')
  await main.getByText('No graded exams for these sessions').waitFor()
  assert.equal(await table.count(), 0)
  assert.doesNotMatch(await main.innerText(), /25 \/ 50/)
  assert.deepEqual(errors, [])
  console.log(
    'Performance comparison passed weighted scores, pending marks, attendance, sibling isolation and mobile checks.',
  )
} finally {
  await browser?.close()
  server.close()
}
