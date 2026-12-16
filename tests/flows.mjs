// Run after npm run build. Uses a disposable demo database.
import { expandModules } from './module-menu.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
import { accountFields } from '../server/validation.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
// Six characters per account. Distinct prefixes keep negative sign-in tests deterministic.
const testPassword = (prefix) => prefix + randomBytes(3).toString('hex').slice(0, 5)
const accounts = {}
const bootstrap = {}
for (const role of ['admin', 'teacher', 'student', 'parent']) {
  const email = role + '@classwell.example'
  const password = testPassword(role[0])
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
    viewport: { width: 1440, height: 960 },
  })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const state = async () => (await page.request.get('/api/state')).json()
  const roleButtons = page.getByRole('button', { name: /^(Administrator|Admin|Teacher|Student|Parent)$/i })

  async function checkSignedOut() {
    await button('Sign in').waitFor()
    assert.equal(await button('Account menu').count(), 0)
    assert.equal(await roleButtons.count(), 0)
    const data = await state()
    assert.equal(data.user, null)
    for (const key of ['classes', 'students', 'teachers', 'subjects', 'parents', 'activity']) {
      assert.equal(data[key].length, 0, 'Signed-out users must not see ' + key)
    }
  }
  async function checkWriteDenied(status) {
    const result = await page.request.post('/api/classes', { data: { name: 'Restricted' } })
    assert.equal(result.status(), status)
  }
  async function enterCredentials({ email, password }) {
    await page.getByLabel('Email address').fill(email)
    await page.locator('input[name="password"]').fill(password)
    await button('Sign in').click()
  }
  async function rejectLogin(credentials) {
    await enterCredentials(credentials)
    await page.getByRole('alert').waitFor()
    await checkSignedOut()
  }
  async function signIn(role, credentials = accounts[role]) {
    await enterCredentials(credentials)
    await button('Account menu').waitFor()
    const current = (await state()).user
    assert.equal(current.role, role)
    await page.reload()
    await button('Account menu').waitFor()
    const data = await state()
    assert.equal(data.user.id, current.id)
    assert.equal(data.user.role, role)
    assert.equal(await button('Quick add').isVisible(), role === 'admin')
    if (role !== 'admin') {
      assert.equal(await button('Teachers').count(), 0)
      assert.equal(await button('Parents').count(), 0)
      assert.equal(data.activity.length, 0)
      await checkWriteDenied(403)
    }
    return data
  }
  async function signOut() {
    await button('Account menu').click()
    await button('Sign out').waitFor()
    assert.equal(await roleButtons.count(), 0)
    await button('Sign out').click()
    await checkSignedOut()
    await page.reload()
    await checkSignedOut()
  }

  async function submit(action) {
    await button(action, dialog).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  async function checkTeacherForm() {
    const fields = await dialog
      .locator('form input[name], form select')
      .evaluateAll((els) => els.map((el) => el.name))
    assert.deepEqual(fields.sort(), ['email', 'name', 'password'])
    await dialog.getByLabel('Find subjects').waitFor()
    assert.equal(await dialog.getByLabel('Find classes').count(), 0)
  }
  function teacherSubjects(school, name) {
    const teacher = school.teachers.find((t) => t.name === name)
    assert.ok(!('classIds' in teacher))
    return teacher.subjectIds.map((id) => school.subjects.find((s) => s.id === id).name).sort()
  }
  async function toggle(...names) {
    for (const name of names) await dialog.getByText(name, { exact: true }).click()
  }
  async function add(kind, name, ...selections) {
    const action = 'Add ' + kind
    await button(action).click()
    const field = kind === 'class' || kind === 'subject' ? /name/i : /full name/i
    await dialog.getByRole('textbox', { name: field }).fill(name)
    if (kind === 'teacher') await checkTeacherForm()
    await toggle(...selections)
    await submit(action)
  }
  async function actions(collection, name) {
    await page.getByLabel('Search ' + collection).fill(name)
    await button('Actions for ' + name).click()
  }
  async function enroll(name, className) {
    await actions('students', name)
    await button('Assign class').click()
    await dialog.getByRole('combobox').selectOption({ label: className })
    await submit('Save changes')
  }

  await page.goto('/#students')
  await checkSignedOut()
  await checkWriteDenied(401)
  await rejectLogin({ ...accounts.admin, password: accounts.teacher.password })
  await signIn('admin')
  await expandModules(page)
  await button('Classes').click()
  assert.equal(await page.getByRole('columnheader', { name: /teacher/i }).count(), 0)
  await add('class', 'Grade 7A', 'Art', 'Music')
  await add('class', 'Grade 7B')
  await button('Subjects').click()
  await add('subject', 'Astronomy')
  await actions('subjects', 'Astronomy')
  await button('Assign classes').click()
  await toggle('Grade 7A', 'Grade 7B')
  await submit('Save changes')

  // Class edits must preserve assignments made from the subject directory.
  await button('Classes').click()
  await actions('classes', 'Grade 7B')
  await button('Assign subjects').click()
  assert.ok(await dialog.getByLabel('Astronomy').isChecked())
  await toggle('Art', 'Music')
  await submit('Save changes')
  await actions('classes', 'Grade 7A')
  await button('Edit class').click()
  for (const subject of ['Art', 'Music', 'Astronomy']) {
    assert.ok(await dialog.getByLabel(subject).isChecked())
  }
  await button('Cancel', dialog).click()
  await actions('classes', 'Grade 7A')
  await button('View details').click()
  await button('Assign subjects', dialog).click()
  await toggle('Astronomy')
  await submit('Save changes')
  await button('Subjects').click()
  await actions('subjects', 'Astronomy')
  await button('Assign classes').click()
  assert.equal(await dialog.getByLabel('Grade 7A').isChecked(), false)
  assert.equal(await dialog.getByLabel('Grade 7B').isChecked(), true)
  await button('Cancel', dialog).click()

  // Teacher subjects are independent of the classes offering those subjects.
  const beforeTeachers = await state()
  const demoTeacher = beforeTeachers.teachers.find((t) => t.email === accounts.teacher.email)
  await button('Teachers').click()
  await add('teacher', 'Mary Blake')
  assert.deepEqual(teacherSubjects(await state(), 'Mary Blake'), [])
  await add('teacher', 'Helen Vega', 'Music', 'Astronomy')
  assert.deepEqual(teacherSubjects(await state(), 'Helen Vega'), ['Astronomy', 'Music'])
  assert.equal(await page.getByRole('columnheader', { name: /class/i }).count(), 0)
  assert.equal(await page.getByLabel('Filter by class').count(), 0)
  const filter = page.getByLabel('Filter by subject')
  await filter.selectOption({ label: 'Astronomy' })
  await button('Actions for Helen Vega').waitFor()
  assert.equal(await button('Actions for Mary Blake').count(), 0)
  await filter.selectOption('')
  await actions('teachers', 'Mary Blake')
  assert.equal(await page.getByRole('button', { name: /^Assign class/ }).count(), 0)
  await button('Edit teacher').click()
  await dialog.getByLabel(/Email address/).fill('mary@example.org')
  await checkTeacherForm()
  await submit('Save changes')
  assert.deepEqual(teacherSubjects(await state(), 'Mary Blake'), [])
  await actions('teachers', 'Mary Blake')
  await button('Edit teacher').click()
  await toggle('Art', 'Music')
  await submit('Save changes')
  assert.deepEqual(teacherSubjects(await state(), 'Mary Blake'), ['Art', 'Music'])
  await actions('teachers', 'Mary Blake')
  await button('Assign subjects').click()
  assert.ok(await dialog.getByLabel('Music').isChecked())
  await toggle('Music')
  await dialog.getByLabel('Find subjects').fill('Astro')
  await toggle('Astronomy')
  await submit('Save changes')
  assert.deepEqual(teacherSubjects(await state(), 'Mary Blake'), ['Art', 'Astronomy'])

  // Follow both sides of the link, then update it from the teacher's details.
  await actions('teachers', 'Mary Blake')
  await button('View details').click()
  await button('Art', dialog).waitFor()
  assert.equal(await button('Music', dialog).count(), 0)
  await button('Astronomy', dialog).click()
  await button('Grade 7B', dialog).waitFor()
  await button('Helen Vega', dialog).waitFor()
  await button('Mary Blake', dialog).click()
  await button('Assign subjects', dialog).click()
  await toggle('Art', 'Music')
  await submit('Save changes')
  // Add a third teacher from the subject, keeping the other teachers and class links.
  await button('Subjects').click()
  await actions('subjects', 'Astronomy')
  await button('Assign teachers').click()
  assert.ok(await dialog.getByLabel('Mary Blake').isChecked())
  assert.ok(await dialog.getByLabel('Helen Vega').isChecked())
  await toggle(demoTeacher.name)
  await submit('Save changes')

  await button('Students').click()
  await add('student', 'Paul Blake')
  await enroll('Paul Blake', 'Grade 7A')
  await enroll('Paul Blake', 'Grade 7B')
  await page.reload()
  await button('Account menu').waitFor()

  const school = await state()
  const { classes, teachers, students, subjects } = school
  const a = classes.find((c) => c.name === 'Grade 7A')
  const b = classes.find((c) => c.name === 'Grade 7B')
  assert.deepEqual(subjects.find((s) => s.name === 'Astronomy').classIds, [b.id])
  for (const name of ['Art', 'Music']) {
    const links = subjects.find((s) => s.name === name).classIds
    assert.ok(links.includes(a.id) && links.includes(b.id))
  }
  assert.deepEqual(
    subjects.map((s) => s.classIds.slice().sort()),
    beforeTeachers.subjects.map((s) => s.classIds.slice().sort()),
  )
  assert.deepEqual(teacherSubjects(school, 'Mary Blake'), ['Astronomy', 'Music'])
  assert.deepEqual(teacherSubjects(school, 'Helen Vega'), ['Astronomy', 'Music'])
  assert.deepEqual(
    teacherSubjects(school, demoTeacher.name),
    [...teacherSubjects(beforeTeachers, demoTeacher.name), 'Astronomy'].sort(),
  )
  assert.equal(teachers.find((t) => t.name === 'Mary Blake').email, 'mary@example.org')
  assert.equal(students.find((s) => s.name === 'Paul Blake').classId, b.id)

  await signOut()
  const teacher = await signIn('teacher')
  assert.equal(teacher.classes.length, classes.length)
  assert.equal(teacher.subjects.length, subjects.length)
  assert.deepEqual(teacher.students, [])
  assert.equal(await button('Students').isVisible(), false)
  await page.getByRole('heading', { name: /My subjects/i }).waitFor()
  await page.getByText('Astronomy', { exact: true }).waitFor()
  const assigned = teacherSubjects(school, demoTeacher.name)
  const other = subjects.find((s) => !assigned.includes(s.name))
  assert.equal(await page.getByText(other.name, { exact: true }).count(), 0)
  await button('Subjects').click()
  await page.getByLabel('Search subjects').fill(other.name)
  await page.getByText(other.name, { exact: true }).waitFor()
  await signOut()

  const student = await signIn('student')
  assert.deepEqual(
    student.students.map((s) => s.id),
    [student.user.id],
  )
  assert.deepEqual(
    student.classes.map((c) => c.id),
    [student.students[0].classId],
  )
  assert.equal(student.parents.length, 0)
  await signOut()

  const family = await signIn('parent')
  assert.deepEqual(
    family.parents.map((p) => p.id),
    [family.user.id],
  )
  assert.deepEqual(family.students.map((s) => s.id).sort(), family.parents[0].studentIds.slice().sort())
  assert.ok(family.students.length > 0)
  await signOut()

  // Enroll a parent on mobile and sign in with their own credentials.
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn('admin')
  const original = { email: 'evelyn@example.org', password: testPassword('e') }
  await button('Quick add').click()
  await button('Add parent').click()
  await dialog.getByLabel('Full name').fill('Evelyn Blake')
  await dialog.getByLabel(/Email address/).fill(original.email)
  await dialog.getByLabel('Find students').fill('Paul Blake')
  await dialog.getByText('Paul Blake', { exact: true }).click()
  await dialog.locator('input[name="password"]').fill(original.password)
  await submit('Add parent')
  await signOut()
  const parent = await signIn('parent', original)
  await page.getByRole('heading', { name: 'Welcome, Evelyn!' }).waitFor()
  await page.getByText('Paul Blake', { exact: true }).waitFor()
  await page.getByRole('button', { name: /Grade 7B/ }).click()
  await dialog.getByText('Astronomy').waitFor()
  assert.deepEqual(
    parent.students.map((s) => s.name),
    ['Paul Blake'],
  )
  assert.deepEqual(
    parent.classes.map((c) => c.name),
    ['Grade 7B'],
  )
  assert.deepEqual(parent.teachers, [])
  assert.deepEqual(parent.subjects.map((s) => s.name).sort(), ['Art', 'Astronomy', 'Music'])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await button('Close', dialog).click()
  await button('Open menu').click()
  await button('My children').click()
  await page.getByRole('heading', { name: /My children/ }).waitFor()
  assert.equal(await button('Add student').isVisible(), false)

  // Protect account changes and confirm that the old sign-in stops working.
  const updated = { email: 'evelyn.blake@example.org', password: testPassword('u') }
  await button('Account menu').click()
  await button('Account settings').click()
  await dialog.getByLabel('Email address').fill(updated.email)
  await dialog.locator('input[name="password"]').fill(updated.password)
  const currentPassword = dialog.locator('input[name="currentPassword"]')
  await currentPassword.fill(accounts.student.password)
  await button('Save changes', dialog).click()
  await dialog.getByRole('alert').waitFor()
  assert.ok((await state()).user.email === original.email)
  await currentPassword.fill(original.password)
  await submit('Save changes')
  await signOut()
  await rejectLogin(original)
  await rejectLogin({ ...updated, password: original.password })
  const changed = await signIn('parent', updated)
  assert.equal(changed.user.id, parent.user.id)
  await signOut()
  assert.deepEqual(errors, [])
  console.log(
    'Passed protected sign-in for all four roles, assignments, enrollment and mobile account changes.',
  )
} finally {
  await browser?.close()
  server.close()
}
