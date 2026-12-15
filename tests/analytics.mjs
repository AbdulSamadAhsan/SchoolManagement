// Exercise both analytics reports against a disposable school after the production build.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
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
    viewport: { width: 1400, height: 900 },
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  async function save(path, data, method = 'POST') {
    const res = await page.request.fetch('/api/' + path, { data, method })
    const result = await res.json()
    assert.ok(res.ok(), path + ' failed: ' + result.error)
    return result
  }
  const main = page.getByRole('main')
  const button = (name) => main.getByRole('button', { name, exact: true })
  const field = (name) => main.getByLabel(name, { exact: true })
  const metrics = main.locator('.insight-metrics strong')
  async function summary(values) {
    await metrics.first().waitFor()
    assert.deepEqual(await metrics.allTextContents(), values)
  }
  async function widths() {
    for (const width of [1440, 1024, 910, 670, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Overflow at ' + width,
      )
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  async function exportCSV() {
    const [dl] = await Promise.all([page.waitForEvent('download'), button('Export CSV').click()])
    const csv = await readFile(await dl.path(), 'utf8')
    await dl.delete()
    return csv.split('\r\n')
  }
  const {
    academicSessions: [active],
  } = await save('login', admin)
  const { academicSessions } = await save('academics', {
    name: 'Earlier',
    startDate: '2005-08-01',
    endDate: '2006-07-31',
  })
  const sessionId = academicSessions.find((s) => !s.active).id
  const {
    classes: [{ id: classId }],
  } = await save('classes', { name: 'Cedar' })
  const {
    subjects: [{ id: subjectId }],
  } = await save('subjects', { name: 'Math', classIds: [classId] })
  const {
    students: [{ id: studentId }],
  } = await save('students', { name: '=Sam', classId })
  const { students } = await save('students', { name: 'Brit', classId })
  const other = students.find((s) => s.id !== studentId).id
  const entry = { sessionId, classId, date: '2005-08-13' }
  await save('attendance', {
    ...entry,
    records: [
      { studentId, status: 'late' },
      { studentId: other, status: 'absent' },
    ],
  })
  await save('attendance', { ...entry, date: '2005-09-01', records: [{ studentId, status: 'excused' }] })
  await save('exams', {
    ...entry,
    subjectId,
    name: 'Midterm',
    time: '09:00',
    totalMarks: 80,
    results: [
      { studentId, marks: 65 },
      { studentId: other, marks: 0 },
    ],
  })
  await save('exams', {
    ...entry,
    subjectId,
    name: 'Quiz',
    time: '10:00',
    totalMarks: 20,
    results: [{ studentId, marks: 20 }],
  })
  const {
    fees: [{ id: feeId }],
  } = await save('fees', { sessionId, studentId, name: 'Tuition', dueDate: entry.date, amountMinor: 25000 })
  await save('adjustments', {
    sessionId,
    feeId,
    date: entry.date,
    type: 'discount',
    reason: 'Sibling',
    amountMinor: 5000,
  })
  const payment = { sessionId, feeId, date: active.startDate, amountMinor: 10000 }
  const receipt = await save('payments', payment)
  await save('payments/' + receipt.fees[0].payments[0].id, { sessionId, voided: true }, 'PATCH')
  await save('payments', payment)
  await save('transactions', {
    sessionId,
    type: 'expense',
    category: 'Books',
    date: entry.date,
    amountMinor: 2500,
    name: 'Textbooks',
  })
  await save('students/' + other, { classId: null }, 'PATCH')
  await page.goto('/#analytics')
  await main.getByText('No matching records', { exact: true }).waitFor()
  assert.ok(await button('Export CSV').isDisabled())
  await field('Academic session').selectOption(sessionId)
  await summary(['50%', '47.22%', '50%', '100.00'])
  await widths()
  assert.equal(await field('Monthly trends').locator('tbody tr').count(), 2)
  await field('Student filter').selectOption('marks')
  await summary(['0%', '0%', '—', '0.00'])
  await field('Student filter').selectOption('overdue')
  await summary(['100%', '85%', '50%', '100.00'])
  const records = await exportCSV()
  assert.equal(records.length, 2)
  assert.match(records[1], /"'=Sam".*,100,85,100,85,"B",200,100,100,100$/)
  await field('Student filter').selectOption('all')
  await field('Current class').selectOption('none')
  await summary(['0%', '0%', '—', '0.00'])
  await field('Current class').selectOption(classId)
  await summary(['100%', '85%', '50%', '100.00'])
  await page.emulateMedia({ media: 'print' })
  assert.equal(await page.getByRole('navigation').count(), 0)
  assert.ok(await main.locator('.insight-print').isVisible())
  assert.ok((await page.pdf({ preferCSSPageSize: true })).length > 1000)
  await page.emulateMedia({ media: 'screen' })
  await button('Cash flow').click()
  await summary(['100.00', '25.00', '75.00', '75%'])
  await widths()
  await field('Transaction source').selectOption('Fees')
  await summary(['100.00', '0.00', '100.00', '100%'])
  await field('Transaction source').selectOption('')
  await field('Transaction category').selectOption('Books')
  await summary(['0.00', '25.00', '-25.00', '—'])
  assert.match((await exportCSV())[1], /"Books",1,0,25,-25$/)
  await field('Academic session').selectOption(active.id)
  await main.getByText('No matching records', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed session analytics, weighted grades, attendance, fee adjustments, transfers, cash flow, CSV and print checks.',
  )
} finally {
  await browser?.close()
  server.close()
}
