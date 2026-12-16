import { openFollowups } from './care-navigation'
import { useState, type ReactNode } from 'react'
import {
  BedSingle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  LockKeyhole,
  Pill,
  Plus,
  ShieldCheck,
  Stethoscope,
  type LucideIcon,
} from 'lucide-react'
import { displayDate } from './billing'
import { serverTime, type Actions, type School } from './model'
import { Empty, Modal } from './ui'
import { SubmitForm } from './forms'
import './wellbeing.css'

type RecordRef = { id: number; revision: number }
interface Medication extends RecordRef {
  studentId: string
  medication: string
  directions: string
  untilDate: string
  status: string
  author: string
  created: string
  signedBy: string | null
  signedAt: string | null
  closedAt: string | null
}
interface ClinicData {
  profiles: {
    studentId: string
    history: string
    allergies: string
    updated: string
    author: string
    revision: number
  }[]
  visits: {
    id: number
    studentId: string
    time: string
    reason: string
    treatment: string
    privateNote?: string
    author: string
  }[]
  medications: Medication[]
  doses: { id: number; medicationId: number; detail: string; time: string; author: string }[]
}
interface Appointment extends RecordRef {
  studentId: string
  duration: number
  requested: string
  topic: string
  counselor: string | null
  startsAt: string | null
  place: string | null
  status: 'Requested' | 'Scheduled' | 'Completed' | 'Cancelled'
}
interface CounselingData {
  appointments: Appointment[]
  notes?: { appointmentId: number; detail: string; time: string }[]
}
interface Roll {
  stayId: string
  status: string
  date: string
  period: string
  author: string
  updated: string
  revision: number
}
interface Incident {
  id: number
  studentId: string
  stayId: string | null
  date: string
  title: string
  detail: string
  author: string
  resolution: string | null
  resolvedBy: string | null
  resolvedAt: string | null
}
export interface WellbeingState {
  wellbeing?: {
    clinic?: ClinicData
    counseling?: CounselingData
    roll?: Roll[]
    residence?: Incident[]
    discipline?: Incident[]
  }
}

type Editor = {
  title: string
  message: string
  data: object
  fields: ReactNode
  values?: (form: FormData) => object
  submit?: string
  after?: () => void
}
type View = { school: School; edit: (editor: Editor) => void }
const utcToday = () => new Date(serverTime()).toISOString().slice(0, 10)
const stamp = (s: string) => new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const localDate = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
function studentName(school: School, id: string) {
  const name = school.students.find((s) => s.id === id)?.name
  return name ? name + ' · ' + id : id
}
function Area({
  name,
  label,
  value,
  optional = false,
}: {
  name: string
  label: string
  value?: string
  optional?: boolean
}) {
  return (
    <label>
      {label}
      <textarea
        className="wb-text"
        autoComplete="off"
        name={name}
        rows={3}
        defaultValue={value}
        maxLength={2000}
        required={!optional}
      />
    </label>
  )
}
function StudentField({ school }: { school: School }) {
  return (
    <label>
      Student
      <select name="studentId" defaultValue="" required>
        <option value="" disabled>
          Choose a student
        </option>
        {school.students.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {s.id}
          </option>
        ))}
      </select>
    </label>
  )
}
function Heading({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: LucideIcon
  title: string
  hint?: string
  children?: ReactNode
}) {
  return (
    <div className="panel-head wb-head">
      <span className="entry-icon mint tone">
        <Icon size={19} />
      </span>
      <div>
        <h2>{title}</h2>
        {hint && <small>{hint}</small>}
      </div>
      {children && <div className="wb-actions">{children}</div>}
    </div>
  )
}
function Badge({ status }: { status: string }) {
  const tone = ['Approved', 'Scheduled', 'Resolved', 'Present'].includes(status)
    ? 'mint'
    : ['Declined', 'Absent', 'Withdrawn', 'Open'].includes(status)
      ? 'pink'
      : ['Pending', 'Requested'].includes(status)
        ? 'peach'
        : 'lilac'
  return <span className={'tone wb-badge ' + tone}>{status}</span>
}
function MedicationCard({ school, edit, plan, data }: View & { plan: Medication; data: ClinicData }) {
  const { id, revision, medication, directions, untilDate, status } = plan
  const parent = school.user.role === 'parent'
  const nurse = school.user.role === 'admin'
  const doses = data.doses.filter((d) => d.medicationId === id)
  function review(action: 'consent' | 'withdraw' | 'stop' | 'dose') {
    const title = {
      consent: 'Review permission',
      withdraw: 'Withdraw permission',
      stop: 'Stop medication',
      dose: 'Log dose',
    }[action]
    edit({
      title,
      message: action === 'dose' ? 'Dose recorded' : 'Medication permission updated',
      data: { id, revision, action },
      submit: action === 'consent' ? 'Record decision' : title,
      fields: (
        <>
          <p>
            <strong>{studentName(school, plan.studentId)}</strong>
            <br />
            {medication} · Through {displayDate(untilDate)} (UTC)
          </p>
          <p className="wb-lines">{directions}</p>
          {action === 'consent' ? (
            <>
              <label>
                Parent decision
                <select name="decision" defaultValue="" required>
                  <option value="" disabled>
                    Choose a decision
                  </option>
                  <option value="Approved">Approve</option>
                  <option value="Declined">Decline</option>
                </select>
              </label>
              <small>Your name and decision time will be recorded. You can withdraw approval later.</small>
            </>
          ) : action === 'dose' ? (
            <label>
              Dose given
              <input name="detail" required maxLength={250} autoComplete="off" />
              <small>This records a dose at the current time.</small>
            </label>
          ) : (
            <p>This closes the request and prevents any further dose entries.</p>
          )}
        </>
      ),
    })
  }
  return (
    <article className="wb-row">
      <div>
        <div className="wb-line">
          <h3>{medication}</h3>
          <Badge status={status} />
        </div>
        <p>{directions}</p>
        <small>
          Through {displayDate(untilDate)} (UTC) · Requested by {plan.author} on{' '}
          {displayDate(plan.created.slice(0, 10))}
        </small>
        {plan.signedAt && (
          <small>
            Decision by {plan.signedBy} · {stamp(plan.signedAt)}
          </small>
        )}
        {plan.closedAt && <small>Closed {stamp(plan.closedAt)}</small>}
        {doses.length > 0 && (
          <details>
            <summary>Dose log ({doses.length})</summary>
            {doses.map((d) => (
              <div key={d.id}>
                <p>{d.detail}</p>
                <small>
                  {d.author} · {stamp(d.time)}
                </small>
              </div>
            ))}
          </details>
        )}
      </div>
      <div className="wb-actions">
        {parent && status === 'Pending' && (
          <button className="primary" onClick={() => review('consent')}>
            Review permission
          </button>
        )}
        {parent && status === 'Approved' && (
          <button className="secondary" onClick={() => review('withdraw')}>
            Withdraw permission
          </button>
        )}
        {nurse &&
          status === 'Approved' &&
          !school.extras?.followups?.schedule?.some(
            (d: { medicationId: number; given?: string; skipped?: string }) =>
              d.medicationId === id && !d.given && !d.skipped,
          ) && (
            <button className="primary" onClick={() => review('dose')}>
              Log dose
            </button>
          )}
        {nurse && ['Pending', 'Approved'].includes(status) && (
          <button className="secondary" onClick={() => review('stop')}>
            Stop medication
          </button>
        )}
      </div>
    </article>
  )
}

function Clinic({ school, edit, data }: View & { data: ClinicData }) {
  const nurse = school.user.role === 'admin'
  const [selected, choose] = useState('')
  const [query, search] = useState('')
  const students = school.students.filter((s) =>
    (s.name + ' ' + s.id).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const student = students.find((s) => s.id === selected) ?? (!nurse ? students[0] : undefined)
  const studentId = student?.id
  const profile = data.profiles.find((p) => p.studentId === studentId)
  const visits = data.visits.filter((v) => v.studentId === studentId)
  const plans = data.medications.filter((m) => m.studentId === studentId)
  const pending = new Set(data.medications.filter((m) => m.status === 'Pending').map((m) => m.studentId))
  const person = (
    <p>
      <b>
        {student?.name} · {studentId}
      </b>
    </p>
  )
  function updateProfile() {
    edit({
      title: 'Medical history',
      submit: 'Save history',
      message: 'Medical history saved',
      data: { action: 'profile', studentId, revision: profile?.revision ?? 0 },
      fields: (
        <>
          {person}
          <small>The student and linked parents can read both fields.</small>
          <Area label="Allergies and reactions" name="allergies" value={profile?.allergies} />
          <Area label="Medical history" name="history" value={profile?.history} />
        </>
      ),
    })
  }
  function logVisit() {
    edit({
      title: 'Log visit',
      message: 'Clinic visit saved',
      data: { action: 'visit', studentId },
      fields: (
        <>
          {person}
          <small>The reason and care provided are visible to the student and linked parents.</small>
          <label>
            Reason for visit
            <input required autoComplete="off" name="reason" maxLength={200} />
          </label>
          <Area label="Care provided and follow-up" name="treatment" />
          <Area label="Private clinic note (optional)" name="privateNote" optional />
          <small>Only clinic staff and administrators can read the private note.</small>
        </>
      ),
    })
  }
  function request() {
    edit({
      title: 'Request permission',
      message: 'Permission requested',
      data: { action: 'medication', studentId },
      fields: (
        <>
          {person}
          <label>
            Medication
            <input name="medication" autoComplete="off" required maxLength={120} />
          </label>
          <Area label="Directions and schedule" name="directions" />
          <label>
            Permission through (UTC)
            <input type="date" name="untilDate" min={utcToday()} required />
          </label>
          <small>A linked parent must approve the request before staff can log a dose.</small>
        </>
      ),
    })
  }
  return (
    <>
      <section className="panel">
        <Heading
          title="School clinic"
          icon={Stethoscope}
          hint={student ? studentName(school, student.id) : 'Select a student to open their record.'}
        >
          {nurse && (
            <input
              type="search"
              autoComplete="off"
              placeholder="Find by name or ID"
              aria-label="Find student"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                choose('')
              }}
            />
          )}
          {(nurse || students.length > 1) && (
            <select
              aria-label="Clinic student"
              value={studentId ?? ''}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">{!students.length ? 'No students found' : 'Choose a student'}</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.id}
                  {pending.has(s.id) && s.id !== studentId ? ' · Pending consent' : ''}
                </option>
              ))}
            </select>
          )}
        </Heading>
        {school.user.role === 'parent' && students.some((s) => pending.has(s.id) && s.id !== studentId) && (
          <div className="wb-actions wb-strip">
            <b>Permission requested for</b>
            {students
              .filter((s) => pending.has(s.id) && s.id !== studentId)
              .map((s) => (
                <button key={s.id} className="text-btn" onClick={() => choose(s.id)}>
                  {s.name} · {s.id}
                </button>
              ))}
          </div>
        )}
        {student && (
          <>
            {profile ? (
              <div className="wb-profile">
                <div>
                  <h3>Allergies and reactions</h3>
                  <p>{profile.allergies}</p>
                </div>
                <div>
                  <h3>Medical history</h3>
                  <p>{profile.history}</p>
                  <small>
                    Updated by {profile.author} · {stamp(profile.updated)}
                  </small>
                </div>
              </div>
            ) : (
              <p className="wb-empty">No allergy information or medical history on file.</p>
            )}
            {nurse && (
              <div className="wb-strip wb-actions">
                <button className="primary" onClick={logVisit}>
                  <Plus />
                  Log visit
                </button>
                <button className="secondary" onClick={updateProfile}>
                  {profile ? 'Edit history' : 'Add medical history'}
                </button>
              </div>
            )}
          </>
        )}
        {!school.students.length && (
          <Empty
            title="No students available"
            hint={
              nurse
                ? 'Add students to the school directory first.'
                : 'Ask the school to check your family links.'
            }
          />
        )}
      </section>
      {student && (
        <>
          <section className="panel">
            <Heading title="Medication permissions" icon={Pill} hint="Parental consent and dose history">
              {nurse && (
                <button className="secondary" onClick={request}>
                  <Plus />
                  Request permission
                </button>
              )}
            </Heading>
            {plans.length ? (
              plans.map((m) => <MedicationCard key={m.id} plan={m} {...{ school, edit, data }} />)
            ) : (
              <p className="wb-empty">No medication requests.</p>
            )}
          </section>
          <section className="panel">
            <Heading title="Visit history" icon={ClipboardList} hint="Most recent first" />
            {visits.length ? (
              visits.map((v) => (
                <article className="wb-row" key={v.id}>
                  <div>
                    <small>
                      {stamp(v.time)} · {v.author}
                    </small>
                    <h3>{v.reason}</h3>
                    <p>{v.treatment}</p>
                    {v.privateNote && (
                      <details>
                        <summary>Private clinic note</summary>
                        <p>{v.privateNote}</p>
                      </details>
                    )}
                  </div>
                </article>
              ))
            ) : (
              <p className="wb-empty">No visits recorded.</p>
            )}
          </section>
        </>
      )}
    </>
  )
}

function Calendar({
  appointments,
  date,
  pick,
}: {
  appointments: Appointment[]
  date: string
  pick: (value: string) => void
}) {
  const [month, jump] = useState(() => new Date(serverTime()))
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12)
  const dates = Array.from(
    { length: new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() },
    (_, i) => localDate(new Date(month.getFullYear(), month.getMonth(), i + 1, 12)),
  )
  const booked = new Set(
    appointments.flatMap((row) =>
      row.startsAt && row.status !== 'Cancelled' ? [localDate(new Date(row.startsAt))] : [],
    ),
  )
  function move(n: number) {
    jump(new Date(first.getFullYear(), first.getMonth() + n, 1, 12))
    pick('')
  }
  return (
    <section className="panel wb-month">
      <div className="wb-line">
        <button className="icon-btn" aria-label="Previous month" onClick={() => move(-1)}>
          <ChevronLeft />
        </button>
        <h3>{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3>
        <button className="icon-btn" aria-label="Next month" onClick={() => move(1)}>
          <ChevronRight />
        </button>
      </div>
      <div className="wb-days">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((day) => (
          <small key={day}>{day}</small>
        ))}
        {dates.map((day, i) => (
          <button
            key={day}
            style={i === 0 ? { gridColumnStart: ((first.getDay() + 6) % 7) + 1 } : undefined}
            aria-label={displayDate(day) + (booked.has(day) ? ', appointment' : '')}
            aria-pressed={date === day}
            className={booked.has(day) ? 'booked' : ''}
            onClick={() => pick(date === day ? '' : day)}
          >
            {i + 1}
          </button>
        ))}
      </div>
      <small>Dots mark appointments. Select a day to filter the list.</small>
      {date && (
        <button className="text-btn" onClick={() => pick('')}>
          Show all appointments
        </button>
      )}
    </section>
  )
}

function Counseling({ school, edit, data }: View & { data: CounselingData }) {
  const [date, pick] = useState('')
  const staff = school.user.role === 'admin'
  const queue = data.appointments.filter((a) => a.status === 'Requested')
  const calendar = data.appointments.filter(
    (a) => a.status !== 'Requested' && (!date || (a.startsAt && localDate(new Date(a.startsAt)) === date)),
  )
  const active = calendar.filter((a) => a.status === 'Scheduled')
  const history = calendar.filter((a) => a.status !== 'Scheduled').reverse()
  function request() {
    edit({
      title: 'Request counseling',
      data: { action: 'request' },
      message: 'Request sent to the counseling team',
      submit: 'Send request',
      fields: (
        <>
          <p>
            Your topic goes to the school counseling team. Keep it brief. You can share more in your meeting.
          </p>
          <label>
            What would you like to discuss?
            <input name="topic" autoComplete="off" maxLength={200} required />
          </label>
        </>
      ),
    })
  }
  function schedule(row?: Appointment) {
    const prior = row?.startsAt ? new Date(row.startsAt) : null
    const time = prior ? prior.toTimeString().slice(0, 5) : '09:00'
    edit({
      title: prior ? 'Reschedule appointment' : 'Schedule appointment',
      message: 'Appointment saved',
      data: { action: 'schedule', id: row?.id, revision: row?.revision },
      fields: (
        <>
          {row ? (
            <p>
              <b>{studentName(school, row.studentId)}</b>
            </p>
          ) : (
            <StudentField school={school} />
          )}
          <label>
            Start time
            <input
              name="start"
              type="datetime-local"
              required
              defaultValue={
                (prior ? localDate(prior) : date || localDate(new Date(serverTime()))) + 'T' + time
              }
            />
            <small>{Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
          </label>
          <label>
            Duration in minutes
            <input
              type="number"
              name="duration"
              min={15}
              max={120}
              step={5}
              defaultValue={row?.duration ?? 30}
              required
            />
          </label>
          <label>
            Meeting place
            <input name="place" defaultValue={row?.place ?? ''} required maxLength={120} />
          </label>
          <small>The student can see your name, the time and the meeting place.</small>
        </>
      ),
      values: (form) => ({
        studentId: form.get('studentId'),
        startsAt: new Date(String(form.get('start'))).toISOString(),
        place: form.get('place'),
        duration: Number(form.get('duration')),
      }),
      after: () => pick(''),
    })
  }
  function change(row: Appointment, action: 'note' | 'complete' | 'cancel') {
    const title = {
      note: 'Add case note',
      complete: 'Complete appointment',
      cancel: row.status === 'Requested' ? 'Cancel request' : 'Cancel appointment',
    }[action]
    edit({
      title,
      message: action === 'note' ? 'Private note saved' : 'Appointment updated',
      data: { action, id: row.id, revision: row.revision },
      fields: (
        <>
          <p>
            <strong>{studentName(school, row.studentId)}</strong>
            <br />
            {row.startsAt ? stamp(row.startsAt) : row.topic}
          </p>
          {action === 'note' ? (
            <>
              <Area label="Case note" name="detail" />
              <small>Only your counselor account can read this note. Notes cannot be edited.</small>
            </>
          ) : (
            <p>Confirm this change? It cannot be undone.</p>
          )}
        </>
      ),
    })
  }
  function card(row: Appointment) {
    const notes = data.notes?.filter((n) => n.appointmentId === row.id)
    const requested = row.status === 'Requested'
    const upcoming = row.status === 'Scheduled'
    return (
      <article className="wb-row" key={row.id}>
        <div>
          <div className="wb-line">
            <h3>{row.startsAt ? stamp(row.startsAt) : 'Requested ' + stamp(row.requested)}</h3>
            <Badge status={row.status} />
          </div>
          <p>
            <b>{staff ? studentName(school, row.studentId) : row.counselor}</b>
            {row.place && ' · ' + row.place + ' · ' + row.duration + ' minutes'}
          </p>
          {row.topic && <p>{row.topic}</p>}
          {notes && notes.length > 0 && (
            <details>
              <summary>Private case notes ({notes.length})</summary>
              {notes.map((n, i) => (
                <div key={i}>
                  <small>{stamp(n.time)}</small>
                  <p>{n.detail}</p>
                </div>
              ))}
            </details>
          )}
        </div>
        <div className="wb-actions">
          {staff && (upcoming || requested) && (
            <button className={requested ? 'primary' : 'secondary'} onClick={() => schedule(row)}>
              {requested ? 'Schedule' : 'Reschedule'}
            </button>
          )}
          {staff && (upcoming || row.status === 'Completed') && (
            <button className="secondary" onClick={() => change(row, 'note')}>
              Add case note
            </button>
          )}
          {staff && upcoming && Date.parse(row.startsAt!) <= serverTime() && (
            <button className="primary" onClick={() => change(row, 'complete')}>
              Complete
            </button>
          )}
          {(upcoming || requested) && (
            <button className="secondary" onClick={() => change(row, 'cancel')}>
              {requested ? 'Cancel request' : 'Cancel appointment'}
            </button>
          )}
        </div>
      </article>
    )
  }
  return (
    <>
      <section className="panel">
        <Heading
          icon={ClipboardList}
          title={staff ? 'Counseling queue' : 'Counseling requests'}
          hint={
            staff
              ? 'Scheduling a request adds it to your private calendar.'
              : 'Your requests go directly to the counseling team.'
          }
        >
          {staff ? (
            <button className="primary" onClick={() => schedule()}>
              <Plus />
              New appointment
            </button>
          ) : (
            !queue.length && (
              <button className="primary" onClick={request}>
                <Plus />
                Request counseling
              </button>
            )
          )}
        </Heading>
        {queue.length ? queue.map(card) : <p className="wb-empty">No pending requests.</p>}
      </section>
      <div className="wb-calendar">
        <Calendar appointments={data.appointments} date={date} pick={pick} />
        <section className="panel">
          <Heading
            title={date ? displayDate(date) : 'My appointments'}
            icon={CalendarDays}
            hint={Intl.DateTimeFormat().resolvedOptions().timeZone}
          />
          {active.length ? (
            active.map(card)
          ) : (
            <p className="wb-empty">No scheduled appointments{date ? ' on this day' : ''}.</p>
          )}
          {history.length > 0 && (
            <details className="wb-history">
              <summary>Completed and cancelled ({history.length})</summary>
              {history.map(card)}
            </details>
          )}
        </section>
      </div>
    </>
  )
}
type Stay = NonNullable<School['campusStays']>[number]
function bed(school: School, stay: Stay) {
  const room = school.campusRooms?.find((r) => r.id === stay.roomId)
  return [room?.building, room?.name, 'Bed ' + stay.bed].join(' · ')
}
function RollCall({ school, edit, rows }: View & { rows: Roll[] }) {
  const today = utcToday()
  const [date, pick] = useState(today)
  const [period, choose] = useState('Morning')
  const [room, filter] = useState('')
  const entries = new Map(
    rows.filter((r) => r.date === date && r.period === period).map((r) => [r.stayId, r]),
  )
  const stays = (school.campusStays ?? []).filter(
    (s) => (!room || room === s.roomId) && ((!s.departure && date === today) || entries.has(s.id)),
  )
  const present = stays.filter((s) => entries.get(s.id)?.status === 'Present').length
  const missing = stays.filter((s) => entries.get(s.id)?.status === 'Absent').length
  const current = stays.filter((s) => !s.departure)
  function record() {
    edit({
      title: 'Record roll call',
      message: 'Roll call saved',
      data: { action: 'roll', date, period },
      submit: 'Save roll call',
      fields: (
        <>
          <p>
            {displayDate(date)} (UTC) · {period}
          </p>
          {current.map((s) => (
            <label key={s.id}>
              {studentName(school, s.studentId)}
              <small>{bed(school, s)}</small>
              <select name={s.id} defaultValue={entries.get(s.id)?.status ?? ''} required>
                <option value="" disabled>
                  Choose status
                </option>
                {['Present', 'Absent', 'Excused'].map((status) => (
                  <option key={status}>{status}</option>
                ))}
              </select>
            </label>
          ))}
        </>
      ),
      values: (form) => ({
        records: current.map((s) => ({
          stayId: s.id,
          status: form.get(s.id),
          revision: entries.get(s.id)?.revision ?? 0,
        })),
      }),
    })
  }
  return (
    <section className="panel">
      <Heading
        title="Hostel roll call"
        icon={BedSingle}
        hint={'Daily register (UTC) · ' + present + ' present · ' + missing + ' absent'}
      >
        {date === today && current.length > 0 && (
          <button className="primary" onClick={record}>
            Record roll call
          </button>
        )}
      </Heading>
      <div className="wb-actions wb-strip">
        <input
          type="date"
          aria-label="Roll call date"
          value={date}
          max={today}
          onChange={(e) => pick(e.target.value)}
        />
        <select aria-label="Roll call period" value={period} onChange={(e) => choose(e.target.value)}>
          <option>Morning</option>
          <option>Evening</option>
        </select>
        <select aria-label="Hostel room" value={room} onChange={(e) => filter(e.target.value)}>
          <option value="">All rooms</option>
          {school.campusRooms?.map((r) => (
            <option key={r.id} value={r.id}>
              {r.building} · {r.name}
            </option>
          ))}
        </select>
      </div>
      {stays.map((s) => {
        const row = entries.get(s.id)
        return (
          <article className="wb-row" key={s.id}>
            <div>
              <h3>{studentName(school, s.studentId)}</h3>
              <small>
                {bed(school, s)}
                {s.departure && ' · Checked out'}
              </small>
              {row && (
                <small>
                  {row.author} · {stamp(row.updated)}
                </small>
              )}
            </div>
            <Badge status={row?.status ?? 'Unmarked'} />
          </article>
        )
      })}
      {!stays.length && (
        <p className="wb-empty">
          {date === today
            ? 'No current residents. Assign beds in Hostel to begin.'
            : 'No marks saved for this roll call.'}
        </p>
      )}
    </section>
  )
}

function Incidents({
  school,
  edit,
  rows,
  area,
}: View & { rows: Incident[]; area: 'discipline' | 'residence' }) {
  const [query, search] = useState('')
  const discipline = area === 'discipline'
  const stays = school.campusStays ?? []
  const residents = stays.filter((s) => !s.departure)
  const matches = rows.filter((r) =>
    (studentName(school, r.studentId) + ' ' + r.title).toLowerCase().includes(query.trim().toLowerCase()),
  )
  function report() {
    edit({
      title: 'Record incident',
      message: 'Incident recorded',
      data: { action: 'incident', area },
      fields: (
        <>
          {discipline ? (
            <StudentField school={school} />
          ) : (
            <label>
              Current resident
              <select name="stayId" required defaultValue="">
                <option disabled value="">
                  Choose a resident
                </option>
                {residents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {studentName(school, s.studentId)} · {bed(school, s)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Incident date (UTC)
            <input type="date" name="date" defaultValue={utcToday()} max={utcToday()} required />
          </label>
          <label>
            Incident title
            <input name="title" autoComplete="off" required maxLength={120} />
          </label>
          <Area name="detail" label="What happened and action taken" />
          <small>
            This record is visible to administrators and staff with{' '}
            {discipline ? 'discipline' : 'hostel incident'} access.
          </small>
        </>
      ),
      values: (form) => ({
        ...Object.fromEntries(form),
        studentId: discipline
          ? form.get('studentId')
          : residents.find((s) => s.id === form.get('stayId'))?.studentId,
      }),
      after: () => search(''),
    })
  }
  function resolve(row: Incident) {
    edit({
      title: 'Resolve incident',
      message: 'Incident resolved',
      data: { action: 'resolve', area, id: row.id },
      fields: (
        <>
          <p>
            <b>{studentName(school, row.studentId)}</b>
            <br />
            {row.title}
          </p>
          <Area name="resolution" label="Resolution and follow-up" />
        </>
      ),
    })
  }
  return (
    <section className="panel">
      <Heading
        title={discipline ? 'Discipline records' : 'Hostel incidents'}
        icon={ShieldCheck}
        hint={rows.filter((r) => !r.resolvedAt).length + ' open · ' + rows.length + ' total'}
      >
        <input
          type="search"
          aria-label="Find incident"
          placeholder="Student or title"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <button
          className={discipline ? 'primary' : 'secondary'}
          disabled={!discipline && !residents.length}
          onClick={report}
        >
          <Plus />
          Record incident
        </button>
      </Heading>
      {matches.map((row) => {
        const stay = stays.find((s) => s.id === row.stayId)
        return (
          <article className="wb-row" key={row.id}>
            <div>
              <div className="wb-line">
                <h3>{row.title}</h3>
                <Badge status={row.resolvedAt ? 'Resolved' : 'Open'} />
              </div>
              <p>
                <b>{studentName(school, row.studentId)}</b>
                {stay && ' · ' + bed(school, stay)}
              </p>
              <small>
                {displayDate(row.date)} · {row.author}
              </small>
              <p>{row.detail}</p>
              {row.resolvedAt && (
                <>
                  <p>
                    <b>Resolution</b> · {row.resolution}
                  </p>
                  <small>
                    {row.resolvedBy} · {stamp(row.resolvedAt)}
                  </small>
                </>
              )}
            </div>
            {!row.resolvedAt && (
              <button className="secondary" onClick={() => resolve(row)}>
                Resolve incident
              </button>
            )}
          </article>
        )
      })}
      {!matches.length && (
        <p className="wb-empty">{query ? 'No matching incidents.' : 'No incidents recorded.'}</p>
      )}
    </section>
  )
}

const sections = {
  clinic: ['Clinic', Stethoscope],
  counseling: ['Counseling', CalendarDays],
  residence: ['Hostel', BedSingle],
  discipline: ['Discipline', ShieldCheck],
} as const
type Section = keyof typeof sections
export function Wellbeing({ school, write, navigate }: Actions) {
  const data = school.wellbeing
  const [selected, choose] = useState<Section>()
  const [editor, open] = useState<Editor | null>(null)
  const close = () => open(null)
  const visible = (Object.keys(sections) as Section[]).filter((k) => data?.[k])
  const section = selected && visible.includes(selected) ? selected : visible[0]
  const props = { school, edit: open }
  if (!data || !section) return <Empty title="No wellbeing records available" />
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Health &amp; wellbeing</h1>
          <p className="date">
            <LockKeyhole size={16} />
            Confidential student records
          </p>
        </div>
        {school.extras?.followups && (
          <button
            className="secondary"
            onClick={() =>
              openFollowups(
                navigate,
                {
                  clinic: 'Medication',
                  residence: 'Outings',
                  discipline: 'Discipline',
                  counseling: 'Counseling',
                }[section],
              )
            }
          >
            <CalendarDays />
            Care &amp; follow-up
          </button>
        )}
      </div>
      <div className="wb-page">
        {visible.length > 1 && (
          <div className="panel wb-tabs">
            {visible.map((key) => {
              const [label, Icon] = sections[key]
              return (
                <button key={key} aria-pressed={section === key} onClick={() => choose(key)}>
                  <Icon size={17} />
                  {label}
                </button>
              )
            })}
          </div>
        )}
        {section === 'clinic' && data.clinic && <Clinic {...props} data={data.clinic} />}
        {section === 'counseling' && data.counseling && <Counseling {...props} data={data.counseling} />}
        {section === 'residence' && data.roll && <RollCall {...props} rows={data.roll} />}
        {(section === 'residence' || section === 'discipline') && (
          <Incidents key={section} {...props} area={section} rows={data[section] ?? []} />
        )}
      </div>
      {editor && (
        <Modal title={editor.title} close={close}>
          <SubmitForm
            close={close}
            submit={editor.submit ?? editor.title}
            onSave={async (form) => {
              await write(
                'wellbeing',
                { ...editor.data, ...(editor.values?.(form) ?? Object.fromEntries(form)) },
                'POST',
                editor.message,
              )
              editor.after?.()
              close()
            }}
          >
            {editor.fields}
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}
