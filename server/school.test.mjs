import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSchoolServer } from './index.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

import { randomBytes } from 'node:crypto'
import { accountFields } from './validation.mjs'

const newPassword = () => randomBytes(3).toString('hex')
const resetPassword = () => '!' + newPassword().slice(1)
const admin = { name: 'Administrator', email: 'admin@example.org', password: newPassword() }

async function school(t, options = {}) {
  const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin, ...options })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return client('http://127.0.0.1:' + server.address().port + '/api/')
}

function client(base, cookie = '') {
  async function request(method, path, body, expected = 200) {
    const response = await fetch(base + path, {
      method,
      headers: { cookie, 'Content-Type': 'application/json', 'x-forwarded-proto': 'https' },
      body: JSON.stringify(body),
    })
    const header = response.headers.getSetCookie()[0]
    const state = await response.json()
    const info = method + ' ' + path + ' returned ' + response.status + ' ' + (state.error || '')
    if (expected) assert.equal(response.status, expected, info)
    else assert.ok(response.status >= 400 && response.status < 500, info)
    if (!response.ok) assert.equal(typeof state.error, 'string')
    if (response.ok && ['login', 'logout'].includes(path)) {
      assert.ok(header?.includes('HttpOnly') && header.includes('SameSite=Lax') && header.includes('Secure'))
      assert.ok(header.includes(path === 'logout' ? 'Max-Age=0' : 'Max-Age=43200'))
      assert.ok(!header.includes('Partitioned'))
    }
    cookie = header?.split(';')[0] ?? cookie
    return state
  }
  return {
    other: () => client(base),
    copySession: () => client(base, cookie),
    state: () => request('GET', 'state'),
    get: (path) => request('GET', path),
    login: ({ email, password, role }) => request('POST', 'login', { email, password, role }),
    post: (path, data = {}) => request('POST', path, data),
    patch: (path, data) => request('PATCH', path, data),
    remove: (path, data) => request('DELETE', path, data),
    reject: (method, path, data, status) => request(method, path, data, status ?? null),
  }
}

test('seeded schools require sign-in and derive every role from the stored account', async (t) => {
  const roles = ['admin', 'teacher', 'student', 'parent']
  const accounts = roles.map((role) => ({
    role,
    name: role,
    email: role + '@classwell.example',
    password: newPassword(),
  }))
  const bootstrap = Object.fromEntries(accounts.map((a) => [a.role, accountFields(a).password]))
  const api = await school(t, { demo: true, bootstrap })
  const initial = await api.state()
  assert.equal(initial.user, null)
  for (const key of ['classes', 'subjects', 'teachers', 'students', 'parents', 'activity'])
    assert.deepEqual(initial[key], [])
  await api.reject('POST', 'demo', { role: 'admin' }, 403)
  await api.reject('POST', 'classes', { name: 'Unauthorized' }, 401)
  for (const account of accounts) {
    const falseRole = account.role === 'admin' ? 'student' : 'admin'
    await api.reject('POST', 'login', { ...account, role: falseRole }, 401)
    const state = await api.login(account)
    assert.equal(state.user.role, account.role)
    assert.equal(state.user.email, account.email)
    assert.ok(state.classes.length)
    await api.reject('POST', 'demo', { role: falseRole }, 403)
    assert.equal((await api.state()).user.id, state.user.id)
    if (account.role === 'admin') {
      assert.ok(state.students.length && state.teachers.length)
      assert.ok(state.classes.every((item) => !('teacherIds' in item)))
      assert.ok(state.teachers.every((item) => !('classIds' in item)))
      assert.ok(state.teachers.some((item) => item.subjectIds.length > 1))
    } else {
      assert.deepEqual(state.activity, [])
      await api.reject('POST', 'classes', { name: 'Restricted' }, 403)
    }
    const oldSession = api.copySession()
    await api.post('logout')
    assert.equal((await api.state()).user, null)
    assert.equal((await oldSession.state()).user, null)
  }
})

test('the fee API keeps each request scoped independently of the active session or payment date', async (t) => {
  const api = await school(t)
  const guest = api.other()
  const schoolState = await api.login(admin)
  const [active] = schoolState.academicSessions
  const year = Number(active.startDate.slice(0, 4))
  const next = (
    await api.post('academics', {
      name: 'Following year',
      startDate: year + 1 + '-08-01',
      endDate: year + 2 + '-07-31',
    })
  ).academicSessions.at(-1)
  const nextLedger = 'fees/' + next.id
  const scope = { sessionId: next.id }
  assert.equal(schoolState.feeSessionId, active.id)
  await guest.reject('GET', nextLedger, undefined, 401)
  await api.reject('GET', 'fees/ACY-999', undefined, 404)

  const student = { name: 'Alex', email: 'alex@ledger.test', password: newPassword() }
  const [record] = (await api.post('students', student)).students
  const personal = await guest.login(student)
  assert.ok(!('fees' in personal) && !('feeSessionId' in personal))
  await guest.reject('GET', nextLedger, undefined, 403)
  const tuition = { studentId: record.id, name: 'Tuition', amountMinor: 5000 }
  const current = await api.post('fees', { ...tuition, sessionId: active.id, dueDate: active.endDate })
  const [fee] = (await api.post('fees', { ...tuition, ...scope, dueDate: next.startDate })).fees
  const path = 'fees/' + fee.id
  const updated = await api.patch(path, { ...scope, amountMinor: 4500 })
  assert.equal(updated.feeSessionId, next.id)
  assert.equal(updated.fees.length, 1)
  assert.equal(updated.fees[0].amountMinor, 4500)
  assert.deepEqual(
    updated.academicSessions.filter((s) => s.active),
    [active],
  )
  const early = { feeId: fee.id, date: active.endDate, amountMinor: 1000 }
  await api.reject('PATCH', path, { amountMinor: 100 }, 400)
  await api.reject('DELETE', path, undefined, 400)
  await api.reject('DELETE', path, { sessionId: active.id }, 400)
  await api.reject('POST', 'payments', { ...early, sessionId: active.id }, 400)
  assert.deepEqual(await api.get(nextLedger), updated)

  const paid = await api.post('payments', { ...early, ...scope })
  const [receipt] = paid.fees[0].payments
  assert.equal(receipt.date, active.endDate)
  assert.equal(paid.feeSessionId, next.id)
  assert.deepEqual((await api.state()).fees, current.fees)
  const late = await api.post('payments', {
    sessionId: active.id,
    feeId: current.fees[0].id,
    date: next.startDate,
    amountMinor: 2500,
  })
  assert.equal(late.fees[0].payments[0].date, next.startDate)
  assert.deepEqual((await api.get(nextLedger)).fees, paid.fees)
  await api.reject('PATCH', 'payments/' + receipt.id, { voided: true, sessionId: active.id }, 400)
  const voided = await api.patch('payments/' + receipt.id, { ...scope, voided: true })
  assert.equal(voided.feeSessionId, next.id)
  assert.ok(voided.fees[0].payments[0].voided)
  const cleared = await api.remove(path, scope)
  assert.equal(cleared.feeSessionId, next.id)
  assert.deepEqual(cleared.fees, [])
  assert.deepEqual((await api.state()).fees, late.fees)
  const changes = cleared.activity.filter((a) => a.kind === 'fee')
  assert.equal(changes.filter((a) => a.action.includes(next.name)).length, 5)
  assert.equal(changes.filter((a) => a.action.includes(active.name)).length, 2)
  const switched = await api.patch('academics/' + next.id, { active: true })
  assert.equal(switched.feeSessionId, next.id)
  assert.deepEqual(switched.fees, [])
  assert.deepEqual((await api.get('fees/' + active.id)).fees, late.fees)
  assert.equal((await api.state()).feeSessionId, next.id)
})

test('only an administrator can adjust a fee status and only for its own academic session', async (t) => {
  const api = await school(t)
  const initial = await api.login(admin)
  const [active] = initial.academicSessions
  const session = (
    await api.post('academics', {
      name: 'Second term',
      startDate: active.startDate,
      endDate: active.endDate,
    })
  ).academicSessions.at(-1)
  const student = { name: 'Lee', email: 'student@fees.example', password: newPassword() }
  const [record] = (await api.post('students', student)).students
  const sessionId = session.id
  const data = { studentId: record.id, name: 'Music', dueDate: session.endDate, amountMinor: 3200 }
  const original = await api.post('fees', { ...data, sessionId: active.id })
  const prior = await api.post('fees', { ...data, sessionId })
  const path = 'fees/' + prior.fees[0].id
  const update = {
    sessionId,
    status: 'Paid',
    paidMinor: data.amountMinor,
    expectedAmountMinor: data.amountMinor,
    expectedPaidMinor: 0,
    date: session.endDate,
    voidPaymentIds: [],
  }
  const guest = api.other()
  await guest.reject('PATCH', path, update, 401)
  await guest.login(student)
  await guest.reject('PATCH', path, update, 403)
  await api.reject('PATCH', path, { ...update, sessionId: active.id }, 400)
  await api.reject('PATCH', path, { ...update, sessionId: 'ACY-999' }, 404)
  assert.deepEqual(await api.get('fees/' + sessionId), prior)
  const paid = await api.patch(path, update)
  assert.equal(paid.feeSessionId, sessionId)
  assert.equal(paid.fees[0].payments[0].amountMinor, data.amountMinor)
  const receipt = paid.fees[0].payments[0]
  await api.reject('PATCH', path, update, 409)
  const correction = {
    ...update,
    status: 'Partial',
    paidMinor: 900,
    expectedPaidMinor: data.amountMinor,
    voidPaymentIds: [receipt.id],
  }
  await api.reject('PATCH', path, { ...correction, sessionId: active.id }, 400)
  await api.reject('PATCH', path, { ...correction, voidPaymentIds: [] }, 409)
  assert.deepEqual(await api.get('fees/' + sessionId), paid)
  const adjusted = await api.patch(path, correction)
  const [replacement, voided] = adjusted.fees[0].payments
  assert.equal(replacement.amountMinor, 900)
  assert.deepEqual(voided, { ...receipt, voided: true })
  assert.deepEqual(adjusted.academicSessions, prior.academicSessions)
  assert.deepEqual((await api.state()).fees, original.fees)
})

test('account changes verify current credentials and revoke all other sessions', async (t) => {
  const api = await school(t)
  const other = api.other()
  assert.equal((await api.state()).user, null)
  await api.reject('POST', 'demo', { role: 'admin' }, 403)
  await api.reject('POST', 'login', { email: admin.email }, 401)
  await api.reject('POST', 'login', { ...admin, role: null }, 401)
  const initial = await api.login(admin)
  await other.login(admin)
  await api.post('account', { name: 'Alex Admin', email: admin.email.toUpperCase(), password: '' })
  assert.equal((await other.state()).user.name, 'Alex Admin')
  const email = 'alex@example.org'
  await api.reject('POST', 'account', { email }, 403)
  await api.reject('POST', 'account', { email, currentPassword: resetPassword() }, 403)
  assert.equal((await other.state()).user.email, admin.email)
  const renamed = await api.post('account', { email, currentPassword: admin.password })
  assert.equal(renamed.user.id, initial.user.id)
  assert.equal((await other.state()).user, null)
  await other.login({ email, password: admin.password })
  const password = resetPassword()
  await api.reject('POST', 'account', { password }, 403)
  await api.reject('POST', 'account', { password: password + 'x', currentPassword: admin.password }, 400)
  const updated = await api.post('account', { password, currentPassword: admin.password })
  assert.ok(!('password' in updated.user))
  assert.equal((await other.state()).user, null)
  await api.post('classes', { name: 'Grade 2' })
  await other.reject('POST', 'login', { email, password: admin.password }, 401)
  assert.equal((await other.login({ email, password })).user.id, initial.user.id)
})

test('login and credential checks share a five-attempt limit across clients and app instances', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'classwell-auth-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const options = { dbPath: join(directory, 'test.sqlite') }
  const api = await school(t, options)
  await api.login(admin)
  const other = api.other()
  const wrongPassword = resetPassword()
  const edit = { email: 'new@example.org', currentPassword: wrongPassword }
  for (let i = 0; i < 2; i++) await api.reject('POST', 'account', edit, 403)
  for (let i = 0; i < 3; i++) {
    await other.reject('POST', 'login', { email: admin.email.toUpperCase(), password: wrongPassword }, 401)
  }
  const reopened = await school(t, options)
  await reopened.reject('POST', 'login', admin, 429)
  await api.reject('POST', 'account', { ...edit, currentPassword: admin.password }, 429)
  assert.equal((await api.state()).user.email, admin.email)
  const db = openDatabase({ ...options, demo: false })
  db.prepare('UPDATE login_failures SET until=?').run(Date.now() - 1)
  db.close()
  assert.equal((await reopened.login(admin)).user.role, 'admin')

  const unknown = { email: 'unknown@example.org', password: newPassword() }
  for (let i = 0; i < 5; i++) await other.reject('POST', 'login', unknown, 401)
  await other.reject('POST', 'login', unknown, 429)
})

test('admins can enable sign-in on existing records and reset six-character credentials', async (t) => {
  const api = await school(t)
  const teacher = api.other()
  await api.login(admin)
  const [record] = (await api.post('teachers', { name: 'Jo Teacher' })).teachers
  const path = 'teachers/' + record.id
  const email = 'jo@example.org'
  await api.patch(path, { email })
  await teacher.reject('POST', 'login', { email, password: newPassword() }, 401)
  const password = resetPassword()
  for (const invalid of [
    password.slice(1),
    password + 'x',
    ' ' + password.slice(1),
    password.slice(1) + '\t',
  ]) {
    await api.reject('PATCH', path, { password: invalid }, 400)
    await api.reject(
      'POST',
      'students',
      { name: 'New Student', email: 'test@example.org', password: invalid },
      400,
    )
  }
  await api.patch(path, { password })
  assert.equal((await teacher.login({ email, password })).user.id, record.id)
  await api.patch(path, { name: 'Jo Renamed' })
  assert.equal((await teacher.state()).user.name, 'Jo Renamed')
  const newEmail = 'renamed@example.org'
  await api.patch(path, { email: newEmail })
  assert.equal((await teacher.state()).user, null)
  await teacher.login({ email: newEmail, password })
  const replacement = newPassword()
  await api.patch(path, { password: replacement })
  assert.equal((await teacher.state()).user, null)
  await teacher.reject('POST', 'login', { email: newEmail, password }, 401)
  assert.equal((await teacher.login({ email: newEmail, password: replacement })).user.role, 'teacher')
})

test('admin can assign, reassign and remove records without dangling links', async (t) => {
  const api = await school(t)
  await api.login(admin)
  const [a] = (await api.post('classes', { name: 'Class A', room: '101' })).classes
  const b = (await api.post('classes', { name: 'Class B' })).classes.find((c) => c.id !== a.id)
  await api.reject('POST', 'classes', { name: 'class a' })
  const [subject] = (await api.post('subjects', { name: 'Math', code: 'M1', classIds: [a.id, b.id] }))
    .subjects
  assert.deepEqual(subject.classIds.sort(), [a.id, b.id])
  await api.reject('PATCH', 'subjects/' + subject.id, { classIds: [a.id, 'missing'] })
  assert.deepEqual((await api.state()).subjects[0].classIds.sort(), [a.id, b.id])
  await api.reject('POST', 'subjects', { name: 'Music', code: 'm1' })
  const [teacher] = (await api.post('teachers', { name: 'Sam Lee' })).teachers
  const [student] = (await api.post('students', { name: 'Jo Kim', classId: a.id })).students
  const [parent] = (await api.post('parents', { name: 'Jo Lee', studentIds: [student.id] })).parents
  await api.reject('PATCH', 'parents/' + parent.id, { studentIds: [teacher.id] })
  await api.reject('POST', 'classes', { name: 'Class C', teacherIds: [teacher.id] })
  await api.reject('POST', 'teachers', { name: 'New Teacher', classIds: [a.id] })
  await api.reject('PATCH', 'classes/' + a.id, { teacherIds: [teacher.id] })
  await api.reject('PATCH', 'teachers/' + teacher.id, { classIds: [a.id] })
  await api.reject('PATCH', 'teachers/' + student.id, { name: 'Wrong role' })
  await api.reject('PATCH', 'students/' + student.id, { classId: 'CLS-999' })
  assert.deepEqual((await api.state()).parents[0].studentIds, [student.id])
  assert.equal(student.classId, a.id)
  const moved = await api.patch('students/' + student.id, { classId: b.id })
  assert.equal(moved.students[0].classId, b.id)
  const removed = await api.remove('classes/' + b.id)
  assert.equal(removed.students[0].classId, null)
  assert.deepEqual(removed.subjects[0].classIds, [a.id])
  assert.ok(removed.activity.length)
  await api.remove('students/' + student.id)
  assert.deepEqual((await api.state()).parents[0].studentIds, [])
  await api.remove('parents/' + parent.id)
  await api.remove('teachers/' + teacher.id)
  const final = await api.remove('subjects/' + subject.id)
  assert.deepEqual([final.students, final.teachers, final.subjects], [[], [], []])
})

test('classes and subjects edit the same assignments and invalid changes roll back', async (t) => {
  const api = await school(t)
  await api.login(admin)
  await api.post('subjects', { name: 'Math' })
  const [math, art] = (await api.post('subjects', { name: 'Art' })).subjects
  const first = await api.post('classes', {
    name: 'Class A',
    subjectIds: [math.id, art.id],
  })
  const [a] = first.classes
  const classesBySubject = (state) => state.subjects.map((s) => s.classIds.sort())
  assert.deepEqual(classesBySubject(first), [[a.id], [a.id]])
  const [, b] = (await api.post('classes', { name: 'Class B', subjectIds: [math.id] })).classes
  await api.patch('subjects/' + art.id, { classIds: [a.id, b.id] })
  await api.patch('subjects/' + math.id, { name: 'Mathematics' })
  const renamed = await api.patch('classes/' + a.id, { name: 'Class A1' })
  assert.deepEqual(classesBySubject(renamed), [
    [a.id, b.id],
    [a.id, b.id],
  ])
  const changed = await api.patch('classes/' + a.id, { subjectIds: [art.id, art.id] })
  assert.deepEqual(classesBySubject(changed), [[b.id], [a.id, b.id]])

  await api.reject('PATCH', 'classes/' + a.id, {
    name: 'Changed',
    subjectIds: [math.id, 'SUB-999'],
  })
  await api.reject('POST', 'classes', { name: 'Class C', subjectIds: [math.id, a.id] })
  assert.deepEqual(await api.state(), changed)
  const cleared = await api.patch('classes/' + b.id, { subjectIds: [] })
  assert.deepEqual(classesBySubject(cleared), [[], [a.id]])
})

test('teacher and subject edits share one set of links independent of class assignments', async (t) => {
  const api = await school(t)
  await api.login(admin)
  const [grade] = (await api.post('classes', { name: 'Class A' })).classes
  await api.post('subjects', { name: 'Math' })
  const [math, art] = (await api.post('subjects', { name: 'Art' })).subjects
  const [sam] = (await api.post('teachers', { name: 'Sam', subjectIds: [math.id, art.id, math.id] })).teachers
  assert.deepEqual(sam.subjectIds, [math.id, art.id])
  const [, alex] = (await api.post('teachers', { name: 'Alex' })).teachers
  assert.deepEqual(alex.subjectIds, [])
  const pair = await api.post('subjects', {
    name: 'Music',
    classIds: [grade.id],
    teacherIds: [sam.id, alex.id],
  })
  const music = pair.subjects.at(-1)
  const subjectsByTeacher = (state) => state.teachers.map((teacher) => teacher.subjectIds)
  assert.deepEqual(subjectsByTeacher(pair), [[math.id, art.id, music.id], [music.id]])
  assert.ok(!('teacherIds' in music))
  const teachersOnly = await api.patch('subjects/' + music.id, { teacherIds: [alex.id] })
  assert.deepEqual(teachersOnly.subjects, pair.subjects)
  assert.deepEqual(subjectsByTeacher(teachersOnly), [[math.id, art.id], [music.id]])
  await api.patch('teachers/' + alex.id, { subjectIds: [art.id, music.id] })
  await api.patch('teachers/' + sam.id, { name: 'Samuel' })
  const changed = await api.patch('subjects/' + art.id, { classIds: [grade.id] })
  assert.deepEqual(subjectsByTeacher(changed), [
    [math.id, art.id],
    [music.id, art.id],
  ])

  await api.reject('POST', 'teachers', { name: 'Invalid', subjectIds: [math.id, grade.id] })
  await api.reject('PATCH', 'teachers/' + alex.id, { subjectIds: null })
  await api.reject('PATCH', 'subjects/' + music.id, { classIds: [], teacherIds: [sam.id, changed.user.id] })
  assert.deepEqual(await api.state(), changed)

  const cleared = await api.patch('teachers/' + sam.id, { subjectIds: [] })
  assert.deepEqual(subjectsByTeacher(cleared), [[], [music.id, art.id]])
  const removed = await api.remove('subjects/' + music.id)
  assert.deepEqual(subjectsByTeacher(removed), [[], [art.id]])
  const empty = await api.patch('subjects/' + art.id, { teacherIds: [] })
  assert.deepEqual(subjectsByTeacher(empty), [[], []])
  assert.deepEqual(empty.subjects.find((s) => s.id === art.id).classIds, [grade.id])
})

test('teachers can read the catalog while families see only their own records and subjects', async (t) => {
  const api = await school(t)
  await api.login(admin)
  const [a] = (await api.post('classes', { name: 'Class A' })).classes
  const b = (await api.post('classes', { name: 'Class B' })).classes.find((c) => c.id !== a.id)
  await api.post('subjects', { name: 'Music', classIds: [a.id, b.id] })
  await api.post('subjects', { name: 'Math', classIds: [b.id] })
  const [music, math, physics] = (await api.post('subjects', { name: 'Physics' })).subjects
  const password = newPassword()
  const teacher = { name: 'Sam Lee', email: 'sam@example.org', password }
  const student = { name: 'Jo Kim', email: 'jo@example.org', password, classId: a.id }
  await api.reject('POST', 'teachers', { name: 'No Email', password })
  await api.reject('POST', 'teachers', { ...teacher, password: 'bad' })
  const [sam] = (await api.post('teachers', { ...teacher, subjectIds: [music.id] })).teachers
  await api.patch('teachers/' + sam.id, { subjectIds: [music.id, physics.id] })
  await api.reject('PATCH', 'teachers/' + sam.id, {
    password: resetPassword(),
    subjectIds: [math.id, 'SUB-999'],
  })
  await api.post('teachers', { name: 'Kai Doe', subjectIds: [math.id] })
  await api.reject('POST', 'students', { ...student, email: teacher.email.toUpperCase() })
  const [jo] = (await api.post('students', student)).students
  await api.post('students', { name: 'Classmate', classId: a.id })
  await api.post('students', { name: 'Other Student', classId: b.id })
  const parent = { name: 'Alex Kim', email: 'alex@example.org', password, studentIds: [jo.id] }
  const all = await api.post('parents', parent)
  for (const [role, person] of Object.entries({ teacher, student, parent })) {
    await api.post('logout')
    const state = await api.login(person)
    assert.equal(state.user.role, role)
    if (role === 'teacher') {
      assert.deepEqual(state.classes, all.classes)
      assert.deepEqual(state.subjects, all.subjects)
      assert.deepEqual(
        state.teachers.map((person) => person.id),
        [state.user.id],
      )
      assert.deepEqual(state.students, [])
      assert.deepEqual(state.parents, [])
      assert.deepEqual(state.teachers[0].subjectIds, [music.id, physics.id])
      await api.reject('PATCH', 'teachers/' + sam.id, { subjectIds: [] })
      await api.reject('PATCH', 'subjects/' + math.id, { teacherIds: [sam.id] })
      const updated = await api.post('account', { name: 'Samuel Lee', subjectIds: [] })
      assert.deepEqual(updated.teachers[0].subjectIds, [music.id, physics.id])
    } else {
      assert.deepEqual(state.classes, [a])
      assert.deepEqual(
        state.subjects.map((subject) => subject.classIds),
        [[a.id]],
      )
      assert.deepEqual(state.teachers, [])
      assert.deepEqual(state.students, [jo])
    }
    assert.deepEqual(state.activity, [])
    await api.reject('PATCH', 'students/' + jo.id, { classId: b.id })
    await api.reject('PATCH', 'classes/' + a.id, { subjectIds: [] })
    await api.reject('POST', 'subjects', { name: 'Science' })
    await api.reject('DELETE', 'classes/' + a.id)
    await api.reject('POST', 'account', { role: 'admin' }, 403)
    const self = await api.post('account', { classId: b.id, classIds: [b.id], studentIds: [] })
    assert.equal(self.user.role, role)
    assert.deepEqual(self.classes, state.classes)
    assert.deepEqual(self.students, state.students)
  }
})

test('a file database retains assignments across restarts and rejects demo access to live data', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'classwell-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const options = { dbPath: join(directory, 'test.sqlite'), demo: false }
  assert.throws(() => openDatabase(options), /ADMIN_EMAIL/)
  const db = openDatabase({ ...options, admin })
  const userId = db.prepare("SELECT id FROM users WHERE role='admin'").get().id
  editRecord(db, 'POST', 'classes', null, { name: 'Class A' })
  const [group] = readState(db, false, userId).classes
  editRecord(db, 'POST', 'students', null, { name: 'Jo Kim', classId: group.id })
  editRecord(db, 'POST', 'subjects', null, { name: 'Art' })
  const [art] = readState(db, false, userId).subjects
  editRecord(db, 'POST', 'teachers', null, { name: 'Alex', subjectIds: [art.id] })
  db.close()
  assert.throws(() => openDatabase({ ...options, demo: true }), /separate DB_PATH/)
  const reopened = openDatabase(options)
  const { classes, students, teachers } = readState(reopened, false, userId)
  assert.deepEqual(teachers[0].subjectIds, [art.id])
  editRecord(reopened, 'DELETE', 'teachers', teachers[0].id)
  assert.equal(reopened.prepare('SELECT 1 FROM teacher_subjects').get(), undefined)
  assert.deepEqual(readState(reopened, false, userId).subjects, [art])
  reopened.close()
  assert.equal(classes.length, 1)
  assert.equal(students[0].classId, group.id)
})
