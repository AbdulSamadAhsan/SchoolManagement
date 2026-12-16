import { selectedPanel, clearPanel } from './care-navigation'
import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  BadgeCheck,
  BusFront,
  CalendarDays,
  ClipboardCheck,
  Clock3,
  DoorOpen,
  LockKeyhole,
  NotebookPen,
  Pill,
  Plus,
  ScanLine,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { accessible, serverTime, type Actions } from './model'
import { displayDate } from './billing'
import { Modal } from './ui'
import { SubmitForm } from './forms'
import {
  due,
  missed,
  overdue,
  pending,
  stamp,
  today,
  type Booking,
  type Care,
  type Person,
  type Receipt,
  type Referral,
  type Slot,
} from './safety-alerts'
import './wellbeing.css'
import './safetyplus.css'
export { safetyAlerts } from './safety-alerts'

type Edit = {
  title: string
  action: string
  fields: ReactNode
  meta?: object
  message?: string
  values?: (form: FormData) => object
  submit?: string
}
type Controls = { edit: (params: Edit) => void } & Pick<Actions, 'navigate' | 'school'>
const time = (form: FormData, key: string) => new Date(String(form.get(key))).toISOString()
function series(form: FormData, days: number) {
  const start = new Date(String(form.get('start')))
  return Array.from({ length: Number(form.get('count')) }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i * days)
    if (d.getHours() !== start.getHours())
      throw new Error('The time changes during this series. Choose a different time.')
    return d.toISOString()
  })
}
function DateTime({ name, label, optional = false }: { name: string; label: string; optional?: boolean }) {
  return (
    <label>
      {label}
      <input name={name} type="datetime-local" required={!optional} />
      <small>{Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
    </label>
  )
}
function Field({
  name,
  label,
  optional = false,
  max = 120,
}: {
  name: string
  label: string
  optional?: boolean
  max?: number
}) {
  return (
    <label>
      {label}
      <input name={name} required={!optional} maxLength={max} autoComplete="off" />
    </label>
  )
}
function Details({ label, name = 'detail' }: { label: string; name?: string }) {
  return (
    <label>
      {label}
      <textarea className="wb-text" rows={3} name={name} maxLength={1500} required autoComplete="off" />
    </label>
  )
}
function Pick({
  name,
  label,
  options,
  current,
}: {
  name: string
  label: string
  options: Person[]
  current?: string | null
}) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={current || ''} required>
        <option disabled value="">
          Choose…
        </option>
        {options.map((x) => (
          <option value={x.id} key={x.id}>
            {x.name} · {x.id}
          </option>
        ))}
      </select>
    </label>
  )
}
function Start({
  title,
  onClick,
  disabled = false,
}: {
  title: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button type="button" className="primary" disabled={disabled} onClick={onClick}>
      <Plus size={16} />
      {title}
    </button>
  )
}
function Section({
  icon: Icon,
  title,
  subtitle,
  action,
  children,
}: {
  icon: LucideIcon
  title: string
  subtitle?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="panel">
      <div className="panel-head wb-head">
        <span className="entry-icon mint tone">
          <Icon size={19} />
        </span>
        <div>
          <h2>{title}</h2>
          {subtitle && <small>{subtitle}</small>}
        </div>
        <div className="wb-actions">{action}</div>
      </div>
      {children}
    </section>
  )
}
function Row({
  title,
  status,
  warn,
  action,
  children,
}: {
  title: string
  status?: string
  warn?: boolean
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <article className="wb-row">
      <div>
        <div className="wb-line">
          <h3>{title}</h3>
          {status && <span className={'tone wb-badge ' + (warn ? 'pink' : 'mint')}>{status}</span>}
        </div>
        {children}
      </div>
      <div className="wb-actions">{action}</div>
    </article>
  )
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="wb-empty">{children}</p>
}
function History({ name, items }: { name: string; items: ReactNode[] }) {
  return items.length ? (
    <details className="wb-history">
      <summary>
        {name} ({items.length})
      </summary>
      {items}
    </details>
  ) : null
}
function Tabs({ tabs, current, pick }: { tabs: string[]; current: string; pick: (v: string) => void }) {
  return tabs.length > 1 ? (
    <div className="panel wb-tabs">
      {tabs.map((t) => (
        <button key={t} aria-pressed={t === current} onClick={() => pick(t)}>
          {t}
        </button>
      ))}
    </div>
  ) : null
}

type Entry = {
  id: number
  name: string
  studentId: string
  arrived: string
  enteredBy: string
  departed: string | null
  contact: string | null
  releasedBy: string | null
}
type Contact = Person & { studentId: string; relationship: string; revision: number; untilDate: string }
type GateData = {
  receipts?: Receipt[]
  students: Person[]
  entries: Entry[]
  contacts: Contact[]
  incidents: {
    id: number
    title: string
    detail: string
    created: string
    author: string
    resolution: string | null
    resolved: string | null
    resolvedBy: string | null
  }[]
}
function Gate({ data, edit }: { data: GateData } & Controls) {
  const [tab, choose] = useState('Gate log')
  const [query, filter] = useState('')
  if (data.receipts)
    return (
      <Section
        icon={BadgeCheck}
        title="Pickup confirmations"
        subtitle="The school records the verified adult’s name and the time of each handoff."
      >
        {data.receipts.map((r) => (
          <Row
            key={r.id}
            title={r.name}
            status={r.seen ? 'Read' : 'New'}
            action={
              !r.seen && (
                <button
                  className="secondary"
                  onClick={() =>
                    edit({
                      title: 'Mark as read',
                      action: 'seen',
                      meta: { id: r.id },
                      fields: (
                        <p>
                          {r.name} · {r.contact} · {stamp(r.departed)}
                        </p>
                      ),
                    })
                  }
                >
                  Mark as read
                </button>
              )
            }
          >
            <p>Collected by {r.contact}</p>
            <small>{stamp(r.departed)}</small>
          </Row>
        ))}
        {!data.receipts.length && <Empty>No pickups recorded yet.</Empty>}
      </Section>
    )
  const checkedIn = new Set(data.entries.filter((x) => !x.departed).map((x) => x.studentId))
  const options = data.students.filter((s) => !checkedIn.has(s.id))
  function release(entry: Entry, contacts: Contact[]) {
    edit({
      title: 'Record handoff',
      action: 'handoff',
      meta: { id: entry.id, studentId: entry.studentId },
      message: 'Handoff recorded and family notified',
      fields: (
        <>
          <p>
            <b>
              {entry.name} · {entry.studentId}
            </b>
          </p>
          <label>
            Verified pickup contact
            <select name="contactId" required defaultValue="">
              <option value="" disabled>
                Choose an adult
              </option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.relationship} · through {displayDate(c.untilDate)}
                </option>
              ))}
            </select>
          </label>
          <label className="safe-check">
            <input type="checkbox" required name="checked" />I checked the adult’s identity against this
            contact.
          </label>
          <small>Each linked parent will receive a pickup confirmation in Classwell.</small>
        </>
      ),
      values: (f) => {
        const c = contacts.find((c) => c.id === f.get('contactId'))!
        return { contactId: c.id, revision: c.revision, checked: f.has('checked') }
      },
    })
  }
  const rows = data.entries
    .filter((r) => (r.name + ' ' + r.studentId).toLowerCase().includes(query.trim().toLowerCase()))
    .map((r) => {
      const contacts = data.contacts.filter((c) => c.studentId === r.studentId && c.untilDate >= today())
      return (
        <Row
          key={r.id}
          title={r.name + ' · ' + r.studentId}
          status={r.departed ? 'Collected' : contacts.length ? 'On campus' : 'No verified contact'}
          warn={!r.departed && !contacts.length}
          action={
            !r.departed && (
              <button className="secondary" disabled={!contacts.length} onClick={() => release(r, contacts)}>
                Record handoff
              </button>
            )
          }
        >
          <small>
            Entry {stamp(r.arrived)} · {r.enteredBy}
          </small>
          {r.departed ? (
            <p>
              Collected by {r.contact} · {stamp(r.departed)} · {r.releasedBy}
            </p>
          ) : (
            <p>
              {contacts.length
                ? contacts.map((c) => c.name + ' (' + c.relationship + ')').join(' · ')
                : 'Contact the school office before release.'}
            </p>
          )}
        </Row>
      )
    })
  return (
    <>
      <Tabs tabs={['Gate log', 'Security incidents']} current={tab} pick={choose} />
      {tab === 'Gate log' ? (
        <Section
          icon={ScanLine}
          title="Entry & pickup"
          subtitle={checkedIn.size + ' on campus · Only current, verified contacts can collect students.'}
          action={
            <>
              <input
                type="search"
                placeholder="Student or ID"
                aria-label="Search gate log"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
              <Start
                title="Record entry"
                disabled={!options.length}
                onClick={() =>
                  edit({
                    title: 'Record entry',
                    action: 'entry',
                    fields: <Pick name="studentId" label="Student" options={options} />,
                  })
                }
              />
            </>
          }
        >
          {rows.length ? (
            rows
          ) : (
            <Empty>{query ? 'No matching students.' : 'Record an entry when a student arrives.'}</Empty>
          )}
        </Section>
      ) : (
        <Section
          icon={ShieldCheck}
          title="Security incidents"
          subtitle="Visible to authorized gate staff."
          action={
            <Start
              title="Report incident"
              onClick={() =>
                edit({
                  title: 'Report incident',
                  action: 'incident',
                  fields: (
                    <>
                      <Field name="title" label="Incident title" />
                      <Details label="What happened and action taken" />
                    </>
                  ),
                })
              }
            />
          }
        >
          {data.incidents.map((r) => (
            <Row
              key={r.id}
              title={r.title}
              status={r.resolved ? 'Resolved' : 'Open'}
              warn={!r.resolved}
              action={
                !r.resolved && (
                  <button
                    className="secondary"
                    onClick={() =>
                      edit({
                        title: 'Resolve incident',
                        action: 'resolve',
                        meta: { id: r.id },
                        fields: (
                          <>
                            <p>{r.title}</p>
                            <Details label="Resolution" />
                          </>
                        ),
                      })
                    }
                  >
                    Resolve
                  </button>
                )
              }
            >
              <small>
                {r.author} · {stamp(r.created)}
              </small>
              <p>{r.detail}</p>
              {r.resolved && (
                <>
                  <p>{r.resolution}</p>
                  <small>
                    {r.resolvedBy} · {stamp(r.resolved)}
                  </small>
                </>
              )}
            </Row>
          ))}
          {!data.incidents.length && <Empty>No security incidents recorded.</Empty>}
        </Section>
      )}
    </>
  )
}

function Referrals({
  data,
  edit,
}: { data: { students: Person[]; officers: Person[]; cases: Referral[] } } & Controls) {
  function refer() {
    edit({
      title: 'New referral',
      submit: 'Save referral',
      action: 'refer',
      values: (f) => ({ ...Object.fromEntries(f), deadline: time(f, 'deadline') }),
      fields: (
        <>
          <Pick label="Student" name="studentId" options={data.students} />
          <Details label="Concern and immediate steps taken" />
          <Pick label="Case owner" name="ownerId" options={data.officers} />
          <Pick label="Escalation reviewer" name="reviewerId" options={data.officers} />
          <DateTime label="Escalation deadline" name="deadline" />
          <small>
            Choose a different reviewer. If the case is still open at the deadline, the reviewer gains access.
          </small>
        </>
      ),
    })
  }
  function record(r: Referral, action: 'Action' | 'Close' | 'Escalate') {
    const title = { Action: 'Record action', Close: 'Close case', Escalate: 'Escalate now' }[action]
    edit({
      title,
      action,
      meta: { id: r.id, revision: r.revision },
      fields: (
        <>
          <p>
            #{r.id} · {r.name}
          </p>
          {action === 'Escalate' && (
            <p>{r.reviewer} will gain access to this referral and all action notes.</p>
          )}
          <Details
            label={
              action === 'Close'
                ? 'Resolution'
                : action === 'Action'
                  ? 'Action and next steps'
                  : 'Reason for escalation'
            }
          />
        </>
      ),
    })
  }
  return (
    <Section
      title="Restricted referrals"
      subtitle="Only the reporting officer, the owner and the reviewer after escalation can see each case."
      icon={LockKeyhole}
      action={
        <Start
          title="New referral"
          disabled={data.officers.length < 2 || !data.students.length}
          onClick={refer}
        />
      }
    >
      {data.officers.length < 2 && (
        <Empty>Add a second authorized safeguarding officer to enable independent escalation.</Empty>
      )}
      {data.cases.map((r) => {
        const escalated = r.escalated || (!r.closed && due(r.deadline))
        return (
          <Row
            key={r.id}
            title={'#' + r.id + ' · ' + r.name + ' · ' + r.studentId}
            warn={!!escalated && !r.closed}
            status={r.closed ? 'Closed' : escalated ? 'Escalated' : 'Open'}
            action={
              !r.closed && (
                <>
                  <button className="primary" onClick={() => record(r, 'Action')}>
                    Record action
                  </button>
                  {!escalated && (
                    <button className="secondary" onClick={() => record(r, 'Escalate')}>
                      Escalate now
                    </button>
                  )}
                  <button className="secondary" onClick={() => record(r, 'Close')}>
                    Close case
                  </button>
                </>
              )
            }
          >
            <p>Owner · {r.owner}</p>
            <small>
              {escalated ? 'Escalated to ' : 'Escalation reviewer · '}
              {r.reviewer} · {stamp(r.escalated || r.deadline)}
            </small>
            <details>
              <summary>Referral and actions ({r.steps.length})</summary>
              <p>{r.detail}</p>
              <small>
                {r.author} · {stamp(r.created)}
              </small>
              {r.steps.map((step) => (
                <div className="safe-step" key={step.id}>
                  <p>
                    <b>{step.kind}</b> · {step.detail}
                  </p>
                  <small>
                    {step.author} · {stamp(step.created)}
                  </small>
                </div>
              ))}
            </details>
          </Row>
        )
      })}
      {!data.cases.length && <Empty>No referrals assigned or reported.</Empty>}
    </Section>
  )
}

type CareProps = { data: Care } & Controls
function Visitors({ data, school, edit, navigate }: CareProps) {
  const hosts = data.hosts
  function book() {
    edit({
      title: 'Pre-register visitor',
      action: 'book',
      values: (f) => ({ ...Object.fromEntries(f), expected: time(f, 'expected') }),
      submit: 'Request approval',
      message: 'Approval requested',
      fields: (
        <>
          <Field name="name" label="Visitor name" />
          <Field name="phone" label="Phone (optional)" max={40} optional />
          <Pick label="Host" name="hostId" options={hosts!} />
          <Field name="purpose" label="Purpose" max={250} />
          <DateTime label="Expected arrival" name="expected" />
          <small>
            The host can review this visit in Care &amp; follow-up. Check-in opens on the approved date (UTC).
          </small>
        </>
      ),
    })
  }
  function visit(r: Booking) {
    const expired = r.expected.slice(0, 10) < today()
    const done = r.visitId || r.cancelled || expired || r.decision === 'Decline'
    const status = r.visitId
      ? 'Checked in'
      : r.cancelled
        ? 'Cancelled'
        : r.decision === 'Decline'
          ? 'Declined'
          : expired
            ? 'Expired'
            : r.decision === 'Approve'
              ? 'Approved'
              : 'Pending'
    const details = (
      <p>
        <b>{r.name}</b> · {stamp(r.expected)}
        <br />
        {r.purpose}
      </p>
    )
    return (
      <Row
        key={r.id}
        title={r.name}
        status={status}
        warn={status === 'Declined' || status === 'Pending'}
        action={
          !done && (
            <>
              {!r.decision && r.hostId === school.user.id && (
                <button
                  className="primary"
                  onClick={() =>
                    edit({
                      title: 'Review visit',
                      action: 'review',
                      meta: { id: r.id },
                      fields: (
                        <>
                          {details}
                          <label>
                            Host decision
                            <select name="decision" required defaultValue="">
                              <option value="" disabled>
                                Choose…
                              </option>
                              <option>Approve</option>
                              <option>Decline</option>
                            </select>
                          </label>
                        </>
                      ),
                      submit: 'Save decision',
                    })
                  }
                >
                  Review visit
                </button>
              )}
              {hosts && r.decision === 'Approve' && r.expected.slice(0, 10) === today() && (
                <button
                  className="primary"
                  onClick={() =>
                    edit({
                      title: 'Check in visitor',
                      action: 'arrive',
                      meta: { id: r.id },
                      fields: (
                        <>
                          {details}
                          <p>Approved by {r.host}</p>
                          <Field label="Badge number (optional)" name="badge" max={32} optional />
                        </>
                      ),
                      message: 'Checked in to Visitors',
                    })
                  }
                >
                  Check in visitor
                </button>
              )}
              {hosts && (
                <button
                  className="secondary"
                  onClick={() =>
                    edit({
                      title: 'Cancel visit',
                      action: 'cancelVisit',
                      meta: { id: r.id },
                      fields: details,
                    })
                  }
                >
                  Cancel visit
                </button>
              )}
            </>
          )
        }
      >
        <p>
          {stamp(r.expected)} · {r.purpose}
        </p>
        <small>
          Host · {r.host}
          {r.reviewed ? ' · Reviewed ' + stamp(r.reviewed) : ''}
        </small>
        <small>
          Registered by {r.author}
          {r.phone ? ' · ' + r.phone : ''}
          {r.visitId ? ' · ' + r.visitId : ''}
        </small>
      </Row>
    )
  }
  return (
    <Section
      title={hosts ? 'Visitor appointments' : 'Host approvals'}
      icon={Users}
      subtitle={hosts ? 'Only the named host can approve a visit.' : 'Visitors registered with you as host.'}
      action={
        hosts && (
          <>
            <button className="secondary" onClick={() => navigate('visitors')}>
              Visitor log
              <ArrowRight />
            </button>
            <Start title="Pre-register visitor" disabled={!hosts.length} onClick={book} />
          </>
        )
      }
    >
      {data.bookings?.map(visit)}
      {!data.bookings?.length && <Empty>No scheduled visits.</Empty>}
    </Section>
  )
}
function Residence({ data, edit }: CareProps) {
  const residents = data.residents!.filter(
    (r) => !data.outings!.some((o) => o.stayId === r.id && !o.returned),
  )
  const active = data.outings!.filter((o) => !o.returned)
  function pass() {
    edit({
      title: 'Approve outing',
      action: 'pass',
      values: (f) => ({ ...Object.fromEntries(f), due: time(f, 'due') }),
      submit: 'Issue pass',
      fields: (
        <>
          <Pick
            label="Resident"
            name="stayId"
            options={residents.map((r) => ({ ...r, name: r.name + ' · ' + r.studentId }))}
          />
          <Field label="Destination" name="place" />
          <DateTime name="due" label="Expected return" />
          <small>Issue the pass at departure. The bed remains assigned until the resident returns.</small>
        </>
      ),
    })
  }
  return (
    <Section
      icon={DoorOpen}
      title="Outing passes"
      subtitle={active.length + ' away · ' + active.filter(overdue).length + ' late'}
      action={<Start title="Approve outing" onClick={pass} disabled={!residents.length} />}
    >
      {active.map((o) => (
        <Row
          key={o.id}
          title={o.name + ' · ' + o.studentId}
          status={overdue(o) ? 'Late return' : 'Out'}
          warn={overdue(o)}
          action={
            <button
              className="secondary"
              onClick={() =>
                edit({
                  title: 'Check in resident',
                  action: 'return',
                  meta: { id: o.id },
                  fields: (
                    <p>
                      {o.name} · Returning from {o.place}
                    </p>
                  ),
                  submit: 'Confirm return',
                })
              }
            >
              Check in
            </button>
          }
        >
          <p>
            {o.place} · Due {stamp(o.due)}
          </p>
          <small>
            Pass #{o.id} · Approved by {o.author} · {stamp(o.issued)}
          </small>
        </Row>
      ))}
      {!active.length && (
        <Empty>
          {residents.length
            ? 'All residents have returned.'
            : 'Assign a hostel bed before approving an outing.'}
        </Empty>
      )}
      <History
        name="Returned"
        items={data
          .outings!.filter((o) => o.returned)
          .reverse()
          .map((o) => (
            <Row
              key={o.id}
              title={o.name + ' · ' + o.place}
              status={o.returned! > o.due ? 'Returned late' : 'Returned'}
              warn={o.returned! > o.due}
            >
              <small>
                Pass #{o.id} · {o.author} · {stamp(o.issued)} · Due {stamp(o.due)}
              </small>
              <p>
                Checked in {stamp(o.returned!)} · {o.receivedBy}
              </p>
            </Row>
          ))}
      />
    </Section>
  )
}
function Discipline({ data, edit }: CareProps) {
  return (
    <Section
      icon={NotebookPen}
      title="Discipline reviews"
      subtitle="Open cases from Health & wellbeing. Review dates use UTC."
    >
      {data.cases!.map((c) => {
        const late = !!c.due && c.due < today()
        return (
          <Row
            key={c.id}
            title={c.name + ' · ' + c.studentId}
            status={!c.due ? 'Unassigned' : late ? 'Overdue' : c.due === today() ? 'Due today' : 'Assigned'}
            warn={!c.due || late}
            action={
              <button
                className="secondary"
                onClick={() =>
                  edit({
                    title: 'Assign case',
                    action: 'assign',
                    meta: { id: c.id, revision: c.revision },
                    fields: (
                      <>
                        <p>
                          {c.name} · {c.title}
                        </p>
                        <Pick name="ownerId" label="Case owner" current={c.ownerId} options={data.owners!} />
                        <label>
                          Review date (UTC)
                          <input
                            type="date"
                            name="due"
                            min={today()}
                            defaultValue={c.due ?? today()}
                            required
                          />
                        </label>
                      </>
                    ),
                    submit: 'Save assignment',
                  })
                }
              >
                {c.due ? 'Update assignment' : 'Assign case'}
              </button>
            }
          >
            <p>
              {displayDate(c.date)} · {c.title}
            </p>
            {c.due && (
              <>
                <p>
                  {c.owner} · Review {displayDate(c.due)}
                </p>
                <small>Assigned by {c.assignedBy}</small>
              </>
            )}
          </Row>
        )
      })}
      {!data.cases!.length && <Empty>No open discipline incidents.</Empty>}
    </Section>
  )
}

function Counseling({ data, edit }: CareProps) {
  function schedule() {
    edit({
      title: 'Recurring appointments',
      action: 'appointments',
      submit: 'Book series',
      message: 'Appointments scheduled',
      fields: (
        <>
          <Pick name="studentId" label="Student" options={data.students!} />
          <Field name="place" label="Meeting place" />
          <DateTime name="start" label="First appointment" />
          <label>
            Duration in minutes
            <input name="duration" type="number" min={15} max={120} step={5} defaultValue={30} required />
          </label>
          <label>
            Repeat
            <select name="period">
              <option value="7">Weekly</option>
              <option value="14">Every two weeks</option>
            </select>
          </label>
          <label>
            Number of appointments
            <input type="number" name="count" min={2} max={26} defaultValue={4} required />
          </label>
          <small>
            Classwell checks the student’s and counselor’s calendars before booking the entire series.
          </small>
        </>
      ),
      values: (f) => ({
        period: Number(f.get('period')),
        duration: Number(f.get('duration')),
        studentId: f.get('studentId'),
        place: f.get('place'),
        times: series(f, Number(f.get('period'))),
      }),
    })
  }
  return (
    <Section
      title="Counseling follow-ups"
      icon={CalendarDays}
      subtitle="Manage individual appointments and private notes in Health & wellbeing."
      action={<Start title="Book series" onClick={schedule} disabled={!data.students?.length} />}
    >
      {data.appointments!.map((r) => (
        <Row key={r.id} title={r.name + ' · ' + r.studentId}>
          <p>
            {stamp(r.startsAt)} · {r.duration} minutes · {r.place}
          </p>
        </Row>
      ))}
      {!data.appointments!.length && <Empty>No scheduled appointments.</Empty>}
    </Section>
  )
}
function Clinic({ data, edit }: CareProps) {
  const plans = data.medications!
  const slots = data.schedule!.filter(pending)
  const late = slots.filter(missed)
  const upcoming = slots.filter((d) => !missed(d))
  function schedule() {
    edit({
      title: 'Schedule doses',
      action: 'schedule',
      fields: (
        <>
          <label>
            Approved medication
            <select name="plan" required defaultValue="">
              <option value="" disabled>
                Choose…
              </option>
              {plans.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name} · {p.studentId} · {p.medication} · through {p.untilDate} (UTC)
                </option>
              ))}
            </select>
          </label>
          <DateTime label="First dose" name="start" />
          <label>
            Number of days
            <input type="number" name="count" min={1} max={90} defaultValue={1} required />
          </label>
          <small>
            One reminder per day at this time. For another daily time, create a separate schedule. Follow the
            approved directions.
          </small>
        </>
      ),
      values: (f) => {
        const plan = plans.find((p) => p.id === Number(f.get('plan')))!
        return { id: plan.id, revision: plan.revision, times: series(f, 1) }
      },
    })
  }
  function log(slot: Slot, given: boolean) {
    const plan = plans.find((p) => p.id === slot.medicationId)
    edit({
      title: given ? 'Log dose' : 'Record missed dose',
      action: given ? 'dose' : 'missed',
      meta: { id: slot.id, revision: slot.revision },
      fields: (
        <>
          <p>
            <strong>
              {slot.name} · {slot.studentId}
            </strong>
            <br />
            {slot.medication} · Due {stamp(slot.due)}
          </p>
          {plan && <p>{plan.directions}</p>}
          {given ? (
            <>
              <Field name="detail" label="Dose given" max={250} />
              <small>This records administration at the current time.</small>
            </>
          ) : (
            <Details label="Reason and follow-up taken" />
          )}
        </>
      ),
    })
  }
  function row(d: Slot) {
    const plan = plans.find((p) => p.id === d.medicationId)
    return (
      <Row
        key={d.id}
        title={d.name + ' · ' + d.studentId}
        status={missed(d) ? 'Follow-up needed' : due(d.due) ? 'Due now' : 'Scheduled'}
        warn={missed(d)}
        action={
          due(d.due) && (
            <>
              {plan && plan.untilDate >= today() && (
                <button className="primary" onClick={() => log(d, true)}>
                  Log dose
                </button>
              )}
              <button className="secondary" onClick={() => log(d, false)}>
                Record missed dose
              </button>
            </>
          )
        }
      >
        <p>
          {d.medication} · {stamp(d.due)}
        </p>
        <small>{plan?.directions || 'Permission ended. Only missed-dose follow-up is available.'}</small>
      </Row>
    )
  }
  return (
    <>
      <Section
        icon={Clock3}
        title="Missed-dose follow-up"
        subtitle="Unrecorded doses appear here 15 minutes after the scheduled time."
      >
        {late.map(row)}
        {!late.length && <Empty>No overdue doses.</Empty>}
      </Section>
      <Section
        icon={Pill}
        title="Medication schedule"
        subtitle={plans.length + ' current approvals'}
        action={<Start title="Schedule doses" disabled={!plans.length} onClick={schedule} />}
      >
        {upcoming.map(row)}
        {!upcoming.length && (
          <Empty>
            {plans.length
              ? 'No upcoming doses.'
              : 'Request parental approval in Health & wellbeing before scheduling.'}
          </Empty>
        )}
        <History
          name="Dose history"
          items={data
            .schedule!.filter((s) => s.given || s.skipped)
            .reverse()
            .map((s) => (
              <Row
                key={s.id}
                title={s.name + ' · ' + s.medication}
                status={s.given ? 'Given' : 'Missed'}
                warn={!s.given}
              >
                <small>
                  Due {stamp(s.due)} · Scheduled by {s.scheduledBy}
                </small>
                <p>{s.detail || s.reason}</p>
                <small>
                  {s.author || s.recordedBy} · {stamp(s.given || s.skipped!)}
                </small>
              </Row>
            ))}
        />
      </Section>
    </>
  )
}
function Followups(props: CareProps) {
  const { data } = props
  const sections = [
    ['Medication', data.schedule, Clinic],
    ['Counseling', data.appointments, Counseling],
    ['Discipline', data.cases, Discipline],
    ['Outings', data.outings, Residence],
    ['Visitors', data.bookings, Visitors],
  ] as const
  const visible = sections.filter(([, items]) => items)
  const [active, pick] = useState(selectedPanel)
  useEffect(clearPanel, [])
  const [tab, , Panel] = visible.find(([name]) => name === active) ?? visible[0]
  return (
    <>
      <Tabs current={tab} tabs={visible.map(([name]) => name)} pick={pick} />
      <Panel {...props} />
    </>
  )
}

type Shift = {
  id: number
  driverId: string
  driver: string
  route: string
  starts: string
  ends: string
  leg: string
  accepted: string | null
  cancelled: string | null
  cancelledBy: string | null
  author: string
  handover: string
  substitute: number
}
type Check = {
  id: number
  author: string
  created: string
  checks: string
  defect: string | null
  leg: string
  cleared: string | null
  clearedBy: string | null
  clearance: string | null
}
type Route = Person & {
  vehicle: string
  vehicleId: string
  plate: string
  regular: string | null
  driver: string | null
  history: Check[]
  pickup: string
  dropoff: string
}
type Roster = { routes: Route[]; drivers?: Person[]; shifts: Shift[]; items: string[] }
const legName = (leg: string) => (leg === 'pickup' ? 'Pickup' : 'Drop-off')
function ShiftForm({ data }: { data: Roster }) {
  const [now, startNow] = useState(false)
  return (
    <>
      <Pick name="routeId" label="Route" options={data.routes} />
      <Pick name="driverId" label="Approved transporter" options={data.drivers!} />
      <label>
        Shift
        <select name="leg">
          <option value="pickup">Pickup</option>
          <option value="dropoff">Drop-off</option>
        </select>
      </label>
      <label className="safe-check">
        <input type="checkbox" name="now" checked={now} onChange={(e) => startNow(e.target.checked)} />
        Start now
      </label>
      {!now && <DateTime name="starts" label="Start" />}
      <DateTime name="ends" label="End" />
      <Details label="Handover instructions" name="handover" />
      <small>
        The selected driver will have route access for this shift. The regular assignment resumes at the end.
        Keep shifts under 24 hours.
      </small>
    </>
  )
}
function Inspection({ items, route }: { items: string[]; route: Route }) {
  const [failed, setFailed] = useState<string[]>([])
  return (
    <>
      <p>
        {route.name} · {route.vehicle} · {route.plate}
      </p>
      <label>
        Trip
        <select name="leg">
          {route.pickup !== 'Outside assigned shift' && <option value="pickup">Pickup</option>}
          {route.dropoff !== 'Outside assigned shift' && <option value="dropoff">Drop-off</option>}
        </select>
      </label>
      {items.map((item, i) => (
        <label key={item} className="safe-inspection">
          {item}
          <select
            required
            name={'item' + i}
            defaultValue=""
            onChange={(e) =>
              setFailed(e.target.value === 'Fail' ? [...failed, item] : failed.filter((x) => x !== item))
            }
          >
            <option value="" disabled>
              Choose…
            </option>
            <option>Pass</option>
            <option>Fail</option>
          </select>
        </label>
      ))}
      {failed.length > 0 && <Details name="defect" label="Describe the failed items" />}
      <small>
        A failed check blocks departure until the fleet team records repairs and a new check passes. Saving
        the first check enables pre-trip checks for this route.
      </small>
    </>
  )
}
function Shifts({ data, school, edit }: { data: Roster } & Controls) {
  const [tab, pick] = useState('Shift roster')
  const manager = !!data.drivers
  function shift() {
    edit({
      title: 'Schedule shift',
      action: 'shift',
      fields: <ShiftForm data={data} />,
      values: (f) => ({
        routeId: f.get('routeId'),
        driverId: f.get('driverId'),
        starts: f.has('now') ? 'now' : time(f, 'starts'),
        ends: time(f, 'ends'),
        leg: f.get('leg'),
        handover: f.get('handover'),
      }),
    })
  }
  function inspect(r: Route) {
    edit({
      title: 'Pre-trip checklist',
      action: 'inspect',
      meta: { routeId: r.id, vehicleId: r.vehicleId },
      submit: 'Save inspection',
      fields: <Inspection items={data.items} route={r} />,
      values: (f) => ({
        leg: f.get('leg'),
        checks: data.items.map((_, i) => f.get('item' + i)),
        defect: f.get('defect'),
      }),
    })
  }
  function report(check: Check) {
    const answers = JSON.parse(check.checks) as string[]
    return (
      <Row
        key={check.id}
        title={legName(check.leg) + ' · ' + stamp(check.created)}
        status={!check.defect ? 'Passed' : check.cleared ? 'Cleared' : 'Open defect'}
        warn={!!check.defect && !check.cleared}
        action={
          manager &&
          check.defect &&
          !check.cleared && (
            <button
              className="secondary"
              onClick={() =>
                edit({
                  title: 'Clear defect',
                  action: 'clear',
                  meta: { id: check.id },
                  fields: (
                    <>
                      <p>{check.defect}</p>
                      <Details label="Repair and verification" name="clearance" />
                      <small>Another pre-trip check is required before departure.</small>
                    </>
                  ),
                })
              }
            >
              Clear defect
            </button>
          )
        }
      >
        <small>Inspected by {check.author}</small>
        {!!check.defect && (
          <p>
            <b>{data.items.filter((_, i) => answers[i] === 'Fail').join(', ')}</b> · {check.defect}
          </p>
        )}
        {check.cleared && (
          <>
            <p>{check.clearance}</p>
            <small>
              Cleared by {check.clearedBy} · {stamp(check.cleared)}
            </small>
          </>
        )}
        <details>
          <summary>Checklist</summary>
          {data.items.map((item, i) => (
            <small key={item}>
              {item} · {answers[i]}
            </small>
          ))}
        </details>
      </Row>
    )
  }
  function duty(s: Shift) {
    const active = due(s.starts) && !due(s.ends) && !s.cancelled
    return (
      <Row
        key={s.id}
        title={s.route + ' · ' + legName(s.leg)}
        status={
          s.cancelled
            ? 'Cancelled'
            : due(s.ends)
              ? 'Ended'
              : !active
                ? 'Scheduled'
                : s.accepted
                  ? 'On duty'
                  : 'Handover pending'
        }
        warn={active && !s.accepted}
        action={
          !s.cancelled &&
          !due(s.ends) && (
            <>
              {active && !s.accepted && school.user.id === s.driverId && (
                <button
                  className="primary"
                  onClick={() =>
                    edit({
                      action: 'accept',
                      title: 'Accept handover',
                      meta: { id: s.id },
                      fields: (
                        <>
                          <p>
                            <b>
                              {s.route} · {legName(s.leg)}
                            </b>
                          </p>
                          <p>{s.handover}</p>
                          <small>Complete your vehicle inspection before departure.</small>
                        </>
                      ),
                    })
                  }
                >
                  Accept handover
                </button>
              )}
              {manager && (
                <button
                  className="secondary"
                  onClick={() =>
                    edit({
                      action: 'cancelShift',
                      title: 'Cancel shift',
                      meta: { id: s.id },
                      fields: (
                        <p>
                          Cancel {s.driver}’s shift for {s.route}? The regular assignment will apply.
                        </p>
                      ),
                      submit: 'Confirm cancellation',
                    })
                  }
                >
                  Cancel shift
                </button>
              )}
            </>
          )
        }
      >
        <p>
          {s.driver}
          {!!s.substitute && ' · Substitute'}
        </p>
        <small>
          {stamp(s.starts)} – {stamp(s.ends)}
        </small>
        <p>{s.handover}</p>
        <small>
          Assigned by {s.author}
          {s.accepted ? ' · Accepted ' + stamp(s.accepted) : ''}
          {s.cancelled ? ' · Cancelled by ' + s.cancelledBy : ''}
        </small>
      </Row>
    )
  }
  const current = data.shifts.filter((s) => !s.cancelled && !due(s.ends)).reverse()
  const history = data.shifts.filter((s) => s.cancelled || due(s.ends))
  const tabs = ['Shift roster', 'Pre-trip checks']
  return (
    <>
      <Tabs tabs={tabs} current={tab} pick={pick} />
      {tab === tabs[0] ? (
        <Section
          icon={BusFront}
          title={manager ? 'Driver shifts' : 'My shifts'}
          subtitle={
            manager
              ? 'Schedule a regular driver or temporary cover for one leg.'
              : 'Accept the handover when your shift starts.'
          }
          action={
            manager && (
              <Start
                title="Schedule shift"
                onClick={shift}
                disabled={!data.drivers!.length || !data.routes.length}
              />
            )
          }
        >
          {current.map(duty)}
          {!current.length && (
            <Empty>
              {manager && !data.drivers!.length
                ? 'Add an enabled transporter first.'
                : 'No upcoming shifts. Regular assignments still apply.'}
            </Empty>
          )}
          <History name="Previous shifts" items={history.map(duty)} />
        </Section>
      ) : (
        <>
          {!data.routes.length && <Empty>No current routes. Refresh when your shift begins.</Empty>}
          {data.routes.map((r) => (
            <Section
              key={r.id}
              title={r.name}
              subtitle={[r.vehicle, r.plate].filter(Boolean).join(' · ') || 'No vehicle assigned'}
              icon={ClipboardCheck}
              action={
                <>
                  {manager && r.pickup === 'Optional' && (
                    <button
                      className="secondary"
                      onClick={() =>
                        edit({
                          title: 'Require checks',
                          action: 'require',
                          meta: { routeId: r.id },
                          fields: (
                            <p>
                              Require daily pre-trip checks for each leg on {r.name}? This remains enabled for
                              future trips.
                            </p>
                          ),
                        })
                      }
                    >
                      Require checks
                    </button>
                  )}
                  <Start title="Pre-trip checklist" disabled={!r.vehicleId} onClick={() => inspect(r)} />
                </>
              }
            >
              <Row title={r.driver || 'No assigned driver'}>
                <small>Regular driver · {r.regular || 'Unassigned'}</small>
                <div className="safe-legs">
                  {(['pickup', 'dropoff'] as const).map((leg) => (
                    <span
                      key={leg}
                      className={
                        'tone wb-badge ' +
                        (r[leg] === 'Ready' ? 'mint' : r[leg] === 'Optional' ? 'lilac' : 'peach')
                      }
                    >
                      {legName(leg)} · {r[leg]}
                    </span>
                  ))}
                </div>
              </Row>
              {r.history.filter((c) => c.defect && !c.cleared).map(report)}
              <History
                name="Inspection history"
                items={r.history.filter((c) => !c.defect || c.cleared).map(report)}
              />
            </Section>
          ))}
        </>
      )}
    </>
  )
}

const titles: Record<string, string> = {
  gate: 'Gate & pickup',
  safeguarding: 'Safeguarding',
  followups: 'Care & follow-up',
  shifts: 'Shifts & inspections',
}
export default function View({ page, data, school, navigate, write }: Actions & { page: string; data: any }) {
  const [editor, edit] = useState<Edit | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick(serverTime()), 30000)
    return () => window.clearInterval(timer)
  }, [])
  const close = () => edit(null)
  const props = { school, navigate, edit, data }
  const link =
    page === 'followups' ? 'wellbeing' : page === 'shifts' ? 'fleet' : page === 'gate' ? 'safety' : null
  return (
    <div className="wb-page safe-work">
      <div className="page-head">
        <h1>{titles[page]}</h1>
        {link && accessible(school.user, link) && (
          <button className="secondary" onClick={() => navigate(link)}>
            {link === 'wellbeing'
              ? 'Health & wellbeing'
              : link === 'fleet'
                ? 'Fleet & trips'
                : 'Contacts & pickup'}
            <ArrowRight />
          </button>
        )}
      </div>
      {page === 'gate' ? (
        <Gate {...props} />
      ) : page === 'safeguarding' ? (
        <Referrals {...props} />
      ) : page === 'followups' ? (
        <Followups {...props} />
      ) : (
        <Shifts {...props} />
      )}
      {editor && (
        <Modal close={close} title={editor.title}>
          <SubmitForm
            close={close}
            submit={editor.submit || editor.title}
            onSave={async (form) => {
              await write(
                'extensions',
                {
                  page,
                  action: editor.action,
                  ...editor.meta,
                  ...(editor.values?.(form) ?? Object.fromEntries(form)),
                },
                'POST',
                editor.message || 'Record saved',
              )
              close()
            }}
          >
            {editor.fields}
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}
