import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
const parent = { name: 'Parent Lee', email: 'parent@example.test', password: randomBytes(3).toString('hex') }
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
    viewport: { width: 1400, height: 850 },
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  async function add(path, data) {
    const response = await page.request.post('/api/' + path, { data })
    const result = await response.json()
    assert.ok(response.ok(), result.error)
    return result
  }
  const main = page.getByRole('main')
  const button = (name) => main.getByRole('button', { name, exact: true })
  const child = main.getByLabel('Child', { exact: true })
  const year = main.getByLabel('Academic session', { exact: true })
  const mobile = async () => {
    await page.setViewportSize({ width: 340, height: 790 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  async function printText() {
    const bytes = await page.pdf({ preferCSSPageSize: true })
    const text = execFileSync('pdftotext', ['-', '-'], { input: bytes }).toString().replace(/\s+/g, ' ')
    assert.match(text, /Taylor Lee/)
    assert.doesNotMatch(text, /Dashboard|Results & report cards|Jordan Lee|Other Student/)
    return text
  }
  const [session] = (await add('login', admin)).academicSessions
  await add('classes', { name: 'Grade 1' })
  await add('subjects', { name: 'Math', classIds: ['CLS-001'] })
  for (const name of ['Taylor Lee', 'Jordan Lee', 'Other Student'])
    await add('students', { name, classId: 'CLS-001' })
  const studentId = 'STU-001'
  const sibling = 'STU-002'
  await add('parents', { ...parent, studentIds: [studentId, sibling] })
  await add('academics', { name: 'Past year', startDate: '2021-01-01', endDate: '2021-12-31' })
  const details = { sessionId: session.id, date: session.startDate, classId: 'CLS-001', subjectId: 'SUB-001' }
  await add('attendance', {
    ...details,
    records: [
      { studentId, status: 'late' },
      { studentId: sibling, status: 'absent' },
    ],
  })
  await add('exams', {
    ...details,
    name: 'Math quiz',
    time: '08:30',
    totalMarks: 50,
    results: [
      { studentId, marks: 29 },
      { studentId: sibling, marks: 45 },
    ],
  })
  await add('periods', { ...details, day: 1, startTime: '10:00', endTime: '11:00' })
  await add('fees', {
    studentId,
    name: 'Past tuition',
    amountMinor: 15000,
    dueDate: '2021-11-01',
    sessionId: 'ACY-002',
  })
  await add('payments', {
    feeId: 'FEE-001',
    sessionId: 'ACY-002',
    amountMinor: 5000,
    date: '2021-11-01',
    reference: 'Receipt example',
  })
  await add('online', {
    action: 'configure',
    revision: 0,
    currency: 'USD',
    card: false,
    transfer: true,
    instructions: 'Example transfer',
  })
  await add('vehicles', { name: 'Bus A', plate: 'BUS-1', phone: '555-1234', driver: 'Robin', capacity: 10 })
  await add('routes', {
    name: 'North route',
    vehicleId: 'VEH-001',
    stops: [{ name: 'North gate', pickup: '08:10', dropoff: '16:00' }],
  })
  await add('riders', { studentId, stopId: 'STP-001', routeId: 'RTE-001' })
  await add('login', parent)
  assert.equal((await page.request.get('/api/family/STU-003')).status(), 403)
  assert.equal((await page.request.get('/api/family/STU-003/ACY-002')).status(), 403)
  await page.goto('/#family')
  await main.getByRole('table').getByText('Late', { exact: true }).waitFor()
  await child.selectOption(sibling)
  await main.getByRole('table').getByText('Absent', { exact: true }).waitFor()
  await button('Results & report cards').click()
  const card = main.locator('.report-card')
  await card.getByText('Jordan Lee').waitFor()
  assert.match(await card.innerText(), /45 \/ 50/)
  await child.selectOption(studentId)
  await card.getByText('Taylor Lee').waitFor()
  assert.match(await card.innerText(), /29 \/ 50/)
  assert.doesNotMatch(await card.innerText(), /45 \/ 50/)
  await mobile()
  assert.match(await printText(), /Math quiz/)
  await button('Timetable').click()
  await main.getByLabel('Class timetable').waitFor()
  await mobile()
  await button('Transport').click()
  await main.getByText('North gate').waitFor()
  await mobile()
  await button('Fees & receipts').click()
  await main.getByText('No charges for this session').waitFor()
  await year.selectOption('ACY-002')
  await main.getByText('Past tuition').waitFor()
  await mobile()
  await main.getByRole('button', { name: /Receipts 1/ }).click()
  await button('View receipt PAY-001').click()
  await main.locator('.receipt-sheet').waitFor()
  assert.match(await printText(), /Receipt example/)
  await button('Fees & receipts').waitFor()
  await page.reload()
  await button('Fees & receipts').click()
  await year.selectOption('ACY-002')
  await button('Pay fees online').click()
  await page.waitForURL('**/#online')
  assert.deepEqual(errors, [])
  console.log(
    'Family records, sibling isolation, session fees, PDFs, timetable, transport and mobile passed.',
  )
} finally {
  await browser?.close()
  server.close()
}
