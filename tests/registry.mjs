import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
const student = {
  name: 'Current Student',
  email: 'pupil@example.test',
  password: randomBytes(3).toString('hex'),
  classId: 'CLS-001',
}
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const opts = {
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 1366, height: 850 },
  }
  const page = await browser.newPage(opts)
  const guest = await browser.newPage(opts)
  const errors = []
  for (const p of [page, guest]) {
    p.setDefaultTimeout(9000)
    p.on('pageerror', (err) => errors.push(err.message))
  }
  async function save(path, data) {
    const response = await page.request.post('/api/' + path, { data })
    const result = await response.json()
    assert.ok(response.ok(), path + ' ' + result.error)
    return result
  }
  const state = async () => (await page.request.get('/api/state')).json()
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = main) => scope.getByRole('button', { name, exact: true })
  const submit = async (name) => {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const mobile = async (p) => {
    await p.setViewportSize({ width: 355, height: 800 })
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (p === page && (await dialog.isVisible()))
      assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth))
  }
  await save('login', admin)
  await save('classes', { name: 'Grade One' })
  await save('classes', { name: 'Grade Two' })
  await save('students', student)
  await save('teachers', { name: 'Taylor Patel' })
  await page.goto('/#site')
  await main.getByLabel('Headline').fill('Enrolling for autumn')
  await button('Add section').click()
  await main.getByLabel('Section heading').fill('Visit us')
  await main.getByLabel('Section text').fill('The school is open on Saturdays.')
  await main.getByText('Grade One', { exact: true }).click()
  await button('Save draft').click()
  await page.getByText('Draft saved', { exact: true }).waitFor()
  await guest.goto('/#website')
  await guest.getByText('Welcome to our school', { exact: true }).waitFor()
  assert.doesNotMatch(
    await guest.locator('body').innerText(),
    /Enrolling for autumn|Taylor Patel|Current Student/,
  )
  await button('Publish website').click()
  await submit('Publish website')
  await guest.reload()
  await guest.getByText('Enrolling for autumn', { exact: true }).waitFor()
  await mobile(guest)
  await guest.getByRole('link', { name: 'Apply for admission' }).click()
  await guest.getByLabel('Student name').fill('New Candidate')
  await guest.getByLabel('Parent or guardian').fill('Guardian Name')
  await guest.getByLabel('Contact number').fill('555-78889')
  await guest.locator('input[name="guardianEmail"]').fill(student.email)
  await guest.getByLabel('Date of birth').fill('2015-02-12')
  await guest.getByLabel('Requested class').selectOption('CLS-001')
  await guest.getByRole('checkbox').check()
  await mobile(guest)
  await button('Submit application', guest).click()
  await guest.getByText('Application received').waitFor()
  const reference = await guest.getByRole('status').locator('strong').innerText()
  assert.match(reference, /^WEB-/)
  assert.equal((await guest.request.get('/api/state')).ok(), true)
  assert.equal((await (await guest.request.get('/api/state')).json()).user, null)
  await guest.getByRole('link', { name: 'Sign in' }).click()
  await button('Sign in', guest).waitFor()
  await button('Pause intake').click()
  await submit('Pause applications')
  await guest.goto('/#apply')
  await guest.getByText('Applications are closed', { exact: true }).waitFor()
  await page.goto('/#admissions')
  await page.reload()
  await main.getByLabel('Search applications').fill(reference)
  await button('Review').click()
  await dialog.getByText(student.email).waitFor()
  await dialog.getByLabel('Decision').selectOption('enroll')
  await submit('Enroll student')
  assert.equal((await state()).students.length, 2)
  await page.goto('/#branches')
  await button('Add branch').click()
  await dialog.getByLabel('Branch name').fill('West campus')
  await dialog.getByText('Grade One', { exact: true }).click()
  await dialog.getByText('Taylor Patel', { exact: true }).click()
  await mobile(page)
  await submit('Add branch')
  await main.getByText('New Candidate', { exact: true }).waitFor()
  await main.getByLabel('Branch roster').selectOption('teachers')
  await main.getByText('Taylor Patel', { exact: true }).waitFor()
  await mobile(page)
  await main.getByLabel('Branch roster').selectOption('students')
  await main
    .locator('.reg-row')
    .filter({ hasText: 'New Candidate' })
    .getByRole('button', { name: 'Change class' })
    .click()
  await dialog.getByLabel('Destination class').selectOption('CLS-002')
  await submit('Transfer student')
  await main.getByText('New Candidate', { exact: true }).waitFor({ state: 'hidden' })
  const authenticate = async () =>
    guest.request.post('/api/login', { data: { email: student.email, password: student.password } })
  assert.ok((await authenticate()).ok())
  await page.goto('/#transfers')
  await button('Change enrollment').click()
  await dialog.getByLabel('Action').selectOption('withdraw')
  await dialog.locator('select').nth(1).selectOption('STU-001')
  await dialog.getByRole('checkbox').check()
  await mobile(page)
  await submit('Withdraw student')
  assert.equal((await (await guest.request.get('/api/state')).json()).user, null)
  assert.equal((await authenticate()).status(), 401)
  await button('Re-enroll').click()
  await dialog.getByLabel('Destination class').selectOption('CLS-002')
  await submit('Re-enroll student')
  assert.ok((await authenticate()).ok())
  await page.goto('/#alumni')
  await button('Graduate student').click()
  await dialog.locator('select').nth(1).selectOption('STU-001')
  await dialog.getByRole('checkbox').check()
  await submit('Graduate student')
  await main.getByText('Current Student', { exact: true }).waitFor()
  await mobile(page)
  await button('Edit').click()
  await dialog.getByLabel('Occupation').fill('University')
  await submit('Save changes')
  await page.reload()
  await main.getByText('University', { exact: true }).waitFor()
  assert.equal((await state()).registry.movements.length, 4)
  assert.deepEqual(errors, [])
  console.log(
    'Public website, applications, review, branches, transfers, sign-in revocation, re-enrollment, alumni and mobile passed.',
  )
} finally {
  await browser?.close()
  server.close()
}
