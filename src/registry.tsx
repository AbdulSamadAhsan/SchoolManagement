import { useState } from 'react'
import { ArrowRight, GraduationCap, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { serverTime, compare, type Actions, type Entry } from './model'
import { displayDate } from './billing'
import { SubmitForm } from './forms'
import { Empty, Modal, Selection } from './ui'
import type { SiteSettings } from './registry-site'
export { PublicSite, SiteEditor } from './registry-site'
import './registry.css'

const types = {
  transfer: 'Change class',
  outgoing: 'Transfer out',
  withdraw: 'Withdraw',
  graduate: 'Graduate',
  rejoin: 'Re-enroll',
}
const history = {
  transfer: 'Changed class',
  outgoing: 'Transferred out',
  withdraw: 'Withdrawn',
  graduate: 'Graduated',
  rejoin: 'Re-enrolled',
}
type Kind = keyof typeof types
interface Movement {
  id: string
  studentId: string
  kind: Kind
  date: string
  sessionName: string
  previousClass: string | null
  nextClass: string | null
  destination: string
  reason: string
}
interface Branch extends Entry {
  head: string
  phone: string
  address: string
  classIds: string[]
  teacherIds: string[]
  revision: number
}
interface Graduate extends Entry {
  year: number
  studentId: string | null
  className: string
  email: string | null
  phone: string
  occupation: string
  notes: string
  revision: number
}
export interface RegistryState {
  registry?: {
    site: SiteSettings
    movements: Movement[]
    branches: Branch[]
    alumni: Graduate[]
    inactive: string[]
  }
}
const today = () => new Date(serverTime()).toISOString().slice(0, 10)
const year = () => Number(today().slice(0, 4))
const match = (query: string, ...values: (string | number | null | undefined)[]) =>
  values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
function Filter({
  query,
  setQuery,
  label,
}: {
  query: string
  setQuery: (value: string) => void
  label: string
}) {
  return (
    <label className="filter-search">
      <Search size={16} />
      <input
        type="search"
        value={query}
        aria-label={label}
        placeholder={label + '…'}
        onChange={(e) => setQuery(e.target.value)}
      />
    </label>
  )
}

type EditProps = Actions & { close: () => void }
function Move({ school, write, close, start, studentId }: EditProps & { start: Kind; studentId?: string }) {
  const [selected, setSelected] = useState(studentId || '')
  const [kind, setKind] = useState<Kind>(start)
  const [confirmed, setConfirmed] = useState(false)
  const reg = school.registry!
  const entries = school.students
    .filter((s) => reg.inactive.includes(s.id) === (kind === 'rejoin'))
    .sort(compare)
  const student = entries.find((s) => s.id === selected)
  const previous = reg.movements.find((m) => m.studentId === student?.id)
  const previousClass = school.classes.find((c) => c.id === student?.classId)
  const sessions = school.academicSessions || []
  const needsClass = kind === 'transfer' || kind === 'rejoin'
  const groups = school.classes.filter((c) => c.id !== student?.classId).sort(compare)
  return (
    <Modal title="Change enrollment" close={close}>
      <SubmitForm
        close={close}
        disabled={!student || (!needsClass && !confirmed)}
        danger={kind === 'withdraw' || kind === 'outgoing'}
        submit={kind === 'transfer' ? 'Transfer student' : types[kind] + ' student'}
        onSave={async (form) => {
          await write(
            'transfers',
            {
              kind,
              ...Object.fromEntries(form),
              studentId: student!.id,
              expectedClassId: student!.classId,
              previousId: previous?.id || null,
            },
            'POST',
            'Enrollment updated',
          )
          close()
        }}
      >
        <label>
          Action
          <select
            value={kind}
            onChange={(e) => {
              const target = e.target.value as Kind
              if ((target === 'rejoin') !== (kind === 'rejoin')) setSelected('')
              setConfirmed(false)
              setKind(target)
            }}
          >
            {Object.entries(types).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Student
          <select
            value={student?.id || ''}
            required
            onChange={(e) => {
              setSelected(e.target.value)
              setConfirmed(false)
            }}
          >
            <option value="">{entries.length ? 'Choose student' : 'No eligible students'}</option>
            {entries.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name} · {s.id}
              </option>
            ))}
          </select>
          {student && (
            <small>
              {kind === 'rejoin'
                ? 'Inactive student'
                : 'Current class · ' + (previousClass?.name || 'Unassigned')}
            </small>
          )}
        </label>
        {needsClass && (
          <label>
            Destination class
            <select name="classId" required defaultValue="" key={student?.id}>
              <option value="">{groups.length ? 'Choose class' : 'No other classes'}</option>
              {groups.map((c) => {
                const branch = reg.branches.find((b) => b.classIds.includes(c.id))
                return (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {branch ? ' · ' + branch.name : ''}
                  </option>
                )
              })}
            </select>
          </label>
        )}
        {kind === 'outgoing' && (
          <label>
            Destination school
            <input name="destination" maxLength={120} required />
          </label>
        )}
        <div className="reg-fields">
          <label>
            Academic session
            <select name="sessionId" defaultValue={sessions.find((s) => s.active)?.id} required>
              {sessions.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Record date
            <input
              name="date"
              type="date"
              required
              max={today()}
              min={previous?.date}
              defaultValue={today()}
            />
          </label>
        </div>
        <label>
          Reason or notes
          <input name="reason" maxLength={350} />
        </label>
        {!needsClass ? (
          <label className="reg-consent">
            <input
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              type="checkbox"
              required
            />
            I understand this immediately removes the student from class, transport and hostel rosters and
            disables student sign-in. Academic history and existing fees remain.
            {kind === 'graduate' ? ' An alumni record will be added.' : ''}
          </label>
        ) : (
          <p className="hint">
            The class roster updates immediately. Existing attendance, marks and fees are preserved.
            {kind === 'rejoin' ? ' This restores access with the existing sign-in details.' : ''}
          </p>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Transfers(props: Actions) {
  const { school } = props
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [start, setStart] = useState<{ kind: Kind; studentId?: string }>()
  const reg = school.registry!
  const names = new Map(school.students.map((s) => [s.id, s.name]))
  const visible = reg.movements.filter(
    (m) =>
      (!filter || m.kind === filter) &&
      match(
        query,
        names.get(m.studentId),
        m.studentId,
        m.sessionName,
        m.destination,
        m.previousClass,
        m.nextClass,
      ),
  )
  return (
    <>
      <div className="page-head reg-heading">
        <div>
          <h1>Transfers &amp; withdrawals</h1>
          <small>
            {school.students.length - reg.inactive.length} active · {reg.inactive.length} inactive
          </small>
        </div>
        <button className="primary" onClick={() => setStart({ kind: 'transfer' })}>
          <Plus />
          Change enrollment
        </button>
      </div>
      <section className="panel reg-log">
        <div className="panel-head">
          <h2>Enrollment history</h2>
          {!!reg.inactive.length && (
            <button className="text-btn" onClick={() => setStart({ kind: 'rejoin' })}>
              Re-enroll student
            </button>
          )}
        </div>
        <div className="toolbar">
          <Filter query={query} setQuery={setQuery} label="Find a student or class" />
          <select aria-label="Filter by change" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All changes</option>
            {Object.entries(history).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {visible.map((m) => {
          const inactive =
            reg.inactive.includes(m.studentId) &&
            reg.movements.find((entry) => entry.studentId === m.studentId)?.id === m.id
          return (
            <article className="reg-row" key={m.id}>
              <div>
                <b>{names.get(m.studentId)}</b>
                <small>
                  {m.studentId} · {m.sessionName}
                </small>
              </div>
              <div>
                <strong>{history[m.kind]}</strong>
                <small>{[m.previousClass, m.nextClass || m.destination].filter(Boolean).join(' → ')}</small>
                {m.reason && <small>{m.reason}</small>}
              </div>
              <div>
                {displayDate(m.date)}
                {inactive && (
                  <button
                    className="text-btn"
                    onClick={() => setStart({ kind: 'rejoin', studentId: m.studentId })}
                  >
                    Re-enroll <ArrowRight size={14} />
                  </button>
                )}
              </div>
            </article>
          )
        })}
        {!visible.length && (
          <Empty
            title={reg.movements.length ? 'No matching changes' : 'No enrollment changes yet'}
            hint="Transfers, withdrawals, graduations and re-enrollments appear here."
          />
        )}
      </section>
      {start && (
        <Move {...props} close={() => setStart(undefined)} start={start.kind} studentId={start.studentId} />
      )}
    </>
  )
}

function AlumniForm({ record, write, close }: EditProps & { record?: Graduate }) {
  return (
    <Modal title={record ? 'Edit alumni record' : 'Add alumni record'} close={close} wide>
      <SubmitForm
        submit={record ? 'Save changes' : 'Add alumni record'}
        close={close}
        onSave={async (form) => {
          const input = {
            ...Object.fromEntries(form),
            year: Number(form.get('year')),
            revision: record?.revision,
          }
          await write(
            'alumni' + (record ? '/' + record.id : ''),
            input,
            record ? 'PATCH' : 'POST',
            'Alumni record saved',
          )
          close()
        }}
      >
        <small>
          {record?.studentId
            ? 'Contact details here are separate from the student profile.'
            : 'Use this form for former students outside the current directory.'}
        </small>
        <div className="reg-fields">
          <label>
            Full name
            <input name="name" maxLength={120} required defaultValue={record?.name} />
          </label>
          <label>
            Graduation year
            <input
              type="number"
              name="year"
              min={1800}
              max={year()}
              defaultValue={record?.year || year()}
              readOnly={!!record?.studentId}
              required
            />
          </label>
          <label>
            Final class
            <input name="className" maxLength={120} defaultValue={record?.className} />
          </label>
          <label>
            Occupation
            <input name="occupation" maxLength={120} defaultValue={record?.occupation} />
          </label>
          <label>
            Email
            <input name="email" type="email" maxLength={254} defaultValue={record?.email || ''} />
          </label>
          <label>
            Phone
            <input name="phone" type="tel" maxLength={40} defaultValue={record?.phone} />
          </label>
        </div>
        <label>
          Notes
          <input name="notes" maxLength={400} defaultValue={record?.notes} />
        </label>
      </SubmitForm>
    </Modal>
  )
}

export function Alumni(props: Actions) {
  const { school, write } = props
  const [dialog, setDialog] = useState<{ mode: 'graduate' | 'edit' | 'remove'; record?: Graduate }>()
  const close = () => setDialog(undefined)
  const [query, setQuery] = useState('')
  const [cohort, choose] = useState('')
  const alumni = school.registry!.alumni
  const years = [...new Set(alumni.map((a) => a.year))]
  const visible = alumni.filter(
    (a) =>
      (!cohort || String(a.year) === cohort) &&
      match(query, a.name, a.id, a.studentId, a.className, a.phone, a.occupation, a.email),
  )
  const selected = dialog?.record
  return (
    <>
      <div className="page-head reg-heading">
        <h1>Alumni</h1>
        <div className="reg-buttons">
          <button className="secondary" onClick={() => setDialog({ mode: 'edit' })}>
            <Plus />
            Add alumni record
          </button>
          <button className="primary" onClick={() => setDialog({ mode: 'graduate' })}>
            <GraduationCap />
            Graduate student
          </button>
        </div>
      </div>
      <section className="panel reg-log">
        <div className="toolbar">
          <Filter label="Search alumni" query={query} setQuery={setQuery} />
          <select value={cohort} onChange={(e) => choose(e.target.value)} aria-label="Filter graduation year">
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </div>
        {visible.map((a) => (
          <article className="reg-row" key={a.id}>
            <div>
              <b>{a.name}</b>
              <small>
                Class of {a.year} · {a.studentId || a.id}
              </small>
              {a.className && <small>{a.className}</small>}
            </div>
            <div>
              <strong>{a.occupation || 'Contact'}</strong>
              <small>{a.email || 'No email'}</small>
              <small>{a.phone}</small>
            </div>
            <div className="reg-buttons">
              <button className="text-btn" onClick={() => setDialog({ mode: 'edit', record: a })}>
                <Pencil size={15} />
                Edit
              </button>
              {!a.studentId && (
                <button
                  className="icon-btn danger"
                  aria-label={'Remove ' + a.name}
                  onClick={() => setDialog({ mode: 'remove', record: a })}
                >
                  <Trash2 />
                </button>
              )}
            </div>
          </article>
        ))}
        {!visible.length && (
          <Empty
            title={alumni.length ? 'No matching alumni' : 'No alumni yet'}
            hint="Graduate a current student or add a former student."
          />
        )}
      </section>
      {dialog?.mode === 'graduate' && <Move {...props} close={close} start="graduate" />}
      {dialog?.mode === 'edit' && <AlumniForm {...props} close={close} record={selected} />}
      {dialog?.mode === 'remove' && selected && (
        <Modal close={close} title="Remove alumni record">
          <SubmitForm
            submit="Remove record"
            close={close}
            danger
            onSave={async () => {
              await write(
                'alumni/' + selected.id,
                { revision: selected.revision },
                'DELETE',
                'Alumni record removed',
              )
              close()
            }}
          >
            <p>
              Remove the alumni record for <b>{selected.name}</b>? This cannot be undone.
            </p>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

function BranchForm({ school, write, close, branch }: EditProps & { branch?: Branch }) {
  const [classes, setClasses] = useState(branch?.classIds || [])
  const [staff, setStaff] = useState(branch?.teacherIds || [])
  const others = school.registry!.branches.filter((b) => b.id !== branch?.id)
  const eligibleClasses = school.classes
    .filter((c) => !others.some((b) => b.classIds.includes(c.id)))
    .sort(compare)
  const eligibleTeachers = school.teachers
    .filter((t) => !others.some((b) => b.teacherIds.includes(t.id)))
    .sort(compare)
  const count = school.students.filter((s) => s.classId && classes.includes(s.classId)).length
  return (
    <Modal title={branch ? 'Edit branch' : 'Add branch'} close={close} wide>
      <SubmitForm
        submit={branch ? 'Save changes' : 'Add branch'}
        close={close}
        onSave={async (form) => {
          await write(
            'branches' + (branch ? '/' + branch.id : ''),
            { ...Object.fromEntries(form), revision: branch?.revision, classIds: classes, teacherIds: staff },
            branch ? 'PATCH' : 'POST',
            'Branch saved',
          )
          close()
        }}
      >
        <div className="reg-fields">
          <label>
            Branch name
            <input name="name" maxLength={120} defaultValue={branch?.name} required data-focus />
          </label>
          <label>
            Head of branch
            <input name="head" maxLength={120} defaultValue={branch?.head} />
          </label>
          <label>
            Address
            <input name="address" maxLength={250} defaultValue={branch?.address} />
          </label>
          <label>
            Phone
            <input name="phone" maxLength={40} type="tel" defaultValue={branch?.phone} />
          </label>
        </div>
        <p className="hint">
          Students follow their class. Each class and teacher can belong to one branch. Release existing
          assignments at another branch to move them here.
        </p>
        {!!eligibleClasses.length ? (
          <Selection
            title="Classes"
            kind="classes"
            items={eligibleClasses}
            selected={classes}
            setSelected={setClasses}
          />
        ) : (
          <small>No classes available.</small>
        )}
        <small>{count} students in the selected classes</small>
        {!!eligibleTeachers.length ? (
          <Selection
            title="Teachers"
            kind="teachers"
            items={eligibleTeachers}
            selected={staff}
            setSelected={setStaff}
          />
        ) : (
          <small>No teachers available.</small>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Branches(props: Actions) {
  const { school, write } = props
  const [dialog, setDialog] = useState<{
    mode: 'edit' | 'remove' | 'transfer'
    branch?: Branch
    studentId?: string
  }>()
  const [current, choose] = useState('')
  const [query, setQuery] = useState('')
  const [view, select] = useState('students')
  const close = () => setDialog(undefined)
  const reg = school.registry!
  const selected = dialog?.branch
  const active = reg.branches.find((b) => b.id === current) || reg.branches[0]
  const members = (b: Branch) => school.students.filter((s) => s.classId && b.classIds.includes(s.classId))
  const staff = active && school.teachers.filter((t) => active.teacherIds.includes(t.id))
  const students = active && members(active)
  const groups = active && school.classes.filter((c) => active.classIds.includes(c.id))
  const records = active
    ? (view === 'students' ? students : view === 'teachers' ? staff : groups)
        .filter((r) => match(query, r.name, r.id))
        .sort(compare)
    : []
  return (
    <>
      <div className="page-head reg-heading">
        <h1>Branches</h1>
        <button className="primary" onClick={() => setDialog({ mode: 'edit' })}>
          <Plus />
          Add branch
        </button>
      </div>
      {active ? (
        <>
          <div className="reg-grid">
            {reg.branches.map((b) => (
              <button
                className="panel"
                aria-pressed={active.id === b.id}
                key={b.id}
                onClick={() => {
                  choose(b.id)
                  setQuery('')
                }}
              >
                <b>{b.name}</b>
                <small>
                  {b.classIds.length} classes · {b.teacherIds.length} teachers · {members(b).length} students
                </small>
              </button>
            ))}
          </div>
          <section className="panel reg-log">
            <div className="reg-box reg-bar">
              <div>
                <h2>{active.name}</h2>
                <small>
                  {[active.head, active.phone, active.address].filter(Boolean).join(' · ') || active.id}
                </small>
              </div>
              <div className="reg-buttons">
                <button className="text-btn" onClick={() => props.navigate('access')}>
                  Staff access
                </button>
                <button className="text-btn" onClick={() => setDialog({ mode: 'edit', branch: active })}>
                  <Pencil size={16} />
                  Edit branch
                </button>
                {!groups.length && !staff.length && (
                  <button
                    className="icon-btn danger"
                    aria-label="Delete branch"
                    onClick={() => setDialog({ mode: 'remove', branch: active })}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            </div>
            <div className="toolbar">
              <Filter label="Search roster" query={query} setQuery={setQuery} />
              <select
                aria-label="Branch roster"
                value={view}
                onChange={(e) => {
                  select(e.target.value)
                  setQuery('')
                }}
              >
                <option value="students">Students ({students.length})</option>
                <option value="teachers">Teachers ({staff.length})</option>
                <option value="classes">Classes ({groups.length})</option>
              </select>
            </div>
            {records.map((r) => (
              <article key={r.id} className="reg-row">
                <div>
                  <b>{r.name}</b>
                  <small>{r.id}</small>
                </div>
                <div>
                  {'classId' in r
                    ? groups.find((c) => c.id === r.classId)?.name
                    : 'subjectIds' in r
                      ? r.subjectIds.length + ' subjects'
                      : students.filter((s) => s.classId === r.id).length + ' students'}
                </div>
                {'classId' in r && (
                  <button
                    className="text-btn"
                    onClick={() => setDialog({ mode: 'transfer', studentId: r.id })}
                  >
                    Change class <ArrowRight size={14} />
                  </button>
                )}
              </article>
            ))}
            {!records.length && (
              <Empty
                title={'No ' + view + ' found'}
                hint={query ? 'Try a different search.' : 'Edit the branch to allocate classes and teachers.'}
              />
            )}
          </section>
        </>
      ) : (
        <div className="panel">
          <Empty
            title="No branches yet"
            hint="Add a school location and assign classes and teachers to build its roster."
          />
        </div>
      )}
      {dialog?.mode === 'edit' && <BranchForm {...props} branch={selected} close={close} />}
      {dialog?.mode === 'transfer' && (
        <Move {...props} start="transfer" studentId={dialog.studentId} close={close} />
      )}
      {dialog?.mode === 'remove' && selected && (
        <Modal title="Delete branch" close={close}>
          <SubmitForm
            close={close}
            danger
            submit="Delete branch"
            onSave={async () => {
              await write(
                'branches/' + selected.id,
                { revision: selected.revision },
                'DELETE',
                'Branch removed',
              )
              close()
            }}
          >
            <p>
              Delete the empty branch <b>{selected.name}</b>? This cannot be undone.
            </p>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}
