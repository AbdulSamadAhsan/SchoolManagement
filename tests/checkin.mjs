// Run after npm run build. Only disposable users, a virtual authenticator and in-memory data.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const account = (name) => ({
  name,
  email: name.toLowerCase() + '@example.test',
  password: randomBytes(3).toString('hex'),
})
const administrator = account('Administrator')
const app = createSchoolServer({ demo: false, dbPath: ':memory:', admin: administrator })
let browser
try {
  await once(app.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://localhost:' + app.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  const button = (page, name) => page.getByRole('main').getByRole('button', { name, exact: true })
  const field = (page, name) => page.getByRole('main').getByRole('combobox', { name, exact: true })
  async function post(page, path, data) {
    const response = await page.request.post('/api/' + path, { data })
    const state = await response.json()
    assert.ok(response.ok(), path + ' ' + state.error)
    return state
  }
  async function login(person) {
    const page = await browser.newPage({ baseURL })
    page.on('pageerror', (err) => errors.push(err.message))
    page.setDefaultTimeout(8000)
    await post(page, 'login', { email: person.email, password: person.password })
    return page
  }
  async function widths(page) {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Overflow at ' + width,
      )
    }
  }
  const admin = await login(administrator)
  const {
    classes: [{ id: classId }],
  } = await post(admin, 'classes', { name: 'Grade A', room: 'East' })
  const {
    subjects: [{ id: subjectId }],
  } = await post(admin, 'subjects', { name: 'Science', classIds: [classId] })
  const teacher = account('Sam'),
    substitute = account('Ella'),
    student = account('Taylor')
  await post(admin, 'teachers', { ...teacher, subjectIds: [subjectId] })
  const { teachers } = await post(admin, 'teachers', substitute)
  await post(admin, 'students', { ...student, classId })
  const subId = teachers.find((t) => t.name === substitute.name).id
  const staff = await login(teacher)
  const learner = await login(student)
  const guest = await login(substitute)
  const client = await learner.context().newCDPSession(learner)
  await client.send('WebAuthn.enable')
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await admin.goto('/#checkin')
  await field(admin, 'Audience').selectOption(classId)
  await field(admin, 'Verification').selectOption('both')
  await button(admin, 'Open check-in').click()
  await button(admin, 'Close check-in').waitFor()
  await widths(admin)
  await learner.goto('/#checkin')
  await button(learner, 'Register passkey').click()
  await learner.getByText(/Passkey registered ·/).waitFor()
  const code = admin.locator('.ci-qr b')
  async function validCode() {
    if (Date.now() % 45000 > 33000) {
      const old = await code.innerText()
      await admin.waitForFunction(
        (value) =>
          document.querySelector('.ci-qr b')?.textContent &&
          document.querySelector('.ci-qr b').textContent !== value,
        old,
        { timeout: 17000 },
      )
    }
    return code.innerText()
  }
  const signed = await validCode()
  assert.match(signed, /^[0-9A-F]{16}$/)
  await button(admin, 'Show code only').click()
  const projection = admin.getByRole('dialog')
  const qr = await projection
    .locator('svg[role="img"], .ci-qr svg')
    .last()
    .evaluate((el) => new XMLSerializer().serializeToString(el))
  assert.doesNotMatch(await projection.innerText(), /Taylor|Sam/)
  await projection.getByRole('button', { name: 'Close' }).click()
  // Send the projected image through a virtual camera, exercising the actual QR decoder.
  await learner.evaluate(async (svg) => {
    const img = new Image()
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 490
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, 490, 490)
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(15)
      const timer = setInterval(() => {
        if (!stream.active) clearInterval(timer)
        else ctx.drawImage(img, 0, 0, 490, 490)
      }, 80)
      return stream
    }
  }, qr)
  await button(learner, 'Scan QR code').click()
  await learner.waitForFunction(() => document.querySelector('input[maxlength="16"]')?.value?.length === 16)
  assert.equal(await learner.getByLabel('Check-in code').inputValue(), signed)
  await button(learner, 'Check in with passkey').click()
  await learner.getByText(/Today’s attendance · Present/).waitFor()
  await widths(learner)
  await button(admin, 'Refresh').click()
  await admin.getByText(/Today’s check-ins · 1/).waitFor()
  await button(admin, 'Close check-in').click()
  await field(admin, 'Audience').selectOption('teachers')
  await button(admin, 'Open check-in').click()
  await button(admin, 'Close check-in').waitFor()
  await staff.goto('/#checkin')
  await staff.getByLabel('Check-in code').fill(await validCode())
  await button(staff, 'Check in').click()
  await staff.getByText(/Today’s attendance · Present/).waitFor()
  const state = () => admin.request.get('/api/state').then((r) => r.json())
  assert.equal((await state()).teacherAttendance.length, 1)
  assert.equal((await state()).attendance.length, 1)
  await admin.goto('/#generate')
  await button(admin, 'Generate preview').waitFor()
  const today = new Date().getUTCDay() || 7
  for (const item of await admin.locator('input[name="days"]').all()) {
    await item.setChecked(Number(await item.inputValue()) === today)
  }
  await admin.locator('input[name="times"]').fill('1')
  await button(admin, 'Generate preview').click()
  await button(admin, 'Save periods').waitFor()
  await widths(admin)
  assert.equal((await state()).periods.length, 0)
  await button(admin, 'Save periods').click()
  await button(admin, 'Save periods').waitFor({ state: 'hidden' })
  const {
    periods: [period],
  } = await state()
  await staff.goto('/#substitutes')
  await staff.locator('select[name="periodId"]').selectOption(period.id)
  await button(staff, 'Request substitute').click()
  await staff.getByText('Requested', { exact: true }).waitFor()
  await admin.goto('/#substitutes')
  await field(admin, 'Substitute teacher').selectOption(subId)
  await button(admin, 'Assign substitute').click()
  await admin.getByText('Offered', { exact: true }).waitFor()
  await widths(admin)
  await guest.goto('/#substitutes')
  await button(guest, 'Accept duty').click()
  await guest.getByText('Accepted', { exact: true }).waitFor()
  await field(guest, 'Cover schedule').selectOption('My duties')
  await guest.getByText('Accepted', { exact: true }).waitFor()
  await widths(guest)
  assert.deepEqual((await state()).teachers.find((t) => t.id === subId).subjectIds, [])
  assert.deepEqual(errors, [])
  console.log(
    'Verified WebAuthn enrollment and signed attendance, rotating QR, timetable preview, substitute workflow and mobile layouts.',
  )
} finally {
  await browser?.close()
  app.close()
}
