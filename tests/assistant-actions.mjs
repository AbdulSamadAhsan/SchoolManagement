// Disposable demo school and a fake Google endpoint. Never use live secrets in tests.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Build the portal first.')
const accounts = {},
  bootstrap = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}

// All typed action commands below should stay in Classwell, even with Gemini enabled.
let providers = 0
const original = globalThis.fetch
process.env.GEMINI_API_KEY = 'mock-assistant-action-key'
globalThis.fetch = async () => {
  providers++
  throw new Error('Unexpected provider call')
}
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function open(role) {
    const tab = await browser.newPage({
      baseURL,
      viewport: { width: role === 'admin' ? 1250 : 375, height: 860 },
    })
    tab.setDefaultTimeout(12000)
    tab.on('pageerror', (error) => errors.push(error.message))
    const post = async (url, data) => {
      const result = await tab.request.post('/api/' + url, { data })
      assert.ok(result.ok(), url + ' ' + result.status())
      return result.json()
    }
    const school = await post('login', accounts[role])
    await tab.goto('/#assistant')
    const main = tab.getByRole('main')
    const btn = (name) => main.getByRole('button', { name, exact: true })
    const get = (name) => main.getByLabel(name, { exact: true })
    const state = async () => (await tab.request.get('/api/state')).json()
    const fits = async () =>
      assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    const snap = async (name) => {
      if (process.env.CW_QA_DIR)
        await tab.screenshot({ path: process.env.CW_QA_DIR + '/cw-' + name + '.png', fullPage: true })
    }
    const enter = async (q, gemini = false) => {
      await get('Your question').fill(q)
      await btn(gemini ? 'Ask Gemini' : 'School only').click()
    }
    const review = async () => {
      await btn('Review changes').click()
      await btn('Confirm and save').waitFor()
      await fits()
      return main.locator('.cw-ai-check').innerText()
    }
    const save = async () => {
      await btn('Confirm and save').click()
      await get('Your question').waitFor()
      await main.getByRole('heading', { name: 'Saved' }).last().waitFor()
      return state()
    }
    await get('Your question').waitFor()
    await fits()
    if (role !== 'admin')
      for (const label of ['Collect fees', 'Review leave', 'Edit records', 'Mark staff attendance'])
        assert.equal(await btn(label).count(), 0)
    return { tab, school, main, post, btn, get, state, fits, snap, enter, review, save }
  }
  const admin = await open('admin')
  const { id: sessionId, startDate: date } = admin.school.academicSessions.find((s) => s.active)
  const teacher = await open('teacher')
  const { id: studentId, classId } = teacher.school.teaching.students[0]
  const fee = (
    await admin.post('fees', { sessionId, studentId, dueDate: date, name: 'Books', amountMinor: 2500 })
  ).fees[0]
  await admin.snap('actions')
  await admin.enter('Collect fees of 12.50 for ' + fee.id, true)
  const amount = admin.main.locator('[name=amount]')
  assert.equal(await amount.inputValue(), '12.50')
  await admin.snap('payment')
  assert.match(await admin.review(), /12\.50/)
  assert.equal((await admin.state()).fees[0].payments.length, 0)
  await admin.btn('Edit details').click()
  await amount.fill('10.75')
  assert.match(await admin.review(), /14\.25/)
  await admin.snap('payment-review')
  await admin.btn('Cancel').click()
  assert.equal((await admin.state()).fees[0].payments.length, 0)
  await admin.enter('Collect 10.75 for fee ' + fee.id)
  await admin.review()
  const receipt = (await admin.save()).fees[0].payments
  assert.equal(receipt.length, 1)
  assert.equal(receipt[0].amountMinor, 1075)
  console.log('Fee receipt, balance, cancel and edit verified')
  await teacher.enter('Mark ' + studentId + ' present on ' + date, true)
  assert.equal(await teacher.get('Student').inputValue(), studentId)
  assert.equal(await teacher.get('Class').inputValue(), classId)
  await teacher.snap('attendance')
  assert.match(await teacher.review(), /Present/)
  await teacher.snap('attendance-review')
  assert.ok(
    (await teacher.save()).teaching.attendance.some(
      (a) => a.studentId === studentId && a.status === 'present',
    ),
  )
  assert.ok((await admin.state()).attendance.some((a) => a.studentId === studentId && a.status === 'present'))
  await admin.btn('Mark attendance').click()
  await admin.get('Class').selectOption(classId)
  await admin.get('Student').selectOption(studentId)
  await admin.get('Attendance date').fill(date)
  await admin.get('Status').selectOption('late')
  assert.match(await admin.review(), /Present → Late/)
  await admin.save()
  assert.ok(
    (await teacher.state()).teaching.attendance.some((a) => a.studentId === studentId && a.status === 'late'),
  )
  console.log('Teacher attendance, administrator correction and shared register verified')
  const student = await open('student')
  await student.enter('Approve leave LEV-001', true)
  await student.main.getByRole('alert').waitFor()
  await student.enter('Request sick leave tomorrow because medical appointment')
  assert.match(await student.review(), /medical appointment/)
  const application = (await student.save()).leaveRequests[0]
  assert.equal(application.status, 'pending')
  await admin.enter('Approve leave ' + application.id)
  assert.equal(await admin.get('Decision').inputValue(), 'approved')
  await admin.get('Response').fill('Approved by the office')
  assert.match(await admin.review(), /Pending → approved/)
  await admin.save()
  assert.equal((await student.state()).leaveRequests[0].status, 'approved')
  console.log('Student request, denied self-approval, and administrator approval verified')
  await admin.enter('Rename student ' + studentId + ' to Casey Student')
  assert.match(await admin.review(), /Casey Student/)
  assert.equal((await admin.save()).students.find((s) => s.id === studentId).name, 'Casey Student')
  await student.btn('Edit study planner').click()
  await student.get('Task title').fill('Practice fractions')
  await student.get('Date').fill(date)
  await student.get('Study minutes').fill('20')
  await student.review()
  await student.save()
  const parent = await open('parent')
  await parent.btn('Manage contacts').click()
  await parent.get('Full name').fill('Emergency Test')
  await parent.get('Relationship').fill('Aunt')
  await parent.get('Phone number').fill('5551234567')
  await parent.fits()
  assert.match(await parent.review(), /Emergency Test/)
  assert.ok((await parent.save()).care.contacts.some((c) => c.name === 'Emergency Test'))
  await parent.enter('Apply for family leave on ' + date + ' because family event')
  await parent.review()
  const parentReq = (await parent.save()).childLeave[0]
  assert.equal(parentReq.status, 'pending')
  await parent.enter('Withdraw leave ' + parentReq.id)
  await parent.review()
  assert.equal((await parent.save()).childLeave[0].status, 'cancelled')
  console.log('Record edit, study task, family emergency contact and child leave verified')
  assert.equal(providers, 0)
  assert.deepEqual(errors, [])
} finally {
  globalThis.fetch = original
  await browser?.close()
  server.close()
}
