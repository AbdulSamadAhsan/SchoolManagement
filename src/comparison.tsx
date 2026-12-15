import { useEffect, useState } from 'react'
import { ArrowLeftRight, CalendarCheck, ChartNoAxesCombined } from 'lucide-react'
import { percent, ratio } from './analytics'
import { compare, request, type Actions, type School, type Student } from './model'
import { Empty } from './ui'
import './comparison.css'

type Records = NonNullable<School['learning']> & { student: { id: string } }
interface Metric {
  value: number | null
  detail: string
}

function summary(data: Records, sessionId: string) {
  const marks = new Map<string, { earned: number; possible: number }>()
  let graded = 0,
    earned = 0,
    possible = 0
  for (const exam of data.exams) {
    if (exam.sessionId !== sessionId) continue
    const score = exam.results.find((r) => r.studentId === data.student.id)
    if (!score) continue
    const row = marks.get(exam.subjectId) || { earned: 0, possible: 0 }
    const received = Math.round(score.marks * 100)
    const available = Math.round(exam.totalMarks * 100)
    marks.set(exam.subjectId, { earned: row.earned + received, possible: row.possible + available })
    earned += received
    possible += available
    graded++
  }
  const days = data.attendance.filter(
    (a) => a.sessionId === sessionId && a.studentId === data.student.id && a.status !== 'excused',
  )
  const present = days.filter((a) => a.status === 'present' || a.status === 'late').length
  return {
    marks,
    exams: {
      value: ratio(earned, possible),
      detail: graded ? graded + ' graded exam' + (graded === 1 ? '' : 's') : 'No graded exams',
    },
    attendance: {
      value: ratio(present, days.length),
      detail: days.length ? present + ' of ' + days.length + ' days' : 'No recorded days',
    },
  }
}

function Change({ from, to }: { from: number | null; to: number | null }) {
  if (from === null || to === null) return <span className="muted">—</span>
  const shift = Math.round((to - from) * 100) / 100
  return (
    <span className={'comparison-shift tone ' + (shift > 0 ? 'mint' : shift < 0 ? 'peach' : 'blue')}>
      {shift > 0 ? '+' : ''}
      {shift} pts
    </span>
  )
}

function SubjectMark({ marks }: { marks?: { earned: number; possible: number } }) {
  return marks ? (
    <>
      <b>{percent(ratio(marks.earned, marks.possible))}</b>
      <small>
        {marks.earned / 100} / {marks.possible / 100}
      </small>
    </>
  ) : (
    <span className="muted">—</span>
  )
}

function RecordComparison({ child }: { child: Student }) {
  const [records, setRecords] = useState<Records>()
  const [error, setError] = useState('')
  const [retry, refresh] = useState(0)
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  useEffect(() => {
    const reload = () => {
      if (!document.hidden) refresh((n) => n + 1)
    }
    document.addEventListener('visibilitychange', reload)
    return () => document.removeEventListener('visibilitychange', reload)
  }, [])
  useEffect(() => {
    let current = true
    setError('')
    setRecords(undefined)
    request<Records>('family/' + child.id)
      .then((result) => {
        if (!current) return
        if (result.student.id !== child.id) throw new Error('Unable to load these records.')
        setRecords(result)
      })
      .catch((err) => {
        if (current) setError(err.message)
      })
    return () => {
      current = false
    }
  }, [child.id, retry])
  if (error)
    return (
      <div className="panel empty" role="alert">
        <b>{error}</b>
        <button className="secondary" onClick={() => refresh((n) => n + 1)}>
          Retry
        </button>
      </div>
    )
  if (!records)
    return (
      <div className="panel empty" role="status">
        Loading records…
      </div>
    )
  const sessions = [...records.sessions].sort((a, b) => b.startDate.localeCompare(a.startDate))
  if (sessions.length < 2)
    return (
      <div className="panel">
        <Empty
          title="A second session is needed"
          hint="You can compare marks and attendance when the school adds another academic session."
        />
      </div>
    )
  const target = sessions.find((s) => s.id === second) || sessions.find((s) => s.active) || sessions[0]
  const base =
    sessions.find((s) => s.id === first && s.id !== target.id) ||
    sessions.find((s) => s.startDate < target.startDate) ||
    sessions.find((s) => s.id !== target.id)!
  const left = summary(records, base.id)
  const right = summary(records, target.id)
  const subjects = records.subjects.filter((s) => left.marks.has(s.id) || right.marks.has(s.id)).sort(compare)
  const swap = () => {
    setFirst(target.id)
    setSecond(base.id)
  }
  const options = sessions.map((s) => (
    <option key={s.id} value={s.id}>
      {s.name}
      {s.active ? ' · Active' : ''}
    </option>
  ))
  const info = (title: string, from: Metric, to: Metric) => (
    <article className="panel" aria-label={title}>
      <div className="comparison-title">
        {title === 'Exam marks' ? <ChartNoAxesCombined size={19} /> : <CalendarCheck size={19} />}
        <h2>{title}</h2>
        <Change from={from.value} to={to.value} />
      </div>
      {[from, to].map((metric, i) => (
        <div key={i} className="comparison-rate">
          <div>
            <b>{i ? target.name : base.name}</b>
            <small>{metric.detail}</small>
          </div>
          <strong>{percent(metric.value)}</strong>
          <div aria-hidden>
            <span style={{ width: (metric.value || 0) + '%' }} />
          </div>
        </div>
      ))}
    </article>
  )
  return (
    <>
      <div className="comparison-pickers">
        <label>
          First session
          <select
            value={base.id}
            onChange={(e) => (e.target.value === target.id ? swap() : setFirst(e.target.value))}
          >
            {options}
          </select>
        </label>
        <button className="secondary" aria-label="Swap sessions" onClick={swap}>
          <ArrowLeftRight />
        </button>
        <label>
          Second session
          <select
            value={target.id}
            onChange={(e) => {
              if (e.target.value === base.id) swap()
              else {
                setFirst(base.id)
                setSecond(e.target.value)
              }
            }}
          >
            {options}
          </select>
        </label>
      </div>
      <section className="comparison-metrics" aria-label="Performance summary">
        {info('Exam marks', left.exams, right.exams)}
        {info('Attendance', left.attendance, right.attendance)}
      </section>
      <section className="panel comparison-marks">
        <div className="panel-head">
          <h2>Marks by subject</h2>
        </div>
        {subjects.length ? (
          <table aria-label="Marks by subject">
            <thead>
              <tr>
                <th>Subject</th>
                <th>{base.name}</th>
                <th>{target.name}</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((s) => {
                const a = left.marks.get(s.id),
                  b = right.marks.get(s.id)
                return (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>
                      <SubjectMark marks={a} />
                    </td>
                    <td>
                      <SubjectMark marks={b} />
                    </td>
                    <td>
                      <Change
                        from={a ? ratio(a.earned, a.possible) : null}
                        to={b ? ratio(b.earned, b.possible) : null}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <Empty
            title="No graded exams for these sessions"
            hint="Try another session pair or wait for marks to be recorded."
          />
        )}
        <p>
          Exam percentages use total marks earned out of all graded marks available. Attendance includes late
          arrivals and excludes excused days. Changes show percentage points from the first session to the
          second. A dash indicates missing data.
        </p>
      </section>
    </>
  )
}

export function Comparison({ school }: Actions) {
  const [selected, choose] = useState('')
  if (school.user.role !== 'parent') return null
  const ids = school.parents.find((p) => p.id === school.user.id)?.studentIds || []
  const children = school.students.filter((s) => ids.includes(s.id))
  const child = children.find((s) => s.id === selected) || children[0]
  return (
    <>
      <div className="page-head comparison-head">
        <h1>Performance comparison</h1>
        {child && (
          <select aria-label="Child" value={child.id} onChange={(e) => choose(e.target.value)}>
            {children.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.id}
              </option>
            ))}
          </select>
        )}
      </div>
      {child ? (
        <RecordComparison child={child} key={child.id} />
      ) : (
        <div className="panel">
          <Empty
            title="No children linked"
            hint="Ask the school office to link your child to your parent account."
          />
        </div>
      )}
    </>
  )
}
