// Run after npm run build. All records live in one disposable in-memory school.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
const student = { name: 'Taylor Lee', email: 'taylor@example.test', password: randomBytes(3).toString('hex') }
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
    viewport: { width: 1366, height: 810 },
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const card = main.locator('.report-card')
  const totals = () => card.locator('tfoot td').allTextContents()
  const print = main.getByRole('button', { name: 'Print / Save as PDF', exact: true })
  const year = main.getByLabel('Academic session', { exact: true })
  const group = main.getByLabel('Class', { exact: true })
  async function save(path, data, method = 'POST') {
    const response = await page.request.fetch('/api/' + path, { method, data })
    const result = await response.json()
    assert.ok(response.ok(), path + ' failed: ' + result.error)
    return result
  }

  const [active] = (await save('login', admin)).academicSessions
  const { academicSessions } = await save('academics', {
    name: 'Past session',
    startDate: '2010-01-01',
    endDate: '2010-12-31',
  })
  const past = academicSessions.find((s) => !s.active)
  const [former] = (await save('classes', { name: 'Grade 1' })).classes
  const current = (await save('classes', { name: 'Grade 2' })).classes.find((c) => c.id !== former.id)
  const [art] = (await save('subjects', { name: 'Art', classIds: [former.id] })).subjects
  const math = (await save('subjects', { name: 'Math', classIds: [current.id] })).subjects.find(
    (s) => s.id !== art.id,
  )
  const [pupil] = (await save('students', { ...student, classId: former.id })).students
  const studentId = pupil.id
  const firstClass = { subjectId: art.id, classId: former.id, totalMarks: 100, time: '09:00' }
  await save('exams', {
    ...firstClass,
    sessionId: past.id,
    date: past.endDate,
    name: 'Portfolio',
    results: [{ studentId, marks: 85 }],
  })
  await save('grading', {
    sessionId: past.id,
    bands: [
      { grade: 'Pass', min: 50 },
      { grade: 'Retry', min: 0 },
    ],
  })
  await save('exams', {
    ...firstClass,
    sessionId: active.id,
    date: active.startDate,
    name: 'Sketch',
    results: [{ studentId, marks: 0 }],
  })
  await save('students/' + studentId, { classId: current.id }, 'PATCH')
  const { students } = await save('students', { name: 'Other Student', classId: current.id })
  const other = students.find((s) => s.id !== studentId)
  const entry = { sessionId: active.id, classId: current.id, date: active.startDate }
  await save('attendance', {
    ...entry,
    records: [
      { studentId, status: 'late' },
      { studentId: other.id, status: 'absent' },
    ],
  })
  const exam = { ...entry, subjectId: math.id, totalMarks: 75 }
  const saved = await save('exams', {
    ...exam,
    time: '09:00',
    name: 'Midterm',
    results: [
      { studentId, marks: 67.5 },
      { studentId: other.id, marks: 45 },
    ],
  })
  await save('exams', { ...exam, name: 'Final', time: '10:00' })

  const profile = await save('login', student)
  assert.ok(profile.learning.exams.every((e) => e.results.every((r) => r.studentId === studentId)))
  const midterm = saved.exams.find((e) => e.name === 'Midterm')
  const edit = await page.request.patch('/api/marks/' + midterm.id, {
    data: { results: [{ studentId, marks: 74 }] },
  })
  assert.equal(edit.status(), 403)
  await page.goto('/#results')
  await print.waitFor()
  assert.equal(await year.inputValue(), active.id)
  assert.equal(await group.inputValue(), current.id)
  assert.equal(await main.getByLabel('Student', { exact: true }).count(), 0)
  assert.equal(await main.getByText('Grading scale', { exact: true }).count(), 0)
  assert.deepEqual(await totals(), ['Total', '67.5 / 75', '90%', 'A'])
  assert.match(await card.innerText(), /Final · Ungraded/)
  assert.match(await card.innerText(), /Late 1/i)
  assert.match(await card.innerText(), /Absent 0/i)
  assert.doesNotMatch(await card.innerText(), /Other Student|45 \/ 75|Portfolio|Sketch/)
  for (const width of [1366, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= width)
  }
  await group.selectOption(former.id)
  assert.deepEqual(await totals(), ['Total', '0 / 100', '0%', 'F'])
  assert.match(await card.innerText(), /Former class/)
  assert.match(await card.innerText(), /Sketch/)
  await year.selectOption(past.id)
  await card.getByText(/Portfolio/).waitFor()
  assert.deepEqual(await totals(), ['Total', '85 / 100', '85%', 'Pass'])
  await page.evaluate(() => {
    window.print = () => {
      window.printRequested = true
    }
  })
  await print.click()
  assert.ok(await page.evaluate(() => window.printRequested))
  const pdf = await page.pdf({ preferCSSPageSize: true })
  const text = execFileSync('pdftotext', ['-', '-'], { input: pdf }).toString().replace(/\s+/g, ' ')
  for (const value of ['Taylor Lee', 'Grade 1', 'Past session', 'Portfolio', 'Art', 'Pass']) {
    assert.ok(text.includes(value), value + ' missing from student report')
  }
  assert.doesNotMatch(text, /Dashboard|Save as PDF|Results & report cards|Midterm|Sketch|Other Student/)
  assert.deepEqual(errors, [])
  console.log('Passed student grades, pending exams, class transfers, session selection and PDF checks.')
} finally {
  await browser?.close()
  server.close()
}
