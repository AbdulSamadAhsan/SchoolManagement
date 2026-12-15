// Run after npm run build. All credentials and data are temporary.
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
let browser, admin
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  admin = await request.newContext({ baseURL })
  async function save(path, data, method = 'POST') {
    const response = await admin.fetch('/api/' + path, { data, method })
    const result = await response.json()
    assert.ok(response.ok(), path + ' failed: ' + result.error)
    return result
  }
  const school = await save('login', accounts.admin)
  const { id: sessionId, startDate: date } = school.academicSessions.find((s) => s.active)
  const [student, peer] = school.students
  const [teacher, other] = school.teachers
  const exam = {
    sessionId,
    date,
    classId: student.classId,
    subjectId: school.subjects[0].id,
    time: '09:00',
    totalMarks: 100,
  }
  await save('exams', {
    ...exam,
    name: 'Math quiz',
    results: [
      { studentId: student.id, marks: 80 },
      { studentId: peer.id, marks: 0 },
    ],
  })
  await save('exams', {
    ...exam,
    name: 'English quiz',
    subjectId: school.subjects[1].id,
    time: '10:00',
    results: [{ studentId: student.id, marks: 90 }],
  })
  await save('attendance', {
    sessionId,
    date,
    classId: student.classId,
    records: [
      { studentId: student.id, status: 'late' },
      { studentId: peer.id, status: 'absent' },
    ],
  })
  await save('staffattendance', {
    sessionId,
    date,
    records: [
      { teacherId: teacher.id, status: 'present' },
      { teacherId: other.id, status: 'excused' },
    ],
  })
  const fields = { sessionId, month: date.slice(0, 7), baseMinor: 125000 }
  const {
    payroll: [slip],
  } = await save('payroll', { ...fields, teacherId: teacher.id })
  await save('payroll', { ...fields, teacherId: other.id, baseMinor: 99999 })
  await save(
    'payroll/' + slip.id,
    { sessionId, revision: slip.revision, status: 'paid', paidOn: date, reference: 'Private transfer' },
    'PATCH',
  )
  await save('staffattendance', { sessionId, date, records: [{ teacherId: teacher.id, status: 'late' }] })
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  for (const role of ['teacher', 'student']) {
    const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const state = await (await page.request.post('/api/login', { data: accounts[role] })).json()
    assert.equal(state.user.role, role)
    const main = page.getByRole('main')
    const metrics = main.locator('.insight-metrics strong')
    const field = (name) => main.getByLabel(name, { exact: true })
    async function widths() {
      for (const width of [1440, 1024, 680, 390, 320]) {
        await page.setViewportSize({ width, height: 860 })
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'Overflow at ' + width,
        )
      }
    }
    await page.goto('/#progress')
    await metrics.first().waitFor()
    await widths()
    if (role === 'teacher') {
      assert.equal(state.myStaff.slips.length, 1)
      assert.equal(state.myStaff.attendance.length, 1)
      assert.equal(await metrics.nth(0).innerText(), '50%')
      assert.equal(await metrics.nth(1).innerText(), '40%')
      assert.doesNotMatch(await main.innerText(), /English quiz/)
      await field('Class').selectOption(student.classId)
      await field('Student').selectOption(student.id)
      assert.deepEqual(await metrics.allTextContents(), ['100%', '80%', 'B', '80'])
      assert.match(await main.innerText(), /Math quiz/)
      await page.goto('/#mystaff')
      await main.getByRole('heading', { name: 'My attendance' }).waitFor()
      await widths()
      assert.equal(await main.locator('time').count(), 1)
      await main.getByRole('button', { name: /View payslip for/ }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      assert.equal(await dialog.getByText('Mark paid').count(), 0)
      assert.match(await dialog.innerText(), /Private transfer/)
      assert.match(await dialog.innerText(), /1,250.00/)
      assert.match(await dialog.innerText(), /Present\s*1/i)
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      await page.emulateMedia({ media: 'print' })
      assert.ok(await dialog.getByText('Net pay').isVisible())
      assert.ok((await page.pdf({ format: 'A4' })).length > 1000)
    } else {
      assert.equal(state.myStaff, undefined)
      assert.deepEqual(await metrics.allTextContents(), ['100%', '85%', 'B', '170'])
      assert.equal(await field('Student').count(), 0)
      assert.doesNotMatch(await main.innerText(), new RegExp(peer.name))
      await field('Subject').selectOption(school.subjects[1].id)
      assert.deepEqual(await metrics.allTextContents(), ['100%', '90%', 'A', '90'])
      await page.goto('/#mystaff')
      assert.equal(await main.getByRole('heading', { name: 'My payslips' }).count(), 0)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'Passed teacher and student performance filters, scoped records, teacher attendance and printable payslips.',
  )
} finally {
  await browser?.close()
  await admin?.dispose()
  server.close()
}
