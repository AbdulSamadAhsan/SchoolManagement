// Disposable accounts, database and in-memory PDFs. Run after npm run build.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

const bootstrap = {}
const accounts = {}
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
  const baseURL = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function open(role) {
    const p = await browser.newPage({ baseURL })
    p.setDefaultTimeout(8500)
    p.on('pageerror', (error) => errors.push(error.message))
    assert.ok((await p.request.post('/api/login', { data: accounts[role] })).ok())
    await p.goto('/#notices')
    await p.getByRole('heading', { name: 'Notice board', exact: true }).waitFor()
    return p
  }
  const page = await open('admin')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  async function width(p) {
    for (const width of [320, 390, 741, 915, 1380]) {
      await p.setViewportSize({ width, height: 820 })
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Horizontal overflow at ' + width,
      )
    }
  }
  async function pdf(p) {
    await p.emulateMedia({ media: 'print' })
    assert.equal(await p.getByRole('navigation').count(), 0)
    assert.equal(await p.getByRole('button').count(), 0)
    assert.equal(await p.getByRole('article').count(), 1)
    const bytes = await p.pdf({ preferCSSPageSize: true })
    assert.equal(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 1)
    await p.emulateMedia({ media: 'screen' })
  }
  await button('Add notice').click()
  await dialog.getByLabel('Title').fill('Science fair')
  await dialog.getByLabel('Message').fill('Today in the hall.\nBring models.')
  await dialog.getByLabel('Audience').selectOption('student')
  await dialog.getByLabel('Publish date').fill('9999-05-02')
  await button('Schedule notice', dialog).click()
  await page.getByRole('article').getByText('Scheduled').waitFor()
  await button('Edit notice Science fair').click()
  await dialog.getByLabel('Publish date').fill('2000-05-02')
  await button('Save changes', dialog).click()
  await page.getByRole('article').getByText('Published').waitFor()
  await width(page)
  await page.goto('/#certificates')
  await button('Issue certificate').click()
  await dialog.getByLabel('Recipient', { exact: true }).selectOption('STU-001')
  await button('Issue certificate', dialog).click()
  await page.getByRole('article', { name: 'Certificate CRT-001' }).waitFor()
  await width(page)
  await pdf(page)
  await button('Issue certificate').click()
  await dialog.getByLabel('Recipient', { exact: true }).selectOption('STU-002')
  await dialog.getByLabel('Certificate title').fill('T'.repeat(80))
  await dialog.getByLabel('Statement').fill('M'.repeat(400))
  await dialog.getByLabel('Signatory').fill('X'.repeat(120))
  await button('Issue certificate', dialog).click()
  await page.getByRole('article', { name: 'Certificate CRT-002' }).waitFor()
  await pdf(page)
  await width(page)
  for (const role of ['student', 'parent']) {
    const reader = await open(role)
    const notices = reader.getByRole('article')
    assert.equal(await notices.count(), role === 'student' ? 1 : 0)
    assert.equal(await button('Add notice', reader).count(), 0)
    assert.equal((await reader.request.post('/api/certificates', { data: {} })).status(), 403)
    await reader.goto('/#services')
    await button('Certificates', reader.getByRole('main')).click()
    await reader.getByRole('article', { name: 'Certificate CRT-001' }).waitFor()
    assert.equal(await reader.getByText('CRT-002', { exact: false }).count(), 0)
    assert.equal(await button('Revoke certificate', reader).count(), 0)
    await pdf(reader)
    await reader.close()
  }
  await button('Revoke certificate').click()
  await dialog.getByLabel('Reason').fill('Duplicate')
  await button('Revoke certificate', dialog).click()
  await page.getByRole('article').getByText('Revoked', { exact: true }).waitFor()
  assert.equal(await button('Print / Save PDF').count(), 0)
  await button('Issue certificate').click()
  await dialog.getByLabel('Template').selectOption({ label: 'School Completion Certificate' })
  await dialog.getByLabel('Recipient', { exact: true }).selectOption('STU-001')
  await dialog.getByLabel('Qualification').fill('High School Diploma')
  await button('Issue certificate', dialog).click()
  const completion = page.getByRole('article', { name: 'Certificate CRT-003' })
  await completion.getByText('School Completion Certificate').waitFor()
  await completion.getByText(/High School Diploma/).waitFor()
  await pdf(page)
  await page.goto('/#notices')
  await button('Delete notice Science fair').click()
  await button('Delete notice', dialog).click()
  await page.getByText('No notices yet').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed notice scheduling, targeting, editing, deletion, certificates, family printing, PDF pagination and revocation.',
  )
} finally {
  await browser?.close()
  server.close()
}
