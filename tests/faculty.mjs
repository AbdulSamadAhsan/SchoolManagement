// Exercise teacher and family workflows against an in-memory school.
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
  const accounts = {
    teacher: account('teacher'),
    student: account('student'),
    parent: account('parent'),
    peer: account('peer'),
  }
  for (const [path, data] of [
    ['login', admin],
    ['classes', { name: 'Maple' }],
    ['subjects', { name: 'Math', classIds: ['CLS-001'] }],
    ['teachers', { ...accounts.teacher, name: 'Ava', subjectIds: ['SUB-001'] }],
    ['students', { ...accounts.student, name: 'Sam', classId: 'CLS-001' }],
    ['students', { ...accounts.peer, name: 'Kai', classId: 'CLS-001' }],
    ['parents', { ...accounts.parent, name: 'Luis', studentIds: ['STU-001'] }],
  ]) {
    const res = await setup.post('/api/' + path, { data })
    assert.ok(res.ok(), path + ' failed')
  }
  const { academicSessions } = await (await setup.get('/api/state')).json()
  const session = academicSessions.find((s) => s.active)
  const lesson = { sessionId: session.id, classId: 'CLS-001', subjectId: 'SUB-001' }
  const period = await setup.post('/api/periods', {
    data: { ...lesson, day: 1, startTime: '08:00', endTime: '09:30', room: 'Room 1' },
  })
  assert.ok(period.ok())
  const exam = await setup.post('/api/exams', {
    data: {
      ...lesson,
      name: 'Arithmetic test',
      date: session.startDate,
      time: '08:00',
      totalMarks: 20,
      results: [{ studentId: 'STU-001', marks: 10 }],
    },
  })
  assert.ok(exam.ok())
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
    await page.goto(role === 'teacher' ? '/#questions' : '/#recommendations')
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
  const main = teacher.getByRole('main')
  const go = async (route, title) => {
    await teacher.goto('/#' + route)
    await main.getByRole('heading', { name: title, exact: true }).waitFor()
    await width(teacher)
  }
  const act = (name) => button(main, name).click()
  await act('Add question')
  await dialog.getByLabel('Topic').fill('Addition')
  await dialog.getByLabel('Question text').fill('What is 2 + 2?')
  await dialog.getByLabel('Model answer').fill('The result is four.')
  await submit(teacher, 'Save question')
  await main.getByText('What is 2 + 2?').waitFor()
  await teacher.setViewportSize({ width: 360, height: 780 })
  await width(teacher)
  await go('papers', 'Question papers')
  await act('Generate paper')
  await dialog.getByLabel('Paper title').fill('Practice set')
  await width(teacher)
  await submit(teacher, 'Generate paper')
  await main.getByText('What is 2 + 2?').waitFor()
  assert.equal(await main.getByText(/result is four/).count(), 0)
  await main.getByLabel('Print version').selectOption('key')
  await main.getByText(/result is four/).waitFor()
  await width(teacher)
  assert.ok((await teacher.pdf({ format: 'A4' })).length > 1500)
  await act('Sign paper')
  await dialog.getByLabel('Type your full name').fill('Ava')
  const rect = await dialog.getByLabel('Signature drawing area').boundingBox()
  await teacher.mouse.move(rect.x + 40, rect.y + 24)
  await teacher.mouse.down()
  await teacher.mouse.move(rect.x + 95, rect.y + 45, { steps: 8 })
  await teacher.mouse.up()
  await submit(teacher, 'Sign paper')
  await main.getByText('Verified', { exact: true }).waitFor()
  await main.locator('footer polyline').waitFor()
  await act('Verify signature')
  await dialog.getByText(/signature matches/).waitFor()
  await teacher.keyboard.press('Escape')
  await act('Revoke signature')
  await dialog.getByLabel('Reason').fill('Superseded')
  await submit(teacher, 'Revoke signature')
  await main.getByText('Revoked', { exact: true }).waitFor()
  assert.ok(await button(main, 'Print or save PDF').isDisabled())
  await go('syllabus', 'Syllabus tracker')
  await act('Add topic')
  await dialog.getByLabel('Topic name').fill('Addition')
  await dialog.getByLabel('Planned lessons').fill('5')
  await dialog.getByLabel('Completed lessons').fill('2')
  await submit(teacher, 'Save topic')
  await main
    .getByText(/2 of 5 lessons/)
    .first()
    .waitFor()
  await act('Edit topic')
  await button(dialog, 'Mark all complete').click()
  await submit(teacher, 'Save topic')
  await main.getByText('Complete', { exact: true }).waitFor()
  await go('recommendations', 'Learning recommendations')
  await act('New recommendation')
  await dialog.getByLabel('Student').selectOption('STU-001')
  await dialog.getByText(/50% average/).waitFor()
  await dialog.getByLabel('Goal').fill('Build confidence')
  await button(dialog, 'Insert suggested steps').click()
  await submit(teacher, 'Share recommendation')
  const student = await login('student')
  const parent = await login('parent')
  const peer = await login('peer')
  for (const page of [student, parent]) {
    await page.getByText('Build confidence').waitFor()
    await page.getByText(/Review your answers from Arithmetic test/).waitFor()
    await width(page)
  }
  await peer.getByText('No recommendations').waitFor()
  await go('workload', 'Teaching workload')
  await main.getByText('1h 30m', { exact: true }).first().waitFor()
  assert.ok((await teacher.pdf({ format: 'A4' })).length > 1500)
  const upload = await teacher.request.post('/api/coursework', {
    data: {
      ...lesson,
      title: 'Exercise',
      details: 'Write a short solution.',
      dueDate: session.endDate,
      type: 'assignment',
    },
  })
  assert.ok(upload.ok())
  const [task] = (await upload.json()).coursework
  for (const page of [student, peer]) {
    const res = await page.request.post('/api/submissions', {
      data: {
        courseworkId: task.id,
        details: 'The process begins by dividing all of the pieces into two equal groups.',
      },
    })
    assert.ok(res.ok())
  }
  await teacher.goto('/#homework')
  await act('View submissions (2)')
  await button(dialog, 'Check for plagiarism').click()
  await dialog.getByText(/100% · /).waitFor()
  await width(teacher)
  assert.deepEqual(errors, [])
  console.log(
    'Question bank, generated papers and signatures, syllabus, recommendations, workload and similarity checks passed.',
  )
} finally {
  await browser?.close()
  await setup?.dispose()
  server.close()
}
