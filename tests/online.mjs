// Run after npm run build. Transfers are simulated on a disposable local school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const bootstrap = {}
const accounts = {}
for (const role of ['admin', 'student', 'parent', 'teacher']) {
  const email = role + '@classwell.example'
  const password = randomBytes(3).toString('hex')
  accounts[role] = { email, password }
  bootstrap[role] = accountFields({ name: 'Test', email, password }).password
}
delete process.env.STRIPE_SECRET_KEY
const server = createSchoolServer({ demo: true, dbPath: ':memory:', bootstrap })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const errors = []
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const btn = (page, name) => page.getByRole('button', { name, exact: true })
  const dialog = (page) => page.getByRole('dialog')
  const state = async (page) => (await page.request.get('/api/state')).json()
  async function open(role, width) {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 800 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    await page.goto('/#online')
    await page.getByRole('heading', { level: 1, name: 'Online payments' }).waitFor()
    return page
  }
  async function layout(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (await dialog(page).isVisible())
      assert.ok(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  async function submit(page, label) {
    await layout(page)
    await btn(dialog(page), label).click()
    await dialog(page).waitFor({ state: 'hidden' })
  }
  const admin = await open('admin', 1366)
  const current = (await state(admin)).academicSessions.find((s) => s.active)
  const fee = {
    sessionId: current.id,
    dueDate: current.startDate,
    studentId: 'STU-001',
    name: 'Library fees',
    amountMinor: 10500,
  }
  assert.ok((await admin.request.post('/api/fees', { data: fee })).ok())
  await btn(admin, 'Payment settings').click()
  await dialog(admin).getByLabel('School fee currency').selectOption('PKR')
  await dialog(admin).getByLabel('Bank or mobile transfer').check()
  await dialog(admin).getByLabel('Transfer instructions').fill('School bank account')
  assert.ok(await dialog(admin).getByLabel('Stripe Checkout').isDisabled())
  await submit(admin, 'Save settings')
  const parent = await open('parent', 360)
  await btn(parent, 'Pay fee').click()
  await dialog(parent).getByText('School bank account').waitFor()
  await dialog(parent).getByLabel('Transaction reference').fill('Transfer-12345')
  await submit(parent, 'Submit transfer')
  await parent.locator('.online-row').filter({ hasText: 'Transfer-12345' }).getByText('Pending').waitFor()
  await layout(parent)
  const student = await open('student', 360)
  await student.locator('.online-charge').getByText('Pending').waitFor()
  assert.equal((await state(student)).online.requests.length, 0)
  assert.equal(
    (await student.request.patch('/api/online/OPN-001', { data: { action: 'approve' } })).status(),
    404,
  )
  await admin.reload()
  await btn(admin, 'Review').click()
  await dialog(admin).getByLabel('Decision').selectOption('decline')
  await dialog(admin).getByLabel('Response to payer').fill('Incorrect reference')
  await submit(admin, 'Save decision')
  await parent.reload()
  await parent.getByText('Incorrect reference').waitFor()
  await student.reload()
  await btn(student, 'Pay fee').click()
  await dialog(student).getByLabel('Transaction reference').fill('Transfer-12346')
  await submit(student, 'Submit transfer')
  await admin.setViewportSize({ width: 360, height: 780 })
  await admin.reload()
  await btn(admin, 'Review').click()
  await dialog(admin).getByLabel('Decision').selectOption('approve')
  await submit(admin, 'Save decision')
  await admin.locator('.online-row').filter({ hasText: 'Transfer-12346' }).getByText('Approved').waitFor()
  await layout(admin)
  await student.reload()
  await student.getByText('No outstanding fees').waitFor()
  await student.getByText('PAY-001').waitFor()
  const payment = (await state(student)).learning.fees[0].payments[0]
  assert.equal(payment.amountMinor, 10500)
  assert.equal(payment.reference, 'Transfer Transfer-12346')

  // Keep both sides of the hosted checkout in this process. Neither a
  // provider API request nor a browser request leaves the test machine.
  process.env.STRIPE_SECRET_KEY = 'sk_test_' + randomBytes(12).toString('hex')
  process.env.SCHOOL_URL = 'https://school.example'
  const checkout = {
    id: 'cs_test_classwell',
    mode: 'payment',
    livemode: false,
    amount_total: fee.amountMinor,
    currency: 'pkr',
    status: 'open',
    url: 'https://checkout.stripe.com/c/pay/cs_test_classwell',
  }
  let returnUrl
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
      assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions')
      checkout.client_reference_id = options.body.get('client_reference_id')
      returnUrl = new URL(options.body.get('success_url'))
    } else {
      assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions/' + checkout.id)
    }
    return Response.json(checkout)
  }
  await student.route('**/*', (route) => {
    const url = route.request().url()
    if (url === checkout.url) return route.fulfill({ contentType: 'text/html', body: '<p>Test checkout</p>' })
    if (new URL(url).origin === baseURL) return route.continue()
    return route.abort()
  })
  assert.ok((await admin.request.post('/api/fees', { data: { ...fee, name: 'Card fee' } })).ok())
  await admin.reload()
  await btn(admin, 'Payment settings').click()
  await dialog(admin).getByLabel('Stripe Checkout').check()
  await submit(admin, 'Save settings')
  await student.goto('/#myfees')
  await student.reload()
  await student.getByRole('link', { name: /Pay with Stripe for Card fee/ }).click()
  await dialog(student)
    .getByText(/FEE-002/)
    .waitFor()
  await layout(student)
  await btn(dialog(student), 'Continue to Stripe').click()
  await student.getByText('Test checkout').waitFor()
  assert.equal(returnUrl.origin, process.env.SCHOOL_URL)
  Object.assign(checkout, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_test123' })
  await student.goto(returnUrl.pathname + returnUrl.search + returnUrl.hash)
  await student.getByText('PAY-002').waitFor()
  await student.getByText('No outstanding fees').waitFor()
  const originalPayments = (await state(student)).online.requests
  assert.equal(originalPayments[0].status, 'Approved')
  assert.equal(new URL(student.url()).search, '')

  // The wallet uses a distinct return token, makes one deposit and leaves fee receipts untouched.
  Object.assign(checkout, {
    id: 'cs_test_wallet',
    amount_total: 50000,
    status: 'open',
    payment_status: 'unpaid',
    payment_intent: null,
  })
  await student.goto('/#wallet')
  await student.getByRole('link', { name: 'Add funds by card' }).click()
  await dialog(student).getByLabel('Amount to add').fill('500')
  await layout(student)
  await btn(dialog(student), 'Continue to Stripe').click()
  await student.getByText('Test checkout').waitFor()
  assert.ok(returnUrl.searchParams.has('walletPayment'))
  const walletPath = returnUrl.pathname + returnUrl.search + returnUrl.hash
  Object.assign(checkout, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_wallet' })
  await student.goto(walletPath)
  await student.getByText('Wallet credit · WLT-001').waitFor()
  await student.goto(walletPath)
  await student.getByText('Wallet credit · WLT-001').waitFor()
  const funded = await state(student)
  assert.equal(funded.treasury.entries.length, 1)
  assert.equal(funded.treasury.entries[0].amountMinor, 50000)
  assert.deepEqual(funded.online.requests, originalPayments)
  await layout(student)

  // Partial payments operate independently of held wallet credit.
  assert.ok((await admin.request.post('/api/fees', { data: { ...fee, name: 'Art fee' } })).ok())
  await admin.reload()
  await btn(admin, 'Payment settings').click()
  await dialog(admin).getByLabel('Simulate card payments').check()
  assert.equal(await dialog(admin).getByLabel('Stripe Checkout').isChecked(), false)
  await submit(admin, 'Save settings')
  await parent.reload()
  await btn(parent, 'Pay fee').click()
  await dialog(parent).getByLabel('Amount to pay').fill('106')
  assert.ok(await btn(dialog(parent), 'Simulate payment').isDisabled())
  await dialog(parent).getByLabel('Amount to pay').fill('40.25')
  await dialog(parent).getByText('Balance after payment · PKR 64.75').waitFor()
  await submit(parent, 'Simulate payment')
  await parent.getByText('PAY-003').waitFor()
  await admin.reload()
  const art = admin.locator('.online-row').filter({ hasText: 'Art fee' })
  await btn(art, 'Refund').click()
  await dialog(admin).getByLabel('Refund amount').fill('9.99')
  await dialog(admin).getByLabel('Reason shared with payer').fill('Returned materials')
  await dialog(admin).getByLabel('I confirm this partial refund.').check()
  await submit(admin, 'Simulate refund')
  await art.getByText('Net paid · PKR 30.26').waitFor()
  await art.locator('summary').click()
  await art.getByText(/Returned materials/).waitFor()
  await layout(admin)
  await parent.reload()
  await parent.getByText('Partially refunded · PKR 9.99').waitFor()
  await layout(parent)
  assert.equal((await state(parent)).online.balances[0].balanceMinor, 7474)
  assert.equal(
    (await state(student)).learning.fees
      .find((f) => f.name === 'Art fee')
      .payments.filter((p) => !p.voided)[0].amountMinor,
    3026,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Passed settings, transfers, receipts, hosted checkout, partial card payments and refunds, family controls and mobile layouts.',
  )
} finally {
  await browser?.close()
  server.close()
}
