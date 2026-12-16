// Disposable accounts, simulated media inputs, intercepted Wikipedia responses.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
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
  const accounts = {
    teacher: account('teacher'),
    student: account('student'),
    peer: account('peer'),
    writer: account('writer'),
  }
  for (const [path, data] of [
    ['login', admin],
    ['classes', { name: 'Maple' }],
    ['subjects', { name: 'Math', classIds: ['CLS-001'] }],
    ['teachers', { ...accounts.teacher, name: 'Ava', subjectIds: ['SUB-001'] }],
    ['students', { ...accounts.student, name: 'Sam', classId: 'CLS-001' }],
    ['students', { ...accounts.peer, name: 'Kai', classId: 'CLS-001' }],
    ['students', { ...accounts.writer, name: 'Vic', classId: 'CLS-001' }],
  ]) {
    const res = await setup.post('/api/' + path, { data })
    assert.ok(res.ok(), path + ' failed')
  }
  const { academicSessions } = await (await setup.get('/api/state')).json()
  const session = academicSessions.find((s) => s.active)
  const lesson = { sessionId: session.id, subjectId: 'SUB-001', classId: 'CLS-001' }
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const errors = []
  const queries = []
  const phrase = 'The process begins by dividing all pieces into two equal groups.'
  async function login(role) {
    const page = await browser.newPage({
      baseURL,
      viewport: { width: role === 'teacher' ? 1280 : 360, height: 820 },
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(25000)
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === baseURL || url.protocol === 'blob:') return route.continue()
      if (url.hostname === 'en.wikipedia.org') {
        queries.push(url.searchParams.get('gsrsearch'))
        return route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { query: { pages: [{ pageid: 1, title: 'Division', extract: phrase }] } },
        })
      }
      return route.abort()
    })
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    return page
  }
  const button = (where, name) => where.getByRole('button', { name, exact: true })
  const state = async (page) => (await page.request.get('/api/state')).json()
  async function layout(page) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const dialog = page.getByRole('dialog')
    if (await dialog.isVisible()) assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  const teacher = await login('teacher')
  const student = await login('student')
  const dialog = teacher.getByRole('dialog')
  const click = (name) => button(dialog, name).click()
  const submit = async (name) => {
    await layout(teacher)
    await click(name)
    await dialog.waitFor({ state: 'hidden' })
  }
  const upload = await teacher.request.post('/api/coursework', {
    data: {
      ...lesson,
      title: 'Report',
      details: 'Explain the process.',
      dueDate: session.endDate,
      type: 'assignment',
    },
  })
  assert.ok(upload.ok())
  const [task] = (await upload.json()).coursework
  const print = await browser.newPage()
  await print.setContent('<p>' + phrase + '</p>')
  const files = [
    ['student', 'Report.txt', Buffer.from(phrase)],
    ['peer', 'Report.pdf', await print.pdf()],
    [
      'writer',
      'Report.docx',
      Buffer.from(
        zipSync({
          'word/document.xml': strToU8(
            '<w:document xmlns:w="urn:test"><w:p><w:r><w:t>' + phrase + '</w:t></w:r></w:p></w:document>',
          ),
        }),
      ),
    ],
  ]
  for (const [role, name, bytes] of files) {
    const page = role === 'student' ? student : await login(role)
    const result = await page.request.post('/api/submissions', {
      data: { courseworkId: task.id, file: { name, data: bytes.toString('base64') } },
    })
    assert.ok(result.ok())
  }
  await teacher.goto('/#homework')
  await button(teacher, 'Grading rubrics').click()
  await click('New rubric')
  await dialog.getByLabel('Rubric title').fill('Research')
  await dialog.getByLabel('Criterion 1', { exact: true }).fill('Evidence')
  await dialog.getByLabel('Criterion 2', { exact: true }).fill('Writing')
  await click('Save rubric')
  await dialog.getByText('Research', { exact: true }).waitFor()
  await submit('Done')
  await button(teacher, 'View submissions (3)').click()
  await click('Check for plagiarism')
  await click('Include files')
  await dialog.getByText('3 of 3 files included.').waitFor()
  await dialog.getByText(/3 pairs with at least three/).waitFor()
  await dialog.getByText('Check internet sources').click()
  await click('Preview first ten words')
  assert.deepEqual(queries, [])
  assert.equal(await button(dialog, 'Search and compare').isEnabled(), false)
  await dialog.getByLabel(/I have permission to share/).check()
  await click('Search and compare')
  await dialog.getByText(/8 shared four-word phrases/).waitFor()
  assert.deepEqual(queries, [phrase.split(' ').slice(0, 10).join(' ')])
  const sam = dialog.locator('.cw-response').filter({ hasText: 'Sam' })
  await button(sam, 'Grade submission').click()
  await sam.getByLabel('Grading method').selectOption({ label: 'Research' })
  await sam.getByLabel(/Evidence/).fill('53')
  await sam.getByLabel(/Writing/).fill('39')
  await sam.getByText('Total score · 92/100').waitFor()
  await button(sam, 'Save feedback').click()
  await sam.getByText('Grade · 92/100').waitFor()
  await submit('Done')
  await student.goto('/#homework')
  await button(student, 'View details').click()
  const studentDialog = student.getByRole('dialog')
  await studentDialog.getByText('53/60', { exact: true }).waitFor()
  await layout(student)
  await button(studentDialog, 'Close').click()

  await teacher.goto('/#quizzes')
  await button(teacher, 'Create quiz').click()
  await dialog.getByLabel('Title').fill('Arithmetic')
  await dialog.getByLabel(/Question order/).selectOption('random')
  for (let i = 0; i < 2; i++) {
    if (i) await click('Add question')
    const question = dialog.locator('.qz-question').nth(i)
    await question.getByLabel('Question text').fill('What is 1 + ' + i + '?')
    await question.getByLabel('Choice 1', { exact: true }).fill('1')
    await question.getByLabel('Choice 2', { exact: true }).fill('2')
    await question.getByLabel('Correct answer').selectOption(String(i))
  }
  await submit('Save draft')
  assert.equal((await state(teacher)).quizzes[0].shuffle, true)
  await teacher.setViewportSize({ width: 360, height: 820 })
  await teacher.goto('/#classroom')
  await button(teacher, 'Add recording').click()
  await dialog.getByLabel('Class and subject').selectOption('CLS-001/SUB-001')
  await dialog.getByLabel('Lesson title').fill('Private lecture')
  await dialog.getByLabel('Recording source').selectOption('record')
  await dialog.getByLabel(/permission to record/).check()
  await click('Start recording')
  await button(dialog, 'Stop recording').waitFor()
  await dialog.getByText(/Recording · [1-9]/).waitFor()
  await click('Stop recording')
  await dialog.getByText(/Preview ·/).waitFor()
  await submit('Publish recording')
  await student.goto('/#classroom')
  await student.reload()
  await button(student, 'Recordings').click()
  await button(student, 'Watch').click()
  const recording = studentDialog.locator('video')
  await recording.waitFor()
  assert.match(await recording.getAttribute('src'), /^blob:/)
  await recording.evaluate((video) => video.play())
  await layout(student)
  await button(studentDialog, 'Close').click()
  const first = (await state(teacher)).connect.lessons[0].video
  const readPart = () =>
    student.request.post('/api/lectures', { data: { action: 'read', id: first.id, index: 0 } })
  const bytes = Buffer.from((await (await readPart()).json()).data, 'base64')
  await button(teacher, 'Recordings').click()
  await button(teacher, 'Edit lesson').click()
  assert.equal(await dialog.getByLabel('Recording source').inputValue(), 'retain')
  await dialog.getByLabel('Recording source').selectOption('file')
  await dialog
    .getByLabel('Video file')
    .setInputFiles({ name: 'Lecture.webm', mimeType: 'video/webm', buffer: bytes })
  await submit('Save changes')
  const second = (await state(teacher)).connect.lessons[0].video
  assert.notEqual(first.id, second.id)
  assert.equal((await readPart()).status(), 404)
  await button(teacher, 'Remove lesson').click()
  await submit('Remove')
  assert.equal((await state(student)).connect.lessons.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'Rubric creation and grading, PDF/DOCX/TXT similarity, opt-in source lookup, quiz ordering and private video playback passed.',
  )
} finally {
  await browser?.close()
  await setup?.dispose()
  server.close()
}
