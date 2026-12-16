// Exercise three independent browser sessions against an in-memory school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium, request } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const account = (role) => ({ email: role + '@example.test', password: randomBytes(3).toString('hex') })
const admin = account('admin')
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
let browser, setup
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  setup = await request.newContext({ baseURL })
  const accounts = { teacher: account('teacher'), student: account('student'), parent: account('parent') }
  for (const [path, data] of [
    ['login', admin],
    ['classes', { name: 'Maple' }],
    ['subjects', { name: 'Math', classIds: ['CLS-001'] }],
    ['teachers', { ...accounts.teacher, name: 'Ava', subjectIds: ['SUB-001'] }],
    ['students', { ...accounts.student, name: 'Sam', classId: 'CLS-001' }],
    ['parents', { ...accounts.parent, name: 'Luis', studentIds: ['STU-001'] }],
  ]) {
    const res = await setup.post('/api/' + path, { data })
    assert.ok(res.ok(), path + ' failed')
  }
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function login(role) {
    const page = await browser.newPage({
      baseURL,
      viewport: { width: role === 'teacher' ? 1320 : 360, height: 832 },
    })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.message))
    const login = await page.request.post('/api/login', { data: accounts[role] })
    assert.ok(login.ok())
    await page.goto('/#quizzes')
    await page.getByRole('heading', { name: 'Online quizzes', exact: true }).waitFor()
    return page
  }
  function button(where, name) {
    return where.getByRole('button', { name, exact: true })
  }
  async function submit(page, name) {
    const dialog = page.getByRole('dialog')
    await button(dialog, name).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function width(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const dialog = page.getByRole('dialog')
    if (await dialog.isVisible()) {
      const rect = await dialog.boundingBox()
      assert.ok(rect.x >= 0 && rect.x + rect.width <= page.viewportSize().width)
    }
  }
  const teacher = await login('teacher')
  const dialog = teacher.getByRole('dialog')
  await button(teacher, 'Create quiz').click()
  await dialog.getByLabel('Title').fill('Arithmetic')
  await dialog.getByLabel('Question text').fill('What is two plus two?')
  await dialog.getByRole('textbox', { name: 'Choice 1', exact: true }).fill('Four')
  await dialog.getByRole('textbox', { name: 'Choice 2', exact: true }).fill('Five')
  await dialog.getByLabel('Correct answer').selectOption('0')
  await dialog.getByLabel('Points').fill('5')
  await teacher.setViewportSize({ width: 360, height: 780 })
  await width(teacher)
  await submit(teacher, 'Save draft')
  await button(teacher, 'Publish quiz').click()
  await submit(teacher, 'Publish quiz')
  const student = await login('student')
  const attempt = student.getByRole('dialog')
  await button(student, 'Take quiz').click()
  await student.route('**/api/attempts', (route) => route.abort(), { times: 1 })
  await attempt.getByRole('radio', { name: 'Five' }).check()
  await attempt.getByText(/Autosave interrupted/).waitFor()
  await student.evaluate(() => window.dispatchEvent(new Event('online')))
  await attempt.getByText(/Saved at/).waitFor()
  await student.reload()
  await button(student, 'Resume quiz').click()
  assert.ok(await attempt.getByRole('radio', { name: 'Five' }).isChecked())
  await attempt.getByRole('radio', { name: 'Four' }).check()
  await attempt.getByText(/Saved at/).waitFor()
  await submit(student, 'Save and exit')
  await button(student, 'Resume quiz').click()
  assert.ok(await attempt.getByRole('radio', { name: 'Four' }).isChecked())
  await width(student)
  await submit(student, 'Submit quiz')
  await student.getByText(/Waiting for your teacher/).waitFor()
  assert.equal(await button(student, 'Take quiz').count(), 0)
  const parent = await login('parent')
  await parent.getByText('No quizzes yet').waitFor()
  await teacher.reload()
  await button(teacher, 'Review quiz').click()
  await dialog.getByText(/5 \/ 5/).waitFor()
  await width(teacher)
  await teacher.keyboard.press('Escape')
  await button(teacher, 'Release results').click()
  await submit(teacher, 'Release results')
  for (const page of [student, parent]) {
    await page.reload()
    await page.getByText(/5 \/ 5/).waitFor()
    await width(page)
  }
  assert.equal(await button(parent, 'Review answers').count(), 0)
  await button(student, 'Review answers').click()
  await attempt.getByText(/Selected/).waitFor()
  await width(student)
  assert.deepEqual(errors, [])
  console.log(
    'Online quiz publication, autosave retry and recovery, submissions, grading, results and family access passed.',
  )
} finally {
  await browser?.close()
  await setup?.dispose()
  server.close()
}
