// Run after npm run build. The three sessions share only this in-memory school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

const account = (name) => ({ email: name + '@example.test', password: randomBytes(3).toString('hex') })
const head = account('head')
const teacher = account('teacher')
const learner = account('learner')
const server = createSchoolServer({ dbPath: ':memory:', demo: false, admin: head })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const dialog = (page) => page.getByRole('dialog')
const marks = (page) => dialog(page).getByLabel('Marks for Kim')
const errors = []
let browser
async function post(page, path, data, method = 'POST') {
  const result = await page.request.fetch('/api/' + path, { data, method })
  assert.ok(result.ok(), path + ' returned ' + result.status())
  return result.json()
}
async function submit(page, text) {
  await button(dialog(page), text).click()
  await dialog(page).waitFor({ state: 'hidden' })
}
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  async function open(credentials) {
    const page = await browser.newPage({ baseURL, viewport: { width: 1120, height: 780 } })
    page.setDefaultTimeout(18000)
    page.on('pageerror', (error) => errors.push(error.message))
    await post(page, 'login', credentials)
    return page
  }
  const admin = await open(head)
  await post(admin, 'classes', { name: 'Class 1' })
  await post(admin, 'classes', { name: 'Class 2' })
  await post(admin, 'subjects', { name: 'Math', classIds: ['CLS-001'] })
  await post(admin, 'teachers', { ...teacher, name: 'Teacher One', subjectIds: ['SUB-001'] })
  await post(admin, 'students', { ...learner, name: 'Kim', classId: 'CLS-001' })
  await post(admin, 'students', { name: 'Tara', classId: 'CLS-001' })
  await post(admin, 'exams', {
    name: 'Midterm',
    sessionId: 'ACY-001',
    subjectId: 'SUB-001',
    classId: 'CLS-001',
    date: new Date().toISOString().slice(0, 10),
    time: '09:00',
    totalMarks: 100,
    results: [{ studentId: 'STU-001', marks: 72 }],
  })
  const staff = await open(teacher)
  const student = await open(learner)
  async function studentMark() {
    const state = await (await student.request.get('/api/state')).json()
    return state.assessment.results[0]?.marks
  }
  for (const [page, route] of [
    [admin, 'exams'],
    [staff, 'marks'],
  ]) {
    await page.goto('/#' + route)
    await button(page, 'Edit marks').click()
    assert.equal(await marks(page).inputValue(), '72')
  }
  await marks(staff).fill('85')
  await submit(staff, 'Save marks')
  await marks(admin).fill('73')
  await button(dialog(admin), 'Save marks').click()
  const review = dialog(admin).getByRole('alert')
  await review.getByText('Review changed marks').waitFor()
  assert.match(await review.innerText(), /85[\s\S]*73/)
  assert.ok(await button(dialog(admin), 'Save marks').isDisabled())
  assert.equal(await studentMark(), 85)
  await button(review, 'Use my change').click()
  assert.equal(await studentMark(), 85)
  // Reviewing one conflict must not override a later change in another session.
  await post(staff, 'marks/EXM-001', { results: [{ studentId: 'STU-001', marks: 0, previous: 85 }] }, 'PATCH')
  await admin.setViewportSize({ width: 375, height: 760 })
  await button(dialog(admin), 'Save marks').click()
  await review.getByText('0', { exact: true }).waitFor()
  assert.equal(await studentMark(), 0)
  assert.ok(await review.evaluate((box) => box.scrollWidth <= box.clientWidth + 1))
  await button(review, 'Use my change').click()
  await submit(admin, 'Save marks')
  assert.equal(await studentMark(), 73)
  await admin.setViewportSize({ width: 1120, height: 780 })
  await button(staff, 'Edit marks').click()
  await marks(staff).fill('')
  await button(dialog(staff), 'Save marks').click()
  const staffReview = dialog(staff).getByRole('alert')
  await staffReview.getByText('Clear mark').waitFor()
  await button(staffReview, 'Keep current').click()
  assert.equal(await marks(staff).inputValue(), '73')
  assert.ok(await button(dialog(staff), 'Save marks').isDisabled())
  await button(dialog(staff), 'Cancel').click()

  await admin.goto('/#assessment')
  await button(admin, 'Draft marks').click()
  await marks(admin).fill('0')
  await dialog(admin).getByLabel('Marks for Tara').fill('74')
  await submit(admin, 'Save draft')
  async function action(label) {
    await button(admin, label).click()
    await submit(admin, label)
  }
  await action('Submit for approval')
  await action('Approve marks')
  await button(admin, 'Publish marks').click()
  await post(admin, 'students/STU-002', { classId: 'CLS-002' }, 'PATCH')
  await button(dialog(admin), 'Publish marks').click()
  await dialog(admin)
    .getByRole('alert')
    .filter({ hasText: /Tara.*STU-002/ })
    .waitFor()
  assert.equal(await studentMark(), 73)
  await button(dialog(admin), 'Cancel').click()
  await button(admin, 'Review transfers').click()
  assert.match(await dialog(admin).innerText(), /Tara[\s\S]*74/)
  assert.doesNotMatch(await dialog(admin).innerText(), /Kim/)
  await submit(admin, 'Remove from draft')
  assert.equal(await studentMark(), 73)
  await action('Submit for approval')
  await action('Approve marks')
  await action('Publish marks')
  assert.equal(await studentMark(), 0)
  assert.deepEqual(errors, [])
  console.log('Passed concurrent grade entry, explicit review, transfer resolution and republication.')
} finally {
  await browser?.close()
  server.close()
}
