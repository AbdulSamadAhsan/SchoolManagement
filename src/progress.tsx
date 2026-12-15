import { useState } from 'react'
import { CalendarRange, ReceiptText } from 'lucide-react'
import { Breakdown, percent, ratio, progress, Report, Summary, summarizeProgress, Trend } from './analytics'
import { colors, Totals } from './attendance'
import { displayAmount, displayDate } from './billing'
import { compare, firstLetter, type AcademicSession, type Actions, type School } from './model'
import { monthName, Payslip, type PayrollRecord, type TeacherAttendanceRecord } from './staff'
import { Empty } from './ui'
import './progress.css'

type Slip = Omit<PayrollRecord, 'revision'>
export interface ProgressState {
  myStaff?: {
    sessions: AcademicSession[]
    attendance: Omit<TeacherAttendanceRecord, 'teacherId'>[]
    slips: Slip[]
    bands: { grade: string; min: number }[]
  }
}

function Heading({
  title,
  session,
  sessions,
  change,
}: {
  title: string
  session: AcademicSession
  sessions?: AcademicSession[]
  change: (id: string) => void
}) {
  return (
    <div className="page-head management-heading portal-heading">
      <div>
        <h1>{title}</h1>
        <p className="fee-year">
          <strong>{session.name}</strong>
        </p>
      </div>
      {sessions && (
        <label className="year-picker">
          <CalendarRange size={17} />
          <select aria-label="Academic session" value={session.id} onChange={(e) => change(e.target.value)}>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.active ? ' · Active' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}

export function MyStaff({ school }: Actions) {
  const [year, setYear] = useState('')
  const data = school.myStaff
  if (school.user.role !== 'teacher' || !data) return null
  const session = data.sessions.find((s) => s.id === year) || data.sessions.find((s) => s.active)!
  return (
    <>
      <Heading title="Attendance & payslips" session={session} sessions={data.sessions} change={setYear} />
      <StaffHistory key={session.id} school={school} session={session} />
    </>
  )
}

type PersonalProps = { school: School; session: AcademicSession }
function StaffHistory({ school, session }: PersonalProps) {
  const [month, setMonth] = useState('')
  const [view, setView] = useState('')
  const records = school.myStaff!.attendance.filter((r) => r.sessionId === session.id)
  const months = [...new Set(records.map((r) => r.date.slice(0, 7)))]
  const attendance = records.filter((r) => !month || r.date.startsWith(month))
  const slips = school.myStaff!.slips.filter((r) => r.sessionId === session.id)
  const selected = slips.find((r) => r.id === view)
  const counts = { present: 0, late: 0, absent: 0, excused: 0 }
  if (selected) for (const r of records) if (r.date.startsWith(selected.month)) counts[r.status]++
  return (
    <div className="staff-history">
      <article className="panel">
        <div className="panel-head">
          <h2>My attendance</h2>
          {!!months.length && (
            <select aria-label="Attendance month" value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="">All months</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          )}
        </div>
        {attendance.length ? (
          <>
            <Totals marks={attendance.map((r) => r.status)} />
            <div className="staff-history-list">
              {attendance.map((r) => (
                <div key={r.date}>
                  <time dateTime={r.date}>{displayDate(r.date)}</time>
                  <span className={'staff-badge tone ' + colors[r.status]}>{firstLetter(r.status)}</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <Empty
            title="No recorded attendance"
            hint="Your saved attendance for this session will appear here."
          />
        )}
      </article>
      <article className="panel">
        <div className="panel-head">
          <h2>My payslips</h2>
        </div>
        {slips.length ? (
          <>
            <small>Select a payslip to view, print or save it as a PDF.</small>
            <div className="staff-history-list">
              {slips.map((p) => (
                <button
                  key={p.id}
                  aria-label={'View payslip for ' + monthName(p.month)}
                  onClick={() => setView(p.id)}
                >
                  <span>
                    {monthName(p.month)}
                    <small>{displayAmount(p.netMinor)} net pay</small>
                  </span>
                  <span className={'staff-badge tone ' + (p.paidOn ? 'mint' : 'yellow')}>
                    {firstLetter(p.status)}
                  </span>
                  <ReceiptText size={18} />
                </button>
              ))}
            </div>
          </>
        ) : (
          <Empty title="No payslips yet" hint="Your monthly payslips will appear here." />
        )}
      </article>
      {selected && (
        <Payslip
          session={session}
          close={() => setView('')}
          slip={{ ...selected, teacher: school.user, counts: selected.attendanceSnapshot || counts }}
        />
      )}
    </div>
  )
}

export function Progress({ school }: Actions) {
  const [year, setYear] = useState('')
  const sessions = school.learning?.sessions
  const session =
    school.teaching?.session || sessions?.find((s) => s.id === year) || sessions?.find((s) => s.active)
  if (!session || !['teacher', 'student'].includes(school.user.role)) return null
  return (
    <>
      <Heading title="Performance" session={session} sessions={sessions} change={setYear} />
      <Performance key={session.id} session={session} school={school} />
    </>
  )
}

function Performance({ school, session }: PersonalProps) {
  const [group, setGroup] = useState('')
  const [student, setStudent] = useState('')
  const [subject, setSubject] = useState('')
  const teacher = school.user.role === 'teacher'
  const data = teacher ? school.teaching! : school.learning!
  const classes = [...data.classes].sort(compare)
  const people = (school.teaching?.students || school.students)
    .filter((p) => !teacher || !group || p.classId === group)
    .sort(compare)
  const roster = people.filter((p) => !student || p.id === student)
  const ids = new Set(roster.map((p) => p.id))
  const subjects = data.subjects.filter((s) => !group || s.classIds.includes(group)).sort(compare)
  const exams = data.exams
    .filter(
      (e) =>
        e.sessionId === session.id &&
        (!group || e.classId === group) &&
        (!subject || e.subjectId === subject),
    )
    .map((exam) => ({ ...exam, results: exam.results.filter((r) => ids.has(r.studentId)) }))
  const attendance = data.attendance.filter((r) => ids.has(r.studentId) && (!group || r.classId === group))
  const gradingScales = school.learning?.gradingScales || [
    { sessionId: session.id, bands: school.myStaff!.bands },
  ]
  const { rows, bands } = progress(
    { classes, students: roster, attendance, exams, gradingScales },
    session.id,
  )
  const { total, points, rate, result, graded } = summarizeProgress(rows)
  const grade = result === null ? '—' : bands.find((b) => result >= b.min)?.grade || '—'
  const subjectTotals = new Map<string, { earned: number; possible: number }>()
  for (const exam of exams) {
    const marks = subjectTotals.get(exam.subjectId) || { earned: 0, possible: 0 }
    for (const r of exam.results) {
      marks.earned += Math.round(r.marks * 100)
      marks.possible += Math.round(exam.totalMarks * 100)
    }
    subjectTotals.set(exam.subjectId, marks)
  }
  const subjectResults: [string, number, string][] = []
  for (const s of subjects) {
    const marks = subjectTotals.get(s.id)
    if (!marks) continue
    const score = ratio(marks.earned, marks.possible)
    if (score !== null) subjectResults.push([s.name, score, percent(score)])
  }
  const groupName = classes.find((c) => c.id === group)?.name || 'All classes'
  const subjectName = subjects.find((s) => s.id === subject)?.name || 'All subjects'
  const personName = teacher ? roster.find((p) => p.id === student)?.name || 'All students' : school.user.name
  const detail = teacher && !student
  const scores = exams
    .slice()
    .reverse()
    .filter((e) => e.results.length)
    .map((e) => ({
      ...e,
      nameOfSubject: subjects.find((s) => s.id === e.subjectId)?.name || e.subjectId,
      marks: e.results[0].marks,
      rate: ratio(Math.round(e.results[0].marks * 100), Math.round(e.totalMarks * 100))!,
    }))
  return (
    <div className={'insights performance' + (teacher ? ' teacher-performance' : '')}>
      <Report
        school={school}
        session={session}
        title="Performance"
        empty={!rows.length}
        scope={[groupName, personName, subjectName].join(' · ')}
        controls={
          <>
            <select
              aria-label="Class"
              value={group}
              onChange={(e) => {
                setGroup(e.target.value)
                setStudent('')
                setSubject('')
              }}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">All subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {teacher && (
              <select aria-label="Student" value={student} onChange={(e) => setStudent(e.target.value)}>
                <option value="">All students</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.id}
                  </option>
                ))}
              </select>
            )}
          </>
        }
        exportRows={() => [
          [
            'Session',
            'Student ID',
            'Student',
            'Class filter',
            'Subject filter',
            'Present',
            'Late',
            'Absent',
            'Excused',
            'Attendance %',
            'Earned',
            'Possible',
            'Exam score %',
            'Grade',
          ],
          ...rows.map((p) => [
            session.name,
            p.id,
            p.name,
            groupName,
            subjectName,
            p.present,
            p.late,
            p.absent,
            p.excused,
            p.rate,
            p.earned / 100,
            p.possible / 100,
            p.score,
            p.grade || null,
          ]),
        ]}
      >
        <Summary
          cards={[
            ['Attendance', percent(rate), total.absent + ' absent · ' + total.late + ' late'],
            ['Exam score', percent(result), 'Weighted by total marks'],
            [
              detail ? 'Students graded' : 'Grade',
              detail ? graded + ' / ' + roster.length : grade,
              detail ? 'Of current roster' : 'Session grading scale',
            ],
            ['Marks earned', String(total.earned / 100), 'Out of ' + total.possible / 100 + ' graded marks'],
          ]}
        />
        <section className="insight-charts">
          <Trend points={points} />
          <Breakdown
            title="Subject scores"
            note={subjectResults.length ? 'Weighted exam percentages' : 'No graded exams for this selection.'}
            max={100}
            groups={subjectResults}
          />
        </section>
        <section className="panel insight-detail">
          <h2>{detail ? 'Students with records' : 'Graded exams'}</h2>
          <small>
            Attendance includes late arrivals and excludes excused days. The subject filter applies only to
            marks. {detail && 'Choose a student for an exam breakdown.'}
          </small>
          <div className="insight-scroll">
            {detail ? (
              <table aria-label="Students with records">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Attendance</th>
                    <th>Marks</th>
                    <th>Score</th>
                    <th>Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <button className="text-btn" onClick={() => setStudent(p.id)}>
                          {p.name}
                        </button>
                        <small>
                          {p.group} · {p.id}
                        </small>
                      </td>
                      <td data-label="Attendance">{percent(p.rate)}</td>
                      <td data-label="Marks">
                        {p.possible ? p.earned / 100 + ' / ' + p.possible / 100 : '—'}
                      </td>
                      <td data-label="Score">{percent(p.score)}</td>
                      <td data-label="Grade">{p.grade || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : scores.length ? (
              <table aria-label="Graded exams">
                <thead>
                  <tr>
                    <th>Exam</th>
                    <th>Subject</th>
                    <th>Marks</th>
                    <th>Score</th>
                    <th>Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {scores.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <b>{e.name}</b>
                        <small>{displayDate(e.date)}</small>
                      </td>
                      <td data-label="Subject">{e.nameOfSubject}</td>
                      <td data-label="Marks">
                        {e.marks} / {e.totalMarks}
                      </td>
                      <td data-label="Score">{percent(e.rate)}</td>
                      <td data-label="Grade">{bands.find((b) => e.rate >= b.min)?.grade || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>No graded exams for this selection.</p>
            )}
          </div>
        </section>
      </Report>
    </div>
  )
}
