// Run after npm run build. No live accounts or records are used.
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
  async function admin(path = 'state', data, method = data ? 'POST' : 'GET') {
    const res = await adminContext.fetch('/api/' + path, { method, data })
    assert.ok(res.ok(), path + ' returned ' + res.status())
    return res.json()
  }
  const school = await admin('login', accounts.admin)
  const session = school.academicSessions.find((s) => s.active)
  const sessionId = session.id,
    date = session.startDate
  const [group, otherGroup] = school.classes
  const classId = group.id
  const student = school.students.find((s) => s.classId === classId)
  const moved = school.students.find((s) => s.classId === otherGroup.id)
  const [math, english, science] = school.subjects
  const exam = {
    sessionId,
    classId,
    subjectId: math.id,
    name: 'Midterm',
    date,
    time: '09:00',
    totalMarks: 50,
  }
  const { exams } = await admin('exams', exam)
  await admin('exams', { ...exam, subjectId: english.id, name: 'Other assessment', time: '11:00' })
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
  await admin('periods', {
    ...lesson,
    classId: otherGroup.id,
    subjectId: science.id,
    day: 3,
    room: 'Science lab',
  })
  await admin('periods', { ...lesson, subjectId: english.id, day: 4, room: 'Other room' })
  await admin('attendance', {
    sessionId,
    date,
    classId: otherGroup.id,
    records: [{ studentId: moved.id, status: 'late' }],
  })
  await admin('students/' + moved.id, { classId }, 'PATCH')

  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 820 } })
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const roster = main.getByLabel('Class', { exact: true })
  async function navigate(name) {
    if (await button('Open menu').isVisible()) await button('Open menu').click()
    await button(name, page.getByRole('navigation')).click()
  }
  async function checkWidth() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible())
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  assert.ok((await page.request.post('/api/login', { data: accounts.student })).ok())
  const applied = await page.request.post('/api/leave', {
    data: { type: 'sick', reason: 'Private leave reason', startDate: date, endDate: date },
  })
  assert.ok(applied.ok())
  const [leave] = (await applied.json()).leaveRequests
  assert.equal(leave.studentId, student.id)
  await admin('leave/' + leave.id, { status: 'approved' }, 'PATCH')
  const login = await page.request.post('/api/login', { data: accounts.teacher })
  assert.ok(login.ok())
  const { teaching, user } = await login.json()
  assert.equal(teaching.exams.length, 1)
  assert.equal(teaching.periods.length, 2)
  assert.ok(teaching.students.every((s) => !('email' in s)))
  await page.goto('/')
  await navigate('Student attendance')
  await roster.selectOption(classId)
  await main.getByLabel('Attendance date').fill(date)
  await main.getByText('Already recorded in another class').waitFor()
  assert.equal(await button('Absent for ' + moved.name).count(), 0)
  await button('Mark all present').click()
  assert.ok(!(await main.innerText()).includes('Private leave reason'))
  assert.equal(await button('Present for ' + student.name).getAttribute('aria-pressed'), 'false')
  await button('Mark excused (1)').click()
  assert.equal(await button('Excused for ' + student.name).getAttribute('aria-pressed'), 'true')
  const absent = button('Absent for ' + student.name)
  await absent.click()
  await button('Save attendance').click()
  await button('Discard changes').waitFor({ state: 'hidden' })
  const records = (await admin()).attendance
  assert.equal(records.find((r) => r.studentId === student.id).status, 'absent')
  assert.equal(records.find((r) => r.studentId === moved.id).status, 'late')
  await page.reload()
  await roster.selectOption(classId)
  await button('History').click()
  await button('Open attendance for ' + date).click()
  assert.equal(await absent.getAttribute('aria-pressed'), 'true')
  await page.setViewportSize({ width: 360, height: 760 })
  await checkWidth()

  await navigate('Exam marks')
  await button('Enter marks').waitFor()
  await checkWidth()
  assert.equal(await button('Add exam').count(), 0)
  assert.equal(await button('Actions for ' + exam.name).count(), 0)
  assert.doesNotMatch(await main.innerText(), /Other assessment/)
  await button('Enter marks').click()
  const score = dialog.getByLabel('Marks for ' + student.name)
  const save = button('Save marks', dialog)
  await score.fill('51')
  assert.ok(await save.isDisabled())
  await score.fill('0')
  await checkWidth()
  await save.click()
  await dialog.waitFor({ state: 'hidden' })
  const marks = async () => (await admin()).exams.find((e) => e.id === exams[0].id).results
  assert.deepEqual(await marks(), [{ studentId: student.id, marks: 0 }])
  await page.reload()
  await button('Edit marks').click()
  assert.equal(await score.inputValue(), '0')
  await score.fill('43.5')
  await save.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await marks(), [{ studentId: student.id, marks: 43.5 }])

  await navigate('My timetable')
  await main.getByText('Maple Hall').waitFor()
  await main.getByText('Science lab').waitFor()
  assert.equal(await main.getByText('Other room').count(), 0)
  assert.equal(await main.getByRole('button', { name: /Add period|Edit period/ }).count(), 0)
  await checkWidth()
  await main.getByLabel('Subject', { exact: true }).selectOption(science.id)
  assert.equal(await main.getByText('Maple Hall').count(), 0)
  await roster.selectOption(classId)
  await main.getByText('Maple Hall').waitFor()
  assert.equal(await main.getByText('Science lab').count(), 0)

  // Prepare a specific lesson while connected. Offline copies must never
  // replace the daily register, preempt a second editor or bypass review.
  const passphrase = randomBytes(12).toString('hex')
  async function keep(first = false) {
    await button('Keep offline').click()
    await page.getByLabel('Teacher offline passphrase').fill(passphrase)
    if (first) await page.getByLabel('Repeat offline passphrase').fill(passphrase)
    await button('Save encrypted copy').click()
    await button('Save encrypted copy').waitFor({ state: 'hidden' })
    await button('Open drafts').waitFor()
  }
  async function unlock(title) {
    await button('Open drafts').click()
    await page.getByLabel('Teacher offline passphrase').fill(passphrase)
    await button('Unlock drafts').click()
    await page.locator('button.td-entry').filter({ hasText: title }).click()
    await checkWidth()
  }
  await navigate('Student attendance')
  await roster.selectOption(classId)
  const monday = new Date(date + 'T12:00Z')
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7))
  const lessonDate = monday.toISOString().slice(0, 10)
  await main.getByLabel('Attendance date').fill(lessonDate)
  await button('Periods').click()
  await button('Present for ' + student.name).click()
  await checkWidth()
  await keep(true)
  assert.equal((await admin()).periodAttendance.length, 0)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.context().setOffline(true)
  await page.reload()
  await button('Open drafts').click()
  await page.getByLabel('Teacher offline passphrase').fill('this-is-a-wrong-password')
  await button('Unlock drafts').click()
  await page.getByText(/Check the offline passphrase/).waitFor()
  assert.ok(!(await page.locator('body').innerText()).includes(student.name))
  await page.getByLabel('Teacher offline passphrase').fill(passphrase)
  await button('Unlock drafts').click()
  await page.locator('button.td-entry').filter({ hasText: math.name }).click()
  await page.getByLabel('Offline attendance for ' + student.name).selectOption('late')
  await button('Save on device').click()
  await page.getByText('Saved on this device.', { exact: false }).waitFor()
  await checkWidth()
  await page.context().setOffline(false)
  const original = (await admin()).periods.find((p) => p.classId === classId && p.day === 1)
  await admin('attendance', {
    sessionId,
    classId,
    date: lessonDate,
    periodId: original.id,
    slot: math.id + '/08:30/09:15',
    records: [{ studentId: student.id, previous: null, status: 'absent' }],
  })
  await page.reload()
  await unlock(math.name)
  await button('Review sync').click()
  const conflict = page.getByLabel('Resolve change for ' + student.name)
  await conflict.waitFor()
  assert.equal((await admin()).periodAttendance[0].status, 'absent')
  await conflict.selectOption('local')
  await button('Confirm sync (1)').click()
  await button('Open drafts').waitFor()
  assert.equal((await admin()).periodAttendance[0].status, 'late')
  assert.deepEqual((await admin()).attendance, records)
  await button('History').click()
  await page.getByText('Period history', { exact: true }).click()
  await page.locator('.att-period summary').filter({ hasText: math.name }).click()
  await button('Open lesson').click()
  assert.equal(await button('Late for ' + student.name).getAttribute('aria-pressed'), 'true')
  await navigate('Exam marks')
  await button('Edit marks').click()
  await score.fill('28')
  await keep()
  await unlock(exam.name)
  await page.getByLabel('Offline marks for ' + student.name).fill('35')
  await button('Save on device').click()
  await button('Review sync').click()
  await button('Confirm sync (1)').click()
  await button('Open drafts').waitFor()
  assert.deepEqual(await marks(), [{ studentId: student.id, marks: 35 }])

  await button('Edit marks').click()
  await score.fill('29')
  await dialog.getByLabel('Save as a draft for approval').check()
  await keep()
  await unlock(exam.name)
  await button('Review sync').click()
  await button('Confirm sync (1)').click()
  await button('Open drafts').waitFor()
  assert.deepEqual(await marks(), [{ studentId: student.id, marks: 35 }])
  assert.equal((await admin()).assessment.releases[0].results[0].marks, 29)

  // Revoking the subject must immediately remove roster and score access.
  await admin('teachers/' + user.id, { subjectIds: [] }, 'PATCH')
  await page.reload()
  await main.getByText('No classes available').waitFor()
  await navigate('Student attendance')
  await main.getByText('No classes available').waitFor()
  assert.equal(await button('Add class').count(), 0)
  await navigate('Exam marks')
  await main.getByText('No classes available').waitFor()
  assert.equal(await button('Edit marks').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Passed daily and period attendance, encrypted offline work, sync conflicts, marks, timetable, mobile and revoked access.',
  )
} finally {
  await adminContext?.dispose()
  await browser?.close()
  server.close()
}
