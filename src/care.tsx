import { useState, type ReactNode } from 'react'
import {
  ChevronRight,
  ClipboardCheck,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { compare, deliveryLabel, roles, serverTime, type Actions, type Role, type School } from './model'
import { Empty, Modal } from './ui'
import { SubmitForm } from './forms'
import './care.css'

type Reply = { message: string; author: string; role: Role; status: string; time: string }
type Concern = {
  id: string
  title: string
  type: string
  status: string
  author: string
  role: Role
  studentName: string | null
  rating: number | null
  replies: Reply[]
  revision: number
  updated: string
}
type FamilyRecord = { id: string; parentName: string; studentId: string; studentName: string; status: string }
type Consent = FamilyRecord & {
  title: string
  details: string
  deadline: string
  issued: string
  decision: string | null
  signature: string | null
  signed: string | null
  cancelled: string | null
}
type Contact = FamilyRecord & {
  name: string
  relationship: string
  phone: string
  untilDate: string | null
  note: string | null
  reviewer: string | null
  reviewed: string | null
  revision: number
}
type AlertLog = {
  id: number
  studentName: string
  parentName: string | null
  date: string
  status: string
  ending: string
  created: string
}
type AlertState = {
  enabled: boolean
  mode: string
  enrolled?: boolean
  phone?: string
  revision: number
  count?: number
  log: AlertLog[]
}
export interface CareState {
  care?: { concerns: Concern[]; consents?: Consent[]; contacts?: Contact[]; alerts?: AlertState }
}

const today = () => new Date(serverTime()).toISOString().slice(0, 10)
const date = (iso: string) =>
  new Date(iso.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
const when = (iso: string) =>
  new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
function Status({ value }: { value: string }) {
  const tone = ['Approved', 'Resolved', 'Verified', 'Delivered', 'Live'].includes(value)
    ? 'mint'
    : ['Pending', 'Open', 'In review', 'Submitting'].includes(value)
      ? 'yellow'
      : ['Declined', 'Revoked', 'Failed', 'Undelivered', 'Unknown', 'Expired'].includes(value)
        ? 'peach'
        : 'blue'
  return <span className={'tone care-status ' + tone}>{value}</span>
}
function Heading({
  title,
  hint,
  action,
  click,
}: {
  title: string
  hint: string
  action?: string
  click?: () => void
}) {
  return (
    <div className="page-head care-head">
      <div>
        <h1>{title}</h1>
        <p>{hint}</p>
      </div>
      {action && (
        <button className="primary" onClick={click}>
          <Plus />
          {action}
        </button>
      )}
    </div>
  )
}
function Records<T extends { id: string; status: string }>({
  rows,
  match,
  children,
  empty,
  extra,
}: {
  rows: T[]
  match: (row: T) => string
  children: (row: T) => ReactNode
  empty: string
  extra?: ReactNode
}) {
  const [query, search] = useState('')
  const [filter, select] = useState('')
  const statuses = [...new Set(rows.map((r) => r.status))]
  const status = statuses.includes(filter) ? filter : ''
  const result = rows.filter(
    (r) =>
      (!status || status === r.status) &&
      (r.id + ' ' + match(r)).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="panel care-records">
      <div className="toolbar">
        <label className="filter-search">
          <Search size={17} />
          <input
            type="search"
            placeholder="Search records"
            aria-label="Search records"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {extra}
        <select value={status} onChange={(e) => select(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses ({rows.length})</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s} ({rows.filter((r) => r.status === s).length})
            </option>
          ))}
        </select>
      </div>
      {result.map((r) => (
        <div key={r.id} className="care-row">
          {children(r)}
        </div>
      ))}
      {!result.length && (
        <Empty
          title={rows.length ? 'No matching records' : empty}
          hint={rows.length ? 'Try a different search or status.' : undefined}
        />
      )}
    </section>
  )
}
function Summary({
  icon,
  title,
  byline,
  description,
  status,
  open,
}: {
  icon: ReactNode
  title: string
  byline: string
  description: string
  status: string
  open: () => void
}) {
  return (
    <button className="care-summary" onClick={open}>
      <span className="entry-icon mint tone">{icon}</span>
      <span className="care-line">
        <small>{byline}</small>
        <b>{title}</b>
        <span>{description}</span>
      </span>
      <Status value={status} />
      <ChevronRight size={18} />
    </button>
  )
}
function Child({
  school,
  optional = false,
  onSelect,
}: {
  school: School
  optional?: boolean
  onSelect?: (id: string) => void
}) {
  return (
    <label>
      Student
      <select
        name="studentId"
        required={!optional}
        defaultValue=""
        aria-label="Student"
        onChange={(event) => onSelect?.(event.target.value)}
      >
        <option value="" disabled={!optional}>
          {optional ? 'General school matter' : 'Choose a student'}
        </option>
        {[...school.students].sort(compare).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {s.id}
          </option>
        ))}
      </select>
    </label>
  )
}
function Family({ record: r }: { record: FamilyRecord }) {
  return (
    <div className="care-family">
      <div>
        <b>
          {r.studentName} · {r.studentId}
        </b>
        <small>{r.parentName} · Parent</small>
      </div>
      <Status value={r.status} />
    </div>
  )
}
function Text({ label, name = 'message' }: { label: string; name?: string }) {
  return (
    <label>
      {label}
      <textarea name={name} maxLength={2000} rows={4} className="care-text" required />
    </label>
  )
}
function Done({ close, children }: { close: () => void; children: ReactNode }) {
  return (
    <>
      <div className="form-body">{children}</div>
      <div className="modal-actions">
        <button className="secondary" onClick={close}>
          Done
        </button>
      </div>
    </>
  )
}

export function Concerns({ school, write }: Actions) {
  const { role } = school.user
  const admin = role === 'admin'
  const [editor, show] = useState<Concern | 'new' | null>(null)
  const [kind, choose] = useState('Complaint')
  const [filter, filterBy] = useState('')
  const rows = school.care?.concerns || []
  const items = rows.filter((c) => !filter || c.type === filter)
  const close = () => show(null)
  return (
    <>
      <Heading
        title="Complaints & feedback"
        hint={
          admin
            ? 'Review private submissions and reply to the person who sent them.'
            : 'Only you and the administration can read this conversation.'
        }
        action={admin ? undefined : role === 'parent' ? 'New submission' : 'New complaint'}
        click={() => {
          choose('Complaint')
          show('new')
        }}
      />
      <Records
        rows={items}
        empty={filter ? 'No submissions of this type' : 'No submissions yet'}
        match={(r) =>
          [r.title, r.author, r.studentName, r.type, ...r.replies.map((m) => m.message)].join(' ')
        }
        extra={
          role !== 'student' && (
            <select
              aria-label="Submission type filter"
              value={filter}
              onChange={(e) => filterBy(e.target.value)}
            >
              <option value="">All types</option>
              <option>Complaint</option>
              <option>Feedback</option>
            </select>
          )
        }
      >
        {(r) => (
          <Summary
            title={r.title}
            icon={<MessageSquare size={18} />}
            status={r.status}
            open={() => show(r)}
            byline={[r.id, r.type, r.rating && r.rating + '/5', when(r.updated)].filter(Boolean).join(' · ')}
            description={[
              r.author,
              roles[r.role],
              r.role === 'parent' && r.studentName,
              r.replies.length + (r.replies.length === 1 ? ' message' : ' messages'),
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )}
      </Records>
      {editor === 'new' ? (
        <Modal title={role === 'parent' ? 'New submission' : 'New complaint'} close={close}>
          <SubmitForm
            close={close}
            submit={kind === 'Feedback' ? 'Send feedback' : 'Submit complaint'}
            onSave={async (data) => {
              await write(
                'concerns',
                { ...Object.fromEntries(data), type: kind, rating: Number(data.get('rating')) },
                'POST',
                'Submission received',
              )
              filterBy('')
              close()
            }}
          >
            {role === 'parent' && (
              <>
                <label>
                  Submission type
                  <select aria-label="Submission type" value={kind} onChange={(e) => choose(e.target.value)}>
                    <option>Complaint</option>
                    <option>Feedback</option>
                  </select>
                </label>
                <Child school={school} optional />
                {kind === 'Feedback' && (
                  <label>
                    Rating
                    <select name="rating" required defaultValue="" aria-label="Rating">
                      <option value="" disabled>
                        Choose a rating
                      </option>
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>
                          {n} out of 5
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <label>
              Subject
              <input name="title" maxLength={120} required />
            </label>
            <Text label="Message" />
          </SubmitForm>
        </Modal>
      ) : (
        editor && (
          <Modal wide title={editor.type + ' · ' + editor.id} close={close}>
            <SubmitForm
              close={close}
              submit={
                admin ? 'Send response' : editor.status === 'Resolved' ? 'Reopen and reply' : 'Send reply'
              }
              onSave={async (data) => {
                await write(
                  'concerns/' + editor.id,
                  { ...Object.fromEntries(data), revision: editor.revision },
                  'PATCH',
                  'Reply sent',
                )
                close()
              }}
            >
              <div className="care-family">
                <div>
                  <b>{editor.title}</b>
                  <small>
                    {[editor.studentName, editor.rating && 'Rating ' + editor.rating + '/5']
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </div>
                <Status value={editor.status} />
              </div>
              <div className="care-replies">
                {editor.replies.map((m, i) => (
                  <div key={i} className={m.role === 'admin' ? 'staff' : ''}>
                    <b>
                      {m.author} · {roles[m.role]}
                    </b>
                    <p>{m.message}</p>
                    <small>
                      {when(m.time)} · {m.status}
                    </small>
                  </div>
                ))}
              </div>
              {admin && (
                <label>
                  Case status
                  <select
                    name="status"
                    aria-label="Case status"
                    defaultValue={editor.status === 'Resolved' ? 'Resolved' : 'In review'}
                  >
                    <option>In review</option>
                    <option>Resolved</option>
                  </select>
                </label>
              )}
              <Text label={admin ? 'Response' : 'Reply'} />
            </SubmitForm>
          </Modal>
        )
      )}
    </>
  )
}

export function Consents({ school, write }: Actions) {
  const admin = school.user.role === 'admin'
  const [editor, show] = useState<Consent | 'new' | null>(null)
  const [target, choose] = useState('student')
  const close = () => show(null)
  const recipients = target === 'student' ? school.students : school.classes
  const details = editor && editor !== 'new' && (
    <>
      <Family record={editor} />
      <div className="care-copy">
        <b>{editor.title}</b>
        <p>{editor.details}</p>
      </div>
      <small>
        Issued {date(editor.issued)} · Respond by {date(editor.deadline)} UTC
      </small>
      {editor.signed && (
        <p>
          {editor.decision} by {editor.signature} on {when(editor.signed)}
        </p>
      )}
      {editor.cancelled && (
        <p>
          {editor.status} on {when(editor.cancelled)}
        </p>
      )}
    </>
  )
  const sign = editor && editor !== 'new' && !admin && editor.status === 'Pending'
  const canCancel =
    editor && editor !== 'new' && (editor.status === 'Approved' || (admin && editor.status === 'Pending'))
  return (
    <>
      <Heading
        title="Consent forms"
        hint={
          admin
            ? 'Request a signed response from each linked parent.'
            : 'Review each request and sign for your child.'
        }
        action={admin ? 'Issue form' : undefined}
        click={() => {
          choose('student')
          show('new')
        }}
      />
      <Records
        rows={school.care?.consents || []}
        match={(r) => [r.title, r.studentName, r.studentId, r.parentName].join(' ')}
        empty="No consent forms yet"
      >
        {(r) => (
          <Summary
            title={r.title}
            byline={r.id + ' · Due ' + date(r.deadline)}
            icon={<ClipboardCheck size={18} />}
            status={r.status}
            open={() => show(r)}
            description={[r.studentName, r.studentId, r.parentName].join(' · ')}
          />
        )}
      </Records>
      {editor === 'new' ? (
        <Modal title="Issue consent form" close={close}>
          <SubmitForm
            close={close}
            submit="Issue form"
            onSave={async (data) => {
              await write('consents', { ...Object.fromEntries(data), target }, 'POST', 'Consent forms issued')
              close()
            }}
          >
            <label>
              Send to
              <select aria-label="Send to" value={target} onChange={(e) => choose(e.target.value)}>
                <option value="student">One student’s parents</option>
                <option value="class">One class</option>
                <option value="school">Whole school</option>
              </select>
            </label>
            {target !== 'school' && (
              <label>
                {target === 'student' ? 'Student' : 'Class'}
                <select
                  key={target}
                  name="targetId"
                  required
                  defaultValue=""
                  aria-label={target === 'student' ? 'Student' : 'Class'}
                >
                  <option value="" disabled>
                    Choose a {target}
                  </option>
                  {[...recipients].sort(compare).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Form title
              <input name="title" maxLength={120} required placeholder="e.g. Museum visit" />
            </label>
            <Text name="details" label="Consent details" />
            <label>
              Response deadline
              <input type="date" name="deadline" min={today()} required />
            </label>
            <small>
              Each linked parent receives one form per child. Matching forms already issued for this deadline
              are skipped.
            </small>
          </SubmitForm>
        </Modal>
      ) : (
        editor && (
          <Modal wide title={'Consent form · ' + editor.id} close={close}>
            {sign || canCancel ? (
              <SubmitForm
                close={close}
                danger={!sign}
                submit={sign ? 'Sign and submit' : admin ? 'Cancel form' : 'Withdraw consent'}
                onSave={async (data) => {
                  await write(
                    'consents/' + editor.id,
                    {
                      ...Object.fromEntries(data),
                      previous: editor.decision,
                      action: sign ? data.get('decision') : admin ? 'cancel' : 'withdraw',
                    },
                    'PATCH',
                    'Consent form updated',
                  )
                  close()
                }}
              >
                {details}
                {sign ? (
                  <>
                    <label>
                      Decision
                      <select name="decision" required defaultValue="" aria-label="Decision">
                        <option value="" disabled>
                          Choose your response
                        </option>
                        <option value="Approved">I give permission</option>
                        <option value="Declined">I do not give permission</option>
                      </select>
                    </label>
                    <label>
                      Signature
                      <input
                        name="signature"
                        maxLength={120}
                        required
                        autoComplete="off"
                        aria-label="Signature"
                      />
                      <small>Type {school.user.name} to sign this response.</small>
                    </label>
                  </>
                ) : (
                  <p>
                    {admin
                      ? 'Cancelling closes this request and invalidates any permission already given.'
                      : 'Withdrawing ends this permission immediately.'}
                  </p>
                )}
              </SubmitForm>
            ) : (
              <Done close={close}>{details}</Done>
            )}
          </Modal>
        )
      )}
    </>
  )
}

function ContactForm({
  school,
  write,
  entry,
  close,
}: Pick<Actions, 'school' | 'write'> & { entry?: Contact; close: () => void }) {
  const admin = school.user.role === 'admin'
  const [studentId, selectStudent] = useState('')
  const parents =
    admin && studentId ? school.parents.filter((p) => p.studentIds.includes(studentId)).sort(compare) : []
  const [pickup, request] = useState(entry?.status === 'Pending' || entry?.status === 'Verified')
  const [remove, confirm] = useState(false)
  if (remove && entry)
    return (
      <Modal title="Remove contact?" close={close}>
        <SubmitForm
          close={close}
          submit="Remove contact"
          danger
          onSave={async () => {
            await write(
              'safety/' + entry.id,
              { action: 'remove', revision: entry.revision },
              'PATCH',
              'Contact removed',
            )
            close()
          }}
        >
          <p>
            Remove {entry.name} for {entry.studentName}? This also ends any pickup permission immediately.
          </p>
        </SubmitForm>
      </Modal>
    )
  return (
    <Modal title={entry ? 'Edit contact' : 'Add contact'} close={close}>
      <SubmitForm
        close={close}
        submit="Save contact"
        disabled={admin && !entry && !parents.length}
        onSave={async (data) => {
          await write(
            entry ? 'safety/' + entry.id : 'safety',
            { ...Object.fromEntries(data), pickup, revision: entry?.revision },
            entry ? 'PATCH' : 'POST',
            'Contact saved',
          )
          close()
        }}
      >
        {entry ? (
          <Family record={entry} />
        ) : (
          <>
            <Child school={school} onSelect={selectStudent} />
            {admin && (
              <label>
                Linked parent
                <select
                  key={studentId}
                  name="parentId"
                  aria-label="Linked parent"
                  required
                  disabled={!parents.length}
                  defaultValue={parents.length === 1 ? parents[0].id : ''}
                >
                  <option value="" disabled>
                    {!studentId
                      ? 'Choose a student first'
                      : parents.length
                        ? 'Choose a parent'
                        : 'No linked parent'}
                  </option>
                  {parents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.id}
                    </option>
                  ))}
                </select>
                <small>
                  {studentId && !parents.length ? (
                    <>
                      Link this student to a parent in <a href="#parents">Parents</a> before adding a contact.
                    </>
                  ) : (
                    'The selected parent can view and update this contact.'
                  )}
                </small>
              </label>
            )}
          </>
        )}
        {entry?.note && <p>School review · {entry.note}</p>}
        <label>
          Full name
          <input name="name" defaultValue={entry?.name} required maxLength={120} />
        </label>
        <label>
          Relationship
          <input name="relationship" defaultValue={entry?.relationship} required maxLength={60} />
        </label>
        <label>
          Phone number
          <input name="phone" type="tel" defaultValue={entry?.phone} required maxLength={32} />
        </label>
        <label className="care-check">
          <input type="checkbox" checked={pickup} onChange={(e) => request(e.target.checked)} />
          Request pickup authorization
        </label>
        {pickup && (
          <label>
            Pickup expiry
            <input
              name="untilDate"
              type="date"
              defaultValue={entry?.untilDate || ''}
              min={today()}
              required
            />
          </label>
        )}
        {(pickup || entry?.status === 'Verified') && (
          <small>
            Only a verified contact can collect this student. Saving changes ends existing approval and sends
            any new request for review.
          </small>
        )}
        {entry && !admin && (
          <button type="button" className="text-btn danger" onClick={() => confirm(true)}>
            Remove contact
          </button>
        )}
      </SubmitForm>
    </Modal>
  )
}

function Review({
  entry,
  write,
  close,
  edit,
}: {
  entry: Contact
  write: Actions['write']
  close: () => void
  edit: () => void
}) {
  const pending = entry.status === 'Pending'
  const [action, select] = useState(pending ? 'Verified' : 'Revoked')
  const info = (
    <>
      <Family record={entry} />
      <div className="care-copy">
        <b>
          {entry.name} · {entry.relationship}
        </b>
        <p>{entry.phone}</p>
        <p>
          {entry.status === 'Verified'
            ? 'Authorized for pickup through ' +
              date(entry.untilDate!) +
              ' UTC. Check identity before release.'
            : 'Pickup is not authorized.'}
        </p>
        {pending && <small>Requested through {date(entry.untilDate!)} UTC.</small>}
        {entry.reviewed && (
          <small>
            Reviewed by {entry.reviewer} · {when(entry.reviewed)}
          </small>
        )}
        {entry.note && <p>{entry.note}</p>}
      </div>
      {entry.status !== 'Removed' && (
        <button type="button" className="text-btn" onClick={edit}>
          <Pencil /> Edit contact
        </button>
      )}
    </>
  )
  return (
    <Modal title="Emergency contact" close={close}>
      {pending || entry.status === 'Verified' ? (
        <SubmitForm
          close={close}
          danger={action !== 'Verified'}
          submit={action === 'Verified' ? 'Verify pickup' : pending ? 'Decline request' : 'Revoke pickup'}
          onSave={async (data) => {
            await write(
              'safety/' + entry.id,
              { revision: entry.revision, action, checked: data.has('checked'), note: data.get('note') },
              'PATCH',
              'Pickup status updated',
            )
            close()
          }}
        >
          {info}
          {pending && (
            <label>
              Decision
              <select value={action} onChange={(e) => select(e.target.value)} aria-label="Decision">
                <option value="Verified">Verify pickup authorization</option>
                <option value="Declined">Decline request</option>
              </select>
            </label>
          )}
          {action === 'Verified' && (
            <label className="care-check">
              <input name="checked" type="checkbox" required />I verified this person’s identity and confirmed
              the parent’s authorization.
            </label>
          )}
          <label>
            Review note {action === 'Verified' && <span className="muted">(optional)</span>}
            <input name="note" required={action !== 'Verified'} maxLength={300} aria-label="Review note" />
            <small>This note will be visible to the parent.</small>
          </label>
        </SubmitForm>
      ) : (
        <Done close={close}>{info}</Done>
      )}
    </Modal>
  )
}

export function Safety({ school, write }: Actions) {
  const admin = school.user.role === 'admin'
  const [dialog, show] = useState<'new' | { entry: Contact; review: boolean } | null>(null)
  const close = () => show(null)
  const rows = (school.care?.contacts || []).filter((c) => admin || c.status !== 'Removed')
  return (
    <>
      <Heading
        title="Contacts & pickup"
        hint={
          admin
            ? 'Manage emergency contacts and review pickup requests. Check identity at every pickup.'
            : 'Add emergency contacts and request permission for someone to collect your child.'
        }
        action={school.students.length ? 'Add contact' : undefined}
        click={() => show('new')}
      />
      <Records
        rows={rows}
        match={(r) => [r.name, r.phone, r.studentId, r.studentName, r.parentName, r.relationship].join(' ')}
        empty={
          !school.students.length
            ? admin
              ? 'Add a student first'
              : 'No linked students'
            : 'No emergency contacts yet'
        }
      >
        {(r) => (
          <div className="care-contact-row">
            <Summary
              title={r.name + ' · ' + r.relationship}
              byline={[r.studentName, r.studentId, admin && r.parentName].filter(Boolean).join(' · ')}
              description={
                r.phone +
                (r.untilDate && ['Pending', 'Verified'].includes(r.status)
                  ? ' · Until ' + date(r.untilDate)
                  : '')
              }
              status={r.status}
              icon={r.status === 'Verified' ? <ShieldCheck size={19} /> : <Phone size={18} />}
              open={() => show({ entry: r, review: admin })}
            />
            {admin && r.status !== 'Removed' && (
              <button
                className="text-btn care-edit"
                aria-label={'Edit contact for ' + r.name}
                onClick={() => show({ entry: r, review: false })}
              >
                <Pencil />
                <span>Edit</span>
              </button>
            )}
          </div>
        )}
      </Records>
      {dialog &&
        (dialog !== 'new' && dialog.review ? (
          <Review
            entry={dialog.entry}
            write={write}
            close={close}
            edit={() => show({ ...dialog, review: false })}
          />
        ) : (
          <ContactForm
            school={school}
            write={write}
            entry={dialog === 'new' ? undefined : dialog.entry}
            close={close}
          />
        ))}
    </>
  )
}

function AlertSettings({
  admin,
  alerts: a,
  write,
}: {
  admin: boolean
  alerts: AlertState
  write: Actions['write']
}) {
  const [enabled, toggle] = useState(admin ? a.enabled : !!a.enrolled)
  return (
    <section className="panel care-options">
      <div className="panel-head">
        <h2>{admin ? 'School SMS settings' : 'My mobile number'}</h2>
        <Status value={deliveryLabel(a.mode)} />
      </div>
      <SubmitForm
        submit="Save preferences"
        onSave={async (data) => {
          await write(
            'alerts',
            { enabled, phone: data.get('phone'), revision: a.revision },
            'POST',
            'SMS preferences saved',
          )
        }}
      >
        {admin ? (
          <p>
            {a.count} {a.count === 1 ? 'parent' : 'parents'} opted in.
            {a.mode !== 'Demo' && ' Each SMS may incur carrier or Twilio charges.'}
          </p>
        ) : (
          <p>
            School alerts are {a.enabled ? 'enabled' : 'paused'}.
            {a.mode !== 'Demo' && ' Direct messages go only to the number you provide.'}
          </p>
        )}
        <label className="care-check">
          <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
          {admin
            ? 'Authorize automatic absence SMS to opted-in parents'
            : 'I agree to receive absence alerts by SMS for my linked children'}
        </label>
        {!admin && enabled && (
          <label>
            Mobile number
            <input
              name="phone"
              type="tel"
              required
              maxLength={32}
              defaultValue={a.phone}
              placeholder="+1 202 555 0100"
              aria-label="Mobile number"
            />
            <small>
              {a.mode === 'Demo'
                ? 'Use a fictional number including the country code.'
                : 'Enter your own number including the country code.'}{' '}
              Turning off SMS removes your number.
            </small>
          </label>
        )}
        {a.mode !== 'Live' && (
          <div className="care-note">
            {a.mode === 'Demo'
              ? 'Alerts appear in the log for this sample school. No SMS messages are sent.'
              : admin
                ? 'SMS is unavailable until Twilio is configured on the server.'
                : 'The school has not connected an SMS provider yet.'}
          </div>
        )}
        <small>
          Alerts apply to new absences recorded for today in the active academic session. One message per
          child per day in UTC. Messages do not include names.
        </small>
      </SubmitForm>
    </section>
  )
}
export function Alerts({ school, write }: Actions) {
  const [checking, setChecking] = useState(0)
  const [error, setError] = useState('')
  async function checkDelivery(id: number) {
    setChecking(id)
    setError('')
    try {
      await write('alerts', { action: 'check', logId: id }, 'POST', 'Delivery status checked')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setChecking(0)
    }
  }
  const a = school.care?.alerts
  if (!a) return <Empty title="Absence alerts unavailable" />
  const admin = school.user.role === 'admin'
  return (
    <>
      <Heading title="Absence alerts" hint="Notify linked parents when attendance is marked absent." />
      <div className="care-alerts">
        <AlertSettings key={a.revision} admin={admin} alerts={a} write={write} />
        <section className="panel care-log">
          <div className="panel-head">
            <h2>Recent SMS activity</h2>
            <Smartphone size={20} />
          </div>
          {a.log.length ? (
            <>
              <small>
                Only Delivered confirms a delivery receipt. Accepted and Sent are provider updates.
              </small>
              {error && (
                <div role="alert" className="error">
                  {error}
                </div>
              )}
              {a.log.map((r) => (
                <div className="care-family" key={r.id}>
                  <div>
                    <b>{r.studentName}</b>
                    <small>
                      {admin && r.parentName && r.parentName + ' · '}•••• {r.ending} · {when(r.created)}
                    </small>
                  </div>
                  <Status value={deliveryLabel(r.status)} />
                  {admin && a.mode === 'Live' && ['Accepted', 'Sent'].includes(r.status) && (
                    <button className="text-btn" disabled={!!checking} onClick={() => checkDelivery(r.id)}>
                      {checking === r.id ? 'Checking…' : 'Check delivery'}
                    </button>
                  )}
                </div>
              ))}
            </>
          ) : (
            <Empty title="No alerts yet" hint="New absence alerts will appear here." />
          )}
        </section>
      </div>
    </>
  )
}
