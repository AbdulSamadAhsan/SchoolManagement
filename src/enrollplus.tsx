import { useState } from 'react'
import { ArrowRight, CalendarDays, Printer, Plus, Trash2, UsersRound } from 'lucide-react'
import { SubmitForm } from './forms'
import type { Actions, Entry, School } from './model'
import type { Exam } from './exams'
import './enrollplus.css'

type Save = (action: string, fields: object, message: string) => Promise<void>
type Student = Entry & { roll: string | null; classId: string }
type Class = Entry & {
  capacity: number | null
  seats: number | null
  enrolled: number
  held: number
  alert: number
  revision: number
  students: Student[]
  rule?: { ordering: string; start: number; width: number; prefix: string; revision: number }
}
type Charge = { currency: string; amountMinor: number; status: string; paidAt: string | null }
type Applicant = Entry & {
  revision: number
  classId: string | null
  sessionId: string
  status: string
  offer?: { stage: string; expires: string; position?: number }
  fee?: Charge
}
type Schedule = {
  id: number
  fromClassId: string
  toClassId: string
  sessionId: string
  count: number
  status: string
  detail: string
  due: string
}
type Planning = {
  classes: Class[]
  manage: boolean
  decide: boolean
  scheduled: boolean
  today: string
  applications: Applicant[]
  plans: Schedule[]
  fee?: { amountMinor: number; currency: string; revision: number; ready: boolean }
}
type Room = { name: string; teacherId: string; capacity: number; studentIds: string[] }
type Plan = { examId: string; rooms: Room[]; revision: number; endTime: string }
type Seating = { plans: Plan[]; teachers: Entry[]; students: Student[] }
const caption = (items: Entry[] | undefined, id: string | null) =>
  items?.find((i) => i.id === id)?.name || id || 'Unassigned'
const option = (item: Entry) => (
  <option key={item.id} value={item.id}>
    {item.name}
  </option>
)
const price = (fee: Charge) => fee.currency + ' ' + (fee.amountMinor / 100).toFixed(2)
const space = (c: Class) =>
  c.seats === null ? 'No limit' : !c.seats ? 'Full' : c.seats === 1 ? '1 seat left' : c.seats + ' seats left'

function Capacity({ group, save }: { group: Class; save: Save }) {
  return (
    <section className="panel ep-card">
      <h2>{group.name} · Seat limit</h2>
      <p>
        Enrolled students and reserved places both count. Leave the limit blank for an unrestricted class.
      </p>
      <SubmitForm
        submit="Save capacity"
        onSave={(form) =>
          save(
            'capacity',
            {
              classId: group.id,
              capacity: form.get('capacity') ? Number(form.get('capacity')) : null,
              alert: Number(form.get('alert')),
              revision: group.revision,
            },
            'Capacity saved',
          )
        }
      >
        <div className="ep-fields">
          <label>
            Class capacity
            <input
              name="capacity"
              type="number"
              min="1"
              max="100000"
              defaultValue={group.capacity ?? ''}
              placeholder="No limit"
            />
          </label>
          <label>
            Alert at seats remaining
            <input name="alert" type="number" min="0" max="100000" required defaultValue={group.alert} />
          </label>
        </div>
      </SubmitForm>
    </section>
  )
}

function Rolls({ group, save }: { group: Class; save: Save }) {
  const [prefix, setPrefix] = useState(group.rule?.prefix || '')
  const [start, setStart] = useState(group.rule?.start || 1)
  const [width, setWidth] = useState(group.rule?.width || 3)
  const [ordering, sort] = useState(group.rule?.ordering || 'name')
  const students = [...group.students]
  if (ordering === 'id') students.sort((a, b) => Number(a.id.split('-')[1]) - Number(b.id.split('-')[1]))
  return (
    <section className="panel ep-card">
      <h2>Roll numbers · {group.name}</h2>
      <p>
        Preview the entire class before renumbering. New arrivals receive the next available number in
        sequence. Other students keep their numbers when someone leaves.
      </p>
      <SubmitForm
        submit="Apply roll numbers"
        onSave={() =>
          save(
            'roll',
            {
              classId: group.id,
              prefix,
              start,
              width,
              ordering,
              studentIds: students.map((s) => s.id),
              revision: group.rule?.revision ?? 0,
            },
            'Roll numbers assigned',
          )
        }
      >
        <div className="ep-fields">
          <label>
            Prefix
            <input
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              maxLength={24}
              placeholder="A-"
            />
          </label>
          <label>
            Start at
            <input
              type="number"
              required
              min={1}
              max={999999}
              value={start || ''}
              onChange={(e) => setStart(Number(e.target.value))}
            />
          </label>
          <label>
            Minimum digits
            <input
              type="number"
              required
              min={1}
              max={8}
              value={width || ''}
              onChange={(e) => setWidth(Number(e.target.value))}
            />
          </label>
          <label>
            Order
            <select value={ordering} onChange={(e) => sort(e.target.value)}>
              <option value="name">Student name</option>
              <option value="id">Student ID</option>
            </select>
          </label>
        </div>
        <h3>Preview · {students.length} students</h3>
        {!!students.length && (
          <div className="ep-scroll">
            {students.map((s, i) => (
              <div className="ep-line" key={s.id}>
                <span>
                  {s.name} <small>{s.id}</small>
                </span>
                <span className="ep-actions">
                  {s.roll || '—'} <ArrowRight size={14} />{' '}
                  <b>{prefix.trim() + String(start + i).padStart(Math.max(1, Math.min(width, 8)), '0')}</b>
                </span>
              </div>
            ))}
          </div>
        )}
      </SubmitForm>
    </section>
  )
}

function Promotions({
  group,
  data,
  save,
  school,
  act,
}: {
  group: Class
  data: Planning
  save: Save
  school: School
  act: Act
}) {
  const [students, set] = useState<string[]>([])
  const [session, change] = useState(school.academicSessions?.find((s) => s.active)?.id || '')
  return (
    <>
      <section className="panel ep-card">
        <h2>Schedule promotions · {group.name}</h2>
        <p>
          {data.scheduled
            ? 'The daily scheduler processes due promotions.'
            : 'The daily scheduler is off. Use Run due promotion on or after the scheduled date.'}{' '}
          Seats and class membership are checked again when the promotion runs.
        </p>
        <SubmitForm
          disabled={!students.length}
          submit="Schedule promotion"
          onSave={async (form) => {
            await save(
              'schedule',
              {
                ...Object.fromEntries(form),
                studentIds: students,
                sessionId: session,
                fromClassId: group.id,
              },
              'Promotion scheduled',
            )
            set([])
          }}
        >
          <div className="ep-fields">
            <label>
              Destination
              <select name="toClassId" required defaultValue="">
                <option value="">Choose class</option>
                {data.classes
                  .filter((c) => c.id !== group.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {space(c)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Academic session
              <select value={session} required onChange={(e) => change(e.target.value)}>
                {school.academicSessions?.map(option)}
              </select>
            </label>
            <label>
              Promotion date (UTC)
              <input
                type="date"
                min={data.today}
                max={school.academicSessions?.find((s) => s.id === session)?.endDate}
                required
                name="due"
              />
            </label>
          </div>
          <div className="ep-line">
            <b>
              {students.length} of {group.students.length} selected
            </b>
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                set(students.length === group.students.length ? [] : group.students.map((s) => s.id))
              }
            >
              {students.length === group.students.length ? 'Clear selection' : 'Select all'}
            </button>
          </div>
          {!!group.students.length && (
            <div className="ep-scroll">
              {group.students.map((s) => (
                <label key={s.id} className="ep-check">
                  <input
                    type="checkbox"
                    checked={students.includes(s.id)}
                    onChange={(e) =>
                      set(e.target.checked ? [...students, s.id] : students.filter((id) => id !== s.id))
                    }
                  />
                  {s.name} · {s.roll || s.id}
                </label>
              ))}
            </div>
          )}
        </SubmitForm>
      </section>
      <section className="panel ep-card">
        <h2>Promotion schedule</h2>
        {!data.plans.length && <p>No promotions scheduled.</p>}
        {data.plans.map((p) => (
          <div className="ep-line" key={p.id}>
            <div>
              <b>
                {caption(data.classes, p.fromClassId)} → {caption(data.classes, p.toClassId)}
              </b>
              <small>
                {p.due} · {caption(school.academicSessions, p.sessionId)} · {p.count} selected
              </small>
              {p.detail && <small className="ep-warning">{p.detail}</small>}
            </div>
            <span className="ep-actions">
              <b>{p.status}</b>
              {p.status === 'Scheduled' && (
                <>
                  {data.today >= p.due && (
                    <button
                      className="secondary"
                      onClick={() => act('run', { id: p.id }, 'Promotion schedule checked')}
                    >
                      Run due promotion
                    </button>
                  )}
                  <button
                    className="text-btn"
                    onClick={() => {
                      if (confirm('Cancel this scheduled promotion?'))
                        act('cancel', { id: p.id }, 'Schedule cancelled')
                    }}
                  >
                    Cancel
                  </button>
                </>
              )}
            </span>
          </div>
        ))}
      </section>
    </>
  )
}

type Act = (action: string, fields: object, message: string) => void
function Waiting({ data, act, school }: { data: Planning; act: Act; school: School }) {
  const [filter, choose] = useState('')
  const [query, search] = useState('')
  const [session, select] = useState('')
  const [expires, setDate] = useState('')
  const visible = data.applications
    .filter(
      (a) =>
        a.status === 'pending' &&
        (!filter || a.classId === filter) &&
        (!session || a.sessionId === session) &&
        (a.name + ' ' + a.id).toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        (a.offer?.position ?? (a.offer ? 99999 : 100000)) - (b.offer?.position ?? (b.offer ? 99999 : 100000)),
    )
  return (
    <section className="panel ep-card">
      <h2>Waiting lists & offers</h2>
      <p>
        Each class has a queue per session. The first person can receive an offer when space opens. Unaccepted
        offers release their seats after the expiry date. Online applicants can respond in Track application.
      </p>
      <div className="ep-fields">
        <label>
          Class
          <select value={filter} onChange={(e) => choose(e.target.value)}>
            <option value="">All classes</option>
            {data.classes.map(option)}
          </select>
        </label>
        <label>
          Session
          <select value={session} onChange={(e) => select(e.target.value)}>
            <option value="">All sessions</option>
            {school.academicSessions?.map(option)}
          </select>
        </label>
        <label>
          Search
          <input
            type="search"
            placeholder="Name or ID"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {data.decide && (
          <label>
            Offer expiry (UTC)
            <input min={data.today} type="date" value={expires} onChange={(e) => setDate(e.target.value)} />
          </label>
        )}
      </div>
      {!visible.length && <p>No pending applications match these filters.</p>}
      {visible.map((a) => {
        const fields = { admissionId: a.id, revision: a.revision }
        const group = data.classes.find((c) => c.id === a.classId)
        const offer = a.offer
        return (
          <div key={a.id} className="ep-line">
            <div>
              <b>
                {a.name} · {a.id}
              </b>
              <small>
                {caption(data.classes, a.classId)} · {caption(school.academicSessions, a.sessionId)}{' '}
                {group && ' · ' + space(group)}
              </small>
              {a.fee && (
                <small>
                  Application fee · {price(a.fee)} · {a.fee.status}
                </small>
              )}
            </div>
            <div className="ep-actions">
              {offer && (
                <b>
                  {offer.stage}
                  {offer.position
                    ? ' #' + offer.position
                    : offer.stage === 'Offered'
                      ? ' through ' + offer.expires
                      : ''}
                </b>
              )}
              {data.decide && group && (
                <>
                  {(!offer || ['Expired', 'Declined'].includes(offer.stage)) && (
                    <button
                      className="secondary"
                      onClick={() => act('wait', fields, 'Added to waiting list')}
                    >
                      {offer ? 'Rejoin waiting list' : 'Add to waiting list'}
                    </button>
                  )}
                  {offer?.position === 1 && (
                    <button
                      className="primary"
                      disabled={!expires || expires < data.today || group.seats === 0}
                      onClick={() => act('offer', { ...fields, expires }, 'Seat reserved')}
                    >
                      Offer place
                    </button>
                  )}
                  {offer && (
                    <button
                      className="text-btn"
                      onClick={() => {
                        if (confirm('Remove this waiting list entry and release any reserved seat?'))
                          act('release', fields, 'Place released')
                      }}
                    >
                      Release
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}

function Fees({ data, save, act }: { data: Planning; save: Save; act: Act }) {
  const config = data.fee!
  const fees = data.applications.filter((a) => a.fee)
  return (
    <>
      <section className="panel ep-card">
        <h2>Online application fee</h2>
        <p>
          Set a card payment for new online applications. The amount is shown before submission and stays
          fixed for each applicant. Enter zero to stop charging new applicants.
        </p>
        {!config.ready && (
          <p className="ep-warning">Enable Stripe Checkout in Online payments before charging a fee.</p>
        )}
        <SubmitForm
          submit="Save application fee"
          onSave={(form) =>
            save(
              'fee',
              { amountMinor: Math.round(Number(form.get('amount')) * 100), revision: config.revision },
              'Application fee saved',
            )
          }
        >
          <label>
            Fee amount {config.currency}
            <input
              type="number"
              name="amount"
              step="0.01"
              min="0"
              max="999999.99"
              required
              defaultValue={(config.amountMinor / 100).toFixed(2)}
            />
          </label>
        </SubmitForm>
      </section>
      <section className="panel ep-card">
        <h2>Payments · {fees.length}</h2>
        {!fees.length && <p>No applications with fees yet.</p>}
        {fees.map((a) => {
          const fee = a.fee!
          const fields = { admissionId: a.id, revision: a.revision }
          return (
            <div key={a.id} className="ep-line">
              <div>
                <b>
                  {a.name} · {a.id}
                </b>
                <small>
                  {price(fee)} · {a.status} · {fee.status} {fee.paidAt?.slice(0, 10)}
                </small>
              </div>
              {a.status !== 'enrolled' && (
                <div className="ep-actions">
                  {fee.status === 'Pending' && (
                    <>
                      <button className="secondary" onClick={() => act('verify', fields, 'Checkout checked')}>
                        Verify payment
                      </button>
                      <button
                        className="text-btn"
                        onClick={() => {
                          if (confirm('Close the unpaid Stripe checkout?'))
                            act('expire', fields, 'Checkout checked')
                        }}
                      >
                        Expire checkout
                      </button>
                    </>
                  )}
                  {['Due', 'Expired'].includes(fee.status) && (
                    <button
                      className="secondary"
                      onClick={() => {
                        if (confirm('Waive ' + price(fee) + ' for ' + a.name + '?'))
                          act('waive', fields, 'Fee waived')
                      }}
                    >
                      Waive fee
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </section>
    </>
  )
}

function Enrollment({
  school,
  data,
  save,
  act,
  navigate,
}: {
  school: School
  data: Planning
  save: Save
  act: Act
  navigate: Actions['navigate']
}) {
  const [tab, setTab] = useState('Class capacity')
  const [id, choose] = useState('')
  const group = data.classes.find((c) => c.id === id) || data.classes[0]
  const warnings = data.classes.filter((c) => c.seats !== null && c.seats <= c.alert)
  const tabs = [
    'Class capacity',
    'Waiting lists',
    ...(data.manage ? ['Roll numbers', 'Promotions'] : []),
    ...(data.fee ? ['Application fees'] : []),
  ]
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Enrollment planning</h1>
          <small>
            {data.classes.length} classes · {data.applications.filter((a) => a.offer?.position).length}{' '}
            waiting · {warnings.length} seat alerts
          </small>
        </div>
        <button className="secondary" onClick={() => navigate('admissions')}>
          Admissions <ArrowRight size={16} />
        </button>
      </div>
      <div className="ep-tabs">
        {tabs.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Class capacity' && (
        <section className="panel ep-card">
          <h2>
            <UsersRound size={19} /> Class capacity
          </h2>
          {warnings.length > 0 && (
            <p className="ep-warning">
              Low seats · {warnings.map((c) => c.name + ' (' + space(c) + ')').join(', ')}
            </p>
          )}
          <div className="ep-grid">
            {data.classes.map((c) => (
              <button key={c.id} onClick={() => choose(c.id)} aria-pressed={c.id === group?.id}>
                <b>{c.name}</b>
                <span className={warnings.includes(c) ? 'ep-warning' : ''}>{space(c)}</span>
                {c.capacity !== null && (
                  <progress
                    max={c.capacity}
                    value={c.enrolled + c.held}
                    aria-label={c.name + ' occupied seats'}
                  />
                )}
                <small>
                  {c.enrolled} enrolled · {c.held} reserved {c.capacity && ' · ' + c.capacity + ' total'}
                </small>
              </button>
            ))}
          </div>
        </section>
      )}
      {['Promotions', 'Roll numbers'].includes(tab) && group && (
        <label>
          {tab === 'Promotions' ? 'Current class' : 'Class'}
          <select value={group.id} onChange={(e) => choose(e.target.value)}>
            {data.classes.map(option)}
          </select>
        </label>
      )}
      {!group && ['Promotions', 'Roll numbers', 'Class capacity'].includes(tab) && (
        <p>Add a class to begin planning enrollment.</p>
      )}
      {tab === 'Class capacity' && group && data.manage && (
        <Capacity key={group.id + group.revision} group={group} save={save} />
      )}
      {tab === 'Roll numbers' && group && <Rolls key={group.id} group={group} save={save} />}
      {tab === 'Promotions' && group && (
        <Promotions key={group.id} group={group} data={data} save={save} act={act} school={school} />
      )}
      {tab === 'Waiting lists' && <Waiting data={data} act={act} school={school} />}
      {tab === 'Application fees' && data.fee && <Fees data={data} save={save} act={act} />}
    </>
  )
}

function RoomPlan({
  data,
  save,
  act,
  exam,
  plan,
  school,
}: {
  data: Seating
  save: Save
  act: Act
  exam: Exam
  plan?: Plan
  school: School
}) {
  const students = data.students.filter((s) => s.classId === exam.classId)
  const [rooms, set] = useState<Room[]>(
    plan?.rooms || [
      {
        name: school.classes.find((c) => c.id === exam.classId)?.room || '',
        teacherId: '',
        capacity: students.length || 1,
        studentIds: [],
      },
    ],
  )
  const [endTime, finish] = useState(plan?.endTime || '')
  const [sort, order] = useState(plan ? 'saved' : 'name')
  const prior = plan?.rooms.flatMap((r) => r.studentIds) ?? []
  const roster = students.map((s) => s.id)
  const stale = plan && (prior.length !== roster.length || prior.some((id) => !roster.includes(id)))
  if (sort === 'roll')
    students.sort((a, b) => (a.roll || a.id).localeCompare(b.roll || b.id, undefined, { numeric: true }))
  if (sort === 'saved' && !stale) students.sort((a, b) => prior.indexOf(a.id) - prior.indexOf(b.id))
  let offset = 0
  const assigned = rooms.map((r) => {
    const seats = students.slice(offset, offset + r.capacity)
    offset += r.capacity
    return { ...r, studentIds: seats.map((s) => s.id) }
  })
  const update = (i: number, patch: Partial<Room>) =>
    set(rooms.map((r, j) => (i === j ? { ...r, ...patch } : r)))
  const fields = {
    examId: exam.id,
    date: exam.date,
    time: exam.time,
    classId: exam.classId,
    revision: plan?.revision || 0,
  }
  return (
    <>
      <section className="panel ep-card ep-controls">
        <div className="ep-line">
          <h2>Rooms & invigilators</h2>
          {plan && (
            <button
              className="text-btn danger"
              onClick={() => {
                if (confirm('Remove this seating plan and its invigilation duties?'))
                  act('remove', fields, 'Seating plan removed')
              }}
            >
              Remove plan
            </button>
          )}
        </div>
        <p>
          Allocate seats in room order. Each room needs one invigilator. Overlapping exam duties and approved
          leave are checked when you save.
        </p>
        {stale && <p className="ep-warning">The roster changed. Review and save the revised plan below.</p>}
        <SubmitForm
          disabled={
            !students.length || offset < students.length || assigned.some((r) => !r.studentIds.length)
          }
          submit="Save seating plan"
          onSave={() => save('plan', { ...fields, endTime, rooms: assigned }, 'Seating and duties saved')}
        >
          <div className="ep-fields">
            <label>
              Finish time
              <input
                required
                type="time"
                min={exam.time}
                value={endTime}
                onChange={(e) => finish(e.target.value)}
              />
            </label>
            <label>
              Seat order
              <select value={sort} onChange={(e) => order(e.target.value)}>
                {plan && !stale && <option value="saved">Saved order</option>}
                <option value="name">Student name</option>
                <option value="roll">Roll number</option>
              </select>
            </label>
          </div>
          {rooms.map((r, i) => (
            <div className="ep-room" key={i}>
              <div className="ep-fields">
                <label>
                  Room {i + 1}
                  <input
                    required
                    maxLength={80}
                    placeholder="Hall A"
                    value={r.name}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  Seats
                  <input
                    required
                    type="number"
                    value={r.capacity || ''}
                    min={1}
                    max={10000}
                    onChange={(e) => update(i, { capacity: Math.max(0, Number(e.target.value)) })}
                  />
                </label>
                <label>
                  Invigilator
                  <select
                    required
                    aria-label="Invigilator"
                    value={r.teacherId}
                    onChange={(e) => update(i, { teacherId: e.target.value })}
                  >
                    <option value="">Select teacher</option>
                    {data.teachers.map(option)}
                  </select>
                </label>
              </div>
              {rooms.length > 1 && (
                <button
                  type="button"
                  className="secondary"
                  aria-label={'Remove room ' + (i + 1)}
                  onClick={() => set(rooms.filter((_, j) => j !== i))}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
          <div className="ep-line">
            <button
              className="secondary"
              type="button"
              onClick={() =>
                set([
                  ...rooms,
                  {
                    name: '',
                    teacherId: '',
                    capacity: Math.max(1, students.length - offset),
                    studentIds: [],
                  },
                ])
              }
            >
              <Plus size={16} /> Add room
            </button>
            <b>
              {Math.min(offset, students.length)} of {students.length} students seated
            </b>
          </div>
          {!students.length ? (
            <p>Add students to the class first.</p>
          ) : (
            assigned.some((r) => !r.studentIds.length) && (
              <p>Reduce an earlier capacity or remove the empty room.</p>
            )
          )}
        </SubmitForm>
      </section>
      <section className="panel ep-card">
        <div className="ep-line">
          <h2>{exam.name} · Seating preview</h2>
          <button className="secondary ep-controls" onClick={() => window.print()}>
            <Printer size={16} /> Print
          </button>
        </div>
        <p>
          {caption(school.classes, exam.classId)} · {caption(school.subjects, exam.subjectId)} · {exam.date} ·{' '}
          {exam.time}–{endTime || '…'}
        </p>
        {assigned.map((r, i) => (
          <section key={i} className="ep-block">
            <div className="ep-line">
              <h3>
                {r.name || 'Room ' + (i + 1)} · {r.studentIds.length}/{r.capacity}
              </h3>
              <b>{caption(data.teachers, r.teacherId)}</b>
            </div>
            <div className="ep-seats">
              {r.studentIds.map((id, j) => {
                const student = students.find((s) => s.id === id)!
                return (
                  <div key={id}>
                    <small>
                      Seat {j + 1} · {student.roll || student.id}
                    </small>
                    <b>{student.name}</b>
                  </div>
                )
              })}
            </div>
          </section>
        ))}
      </section>
    </>
  )
}

function Exams({
  data,
  save,
  act,
  school,
  navigate,
}: {
  data: Seating
  save: Save
  act: Act
  school: School
  navigate: Actions['navigate']
}) {
  const [id, select] = useState('')
  const [teacher, filter] = useState('')
  const exams = school.exams || []
  const exam = exams.find((e) => e.id === id) || exams[0]
  const plan = data.plans.find((p) => p.examId === exam?.id)
  const duties = exams.flatMap((e) => {
    const item = data.plans.find((p) => p.examId === e.id)
    return (
      item?.rooms
        .filter((r) => !teacher || r.teacherId === teacher)
        .map((room) => ({ exam: e, room, end: item.endTime })) || []
    )
  })
  return (
    <>
      <div className="page-head ep-controls">
        <h1>Exam seating</h1>
        <button className="secondary" onClick={() => navigate('exams')}>
          Exams <ArrowRight size={16} />
        </button>
      </div>
      {!exam ? (
        <section className="panel ep-card">
          <h2>Schedule an exam first</h2>
          <p>Use Exams to choose a class, date and time before assigning seats.</p>
        </section>
      ) : (
        <>
          <label className="ep-controls">
            Exam
            <select value={exam.id} onChange={(e) => select(e.target.value)}>
              {exams.map((e) => (
                <option value={e.id} key={e.id}>
                  {e.date} · {e.time} · {caption(school.classes, e.classId)} · {e.name}
                </option>
              ))}
            </select>
          </label>
          <RoomPlan key={exam.id + '-' + plan?.revision} {...{ exam, school, data, save, act, plan }} />
          <section className="panel ep-card">
            <div className="ep-line">
              <h2>
                <CalendarDays size={18} /> Invigilation schedule
              </h2>
              <label className="ep-controls">
                Invigilator
                <select value={teacher} onChange={(e) => filter(e.target.value)}>
                  <option value="">All teachers</option>
                  {data.teachers.map(option)}
                </select>
              </label>
            </div>
            {!duties.length && <p>No saved duties for this selection.</p>}
            {duties.map(({ exam, room, end }) => (
              <div className="ep-line" key={exam.id + room.teacherId}>
                <div>
                  <b>
                    {exam.date} · {exam.time}–{end}
                  </b>
                  <small>
                    {exam.name} · {caption(school.classes, exam.classId)} · {room.name}
                  </small>
                </div>
                <span className="ep-actions">
                  <b>{caption(data.teachers, room.teacherId)}</b>
                  <button
                    className="text-btn ep-controls"
                    onClick={() => {
                      select(exam.id)
                      window.scrollTo(0, 0)
                    }}
                  >
                    View plan
                  </button>
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  )
}

export default function View({
  school,
  write,
  page,
  data,
  navigate,
}: Actions & { page: string; data: Planning | Seating }) {
  const [error, setError] = useState('')
  const [busy, lock] = useState(false)
  const save: Save = async (action, fields, message) => {
    setError('')
    await write('extensions', { page, action, ...fields }, 'POST', message)
  }
  const act: Act = async (action, fields, message) => {
    if (busy) return
    lock(true)
    try {
      await save(action, fields, message)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      lock(false)
    }
  }
  return (
    <div className="ep-view">
      {error && (
        <div className="error ep-error" role="alert">
          {error}
        </div>
      )}
      {page === 'seating' ? (
        <Exams data={data as Seating} {...{ school, save, act, navigate }} />
      ) : (
        <Enrollment data={data as Planning} {...{ school, save, act, navigate }} />
      )}
    </div>
  )
}
