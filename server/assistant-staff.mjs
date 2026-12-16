import { readCoursework, readSubmissions } from './coursework.mjs'
import { read as readExams } from './exams.mjs'
import { read as readFees } from './fees.mjs'
import { readTeaching } from './teaching.mjs'
import { RequestError } from './validation.mjs'

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const amountFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const date = (day) => dateFormat.format(new Date(day))
const money = (minor) => amountFormat.format(minor / 100)
const percent = (part, total) => Math.round((part * 10000) / total) / 100
const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`
const names = (rows) => new Map(rows.map(({ id, name }) => [id, name]))
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function card(page, title, summary, items = []) {
  if (items.length > 6) summary += ` Showing 6 of ${items.length}.`
  return { page, title, summary, items: items.slice(0, 6) }
}

function attendanceSummary(rows, session) {
  if (!rows.length) return 'No attendance recorded.'
  const totals = { present: 0, late: 0, absent: 0, excused: 0 }
  for (const row of rows) totals[row.status]++
  const { present, late, absent, excused } = totals
  const total = present + late + absent
  const rate = total ? `${percent(present + late, total)}% attendance` : 'Only excused absences recorded'
  if (session) return `${session} to date · ${rate}.`
  return `${rate}. ${present} present, ${late} late, ${absent} absent, ${excused} excused.`
}

function attendanceCard(page, rows, today, session, classes, students) {
  const daily = rows.filter((row) => row.date === today)
  const absent = daily.filter((row) => row.status === 'absent')
  const toDate = rows.filter((row) => row.date <= today)
  const summary = [attendanceSummary(daily)]
  if (toDate.length > daily.length) summary.push(attendanceSummary(toDate, session.name))
  return card(
    page,
    `Attendance · ${date(today)}`,
    summary.join(' '),
    absent.map((row) => `${students.get(row.studentId)} · ${classes.get(row.classId)} · absent today`),
  )
}

// Both projections return exams in date and time order. Only a saved result contributes
// possible marks. As in Reports & analytics, sum hundredths before rounding the percentage.
function examCards(exams, today, label, students) {
  const upcoming = exams.filter((e) => e.date >= today)
  const results = []
  const byStudent = new Map()
  let earned = 0
  let possible = 0
  for (const exam of exams) {
    if (exam.date > today || !exam.results.length) continue
    const max = Math.round(exam.totalMarks * 100)
    let total = 0
    for (const { studentId, marks } of exam.results) {
      const points = Math.round(marks * 100)
      total += points
      if (students) {
        const key = `${studentId}/${exam.subjectId}`
        const record = byStudent.get(key) || { studentId, earned: 0, possible: 0 }
        record.earned += points
        record.possible += max
        record.latest = exam
        record.marks = marks
        byStudent.set(key, record)
      }
    }
    const available = max * exam.results.length
    earned += total
    possible += available
    results.push(
      `${exam.name} · ${label(exam)} · ${percent(total, available)}% · ${count(exam.results.length, 'score')}`,
    )
  }
  const cards = {
    exams: card(
      students ? 'marks' : 'exams',
      'Exam schedule',
      upcoming.length
        ? `${count(upcoming.length, 'exam')} scheduled from today through the end of this session.`
        : 'No exams scheduled for today or later this session.',
      upcoming.map((e) => `${date(e.date)} at ${e.time} · ${e.name} · ${label(e)}`),
    ),
    results: card(
      students ? 'progress' : 'analytics',
      'Exam results',
      possible
        ? `${percent(earned, possible)}% weighted average this session through today. Students earned ${earned / 100} of ${possible / 100} possible marks. Pending marks are excluded.`
        : 'No graded exams yet this session.',
      results.reverse(),
    ),
  }
  if (students) {
    const review = [...byStudent.values()]
      .filter((r) => percent(r.earned, r.possible) < 60)
      .sort((a, b) => b.latest.date.localeCompare(a.latest.date))
    const n = new Set(review.map((r) => r.studentId)).size
    const summary = !possible
      ? 'No graded exams yet this session. Enter marks to see suggestions.'
      : n
        ? `${count(n, 'student')} scored below 60% in a subject across graded exams this session. Pending marks are excluded. Ask which step felt difficult and try a similar problem together.`
        : 'No weighted subject scores below 60% this session. Pending marks are excluded.'
    cards.support = card(
      'progress',
      'Suggested check-ins',
      summary,
      review.map(
        ({ studentId, earned, possible, latest, marks }) =>
          `${students.get(studentId)} · ${label(latest)} · ${percent(earned, possible)}% (${earned / 100}/${possible / 100}) · Latest on ${date(latest.date)} · ${latest.name} ${marks}/${latest.totalMarks}`,
      ),
    )
  }
  return cards
}

function homeworkCard(db, user, visible, label, today) {
  const work = readCoursework(db, user).filter((w) => w.type !== 'material' && visible(w))
  const submissions = Map.groupBy(readSubmissions(db, user), (s) => s.courseworkId)
  let pending = 0
  const items = work.map((w) => {
    const received = submissions.get(w.id) || []
    const waiting = received.filter((s) => !s.feedback).length
    pending += waiting
    return {
      due: w.dueDate,
      waiting,
      line: `${w.title} · ${label(w)} · due ${date(w.dueDate)} · ${received.length} submitted, ${waiting} to review`,
    }
  })
  items.sort(
    (a, b) =>
      b.waiting - a.waiting || Number(a.due < today) - Number(b.due < today) || a.due.localeCompare(b.due),
  )
  return card(
    'homework',
    'Homework & assignments',
    work.length
      ? `${count(pending, 'submission')} awaiting your review across ${count(work.length, 'task')} this session.`
      : 'You have no homework or assignments here this session.',
    items.map((item) => item.line),
  )
}

function teacherCards(db, user, subjectId, classId, today, now) {
  const data = readTeaching(db, user.id)
  const classes = names(data.classes)
  const subjects = names(data.subjects)
  const subject = data.subjects.find((s) => s.id === subjectId)
  const allowed = new Set(subject ? subject.classIds : classes.keys())
  if ((subjectId !== '' && !subject) || (classId !== '' && !allowed.has(classId))) {
    throw new RequestError('Choose a class and subject you currently teach.', 403)
  }
  const inClass = (row) => allowed.has(row.classId) && (!classId || row.classId === classId)
  const visible = (row) => inClass(row) && (!subjectId || row.subjectId === subjectId)
  const label = (row) => `${subjects.get(row.subjectId)} · ${classes.get(row.classId)}`
  const students = names(data.students.filter(inClass))
  const weekday = now.getUTCDay() || 7
  const time = now.toISOString().slice(11, 16)
  const periods = data.periods.filter(visible)
  // Rotate the weekly schedule to start at the first ongoing or upcoming period.
  const start = periods.findIndex((p) => p.day > weekday || (p.day === weekday && p.endTime > time))
  if (start > 0) periods.push(...periods.splice(0, start))
  const cards = {
    ...examCards(data.exams.filter(visible), today, label, students),
    attendance: attendanceCard(
      'register',
      data.attendance.filter(inClass),
      today,
      data.session,
      classes,
      students,
    ),
    homework: homeworkCard(db, user, visible, label, today),
    timetable: card(
      'schedule',
      'Weekly timetable',
      periods.length
        ? `${count(periods.length, 'period')} each week, including ${periods.filter((p) => p.day === weekday).length} on ${days[weekday - 1]}s.`
        : 'No class periods are scheduled this session.',
      periods.map(
        (p) => `${days[p.day - 1]} ${p.startTime}–${p.endTime} · ${label(p)}${p.room ? ' · ' + p.room : ''}`,
      ),
    ),
  }
  const scope = [subject?.name, classes.get(classId)].filter(Boolean).join(' · ')
  if (scope) for (const answer of Object.values(cards)) answer.title += ' · ' + scope
  return cards
}

function financialCards(db, session, students, today) {
  // readFees applies active discounts, scholarships and fines. As in the ledger,
  // each receipt and paid slip belongs to its source session regardless of payment date.
  const { fees } = readFees(db, session.id)
  const balances = new Map()
  let billed = 0
  let collected = 0
  let overdue = 0
  for (const fee of fees) {
    const paid = fee.payments.reduce((sum, p) => sum + (p.voided ? 0 : p.amountMinor), 0)
    billed += fee.amountMinor
    collected += paid
    const balance = fee.amountMinor - paid
    if (balance <= 0) continue
    const student = balances.get(fee.studentId) || { name: students.get(fee.studentId), total: 0, overdue: 0 }
    student.total += balance
    if (fee.dueDate < today) {
      overdue += balance
      student.overdue += balance
    }
    balances.set(fee.studentId, student)
  }

  const slips = db
    .prepare(
      `
    SELECT month, paidOn, baseMinor + allowancesMinor - deductionsMinor AS net
    FROM payroll WHERE sessionId=?
    UNION ALL
    SELECT month, paidOn, baseMinor + allowancesMinor - deductionsMinor AS net
    FROM support_payroll WHERE sessionId=? ORDER BY month DESC`,
    )
    .all(session.id, session.id)
  let paid = 0
  let pending = 0
  const months = new Map()
  for (const slip of slips) {
    const month = months.get(slip.month) || { paid: 0, pending: 0 }
    if (slip.paidOn) {
      paid += slip.net
      month.paid += slip.net
    } else {
      pending += slip.net
      month.pending += slip.net
    }
    months.set(slip.month, month)
  }
  const manual = { income: 0, expense: 0 }
  for (const row of db
    .prepare('SELECT type,amountMinor FROM ledger_transactions WHERE sessionId=? AND voided=0')
    .iterate(session.id)) {
    manual[row.type] += row.amountMinor
  }
  const income = collected + manual.income
  const expense = paid + manual.expense
  return {
    fees: card(
      'fees',
      `Fees · ${session.name}`,
      fees.length
        ? `${money(billed - collected)} outstanding across ${count(balances.size, 'student')}, including ${money(overdue)} overdue. Collected ${money(collected)} of ${money(billed)} billed.`
        : 'No fees recorded this session.',
      [...balances.values()]
        .sort((a, b) => b.overdue - a.overdue || b.total - a.total)
        .map(
          (s) =>
            `${s.name} · ${money(s.total)} outstanding${s.overdue ? ' · ' + money(s.overdue) + ' overdue' : ''}`,
        ),
    ),
    finance: card(
      'finance',
      `Income & expenses · ${session.name}`,
      `Income totals ${money(income)} and expenses total ${money(expense)}. Net balance is ${money(income - expense)}.`,
      [
        `Fee receipts · ${money(collected)}`,
        `Other income · ${money(manual.income)}`,
        `Salary payments · ${money(paid)}`,
        `Other expenses · ${money(manual.expense)}`,
      ],
    ),
    payroll: card(
      'payroll',
      `Payroll · ${session.name}`,
      slips.length
        ? `${money(paid)} paid and ${money(pending)} pending in net pay across ${count(slips.length, 'payslip')}.`
        : 'No payslips recorded this session.',
      [...months].map(([month, row]) => `${month} · ${money(row.paid)} paid · ${money(row.pending)} pending`),
    ),
  }
}

function adminCards(db, today) {
  const session = db.prepare('SELECT id,name FROM academic_sessions WHERE active=1').get()
  const classes = names(db.prepare('SELECT id,name FROM classes').all())
  const subjects = names(db.prepare('SELECT id,name FROM subjects').all())
  const roster = db.prepare("SELECT id,name,classId FROM users WHERE role='student'").all()
  const students = names(roster)
  const groups = Map.groupBy(roster, (student) => student.classId)
  const applications = db
    .prepare("SELECT count(*) AS n FROM admissions WHERE sessionId=? AND status='pending'")
    .get(session.id)
  const attendance = db
    .prepare('SELECT date,status,classId,studentId FROM attendance WHERE sessionId=? AND date<=?')
    .all(session.id, today)
  const exams = readExams(db).exams.filter((exam) => exam.sessionId === session.id)
  return {
    ...financialCards(db, session, students, today),
    ...examCards(exams, today, (row) => `${subjects.get(row.subjectId)} · ${classes.get(row.classId)}`),
    attendance: attendanceCard('attendance', attendance, today, session, classes, students),
    enrollment: card(
      'admissions',
      'Current enrollment',
      `${count(students.size, 'student')} on the current roster. ${groups.get(null)?.length || 0} unassigned. ${count(applications.n, 'application')} pending in ${session.name}.`,
      [...classes].map(([id, name]) => `${name} · ${count(groups.get(id)?.length || 0, 'student')}`),
    ),
  }
}

export function staffCards(db, user, { subjectId = '', classId = '', now = new Date() } = {}) {
  const today = now.toISOString().slice(0, 10)
  if (user?.role === 'teacher') return teacherCards(db, user, subjectId, classId, today, now)
  if (
    user?.role === 'admin' &&
    !user.id.startsWith('OFC-') &&
    db.prepare("SELECT 1 FROM users WHERE id=? AND role='admin'").get(user.id)
  ) {
    return adminCards(db, today)
  }
  throw new RequestError('Staff access required.', 403)
}
