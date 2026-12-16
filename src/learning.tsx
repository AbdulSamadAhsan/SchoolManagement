import { useState } from 'react'
import {
  BusFront,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  MapPin,
  Route,
  School,
  UserRound,
} from 'lucide-react'
import { colors, statuses, Totals, PeriodHistory } from './attendance'
import { displayDate } from './billing'
import {
  compare,
  firstLetter,
  type Entry,
  type ManagementProps,
  type School as SchoolState,
  type Stop,
  type Vehicle,
} from './model'
import { WeeklySchedule } from './timetable'
import { timeLabel } from './transport-data'
import './learning.css'

export interface StudentTransport {
  route: Entry
  stop: Stop
  vehicle: Omit<Vehicle, 'capacity' | 'phone'>
}

const pageSize = 12
const weekday = new Intl.DateTimeFormat('en', { weekday: 'long' })

// The family view narrows the roster to the one child returned by the parent endpoint.
export function learningStudent({ user, students, parents }: SchoolState) {
  if (user.role === 'student') return students.find((s) => s.id === user.id)
  if (
    user.role === 'parent' &&
    students.length === 1 &&
    parents.some((p) => p.id === user.id && p.studentIds.includes(students[0].id))
  )
    return students[0]
}

export function MyAttendance({ school, session }: ManagementProps) {
  const { attendance, classes } = school.learning!
  const [filters, setFilters] = useState({ from: '', to: '', status: '' })
  const [page, setPage] = useState(0)
  const { from, to, status } = filters
  function update(changes: Partial<typeof filters>) {
    setFilters({ ...filters, ...changes })
    setPage(0)
  }
  const studentId = learningStudent(school)?.id
  const lessons = (school.learning?.periodAttendance || []).filter(
    (r) => r.sessionId === session.id && r.studentId === studentId,
  )
  const records = attendance.filter((r) => r.sessionId === session.id && r.studentId === studentId)
  const classNames = new Map(classes.map((c) => [c.id, c.name]))
  const invalid = !!(
    (from && (from < session.startDate || from > session.endDate)) ||
    (to && (to < session.startDate || to > session.endDate)) ||
    (from && to && from > to)
  )
  const range = records.filter((r) => (!from || from <= r.date) && (!to || r.date <= to))
  const rows = range
    .filter((r) => !status || status === r.status)
    .sort((a, b) => b.date.localeCompare(a.date))
  const pages = Math.ceil(rows.length / pageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const offset = current * pageSize
  if (!records.length && !lessons.length)
    return (
      <section className="panel empty">
        <ClipboardCheck />
        <b>No attendance recorded</b>
        <span>Saved attendance for this academic session will appear here.</span>
      </section>
    )
  return (
    <section className="panel student-register">
      <div className="att-options">
        <label>
          From
          <input
            type="date"
            min={session.startDate}
            max={to || session.endDate}
            value={from}
            onChange={(e) => update({ from: e.target.value })}
          />
        </label>
        <label>
          To
          <input
            type="date"
            min={from || session.startDate}
            max={session.endDate}
            value={to}
            onChange={(e) => update({ to: e.target.value })}
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">All statuses</option>
            {statuses.map((item) => (
              <option key={item} value={item}>
                {firstLetter(item)}
              </option>
            ))}
          </select>
        </label>
        {!!(from || to || status) && (
          <button className="text-btn" onClick={() => update({ from: '', to: '', status: '' })}>
            Clear filters
          </button>
        )}
      </div>
      {invalid ? (
        <p role="alert" className="error">
          Choose a date range within {displayDate(session.startDate)} – {displayDate(session.endDate)}.
        </p>
      ) : (
        <>
          {!!lessons.length && (
            <PeriodHistory
              key={studentId}
              school={school}
              records={lessons.filter(
                (r) => (!from || r.date >= from) && (!to || r.date <= to) && (!status || status === r.status),
              )}
            />
          )}
          <div className="att-overview" aria-live="polite">
            <span>
              <b>
                {range.length} {range.length === 1 ? 'day' : 'days'}
              </b>{' '}
              recorded
            </span>
            <Totals marks={range.map((r) => r.status)} />
          </div>
          {rows.length ? (
            <table aria-label="Daily attendance">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Class</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(offset, offset + pageSize).map((record) => (
                  <tr key={record.date}>
                    <td>
                      <time dateTime={record.date}>{displayDate(record.date)}</time>
                      <small>{weekday.format(new Date(record.date + 'T12:00:00'))}</small>
                    </td>
                    <td>{classNames.get(record.classId) || record.classId}</td>
                    <td>
                      <span className={'tone ' + colors[record.status]}>{firstLetter(record.status)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty">
              <b>No matching attendance</b>
              <span>Choose another date range or status.</span>
            </div>
          )}
          {pages > 1 && (
            <div className="pagination">
              <span>
                Showing {offset + 1}–{Math.min(rows.length, offset + pageSize)} of {rows.length}
              </span>
              <button
                className="icon-btn"
                aria-label="Previous page"
                disabled={!current}
                onClick={() => setPage(current - 1)}
              >
                <ChevronLeft />
              </button>
              <span>
                {current + 1} / {pages}
              </span>
              <button
                className="icon-btn"
                aria-label="Next page"
                disabled={current + 1 === pages}
                onClick={() => setPage(current + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export function MySchedule({ school, session }: ManagementProps) {
  const [subject, selectSubject] = useState('')
  const learning = school.learning!
  const student = learningStudent(school)
  const group = learning.classes.find((c) => c.id === student?.classId)
  if (!group)
    return (
      <section className="panel empty">
        <School />
        <b>No current class</b>
        <span>
          {school.user.role === 'parent'
            ? 'The student needs a class assignment to see a timetable.'
            : 'Your timetable will appear once you join a class.'}
        </span>
      </section>
    )
  const periods = learning.periods.filter((p) => p.classId === group.id && p.sessionId === session.id)
  if (!periods.length)
    return (
      <section className="panel empty">
        <CalendarDays />
        <b>No periods scheduled</b>
        <span>Weekly periods for {group.name} will appear here.</span>
      </section>
    )
  const scheduled = new Set(periods.map((p) => p.subjectId))
  const subjects = learning.subjects.filter((s) => scheduled.has(s.id)).sort(compare)
  const selected = scheduled.has(subject) ? subject : ''
  return (
    <section className="panel tt-panel student-schedule" aria-label="Class timetable">
      <div className="tt-bar">
        <div>
          <School size={18} />
          <strong>{group.name}</strong>
        </div>
        <label>
          <span>Subject</span>
          <select
            aria-label="Subject"
            value={selected}
            onChange={(event) => selectSubject(event.target.value)}
          >
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <WeeklySchedule
        subjects={subjects}
        active={session.active}
        periods={periods.filter((p) => !selected || p.subjectId === selected)}
      />
    </section>
  )
}

export function MyTransport({ school }: ManagementProps) {
  const transport = school.learning!.transport
  const illustration = <img src="/art/transport.svg" width="240" height="128" alt="" />
  if (!transport)
    return (
      <section className="panel transport-empty">
        {illustration}
        <h2>No transport assigned</h2>
        <p>Contact your school office if you need a route or stop assignment.</p>
      </section>
    )
  const { route, stop, vehicle } = transport
  return (
    <div className="student-transport">
      <section className="panel">
        <div className="trip-head">
          <div>
            <small>
              <Route size={16} />
              Route
            </small>
            <h2>{route.name}</h2>
            <small>
              <MapPin size={16} />
              {school.user.role === 'parent' ? 'Stop' : 'My stop'}
            </small>
            <b>{stop.name}</b>
          </div>
          {illustration}
        </div>
        <dl>
          <div>
            <dt>
              <Clock3 size={16} />
              Pickup
            </dt>
            <dd>{stop.pickup ? timeLabel(stop.pickup) : 'Not set'}</dd>
          </div>
          <div>
            <dt>
              <Clock3 size={16} />
              Drop-off
            </dt>
            <dd>{stop.dropoff ? timeLabel(stop.dropoff) : 'Not set'}</dd>
          </div>
        </dl>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Vehicle &amp; driver</h2>
        </div>
        <dl>
          <div>
            <dt>
              <BusFront size={16} />
              Vehicle
            </dt>
            <dd>
              <span>{vehicle.name}</span>
              <small>{vehicle.plate}</small>
            </dd>
          </div>
          <div>
            <dt>
              <UserRound size={16} />
              Driver
            </dt>
            <dd>{vehicle.driver || 'Not set'}</dd>
          </div>
        </dl>
      </section>
    </div>
  )
}
