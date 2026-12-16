import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { learningCards } from './assistant-learning.mjs'
import { editCoursework, editSubmission } from './coursework.mjs'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'

const now = new Date('2026-03-10T10:00:00Z')
const sessionId = 'ACY-001'
const studentId = 'STU-001'
const student = { role: 'student', id: studentId }
const parent = { role: 'parent', id: 'PAR-001' }
const sibling = 'STU-002'
const classId = 'CLS-001'
const subjectId = 'SUB-001'

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (kind, body) => editRecord(db, 'POST', kind, null, body)
  const change = (kind, id, body) => editRecord(db, 'PATCH', kind, id, body)
  change('academics', sessionId, { name: 'Current', startDate: '2026-01-01', endDate: '2026-12-31' })
  for (const name of ['A', 'B']) add('classes', { name })
  for (const name of ['Math', 'Music']) add('subjects', { name, classIds: [classId, 'CLS-002'] })
  for (const name of ['Jo', 'Eli', 'Ari']) add('students', { name, classId })
  add('parents', { name: 'Lee', studentIds: [studentId, sibling] })
  const answers = () => learningCards(db, student, { now })
  const family = () => learningCards(db, parent, { now, studentId })
  return { db, add, change, answers, family }
}

test('a parent must choose a currently linked child and a student cannot switch identity', (t) => {
  const { db, change, answers, family } = setup(t)
  for (const id of [undefined, null, '', 'STU-003', 'STU-999', {}])
    assert.throws(() => learningCards(db, parent, { studentId: id, now }), { status: 403 })
  for (const user of [null, { role: 'teacher' }, { role: 'admin' }, { role: 'student', id: 'PAR-001' }])
    assert.throws(() => learningCards(db, user, { now }), { status: 403 })
  assert.throws(() => learningCards(db, student, { now, studentId: sibling }), { status: 403 })
  assert.deepEqual(answers(), learningCards(db, student, { now, studentId }))
  const pages = (cards) => Object.fromEntries(Object.entries(cards).map(([key, value]) => [key, value.page]))
  assert.deepEqual(pages(answers()), {
    fees: 'myfees',
    attendance: 'myattendance',
    results: 'results',
    exams: 'results',
    homework: 'homework',
    timetable: 'schedule',
    comparison: 'progress',
  })
  assert.deepEqual(pages(family()), {
    fees: 'family',
    attendance: 'family',
    results: 'family',
    exams: 'family',
    homework: 'diary',
    timetable: 'family',
    comparison: 'comparison',
  })
  assert.match(family().attendance.title, /Jo/)
  assert.match(answers().comparison.summary, /No earlier session/)
  assert.match(answers().attendance.summary, /No attendance/)
  assert.match(answers().results.summary, /No graded exams/)
  change('parents', parent.id, { studentIds: [sibling] })
  assert.throws(family, { status: 403 })
})

test('fees use adjusted charges and unvoided receipts for just the active child and session', (t) => {
  const { add, change, answers, family } = setup(t)
  const tuition = { studentId, sessionId, name: 'Tuition', amountMinor: 10000, dueDate: '2026-03-09' }
  add('fees', tuition)
  add('fees', { ...tuition, name: 'Lunch', amountMinor: 1000, dueDate: '2026-03-10' })
  add('fees', { ...tuition, name: 'Trip', studentId: sibling })
  add('academics', { name: 'Prior', startDate: '2025-01-01', endDate: '2025-12-31' })
  add('fees', { ...tuition, name: 'Previous fee', sessionId: 'ACY-002', dueDate: '2025-03-10' })
  const entry = { feeId: 'FEE-001', date: '2026-02-01', sessionId }
  for (const [type, amountMinor] of [
    ['fine', 999],
    ['discount', 1000],
    ['fine', 500],
    ['scholarship', 2000],
  ])
    add('adjustments', { ...entry, type, amountMinor, reason: 'Private' })
  change('adjustments', 'ADJ-001', { sessionId, voided: true })
  for (const amountMinor of [200, 2510]) add('payments', { ...entry, amountMinor, reference: 'Private' })
  change('payments', 'PAY-001', { sessionId, voided: true })
  const { fees } = answers()
  assert.match(fees.summary, /59\.90 outstanding.*25\.10 paid of 85\.00 billed.*49\.90 overdue/)
  assert.match(fees.items[0], /Tuition.*49\.90 left.*25\.10 paid.*overdue/)
  assert.match(fees.items[1], /Lunch.*10\.00 left.*due today/)
  assert.deepEqual(family().fees.items, fees.items)
  assert.doesNotMatch(JSON.stringify(family()), /Private|Trip|Previous fee|Eli/)
  add('payments', { ...entry, amountMinor: 4990 })
  add('adjustments', { ...entry, feeId: 'FEE-002', type: 'discount', amountMinor: 1000, reason: 'Covered' })
  assert.match(family().fees.summary, /All fees settled/)
})

test('results weight graded marks, including zero, and compare attendance with the nearest earlier year', (t) => {
  const { add, answers, family } = setup(t)
  for (const year of [2027, 2025, 2023])
    add('academics', { name: String(year), startDate: year + '-01-01', endDate: year + '-12-31' })
  const previous = { sessionId: 'ACY-003', date: '2025-03-09', classId }
  add('attendance', { ...previous, records: [{ studentId, status: 'present' }] })
  for (const [i, status] of ['excused', 'present', 'late', 'absent'].entries()) {
    add('attendance', {
      sessionId,
      classId,
      date: '2026-03-0' + (i + 1),
      records: [
        { studentId, status },
        { studentId: sibling, status: 'present' },
      ],
    })
    if (!i) assert.match(answers().attendance.summary, /Only excused/)
  }
  add('grading', {
    sessionId,
    bands: [
      { grade: 'Pass', min: 60 },
      { grade: 'Retry', min: 0 },
    ],
  })
  const exam = {
    name: 'Test',
    subjectId,
    sessionId,
    date: '2026-03-10',
    classId,
    time: '08:00',
    totalMarks: 10,
  }
  add('exams', { ...exam, ...previous, results: [{ studentId, marks: 5 }] })
  add('exams', {
    ...exam,
    results: [
      { studentId, marks: 0 },
      { studentId: sibling, marks: 9 },
    ],
  })
  add('exams', {
    ...exam,
    subjectId: 'SUB-002',
    time: '09:00',
    totalMarks: 30,
    results: [{ studentId, marks: 24.5 }],
  })
  add('exams', { ...exam, name: 'Pending', time: '09:30', results: [{ studentId: sibling, marks: 10 }] })
  add('exams', { ...exam, name: 'Final', time: '11:30' })
  const { attendance, results, exams, comparison } = family()
  assert.match(attendance.summary, /66\.67%/)
  assert.match(attendance.items[0], /1 present · 1 late · 1 absent · 1 excused/)
  assert.match(attendance.items[1], /Today · no entry/)
  assert.match(results.summary, /61\.25% overall \(Pass\).*2 graded/)
  assert.match(results.items.join(' '), /Next exam.*Final.*Start with Math.*0\/10.*24\.5\/30/)
  assert.deepEqual(exams.items, ['Math · Final · 10 Mar 2026 at 11:30'])
  assert.match(comparison.summary, /2025 → Current/)
  assert.match(comparison.items[0], /50% → 61\.25% \(\+11\.25 pts\)/)
  assert.match(comparison.items[1], /100% → 66\.67% \(-33\.33 pts\)/)
  assert.match(comparison.items[2], /Math · 50% → 0%/)
  assert.deepEqual(answers().results.items, results.items)
})

test('transfers keep personal grades while the schedule, timetable and diary follow the current class', (t) => {
  const { add, db, answers, family, change } = setup(t)
  const other = 'CLS-002'
  const course = { sessionId, classId, subjectId }
  const exam = { ...course, date: '2026-03-10', totalMarks: 20 }
  add('exams', { ...exam, name: 'Marked', time: '08:00', results: [{ studentId, marks: 15 }] })
  add('exams', { ...exam, name: 'Former exam', time: '14:00' })
  add('exams', { ...exam, name: 'New exam', time: '15:00', classId: other })
  add('periods', { ...course, day: 2, startTime: '09:00', endTime: '10:00', room: 'Former room' })
  for (let day = 1; day <= 7; day++)
    add('periods', { ...course, classId: other, day, startTime: '11:00', endTime: '12:00', room: 'Lab' })
  add('teachers', { name: 'Kim', subjectIds: [subjectId] })
  const publish = (title, dueDate, type = 'homework', group = classId) =>
    editCoursework(db, { id: 'TCH-001', role: 'teacher' }, 'POST', null, {
      ...course,
      classId: group,
      title,
      dueDate,
      type,
      details: 'Private',
    })
  publish('Today', '2026-03-10')
  publish('Earlier', '2026-03-09', 'assignment')
  publish('Submitted', '2026-03-08')
  publish('Reading', null, 'material')
  publish('New work', '2026-03-11', 'assignment', other)
  editSubmission(db, student, 'POST', null, { courseworkId: 'CWK-003', details: 'Private' })
  editSubmission(db, { ...student, id: sibling }, 'POST', null, {
    courseworkId: 'CWK-002',
    details: 'Private',
  })
  const { homework } = family()
  assert.match(homework.summary, /2 still to submit · 1 overdue/)
  assert.match(homework.items[0], /Earlier.*overdue/)
  assert.match(homework.items[1], /Today.*due today/)
  assert.doesNotMatch(JSON.stringify(homework), /Submitted|Reading|Private|New work/)
  assert.deepEqual(answers().homework.items, homework.items)
  change('students', studentId, { classId: other })
  const moved = answers()
  assert.doesNotMatch(JSON.stringify(moved), /Former|Earlier|Today/)
  assert.match(moved.results.summary, /75% overall/)
  assert.match(moved.exams.items[0], /New exam/)
  assert.match(moved.homework.items[0], /New work/)
  assert.equal(moved.timetable.items.length, 6)
  assert.match(moved.timetable.items[0], /Tuesday 11:00–12:00 · Math · Lab/)
  const noon = learningCards(db, student, { now: new Date('2026-03-10T12:00:00Z') })
  assert.match(noon.timetable.items[0], /Wednesday/)
  assert.match(
    learningCards(db, student, { now: new Date('2026-03-15T12:00:00Z') }).timetable.items[0],
    /Monday/,
  )
  assert.deepEqual(family().timetable.items, moved.timetable.items)
})
