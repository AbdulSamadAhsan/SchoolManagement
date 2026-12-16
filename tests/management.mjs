// Run after npm run build. The test server uses only generated accounts and an in-memory database.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const accounts = {}
const bootstrap = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = role[0] + randomBytes(3).toString('hex').slice(0, 5)
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}
const modules = [
  { title: 'Academic sessions', hash: 'academics', collection: 'academicSessions', add: 'Add session' },
  { title: 'Attendance', hash: 'attendance', collection: 'attendance', add: 'Save attendance' },
  { title: 'Fees', hash: 'fees', collection: 'fees', add: 'Add fee' },
  { title: 'Timetable', hash: 'timetable', collection: 'periods', add: 'Add period' },
  { title: 'Exams', hash: 'exams', collection: 'exams', add: 'Add exam' },
]
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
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
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const session = main.getByLabel('Academic session', { exact: true })
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const actions = (name) => button('Actions for ' + name)
  const field = (name) => dialog.getByLabel(new RegExp('^' + name + '\\b', 'i'))
  const combo = (name, scope = dialog) =>
    scope.getByRole('combobox', { name: new RegExp('^' + name + '\\b', 'i') })
  const state = async () => (await page.request.get('/api/state')).json()
  async function feesFor(year) {
    const response = await page.request.get('/api/fees/' + year.id)
    assert.ok(response.ok(), 'Could not load fees for ' + year.name)
    const data = await response.json()
    assert.equal(data.feeSessionId, year.id)
    assert.ok(data.fees.every((item) => item.sessionId === year.id))
    return data.fees
  }

  async function signIn(role) {
    await page.getByLabel('Email address').fill(accounts[role].email)
    await page.locator('input[name="password"]').fill(accounts[role].password)
    await button('Sign in').click()
    await button('Account menu').waitFor()
    const data = await state()
    assert.equal(data.user.role, role)
    return data
  }
  async function signOut() {
    await button('Account menu').click()
    await button('Sign out').click()
    await button('Sign in').waitFor()
  }
  async function navigate(title) {
    if (await button('Open menu').isVisible()) await button('Open menu').click()
    await expandModules(page)
    await button(title, page.getByRole('navigation')).click()
  }
  async function submit(name) {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function rowAction(name, action) {
    await actions(name).click()
    await button(action).click()
    await dialog.waitFor()
  }
  async function saveInline(name, endpoint) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/' + endpoint) && r.request().method() !== 'GET'),
      button(name).click(),
    ])
    assert.ok(response.ok(), name + ' failed with HTTP ' + response.status())
    return response.json()
  }
  async function checkWidth(title) {
    const width = page.viewportSize().width
    assert.ok(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= width,
      title + ' page overflows',
    )
    if (await dialog.isVisible()) {
      const box = await dialog.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= width, title + ' dialog overflows')
    }
  }
  async function checkRestricted(role) {
    const data = await state()
    const status = role === 'guest' ? 401 : 403
    for (const { title, hash, collection, add } of modules) {
      assert.ok(!Object.hasOwn(data, collection), role + ' can read ' + collection)
      if (role !== 'guest') {
        assert.equal(await button(title).count(), 0, role + ' can navigate to ' + title)
        await page.goto('/#' + hash)
        await page.reload()
        await button('Account menu').waitFor()
        assert.equal(await button(add).count(), 0, role + ' has access to ' + add)
      }
      const endpoint = collection === 'academicSessions' ? 'academics' : collection
      const denied = await page.request.post('/api/' + endpoint, { data: {} })
      assert.equal(denied.status(), status, role + ' write access to ' + endpoint)
    }
    assert.equal((await page.request.post('/api/payments', { data: {} })).status(), status)
  }

  await page.goto('/')
  await button('Sign in').waitFor()
  await checkRestricted('guest')
  const school = await signIn('admin')
  const current = school.academicSessions.find((s) => s.active)
  const nextYear = Number(current.endDate.slice(0, 4))
  const student = school.students.find((s) => s.name === 'Ava Thompson')
  const classId = student.classId
  const subject = school.subjects.find((s) => s.name === 'Mathematics' && s.classIds.includes(classId))
  const classSize = school.students.filter((s) => s.classId === classId).length
  const fee = 'Museum visit'
  const exam = 'Number patterns'
  const room = 'Maple Hall'
  const futureName = 'Next academic year'
  const period = main.getByRole('button', { name: /^Edit period Mathematics Monday 08:00/ })
  const feeRow = main.getByRole('row').filter({ has: actions(fee) })
  const feeLink = (year) => main.getByRole('link', { name: 'Manage fees for ' + year.name, exact: true })

  async function addFee(year, amount) {
    await button('Add fee').first().click()
    await dialog.getByText(year.name).first().waitFor()
    await field('Find a student').fill(student.name)
    await dialog.getByText(student.name, { exact: true }).click()
    await field('Fee name').fill(fee)
    await field('Amount').fill(amount)
    await field('Due date').fill(year.endDate)
    await submit('Add fee')
    await feeRow.getByText(amount, { exact: true }).first().waitFor()
  }
  async function recordPayment(year, amount, reference) {
    await rowAction(fee, 'Record payment')
    await dialog.getByText(year.name).first().waitFor()
    await field('Payment amount').fill(amount)
    await field('Reference').fill(reference)
    await submit('Record payment')
  }
  async function editFeeStatus(from, to) {
    await rowAction(fee, 'Edit status')
    await page.getByRole('dialog', { name: 'Edit fee status', exact: true }).waitFor()
    const selector = combo('Fee status')
    assert.equal(await selector.locator('option:checked').innerText(), from)
    await selector.selectOption({ label: to })
  }
  async function checkStatusBlocked() {
    const save = button('Save status', dialog)
    if (await save.isEnabled()) {
      await save.click()
      await dialog.locator('input:invalid, [role="alert"]').first().waitFor()
    }
    assert.ok(await dialog.isVisible(), 'Invalid fee change dismissed the editor')
  }
  async function checkFeeRow(status, balance) {
    for (const value of [status, balance]) {
      await feeRow.getByText(value, { exact: true }).filter({ visible: true }).first().waitFor()
    }
  }
  async function checkFeeFilters(status, otherStatus, reference, otherReference) {
    const search = main.getByLabel('Search fees')
    const filter = main.getByLabel('Filter fees')
    await search.fill(otherReference)
    await actions(fee).waitFor({ state: 'hidden' })
    await search.fill(reference)
    await actions(fee).waitFor()
    await search.fill('')
    await filter.selectOption({ label: otherStatus })
    await actions(fee).waitFor({ state: 'hidden' })
    await filter.selectOption({ label: status })
    await actions(fee).waitFor()
    await filter.selectOption('')
  }

  await navigate('Academic sessions')
  await button('Add session').first().click()
  await field('Session name').fill('New school year')
  await field('Start date').fill(nextYear + '-08-01')
  await field('End date').fill(String(nextYear + 1) + '-07-31')
  await dialog.getByRole('checkbox', { name: /Make active/i }).uncheck()
  await submit('Add session')
  await rowAction('New school year', 'Edit session')
  await field('Session name').fill(futureName)
  await submit('Save changes')
  const sessions = (await state()).academicSessions
  const future = sessions.find((s) => s.name === futureName)
  assert.deepEqual(
    sessions.filter((s) => s.active),
    [current],
  )
  assert.equal(future.startDate, nextYear + '-08-01')
  assert.equal(future.endDate, String(nextYear + 1) + '-07-31')

  await navigate('Attendance')
  await combo('Class', main).selectOption(classId)
  const date = await main.getByLabel('Attendance date').inputValue()
  assert.ok(date >= current.startDate && date <= current.endDate)
  await button('Mark all present').click()
  const absent = button('Absent for ' + student.name)
  await absent.click()
  const saved = await saveInline('Save attendance', 'attendance')
  await button('Discard changes').waitFor({ state: 'hidden' })
  assert.equal(saved.attendance.length, classSize)
  assert.equal(saved.attendance.filter((r) => r.status === 'present').length, classSize - 1)
  assert.ok(
    saved.attendance.every((r) => r.classId === classId && r.date === date && r.sessionId === current.id),
  )
  assert.equal(saved.attendance.find((r) => r.studentId === student.id).status, 'absent')
  await page.reload()
  await combo('Class', main).selectOption(classId)
  await button('History').click()
  const register = button('Open attendance for ' + date)
  await register.click()
  assert.equal(await absent.getAttribute('aria-pressed'), 'true')

  await navigate('Fees')
  await addFee(current, '45.50')
  await recordPayment(current, '15.25', 'First payment')
  await recordPayment(current, '30.25', 'Final payment')
  const [charge] = (await state()).fees
  assert.equal(charge.studentId, student.id)
  assert.equal(charge.sessionId, current.id)
  assert.equal(charge.amountMinor, 4550)
  assert.deepEqual(
    charge.payments.map((p) => p.amountMinor).sort((a, b) => a - b),
    [1525, 3025],
  )
  await page.reload()
  await actions(fee).waitFor()
  await checkFeeRow('Paid', '0.00')
  await rowAction(fee, 'View details')
  await dialog.getByText('Final payment', { exact: false }).first().waitFor()
  await button('Done', dialog).click()
  await dialog.waitFor({ state: 'hidden' })

  // The same student and charge title must resolve to different receipts in each school year.
  await navigate('Academic sessions')
  for (const year of [current, future]) {
    assert.equal(await feeLink(year).getAttribute('href'), '#fees/' + year.id)
  }
  await feeLink(future).click()
  await page.waitForURL('**/#fees/' + future.id)
  await addFee(future, '75.00')
  await recordPayment(future, '22.75', 'Trip deposit')
  await feeRow.getByText('52.25', { exact: true }).waitFor()
  const futureFees = await feesFor(future)
  assert.equal(futureFees.length, 1)
  const [nextCharge] = futureFees
  assert.notEqual(nextCharge.id, charge.id)
  assert.equal(nextCharge.name, charge.name)
  assert.equal(nextCharge.studentId, charge.studentId)
  assert.equal(nextCharge.amountMinor, 7500)
  assert.equal(nextCharge.payments.length, 1)
  const [deposit] = nextCharge.payments
  assert.equal(deposit.amountMinor, 2275)
  assert.equal(deposit.reference, 'Trip deposit')
  assert.equal(deposit.voided, false)
  const activeState = await state()
  assert.equal(activeState.feeSessionId, current.id)
  assert.deepEqual(activeState.fees, [charge])

  await session.selectOption(current.id)
  await feeRow.getByText('0.00', { exact: true }).waitFor()
  assert.equal(await session.inputValue(), current.id)
  await checkFeeFilters('Paid', 'Partial', 'Final payment', 'Trip deposit')
  await rowAction(fee, 'View details')
  const details = await dialog.innerText()
  assert.ok(details.includes('First payment') && details.includes('Final payment'))
  assert.ok(!details.includes('Trip deposit'))
  await button('Done', dialog).click()
  await session.selectOption(future.id)
  await page.waitForURL('**/#fees/' + future.id)
  await feeRow.getByText('52.25', { exact: true }).waitFor()
  await page.reload()
  await feeRow.getByText('52.25', { exact: true }).waitFor()
  assert.equal(await session.inputValue(), future.id)
  await checkFeeFilters('Partial', 'Paid', 'Trip deposit', 'Final payment')
  await rowAction(fee, 'View details')
  assert.ok(!(await dialog.innerText()).includes('Final payment'))
  await button('Void payment ' + deposit.id, dialog).click()
  await submit('Void payment')
  await checkFeeRow('Unpaid', '75.00')
  const [unpaid] = await feesFor(future)
  assert.equal(unpaid.payments[0].voided, true)

  // Changing status must reconcile actual receipts, including the previously voided deposit.
  await editFeeStatus('Unpaid', 'Partial')
  for (const invalid of ['0', '75.00', '80.00']) {
    await field('Total paid').fill(invalid)
    await checkStatusBlocked()
  }
  assert.deepEqual(await feesFor(future), [unpaid])
  await field('Total paid').fill('25.40')
  await field('Payment date').fill(date)
  await field('Reference').fill('Trip installment')
  await submit('Save status')
  await checkFeeRow('Partial', '49.60')
  const [partial] = await feesFor(future)
  const installment = partial.payments.find((p) => p.reference === 'Trip installment')
  assert.equal(installment.amountMinor, 2540)
  assert.equal(installment.date, date)
  assert.equal(installment.voided, false)
  assert.equal(partial.payments.length, 2)

  await page.setViewportSize({ width: 390, height: 844 })
  await editFeeStatus('Partial', 'Paid')
  await field('Payment date').fill(date)
  await field('Reference').fill('Trip settlement')
  await checkWidth('Paid status')
  await submit('Save status')
  await page.reload()
  await checkFeeRow('Paid', '0.00')
  assert.equal(await session.inputValue(), future.id)
  const [paid] = await feesFor(future)
  const settlement = paid.payments.find((p) => p.reference === 'Trip settlement')
  assert.equal(settlement.amountMinor, 4960)
  assert.equal(settlement.voided, false)
  assert.equal(paid.payments.length, 3)
  assert.deepEqual(
    paid.payments.find((p) => p.id === installment.id),
    installment,
  )

  await editFeeStatus('Paid', 'Unpaid')
  const confirmVoid = dialog.getByRole('checkbox')
  assert.equal(await confirmVoid.isChecked(), false)
  await checkWidth('Unpaid status')
  await checkStatusBlocked()
  assert.deepEqual(await feesFor(future), [paid])
  await confirmVoid.check()
  await submit('Save status')
  await page.reload()
  await checkFeeRow('Unpaid', '75.00')
  const [corrected] = await feesFor(future)
  assert.deepEqual(
    corrected.payments,
    paid.payments.map((receipt) => ({ ...receipt, voided: true })),
  )
  assert.deepEqual(await feesFor(current), [charge])
  await rowAction(fee, 'View details')
  await checkWidth('Corrected fee receipts')
  for (const receipt of corrected.payments) await dialog.getByText(receipt.reference).first().waitFor()
  assert.equal(await dialog.getByText('Voided', { exact: true }).count(), 3)
  await button('Close', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 960 })

  await rowAction(fee, 'Delete fee')
  await submit('Delete fee')
  await actions(fee).waitFor({ state: 'hidden' })
  assert.deepEqual(await feesFor(future), [])
  assert.deepEqual(await feesFor(current), [charge])

  await navigate('Timetable')
  await combo('Class', main).selectOption(classId)
  await button('Add period').first().click()
  await combo('Class').selectOption(classId)
  await combo('Day').selectOption({ label: 'Monday' })
  await combo('Subject').selectOption(subject.id)
  await field('Start time').fill('08:00')
  await field('End time').fill('08:45')
  await field('Room').fill(room)
  await submit('Add period')
  await page.reload()
  await combo('Class', main).selectOption(classId)
  assert.match(await period.innerText(), /Maple Hall/)
  const [lesson] = (await state()).periods
  assert.equal(lesson.sessionId, current.id)
  assert.equal(lesson.classId, classId)
  assert.equal(lesson.subjectId, subject.id)
  assert.equal(lesson.day, 1)
  assert.equal(lesson.endTime, '08:45')

  await navigate('Exams')
  await button('Add exam').first().click()
  await field('Exam name').fill(exam)
  await combo('Class').selectOption(classId)
  await combo('Subject').selectOption(subject.id)
  await field('Date').fill(date)
  await field('Total marks').fill('50')
  await submit('Add exam')
  await button('Enter marks').click()
  const marks = dialog.getByLabel('Marks for ' + student.name)
  await marks.fill('51')
  assert.ok(await button('Save marks', dialog).isDisabled(), 'An exam score cannot exceed the total')
  await marks.fill('43')
  await submit('Save marks')
  await page.reload()
  await button('Edit marks').click()
  assert.equal(await marks.inputValue(), '43')
  await button('Cancel', dialog).click()
  const [assessment] = (await state()).exams
  assert.equal(assessment.sessionId, current.id)
  assert.equal(assessment.classId, classId)
  assert.equal(assessment.subjectId, subject.id)
  assert.equal(assessment.totalMarks, 50)
  assert.equal(assessment.results.find((r) => r.studentId === student.id).marks, 43)

  // All four ledgers should be empty in a new session, even for the same class.
  await navigate('Academic sessions')
  const switched = await saveInline('Set active', 'academics')
  assert.deepEqual(
    switched.academicSessions.filter((s) => s.active).map((s) => s.id),
    [future.id],
  )
  const newActive = await state()
  assert.equal(newActive.feeSessionId, future.id)
  assert.deepEqual(newActive.fees, [])
  assert.deepEqual(await feesFor(current), [charge])
  const protectedSession = await page.request.delete('/api/academics/' + current.id)
  assert.equal(protectedSession.status(), 409, 'A session with school records cannot be deleted')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await actions(futureName).waitFor()
  await checkWidth('Academic sessions')
  for (const [title, record] of [
    ['Attendance', register],
    ['Fees', actions(fee)],
    ['Timetable', period],
    ['Exams', actions(exam)],
  ]) {
    await navigate(title)
    const byClass = title === 'Timetable' || title === 'Attendance'
    if (title === 'Fees') await button('Add fee').first().waitFor()
    assert.equal(await session.inputValue(), future.id, title + ' default session')
    if (byClass) await combo('Class', main).selectOption(classId)
    if (title === 'Attendance') await button('History').click()
    assert.equal(await record.count(), 0, title + ' leaks records across sessions')
    await session.selectOption(current.id)
    if (byClass) await combo('Class', main).selectOption(classId)
    if (title === 'Attendance') await button('History').click()
    await record.waitFor()
    await checkWidth(title)
    if (title === 'Timetable') {
      await period.click()
      assert.equal(await field('Room').inputValue(), room)
      await checkWidth(title)
      await button('Cancel', dialog).click()
    }
  }
  await navigate('Academic sessions')
  const restored = await saveInline('Set active', 'academics')
  assert.deepEqual(
    restored.academicSessions.filter((s) => s.active),
    [current],
  )
  await page
    .getByRole('row')
    .filter({ has: actions(futureName) })
    .getByText('Set active')
    .waitFor()
  await rowAction(futureName, 'Delete session')
  await submit('Delete session')
  const final = await state()
  assert.deepEqual(final.academicSessions, [current])
  assert.equal(final.feeSessionId, current.id)
  assert.deepEqual(final.fees, [charge])
  await signOut()

  await page.setViewportSize({ width: 1440, height: 960 })
  for (const role of ['teacher', 'student', 'parent']) {
    await signIn(role)
    assert.equal((await page.request.get('/api/fees/' + current.id)).status(), 403)
    await checkRestricted(role)
    await signOut()
  }
  assert.deepEqual(errors, [])
  console.log('Passed attendance, fees, timetable, exams, academic sessions, role and mobile checks.')
} finally {
  await browser?.close()
  server.close()
}
