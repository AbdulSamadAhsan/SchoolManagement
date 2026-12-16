import { workFiles } from './work-files'
import { ShareButton } from './showcase'
import { useState, type ReactNode } from 'react'
import {
  Award,
  BookMarked,
  CheckCircle2,
  Circle,
  ClipboardList,
  Clock3,
  ExternalLink,
  FolderOpen,
  GraduationCap,
  Heart,
  Medal,
  Palette,
  Pencil,
  Plus,
  Printer,
  Sparkles,
  Trophy,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { displayAmount, displayDate, parseAmount, today } from './billing'
import { compare, request, serverTime, type Actions, type Entry, type State, type Write } from './model'
import { Modal, Empty } from './ui'
import { SubmitForm } from './forms'
import './studentlife.css'

type Plan = Entry & {
  subject: string
  date: string
  time: string
  duration: number
  notes: string
  done: boolean
}
type Project = Entry & {
  date: string
  category: string
  details: string
  url: string
  submissionId: string | null
}
type FeeTerms = {
  name: string
  sessionId: string
  sessionName: string
  dueDate: string
  amountMinor: number
}
type Application = {
  id: string
  studentId: string
  feeId: string | null
  feeName: string
  sessionName: string
  originalFee: FeeTerms | null
  currentFee: FeeTerms | null
  requiresReview: boolean
  basis: string
  statement: string
  requestedMinor: number
  awardedMinor: number | null
  adjustmentId: string | null
  status: 'Pending' | 'Approved' | 'Declined' | 'Withdrawn' | 'Voided' | 'Fee removed'
  response: string
  applied: string
}
type Club = Entry & {
  details: string
  schedule: string
  location: string
  capacity: number
  open: boolean
  enrolled: number
  registered: boolean
}
type Badge = Entry & {
  studentId: string
  reason: string
  points: number
  category: keyof typeof symbols
  issuer: string
  awarded: string
  revoked: string | null
}
type Reservation = {
  id: string
  studentId: string
  bookId: string | null
  title: string
  position: number | null
  requested: string
  status: 'Waiting' | 'Cancelled' | 'Issued'
  loanId: string | null
}
export interface StudentlifeState {
  studentlife?: {
    plans?: Plan[]
    portfolio?: Project[]
    clubs?: Club[]
    members?: { clubId: string; studentId: string; joined: string }[]
    scholarships?: Application[]
    badges: Badge[]
    reservations?: Reservation[]
    borrowed?: string[]
  }
}
type Props = Pick<Actions, 'school' | 'write'>
type Form = {
  title: string
  fields: ReactNode
  path: string
  message: string
  method?: 'PATCH' | 'DELETE'
  submit?: string
  data?: (form: FormData) => object
}
const stamp = (s: string) => new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const utcDay = (offset = 0) => new Date(serverTime() + offset * 86400000).toISOString().slice(0, 10)
const symbols = {
  Academic: GraduationCap,
  Kindness: Heart,
  Leadership: Medal,
  Sport: Trophy,
  Creativity: Palette,
}

function useEntry(write: Write) {
  const [entry, open] = useState<Form | null>(null)
  const close = () => open(null)
  const dialog = entry && (
    <Modal title={entry.title} close={close}>
      <SubmitForm
        submit={entry.submit || entry.title}
        danger={entry.method === 'DELETE'}
        close={close}
        onSave={async (form) => {
          await write(
            entry.path,
            entry.data ? entry.data(form) : Object.fromEntries(form),
            entry.method || 'POST',
            entry.message,
          )
          close()
        }}
      >
        {entry.fields}
      </SubmitForm>
    </Modal>
  )
  function remove(kind: 'task' | 'project' | 'activity', path: string, record: Entry) {
    open({
      title: 'Delete ' + kind,
      method: 'DELETE',
      path: path + '/' + record.id,
      message: 'Deleted successfully',
      fields: (
        <p>
          Delete <b>{record.name}</b>? This cannot be undone.
        </p>
      ),
    })
  }
  return { open, dialog, remove }
}

function Heading({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="panel-head sl-heading">
      <div>
        <h2>{title}</h2>
        <small>{hint}</small>
      </div>
      <div className="sl-actions">{children}</div>
    </div>
  )
}
function TextArea({
  label,
  name,
  value,
  max = 2000,
  optional = false,
}: {
  label: string
  name: string
  value?: string
  max?: number
  optional?: boolean
}) {
  return (
    <label>
      {label}
      {optional && <span className="muted"> (optional)</span>}
      <textarea
        name={name}
        className="sl-text"
        rows={3}
        maxLength={max}
        defaultValue={value}
        required={!optional}
      />
    </label>
  )
}

function Plans({ school, write }: Props) {
  const all = school.studentlife?.plans || []
  const [view, choose] = useState('All tasks')
  const plans = all.filter(
    (item) =>
      view === 'All tasks' ||
      (view === 'Completed'
        ? item.done
        : !item.done &&
          (view === 'Today' ? item.date === today() : view === 'Overdue' ? item.date < today() : true)),
  )
  const remaining = all.reduce((sum, t) => sum + (t.done ? 0 : t.duration), 0)
  const { open, dialog, remove } = useEntry(write)
  function editor(task?: Plan) {
    open({
      title: task ? 'Edit task' : 'Add task',
      path: task ? 'studyplans/' + task.id : 'studyplans',
      method: task ? 'PATCH' : undefined,
      message: task ? 'Task updated' : 'Task added',
      submit: task ? 'Save changes' : undefined,
      data: (form) => ({ ...Object.fromEntries(form), duration: Number(form.get('duration')) }),
      fields: (
        <>
          <label>
            Task title
            <input
              name="name"
              required
              maxLength={120}
              data-focus
              defaultValue={task?.name}
              placeholder="e.g. Review chapter 3"
            />
          </label>
          <label>
            Subject <span className="muted">(optional)</span>
            <input name="subject" maxLength={120} list="sl-subjects" defaultValue={task?.subject} />
            <datalist id="sl-subjects">
              {school.subjects.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          </label>
          <div className="sl-pair">
            <label>
              Date
              <input name="date" type="date" required defaultValue={task?.date || today()} />
            </label>
            <label>
              Time <span className="muted">(optional)</span>
              <input name="time" type="time" defaultValue={task?.time} />
            </label>
          </div>
          <label>
            Study minutes
            <input
              type="number"
              min={1}
              max={1440}
              name="duration"
              required
              defaultValue={task?.duration || 30}
            />
          </label>
          <TextArea label="Notes" name="notes" value={task?.notes} optional />
        </>
      ),
    })
  }
  return (
    <section className="panel">
      <Heading
        title="Personal study planner"
        hint={
          all.filter((t) => t.done).length +
          ' of ' +
          all.length +
          ' complete · ' +
          remaining +
          ' minutes left'
        }
      >
        <select aria-label="Show tasks" value={view} onChange={(e) => choose(e.target.value)}>
          {['All tasks', 'Open', 'Today', 'Overdue', 'Completed'].map((label) => (
            <option key={label}>{label}</option>
          ))}
        </select>
        <button className="primary" onClick={() => editor()}>
          <Plus />
          Add task
        </button>
      </Heading>
      <a href="#dispatch" className="text-btn">
        Study reminders · {school.dispatch?.preferences.study ? 'On' : 'Off'} · Open notification preferences
      </a>
      {all.length > 0 && (
        <progress
          className="sl-progress"
          aria-label="Completed tasks"
          value={all.filter((t) => t.done).length}
          max={all.length}
        />
      )}
      {!plans.length && (
        <Empty
          title={all.length ? 'No tasks match' : 'Your plan is empty'}
          hint={all.length ? 'Try another filter.' : 'Set aside time for reading, revision or practice.'}
        />
      )}
      {plans.map((task) => {
        const toggle = task.done ? 'Reopen task' : 'Mark complete'
        return (
          <article className="sl-row" key={task.id}>
            <div>
              <span
                className={'sl-status tone ' + (task.done ? 'mint' : task.date < today() ? 'pink' : 'blue')}
              >
                {task.done ? <CheckCircle2 size={14} /> : <Clock3 size={14} />}
                {task.done ? 'Completed' : task.date < today() ? 'Overdue' : 'Planned'} · {task.duration} min
              </span>
              <h3>{task.name}</h3>
              <small>{[task.subject, displayDate(task.date), task.time].filter(Boolean).join(' · ')}</small>
              {task.notes && <p>{task.notes}</p>}
            </div>
            <div className="sl-actions">
              <button
                className="secondary"
                onClick={() =>
                  open({
                    title: toggle,
                    path: 'studyplans/' + task.id,
                    method: 'PATCH',
                    message: task.done ? 'Task reopened' : 'Task completed',
                    data: () => ({ done: !task.done }),
                    fields: (
                      <p>
                        {toggle} for <b>{task.name}</b>?
                      </p>
                    ),
                  })
                }
              >
                {task.done ? <Circle /> : <CheckCircle2 />}
                {toggle}
              </button>
              <button className="icon-btn" aria-label={'Edit ' + task.name} onClick={() => editor(task)}>
                <Pencil />
              </button>
              <button className="text-btn danger" onClick={() => remove('task', 'studyplans', task)}>
                Delete
              </button>
            </div>
          </article>
        )
      })}
      {dialog}
    </section>
  )
}

function Portfolio({ school, write }: Props) {
  const projects = school.studentlife?.portfolio || []
  const { open, dialog, remove } = useEntry(write)
  const work = new Map(school.coursework?.map((w) => [w.id, w.title]))
  const submissions = new Map(
    school.submissions?.map((s) => [s.id, { ...s, title: work.get(s.courseworkId) || s.id }]),
  )
  function editor(project?: Project) {
    open({
      title: project ? 'Edit project' : 'Add project',
      path: project ? 'portfolios/' + project.id : 'portfolios',
      method: project ? 'PATCH' : undefined,
      submit: project ? 'Save changes' : undefined,
      message: project ? 'Project updated' : 'Project added',
      fields: (
        <>
          <label>
            Project title
            <input name="name" data-focus required maxLength={120} defaultValue={project?.name} />
          </label>
          <div className="sl-pair">
            <label>
              Category
              <input
                name="category"
                required
                maxLength={60}
                placeholder="e.g. Science"
                defaultValue={project?.category}
              />
            </label>
            <label>
              Project date
              <input type="date" required name="date" defaultValue={project?.date || today()} />
            </label>
          </div>
          <TextArea
            label="What did you create and learn?"
            name="details"
            value={project?.details}
            max={4000}
          />
          <label>
            Project link <span className="muted">(optional)</span>
            <input
              type="url"
              name="url"
              placeholder="https://"
              maxLength={1000}
              defaultValue={project?.url}
            />
          </label>
          {(submissions.size > 0 || project?.submissionId) && (
            <label>
              Linked submission
              <select name="submissionId" defaultValue={project?.submissionId || ''}>
                <option value="">None</option>
                {project?.submissionId && !submissions.has(project.submissionId) && (
                  <option value={project.submissionId}>{project.submissionId} · Archived</option>
                )}
                {[...submissions.values()].map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} · {s.id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      ),
    })
  }
  return (
    <section className="panel sl-portfolio">
      <Heading title="Digital portfolio" hint={school.user.name + ' · Private unless shared'}>
        <ShareButton projects={projects} />
        <button className="secondary" disabled={!projects.length} onClick={() => window.print()}>
          <Printer />
          Print / Save PDF
        </button>
        <button className="primary" onClick={() => editor()}>
          <Plus />
          Add project
        </button>
      </Heading>
      {!projects.length && (
        <Empty title="No projects yet" hint="Collect your work, reflections and links here." />
      )}
      {projects.map((project) => {
        const work = project.submissionId && submissions.get(project.submissionId)
        return (
          <article className="sl-row" key={project.id}>
            <div>
              <span className="sl-status tone lilac">{project.category}</span>
              <h3>{project.name}</h3>
              <small>{displayDate(project.date)}</small>
              <p>{project.details}</p>
              {project.url && (
                <a href={project.url} className="sl-link" target="_blank" rel="noreferrer noopener">
                  <ExternalLink size={14} />
                  {project.url}
                </a>
              )}
              {work && (
                <details>
                  <summary>Submission · {work.title}</summary>
                  <p>{work.details}</p>
                  {workFiles(work).map((file) => (
                    <small key={file.id}>Attachment in Homework & assignments · {file.name}</small>
                  ))}
                </details>
              )}
            </div>
            <div className="sl-actions">
              <button className="secondary" onClick={() => editor(project)}>
                Edit project
              </button>
              <button className="text-btn danger" onClick={() => remove('project', 'portfolios', project)}>
                Delete
              </button>
            </div>
          </article>
        )
      })}
      {dialog}
    </section>
  )
}

function feeDescription(fee: FeeTerms) {
  return [fee.name, fee.sessionName, displayAmount(fee.amountMinor), 'due ' + displayDate(fee.dueDate)].join(' · ')
}

function FeeComparison({ application }: { application: Application }) {
  const { originalFee, currentFee, feeName, sessionName } = application
  if (!currentFee) return null
  return (
    <div className="sl-fee-review">
      <b>{originalFee ? 'Fee changed since application' : 'Original fee details incomplete'}</b>
      <p>
        <b>At application</b>{' '}
        {originalFee
          ? feeDescription(originalFee)
          : feeName + ' · ' + sessionName + ' · Amount and due date were not recorded.'}
      </p>
      <p><b>Current fee</b> {feeDescription(currentFee)}</p>
    </div>
  )
}

function eligibleFees(school: State) {
  const pending = new Set(
    school.studentlife?.scholarships?.filter((entry) => entry.status === 'Pending').map((entry) => entry.feeId),
  )
  return (school.online?.balances || []).filter((fee) => !pending.has(fee.feeId))
}

function ScholarshipApplication({ school, write, close }: Props & { close: () => void }) {
  const [choices, setChoices] = useState(() => eligibleFees(school))
  const [version, setVersion] = useState(0)

  async function submit(form: FormData) {
    const selected = choices.find((fee) => fee.feeId === form.get('feeId'))
    if (!selected) throw new Error('Select an outstanding fee.')
    const { feeId, name, sessionId, sessionName, dueDate, balanceMinor } = selected
    try {
      await write(
        'scholarships',
        {
          ...Object.fromEntries(form),
          requestedMinor: parseAmount(form.get('requestedMinor')),
          expectedFee: { feeId, name, sessionId, sessionName, dueDate, balanceMinor },
        },
        'POST',
        'Application sent',
      )
      close()
    } catch (error) {
      const { status, message } = error as Error & { status?: number }
      if (status !== 404 && !(status === 409 && message.startsWith('The selected fee changed.'))) throw error
      const latest = await request('state')
      if (latest.user?.id !== school.user.id) throw error
      const updated = eligibleFees(latest)
      setChoices(updated)
      // Reset only the selector. Preserve the statement, category and amount.
      setVersion((previous) => previous + 1)
      throw new Error(
        updated.length
          ? 'The fee changed. Review the updated list and select a fee again. Your application was not sent.'
          : 'No eligible fees remain. Your application was not sent.',
      )
    }
  }

  return (
    <Modal title="Apply for scholarship" close={close}>
      <SubmitForm submit="Submit application" onSave={submit} close={close} disabled={!choices.length}>
        <label>
          Outstanding fee
          <select key={version} name="feeId" data-focus required defaultValue="">
            <option value="">Select a fee</option>
            {choices.map((b) => (
              <option key={b.feeId} value={b.feeId}>
                {b.name} · {b.sessionName} · {displayDate(b.dueDate)} · {displayAmount(b.balanceMinor)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Scholarship category
          <select name="basis">
            {['Financial need', 'Academic merit', 'Sports', 'Other'].map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <label>
          Requested amount
          <input name="requestedMinor" inputMode="decimal" required placeholder="0.00" />
        </label>
        <TextArea label="Application statement" name="statement" />
      </SubmitForm>
    </Modal>
  )
}

function Scholarships({ school, write }: Props) {
  const admin = school.user.role === 'admin'
  const applications = school.studentlife?.scholarships || []
  const balances = school.online?.balances || []
  const eligible = eligibleFees(school)
  const { open, dialog } = useEntry(write)
  const [applying, setApplying] = useState(false)
  const [filter, setFilter] = useState('')
  const shown = applications.filter((a) => !filter || a.status === filter)
  function review(entry: Application, approve: boolean, limit: number) {
    open({
      title: approve ? 'Award scholarship' : 'Decline application',
      path: 'scholarships/' + entry.id,
      method: 'PATCH',
      message: approve ? 'Scholarship applied to fee' : 'Application declined',
      data: (form) => ({
        status: approve ? 'Approved' : 'Declined',
        response: form.get('response'),
        ...(approve && { amountMinor: parseAmount(form.get('amountMinor')) }),
        ...(approve && form.has('confirmFee') && { reviewedFee: entry.currentFee }),
      }),
      fields: (
        <>
          <p>
            <b>{student(entry.studentId)}</b> · {entry.feeId}
            {!entry.requiresReview && entry.currentFee && ' · ' + feeDescription(entry.currentFee)}
          </p>
          {entry.requiresReview && <FeeComparison application={entry} />}
          {approve && entry.requiresReview && (
            <label className="sl-confirm-fee">
              <input type="checkbox" name="confirmFee" required data-focus />
              I reviewed the fee details and confirm this award applies to the current fee.
            </label>
          )}
          {approve && (
            <label>
              Award amount
              <input
                name="amountMinor"
                data-focus={entry.requiresReview ? undefined : true}
                inputMode="decimal"
                required
                defaultValue={(limit / 100).toFixed(2)}
              />
              <small>This will immediately reduce the outstanding fee by up to {displayAmount(limit)}.</small>
            </label>
          )}
          <TextArea label="Response" name="response" max={1000} optional />
        </>
      ),
    })
  }
  function student(id: string) {
    return school.students.find((s) => s.id === id)?.name || id
  }
  return (
    <section className="panel">
      <Heading
        title="Scholarship applications"
        hint={
          admin
            ? 'Review requests and apply awards directly to student fees.'
            : eligible.length
              ? 'Request aid for an unpaid fee in any session.'
              : 'You have no outstanding fees eligible for another application.'
        }
      >
        {!!applications.length && (
          <select aria-label="Application status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            {[...new Set(applications.map((a) => a.status))].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {!admin && (
          <button className="primary" disabled={!eligible.length} onClick={() => setApplying(true)}>
            Apply for scholarship
          </button>
        )}
      </Heading>
      {!shown.length && <Empty title="No applications found" />}
      {shown.map((a) => {
        const fee = balances.find((b) => b.feeId === a.feeId)
        const limit = Math.min(a.requestedMinor, fee?.balanceMinor || 0)
        return (
          <article className="sl-row" key={a.id}>
            <div>
              <span
                className={
                  'sl-status tone ' +
                  (a.status === 'Approved' ? 'mint' : a.status === 'Pending' ? 'yellow' : 'lilac')
                }
              >
                {a.status}
              </span>
              <h3>
                {admin && student(a.studentId) + ' · '}
                {a.feeName}
              </h3>
              <small>
                {a.sessionName} · {a.basis} · {a.id} · {stamp(a.applied)}
              </small>
              {a.requiresReview && <FeeComparison application={a} />}
              <p>
                Requested {displayAmount(a.requestedMinor)}
                {a.status === 'Pending' && ' · Outstanding ' + displayAmount(fee?.balanceMinor || 0)}
              </p>
              <p>{a.statement}</p>
              {a.awardedMinor && (
                <p>
                  <b>
                    {a.status === 'Voided' ? 'Voided' : 'Awarded'} {displayAmount(a.awardedMinor)}
                  </b>{' '}
                  · {a.adjustmentId}
                  {a.currentFee && <small>Fee at approval · {feeDescription(a.currentFee)}</small>}
                </p>
              )}
              {a.response && (
                <p>
                  <b>Response</b> · {a.response}
                </p>
              )}
              {fee?.pending && a.status === 'Pending' && (
                <small>Waiting for the online payment to be resolved.</small>
              )}
            </div>
            {a.status === 'Pending' && (
              <div className="sl-actions">
                {admin ? (
                  <>
                    <button
                      className="primary"
                      disabled={!a.currentFee || !limit || fee?.pending}
                      onClick={() => review(a, true, limit)}
                    >
                      Award scholarship
                    </button>
                    <button className="secondary" onClick={() => review(a, false, 0)}>
                      Decline
                    </button>
                  </>
                ) : (
                  <button
                    className="secondary"
                    onClick={() =>
                      open({
                        title: 'Withdraw application',
                        method: 'PATCH',
                        path: 'scholarships/' + a.id,
                        fields: (
                          <p>
                            Withdraw the application for <b>{a.feeName}</b>?
                          </p>
                        ),
                        message: 'Application withdrawn',
                        data: () => ({ status: 'Withdrawn' }),
                      })
                    }
                  >
                    Withdraw
                  </button>
                )}
              </div>
            )}
          </article>
        )
      })}
      {applying && <ScholarshipApplication school={school} write={write} close={() => setApplying(false)} />}
      {dialog}
    </section>
  )
}

function Clubs({ school, write }: Props) {
  const admin = school.user.role === 'admin'
  const clubs = school.studentlife?.clubs || []
  const members = school.studentlife?.members || []
  const { open, dialog, remove } = useEntry(write)
  const [roster, setRoster] = useState('')
  const names = new Map(school.students.map((s) => [s.id, s.name]))
  function editor(club?: Club) {
    open({
      title: club ? 'Edit activity' : 'Add activity',
      path: club ? 'clubs/' + club.id : 'clubs',
      method: club ? 'PATCH' : undefined,
      submit: club ? 'Save changes' : undefined,
      message: club ? 'Activity updated' : 'Activity added',
      data: (form) => ({
        ...Object.fromEntries(form),
        capacity: Number(form.get('capacity')),
        open: form.get('open') === 'yes',
      }),
      fields: (
        <>
          <label>
            Activity name
            <input
              name="name"
              required
              data-focus
              maxLength={120}
              placeholder="e.g. Robotics club"
              defaultValue={club?.name}
            />
          </label>
          <label>
            Schedule
            <input
              name="schedule"
              required
              maxLength={120}
              placeholder="e.g. Fridays, 3–4 pm"
              defaultValue={club?.schedule}
            />
          </label>
          <label>
            Location
            <input name="location" required maxLength={120} defaultValue={club?.location} />
          </label>
          <div className="sl-pair">
            <label>
              Capacity
              <input
                name="capacity"
                required
                type="number"
                min={club?.enrolled || 1}
                max={10000}
                defaultValue={club?.capacity || 20}
              />
            </label>
            <label>
              Registration
              <select name="open" defaultValue={club?.open === false ? 'no' : 'yes'}>
                <option value="yes">Open</option>
                <option value="no">Closed</option>
              </select>
            </label>
          </div>
          <TextArea name="details" label="Description" optional value={club?.details} />
        </>
      ),
    })
  }
  function register(club: Club) {
    const label = club.registered ? 'Leave activity' : 'Register'
    open({
      title: label,
      method: 'PATCH',
      path: 'clubs/' + club.id,
      message: club.registered ? 'Registration cancelled' : 'Registration confirmed',
      fields: (
        <p>
          {club.registered ? 'Leave' : 'Register for'} <b>{club.name}</b> · {club.schedule}?
        </p>
      ),
      data: () => ({ action: club.registered ? 'leave' : 'join' }),
    })
  }
  return (
    <section className="panel">
      <Heading
        title="Extracurricular activities"
        hint={
          admin
            ? 'Publish activities and manage student rosters.'
            : 'Registration is confirmed immediately while spaces remain.'
        }
      >
        {admin && (
          <button className="primary" onClick={() => editor()}>
            <Plus />
            Add activity
          </button>
        )}
      </Heading>
      {!clubs.length && <Empty title="No activities yet" />}
      {clubs.map((club) => {
        const room = club.capacity - club.enrolled
        return (
          <div key={club.id}>
            <article className="sl-row">
              <div>
                <span
                  className={
                    'sl-status tone ' + (club.registered ? 'mint' : room && club.open ? 'blue' : 'lilac')
                  }
                >
                  {club.registered
                    ? 'Registered'
                    : !club.open
                      ? 'Closed'
                      : !room
                        ? 'Full'
                        : room + ' spots left'}
                </span>
                <h3>{club.name}</h3>
                <small>
                  {club.schedule} · {club.location} · {club.enrolled} / {club.capacity} registered
                </small>
                {club.details && <p>{club.details}</p>}
              </div>
              <div className="sl-actions">
                {admin ? (
                  <>
                    <button
                      className="secondary"
                      aria-expanded={roster === club.id}
                      onClick={() => setRoster(roster === club.id ? '' : club.id)}
                    >
                      Roster ({club.enrolled})
                    </button>
                    <button className="text-btn" onClick={() => editor(club)}>
                      Edit
                    </button>
                    {!club.enrolled && (
                      <button className="text-btn danger" onClick={() => remove('activity', 'clubs', club)}>
                        Delete
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    className={club.registered ? 'secondary' : 'primary'}
                    disabled={!club.registered && (!room || !club.open)}
                    onClick={() => register(club)}
                  >
                    {club.registered ? 'Leave activity' : 'Register'}
                  </button>
                )}
              </div>
            </article>
            {admin && roster === club.id && (
              <div className="sl-roster">
                {!club.enrolled && <small>No registrations yet.</small>}
                {members
                  .filter((m) => m.clubId === club.id)
                  .map((m) => (
                    <div key={m.studentId}>
                      <span>
                        {names.get(m.studentId)} · {m.studentId}
                        <small>Joined {stamp(m.joined)}</small>
                      </span>
                      <button
                        className="text-btn danger"
                        onClick={() =>
                          open({
                            title: 'Remove registration',
                            method: 'PATCH',
                            path: 'clubs/' + club.id,
                            message: 'Registration removed',
                            fields: (
                              <p>
                                Remove {names.get(m.studentId)} from {club.name}?
                              </p>
                            ),
                            data: () => ({ action: 'remove', studentId: m.studentId }),
                          })
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )
      })}
      {dialog}
    </section>
  )
}

function Badges({ school, write }: Props) {
  const student = school.user.role === 'student'
  const eligible = school.user.role === 'teacher' ? school.teaching?.students || [] : school.students
  const [studentId, select] = useState('')
  const badges = (school.studentlife?.badges || []).filter((b) => !studentId || b.studentId === studentId)
  const { open, dialog } = useEntry(write)
  const options = [...eligible].sort(compare).map((s) => (
    <option key={s.id} value={s.id}>
      {s.name} · {s.id}
    </option>
  ))
  const total = badges.filter((b) => !b.revoked).reduce((n, b) => n + b.points, 0)
  function award() {
    open({
      title: 'Award badge',
      path: 'badges',
      message: 'Achievement awarded',
      data: (form) => ({ ...Object.fromEntries(form), points: Number(form.get('points')) }),
      fields: (
        <>
          <label>
            Student
            <select name="studentId" data-focus required defaultValue={studentId}>
              <option value="">Select student</option>
              {options}
            </select>
          </label>
          <label>
            Badge title
            <input name="name" required maxLength={120} placeholder="e.g. Reading champion" />
          </label>
          <div className="sl-pair">
            <label>
              Category
              <select name="category">
                {Object.keys(symbols).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Reward points
              <input type="number" min={1} max={10000} name="points" required defaultValue={10} />
            </label>
          </div>
          <TextArea name="reason" label="Reason" max={500} />
        </>
      ),
    })
  }
  return (
    <section className="panel">
      <Heading
        title="Achievement badges & rewards"
        hint={
          !student && !options.length
            ? 'No eligible students yet.'
            : total + ' reward points · ' + badges.filter((b) => !b.revoked).length + ' badges'
        }
      >
        {!student && (
          <>
            <select aria-label="Filter by student" value={studentId} onChange={(e) => select(e.target.value)}>
              <option value="">All students</option>
              {options}
            </select>
            <button className="primary" disabled={!options.length} onClick={award}>
              <Award />
              Award badge
            </button>
          </>
        )}
      </Heading>
      {!badges.length && (
        <Empty
          title="No badges yet"
          hint={student ? 'Badges awarded by teachers and administrators will appear here.' : undefined}
        />
      )}
      {!!badges.length && (
        <div className="sl-badges">
          {badges.map((b) => {
            const Icon = symbols[b.category]
            const tone = {
              Academic: 'blue',
              Leadership: 'lilac',
              Kindness: 'pink',
              Creativity: 'mint',
              Sport: 'yellow',
            }[b.category]
            return (
              <article key={b.id}>
                <span className={'entry-icon tone ' + tone}>
                  <Icon size={21} />
                </span>
                <b>{b.name}</b>
                {!student && (
                  <small>
                    {eligible.find((s) => s.id === b.studentId)?.name} · {b.studentId}
                  </small>
                )}
                <span className="sl-score">
                  {b.revoked ? 'Revoked' : '+' + b.points + ' points'} · {b.category}
                </span>
                <p>{b.reason}</p>
                <small>
                  By {b.issuer} · {stamp(b.awarded)}
                </small>
                {!student && !b.revoked && (
                  <button
                    className="text-btn danger"
                    onClick={() =>
                      open({
                        title: 'Revoke badge',
                        method: 'PATCH',
                        path: 'badges/' + b.id,
                        fields: (
                          <p>
                            Remove <b>{b.name}</b> and its {b.points} points from this student?
                          </p>
                        ),
                        data: () => ({ revoke: true }),
                        message: 'Badge revoked',
                      })
                    }
                  >
                    Revoke
                  </button>
                )}
              </article>
            )
          })}
        </div>
      )}
      {dialog}
    </section>
  )
}

export function ReservationDesk({ school, write }: Props) {
  const admin = school.user.role === 'admin'
  const entries = school.studentlife?.reservations || []
  const borrowed = school.studentlife?.borrowed || []
  const onShelf = new Map((school.services?.catalog || []).map((book) => [book.id, book.onShelf]))
  if (admin) {
    for (const book of school.books || []) onShelf.set(book.id, book.copies)
    for (const loan of school.loans || [])
      if (!loan.returnedDate) onShelf.set(loan.bookId, (onShelf.get(loan.bookId) || 0) - 1)
  }
  const [filter, setFilter] = useState('')
  const [query, search] = useState('')
  const { open, dialog } = useEntry(write)
  const people = new Map(school.students.map((s) => [s.id, s.name]))
  const books = (school.services?.catalog || []).filter(
    (book) =>
      !borrowed.includes(book.id) && !entries.some((e) => e.status === 'Waiting' && e.bookId === book.id),
  )
  const shown = entries.filter(
    (e) =>
      (!filter || e.status === filter) &&
      [e.title, e.id, e.studentId, people.get(e.studentId)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  function reserve() {
    open({
      title: 'Reserve book',
      path: 'reservations',
      message: 'Book reserved',
      fields: (
        <>
          <label>
            Book
            <select name="bookId" required defaultValue="" data-focus>
              <option value="">Select a book</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.author || b.id} · {b.available} available now · {b.onShelf} on shelf
                </option>
              ))}
            </select>
          </label>
          <small>
            Requests are filled in order. Check your queue position here before visiting the library.
          </small>
        </>
      ),
    })
  }
  function cancel(entry: Reservation) {
    open({
      title: 'Cancel reservation',
      method: 'PATCH',
      path: 'reservations/' + entry.id,
      message: 'Reservation cancelled',
      fields: (
        <p>
          Release this place in the queue for <b>{entry.title}</b>?
        </p>
      ),
      data: () => ({ action: 'cancel' }),
    })
  }
  function issue(entry: Reservation) {
    open({
      title: 'Issue reserved book',
      method: 'PATCH',
      path: 'reservations/' + entry.id,
      message: 'Book issued',
      fields: (
        <>
          <p>
            Issue <b>{entry.title}</b> to {people.get(entry.studentId)} · {entry.studentId} today?
          </p>
          <label>
            Due date
            <input type="date" name="dueDate" required min={utcDay()} defaultValue={utcDay(14)} />
          </label>
        </>
      ),
      data: (form) => ({ action: 'issue', dueDate: form.get('dueDate') }),
    })
  }
  return (
    <div className="sl-reservations">
      <Heading
        title="Book reservations"
        hint={
          admin
            ? 'Issue a copy to the next student in line. Returns release copies automatically.'
            : books.length
              ? 'Reserve a library book or join its waiting list.'
              : 'No additional titles are available to reserve.'
        }
      >
        {!admin && (
          <button className="primary" disabled={!books.length} onClick={reserve}>
            <BookMarked />
            Reserve book
          </button>
        )}
      </Heading>
      {!!entries.length && (
        <div className="sl-reserve-tools">
          <input
            type="search"
            aria-label="Search reservations"
            placeholder={admin ? 'Title, student or ID' : 'Title or ID'}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select aria-label="Reservation status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            {['Waiting', 'Issued', 'Cancelled'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
      )}
      {!shown.length && <Empty title="No reservations found" />}
      {shown.map((e) => {
        const ready = e.position && e.position <= (onShelf.get(e.bookId || '') || 0)
        return (
          <article key={e.id} className="sl-row">
            <div>
              <span className={'sl-status tone ' + (ready ? 'mint' : e.position ? 'yellow' : 'lilac')}>
                {ready ? 'Ready for pickup' : e.position ? 'Position ' + e.position : e.status}
              </span>
              <h3>{e.title}</h3>
              {admin && (
                <p>
                  {people.get(e.studentId)} · {e.studentId}
                </p>
              )}
              <small>
                {e.id} · {stamp(e.requested)}
                {e.loanId && ' · ' + e.loanId}
              </small>
            </div>
            {e.status === 'Waiting' && (
              <div className="sl-actions">
                {admin && (
                  <button className="primary" disabled={!ready} onClick={() => issue(e)}>
                    Issue reserved book
                  </button>
                )}
                <button className="secondary" onClick={() => cancel(e)}>
                  Cancel reservation
                </button>
              </div>
            )}
          </article>
        )
      })}
      {dialog}
    </div>
  )
}

const tabs = {
  'Study planner': [ClipboardList, Plans],
  Portfolio: [FolderOpen, Portfolio],
  Scholarships: [GraduationCap, Scholarships],
  Activities: [UsersRound, Clubs],
  'Badges & rewards': [Sparkles, Badges],
  Reservations: [BookMarked, ReservationDesk],
} satisfies Record<string, [LucideIcon, (props: Props) => ReactNode]>
type Tab = keyof typeof tabs

export function StudentLife({ school, write }: Actions) {
  const { role } = school.user
  const sections = (Object.keys(tabs) as Tab[]).filter((name) =>
    role === 'teacher'
      ? name === 'Badges & rewards'
      : role === 'student' || !['Study planner', 'Portfolio'].includes(name),
  )
  const [tab, choose] = useState<Tab>(sections[0])
  const [, Section] = tabs[tab]
  return (
    <div className="sl-page">
      <div className="page-head">
        <h1>Student life</h1>
      </div>
      {sections.length > 1 && (
        <div className="panel sl-tabs">
          {sections.map((name) => {
            const [Icon] = tabs[name]
            return (
              <button key={name} aria-pressed={tab === name} onClick={() => choose(name)}>
                <Icon size={17} />
                {name}
              </button>
            )
          })}
        </div>
      )}
      <div className={tab === 'Reservations' ? 'panel sl-content' : 'sl-content'}>
        <Section school={school} write={write} />
      </div>
    </div>
  )
}
