// Exercise the actual attachment upload/download using an isolated SQLite school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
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
    viewport: { width: 1366, height: 820 },
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(8000)
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByLabel(name, { exact: true })
  const upload = (name, buffer) =>
    dialog.locator('input[type="file"]').setInputFiles({ name, buffer, mimeType: 'text/plain' })
  const bundle = (...files) =>
    dialog
      .locator('input[type=file]')
      .setInputFiles(files.map(([name, buffer]) => ({ name, buffer, mimeType: 'text/plain' })))
  const checkWidth = async () => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    if (await dialog.isVisible())
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  async function login(role) {
    const response = await page.request.post('/api/login', { data: accounts[role] })
    assert.equal(response.status(), 200)
    return response.json()
  }
  let view = 0
  async function open(route) {
    // A new document must adopt the session selected through the request API.
    await page.goto('/?view=' + ++view + '#' + route)
    await button('Account menu').waitFor()
  }
  async function save(name = 'Publish') {
    await button(name, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function action(title, label) {
    await button('Actions for ' + title, main).click()
    await button(label, main).click()
    await dialog.waitFor()
  }
  async function download(name, expected, scope = main) {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      button('Download ' + name, scope).click(),
    ])
    assert.equal(file.suggestedFilename(), name)
    assert.deepEqual(await readFile(await file.path()), expected)
    await file.delete()
  }
  const student = await login('student')
  const { teaching } = await login('teacher')
  const classId = student.students[0].classId
  const subject = teaching.subjects.find((s) => s.classIds.includes(classId) && s.classIds.length > 1)
  const otherClass = subject.classIds.find((id) => id !== classId)
  const details = 'Read the chapter.\nWrite a short reflection.'
  const file = Buffer.from('Worksheet\n' + 'Practice. '.repeat(15000), 'utf8')
  async function fill(type, title, group = classId) {
    await button('Add ' + type, main).click()
    await field('Title').fill(title)
    await field('Subject').selectOption(subject.id)
    await field('Class').selectOption(group)
    if (type !== 'material') await field('Due date').fill(teaching.session.endDate)
  }
  await open('homework')
  await fill('homework', 'Fractions worksheet')
  await field('Due date').fill(teaching.session.startDate)
  await upload('invalid.exe', Buffer.from('invalid'))
  await dialog.getByRole('alert').waitFor()
  assert.ok(await button('Publish', dialog).isDisabled())
  const example = Buffer.from('Show the working.')
  await bundle(['fractions.txt', file], ['example.txt', example])
  await field('Instructions').fill(details)
  await checkWidth()
  await save()
  await action('Fractions worksheet', 'Edit homework')
  assert.equal(await field('Instructions').inputValue(), details)
  await field('Title').fill('Fractions practice')
  await save('Save changes')
  await download('fractions.txt', file)
  await download('example.txt', example)
  await fill('assignment', 'Group review', otherClass)
  await field('Instructions').fill('Bring an example.')
  await save()
  await main.getByLabel('Filter by class').selectOption(classId)
  assert.equal(await button('Group review').count(), 0)
  await main.getByLabel('Filter by class').selectOption('')
  await button('Group review').waitFor()
  await fill('assignment', 'Practice questions')
  await field('Instructions').fill('Give an example of equivalent fractions.')
  await save()
  await page.setViewportSize({ width: 360, height: 740 })
  await checkWidth()
  await open('materials')
  await fill('material', 'Study guide')
  await upload('guide.txt', Buffer.from('First version'))
  await checkWidth()
  await save()
  await action('Study guide', 'Edit material')
  const replacement = Buffer.from('Updated study notes')
  await upload('notes.txt', replacement)
  await save('Save changes')
  await download('notes.txt', replacement)
  await checkWidth()
  const updated = await login('student')
  assert.deepEqual(updated.coursework.map((c) => c.title).sort(), [
    'Fractions practice',
    'Practice questions',
    'Study guide',
  ])
  await open('homework')
  assert.equal(await button('Add homework').count(), 0)
  assert.equal(await button('Actions for Fractions practice').count(), 0)
  assert.equal(await button('Group review').count(), 0)
  await button('Fractions practice', main).click()
  await dialog.getByText(details).waitFor()
  await checkWidth()
  await button('Done', dialog).click()
  await download('fractions.txt', file)
  await download('example.txt', example)
  const firstAnswer = Buffer.from('First draft')
  const finalAnswer = Buffer.from('Final answer')
  await button('Submit homework', main).click()
  await button('Submit work', dialog).click()
  await dialog.getByRole('alert').waitFor()
  await bundle(['draft.txt', firstAnswer], ['working.txt', example])
  await checkWidth()
  await save('Submit work')
  await button('Edit submission', main).click()
  await field('Your answer').fill('These are equivalent fractions.')
  await upload('answer.txt', finalAnswer)
  await save('Update submission')
  await page.reload()
  await button('Fractions practice', main).click()
  await dialog.getByText('These are equivalent fractions.').waitFor()
  await download('answer.txt', finalAnswer, dialog)
  await dialog.getByText('Version history (1)').click()
  await download('draft.txt', firstAnswer, dialog)
  await download('working.txt', example, dialog)
  await checkWidth()
  await button('Done', dialog).click()
  const { submissions } = await (await page.request.get('/api/state')).json()
  assert.equal(submissions.length, 1)
  const [submission] = submissions
  assert.equal(submission.studentId, student.user.id)
  assert.equal(submission.late, submission.submittedAt.slice(0, 10) > teaching.session.startDate)
  if (submission.late) await main.getByText('Submitted late', { exact: true }).waitFor()
  await button('Submit assignment', main).click()
  await field('Your answer').fill('One half equals two fourths.')
  await save('Submit work')
  await button('Practice questions', main).click()
  await dialog.getByText('One half equals two fourths.').waitFor()
  await button('Done', dialog).click()
  await open('materials')
  assert.equal(await button('Add material').count(), 0)
  assert.equal(await main.getByRole('button', { name: /^Submit / }).count(), 0)
  await download('notes.txt', replacement)
  await checkWidth()
  const material = updated.coursework.find((c) => c.type === 'material')
  const path = '/api/files/' + material.id
  await login('parent')
  assert.ok([403, 404].includes((await page.request.get(path)).status()))
  assert.ok([403, 404].includes((await page.request.get('/api/files/' + submission.id)).status()))
  await login('teacher')
  await open('homework')
  const homework = main.locator('.cw-row').filter({ hasText: 'Fractions practice' })
  await button('View submissions (1)', homework).click()
  await dialog.getByText('These are equivalent fractions.').waitFor()
  assert.ok((await dialog.innerText()).includes(student.user.name))
  await field('Search submissions').fill('nobody')
  await dialog.getByText('No matching students.').waitFor()
  await field('Search submissions').fill(student.user.id)
  await download('answer.txt', finalAnswer, dialog)
  await checkWidth()
  await button('Done', dialog).click()
  await button('Actions for Fractions practice', main).click()
  assert.ok(await button('Delete homework', main).isDisabled())
  await button('Edit homework', main).click()
  assert.ok(await field('Subject').isDisabled())
  assert.ok(await field('Class').isDisabled())
  await save('Cancel')
  await open('materials')
  await action('Study guide', 'Edit material')
  await button('Remove attachment', dialog).click()
  await field('Details').fill('Review your previous notes.')
  await save('Save changes')
  assert.equal((await page.request.get(path)).status(), 404)
  await action('Study guide', 'Delete material')
  await save('Delete material')
  assert.equal(await button('Study guide').count(), 0)
  await login('admin')
  const adminResponse = await page.request.post('/api/exams', {
    data: {
      sessionId: teaching.session.id,
      classId,
      subjectId: subject.id,
      name: 'Fractions test',
      totalMarks: 20,
      date: teaching.session.startDate,
      time: '10:00',
    },
  })
  assert.ok(adminResponse.ok())
  const [exam] = (await adminResponse.json()).exams
  await login('teacher')
  assert.ok(
    (
      await page.request.patch('/api/marks/' + exam.id, {
        data: { results: [{ studentId: student.user.id, marks: 15, previous: null }] },
      })
    ).ok(),
  )
  await login('student')
  await open('assessment')
  await button('Request recheck').click()
  await dialog.getByRole('textbox').fill('Please review my answer.')
  await upload('recheck.txt', example)
  await checkWidth()
  await save('Send request')
  await download('recheck.txt', example)
  await login('teacher')
  await open('assessment')
  await button('Requests · 1').click()
  await download('recheck.txt', example)
  await checkWidth()
  assert.deepEqual(errors, [])
  console.log(
    'Passed publishing, submission file bundles, revision recovery, class visibility, private exam evidence and mobile reviews.',
  )
} finally {
  await browser?.close()
  server.close()
}
