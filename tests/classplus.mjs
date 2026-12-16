// Four independent browser sessions, backed only by an in-memory school.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium, request } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
const credentials = (name) => ({ email: name + '@example.test', password: randomBytes(3).toString('hex') })
const admin = credentials('admin')
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
const date = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
let browser, setup
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  setup = await request.newContext({ baseURL })
  const accounts = {
    admin,
    teacher: credentials('teacher'),
    student: credentials('student'),
    parent: credentials('parent'),
  }
  for (const [url, data] of [
    ['login', admin],
    ['academics/ACY-001', { startDate: date(-15), endDate: date(90) }],
    ['classes', { name: 'Maple' }],
    ['subjects', { name: 'Math', classIds: ['CLS-001'] }],
    ['teachers', { ...accounts.teacher, name: 'Ava', subjectIds: ['SUB-001'] }],
    ['students', { ...accounts.student, name: 'Sam', classId: 'CLS-001' }],
    ['parents', { ...accounts.parent, name: 'Luis', studentIds: ['STU-001'] }],
  ]) {
    const res = await setup.fetch('/api/' + url, { method: url.includes('/') ? 'PATCH' : 'POST', data })
    assert.ok(res.ok(), url + ' ' + res.status())
  }
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function open(role, route) {
    const page = await browser.newPage({ baseURL, viewport: { width: 360, height: 800 } })
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok((await page.request.post('/api/login', { data: accounts[role] })).ok())
    await page.goto('/#' + route)
    return page
  }
  const dialog = (p) => p.getByRole('dialog')
  const click = (p, name) => p.getByRole('button', { name, exact: true }).click()
  const field = (p, name) => dialog(p).getByLabel(name, { exact: true })
  async function submit(p, name) {
    const d = dialog(p)
    assert.ok(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await click(d, name)
    await d.waitFor({ state: 'hidden' })
  }
  const a = await open('admin', 'departments')
  await click(a, 'New department')
  await field(a, 'Department name').fill('Mathematics')
  await field(a, 'Academic objective').fill('Fractions and decimals')
  await field(a, 'Math').check()
  await field(a, 'Ava · TCH-001').check()
  await submit(a, 'Save department')
  await click(a, 'Add review')
  await field(a, 'Review focus').fill('Classroom participation')
  await field(a, 'Observations').fill('Invite all pupils to speak.')
  await field(a, 'Next steps').fill('Rotate leaders.')
  await submit(a, 'Share review')
  await a.goto('/#learningplans')
  await click(a, 'New learning plan')
  await field(a, 'Student').selectOption('STU-001')
  await field(a, 'Plan title').fill('Number sense')
  await field(a, 'Accommodations and support').fill('Large print')
  await field(a, 'Goal 1').fill('Read fractions')
  await field(a, 'Ava · TCH-001').check()
  await submit(a, 'Save draft')
  await click(a, 'Share plan')
  await submit(a, 'Share plan')
  const t = await open('teacher', 'departments')
  await click(t, 'Reviews · 1 open')
  await click(t, 'Respond')
  await field(t, 'Note').fill('I will rotate leaders this week.')
  await submit(t, 'Post note')
  await t.goto('/#learningplans')
  await click(t, 'Record progress')
  await field(t, 'Goal progress (%)').fill('40')
  await field(t, 'Service minutes').fill('20')
  await field(t, 'Observation').fill('Read two fractions')
  await submit(t, 'Save progress')
  const p = await open('parent', 'learningplans')
  await p.getByText('40%', { exact: true }).waitFor()
  await click(p, 'Add note')
  await field(p, 'Note').fill('Thank you.')
  await submit(p, 'Share note')
  await t.goto('/#homework')
  await click(t, 'Add homework')
  await field(t, 'Title').fill('Numerators')
  await field(t, 'Class').selectOption('CLS-001')
  await field(t, 'Due date').fill(date(1))
  await field(t, 'Repeat homework').selectOption('7')
  await field(t, 'Instructions').fill('Find the numerator of 2/7.')
  await submit(t, 'Publish')
  await t.getByRole('button', { name: 'Actions for Numerators' }).first().click()
  await click(t, 'Individual deadlines')
  await field(t, 'Student').selectOption('STU-001')
  await field(t, 'Extended due date').fill(date(3))
  await submit(t, 'Save deadline')
  const s = await open('student', 'homework')
  await s.getByText(/Extended from/).waitFor()
  await click(s, 'Submit homework')
  await field(s, 'Your answer').fill('Two')
  await dialog(s)
    .getByText(/Draft saved/)
    .waitFor()
  await s.reload()
  await click(s, 'Resume draft')
  assert.equal(await field(s, 'Your answer').inputValue(), 'Two')
  await submit(s, 'Submit work')
  await t.goto('/#quizzes')
  await click(t, 'Create quiz')
  await field(t, 'Title').fill('Numbers')
  await field(t, 'Question type').selectOption('multiple')
  await field(t, 'Question text').fill('Which numbers are odd?')
  await field(t, 'Choice 1').fill('One')
  await field(t, 'Choice 2').fill('Three')
  await field(t, 'Mark choice 1 correct').check()
  await field(t, 'Mark choice 2 correct').check()
  await click(dialog(t), 'Add question')
  const q = dialog(t).locator('fieldset').last()
  await q.getByLabel('Question type').selectOption('short')
  await q.getByLabel('Question text').fill('What is one plus two?')
  await q.getByLabel('Expected answer').fill('Three')
  await submit(t, 'Save draft')
  await click(t, 'Publish quiz')
  await submit(t, 'Publish quiz')
  await s.goto('/#quizzes')
  await click(s, 'Take quiz')
  await field(s, 'One').check()
  await field(s, 'Three').check()
  await dialog(s).getByLabel('Short answer').fill('THREE')
  await submit(s, 'Submit quiz')
  await click(t, 'Release results')
  await submit(t, 'Release results')
  await s.reload()
  await s.getByText(/100%/).waitFor()
  for (const page of [a, t, s, p])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('Department, plan, recurring work, draft, deadline and mixed quiz workflows passed.')
} finally {
  await browser?.close()
  await setup?.dispose()
  server.close()
}
