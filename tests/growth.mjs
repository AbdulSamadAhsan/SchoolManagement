// Disposable accounts, database and synthetic speech. Run after npm run build.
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
    const p = await browser.newPage({ baseURL, viewport: { width: 360, height: 820 } })
    p.on('pageerror', (err) => errors.push(err.message))
    p.setDefaultTimeout(24000)
    const response = await p.request.post('/api/login', { data: accounts[role] })
    assert.ok(response.ok())
    await p.goto('/#insights')
    await p.getByRole('heading', { name: 'Insights & planning' }).waitFor()
    return p
  }
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  async function fit(p) {
    await p.evaluate(() => document.fonts.ready)
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      p.url() + ' overflows',
    )
  }
  const page = await open('admin')
  await page.getByRole('heading', { name: 'Attendance & student support' }).waitFor()
  await fit(page)
  for (const [label, heading] of [
    ['Financial forecast', 'Cash flow outlook'],
    ['Timetable', 'Timetable suggestions'],
    ['Route planning', 'Route suggestions'],
  ]) {
    await button(page.locator('.gr-tabs').first(), label).click()
    await page.getByRole('heading', { name: heading }).waitFor()
    await fit(page)
  }
  await page.goto('/#network')
  await button(page, 'Compare schools').click()
  await page.getByText('Main school', { exact: true }).waitFor()
  await fit(page)
  await page.goto('/#oversight')
  await button(page, 'Set target').click()
  await page.getByLabel('Responsible person').fill('Principal')
  await page.getByLabel('Target percentage').fill('95')
  await button(page, 'Save target').click()
  await page.getByText(/Target 95%/).waitFor()
  await fit(page)
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        if (this.lang !== 'ur-PK') throw new Error()
        this.onresult({ results: [[{ transcript: 'حاضری' }]] })
        this.onend()
      }
      abort() {}
    }
  })
  await page.goto('/#assistant')
  await page.reload()
  await page.getByLabel('Voice and Gemini language').selectOption('Urdu')
  await button(page, 'Dictate').click()
  assert.equal(await page.getByLabel('Your question').inputValue(), 'حاضری')
  await button(page, 'School only').click()
  await page.locator('.cw-ai-question').first().waitFor()
  await fit(page)
  const teacher = await open('teacher')
  await button(teacher, 'Textbook questions').click()
  await teacher
    .getByLabel('Upload textbook')
    .setInputFiles({
      name: 'chapter.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Evaporation changes liquid water to water vapor.'),
    })
  await button(teacher, 'Create local draft').click()
  assert.match(await teacher.getByLabel('Draft for teacher review').inputValue(), /Answer key/)
  await fit(teacher)
  await button(teacher, 'Assignment review').click()
  await teacher.getByLabel('Anonymized answer').fill('Sunlight')
  await teacher.getByLabel(/Expected concepts/).fill('Sunlight, oxygen')
  await button(teacher, 'Create local draft').click()
  assert.match(await teacher.getByLabel('Draft for teacher review').inputValue(), /50\/100/)
  await fit(teacher)
  for (const role of ['parent', 'student']) {
    const p = await open(role)
    await p.getByRole('heading', { name: 'Personal study suggestions' }).waitFor()
    assert.equal(await button(p, 'Financial forecast').count(), 0)
    await fit(p)
    if (role === 'student') {
      await p.goto('/#renewals')
      await p.getByRole('heading', { name: 'Library renewals' }).waitFor()
      await fit(p)
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed school comparison, targets, local planning, drafts, speech input and family screens at mobile width.',
  )
} finally {
  await browser?.close()
  server.close()
}
