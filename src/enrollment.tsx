import { DocumentReview, type AdmissionDocument } from './intake'
import { useState, type ReactNode } from 'react'
import { ArrowRight, ArrowUpRight, Ellipsis, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { compare, serverTime, type Actions, type School } from './model'
import { SubmitForm } from './forms'
import { displayDate } from './billing'
import { Empty, Modal, Popup, Selection } from './ui'
import './enrollment.css'

const statuses = { pending: 'Pending', enrolled: 'Enrolled', declined: 'Declined' }
interface Applicant {
  id: string
  receipt: string | null
  documents?: AdmissionDocument[]
  guardianEmail: string | null
  sessionId: string
  classId: string | null
  name: string
  birthDate: string | null
  guardian: string
  phone: string
  email: string | null
  notes: string
  appliedAt: string
  status: keyof typeof statuses
  decisionNote: string | null
  decidedAt: string | null
  studentId: string | null
  revision: number
}
interface Promotion {
  id: string
  studentId: string
  sessionId: string
  fromClassId: string
  fromClassName: string
  toClassId: string
  toClassName: string
  promotedAt: string
}
export interface EnrollmentState {
  admissions?: Applicant[]
  promotions?: Promotion[]
}
type DialogProps = Actions & { close: () => void }
const sessionName = (school: School, id: string) => school.academicSessions?.find((s) => s.id === id)?.name
const activeSession = (school: School) => school.academicSessions?.find((s) => s.active)?.id
const className = (school: School, id: string | null) =>
  school.classes.find((c) => c.id === id)?.name || 'Unassigned'
const displayTime = (time: string) =>
  new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function SessionOptions({ school }: { school: School }) {
  return school.academicSessions?.map((s) => (
    <option value={s.id} key={s.id}>
      {s.name}
      {s.active ? ' · Active' : ''}
    </option>
  ))
}
function ClassOptions({ school, exclude }: { school: School; exclude?: string }) {
  return school.classes
    .filter((c) => c.id !== exclude)
    .sort(compare)
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))
}
function Filters({
  school,
  query,
  setQuery,
  session,
  setSession,
  label,
  children,
}: {
  school: School
  query: string
  setQuery: (value: string) => void
  session: string
  setSession: (value: string) => void
  label: string
  children?: ReactNode
}) {
  return (
    <div className="toolbar enrollment-tools">
      <label className="filter-search">
        <Search size={17} />
        <input
          type="search"
          aria-label={label}
          placeholder={label + '…'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <select aria-label="Filter by session" value={session} onChange={(e) => setSession(e.target.value)}>
        <option value="">All sessions</option>
        <SessionOptions school={school} />
      </select>
      {children}
    </div>
  )
}

function ApplicationForm({
  school,
  write,
  close,
  applicant,
  session,
}: DialogProps & { applicant?: Applicant; session: string }) {
  const title = applicant ? 'Edit application' : 'Add application'
  return (
    <Modal title={title} close={close} wide>
      <SubmitForm
        close={close}
        submit={applicant ? 'Save changes' : title}
        onSave={async (data) => {
          const values = Object.fromEntries(data)
          if (applicant) {
            await write(
              'admissions/' + applicant.id,
              { ...values, action: 'update', revision: applicant.revision },
              'PATCH',
              'Application updated',
            )
          } else {
            await write('admissions', values, 'POST', 'Application added')
          }
          close()
        }}
      >
        <div className="enrollment-fields">
          <label>
            Student name
            <input
              name="name"
              defaultValue={applicant?.name}
              placeholder="Full name"
              data-focus
              required
              maxLength={120}
            />
          </label>
          <label>
            Date of birth <span className="muted">(optional)</span>
            <input
              name="birthDate"
              type="date"
              max={new Date(serverTime()).toISOString().slice(0, 10)}
              defaultValue={applicant?.birthDate || ''}
            />
          </label>
          <label>
            Academic session
            <select
              name="sessionId"
              defaultValue={applicant?.sessionId || session || activeSession(school)}
              required
            >
              <SessionOptions school={school} />
            </select>
          </label>
          <label>
            Requested class
            <select
              name="classId"
              required={!!school.officeAccess?.branch}
              defaultValue={applicant?.classId || ''}
            >
              <option value="">{school.officeAccess?.branch ? 'Select class' : 'Unassigned'}</option>
              <ClassOptions school={school} />
            </select>
          </label>
          <label>
            Guardian <span className="muted">(optional)</span>
            <input
              name="guardian"
              defaultValue={applicant?.guardian}
              placeholder="Parent or guardian name"
              maxLength={120}
            />
          </label>
          <label>
            Contact number
            <input
              type="tel"
              name="phone"
              required
              maxLength={30}
              defaultValue={applicant?.phone}
              placeholder="Phone number"
            />
          </label>
        </div>
        <label>
          Student email <span className="muted">(optional)</span>
          <input
            name="email"
            type="email"
            maxLength={254}
            defaultValue={applicant?.email || ''}
            placeholder="student@example.com"
          />
          <small>Enter a unique student address to enable sign-in at enrollment.</small>
        </label>
        <label>
          Notes <span className="muted">(optional)</span>
          <input
            name="notes"
            maxLength={350}
            defaultValue={applicant?.notes}
            placeholder="Prior school, documents or other details"
          />
        </label>
      </SubmitForm>
    </Modal>
  )
}

function ApplicationReview({
  school,
  write,
  close,
  open,
  applicant,
}: DialogProps & { applicant: Applicant }) {
  const a = school.admissions?.find((row) => row.id === applicant.id) || applicant
  const planning = school.extras?.enrollplus?.applications.find((item: { id: string }) => a.id === item.id)
  const pending = a.status === 'pending'
  const unverified = a.documents?.some((doc) => doc.status !== 'verified')
  const [decision, setDecision] = useState(a.status === 'declined' ? 'reopen' : '')
  const student =
    (!school.officeAccess || school.officeAccess.grants.includes('people')) &&
    school.students.find((s) => s.id === a.studentId)
  const decide = !school.officeAccess || school.officeAccess.grants.includes('enroll')
  const verify = !school.officeAccess || school.officeAccess.grants.includes('documents')
  const details = (
    <div className="enrollment-details">
      <h3>{a.name}</h3>
      <small>
        {a.id} · Applied {displayTime(a.appliedAt)} · {sessionName(school, a.sessionId)}
      </small>
      <dl>
        {planning?.offer && (
          <>
            <dt>Place</dt>
            <dd>
              {planning.offer.stage} {planning.offer.position || planning.offer.expires}
            </dd>
          </>
        )}
        {planning?.fee && (
          <>
            <dt>Application fee</dt>
            <dd>
              {planning.fee.currency} {(planning.fee.amountMinor / 100).toFixed(2)} · {planning.fee.status}
            </dd>
          </>
        )}
        {a.receipt && (
          <>
            <dt>Online reference</dt>
            <dd>{a.receipt}</dd>
          </>
        )}
        {a.guardianEmail && (
          <>
            <dt>Guardian email</dt>
            <dd>{a.guardianEmail}</dd>
          </>
        )}
        <dt>{a.studentId ? 'Class at entry' : 'Requested class'}</dt>
        <dd>{className(school, a.classId)}</dd>
        {a.birthDate && (
          <>
            <dt>Date of birth</dt>
            <dd>{displayDate(a.birthDate)}</dd>
          </>
        )}
        {a.guardian && (
          <>
            <dt>Guardian</dt>
            <dd>{a.guardian}</dd>
          </>
        )}
        <dt>Contact</dt>
        <dd>{a.phone}</dd>
        {a.email && (
          <>
            <dt>Student email</dt>
            <dd>{a.email}</dd>
          </>
        )}
        {a.notes && (
          <>
            <dt>Notes</dt>
            <dd>{a.notes}</dd>
          </>
        )}
        {a.decidedAt && (
          <>
            <dt>{statuses[a.status]}</dt>
            <dd>{displayTime(a.decidedAt)}</dd>
          </>
        )}
        {a.decisionNote && (
          <>
            <dt>Reason</dt>
            <dd>{a.decisionNote}</dd>
          </>
        )}
      </dl>
      {!!a.documents?.length &&
        (verify ? (
          <DocumentReview documents={a.documents} write={write} pending={pending} />
        ) : (
          a.documents.map((doc) => (
            <p key={doc.id}>
              {doc.category} · {doc.status}
            </p>
          ))
        ))}
    </div>
  )
  const submit =
    decision === 'decline'
      ? 'Decline application'
      : decision === 'enroll'
        ? 'Enroll student'
        : decision === 'reopen'
          ? 'Reopen application'
          : 'Save decision'
  return (
    <Modal title={pending ? 'Review application' : 'Application details'} close={close}>
      {student ? (
        <>
          <div className="form-body">{details}</div>
          <div className="modal-actions">
            <button
              className="primary"
              onClick={() => {
                close()
                open({ type: 'details', kind: 'students', item: student })
              }}
            >
              View student · {student.id} <ArrowRight size={16} />
            </button>
          </div>
        </>
      ) : !decide || a.studentId ? (
        <>
          <div className="form-body">{details}</div>
          <div className="modal-actions">
            <button className="secondary" onClick={close}>
              Close
            </button>
          </div>
        </>
      ) : (
        <SubmitForm
          close={close}
          submit={submit}
          disabled={!decision || (decision === 'enroll' && unverified)}
          danger={decision === 'decline'}
          onSave={async (data) => {
            await write(
              'admissions/' + a.id,
              { ...Object.fromEntries(data), revision: a.revision, action: decision },
              'PATCH',
              decision === 'enroll'
                ? 'Student enrolled'
                : decision === 'decline'
                  ? 'Application declined'
                  : 'Application reopened',
            )
            close()
          }}
        >
          {details}
          {pending && (
            <label>
              Decision
              <select required data-focus value={decision} onChange={(e) => setDecision(e.target.value)}>
                <option value="">Choose a decision</option>
                <option value="enroll" disabled={unverified}>
                  Accept and enroll
                </option>
                <option value="decline">Decline</option>
              </select>
            </label>
          )}
          {decision === 'decline' && (
            <label>
              Reason
              <input name="decisionNote" maxLength={350} required placeholder="Reason for declining" />
            </label>
          )}
          {decision === 'reopen' && (
            <p>Reopening clears the decision and sends this application back for review.</p>
          )}
          {decision === 'enroll' && (
            <>
              <label>
                Class
                <select
                  name="classId"
                  required={!!school.officeAccess?.branch}
                  defaultValue={a.classId || ''}
                >
                  <option value="">{school.officeAccess?.branch ? 'Select class' : 'Unassigned'}</option>
                  <ClassOptions school={school} />
                </select>
                <small>This will immediately add {a.name} to Students and close the application.</small>
              </label>
              {a.email ? (
                <label>
                  Password <span className="muted">(optional)</span>
                  <input
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    placeholder="Password"
                    pattern="[^\s]{6,128}"
                    maxLength={128}
                  />
                  <small>Use the school password policy. The default is six characters without spaces.</small>
                </label>
              ) : (
                <small>You can add sign-in details later in Students.</small>
              )}
            </>
          )}
        </SubmitForm>
      )}
    </Modal>
  )
}

type ApplicationDialog = { kind: 'add' } | { kind: 'edit' | 'review' | 'remove'; applicant: Applicant }
export function Admissions(actions: Actions) {
  const { school, write } = actions
  const [dialog, setDialog] = useState<ApplicationDialog | null>(null)
  const [query, setQuery] = useState('')
  const [session, setSession] = useState('')
  const [status, setStatus] = useState('')
  if (school.user.role !== 'admin') return null
  const close = () => setDialog(null)
  const entries = (school.admissions || []).filter((a) => !session || a.sessionId === session)
  const visible = entries.filter(
    (a) =>
      (!status || a.status === status) &&
      [
        a.name,
        a.id,
        a.email,
        a.guardian,
        a.phone,
        a.studentId,
        a.receipt,
        a.guardianEmail,
        className(school, a.classId),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const pending = entries.filter((a) => a.status === 'pending').length
  const canEdit = !school.officeAccess || school.officeAccess.grants.includes('admissions')
  const enrolled = entries.filter((a) => a.status === 'enrolled').length
  return (
    <>
      <div className="page-head enrollment-heading">
        <div>
          <h1>Admissions</h1>
          <small>
            {pending} pending · {enrolled} enrolled · {entries.length - pending - enrolled} declined
          </small>
        </div>
        {school.extras?.enrollplus && (
          <button className="secondary" onClick={() => actions.navigate('enrollplus')}>
            Enrollment planning
          </button>
        )}
        {canEdit && (
          <button className="primary" onClick={() => setDialog({ kind: 'add' })}>
            <Plus size={18} />
            Add application
          </button>
        )}
      </div>
      <section className="panel enrollment-panel">
        <Filters
          school={school}
          label="Search applications"
          query={query}
          setQuery={setQuery}
          session={session}
          setSession={setSession}
        >
          <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Filters>
        {visible.map((a) => (
          <article className="admission-row" key={a.id}>
            <div>
              <b>{a.name}</b>
              <small>
                {a.id} · {displayTime(a.appliedAt)}
              </small>
              {a.receipt && <small>Online · {a.receipt}</small>}
              {!!a.documents?.length && (
                <small>
                  Documents verified · {a.documents.filter((d) => d.status === 'verified').length}/
                  {a.documents.length}
                </small>
              )}
            </div>
            <div>
              <span>{className(school, a.classId)}</span>
              <small>{sessionName(school, a.sessionId)}</small>
            </div>
            <span
              className={
                'admission-status tone ' +
                (a.status === 'pending' ? 'yellow' : a.status === 'enrolled' ? 'mint' : 'pink')
              }
            >
              {statuses[a.status]}
            </span>
            <div className="admission-actions">
              <button className="text-btn" onClick={() => setDialog({ kind: 'review', applicant: a })}>
                {a.status === 'pending' ? 'Review' : 'Details'} <ArrowRight size={15} />
              </button>
              {canEdit && a.status === 'pending' && (
                <Popup label={'Actions for ' + a.name} trigger={<Ellipsis />}>
                  <button onClick={() => setDialog({ kind: 'edit', applicant: a })}>
                    <Pencil />
                    Edit application
                  </button>
                  <button className="danger" onClick={() => setDialog({ kind: 'remove', applicant: a })}>
                    <Trash2 />
                    Delete application
                  </button>
                </Popup>
              )}
            </div>
          </article>
        ))}
        {!visible.length &&
          (school.admissions?.length ? (
            <Empty title="No matching applications" hint="Try another search or filter." />
          ) : (
            <Empty
              title="No applications yet"
              hint="Add an application to review a student for enrollment."
            />
          ))}
      </section>
      {(dialog?.kind === 'edit' || dialog?.kind === 'add') && (
        <ApplicationForm
          {...actions}
          close={close}
          session={session}
          applicant={dialog.kind === 'edit' ? dialog.applicant : undefined}
        />
      )}
      {dialog?.kind === 'review' && (
        <ApplicationReview {...actions} close={close} applicant={dialog.applicant} />
      )}
      {dialog?.kind === 'remove' && (
        <Modal title="Delete application" close={close}>
          <SubmitForm
            submit="Delete application"
            disabled={!!dialog.applicant.documents?.length}
            danger
            close={close}
            onSave={async () => {
              await write(
                'admissions/' + dialog.applicant.id,
                { revision: dialog.applicant.revision },
                'DELETE',
                'Application deleted',
              )
              close()
            }}
          >
            <p>
              {dialog.applicant.documents?.length ? (
                'Open Review and remove all documents before deleting this application.'
              ) : (
                <>
                  Delete the pending application for <b>{dialog.applicant.name}</b>? This cannot be undone.
                </>
              )}
            </p>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

function Promote({ school, write, session, close }: DialogProps & { session: string }) {
  const [sessionId, setSession] = useState(session || activeSession(school) || '')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [review, setReview] = useState(false)
  const promoted = new Set(
    school.promotions?.filter((p) => p.sessionId === sessionId).map((p) => p.studentId),
  )
  const roster = school.students.filter((s) => s.classId === from)
  const eligible = roster.filter((s) => !promoted.has(s.id)).sort(compare)
  const chosen = eligible.filter((s) => selected.includes(s.id))
  const ready = !!sessionId && !!from && !!to && !!chosen.length && chosen.length === selected.length
  return (
    <Modal title={review ? 'Confirm promotion' : 'Promote students'} close={close} wide>
      <SubmitForm
        key={String(review)}
        submit={review ? 'Confirm promotion' : 'Review promotion'}
        disabled={!ready}
        close={close}
        onSave={async () => {
          if (!review) {
            setReview(true)
            return
          }
          await write(
            'promotions',
            { sessionId, fromClassId: from, toClassId: to, studentIds: selected },
            'POST',
            chosen.length === 1 ? 'Student promoted' : 'Students promoted',
          )
          close()
        }}
      >
        {!review ? (
          <>
            <label>
              Destination session
              <select
                required
                data-focus
                value={sessionId}
                onChange={(e) => {
                  setSession(e.target.value)
                  setSelected([])
                }}
              >
                <SessionOptions school={school} />
              </select>
              <small>Students can be promoted once per session. Class changes take effect immediately.</small>
            </label>
            <div className="enrollment-fields">
              <label>
                Current class
                <select
                  value={from}
                  required
                  onChange={(e) => {
                    setFrom(e.target.value)
                    if (e.target.value === to) setTo('')
                    setSelected([])
                  }}
                >
                  <option value="">Choose class</option>
                  <ClassOptions school={school} />
                </select>
              </label>
              <label>
                Next class
                <select value={to} required disabled={!from} onChange={(e) => setTo(e.target.value)}>
                  <option value="">Choose class</option>
                  <ClassOptions school={school} exclude={from} />
                </select>
              </label>
            </div>
            {!!from &&
              (eligible.length ? (
                <div>
                  <div className="promotion-select">
                    <button
                      className="text-btn"
                      type="button"
                      onClick={() =>
                        setSelected(selected.length === eligible.length ? [] : eligible.map((s) => s.id))
                      }
                    >
                      {selected.length === eligible.length ? 'Clear selection' : 'Select all eligible'} (
                      {eligible.length})
                    </button>
                  </div>
                  <Selection
                    key={sessionId + from}
                    title="Students"
                    items={eligible}
                    selected={selected}
                    setSelected={setSelected}
                    kind="students"
                  />
                </div>
              ) : (
                <p className="muted">
                  {roster.length
                    ? 'All students in this class have already been promoted for this session.'
                    : 'No students are assigned to this class.'}
                </p>
              ))}
            {!!eligible.length && roster.length !== eligible.length && (
              <small>{roster.length - eligible.length} already promoted for this session.</small>
            )}
          </>
        ) : (
          <div className="enrollment-details">
            <h3>
              {className(school, from)} → {className(school, to)}
            </h3>
            <p>
              {sessionName(school, sessionId)} · {chosen.length} selected
            </p>
            <ul>
              {chosen.map((s) => (
                <li key={s.id}>
                  {s.name} · {s.id}
                </li>
              ))}
            </ul>
            <p>
              The class roster changes immediately. Prior attendance, fees and exam results stay with each
              student.
            </p>
            <button className="text-btn" type="button" onClick={() => setReview(false)}>
              Change selection
            </button>
          </div>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Promotions(actions: Actions) {
  const { school, open } = actions
  const [show, setShow] = useState(false)
  const [session, setSession] = useState('')
  const [query, setQuery] = useState('')
  if (school.user.role !== 'admin') return null
  const names = new Map(school.students.map((s) => [s.id, s.name]))
  const visible = (school.promotions || []).filter(
    (p) =>
      (!session || p.sessionId === session) &&
      [names.get(p.studentId), p.studentId, p.fromClassName, p.toClassName]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <div className="page-head enrollment-heading">
        <h1>Promotions</h1>
        {school.classes.length < 2 ? (
          <button className="primary" onClick={() => open({ type: 'editor', kind: 'classes' })}>
            <Plus size={18} />
            Add class
          </button>
        ) : (
          <button className="primary" onClick={() => setShow(true)}>
            <ArrowUpRight size={17} />
            Promote students
          </button>
        )}
      </div>
      {school.classes.length < 2 && (
        <p className="promotion-hint">Create at least two classes to promote students.</p>
      )}
      <section className="panel enrollment-panel">
        <div className="panel-head">
          <h2>
            Promotion history <span className="counter">{visible.length}</span>
          </h2>
        </div>
        <Filters
          school={school}
          label="Search students or classes"
          session={session}
          setSession={setSession}
          query={query}
          setQuery={setQuery}
        />
        {visible.map((p) => (
          <article className="promotion-row" key={p.id}>
            <div>
              <b>{names.get(p.studentId)}</b>
              <small>
                {p.studentId} · {displayTime(p.promotedAt)}
              </small>
            </div>
            <div className="promotion-route">
              <span>{p.fromClassName}</span>
              <ArrowRight size={16} />
              <b>{p.toClassName}</b>
            </div>
            <span className="muted">{sessionName(school, p.sessionId)}</span>
          </article>
        ))}
        {!visible.length &&
          (school.promotions?.length ? (
            <Empty title="No matching promotions" hint="Try another search or session." />
          ) : (
            <Empty title="No promotions yet" hint="Select a session and move students to their next class." />
          ))}
      </section>
      {show && <Promote {...actions} session={session} close={() => setShow(false)} />}
    </>
  )
}
