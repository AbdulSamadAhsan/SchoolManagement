import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as registry } from './registry.mjs'
import { edit as enroll } from './enrollment.mjs'
import { manage, saveDocument } from './intake.mjs'
import { edit, authorize, delegation } from './control.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const password = () => randomBytes(3).toString('hex')
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'principal@school.example', password: password() },
  })
  t.after(() => db.close())
  const state = (who = admin) => readState(db, false, who.id)
  const create = (collection, data) => edit(db, admin, 'POST', collection, null, data)
  const add = (collection, data) => editRecord(db, 'POST', collection, null, data)
  const { id: sessionId, startDate: date } = state().academicSessions.find((s) => s.active)
  let count = 0
  function staff(role, branchId) {
    const name = 'Officer ' + ++count
    const email = 'office' + count + '@school.example'
    if (Array.isArray(role)) {
      create('accessroles', { name, grants: role })
      role = state().accessControl.roles.find((r) => r.name === name).id
    } else role = 'preset:' + role
    create('officers', { name, email, roleId: role, password: password(), enabled: true, branchId })
    const account = state().accessControl.accounts.find((a) => a.email === email)
    return { role: 'admin', id: account.id }
  }
  const allow = (who, collection, input = {}, id, method = id ? 'PATCH' : 'POST') =>
    authorize(db, who, collection, method, input, id)
  const denied = (...args) => assert.throws(() => allow(...args), { status: 403 })
  function branch(code) {
    const classId = 'CLS-' + code
    const teacherId = 'TCH-' + code
    const studentId = 'STU-' + code
    add('classes', { name: 'Class ' + code })
    add('students', { name: 'Pupil ' + code, classId })
    add('teachers', { name: 'Teacher ' + code })
    registry(db, admin, 'POST', 'branches', null, {
      name: 'Campus ' + code,
      classIds: [classId],
      teacherIds: [teacherId],
    })
    return { classId, teacherId, studentId }
  }
  return { db, state, create, staff, allow, denied, branch, add, sessionId, date }
}

test('presets create ordinary roles atomically, never silently replace an existing role or confer account administration', (t) => {
  const { db, state, staff, denied, allow, create } = setup(t)
  const { presets, options } = state().accessControl
  assert.equal(new Set(presets.map((r) => r.id)).size, presets.length)
  for (const preset of presets)
    for (const grant of preset.grants)
      assert.ok(
        options.some((o) => o.key === grant && (!preset.branchRequired || o.branchAllowed)),
        grant,
      )
  const head = staff('principal')
  const report = state(head)
  assert.deepEqual(report.user.pages, ['oversight', 'reports', 'approvals', 'assistant'])
  assert.equal(report.spending.review, true)
  assert.equal(report.spending.submit, false)
  assert.equal(report.accessControl, undefined)
  assert.equal(report.fees, undefined)
  assert.equal(report.payroll, undefined)
  for (const key of [
    'grading',
    'exams',
    'students',
    'fees',
    'officers',
    'accessroles',
    'policy',
    'network',
    'payouts',
    'wellbeing',
  ])
    denied(head, key)
  denied(head, 'expenses')
  allow(head, 'expenses', { action: 'approve' }, 'EXP-001')
  assert.throws(() => staff('principal'), { status: 409 })
  assert.throws(() => staff('branch-manager'), { status: 409 })
  assert.equal(state().accessControl.roles.length, 1)
  assert.throws(() => create('accessroles', { name: 'Invalid', grants: ['graduates', 'attendance'] }), {
    status: 400,
  })
  assert.throws(() => create('accessroles', { name: 'Invalid', grants: ['network', 'graduates'] }), {
    status: 400,
  })
  const alumni = staff('alumni-member')
  assert.deepEqual(state(alumni).user.pages, ['graduates'])
  denied(alumni, 'alumni')
  const network = staff('super-admin')
  assert.deepEqual(state(network).user.pages, ['network'])
  denied(network, 'officers')
  db.prepare('INSERT INTO school_identity VALUES (?)').run('demo-child')
  assert.equal(
    state().accessControl.presets.some((r) => r.grants.includes('network')),
    false,
  )
  assert.equal(
    state().accessControl.options.some((r) => r.key === 'network'),
    false,
  )
  assert.throws(() => delegation(db, network), { status: 403 })
  assert.throws(() => create('accessroles', { name: 'Another', grants: ['network'] }), { status: 403 })
})

test('summary access reveals aggregate data only, branch manager edits are scoped and membership changes revoke historical visibility', (t) => {
  const { db, state, staff, branch, add, sessionId, date, denied, allow } = setup(t)
  const { classId, teacherId, studentId } = branch('001')
  branch('002')
  add('attendance', { sessionId, date, classId, records: [{ studentId, status: 'late' }] })
  add('staffattendance', { sessionId, date, records: [{ teacherId, status: 'absent' }] })
  add('fees', { sessionId, studentId, name: 'Tuition', amountMinor: 1000, dueDate: date })
  add('payments', { sessionId, feeId: state().fees[0].id, date, amountMinor: 400 })
  add('subjects', { name: 'Maths', classIds: [classId] })
  add('exams', {
    classId,
    sessionId,
    subjectId: 'SUB-001',
    name: 'Quiz',
    date,
    time: '09:00',
    totalMarks: 20,
    results: [{ studentId, marks: 15 }],
  })
  const observer = staff(['oversight'], 'BRN-001')
  const summary = state(observer)
  assert.deepEqual(summary.oversight, {
    scope: 'Campus 001',
    sessionId,
    teachers: 1,
    staffMarked: 1,
    staffPresent: 0,
    classes: [
      {
        id: classId,
        name: 'Class 001',
        students: 1,
        present: 1,
        marked: 1,
        billedMinor: 1000,
        paidMinor: 400,
        average: 75,
        exams: 1,
      },
    ],
  })
  assert.doesNotMatch(JSON.stringify(summary), /STU-|TCH-|CLS-002|Pupil|Tuition|Quiz/)
  denied(observer, 'attendance', { classId, records: [{ studentId }] })
  const manager = staff('branch-manager', 'BRN-001')
  assert.ok(state(manager).user.pages.includes('reports'))
  assert.equal(state(manager).user.customTitle, 'Branch manager · Campus 001')
  assert.equal(state(manager).payroll, undefined)
  denied(manager, 'grading')
  denied(manager, 'expenses', { action: 'approve' }, 'EXP-001')
  allow(manager, 'admissions', { classId })
  denied(manager, 'admissions', { classId: 'CLS-002' })
  const account = state().accessControl.accounts.find((a) => a.id === manager.id)
  assert.throws(() => edit(db, admin, 'PATCH', 'officers', account.id, { ...account, branchId: '' }), {
    status: 409,
  })
  editRecord(db, 'PATCH', 'students', studentId, { classId: 'CLS-002' })
  const moved = state(manager)
  assert.equal(moved.oversight.classes[0].paidMinor, 0)
  assert.equal(moved.oversight.classes[0].average, null)
  assert.equal(moved.oversight.classes[0].marked, 0)
  assert.doesNotMatch(JSON.stringify(moved), /CLS-002|STU-|Pupil|Tuition/)
})

test('branch application documents and decisions follow both class and student, independently of application editing', async (t) => {
  const { db, state, staff, branch, sessionId, allow, denied } = setup(t)
  const pending = []
  for (const code of ['001', '002']) {
    const { classId } = branch(code)
    enroll(db, admin, 'POST', 'admissions', null, {
      classId,
      sessionId,
      name: 'Applicant ' + code,
      phone: '123456' + code,
    })
    const id = state().admissions[0].id
    db.prepare('INSERT INTO web_applications VALUES (?,?,?)').run(id, 'Ref ' + code, 'guardian@example.org')
    saveDocument(db, id, {
      category: 'Proof of age',
      name: code + '.pdf',
      data: Buffer.from('%PDF-file').toString('base64'),
    })
    pending.push(state().admissions[0])
  }
  const [here, away] = pending
  const applicant = staff(['admissions'], 'BRN-001')
  allow(applicant, 'admissions', { action: 'update' }, here.id)
  denied(applicant, 'admissions', { action: 'enroll' }, here.id)
  denied(applicant, 'admissions', { classId: null, action: 'update' }, here.id)
  denied(applicant, 'admissions', { classId: here.classId, action: 'update' }, away.id)
  await assert.rejects(() => manage(db, applicant, 'GET', here.documents[0].id), { status: 403 })
  const reviewer = staff(['documents', 'enroll'], 'BRN-001')
  assert.equal(state(reviewer).admissions.length, 1)
  assert.equal((await manage(db, reviewer, 'GET', here.documents[0].id)).name, '001.pdf')
  await assert.rejects(() => manage(db, reviewer, 'GET', away.documents[0].id), { status: 403 })
  await assert.rejects(() => manage(db, reviewer, 'DELETE', away.documents[0].id, { revision: 1 }), {
    status: 403,
  })
  await manage(db, reviewer, 'PATCH', here.documents[0].id, { revision: 1, status: 'verified' })
  denied(reviewer, 'admissions', { action: 'update' }, here.id)
  denied(reviewer, 'admissions', { action: 'enroll', classId: away.classId }, here.id)
  const action = { action: 'enroll', revision: 2 }
  allow(reviewer, 'admissions', action, here.id)
  enroll(db, reviewer, 'PATCH', 'admissions', here.id, action)
  const { studentId } = state(reviewer).admissions[0]
  editRecord(db, 'PATCH', 'students', studentId, { classId: away.classId })
  assert.deepEqual(state(reviewer).admissions, [])
  await assert.rejects(() => manage(db, reviewer, 'GET', here.documents[0].id), { status: 403 })
})

test('payroll preparation, manual payment, transport review and hostel access do not imply other privileges', (t) => {
  const { db, state, staff, branch, sessionId, date, add, allow, denied } = setup(t)
  for (const code of ['001', '002']) {
    const { teacherId } = branch(code)
    add('payroll', { sessionId, month: date.slice(0, 7), teacherId, baseMinor: 8000 })
  }
  const editor = staff(['payroll'], 'BRN-001')
  const reviewer = staff(['salaryReview'], 'BRN-001')
  assert.ok(state(reviewer).user.pages.includes('salaries'))
  assert.ok(!state(editor).user.pages.includes('salaries'))
  const [slip] = state(editor).payroll
  const other = state().payroll.find((p) => p.id !== slip.id)
  assert.equal(state(editor).payroll.length, 1)
  allow(editor, 'payroll', { baseMinor: 9000 }, slip.id)
  denied(editor, 'payroll', { status: 'paid' }, slip.id)
  denied(editor, 'payroll', { baseMinor: 9000 }, other.id)
  denied(reviewer, 'payroll', { baseMinor: 9000 }, slip.id)
  allow(reviewer, 'payroll', { status: 'paid' }, slip.id)
  denied(reviewer, 'payroll', { status: 'paid' }, other.id)
  db.prepare('DELETE FROM branch_teachers WHERE teacherId=?').run(slip.teacherId)
  assert.equal(state(editor).payroll.length, 0)
  denied(editor, 'payroll', {}, slip.id, 'DELETE')
  const hr = staff('hr-manager')
  allow(hr, 'applicants')
  assert.equal(state(hr).payroll.length, 2)
  for (const key of ['transferspay', 'teachers', 'students', 'expenses', 'admissions']) denied(hr, key)
  const observer = staff(['hostelView', 'payrollView', 'recruitmentView', 'admissionView'])
  for (const key of ['rooms', 'stays', 'payroll', 'applicants', 'admissions', 'intakefile'])
    denied(observer, key)
  const transport = staff('transport-coordinator')
  assert.deepEqual(state(transport).transportReports, [])
  allow(transport, 'tracking', {}, 'RTE-001', 'GET')
  allow(transport, 'transportreports', {}, 'RPT-001')
  denied(transport, 'tracking', {}, 'RTE-001')
  denied(transport, 'transporters')
  assert.throws(() => staff('transport-coordinator', 'BRN-001'), { status: 409 })
})

test('the additional roles of a staff account cannot widen its branch or include dedicated accounts', (t) => {
  const { db, state, create, branch } = setup(t)
  branch('001')
  const basic = {
    name: 'Library officer',
    email: 'trial@example.test',
    enabled: true,
    password: password(),
    roleId: 'preset:librarian',
  }
  const invalid = (input, status) =>
    assert.throws(() => create('officers', { ...basic, ...input }), { status })
  invalid({ additionalRoleIds: ['preset:branch-manager'] }, 409)
  invalid({ additionalRoleIds: ['preset:fee-cashier'], branchId: 'BRN-001' }, 409)
  invalid({ additionalRoleIds: ['preset:librarian'] }, 400)
  invalid({ additionalRoleIds: ['preset:alumni-member'] }, 400)
  invalid({ additionalRoleIds: ['preset:super-admin'] }, 400)
  assert.deepEqual(state().accessControl.roles, [])
  create('officers', { ...basic, additionalRoleIds: ['preset:receptionist'] })
  const {
    accounts: [account],
    roles,
  } = state().accessControl
  for (const role of roles) {
    for (const grants of [['network'], ['graduates']]) {
      assert.throws(() => edit(db, admin, 'PATCH', 'accessroles', role.id, { ...role, grants }), {
        status: 409,
      })
    }
  }
  const [id] = account.additionalRoleIds
  assert.throws(
    () => edit(db, admin, 'PATCH', 'officers', account.id, { ...account, additionalRevisions: { [id]: 0 } }),
    { status: 409 },
  )
  assert.throws(() => delegation(db, { id: account.id, role: 'admin', staffRoleId: 'ACL-999' }), {
    status: 403,
  })
})

test('every staff AI suggestion uses an assigned tool and summarizes the current projection locally', async (t) => {
  const { state, db, branch, staff } = setup(t)
  const { ask } = await import('./assistant.mjs')
  branch('001')
  const fetcher = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network call'))
  t.mock.property(process, 'env', { GEMINI_API_KEY: 'mock-key' })
  const templates = state().accessControl.presets.filter((p) => p.grants.includes('assistant'))
  assert.equal(templates.length, 17)
  for (const preset of templates) {
    const user = staff(preset.id.slice(7), preset.branchRequired ? 'BRN-001' : undefined)
    const view = state(user)
    assert.equal(view.assistant.enabled, false)
    assert.deepEqual(view.assistant.actions, [])
    assert.ok(view.assistant.ideas.length >= 2, preset.name)
    for (const question of view.assistant.ideas) {
      const result = await ask(db, user, { question, mode: 'school' }, undefined, () => view)
      assert.equal(result.mode, 'school')
      assert.equal(result.action, undefined)
      assert.ok(view.user.pages.includes(result.cards[0]?.page), preset.name + ' ' + question)
      assert.doesNotMatch(JSON.stringify(result), /NaN|undefined|STU-|OFC-|ADM-|TCH-/)
    }
    await assert.rejects(
      ask(db, user, { question: 'Help', mode: 'gemini' }, undefined, () => view),
      { status: 403 },
    )
  }
  assert.equal(fetcher.mock.callCount(), 0)
})
