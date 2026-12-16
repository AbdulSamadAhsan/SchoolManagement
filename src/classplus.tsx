import { useState, type ReactNode } from 'react'
import {
  BookOpenCheck,
  ClipboardList,
  FolderHeart,
  MessageSquare,
  Plus,
  Search,
  UsersRound,
} from 'lucide-react'
import { displayDate } from './billing'
import { SubmitForm } from './forms'
import { serverTime, type Actions, type Write } from './model'
import { Empty, Modal } from './ui'
import './classplus.css'

interface Person {
  id: string
  name: string
}
interface Version {
  id: number
  revision: number
}
interface Note {
  author: string
  createdAt: string
  note: string
}
interface Review {
  id: number
  teacher: string
  reviewer: string
  date: string
  due: string
  closed?: string
  focus: string
  observations: string
  nextStep: string
  notes: Note[]
}
interface Department extends Version {
  name: string
  headId?: string
  head?: string
  objective: string
  archived: number
  subjects: Person[]
  teachers: (Person & {
    summary?: { name: string; posts: number; quizzes: number; planned: number; taught: number }[]
  })[]
  notes: Note[]
  reviews: Review[]
}
interface Departments {
  manage: boolean
  all: boolean
  departments: Department[]
  heads: Person[]
  subjects: Person[]
  teachers: (Person & { subjectIds: string[] })[]
}
interface PlanEvent {
  id: number
  author: string
  date: string
  kind: string
  note: string
  goal: number | null
  progress: number
  minutes: number
}
interface Plan extends Version {
  student: string
  studentId: string
  className: string
  title: string
  reviewDate: string
  status: 'Draft' | 'Active' | 'Completed'
  teachers: Person[]
  accommodations: string
  goals: string[]
  weeklyMinutes: number
  events: PlanEvent[]
}
interface Plans {
  manage: boolean
  plans: Plan[]
  students: (Person & { classId: string; className: string })[]
  teachers: (Person & { classId: string })[]
}
interface Prompt {
  title: string
  action: string
  record?: Version
  fields: ReactNode
  submit: string
  wide?: boolean
  reviewId?: number
}
const date = (offset = 0) => new Date(serverTime() + offset * 86400000).toISOString().slice(0, 10)
const names = (items: Person[]) => items.map((x) => x.name).join(', ')
const overdue = (day: string) => day <= date()

function usePrompt(page: string, write: Write) {
  const [prompt, show] = useState<Prompt>()
  const close = () => show(undefined)
  const modal = prompt && (
    <Modal title={prompt.title} close={close} wide={prompt.wide}>
      <SubmitForm
        close={close}
        submit={prompt.submit}
        onSave={async (form) => {
          const data: Record<string, unknown> = {
            page,
            action: prompt.action,
            id: prompt.record?.id,
            revision: prompt.record?.revision,
            reviewId: prompt.reviewId,
          }
          for (const [name, value] of form.entries())
            data[name] = ['progress', 'goal', 'minutes', 'weeklyMinutes'].includes(name)
              ? Number(value)
              : value
          if (['create', 'update'].includes(prompt.action)) {
            data.teacherIds = form.getAll('teacherIds')
            if (page === 'departments') data.subjectIds = form.getAll('subjectIds')
            else data.goals = form.getAll('goals')
          }
          await write(
            'extensions',
            data,
            'POST',
            page === 'departments' ? 'Department saved' : 'Learning plan saved',
          )
          close()
        }}
      >
        {prompt.fields}
      </SubmitForm>
    </Modal>
  )
  return { show, modal }
}

function Writing({
  label,
  name = 'note',
  value,
  max = 2000,
}: {
  label: string
  name?: string
  value?: string
  max?: number
}) {
  return (
    <label>
      {label}
      <textarea className="clp-writing" name={name} defaultValue={value} rows={3} required maxLength={max} />
    </label>
  )
}
function People({
  options,
  selected,
  label,
  hint,
}: {
  options: Person[]
  selected: Person[]
  label: string
  hint: string
}) {
  return (
    <fieldset className="clp-people">
      <legend>{label}</legend>
      {options.length ? (
        options.map((person) => (
          <label key={person.id}>
            <input
              type="checkbox"
              name="teacherIds"
              value={person.id}
              defaultChecked={selected.some((t) => t.id === person.id)}
            />
            {person.name} · {person.id}
          </label>
        ))
      ) : (
        <small>{hint}</small>
      )}
    </fieldset>
  )
}
function DepartmentForm({ data, item }: { data: Departments; item?: Department }) {
  const [subjects, set] = useState(item?.subjects.map((s) => s.id) || [])
  const eligible = data.teachers.filter((t) => t.subjectIds.some((id) => subjects.includes(id)))
  return (
    <>
      <label>
        Department name
        <input data-focus required name="name" maxLength={120} defaultValue={item?.name} />
      </label>
      {data.all && (
        <label>
          Department head
          <select name="headId" defaultValue={item?.headId || ''}>
            <option value="">Administrator</option>
            {data.heads.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.id}
              </option>
            ))}
          </select>
          {!data.heads.length && <small>Add a Department Head in staff access to assign a lead.</small>}
        </label>
      )}
      <Writing label="Academic objective" name="objective" value={item?.objective} max={1000} />
      <fieldset className="clp-people">
        <legend>Subjects</legend>
        {data.subjects.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              name="subjectIds"
              value={s.id}
              checked={subjects.includes(s.id)}
              onChange={(e) =>
                set(e.target.checked ? [...subjects, s.id] : subjects.filter((id) => id !== s.id))
              }
            />
            {s.name}
          </label>
        ))}
      </fieldset>
      <People
        label="Department teachers"
        options={eligible}
        selected={item?.teachers || []}
        hint="Select a subject linked to a teacher."
      />
      <small>Members can read team notes. Each teacher sees only their own academic reviews.</small>
    </>
  )
}
function Notes({ notes }: { notes: Note[] }) {
  return (
    <div className="clp-timeline">
      {notes.map((n, i) => (
        <div key={i}>
          <small>
            {n.author} · {new Date(n.createdAt).toLocaleString()}
          </small>
          <p>{n.note}</p>
        </div>
      ))}
    </div>
  )
}
function DepartmentPage({ data, write }: { data: Departments; write: Write }) {
  const { show, modal } = usePrompt('departments', write)
  const [selected, set] = useState(0)
  const [tab, choose] = useState('Teachers')
  const { departments, manage } = data
  const item = departments.find((d) => d.id === selected) || departments[0]
  const editor = (record?: Department) =>
    show({
      title: record ? 'Edit department' : 'New department',
      action: record ? 'update' : 'create',
      fields: <DepartmentForm item={record} data={data} />,
      record,
      submit: 'Save department',
      wide: true,
    })
  const note = (review?: Review, close = false) =>
    show({
      title: close ? 'Close review' : review ? 'Review response' : 'New team note',
      action: close ? 'close' : 'note',
      record: item,
      reviewId: review?.id,
      submit: close ? 'Close review' : 'Post note',
      fields: (
        <>
          <p>
            {review
              ? review.teacher + ' · ' + review.focus
              : item.name + ' · All department members can read this note.'}
          </p>
          <Writing label={close ? 'Follow-up outcome' : 'Note'} />
        </>
      ),
    })
  const review = (teacher: Person) =>
    show({
      title: 'Academic review',
      action: 'review',
      record: item,
      submit: 'Share review',
      wide: true,
      fields: (
        <>
          <h3>{teacher.name}</h3>
          <input type="hidden" name="teacherId" value={teacher.id} />
          <label>
            Review focus
            <input
              data-focus
              name="focus"
              placeholder="Lesson observation, curriculum or assessment"
              required
              maxLength={120}
            />
          </label>
          <div className="clp-pair">
            <label>
              Review date
              <input type="date" name="date" defaultValue={date()} max={date()} required />
            </label>
            <label>
              Follow-up date
              <input type="date" name="due" defaultValue={date(14)} required />
            </label>
          </div>
          <Writing label="Observations" name="observations" />
          <Writing label="Next steps" name="nextStep" />
          <small>
            This review is shared with {teacher.name}, the department head and school administrators.
          </small>
        </>
      ),
    })
  const active = item && !item.archived
  const pending = item?.reviews.filter((r) => !r.closed) || []
  return (
    <div className="clp">
      <div className="page-head">
        <h1>Departments</h1>
        {manage && (
          <button className="primary" disabled={!data.subjects.length} onClick={() => editor()}>
            <Plus size={17} />
            New department
          </button>
        )}
      </div>
      {!item ? (
        <section className="panel">
          <Empty
            title="No departments yet"
            hint={
              !manage
                ? 'Your departments will appear here when a department head adds you to a team.'
                : data.subjects?.length
                  ? 'Create a department and choose the teachers who work together.'
                  : 'Add subjects in the school directory first.'
            }
          />
        </section>
      ) : (
        <section className="panel">
          <div className="clp-bar">
            <select aria-label="Department" value={item.id} onChange={(e) => set(Number(e.target.value))}>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {!!d.archived && ' · Archived'}
                </option>
              ))}
            </select>
            {manage && (
              <div className="clp-actions">
                {active && (
                  <button className="secondary" onClick={() => editor(item)}>
                    Edit department
                  </button>
                )}
                <button
                  className="text-btn"
                  onClick={() =>
                    show({
                      title: active ? 'Archive department?' : 'Restore department?',
                      action: active ? 'archive' : 'restore',
                      record: item,
                      submit: active ? 'Archive' : 'Restore',
                      fields: (
                        <p>
                          {active
                            ? 'Hide this department from teachers and retain its records.'
                            : 'Restore access to current members.'}
                        </p>
                      ),
                    })
                  }
                >
                  {active ? 'Archive' : 'Restore'}
                </button>
              </div>
            )}
          </div>
          <div className="clp-section">
            <div className="clp-line">
              <h2>{item.name}</h2>
              <span className="clp-tag tone mint">{item.head || 'Administrator'}</span>
            </div>
            <small>
              {names(item.subjects)} · {item.teachers.length} teachers
            </small>
            <p>{item.objective}</p>
            <nav className="clp-tabs" aria-label="Department details">
              {['Teachers', 'Reviews', 'Team notes'].map((label, i) => {
                const Icon = [UsersRound, BookOpenCheck, MessageSquare][i]
                return (
                  <button key={label} aria-pressed={tab === label} onClick={() => choose(label)}>
                    <Icon size={16} />
                    {label}
                    {i === 1 && pending.length > 0 && ' · ' + pending.length + ' open'}
                  </button>
                )
              })}
            </nav>
          </div>
          {tab === 'Teachers' && (
            <>
              {item.teachers.map((t) => (
                <article key={t.id} className="clp-section">
                  <div className="clp-line">
                    <h3>{t.name}</h3>
                    {manage && active && (
                      <button className="secondary" onClick={() => review(t)}>
                        Add review
                      </button>
                    )}
                  </div>
                  {t.summary?.map((s) => (
                    <p key={s.name}>
                      <b>{s.name}</b> · {s.posts} posts · {s.quizzes} published quizzes · {s.taught} of{' '}
                      {s.planned} planned lessons taught
                    </p>
                  ))}
                </article>
              ))}
              {!item.teachers.length && (
                <Empty
                  title="No assigned teachers"
                  hint="Edit the department to add teachers linked to these subjects."
                />
              )}
            </>
          )}
          {tab === 'Reviews' && (
            <>
              {item.reviews.map((r) => (
                <article key={r.id} className="clp-section">
                  <div className="clp-line">
                    <h3>
                      {r.teacher} · {r.focus}
                    </h3>
                    <span
                      className={'clp-tag tone ' + (r.closed ? 'mint' : overdue(r.due) ? 'peach' : 'blue')}
                    >
                      {r.closed ? 'Closed ' + displayDate(r.closed) : 'Follow up by ' + displayDate(r.due)}
                    </span>
                  </div>
                  <small>
                    Reviewed {displayDate(r.date)} by {r.reviewer}
                  </small>
                  <p>{r.observations}</p>
                  <p>
                    <b>Next steps</b> · {r.nextStep}
                  </p>
                  <Notes notes={r.notes} />
                  {!r.closed && active && (
                    <div className="clp-actions">
                      <button className="secondary" onClick={() => note(r)}>
                        Respond
                      </button>
                      {manage && (
                        <button className="secondary" onClick={() => note(r, true)}>
                          Close review
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
              {!item.reviews.length && (
                <Empty
                  title="No reviews yet"
                  hint={
                    manage ? 'Choose a teacher to add a review.' : 'Your academic reviews will appear here.'
                  }
                />
              )}
            </>
          )}
          {tab === 'Team notes' && (
            <div className="clp-section">
              {active && (
                <button className="secondary" onClick={() => note()}>
                  <Plus size={16} />
                  New team note
                </button>
              )}
              <Notes notes={item.notes} />
              {!item.notes.length && (
                <Empty title="No team notes yet" hint="Share a resource, teaching idea or meeting update." />
              )}
            </div>
          )}
        </section>
      )}
      {modal}
    </div>
  )
}

function PlanForm({ data, item }: { data: Plans; item?: Plan }) {
  const [student, setStudent] = useState(item?.studentId || '')
  const classroom = data.students.find((s) => s.id === student)?.classId
  const [count, setCount] = useState(item?.goals.length || 1)
  const shared = item?.status === 'Active'
  const locked = shared ? item.goals.length : 1
  return (
    <>
      {item ? (
        <h3>
          {item.student} · {item.className}
        </h3>
      ) : (
        <label>
          Student
          <select
            aria-label="Student"
            name="studentId"
            required
            value={student}
            onChange={(e) => setStudent(e.target.value)}
          >
            <option value="">Choose a student</option>
            {data.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.className} · {s.id}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Plan title
        <input name="title" defaultValue={item?.title} required maxLength={120} />
      </label>
      <Writing name="accommodations" label="Accommodations and support" value={item?.accommodations} />
      {Array.from({ length: count }, (_, i) => (
        <label key={i}>
          Goal {i + 1}
          <input
            required
            name="goals"
            maxLength={400}
            defaultValue={item?.goals[i]}
            readOnly={shared && i < locked}
            placeholder="Describe a measurable target"
          />
        </label>
      ))}
      <div className="clp-actions">
        {count < 10 && (
          <button type="button" className="text-btn" onClick={() => setCount(count + 1)}>
            <Plus size={16} />
            Add goal
          </button>
        )}
        {count > locked && (
          <button type="button" className="text-btn" onClick={() => setCount(count - 1)}>
            Remove last goal
          </button>
        )}
      </div>
      <div className="clp-pair">
        <label>
          Review date
          <input name="reviewDate" type="date" required defaultValue={item?.reviewDate || date(30)} />
        </label>
        <label>
          Weekly service minutes
          <input
            name="weeklyMinutes"
            type="number"
            required
            min={0}
            max={3000}
            defaultValue={item?.weeklyMinutes ?? 0}
          />
        </label>
      </div>
      <People
        key={student}
        label="Teachers with access"
        options={data.teachers.filter((t) => t.classId === classroom)}
        selected={item?.teachers || []}
        hint={student ? 'No current teachers for this class.' : 'Choose a student to see their teachers.'}
      />
      {shared ? (
        <>
          <Writing label="Reason for revision" />
          <small>
            The shared plan updates immediately. Published goals stay in place to keep progress history.
          </small>
        </>
      ) : (
        <small>Only coordinators and administrators can read a draft. Share it separately when ready.</small>
      )}
    </>
  )
}
function PlanPage({ data, write, role }: { data: Plans; write: Write; role: string }) {
  const { show, modal } = usePrompt('learningplans', write)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const { manage, plans } = data
  const visible = plans.filter(
    (p) =>
      (!status ||
        (status === 'Due' ? p.status === 'Active' && overdue(p.reviewDate) : p.status === status)) &&
      [p.student, p.studentId, p.title, p.className]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  const editor = (item?: Plan) =>
    show({
      title: item ? 'Edit plan' : 'New learning plan',
      submit: item?.status === 'Active' ? 'Save changes' : 'Save draft',
      record: item,
      action: item ? 'update' : 'create',
      wide: true,
      fields: <PlanForm item={item} data={data} />,
    })
  const progress = (record: Plan) =>
    show({
      title: 'Record progress',
      action: 'progress',
      record,
      submit: 'Save progress',
      fields: (
        <>
          <h3>
            {record.student} · {record.title}
          </h3>
          <label>
            Goal
            <select name="goal" required>
              {record.goals.map((goal, i) => (
                <option key={i} value={i}>
                  {goal}
                </option>
              ))}
            </select>
          </label>
          <label>
            Date
            <input name="date" type="date" required defaultValue={date()} max={date()} />
          </label>
          <div className="clp-pair">
            <label>
              Goal progress (%)
              <input name="progress" type="number" min={0} max={100} required />
            </label>
            <label>
              Service minutes
              <input name="minutes" type="number" min={0} max={1440} defaultValue={0} required />
            </label>
          </div>
          <Writing label="Observation" />
          <small>
            Everyone with access to the plan can read this update. Count service time once per session.
          </small>
        </>
      ),
    })
  const note = (record: Plan, action: 'review' | 'note' | 'complete') => {
    const title = action === 'review' ? 'Review plan' : action === 'note' ? 'Add note' : 'Complete plan'
    show({
      title,
      record,
      action,
      submit: action === 'review' ? 'Save review' : action === 'note' ? 'Share note' : 'Complete plan',
      fields: (
        <>
          <h3>
            {record.student} · {record.title}
          </h3>
          <Writing
            label={
              action === 'note' ? 'Note' : action === 'review' ? 'Review and next steps' : 'Closing review'
            }
          />
          {action === 'review' && (
            <label>
              Next review date
              <input type="date" name="reviewDate" min={date(1)} defaultValue={date(30)} required />
            </label>
          )}
          <small>
            Everyone with access to this plan can read your update.{' '}
            {action === 'complete' && 'Completion permanently closes the plan to further updates.'}
          </small>
        </>
      ),
    })
  }
  const weekStart = date(-((new Date(serverTime()).getUTCDay() + 6) % 7))
  return (
    <div className="clp">
      <div className="page-head">
        <h1>Learning plans</h1>
        {manage && (
          <button className="primary" disabled={!data.students.length} onClick={() => editor()}>
            <Plus size={17} />
            New learning plan
          </button>
        )}
      </div>
      <section className="panel">
        <div className="clp-bar">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search plans"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student or plan"
            />
          </label>
          <select aria-label="Plan status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All plans</option>
            <option>Active</option>
            <option value="Due">Review due</option>
            {manage && <option>Draft</option>}
            <option>Completed</option>
          </select>
        </div>
        {!visible.length && (
          <Empty
            title={plans.length ? 'No matching plans' : 'No learning plans yet'}
            hint={
              plans.length
                ? 'Clear the search or change the status.'
                : !manage
                  ? 'Learning plans will appear here when your coordinator shares them.'
                  : data.students?.length
                    ? 'Create a draft to set accommodations, goals and review dates.'
                    : 'Enroll students before creating a plan.'
            }
          />
        )}
        {visible.map((p) => {
          const active = p.status === 'Active'
          const due = active && overdue(p.reviewDate)
          const minutes = p.events
            .filter((event) => event.date >= weekStart)
            .reduce((sum, e) => sum + (e.minutes || 0), 0)
          return (
            <article key={p.id} className="clp-section">
              <div className="clp-line">
                <div className="clp-title">
                  <span className="entry-icon tone mint">
                    <FolderHeart size={19} />
                  </span>
                  <div>
                    <h2>{p.title}</h2>
                    <small>
                      {p.student} · {p.studentId} · {p.className}
                    </small>
                  </div>
                </div>
                <span className={'clp-tag tone ' + (due ? 'peach' : active ? 'mint' : 'blue')}>
                  {due ? 'Review due' : p.status}
                  {p.status !== 'Completed' && ' · ' + displayDate(p.reviewDate)}
                </span>
              </div>
              <div className="clp-support">
                <div>
                  <h3>Accommodations</h3>
                  <p>{p.accommodations}</p>
                </div>
                <div>
                  <h3>Support team</h3>
                  <p>{names(p.teachers) || 'Coordinator'}</p>
                  {active && (
                    <small>
                      {minutes} min this week{p.weeklyMinutes > 0 && ' · ' + p.weeklyMinutes + ' min goal'}
                    </small>
                  )}
                </div>
              </div>
              {p.goals.map((goal, i) => {
                const latest = p.events.find((e) => e.goal === i)
                return (
                  <div className="clp-progress" key={i}>
                    <div>
                      <b>Goal {i + 1}</b> · {goal}
                    </div>
                    {latest ? (
                      <div>
                        <progress aria-label={goal} value={latest.progress} max={100} />
                        <small>{latest.progress}%</small>
                      </div>
                    ) : (
                      <small>Awaiting progress</small>
                    )}
                  </div>
                )
              })}
              <div className="clp-actions">
                {active && (manage || role === 'teacher') && (
                  <button className="primary" onClick={() => progress(p)}>
                    Record progress
                  </button>
                )}
                {manage && p.status === 'Draft' && (
                  <button
                    className="primary"
                    onClick={() =>
                      show({
                        title: 'Share learning plan?',
                        action: 'publish',
                        record: p,
                        submit: 'Share plan',
                        fields: (
                          <p>
                            Share {p.title} and its updates with {p.student}, their linked parents and{' '}
                            {names(p.teachers) || 'no additional teachers'}? The family can read progress
                            entries and add feedback.
                          </p>
                        ),
                      })
                    }
                  >
                    Share plan
                  </button>
                )}
                {manage && p.status !== 'Completed' && (
                  <button className="secondary" onClick={() => editor(p)}>
                    Edit plan
                  </button>
                )}
                {active && role !== 'student' && (
                  <button className="secondary" onClick={() => note(p, 'note')}>
                    Add note
                  </button>
                )}
                {manage && active && (
                  <>
                    <button className="secondary" onClick={() => note(p, 'review')}>
                      Review plan
                    </button>
                    <button className="text-btn" onClick={() => note(p, 'complete')}>
                      Complete plan
                    </button>
                  </>
                )}
              </div>
              {!!p.events.length && (
                <details className="clp-history">
                  <summary>
                    <ClipboardList size={16} /> Progress and reviews ({p.events.length})
                  </summary>
                  <div className="clp-timeline">
                    {p.events.map((e) => (
                      <div key={e.id}>
                        <b>
                          {e.kind}
                          {e.goal !== null &&
                            ' · Goal ' + (e.goal + 1) + ' · ' + e.progress + '% · ' + e.minutes + ' min'}
                        </b>
                        <small>
                          {displayDate(e.date)} · {e.author}
                        </small>
                        <p>{e.note}</p>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </article>
          )
        })}
      </section>
      {modal}
    </div>
  )
}
export default function View({ school, page, data, write }: Actions & { page: string; data: any }) {
  return page === 'departments' ? (
    <DepartmentPage data={data} write={write} />
  ) : (
    <PlanPage data={data} write={write} role={school.user.role} />
  )
}
