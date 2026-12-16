import { readCoursework, readSubmissions } from './coursework.mjs'
import { readFamily } from './family.mjs'
import { readLearning } from './learning.mjs'
import { RequestError } from './validation.mjs'

const dates = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const amounts = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (minor) => amounts.format(minor / 100)
const date = (day) => dates.format(new Date(day))
const ratio = (part, total) => (total ? Math.round((part * 10000) / total) / 100 : null)
const dueOrder = (a, b) => a.dueDate.localeCompare(b.dueDate)

function due(day, today) {
  if (day === today) return 'due today'
  return day < today ? 'overdue (was due ' + date(day) + ')' : 'due ' + date(day)
}

function fees(rows, session, today) {
  if (!rows.length) return { summary: `No fees recorded for ${session.name}.`, items: [] }
  let billed = 0,
    paid = 0,
    overdue = 0
  const charges = rows.map((fee) => {
    // The fee projection has already applied non-voided awards, discounts and fines.
    const received = fee.payments.reduce((sum, p) => (p.voided ? sum : sum + p.amountMinor), 0)
    const balance = fee.amountMinor - received
    paid += received
    billed += fee.amountMinor
    if (fee.dueDate < today) overdue += balance
    return { name: fee.name, dueDate: fee.dueDate, balance, received }
  })
  charges.sort((a, b) => Number(!a.balance) - Number(!b.balance) || dueOrder(a, b))
  const balance = billed - paid
  const status = balance ? `${money(balance)} outstanding` : 'All fees settled'
  return {
    summary:
      `${status} for ${session.name}. ${money(paid)} paid of ${money(billed)} billed.` +
      (overdue ? ` ${money(overdue)} overdue.` : '') +
      (charges.length > 6 ? ` Showing 6 of ${charges.length} charges.` : ''),
    items: charges.slice(0, 6).map(({ name, received, balance, dueDate }) => {
      if (!balance) return name + (received ? ` · ${money(received)} paid` : ' · covered by adjustments')
      const partial = received ? ` · ${money(received)} paid` : ''
      return `${name} · ${money(balance)} left${partial} · ${due(dueDate, today)}`
    }),
  }
}

// Use the report card's integer hundredths and the comparison page's attendance rules.
function metrics(data, sessionId, studentId) {
  const days = data.attendance.filter((row) => row.sessionId === sessionId && row.studentId === studentId)
  const counts = { present: 0, late: 0, absent: 0, excused: 0 }
  for (const row of days) counts[row.status]++
  const attended = counts.present + counts.late
  const rate = ratio(attended, attended + counts.absent)
  const subjects = new Map()
  let earned = 0,
    possible = 0,
    graded = 0
  for (const exam of data.exams) {
    if (exam.sessionId !== sessionId) continue
    const result = exam.results.find((row) => row.studentId === studentId)
    if (!result) continue
    const row = subjects.get(exam.subjectId) || { earned: 0, possible: 0 }
    const score = Math.round(result.marks * 100)
    const total = Math.round(exam.totalMarks * 100)
    row.earned += score
    row.possible += total
    subjects.set(exam.subjectId, row)
    earned += score
    possible += total
    graded++
  }
  return { days, counts, rate, subjects, graded, score: ratio(earned, possible) }
}

function attendance({ days, counts, rate }, session, today) {
  if (!days.length) return { summary: `No attendance recorded for ${session.name}.`, items: [] }
  const { present, late, absent, excused } = counts
  const mark = days.find((row) => row.date === today)
  return {
    summary:
      rate === null
        ? `Only excused days are recorded for ${session.name}.`
        : `${rate}% attendance for ${session.name}. Late arrivals count as attended. Excused days are excluded.`,
    items: [
      `${present} present · ${late} late · ${absent} absent · ${excused} excused`,
      `Today · ${mark?.status ?? 'no entry'}`,
      ...(!mark ? [`Latest entry · ${date(days[0].date)} · ${days[0].status}`] : []),
    ],
  }
}

function results({ subjects, score, graded }, session, bands, subject, next) {
  const items = []
  if (next) items.push('Next exam · ' + next)
  if (!graded) {
    if (next)
      items.push('Try three questions from the latest lesson, then check the answers against the notes.')
    return { summary: `No graded exams yet for ${session.name}.`, items }
  }
  const ranked = Array.from(subjects, ([id, marks]) => ({
    name: subject(id),
    ...marks,
    score: ratio(marks.earned, marks.possible),
  })).sort((a, b) => a.score - b.score)
  const grade = bands.find((b) => score >= b.min).grade
  const focus = ranked[0]
  if (focus.earned < focus.possible)
    items.push(`Start with ${focus.name}. Retry a missed question without notes, then check each step.`)
  for (const row of ranked.slice(0, 6 - items.length))
    items.push(`${row.name} · ${row.score}% · ${row.earned / 100}/${row.possible / 100} marks`)
  return {
    summary: `${score}% overall (${grade}) across ${graded} graded exam${graded === 1 ? '' : 's'} in ${session.name}.`,
    items,
  }
}

function comparison(data, session, studentId, current, subject) {
  const previous = data.sessions
    .filter((s) => s.startDate < session.startDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
  if (!previous)
    return { summary: `No earlier session is available to compare with ${session.name}.`, items: [] }
  const past = metrics(data, previous.id, studentId)
  const items = []
  function change(label, before, after) {
    const percent = (value) => (value === null ? 'no data' : value + '%')
    let line = `${label} · ${percent(before)} → ${percent(after)}`
    if (before !== null && after !== null) {
      const delta = Math.round((after - before) * 100) / 100
      line += ` (${delta > 0 ? '+' : ''}${delta} pts)`
    }
    items.push(line)
  }
  change('Exam marks', past.score, current.score)
  change('Attendance', past.rate, current.rate)
  for (const [id, marks] of current.subjects) {
    if (items.length >= 6) break
    const old = past.subjects.get(id)
    if (old) change(subject(id), ratio(old.earned, old.possible), ratio(marks.earned, marks.possible))
  }
  return { summary: `${previous.name} → ${session.name}. Changes are in percentage points.`, items }
}

function homework(db, studentId, today, subject) {
  // Match the family diary. Only read the chosen student's work after checking the live link.
  const child = { role: 'student', id: studentId }
  const submitted = new Set(readSubmissions(db, child).map((s) => s.courseworkId))
  const pending = readCoursework(db, child)
    .filter((w) => w.type !== 'material' && !submitted.has(w.id))
    .sort(dueOrder)
  const late = pending.filter((w) => w.dueDate < today).length
  return {
    summary: pending.length
      ? `${pending.length} still to submit · ${late} overdue.`
      : 'No homework or assignments are waiting for submission.',
    items: pending.slice(0, 6).map((w) => `${subject(w.subjectId)} · ${w.title} · ${due(w.dueDate, today)}`),
  }
}

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
function timetable(periods, now, subject) {
  const day = now.getUTCDay() || 7
  const time = now.toISOString().slice(11, 16)
  // The projection is ordered Monday to Sunday. Start with today's remaining periods and wrap.
  const start = periods.findIndex((p) => p.day > day || (p.day === day && p.endTime > time))
  const rows = start > 0 ? [...periods.slice(start), ...periods.slice(0, start)] : periods
  const count = rows.filter((p) => p.day === day).length
  return {
    summary: rows.length
      ? `${count} period${count === 1 ? '' : 's'} on ${weekdays[day - 1]}s · ${rows.length} per week.`
      : 'No class periods are scheduled this session.',
    items: rows
      .slice(0, 6)
      .map(
        (p) =>
          `${weekdays[p.day - 1]} ${p.startTime}–${p.endTime} · ${subject(p.subjectId)}` +
          (p.room ? ' · ' + p.room : ''),
      ),
  }
}

export function learningCards(db, user, { studentId, now = new Date() } = {}) {
  const parent = user?.role === 'parent'
  if (!parent && (user?.role !== 'student' || (studentId !== undefined && studentId !== user.id)))
    throw new RequestError('Student access required.', 403)
  const data = parent ? readFamily(db, user, studentId) : readLearning(db, user.id)
  const student =
    data.student || db.prepare("SELECT id, classId FROM users WHERE id=? AND role='student'").get(user.id)
  const session = data.sessions.find((s) => s.active)
  const names = new Map(data.subjects.map((s) => [s.id, s.name]))
  const subject = (id) => names.get(id) || 'Subject'
  const current = metrics(data, session.id, student.id)
  const bands = data.gradingScales.find((s) => s.sessionId === session.id).bands
  const stamp = now.toISOString()
  const today = stamp.slice(0, 10)
  // Former classes retain recorded marks, but their upcoming exams are no longer relevant.
  const upcoming = data.exams.filter(
    (e) =>
      e.sessionId === session.id &&
      e.classId === student.classId &&
      !e.results.length &&
      e.date + 'T' + e.time >= stamp.slice(0, 16),
  )
  const exams = {
    summary: upcoming.length
      ? `${upcoming.length} upcoming exam${upcoming.length === 1 ? '' : 's'} in ${session.name}.`
      : `No upcoming exams scheduled for ${session.name}.`,
    items: upcoming
      .slice(0, 6)
      .map((e) => `${subject(e.subjectId)} · ${e.name} · ${date(e.date)} at ${e.time}`),
  }
  const card = (title, page, content, familyPage = 'family') => ({
    title: parent ? `${title} · ${student.name}` : title,
    page: parent ? familyPage : page,
    ...content,
  })
  return {
    fees: card('Fee balance', 'myfees', fees(data.fees, session, today)),
    attendance: card('Attendance', 'myattendance', attendance(current, session, today)),
    results: card('Results & revision', 'results', results(current, session, bands, subject, exams.items[0])),
    exams: card('Upcoming exams', 'results', exams),
    homework: card('Homework & assignments', 'homework', homework(db, student.id, today, subject), 'diary'),
    timetable: card('Weekly timetable', 'schedule', timetable(data.periods, now, subject)),
    comparison: card(
      'Performance comparison',
      'progress',
      comparison(data, session, student.id, current, subject),
      'comparison',
    ),
  }
}
