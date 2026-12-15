import { useEffect, useState } from 'react'
import { BusFront, CalendarDays, ClipboardCheck, FileChartColumn, Wallet } from 'lucide-react'
import { MyAttendance, MySchedule, MyTransport } from './learning'
import { request, type Actions, type School, type Student } from './model'
import { StudentResults } from './reports'
import { StudentFees } from './student-fees'
import { Avatar } from './ui'
import './family.css'

type Records = NonNullable<School['learning']> & { student: Pick<Student, 'id' | 'name' | 'classId'> }
const tabs = {
  attendance: { title: 'Attendance', icon: ClipboardCheck, view: MyAttendance },
  reports: { title: 'Results & report cards', icon: FileChartColumn, view: StudentResults },
  fees: { title: 'Fees & receipts', icon: Wallet, view: StudentFees },
  schedule: { title: 'Timetable', icon: CalendarDays, view: MySchedule },
  transport: { title: 'Transport', icon: BusFront, view: MyTransport },
}
type Tab = keyof typeof tabs

function ChildRecords({ child, tab, ...actions }: Actions & { child: Student; tab: Tab }) {
  const [year, setYear] = useState('')
  const [records, setRecords] = useState<Records>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const currentOnly = tab === 'schedule' || tab === 'transport'
  const chosen = currentOnly ? '' : year
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) retry((n) => n + 1)
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  useEffect(() => {
    let current = true
    setError('')
    request<Records>('family/' + child.id + (chosen ? '/' + chosen : ''))
      .then((data) => {
        if (!current) return
        if (data.student.id !== child.id || (chosen && data.feeSessionId !== chosen)) {
          throw new Error('The selected records could not be loaded.')
        }
        setRecords(data)
      })
      .catch((err) => {
        if (current) {
          setRecords(undefined)
          setError(err.message)
        }
      })
    return () => {
      current = false
    }
  }, [child.id, chosen, attempt])
  const session = records?.sessions.find((s) => (chosen ? s.id === chosen : s.active))
  const student = { ...child, ...records?.student }
  const group = records?.classes.find((c) => c.id === student.classId)
  const View = tabs[tab].view
  return (
    <>
      {records && (
        <section className="family-summary" aria-label="Child and academic session">
          <div className="identity">
            <Avatar person={student} size={39} />
            <div>
              <b>{student.name}</b>
              <small>
                {student.id} · {group?.name || 'Unassigned'}
              </small>
            </div>
          </div>
          {currentOnly ? (
            <span className="muted">{session?.name} · Current</span>
          ) : (
            <label>
              Academic session
              <select
                aria-label="Academic session"
                value={session?.id || ''}
                onChange={(e) => setYear(e.target.value)}
              >
                {records.sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.active ? ' · Active' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      )}
      {error ? (
        <div className="panel empty" role="alert">
          <b>{error}</b>
          <button className="secondary" onClick={() => retry(attempt + 1)}>
            Retry
          </button>
          {chosen && (
            <button className="text-btn" onClick={() => setYear('')}>
              Show current session
            </button>
          )}
        </div>
      ) : records && session && records.feeSessionId === session.id ? (
        <View
          {...actions}
          key={session.id}
          session={session}
          school={{ ...actions.school, students: [student], learning: records }}
        />
      ) : (
        <div role="status" className="panel empty">
          Loading records…
        </div>
      )}
    </>
  )
}

export function Family(actions: Actions) {
  const { school } = actions
  const [childId, setChild] = useState('')
  const [tab, setTab] = useState<Tab>('attendance')
  if (school.user.role !== 'parent') return null
  const links = school.parents.find((p) => p.id === school.user.id)?.studentIds || []
  const children = school.students.filter((s) => links.includes(s.id))
  const child = children.find((s) => s.id === childId) || children[0]
  return (
    <>
      <div className="page-head family-heading">
        <h1>My children’s records</h1>
        {child && (
          <select aria-label="Child" value={child.id} onChange={(e) => setChild(e.target.value)}>
            {children.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.id}
              </option>
            ))}
          </select>
        )}
      </div>
      {child ? (
        <>
          <div className="family-tabs" role="group" aria-label="School records">
            {(Object.keys(tabs) as Tab[]).map((key) => {
              const { title, icon: Icon } = tabs[key]
              return (
                <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
                  <Icon size={17} />
                  {title}
                </button>
              )
            })}
          </div>
          <ChildRecords {...actions} child={child} key={child.id} tab={tab} />
        </>
      ) : (
        <section className="panel empty">
          <b>No children linked</b>
          <span>Ask the school office to link a child to your parent account.</span>
        </section>
      )}
    </>
  )
}
