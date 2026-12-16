// Run after npm run build. Only the disposable local school receives payroll writes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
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
    const response = await admin.fetch('/api/' + path, { method, data })
    assert.ok(response.ok(), path + ' failed with ' + response.status())
    return response.json()
  }
  const school = await save('login', accounts.admin)
  const [teacher, peer] = school.teachers
  const active = school.academicSessions.find((s) => s.active)
  const previous = (
    await save('academics', {
      name: 'Prior school year',
      startDate: '2001-01-01',
      endDate: '2001-12-31',
    })
  ).academicSessions.find((s) => s.name === 'Prior school year')
  const reference = 'BANK-SALARY-348'
  const privateReference = 'OTHER-TEACHER-817'
  for (const person of [teacher, peer]) {
    const { payroll } = await save('payroll', {
      teacherId: person.id,
      sessionId: previous.id,
      month: '2001-02',
      baseMinor: person === teacher ? 120000 : 903423,
      allowancesMinor: 7510,
      deductionsMinor: 2505,
    })
    const slip = payroll.find((s) => s.teacherId === person.id)
    await save(
      'payroll/' + slip.id,
      {
        sessionId: previous.id,
        revision: slip.revision,
        status: 'paid',
        paidOn: '2001-02-28',
        paymentMethod: 'bank',
        reference: person === teacher ? reference : privateReference,
      },
      'PATCH',
    )
  }
  await save('payroll', {
    teacherId: teacher.id,
    sessionId: active.id,
    month: active.startDate.slice(0, 7),
    baseMinor: 110000,
  })
  const pendingMonth = new Date(active.startDate + 'T12:00:00').toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const login = async (role) => {
    const result = await page.request.post('/api/login', { data: accounts[role] })
    assert.ok(result.ok())
    const state = await result.json()
    assert.equal(state.user.role, role)
    return state
  }
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const history = main.getByRole('heading', { name: 'Salary payment history', exact: true })
  async function fits() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog.isVisible())
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  async function download(trigger, month, amount, status) {
    const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()])
    assert.match(file.suggestedFilename(), /\.pdf$/i)
    const bytes = await readFile(await file.path())
    await file.delete()
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    if (existsSync('/usr/bin/pdftotext')) {
      const text = execFileSync('/usr/bin/pdftotext', ['-', '-'], { input: bytes, encoding: 'utf8' }).replace(
        /\s+/g,
        ' ',
      )
      for (const expected of [teacher.name, month, amount, status]) {
        assert.ok(text.toLowerCase().includes(expected.toLowerCase()), 'Missing PDF field ' + expected)
      }
      assert.equal(text.includes(reference), status === 'Paid')
      assert.ok(!text.includes(privateReference) && !text.includes(peer.name))
    }
  }

  const own = await login('teacher')
  assert.equal(own.myStaff.slips.length, 2)
  assert.ok(own.myStaff.slips.every((p) => p.teacherId === teacher.id))
  assert.ok(!JSON.stringify(own).includes(privateReference))
  await page.goto('/#salaryhistory')
  await history.waitFor()
  const paid = main.getByRole('article').filter({ hasText: reference })
  const pending = main.getByRole('article').filter({ hasText: pendingMonth })
  await paid.waitFor()
  await pending.waitFor()
  assert.match(await paid.innerText(), /Bank transfer/i)
  assert.match(await paid.innerText(), /1,250\.05/)
  assert.match(await pending.innerText(), /Pending/i)
  assert.ok(!(await main.innerText()).includes(privateReference))
  await fits()
  await page.setViewportSize({ width: 320, height: 740 })
  await fits()
  const status = main.getByRole('combobox', { name: 'Payment status', exact: true })
  await status.selectOption('pending')
  await paid.waitFor({ state: 'hidden' })
  await download(
    button(pending, 'Download salary slip for ' + pendingMonth),
    pendingMonth,
    '1,100.00',
    'Pending',
  )
  await status.selectOption('paid')
  await pending.waitFor({ state: 'hidden' })
  await download(button(paid, 'Download salary slip for February 2001'), 'February 2001', '1,250.05', 'Paid')
  await main.getByRole('combobox', { name: 'Academic session', exact: true }).selectOption(active.id)
  await paid.waitFor({ state: 'hidden' })
  await main.getByRole('combobox', { name: 'Academic session', exact: true }).selectOption(previous.id)
  await button(paid, 'View payslip for February 2001').click()
  await dialog.waitFor()
  await fits()
  assert.equal(await button(dialog, 'Mark paid').count(), 0)
  await download(button(dialog, 'Download salary slip'), 'February 2001', '1,250.05', 'Paid')
  await page.keyboard.press('Escape')
  await page.goto('/#mystaff')
  await button(main, 'View payslip for ' + pendingMonth).click()
  await button(dialog, 'Print payslip').waitFor()
  await download(button(dialog, 'Download salary slip'), pendingMonth, '1,100.00', 'Pending')

  await page.goto('about:blank')
  const student = await login('student')
  assert.equal(student.myStaff, undefined)
  await page.goto('/#salaryhistory')
  await page.locator('[data-module="dashboard"] [aria-current="page"]').waitFor({ state: 'attached' })
  assert.equal(await history.count(), 0)
  assert.equal(await page.locator('[data-module="salaryhistory"]').count(), 0)
  assert.equal(await page.getByRole('button', { name: /Download salary slip/ }).count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Verified private teacher salary history, session and status filters, and paid and pending PDF downloads.',
  )
} finally {
  await browser?.close()
  await admin?.dispose()
  server.close()
}
