import { openFollowups } from './care-navigation'
import { BranchField, branchName } from './office-branch'
import { useState, type ReactNode } from 'react'
import {
  BedSingle,
  BriefcaseBusiness,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Ellipsis,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRoundCheck,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { accessible, compare, serverTime, type Actions, type Entry, type School, type Write } from './model'
import { Avatar, Empty, Modal, Popup } from './ui'
import { SubmitForm } from './forms'
import './campus.css'

interface Room extends Entry {
  building: string
  capacity: number
  open: boolean
}
interface Visit {
  id: string
  arrival: string
  departure: string | null
}
interface Stay extends Visit {
  roomId: string
  studentId: string
  bed: number
}
interface Vacancy extends Entry {
  branchId?: string | null
  type: 'Teaching' | 'Support'
  department: string
  openings: number
  open: boolean
}
const stages = ['Applied', 'Shortlisted', 'Interview', 'Offered', 'Hired', 'Declined'] as const
interface Applicant extends Entry {
  vacancyId: string
  email: string
  phone: string
  notes: string
  stage: (typeof stages)[number]
  applied: string
  updated: string
  teacherId: string | null
}
interface Visitor extends Visit {
  name: string
  phone: string
  host: string
  purpose: string
  badge: string
}
export interface CampusState {
  campusRooms?: Room[]
  campusStays?: Stay[]
  vacancies?: Vacancy[]
  applicants?: Applicant[]
  visitors?: Visitor[]
}

function time(value: string) {
  return new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}
function localDate(value: string | number) {
  const date = new Date(value)
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
function matches(query: string, ...fields: (string | number)[]) {
  return fields.join(' ').toLowerCase().includes(query.trim().toLowerCase())
}

type Change = {
  title: string
  path: string
  submit?: string
  method?: 'POST' | 'PATCH' | 'DELETE'
  message: string
  fields: ReactNode
  values?: (form: FormData) => object
  after?: () => void
}

function useEditor(write: Write) {
  const [active, edit] = useState<Change | Pick<Change, 'title' | 'fields'> | null>(null)
  const close = () => edit(null)
  const dialog = active && (
    <Modal title={active.title} close={close}>
      {'path' in active ? (
        <SubmitForm
          close={close}
          danger={active.method === 'DELETE'}
          submit={active.submit || active.title}
          onSave={async (form) => {
            const data = active.values ? active.values(form) : Object.fromEntries(form)
            await write(active.path, data, active.method || 'POST', active.message)
            active.after?.()
            close()
          }}
        >
          {active.fields}
        </SubmitForm>
      ) : (
        <>
          <div className="form-body">{active.fields}</div>
          <div className="modal-actions">
            <button className="primary" onClick={close}>
              Done
            </button>
          </div>
        </>
      )}
    </Modal>
  )
  function manage(record: Room | Vacancy, used: boolean, modify: () => void) {
    const isRoom = 'building' in record
    const label = isRoom ? 'room' : 'vacancy'
    const path = (isRoom ? 'rooms/' : 'vacancies/') + record.id
    const toggle = (record.open ? 'Close ' : 'Reopen ') + label
    const remove = 'Delete ' + label
    return (
      <Popup label={'Actions for ' + record.name} trigger={<Ellipsis size={19} />}>
        <button onClick={modify}>
          <Pencil /> Edit {label}
        </button>
        <button
          onClick={() =>
            edit({
              title: toggle,
              path,
              method: 'PATCH',
              fields: (
                <p>
                  {toggle} <b>{record.name}</b>?{' '}
                  {record.open &&
                    (isRoom
                      ? 'You can assign beds again after reopening.'
                      : 'This stops new applications and hires until reopened.')}
                </p>
              ),
              values: () => ({ open: !record.open }),
              message: record.open ? 'Closed successfully' : 'Reopened successfully',
            })
          }
        >
          <DoorOpen />
          {toggle}
        </button>
        {!used && (
          <button
            className="danger"
            onClick={() =>
              edit({
                title: remove,
                path,
                method: 'DELETE',
                message: isRoom ? 'Room deleted' : 'Vacancy deleted',
                fields: (
                  <p>
                    Delete <b>{record.name}</b>? This cannot be undone.
                  </p>
                ),
              })
            }
          >
            <Trash2 />
            {remove}
          </button>
        )}
      </Popup>
    )
  }
  return { dialog, edit, manage }
}

function Overview({ items }: { items: [LucideIcon, string, number][] }) {
  return (
    <div className="panel camp-overview">
      {items.map(([Icon, label, value], i) => (
        <div key={label}>
          <span className={'entry-icon tone ' + ['mint', 'blue', 'lilac'][i]}>
            <Icon size={19} />
          </span>
          <div>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        </div>
      ))}
    </div>
  )
}

function Tabs({
  tabs,
  current,
  onChange,
}: {
  tabs: string[]
  current: string
  onChange: (tab: string) => void
}) {
  return (
    <div className="camp-tabs">
      {tabs.map((tab) => (
        <button key={tab} aria-pressed={tab === current} onClick={() => onChange(tab)}>
          {tab}
        </button>
      ))}
    </div>
  )
}
function Find({
  value,
  change,
  label,
  children,
}: {
  value: string
  change: (query: string) => void
  label: string
  children?: ReactNode
}) {
  return (
    <div className="toolbar camp-filters">
      <div className="filter-search">
        <Search size={17} />
        <input
          type="search"
          aria-label={label}
          placeholder={label + '…'}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </div>
      {children}
    </div>
  )
}

function Rows<T extends { id: string }>({
  items,
  empty,
  hint,
  render,
}: {
  items: T[]
  empty: string
  hint: string
  render: (item: T) => ReactNode
}) {
  const [index, setIndex] = useState(0)
  const perPage = 12
  const pages = Math.ceil(items.length / perPage)
  const page = Math.min(index, pages - 1)
  if (!items.length) return <Empty title={empty} hint={hint} />
  return (
    <>
      {items.slice(page * perPage, (page + 1) * perPage).map((item) => (
        <article key={item.id} className="camp-row">
          {render(item)}
        </article>
      ))}
      {pages > 1 && (
        <div className="camp-pagination">
          <button
            className="icon-btn"
            aria-label="Previous page"
            disabled={!page}
            onClick={() => setIndex(page - 1)}
          >
            <ChevronLeft />
          </button>
          <small>
            Page {page + 1} of {pages}
          </small>
          <button
            className="icon-btn"
            aria-label="Next page"
            disabled={page === pages - 1}
            onClick={() => setIndex(page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </>
  )
}

function Capacity({ value, total, label }: { value: number; total: number; label: string }) {
  const description = value + ' / ' + total + ' ' + label
  return (
    <div className="camp-count">
      <small>{description}</small>
      <progress aria-label={description} value={value} max={total} />
    </div>
  )
}

function ContactFields({ person }: { person?: Applicant | Visitor }) {
  return (
    <>
      <label>
        Full name
        <input
          data-focus
          name="name"
          required
          maxLength={120}
          autoComplete="off"
          defaultValue={person?.name}
        />
      </label>
      <label>
        Phone <span className="muted">(optional)</span>
        <input name="phone" type="tel" autoComplete="off" maxLength={40} defaultValue={person?.phone} />
      </label>
    </>
  )
}

function BedFields({ school, room }: { school: School; room: Room }) {
  const active = (school.campusStays || []).filter((stay) => !stay.departure)
  const occupied = new Set(active.filter((stay) => stay.roomId === room.id).map((stay) => stay.bed))
  const residents = new Set(active.map((stay) => stay.studentId))
  const students = school.students.filter((s) => !residents.has(s.id)).sort(compare)
  return (
    <>
      <p>
        <b>
          {room.building} · {room.name}
        </b>{' '}
        · {room.capacity - occupied.size} available
      </p>
      <label>
        Student
        <select name="studentId" required data-focus defaultValue="">
          <option value="">Choose a student</option>
          {students.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {s.id}
            </option>
          ))}
        </select>
        <small>Only students without a bed are listed.</small>
      </label>
      <label>
        Bed number
        <select name="bed" required>
          {Array.from({ length: room.capacity }, (_, i) => i + 1)
            .filter((n) => !occupied.has(n))
            .map((n) => (
              <option key={n} value={n}>
                Bed {n}
              </option>
            ))}
        </select>
      </label>
    </>
  )
}

export function Hostel({ school, write, navigate }: Actions) {
  const rooms = school.campusRooms || []
  const canEdit = !school.officeAccess || school.officeAccess.grants.includes('beds')
  const stays = school.campusStays || []
  const [tab, setTab] = useState('Rooms')
  const [query, search] = useState('')
  const [roomId, filterRoom] = useState('')
  const [status, filterStatus] = useState('')
  const { dialog, edit, manage } = useEditor(write)
  const roomMap = new Map(rooms.map((room) => [room.id, room]))
  const students = new Map(school.students.map((student) => [student.id, student]))
  const used = new Set(stays.map((stay) => stay.roomId))
  const active = stays.filter((stay) => !stay.departure)
  const counts = new Map<string, number>()
  for (const stay of active) counts.set(stay.roomId, (counts.get(stay.roomId) || 0) + 1)
  const open = rooms.filter((room) => room.open)
  const beds = open.reduce((sum, room) => sum + room.capacity, 0)
  function show(next: string, room = '', state = '') {
    setTab(next)
    search('')
    filterRoom(room)
    filterStatus(state)
  }
  function roomForm(room?: Room) {
    edit({
      title: room ? 'Edit room' : 'Add room',
      submit: room ? 'Save changes' : undefined,
      path: room ? 'rooms/' + room.id : 'rooms',
      method: room ? 'PATCH' : 'POST',
      message: room ? 'Room updated' : 'Room added',
      fields: (
        <>
          <label>
            Hostel
            <input
              name="building"
              data-focus
              required
              maxLength={120}
              defaultValue={room?.building}
              placeholder="e.g. Cedar Hall"
            />
          </label>
          <label>
            Room name
            <input
              name="name"
              required
              maxLength={120}
              defaultValue={room?.name}
              placeholder="e.g. Room 202"
            />
          </label>
          <label>
            Capacity
            <input
              type="number"
              name="capacity"
              required
              min={1}
              max={500}
              defaultValue={room?.capacity || 2}
            />
            <small>Beds are numbered consecutively, starting at 1.</small>
          </label>
        </>
      ),
      values: (form) => ({ ...Object.fromEntries(form), capacity: Number(form.get('capacity')) }),
      after: () => show('Rooms'),
    })
  }
  const visibleRooms = rooms.filter((r) => {
    const used = counts.get(r.id) || 0
    return (
      matches(query, r.name, r.building, r.id) &&
      (!status || (r.open ? (used === r.capacity ? 'Full' : 'Available') : 'Closed') === status)
    )
  })
  const visibleStays = stays.filter((stay) => {
    const room = roomMap.get(stay.roomId)!
    return (
      (!roomId || stay.roomId === roomId) &&
      (!status || (stay.departure ? 'Released' : 'Assigned') === status) &&
      matches(
        query,
        students.get(stay.studentId)!.name,
        stay.studentId,
        room.name,
        room.building,
        'Bed ' + stay.bed,
      )
    )
  })
  return (
    <>
      <div className="page-head">
        <h1>Hostel</h1>
        {canEdit && (
          <button className="primary" onClick={() => roomForm()}>
            <Plus /> Add room
          </button>
        )}
      </div>
      <Overview
        items={[
          [Building2, 'Open rooms', open.length],
          [Users, 'Residents', active.length],
          [BedSingle, 'Free beds', beds - active.length],
        ]}
      />
      <section className="panel camp-panel">
        <Tabs tabs={['Rooms', 'Stay history']} current={tab} onChange={show} />
        <Find
          value={query}
          change={search}
          label={tab === 'Rooms' ? 'Search rooms or hostels' : 'Search students or beds'}
        >
          {tab !== 'Rooms' && (
            <select value={roomId} aria-label="Filter by room" onChange={(e) => filterRoom(e.target.value)}>
              <option value="">All rooms</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.building} · {r.name}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Filter by status" value={status} onChange={(e) => filterStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(tab === 'Rooms' ? ['Available', 'Full', 'Closed'] : ['Assigned', 'Released']).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Find>
        {tab === 'Rooms' ? (
          <Rows
            key={query + status}
            items={visibleRooms}
            empty={rooms.length ? 'No matching rooms' : 'No rooms yet'}
            hint={
              rooms.length ? 'Try another room or status.' : 'Add a room to set its capacity and assign beds.'
            }
            render={(room) => {
              const occupied = counts.get(room.id) || 0
              const full = occupied === room.capacity
              const canAssign = room.open && !full
              return (
                <>
                  <div className="camp-title">
                    <span className="entry-icon tone blue">
                      <BedSingle size={19} />
                    </span>
                    <div>
                      <b>{room.name}</b>
                      <small>{room.building}</small>
                    </div>
                  </div>
                  <Capacity value={occupied} total={room.capacity} label="beds occupied" />
                  <div>
                    {used.has(room.id) ? (
                      <button className="text-btn" onClick={() => show('Stay history', room.id)}>
                        View stays
                      </button>
                    ) : (
                      <small>No stays yet</small>
                    )}
                  </div>
                  <div className="camp-actions">
                    {!canEdit ? (
                      <span className="camp-chip tone lilac">
                        {canAssign ? 'Available' : room.open ? 'Full' : 'Closed'}
                      </span>
                    ) : !canAssign ? (
                      <span className="camp-chip tone lilac">{room.open ? 'Full' : 'Closed'}</span>
                    ) : !school.students.length ? (
                      accessible(school.user, 'students') ? (
                        <button className="text-btn" onClick={() => navigate('students')}>
                          Add students
                        </button>
                      ) : (
                        <small>No students enrolled</small>
                      )
                    ) : active.length >= school.students.length ? (
                      <small>All students housed</small>
                    ) : (
                      <button
                        className="secondary"
                        onClick={() =>
                          edit({
                            title: 'Assign bed',
                            path: 'stays',
                            message: 'Bed assigned',
                            fields: <BedFields school={school} room={room} />,
                            values: (form) => ({
                              roomId: room.id,
                              studentId: form.get('studentId'),
                              bed: Number(form.get('bed')),
                            }),
                            after: () => show('Stay history', room.id, 'Assigned'),
                          })
                        }
                      >
                        Assign bed
                      </button>
                    )}
                    {canEdit && manage(room, used.has(room.id), () => roomForm(room))}
                  </div>
                </>
              )
            }}
          />
        ) : (
          <Rows
            key={query + roomId + status}
            items={visibleStays}
            empty={stays.length ? 'No matching stays' : 'No stays yet'}
            hint={
              stays.length
                ? 'Try another student, room or status.'
                : 'Assign a bed in Rooms to record a stay.'
            }
            render={(stay) => {
              const room = roomMap.get(stay.roomId)!
              const student = students.get(stay.studentId)!
              return (
                <>
                  <div className="camp-title">
                    <Avatar person={student} />
                    <div>
                      <b>{student.name}</b>
                      <small>{student.id}</small>
                    </div>
                  </div>
                  <div>
                    {room.name} · Bed {stay.bed}
                    <small>{room.building}</small>
                  </div>
                  <div>
                    <small>In · {time(stay.arrival)}</small>
                    {stay.departure && <small>Out · {time(stay.departure)}</small>}
                  </div>
                  <div className="camp-actions">
                    {stay.departure || !canEdit ? (
                      <span className="camp-chip tone lilac">{stay.departure ? 'Released' : 'Assigned'}</span>
                    ) : (
                      <button
                        className="secondary"
                        onClick={() =>
                          edit({
                            title: 'Release bed',
                            path: 'stays/' + stay.id,
                            method: 'PATCH',
                            message: 'Bed released',
                            fields: (
                              <p>
                                Check out <b>{student.name}</b> and release bed {stay.bed} in {room.building}{' '}
                                · {room.name}?
                              </p>
                            ),
                            values: () => ({ release: true }),
                            after: () => filterStatus(''),
                          })
                        }
                      >
                        Release bed
                      </button>
                    )}
                  </div>
                </>
              )
            }}
          />
        )}
      </section>
      {dialog}
    </>
  )
}

function ApplyFields({ job, applicant }: { job: Vacancy; applicant?: Applicant }) {
  return (
    <>
      <p>
        <b>{job.name}</b> · {job.type} · {job.id}
      </p>
      {applicant && (
        <label>
          Stage
          <select name="stage" defaultValue={applicant.stage}>
            {stages
              .filter((s) => s !== 'Hired')
              .map((s) => (
                <option key={s}>{s}</option>
              ))}
          </select>
          <small>Use Hire from the applicants list to confirm employment.</small>
        </label>
      )}
      <ContactFields person={applicant} />
      <label>
        Email address
        <input
          type="email"
          name="email"
          autoComplete="off"
          required
          maxLength={254}
          defaultValue={applicant?.email}
        />
      </label>
      <label>
        Notes <span className="muted">(optional)</span>
        <input
          name="notes"
          maxLength={500}
          defaultValue={applicant?.notes}
          placeholder="Qualifications or interview details"
        />
      </label>
      {applicant && (
        <small>
          Applied {time(applicant.applied)} · Updated {time(applicant.updated)}
        </small>
      )}
    </>
  )
}

export function Recruitment({ school, write, open }: Actions) {
  const vacancies = school.vacancies || []
  const canEdit = !school.officeAccess || school.officeAccess.grants.includes('recruitment')
  const applicants = school.applicants || []
  const [tab, setTab] = useState('Vacancies')
  const [query, search] = useState('')
  const [stage, filterStage] = useState('')
  const [jobId, filterJob] = useState('')
  const { edit, dialog, manage } = useEditor(write)
  const jobs = new Map(vacancies.map((v) => [v.id, { ...v, count: 0, hired: 0 }]))
  for (const applicant of applicants) {
    const job = jobs.get(applicant.vacancyId)!
    job.count++
    if (applicant.stage === 'Hired') job.hired++
  }
  const remaining = [...jobs.values()].reduce((sum, v) => sum + (v.open ? v.openings - v.hired : 0), 0)
  const hired = applicants.filter((a) => a.stage === 'Hired').length
  function show(next: string, vacancyId = '') {
    setTab(next)
    search('')
    filterStage('')
    filterJob(vacancyId)
  }
  function vacancyForm(job?: Vacancy) {
    edit({
      title: job ? 'Edit vacancy' : 'Add vacancy',
      submit: job ? 'Save changes' : undefined,
      path: job ? 'vacancies/' + job.id : 'vacancies',
      method: job ? 'PATCH' : 'POST',
      message: job ? 'Vacancy updated' : 'Vacancy added',
      fields: (
        <>
          <label>
            Job title
            <input
              name="name"
              data-focus
              required
              maxLength={120}
              defaultValue={job?.name}
              placeholder="e.g. Science teacher"
            />
          </label>
          {!job && <BranchField school={school} />}
          <label>
            Staff type
            <select name="type" defaultValue={job?.type} disabled={!!(job && jobs.get(job.id)?.count)}>
              <option>Teaching</option>
              <option>Support</option>
            </select>
            <small>
              Teaching hires appear in Teachers. Support hires appear in the staff register and Payroll.
            </small>
          </label>
          <label>
            Department <span className="muted">(optional)</span>
            <input name="department" maxLength={120} defaultValue={job?.department} />
          </label>
          <label>
            Openings
            <input
              type="number"
              name="openings"
              required
              min={1}
              max={500}
              defaultValue={job?.openings || 1}
            />
          </label>
        </>
      ),
      values: (form) => ({ ...Object.fromEntries(form), openings: Number(form.get('openings')) }),
      after: () => show('Vacancies'),
    })
  }
  function application(job: Vacancy, applicant?: Applicant) {
    edit({
      title: applicant ? 'Review applicant' : 'Add applicant',
      submit: applicant ? 'Save changes' : undefined,
      path: applicant ? 'applicants/' + applicant.id : 'applicants',
      method: applicant ? 'PATCH' : 'POST',
      message: applicant ? 'Application updated' : 'Applicant added',
      fields: <ApplyFields job={job} applicant={applicant} />,
      values: (form) => ({ ...Object.fromEntries(form), ...(!applicant && { vacancyId: job.id }) }),
      after: () => show('Applicants', job.id),
    })
  }
  const visibleJobs = [...jobs.values()].filter((job) =>
    matches(query, job.id, job.name, job.type, job.department),
  )
  const visibleApplicants = applicants.filter(
    (a) =>
      (!jobId || a.vacancyId === jobId) &&
      (!stage || a.stage === stage) &&
      matches(query, a.id, a.name, a.phone, a.email, a.notes, jobs.get(a.vacancyId)!.name),
  )
  return (
    <>
      <div className="page-head">
        <h1>Recruitment</h1>
        {canEdit && (
          <button className="primary" onClick={() => vacancyForm()}>
            <Plus /> Add vacancy
          </button>
        )}
      </div>
      <Overview
        items={[
          [BriefcaseBusiness, 'Open positions', remaining],
          [Users, 'Applicants', applicants.length],
          [UserRoundCheck, 'Hired', hired],
        ]}
      />
      <section className="panel camp-panel">
        <Tabs tabs={['Vacancies', 'Applicants']} current={tab} onChange={show} />
        {tab === 'Vacancies' ? (
          <>
            <Find label="Search vacancies" value={query} change={search} />
            <Rows
              key={query}
              items={visibleJobs}
              empty={vacancies.length ? 'No matching vacancies' : 'No vacancies yet'}
              hint={
                vacancies.length
                  ? 'Search by job title or department.'
                  : 'Add a vacancy to start reviewing applicants.'
              }
              render={(job) => {
                const available = job.open && job.hired < job.openings
                return (
                  <>
                    <div className="camp-title">
                      <span className="entry-icon tone lilac">
                        <BriefcaseBusiness size={19} />
                      </span>
                      <div>
                        <b>{job.name}</b>
                        <small>
                          {[job.type, job.department, job.id, branchName(school, job.branchId)]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                    </div>
                    <Capacity value={job.hired} total={job.openings} label="hired" />
                    <div>
                      {job.count ? (
                        <button className="text-btn" onClick={() => show('Applicants', job.id)}>
                          {job.count} applicant{job.count !== 1 ? 's' : ''}
                        </button>
                      ) : (
                        <small>No applicants</small>
                      )}
                    </div>
                    <div className="camp-actions">
                      {!canEdit ? (
                        <span className="camp-chip tone lilac">
                          {available ? 'Open' : job.open ? 'Filled' : 'Closed'}
                        </span>
                      ) : available ? (
                        <button className="secondary" onClick={() => application(job)}>
                          Add applicant
                        </button>
                      ) : (
                        <span className="camp-chip tone lilac">{job.open ? 'Filled' : 'Closed'}</span>
                      )}
                      {canEdit && manage(job, !!job.count, () => vacancyForm(job))}
                    </div>
                  </>
                )
              }}
            />
          </>
        ) : (
          <>
            <Find label="Search applicants" value={query} change={search}>
              <select
                aria-label="Filter by vacancy"
                value={jobId}
                onChange={(e) => filterJob(e.target.value)}
              >
                <option value="">All vacancies</option>
                {vacancies.map((v) => (
                  <option value={v.id} key={v.id}>
                    {v.name} · {v.id}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by stage"
                value={stage}
                onChange={(e) => filterStage(e.target.value)}
              >
                <option value="">All stages</option>
                {stages.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Find>
            <Rows
              key={jobId + query + stage}
              items={visibleApplicants}
              empty={applicants.length ? 'No matching applicants' : 'No applications yet'}
              hint={
                applicants.length
                  ? 'Try another vacancy, name or stage.'
                  : 'Choose Add applicant beside an open vacancy.'
              }
              render={(applicant) => {
                const job = jobs.get(applicant.vacancyId)!
                const hired = applicant.stage === 'Hired'
                const declined = applicant.stage === 'Declined'
                const teaching = job.type === 'Teaching'
                return (
                  <>
                    <div>
                      <b>{applicant.name}</b>
                      <small>{applicant.email}</small>
                      {applicant.phone && <small>{applicant.phone}</small>}
                    </div>
                    <div>
                      {job.name}
                      <small>
                        {job.type} · {job.id}
                      </small>
                    </div>
                    <div>
                      <span className={'camp-chip tone ' + (hired ? 'mint' : declined ? 'pink' : 'blue')}>
                        {applicant.stage}
                      </span>
                      <small>{time(applicant.updated)}</small>
                    </div>
                    <div className="camp-actions">
                      {hired || !canEdit ? (
                        <>
                          {applicant.teacherId &&
                            (!school.officeAccess || school.officeAccess.grants.includes('people')) && (
                              <button
                                className="text-btn"
                                onClick={() =>
                                  open({
                                    type: 'editor',
                                    kind: 'teachers',
                                    item: school.teachers.find((t) => t.id === applicant.teacherId)!,
                                  })
                                }
                              >
                                {applicant.teacherId}
                              </button>
                            )}
                          <button
                            className="secondary"
                            onClick={() =>
                              edit({
                                title: hired ? 'Hire details' : 'Application details',
                                fields: (
                                  <>
                                    <p>
                                      <b>{applicant.name}</b> · {applicant.email} {applicant.phone}
                                    </p>
                                    <p>
                                      {job.name} · {job.type} · {job.id}
                                    </p>
                                    <p>
                                      Applied {time(applicant.applied)}
                                      <br />
                                      {hired ? 'Hired' : 'Updated'} {time(applicant.updated)}
                                    </p>
                                    {applicant.notes && <p>{applicant.notes}</p>}
                                  </>
                                ),
                              })
                            }
                          >
                            Details
                          </button>
                        </>
                      ) : (
                        <>
                          {!declined && job.open && job.openings > job.hired && (
                            <button
                              className="text-btn"
                              onClick={() =>
                                edit({
                                  title: 'Hire applicant',
                                  path: 'applicants/' + applicant.id,
                                  method: 'PATCH',
                                  fields: (
                                    <>
                                      <p>
                                        Hire <b>{applicant.name}</b> for {job.name}?
                                      </p>
                                      <p>
                                        {teaching
                                          ? 'This creates a teacher profile for ' +
                                            applicant.email +
                                            '. Set a password and assign subjects in Teachers.'
                                          : 'This records a support staff hire in Recruitment. No sign-in account will be created.'}
                                      </p>
                                      <small>Hiring is final. Check the details before confirming.</small>
                                    </>
                                  ),
                                  values: () => ({ stage: 'Hired' }),
                                  message: teaching ? 'Teacher added' : 'Hire recorded',
                                  after: () => filterStage(''),
                                })
                              }
                            >
                              Hire
                            </button>
                          )}
                          <button className="secondary" onClick={() => application(job, applicant)}>
                            Review
                          </button>
                          <button
                            aria-label={'Delete application for ' + applicant.name}
                            className="icon-btn"
                            onClick={() =>
                              edit({
                                title: 'Delete application',
                                path: 'applicants/' + applicant.id,
                                method: 'DELETE',
                                message: 'Application deleted',
                                fields: (
                                  <p>
                                    Delete the application from <b>{applicant.name}</b> for {job.name}? This
                                    cannot be undone.
                                  </p>
                                ),
                              })
                            }
                          >
                            <Trash2 />
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )
              }}
            />
          </>
        )}
      </section>
      {dialog}
    </>
  )
}

export function Visitors({ school, write, navigate }: Actions) {
  const visitors = school.visitors || []
  const [query, search] = useState('')
  const [date, setDate] = useState('')
  const [tab, setTab] = useState('All visits')
  const { edit, dialog } = useEditor(write)
  const today = localDate(serverTime())
  const present = visitors.filter((v) => !v.departure).length
  const arrivals = visitors.filter((v) => localDate(v.arrival) === today).length
  const departures = visitors.filter((v) => v.departure && localDate(v.departure) === today).length
  const filtered = visitors.filter(
    (v) =>
      (tab === 'All visits' || (v.departure ? 'Checked out' : 'On campus') === tab) &&
      (!date || date === localDate(v.arrival)) &&
      matches(query, v.name, v.host, v.purpose, v.phone, v.badge, v.id),
  )
  function show(next: string) {
    setTab(next)
    search('')
    setDate('')
  }
  function visitorForm(visitor?: Visitor) {
    edit({
      title: visitor ? 'Edit visit' : 'Check in visitor',
      submit: visitor ? 'Save changes' : 'Check in',
      path: visitor ? 'visitors/' + visitor.id : 'visitors',
      method: visitor ? 'PATCH' : 'POST',
      message: visitor ? 'Visit updated' : 'Visitor checked in',
      fields: (
        <>
          <ContactFields person={visitor} />
          <label>
            Visiting
            <input
              name="host"
              required
              maxLength={120}
              defaultValue={visitor?.host}
              placeholder="Host or department"
            />
          </label>
          <label>
            Purpose
            <input
              name="purpose"
              required
              maxLength={250}
              defaultValue={visitor?.purpose}
              placeholder="e.g. Parent meeting"
            />
          </label>
          <label>
            Badge number <span className="muted">(optional)</span>
            <input name="badge" maxLength={32} defaultValue={visitor?.badge} />
            {!visitor && <small>The check-in time will be recorded automatically.</small>}
          </label>
        </>
      ),
      after: () => show('All visits'),
    })
  }
  return (
    <>
      <div className="page-head">
        <h1>Visitors</h1>
        {school.extras?.followups?.hosts && (
          <button className="secondary" onClick={() => openFollowups(navigate, 'Visitors')}>
            Pre-register visitors
          </button>
        )}
        <button className="primary" onClick={() => visitorForm()}>
          <LogIn />
          Check in visitor
        </button>
      </div>
      <Overview
        items={[
          [Users, 'On campus', present],
          [LogIn, 'Arrivals today', arrivals],
          [LogOut, 'Exits today', departures],
        ]}
      />
      <section className="panel camp-panel">
        <Tabs tabs={['All visits', 'On campus', 'Checked out']} current={tab} onChange={show} />
        <Find label="Search visitors, hosts or badges" value={query} change={search}>
          <label className="camp-date">
            Arrival date
            <input
              type="date"
              aria-label="Arrival date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          {date && (
            <button className="text-btn" onClick={() => setDate('')}>
              Clear
            </button>
          )}
        </Find>
        <Rows
          key={query + date + tab}
          items={filtered}
          empty={visitors.length ? 'No matching visits' : 'No visits yet'}
          hint={visitors.length ? 'Try another date or search term.' : 'Check in a visitor to start the log.'}
          render={(visitor) => (
            <>
              <div>
                <b>{visitor.name}</b>
                <small>
                  {visitor.id}
                  {visitor.badge && ' · Badge ' + visitor.badge}
                </small>
                {visitor.phone && <small>{visitor.phone}</small>}
              </div>
              <div>
                Visiting {visitor.host}
                <small>{visitor.purpose}</small>
              </div>
              <div>
                <small>In · {time(visitor.arrival)}</small>
                {visitor.departure && <small>Out · {time(visitor.departure)}</small>}
              </div>
              <div className="camp-actions">
                {visitor.departure ? (
                  <span className="camp-chip tone lilac">
                    <Check size={14} />
                    Checked out
                  </span>
                ) : (
                  <>
                    <button
                      className="secondary"
                      onClick={() =>
                        edit({
                          title: 'Check out visitor',
                          submit: 'Check out',
                          path: 'visitors/' + visitor.id,
                          method: 'PATCH',
                          values: () => ({ checkOut: true }),
                          message: 'Visitor checked out',
                          fields: (
                            <p>
                              Check out <b>{visitor.name}</b>
                              {visitor.badge ? ' and return badge ' + visitor.badge : ''}?
                            </p>
                          ),
                        })
                      }
                    >
                      Check out
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={'Edit visit for ' + visitor.name}
                      onClick={() => visitorForm(visitor)}
                    >
                      <Pencil />
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        />
      </section>
      {dialog}
    </>
  )
}
