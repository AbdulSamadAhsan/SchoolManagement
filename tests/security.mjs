import { otp } from '../server/security.mjs'
// Run after npm run build. All records and credentials are disposable.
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
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}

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
    viewport: { width: 360, height: 780 },
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByLabel(new RegExp('^' + name + '\\b', 'i'))

  const user = accounts.student
  assert.ok((await page.request.post('/api/login', { data: user })).ok())
  await page.goto('/#security')
  await button('Set up authenticator').click()
  await field('Current password').fill(user.password)
  await button('Continue', dialog).click()
  const key = await dialog.locator('code').innerText()
  assert.match(key, /^[A-Z2-7]{32}$/)
  const bits = [...key]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const code = otp(
    Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2))),
    Math.floor(Date.now() / 30000),
  )
  await field('Verification code').fill(code)
  await button('Enable verification').click()
  await button('Done').waitFor()
  const codes = await dialog.locator('code').allTextContents()
  assert.equal(codes.length, 8)
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
  await button('Done').click()
  await main.getByText('8 unused').waitFor()
  await button('Account menu').click()
  await button('Sign out').click()
  await page.getByLabel('Email address', { exact: true }).fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill(user.password)
  await button('Sign in').click()
  await page.getByLabel('Verification code').fill(codes[0])
  await button('Sign in').click()
  await button('Account menu').click()
  await button('Sign out').click()
  await button('Forgot password?').click()
  await field('Email address').fill(user.email)
  await field('Recovery code').fill(codes[1])
  await field('New password').fill('NewPwd')
  await field('Confirm password').fill('NewPwd')
  await button('Reset password', dialog).click()
  await button('Back to sign in').click()
  const after = await page.request.post('/api/login', {
    data: { email: user.email, password: 'NewPwd', code: codes[2] },
  })
  assert.equal(after.status(), 200)
  assert.deepEqual(errors, [])
  console.log('Verified mobile authenticator enrollment, two-step login and password recovery.')
} finally {
  await browser?.close()
  server.close()
}
