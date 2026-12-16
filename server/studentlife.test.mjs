import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { read, edit } from './studentlife.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const teacher = { id: 'TCH-001', role: 'teacher' }
const a = { id: 'STU-001', role: 'student' },
  b = { id: 'STU-002', role: 'student' }
const parent = { id: 'PAR-001', role: 'parent' }
const today = new Date().toISOString().slice(0, 10)
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'school@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (collection, data) => editRecord(db, 'POST', collection, null, data)
  add('classes', { name: 'Year 6' })
  add('subjects', { name: 'Art', classIds: ['CLS-001'] })
  add('teachers', { name: 'Reese', subjectIds: ['SUB-001'] })
  add('students', { name: 'Alex', classId: 'CLS-001' })
  add('students', { name: 'Bob' })
  add('parents', { name: 'Carol', studentIds: [a.id] })
  const state = (user) => readState(db, false, user.id)
  const send = (user, collection, input, id) => edit(db, user, id ? 'PATCH' : 'POST', collection, id, input)
  return { db, add, state, send, life: (user) => state(user).studentlife }
}

test('study plans and private projects respect ownership and require valid input', (t) => {
  const { db, send, life } = setup(t)
  assert.deepEqual(read(db, null), {})
  const task = { name: 'Read', date: today, duration: 25, time: '14:10', notes: 'Personal notes' }
  const project = {
    name: 'Study report',
    date: today,
    category: 'Science',
    details: 'Private project\nSecond line',
    url: 'https://example.test/files',
  }
  send(a, 'studyplans', task)
  send(a, 'portfolios', project)
  assert.equal(life(a).plans[0].done, false)
  assert.equal(life(a).portfolio[0].details, project.details)
  assert.throws(() => send(b, 'studyplans', { done: true }, 'PLN-001'), { status: 404 })
  assert.throws(() => edit(db, b, 'DELETE', 'portfolios', 'PRT-001', {}), { status: 404 })
  assert.throws(() => send(a, 'portfolios', { ...project, url: 'javascript:alert(1)' }), { status: 400 })
  assert.throws(() => send(a, 'portfolios', { ...project, submissionId: 'ANS-111' }), { status: 404 })
  assert.throws(() => send(a, 'studyplans', { ...task, time: '31:58' }), { status: 400 })
  assert.throws(() => send(a, 'studyplans', { ...task, duration: 0 }), { status: 400 })
  assert.throws(() => send(a, 'studyplans', { ...task, studentId: b.id }), { status: 400 })
  for (const user of [admin, teacher, parent]) {
    assert.throws(() => send(user, 'studyplans', task), { status: 403 })
    assert.throws(() => send(user, 'portfolios', project), { status: 403 })
    assert.equal(life(user)?.portfolio, undefined)
    assert.equal(life(user)?.plans, undefined)
  }
  send(a, 'studyplans', { done: true }, 'PLN-001')
  send(a, 'portfolios', { name: 'New title' }, 'PRT-001')
  assert.equal(life(a).plans[0].done, true)
  assert.equal(life(a).portfolio[0].name, 'New title')
  assert.deepEqual(life(b).plans, [])
  assert.deepEqual(life(b).portfolio, [])
  edit(db, a, 'DELETE', 'studyplans', 'PLN-001')
  edit(db, a, 'DELETE', 'portfolios', 'PRT-001')
  assert.deepEqual(life(a).plans, [])
  assert.deepEqual(life(a).portfolio, [])
})

test('scholarship awards validate ownership, amounts and the current balance and update the fee atomically', (t) => {
  const { db, send, add, state, life } = setup(t)
  const session = state(admin).academicSessions[0]
  const request = {
    feeId: 'FEE-001',
    requestedMinor: 9000,
    basis: 'Academic merit',
    statement: 'Award request',
  }
  add('fees', {
    name: 'Tuition',
    amountMinor: 12000,
    studentId: a.id,
    sessionId: session.id,
    dueDate: session.endDate,
  })
  assert.throws(() => send(b, 'scholarships', request), { status: 404 })
  assert.throws(() => send(a, 'scholarships', { ...request, requestedMinor: 12001 }), { status: 409 })
  send(a, 'scholarships', request)
  assert.throws(() => send(a, 'scholarships', request), { status: 409 })
  assert.throws(() => send(b, 'scholarships', { status: 'Withdrawn' }, 'SHP-001'), { status: 404 })
  assert.throws(() => send(a, 'scholarships', { status: 'Approved' }, 'SHP-001'), { status: 403 })
  send(a, 'scholarships', { status: 'Withdrawn' }, 'SHP-001')
  send(a, 'scholarships', request)
  add('payments', { feeId: 'FEE-001', sessionId: session.id, date: today, amountMinor: 5000 })
  const decision = { status: 'Approved', amountMinor: 9000 }
  assert.throws(() => send(admin, 'scholarships', decision, 'SHP-002'), { status: 409 })
  assert.equal(state(admin).fees[0].amountMinor, 12000)
  assert.equal(life(a).scholarships[0].status, 'Pending')
  send(admin, 'scholarships', { ...decision, amountMinor: 6000, response: 'Granted' }, 'SHP-002')
  assert.equal(state(admin).fees[0].amountMinor, 6000)
  assert.equal(state(admin).fees[0].adjustments[0].type, 'scholarship')
  assert.equal(life(a).scholarships[0].awardedMinor, 6000)
  assert.deepEqual(life(b).scholarships, [])
  assert.equal(life(teacher).scholarships, undefined)
  assert.throws(() => send(admin, 'scholarships', { ...decision, amountMinor: 100 }, 'SHP-002'), {
    status: 409,
  })
  editRecord(db, 'PATCH', 'adjustments', 'ADJ-001', { sessionId: session.id, voided: true })
  assert.equal(life(a).scholarships[0].status, 'Voided')
  assert.equal(state(admin).fees[0].amountMinor, 12000)
})

test('an application cannot silently switch to a changed charge while the student writes it', (t) => {
  const { db, send, add, state, life } = setup(t)
  const session = state(admin).academicSessions[0]
  const fee = { name: 'Exam fee', amountMinor: 10000, sessionId: session.id, dueDate: session.endDate }
  add('fees', { ...fee, studentId: a.id })
  const apply = (expectedFee) =>
    send(a, 'scholarships', {
      feeId: 'FEE-001',
      requestedMinor: 5000,
      basis: 'Financial need',
      statement: 'Request for assistance',
      expectedFee,
    })
  const selection = () => state(a).online.balances[0]
  const original = selection()
  editRecord(db, 'PATCH', 'fees', original.feeId, { ...fee, name: 'Bus fare' })
  assert.throws(() => apply(original), { status: 409, message: /selected fee changed/ })
  const renamed = selection()
  editRecord(db, 'PATCH', 'fees', original.feeId, { ...fee, name: 'Bus fare', dueDate: session.startDate })
  assert.throws(() => apply(renamed), { status: 409 })
  const revised = selection()
  add('payments', { feeId: original.feeId, sessionId: session.id, date: today, amountMinor: 1000 })
  assert.throws(() => apply(revised), { status: 409 })
  assert.deepEqual(life(admin).scholarships, [])
  assert.equal(db.prepare('SELECT count(*) n FROM scholarship_fee_terms').get().n, 0)
  apply(selection())
  const [request] = life(admin).scholarships
  assert.equal(request.id, 'SHP-001')
  assert.equal(request.originalFee.name, 'Bus fare')
  assert.equal(request.originalFee.amountMinor, 10000)
  assert.equal(request.requiresReview, false)
})

test('a changed scholarship charge needs an explicit review that still matches at award time', (t) => {
  const { db, send, add, state, life } = setup(t)
  const session = state(admin).academicSessions[0]
  const fee = { name: 'Exam fee', amountMinor: 10000, sessionId: session.id, dueDate: session.endDate }
  add('fees', { ...fee, studentId: a.id })
  send(a, 'scholarships', {
    feeId: 'FEE-001',
    requestedMinor: 5000,
    basis: 'Financial need',
    statement: 'Help with exams',
  })
  const application = () => life(admin).scholarships[0]
  const approve = (reviewedFee) =>
    send(admin, 'scholarships', { status: 'Approved', amountMinor: 5000, reviewedFee }, 'SHP-001')
  const change = (terms) => editRecord(db, 'PATCH', 'fees', 'FEE-001', { ...fee, ...terms })
  const original = { ...fee, sessionName: session.name }
  assert.deepEqual(application().originalFee, original)
  assert.equal(application().requiresReview, false)
  change({ name: 'Bus fare' })
  assert.equal(application().requiresReview, true)
  assert.equal(life(a).scholarships[0].currentFee.name, 'Bus fare')
  assert.throws(() => approve(), { status: 409 })
  const renamed = application().currentFee
  change({ amountMinor: 13000 })
  assert.throws(() => approve(), { status: 409 })
  assert.throws(() => approve(renamed), { status: 409 })
  const raised = application().currentFee
  change({ amountMinor: 13000, dueDate: session.startDate })
  assert.throws(() => approve(raised), { status: 409 })
  assert.equal(application().status, 'Pending')
  assert.equal(db.prepare('SELECT count(*) n FROM fee_adjustments').get().n, 0)
  const reviewed = application().currentFee
  approve(reviewed)
  assert.equal(state(admin).fees[0].amountMinor, 8000)
  assert.equal(application().status, 'Approved')
  assert.deepEqual(application().originalFee, original)
  assert.deepEqual(application().currentFee, reviewed)
})

test('a pending scholarship from before fee snapshots cannot bypass review', (t) => {
  const { db, send, add, state, life } = setup(t)
  const session = state(admin).academicSessions[0]
  add('fees', {
    studentId: a.id,
    name: 'Exam fee',
    amountMinor: 10000,
    sessionId: session.id,
    dueDate: session.endDate,
  })
  db.prepare(
    `INSERT INTO scholarship_requests(id,studentId,feeId,feeName,sessionName,requestedMinor,basis,statement,applied,status)
     VALUES('SHP-001',?,'FEE-001','Exam fee',?,5000,'Financial need','Help with exams',?,'Pending')`,
  ).run(a.id, session.name, today)
  const application = life(admin).scholarships[0]
  assert.equal(application.originalFee, null)
  assert.equal(application.requiresReview, true)
  const decision = { status: 'Approved', amountMinor: 5000 }
  assert.throws(() => send(admin, 'scholarships', decision, application.id), { status: 409 })
  send(admin, 'scholarships', { ...decision, reviewedFee: application.currentFee }, application.id)
  assert.equal(life(a).scholarships[0].status, 'Approved')
  assert.equal(state(admin).fees[0].amountMinor, 5000)
})

test('club rosters are private with one registration per seat and student', (t) => {
  const { send, life, db } = setup(t)
  const club = { name: 'Art club', schedule: 'Fridays', location: 'Studio', capacity: 1 }
  const join = { action: 'join' }
  assert.throws(() => send(a, 'clubs', club), { status: 403 })
  send(admin, 'clubs', club)
  send(a, 'clubs', join, 'CLB-001')
  assert.equal(life(a).clubs[0].registered, true)
  assert.equal(life(b).clubs[0].registered, false)
  assert.equal(life(b).members, undefined)
  assert.equal(life(admin).members[0].studentId, a.id)
  assert.throws(() => send(a, 'clubs', join, 'CLB-001'), { status: 409 })
  assert.throws(() => send(b, 'clubs', join, 'CLB-001'), { status: 409 })
  assert.throws(() => edit(db, admin, 'DELETE', 'clubs', 'CLB-001'), { status: 409 })
  send(admin, 'clubs', { open: false }, 'CLB-001')
  send(a, 'clubs', { action: 'leave' }, 'CLB-001')
  assert.throws(() => send(b, 'clubs', join, 'CLB-001'), { status: 409 })
  send(admin, 'clubs', { open: true }, 'CLB-001')
  send(b, 'clubs', join, 'CLB-001')
  send(admin, 'clubs', { action: 'remove', studentId: b.id }, 'CLB-001')
  assert.deepEqual(life(admin).members, [])
})

test('award and revocation scope follows teacher subject links', (t) => {
  const { send, life, db } = setup(t)
  const badge = {
    name: 'Star writer',
    category: 'Creativity',
    points: 20,
    reason: 'An original story.',
    studentId: a.id,
  }
  for (const user of [a, parent]) assert.throws(() => send(user, 'badges', badge), { status: 403 })
  assert.throws(() => send(teacher, 'badges', { ...badge, studentId: b.id }), { status: 403 })
  send(teacher, 'badges', badge)
  send(admin, 'badges', badge)
  assert.equal(life(a).badges.length, 2)
  assert.equal(life(b).badges.length, 0)
  assert.equal(life(teacher).badges.length, 1)
  assert.throws(() => send(teacher, 'badges', { revoke: true }, 'BDG-002'), { status: 403 })
  editRecord(db, 'PATCH', 'teachers', teacher.id, { subjectIds: [] })
  assert.equal(life(teacher).badges.length, 0)
  assert.throws(() => send(teacher, 'badges', { revoke: true }, 'BDG-001'), { status: 403 })
  send(admin, 'badges', { revoke: true }, 'BDG-001')
  assert.equal(life(a).badges.length, 1)
})

test('reservation order is enforced for both issuance paths and a return releases a copy', (t) => {
  const { db, life, send, add, state } = setup(t)
  add('books', { name: 'Algebra', copies: 1 })
  const bookId = 'BOK-001'
  const loan = { bookId, borrowerId: b.id, issuedDate: today, dueDate: today }
  send(a, 'reservations', { bookId })
  send(b, 'reservations', { bookId })
  assert.equal(life(b).reservations.length, 1)
  assert.equal(life(b).reservations[0].position, 2)
  assert.equal(life(admin).reservations.length, 2)
  assert.throws(() => send(b, 'reservations', { bookId }), { status: 409 })
  assert.throws(() => send(b, 'reservations', { action: 'cancel' }, 'RSV-001'), { status: 404 })
  assert.throws(() => editRecord(db, 'DELETE', 'books', bookId), { status: 409 })
  assert.throws(() => editRecord(db, 'PATCH', 'books', bookId, { archived: true }), { status: 409 })
  assert.throws(() => add('loans', loan), { status: 409 })
  assert.throws(() => add('loans', { ...loan, borrowerId: teacher.id }), { status: 409 })
  const issue = { action: 'issue', dueDate: today }
  assert.throws(() => send(a, 'reservations', issue, 'RSV-001'), { status: 403 })
  assert.throws(() => send(admin, 'reservations', issue, 'RSV-002'), { status: 409 })
  send(admin, 'reservations', issue, 'RSV-001')
  assert.equal(life(a).reservations[0].status, 'Issued')
  assert.equal(state(a).services.loans[0].name, 'Algebra')
  assert.throws(() => send(a, 'reservations', { bookId }), { status: 409 })
  assert.equal(life(b).reservations[0].position, 1)
  assert.throws(() => send(admin, 'reservations', issue, 'RSV-001'), { status: 409 })
  editRecord(db, 'PATCH', 'loans', 'LON-001', { returnedDate: today })
  add('loans', loan)
  assert.equal(life(b).reservations[0].loanId, 'LON-002')
  send(a, 'reservations', { bookId })
  send(a, 'reservations', { action: 'cancel' }, 'RSV-003')
  assert.equal(life(a).reservations[0].status, 'Cancelled')
})
