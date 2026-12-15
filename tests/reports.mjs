// Run after npm run build. The server only uses this in-memory school and generated account.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@reports.example', password: randomBytes(3).toString('hex') }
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
    viewport: { width: 1440, height: 960 },
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  async function save(path, data, method = 'POST') {
    const response = await page.request.fetch('/api/' + path, { method, data })
    const result = await response.json()
    assert.ok(response.ok(), path + ' failed: ' + result.error)
    return result
  }
  const {
    academicSessions: [year],
  } = await save('login', admin)
  const {
    classes: [{ id: classId }],
  } = await save('classes', { name: 'Grade 1' })
  const {
    subjects: [{ id: math }],
  } = await save('subjects', { name: 'Math', classIds: [classId] })
  const { subjects } = await save('subjects', { name: 'Science', classIds: [classId] })
  const science = subjects.find((s) => s.id !== math).id
  const {
    students: [{ id: studentId }],
  } = await save('students', { name: 'Alex', classId })
  const { students } = await save('students', { name: 'Chris', classId })
  const other = students.find((s) => s.id !== studentId).id
  const { students: roster } = await save('students', { name: 'Sam', classId })
  const pending = roster.find((s) => s.name === 'Sam').id
  const entry = { classId, sessionId: year.id, date: year.startDate }
  await save('attendance', { ...entry, records: [{ studentId, status: 'present' }] })
  await save('exams', {
    ...entry,
    name: 'Midterm',
    subjectId: math,
    time: '09:00',
    totalMarks: 80,
    results: [
      { studentId, marks: 65 },
      { studentId: other, marks: 0 },
    ],
  })
  await save('exams', {
    ...entry,
    name: 'Quiz',
    subjectId: science,
    time: '10:00',
    totalMarks: 20,
    results: [{ studentId, marks: 20 }],
  })
  await save('exams', { ...entry, name: 'Final', subjectId: math, time: '11:00', totalMarks: 100 })

  const button = (name) => page.getByRole('button', { name, exact: true })
  const student = page.getByLabel('Student', { exact: true })
  const cards = page.locator('.report-card')
  const totals = () => cards.locator('tfoot td').allTextContents()
  async function generate(person) {
    await student.selectOption(person)
    await button('Generate report').click()
    await cards.first().waitFor()
    await button('Print / Save as PDF').waitFor()
  }
  await page.goto('/#reports')
  await generate(studentId)
  assert.deepEqual(await totals(), ['Total', '85 / 100', '85%', 'B'])
  assert.deepEqual(await cards.locator('tbody tr:first-child td:not(:first-child)').allTextContents(), [
    '65 / 80',
    '81.25%',
    'B',
  ])
  assert.match(await cards.innerText(), /Interim report/)
  assert.match(await cards.innerText(), /Final · Ungraded/)
  assert.match(await cards.innerText(), /Present 1/i)
  await button('Grading scale').click()
  await page.getByLabel('Minimum 1', { exact: true }).fill('85')
  await button('Save scale').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(await totals(), ['Total', '85 / 100', '85%', 'A'])
  await page.reload()
  await generate(studentId)
  assert.equal((await totals()).at(-1), 'A')
  await button('Grading scale').click()
  await button('Restore defaults').click()
  await button('Save scale').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal((await totals()).at(-1), 'B')

  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 860 })
    assert.ok(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= width,
      'Report overflow at ' + width,
    )
  }
  await generate(pending)
  assert.deepEqual(await totals(), ['Total', '—', '—', '—'])
  assert.match(await cards.innerText(), /Pending/)
  await generate(other)
  assert.deepEqual(await totals(), ['Total', '0 / 80', '0%', 'F'])

  await save('students/' + other, { classId: null }, 'PATCH')
  await page.reload()
  await generate('all')
  assert.equal(await cards.count(), 2)
  assert.match(await cards.last().innerText(), /Former class/)
  assert.match(await cards.last().innerText(), /0 \/ 80/)
  assert.doesNotMatch(await cards.last().innerText(), /Ungraded/)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await page.getByRole('navigation').count(), 0)
  assert.equal(await page.locator('.report-tools').isVisible(), false)
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
  assert.equal(pdf.match(/\/Type \/Page\b/g)?.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'Verified weighted grades, ungraded and zero scores, scale changes, attendance, transfers, phone layouts and batch printing.',
  )
} finally {
  await browser?.close()
  server.close()
}
