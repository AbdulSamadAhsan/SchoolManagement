import { useEffect, useMemo, useState } from 'react'
import { Check, CheckCheck, ChevronRight, ClipboardList, History, Plus, Save, Search, X } from 'lucide-react'
import { compare, firstLetter, matches, type AcademicSession, type ManagementProps } from './model'
import { Avatar, Empty } from './ui'
import './attendance.css'

export const statuses = ['present', 'absent', 'late', 'excused'] as const
type Status = (typeof statuses)[number]
export const colors = { present: 'mint', absent: 'pink', late: 'yellow', excused: 'lilac' }
export interface AttendanceRecord {
  sessionId: string
  classId: string
  studentId: string
  date: string
  status: Status
}

export function defaultDate(session: AcademicSession) {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  return local < session.startDate ? session.startDate : local > session.endDate ? session.endDate : local
}

export function Totals({ marks }: { marks: (Status | null)[] }) {
  const counts = { present: 0, absent: 0, late: 0, excused: 0 }
  for (const mark of marks) if (mark) counts[mark]++
  return (
    <span className="att-totals">
      {statuses.map((status) => (
        <span key={status} className={'tone ' + colors[status]}>
          {firstLetter(status)} <b>{counts[status]}</b>
        </span>
      ))}
    </span>
  )
}

export function RegisterHistory({
  records,
  reopen,
}: {
  records: Pick<AttendanceRecord, 'date' | 'status'>[]
  reopen: (date: string) => void
}) {
  const days = new Map<string, Status[]>()
  for (const { date, status } of records) {
    if (!days.has(date)) days.set(date, [])
    days.get(date)!.push(status)
  }
  if (!days.size) return <Empty title="No saved attendance" hint="Save a daily register to see it here." />
  return (
    <div className="att-history">
      {[...days.keys()]
        .sort()
        .reverse()
        .map((date) => {
          const marks = days.get(date)!
          return (
            <button key={date} aria-label={'Open attendance for ' + date} onClick={() => reopen(date)}>
              <span>
                <b>{new Date(date + 'T12:00:00').toLocaleDateString('en-US', { dateStyle: 'medium' })}</b>
                <small>{marks.length} recorded</small>
              </span>
              <Totals marks={marks} />
              <ChevronRight size={18} />
            </button>
          )
        })}
    </div>
  )
}

export function Attendance(props: ManagementProps) {
  return <Register key={props.session.id} {...props} />
}

function Register({ school, session, write, open, onPendingChange }: ManagementProps) {
  const teacher = school.user.role === 'teacher'
  const classes = [...school.classes].sort(compare)
  const [selectedClass, setClass] = useState(classes[0]?.id || '')
  const classId = classes.some((c) => c.id === selectedClass) ? selectedClass : classes[0]?.id
  const [date, setDate] = useState(() => defaultDate(session))
  const [history, setHistory] = useState(false)
  const [query, setQuery] = useState('')
  const [changes, setChanges] = useState(new Map<string, Status | null>())
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dirty = changes.size > 0
  const validDate = date >= session.startDate && date <= session.endDate

  const records = useMemo(
    () => (school.attendance || []).filter((r) => r.sessionId === session.id),
    [school.attendance, session.id],
  )
  const saved = useMemo(
    () => new Map(records.filter((r) => r.date === date).map((r) => [r.studentId, r])),
    [records, date],
  )
  const locked = useMemo(
    () => new Set(school.teaching?.lockedDates.filter((r) => r.date === date).map((r) => r.studentId)),
    [school.teaching?.lockedDates, date],
  )
  const approved = new Set(
    (school.teaching?.approvedLeave ?? school.approvedLeave ?? [])
      .filter((leave) => leave.startDate <= date && leave.endDate >= date)
      .map((leave) => leave.studentId),
  )

  const pending = dirty || saving
  useEffect(() => {
    onPendingChange?.(pending)
    return () => onPendingChange?.(false)
  }, [onPendingChange, pending])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // Keep a transferred student's existing marks in the original class. Their
  // new class can see why they cannot be marked twice on that date.
  const roster = school.students
    .filter((s) => s.classId === classId || saved.get(s.id)?.classId === classId)
    .sort(compare)
    .map((student) => {
      const mark = saved.get(student.id)
      const elsewhere = locked.has(student.id) || (mark && mark.classId !== classId)
      const status = changes.has(student.id) ? changes.get(student.id)! : (mark?.status ?? null)
      const unmarked = !elsewhere && !mark && !changes.has(student.id)
      return { student, status, elsewhere, unmarked, onLeave: approved.has(student.id) }
    })
  const marks = roster.filter((row) => !row.elsewhere).map((row) => row.status)
  const visible = roster.filter(({ student }) => matches(student, query))
  const suggestions = visible.filter((row) => row.unmarked && row.onLeave)
  const available = visible.filter((row) => row.unmarked && !row.onLeave)

  function reset() {
    setChanges(new Map())
    setError('')
  }
  function switchView(change: () => void) {
    if (saving || (dirty && !window.confirm('Discard unsaved attendance changes?'))) return
    reset()
    setQuery('')
    change()
  }
  function mark(ids: string[], status: Status | null) {
    setError('')
    const updated = new Map(changes)
    for (const id of ids) {
      if ((saved.get(id)?.status ?? null) === status) updated.delete(id)
      else updated.set(id, status)
    }
    setChanges(updated)
  }
  async function save() {
    if (saving || !dirty || !validDate) return
    setSaving(true)
    setError('')
    try {
      const updates = [...changes].map(([studentId, status]) => ({
        studentId,
        status,
        previous: saved.get(studentId)?.status ?? null,
      }))
      await write(
        teacher ? 'register' : 'attendance',
        { sessionId: session.id, classId, date, records: updates },
        'POST',
        'Attendance saved',
      )
      reset()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  if (!classes.length)
    return (
      <section className="panel">
        <Empty title="No classes yet" hint="Create a class and enroll students to start taking attendance.">
          <button className="primary" onClick={() => open({ type: 'editor', kind: 'classes' })}>
            <Plus />
            Add class
          </button>
        </Empty>
      </section>
    )

  return (
    <section className="panel attendance" aria-label="Class attendance">
      <div className="att-options">
        <div className="att-tabs" role="group" aria-label="Attendance view">
          <button
            aria-pressed={!history}
            disabled={saving}
            onClick={() => history && switchView(() => setHistory(false))}
          >
            <ClipboardList size={17} /> Daily register
          </button>
          <button
            aria-pressed={history}
            disabled={saving}
            onClick={() => !history && switchView(() => setHistory(true))}
          >
            <History size={17} /> History
          </button>
        </div>
        <select
          aria-label="Class"
          value={classId}
          disabled={saving}
          onChange={(e) => switchView(() => setClass(e.target.value))}
        >
          {classes.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {!history && (
          <input
            aria-label="Attendance date"
            type="date"
            value={date}
            disabled={saving}
            min={session.startDate}
            max={session.endDate}
            onChange={(e) => switchView(() => setDate(e.target.value))}
          />
        )}
      </div>
      {history ? (
        <RegisterHistory
          records={records.filter((r) => r.classId === classId)}
          reopen={(day) => {
            setDate(day)
            setHistory(false)
          }}
        />
      ) : !validDate ? (
        <p role="alert" className="error">
          Select a date from {session.startDate} to {session.endDate}.
        </p>
      ) : !roster.length ? (
        <Empty
          title="No students in this class"
          hint={
            teacher
              ? 'Students appear here once an administrator enrolls them.'
              : 'Enroll a student to take attendance.'
          }
        >
          {!teacher && (
            <button className="primary" onClick={() => open({ type: 'editor', kind: 'students', classId })}>
              <Plus />
              Add student
            </button>
          )}
        </Empty>
      ) : (
        <>
          <div className="att-overview" aria-live="polite">
            <span>
              <b>
                {marks.filter(Boolean).length} of {marks.length}
              </b>{' '}
              marked
            </span>
            <Totals marks={marks} />
          </div>
          <div className="att-toolbar">
            <div className="att-actions">
              <label className="filter-search">
                <Search size={18} />
                <input
                  aria-label="Search students"
                  type="search"
                  placeholder="Search students…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <button
                className="secondary"
                disabled={saving || !available.length}
                title="Fill unmarked students without approved leave"
                onClick={() =>
                  mark(
                    available.map((row) => row.student.id),
                    'present',
                  )
                }
              >
                <CheckCheck />
                {query.trim() ? 'Mark results present' : 'Mark all present'}
              </button>
              <button className="primary" disabled={!dirty || saving} onClick={save}>
                <Save />
                {saving ? 'Saving…' : 'Save attendance'}
              </button>
            </div>
            {!!suggestions.length && (
              <div className="att-suggestions">
                <span>
                  {suggestions.length} {suggestions.length === 1 ? 'student has' : 'students have'} approved
                  leave. Mark all present skips them.
                </span>
                <button
                  className="text-btn"
                  disabled={saving}
                  onClick={() =>
                    mark(
                      suggestions.map((row) => row.student.id),
                      'excused',
                    )
                  }
                >
                  Mark excused ({suggestions.length})
                </button>
              </div>
            )}
            {dirty && (
              <div className="att-changes">
                <span>
                  {changes.size} unsaved {changes.size === 1 ? 'change' : 'changes'}
                </span>
                <button className="text-btn" disabled={saving} onClick={reset}>
                  Discard changes
                </button>
              </div>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
          {visible.length ? (
            visible.map(({ student, status, elsewhere, unmarked, onLeave }) => {
              const otherClass = elsewhere && classes.find((c) => c.id === saved.get(student.id)?.classId)
              return (
                <div key={student.id} className="att-row">
                  <div className="identity">
                    <Avatar person={student} />
                    <div>
                      <b>{student.name}</b>
                      <small>
                        {student.id}
                        {student.classId !== classId && ' · Former student'}
                      </small>
                      {onLeave && !elsewhere && (
                        <small className="att-leave">
                          Approved leave{unmarked && ' · Excused suggested'}
                        </small>
                      )}
                    </div>
                  </div>
                  {otherClass ? (
                    <button
                      className="text-btn"
                      disabled={saving}
                      onClick={() => switchView(() => setClass(otherClass.id))}
                    >
                      Recorded in {otherClass.name}
                      <ChevronRight size={16} />
                    </button>
                  ) : elsewhere ? (
                    <small>Already recorded in another class</small>
                  ) : (
                    <div className="att-marks" role="group" aria-label={'Attendance for ' + student.name}>
                      {statuses.map((value) => (
                        <button
                          key={value}
                          className={colors[value]}
                          disabled={saving}
                          aria-pressed={status === value}
                          aria-label={firstLetter(value) + ' for ' + student.name}
                          onClick={() => mark([student.id], value)}
                        >
                          {status === value && <Check size={14} />}
                          {firstLetter(value)}
                        </button>
                      ))}
                      <button
                        className="icon-btn"
                        aria-label={'Clear attendance for ' + student.name}
                        title="Clear attendance"
                        disabled={!status || saving}
                        onClick={() => mark([student.id], null)}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })
          ) : (
            <Empty title="No matching students">
              <button className="text-btn" onClick={() => setQuery('')}>
                Clear search
              </button>
            </Empty>
          )}
        </>
      )}
    </section>
  )
}
