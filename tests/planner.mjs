// Disposable accounts and in-memory database. Run after npm run build.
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
    await p.goto('/#updates')
    await p.getByRole('heading', { name: 'Class updates', exact: true }).waitFor()
    return p
  }
  const page = await open('teacher')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const articles = page.getByRole('article')
  async function create(type, title, studentId) {
    await button('Add update').click()
    await dialog.getByLabel('Update type').selectOption(type)
    await dialog.getByRole('combobox', { name: 'Class', exact: true }).selectOption('CLS-001')
    await dialog.getByRole('combobox', { name: 'Subject', exact: true }).selectOption('SUB-001')
    if (studentId) {
      await dialog.getByRole('combobox', { name: 'Student', exact: true }).selectOption(studentId)
      await dialog.getByLabel('Category').selectOption('Praise')
    }
    await dialog.getByLabel('Title').fill(title)
    await dialog.locator('[name="details"]').fill('First example.\nNext idea.')
    if (type === 'lesson') await dialog.getByLabel('Learning objectives').fill('Read tables')
    else await dialog.getByLabel('Visibility').selectOption('published')
    await button(type === 'lesson' ? 'Save draft' : 'Publish update', dialog).click()
    await articles.getByText(title, { exact: true }).waitFor()
  }
  async function width(p) {
    for (const width of [320, 390, 744, 918, 1250]) {
      await p.setViewportSize({ width, height: 810 })
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Horizontal overflow at ' + width,
      )
    }
  }
  // Switching a private remark to a class announcement requires a fresh
  // publishing choice before anyone else can see its contents.
  await button('Add update').click()
  await dialog.getByLabel('Update type').selectOption('remark')
  await dialog.getByLabel('Visibility').selectOption('published')
  await dialog.getByLabel('Update type').selectOption('announcement')
  assert.equal(await dialog.getByLabel('Visibility').inputValue(), 'draft')
  await button('Cancel', dialog).click()
  await create('lesson', 'Plan for Monday')
  await create('announcement', 'New materials')
  await create('remark', 'Very good', 'STU-001')
  await create('remark', 'Classmate only', 'STU-002')
  await width(page)
  for (const role of ['student', 'parent']) {
    const p = await open(role)
    assert.equal(await p.getByRole('article').count(), 2)
    assert.ok(await p.getByText('Very good').isVisible())
    assert.ok(await p.getByText('New materials').isVisible())
    assert.equal(await button('Add update', p).count(), 0)
    assert.equal((await p.request.post('/api/updates', { data: {} })).status(), 403)
    await width(p)
    await p.close()
  }
  await button('Edit update Plan for Monday').click()
  await dialog.getByLabel('Visibility').selectOption('published')
  await button('Publish update', dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByLabel('Search updates').fill('tables')
  assert.equal(await articles.count(), 1)
  const student = await open('student')
  await student.getByText('Plan for Monday').waitFor()
  await button('Delete update Plan for Monday').click()
  await button('Delete update', dialog).click()
  await page.getByText('No matching updates').waitFor()
  await student.reload()
  await student.getByText('Very good').waitFor()
  assert.equal(await student.getByRole('article').count(), 2)
  assert.deepEqual(errors, [])
  console.log(
    'Passed lesson drafting, publication, deletion, class announcements, student privacy and linked-parent scope.',
  )
} finally {
  await browser?.close()
  server.close()
}
