import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium, request } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
process.env.CLASSWELL_AI = ''
const account = (role) => ({ email: role + '@example.test', password: randomBytes(3).toString('hex') })
const admin = account('admin')
const teacher = account('teacher')
const student = account('student')
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
let browser, setup
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  setup = await request.newContext({ baseURL })
  for (const [path, data] of [
    ['login', admin],
    ['classes', { name: 'Birch' }],
    ['subjects', { name: 'Math', classIds: ['CLS-001'] }],
    ['teachers', { ...teacher, name: 'Ava', subjectIds: ['SUB-001'] }],
    ['students', { ...student, name: 'Sam', classId: 'CLS-001' }],
  ]) {
    const res = await setup.post('/api/' + path, { data })
    assert.ok(res.ok(), path + ' failed')
  }
  assert.equal(
    (await setup.post('/api/coach', { data: { kind: 'study', mode: 'local', question: '2+2' } })).status(),
    403,
  )
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function login(data, route) {
    const page = await browser.newPage({
      baseURL,
      viewport: { width: 360, height: 830 },
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok((await page.request.post('/api/login', { data })).ok())
    await page.goto('/#' + route)
    return page
  }
  const button = (where, name) => where.getByRole('button', { name, exact: true }).click()
  const submit = async (dialog, name) => {
    await button(dialog, name)
    await dialog.waitFor({ state: 'hidden' })
  }
  const state = async (page) => (await page.request.get('/api/state')).json()
  const width = async (page) =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const staff = await login(teacher, 'questions')
  const bank = staff.getByRole('main')
  const editor = staff.getByRole('dialog')
  await button(bank, 'Generate questions')
  await bank.getByLabel('Topic for drafts').fill('Addition')
  await button(bank, 'Create drafts')
  await button(bank, 'Review draft 1')
  assert.equal(await editor.getByLabel('Question text').inputValue(), 'Calculate 24 + 3.')
  assert.equal(await editor.getByLabel('Model answer').inputValue(), '27')
  assert.deepEqual((await state(staff)).faculty.questions, [])
  await editor.getByLabel('Question text').fill('What is 24 plus 3?')
  await submit(editor, 'Save question')
  await bank.getByText('What is 24 plus 3?').waitFor()
  await width(staff)
  assert.equal((await state(staff)).faculty.questions[0].answer, '27')
  const pupil = await login(student, 'mentor')
  const help = pupil.getByRole('main')
  const dialog = pupil.getByRole('dialog')
  await button(help, 'Photosynthesis')
  await button(help, 'Get study help')
  await help.getByText(/Plants use light energy/).waitFor()
  await help.getByText('Show answer').click()
  await help.getByText(/Water alone cannot/).waitFor()
  await width(pupil)
  await button(help, 'New goal')
  for (const [name, value] of Object.entries({
    title: 'Book club',
    unit: 'pages',
    target: '15',
    progress: '6',
    dueDate: '2030-03-14',
  })) {
    await dialog.locator('[name="' + name + '"]').fill(value)
  }
  await submit(dialog, 'Save goal')
  await help.getByText('6 of 15 pages').waitFor()
  await button(help, 'Update Book club')
  await dialog.locator('[name="progress"]').fill('15')
  await submit(dialog, 'Save goal')
  await help.getByText('Complete', { exact: true }).waitFor()
  await width(pupil)
  await button(help, 'Career guidance')
  await button(help, 'Telling stories')
  await button(help, 'Request counseling')
  assert.equal(await dialog.locator('[name="pathway"]').inputValue(), 'Media and communication')
  await dialog.locator('[name="teacherId"]').selectOption('TCH-001')
  const question = 'How can I practise writing?'
  await dialog.locator('[name="question"]').fill(question)
  await submit(dialog, 'Send request')
  await help.getByText(question).waitFor()
  await width(pupil)
  await staff.goto('/#careers')
  await bank.getByText(question).waitFor()
  await button(bank, 'Reply')
  const answer = 'Write a review for the next school newsletter.'
  await editor.locator('[name="response"]').fill(answer)
  await submit(editor, 'Send advice')
  await bank.getByText(answer).waitFor()
  assert.equal((await state(staff)).mentor.goals, undefined)
  await pupil.reload()
  await help.getByText(answer).waitFor()
  await width(pupil)
  await pupil.goto('/#mentor')
  await button(help, 'Remove Book club')
  await submit(dialog, 'Remove goal')
  await help.getByText('No goals yet').waitFor()
  // Simulate the configured UI without enabling an external provider.
  const sample = await state(pupil)
  sample.mentor.ai = true
  const sent = []
  await pupil.route('**/api/state', (route) => route.fulfill({ json: sample }))
  await pupil.route('**/api/coach', (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({
      json: { mode: 'ai', explanation: 'Mock explanation', practice: 'Mock practice', answer: 'Mock answer' },
    })
  })
  await pupil.reload()
  await help.getByLabel('Answer source').selectOption('ai')
  const consent = help.getByRole('checkbox', { name: /I agree to send/ })
  const ask = help.getByRole('button', { name: 'Get study help' })
  await help.getByLabel('Your study question').fill('What is area?')
  assert.ok(await ask.isDisabled())
  await consent.check()
  assert.ok(await ask.isEnabled())
  await help.getByLabel('Your study question').fill('What is perimeter?')
  assert.ok(await ask.isDisabled())
  await consent.check()
  await ask.click()
  await help.getByText('Mock explanation').waitFor()
  assert.ok(await ask.isDisabled())
  assert.deepEqual(sent, [
    { kind: 'study', question: 'What is perimeter?', notes: '', mode: 'ai', consent: true },
  ])
  await width(pupil)
  assert.deepEqual(errors, [])
  console.log('Question drafts, study help, private goal updates and career counseling passed.')
} finally {
  await browser?.close()
  await setup?.dispose()
  server.close()
}
