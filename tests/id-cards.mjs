// Build first. This test prints only the generated sample school to an in-memory PDF.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

const bootstrap = {}
const password = randomBytes(3).toString('hex')
for (const role of ['admin', 'student', 'teacher', 'parent']) {
  const email = role + '@classwell.example'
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
    viewport: { width: 1366, height: 900 },
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const select = (name) => page.getByRole('checkbox', { name: 'Select ' + name, exact: true })
  const print = button('Print / Save PDF')
  const preview = page.getByRole('region', { name: 'Card preview' }).getByRole('article')
  const search = page.getByLabel('Search students')
  async function printCards(ids) {
    await page.emulateMedia({ media: 'print' })
    const articles = page.getByRole('article')
    assert.equal(await articles.count(), ids.length)
    const cards = await articles.allTextContents()
    for (const [index, id] of ids.entries()) {
      assert.ok(cards[index].includes(id), 'Missing printed ID ' + id)
      assert.ok(!cards[index].includes('@'), 'ID cards must not include personal email addresses')
    }
    assert.equal(await page.getByRole('navigation').count(), 0)
    assert.equal(await print.count(), 0)
    const size = await articles.first().boundingBox()
    assert.ok(Math.abs(size.width - (85.6 * 96) / 25.4) < 1 && Math.abs(size.height - (54 * 96) / 25.4) < 1)
    const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true })
    const pages = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)
    assert.equal(pages.length, Math.ceil(ids.length / 8))
    await page.emulateMedia({ media: 'screen' })
  }

  await page.goto('/')
  await page.getByLabel('Email address').fill('admin@classwell.example')
  await page.locator('input[name="password"]').fill(password)
  await button('Sign in').click()
  await expandModules(page)
  await button('ID cards').click()
  await page.getByRole('heading', { name: 'ID cards' }).waitFor()
  assert.ok(await print.isDisabled())
  const data = await (await page.request.get('/api/state')).json()
  const year = data.academicSessions.find((s) => s.active).name
  const student = data.students.find((s) => s.id === 'STU-001')
  const teacher = data.teachers.find((t) => t.id === 'TCH-001')
  const grade = data.classes.find((c) => c.id === student.classId)
  const subject = data.subjects.find((s) => s.id === teacher.subjectIds[0])
  await search.fill(student.id)
  await select(student.name).check()
  const text = await preview.innerText()
  for (const value of [student.id, student.name, year, grade.name]) assert.ok(text.includes(value))
  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.printCalled = 'yes'
    }
  })
  await print.click()
  assert.equal(await page.locator('html').getAttribute('data-print-called'), 'yes')
  await printCards([student.id])

  await search.fill('')
  await page.getByLabel('Class', { exact: true }).selectOption(grade.id)
  await select('all results').check()
  const classmates = data.students
    .filter((s) => s.classId === grade.id && s.id !== student.id)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
  await button('Teacher cards').click()
  await page.getByLabel('Subject', { exact: true }).selectOption(subject.id)
  await page.getByLabel('Search teachers').fill(teacher.name)
  await select(teacher.name).check()
  assert.ok((await preview.innerText()).includes(subject.name))
  await preview.locator('img').evaluateAll((images) => Promise.all(images.map((img) => img.decode())))
  await button('Previous card').click()
  assert.ok((await preview.innerText()).includes(classmates.at(-1).name))
  await button('Next card').click()
  assert.ok((await preview.innerText()).includes(teacher.name))
  await printCards([student.id, ...classmates.map((s) => s.id), teacher.id])

  for (const width of [320, 390, 740, 741, 901, 1100, 1440]) {
    await page.setViewportSize({ width, height: 830 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    const box = await preview.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= width)
  }
  await button('Clear selection').click()
  assert.ok(await print.isDisabled())
  await button('Select this card').click()
  await printCards([teacher.id])
  await button('Remove card').click()
  assert.ok(await print.isDisabled())
  await button('Dashboard').click()
  await print.waitFor({ state: 'hidden' })
  await page.emulateMedia({ media: 'print' })
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).page), 'identity-cards')
  assert.equal(await page.locator('.idc-sheet').count(), 0)
  assert.ok(await page.getByRole('main').isVisible())
  assert.deepEqual(errors, [])
  console.log('Passed single and mixed ID card checks, mobile layouts and PDF pagination.')
} finally {
  await browser?.close()
  server.close()
}
