import { useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Check,
  Compass,
  Lightbulb,
  Pencil,
  Plus,
  Send,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react'
import { request, serverTime, type Actions, type School, type Write } from './model'
import { displayDate } from './billing'
import { SubmitForm } from './forms'
import { Empty, Modal } from './ui'
import './mentor.css'

type Goal = {
  id: string
  revision: number
  title: string
  unit: string
  dueDate: string
  plan: string
  target: number
  progress: number
}
type Guidance = {
  id: string
  teacher: string
  student: string
  pathway: string
  question: string
  requested: string
  status: 'Pending' | 'Withdrawn' | 'Answered'
  response: string | null
  decided: string | null
  connected: number
}
type Teacher = { id: string; name: string }
export type Draft = {
  topic: string
  level: 'Easy' | 'Standard' | 'Challenge'
  points: number
  prompt: string
  answer: string
  choices?: string[]
}
type Study = { mode: 'local' | 'ai'; explanation: string; practice: string; answer: string }
type DraftSet = { mode: 'local' | 'ai'; drafts: Draft[] }
export interface MentorState {
  mentor?: { ai: boolean; teachers?: Teacher[]; requests: Guidance[]; goals?: Goal[] }
}

const examples = ['Fractions', 'Photosynthesis', 'Linear equations', 'Metaphor and simile']
function Guide({
  school,
  subjectId,
  review,
}: {
  school: School
  subjectId?: string
  review?: (draft: Draft) => void
}) {
  const teacher = school.user.role === 'teacher'
  const [question, change] = useState('')
  const [result, setResult] = useState<Study | DraftSet>()
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const [external, switchMode] = useState(false)
  const [consent, allow] = useState(false)
  const output = useRef<HTMLDivElement>(null)
  const ai = school.mentor?.ai && external
  const subject = school.teaching?.subjects.find((s) => s.id === subjectId)
  const bank = school.faculty?.questions?.filter((q) => q.subjectId === subjectId)
  function resetAnswer() {
    report('')
    setResult(undefined)
    allow(false)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const work = teacher
      ? {
          kind: 'drafts',
          subjectId,
          topic: question,
          count: Number(fields.get('count')),
          level: fields.get('level'),
        }
      : { kind: 'study', question }
    setBusy(true)
    resetAnswer()
    try {
      const response = await request<Study | DraftSet>(
        'coach',
        { ...work, notes: fields.get('notes'), mode: ai ? 'ai' : 'local', consent: ai && consent },
        'POST',
      )
      setResult(response)
    } catch (e) {
      report((e as Error).message)
    } finally {
      setBusy(false)
      requestAnimationFrame(() => output.current?.scrollIntoView({ block: 'nearest' }))
    }
  }
  return (
    <section className="panel mentor-panel">
      <div className="mentor-heading">
        <span className="entry-icon tone mint">{teacher ? <Sparkles /> : <Lightbulb />}</span>
        <div>
          <h2>{teacher ? 'Question drafts' : 'Study help'}</h2>
          <small>
            {teacher
              ? subject?.name + ' · Review drafts before saving them.'
              : 'Explore an idea and try a practice question.'}
          </small>
        </div>
      </div>
      <form
        className="mentor-form"
        onSubmit={submit}
        onChange={(e) => {
          if (e.target.getAttribute('name') !== 'consent') resetAnswer()
        }}
      >
        {school.mentor?.ai ? (
          <label>
            Answer source
            <select
              disabled={busy}
              value={external ? 'ai' : 'local'}
              onChange={(e) => switchMode(e.target.value === 'ai')}
            >
              <option value="local">Local guide</option>
              <option value="ai">OpenAI</option>
            </select>
          </label>
        ) : null}
        {!ai && (
          <div className="mentor-info">
            <b>Local guide</b> · Uses built-in lessons, arithmetic and any notes you enter. For other topics,
            paste your own notes.{' '}
            {!school.mentor?.ai &&
              (school.demo ? 'Online AI is off in the sample school.' : 'Online AI is off for this school.')}
          </div>
        )}
        <label>
          {teacher ? 'Topic for drafts' : 'Your study question'}
          <textarea
            name="topic"
            required
            rows={teacher ? 2 : 3}
            disabled={busy}
            value={question}
            maxLength={teacher ? 120 : 600}
            onChange={(e) => change(e.target.value)}
            placeholder={teacher ? 'e.g. Photosynthesis' : 'e.g. How do fractions work?'}
          />
        </label>
        {!ai && (
          <div className="mentor-tags">
            {examples.map((t) => (
              <button
                disabled={busy}
                key={t}
                type="button"
                onClick={() => {
                  resetAnswer()
                  change(teacher ? t : 'Explain ' + t.toLowerCase() + '.')
                }}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        <label>
          Lesson notes (optional)
          <textarea
            disabled={busy}
            name="notes"
            maxLength={3000}
            rows={3}
            placeholder={
              ai
                ? 'Include only the study material you want to send.'
                : 'Paste a passage to create practice questions from it.'
            }
          />
        </label>
        {teacher && (
          <div className="mentor-pair">
            <label>
              Draft difficulty
              <select name="level" disabled={busy} defaultValue="Standard">
                <option>Easy</option>
                <option>Standard</option>
                <option>Challenge</option>
              </select>
            </label>
            <label>
              Number of drafts
              <select name="count" disabled={busy} defaultValue="2">
                {[1, 2, 3, 4].map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        {ai && (
          <label className="mentor-consent">
            <input
              type="checkbox"
              name="consent"
              required
              disabled={busy}
              checked={consent}
              onChange={(e) => allow(e.target.checked)}
            />
            I agree to send this {teacher ? 'topic, draft settings' : 'question'} and the notes above to
            OpenAI. No private details or student work should be included. I have school permission.
          </label>
        )}
        <button className="primary" disabled={busy || !!(ai && !consent)}>
          {busy ? 'Preparing…' : teacher ? 'Create drafts' : 'Get study help'}
          <ArrowRight />
        </button>
      </form>
      <div role="status" ref={output}>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {result && (
          <div className="mentor-result">
            <small>
              {result.mode === 'local' ? 'Local guide' : 'AI answer'} · Verify details against your course
              materials.
            </small>
            {'drafts' in result ? (
              result.drafts.map((draft, i) => {
                const saved = bank?.some((q) => q.prompt.toLowerCase() === draft.prompt.toLowerCase())
                return (
                  <article key={i}>
                    <div className="mentor-label">
                      Draft {i + 1} · {draft.level}
                    </div>
                    <h3>{draft.prompt}</h3>
                    <p>{draft.answer}</p>
                    {saved ? (
                      <b className="mentor-done">
                        <Check size={15} /> In question bank
                      </b>
                    ) : (
                      <button className="secondary" onClick={() => review?.(draft)}>
                        Review draft {i + 1}
                      </button>
                    )}
                  </article>
                )
              })
            ) : (
              <>
                <p>{result.explanation}</p>
                <article>
                  <div className="mentor-label">Try it yourself</div>
                  <h3>{result.practice}</h3>
                  <details>
                    <summary>Show answer</summary>
                    <p>{result.answer}</p>
                  </details>
                </article>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

export function DraftBuilder({
  school,
  subjectId,
  review,
}: {
  school: School
  subjectId: string
  review: (draft: Draft) => void
}) {
  return (
    <div className="mentor mentor-drafts">
      <Guide key={subjectId} school={school} subjectId={subjectId} review={review} />
    </div>
  )
}

type GoalEditor = { kind: 'save'; row?: Goal } | { kind: 'delete'; row: Goal }
function GoalDialog({ edit, write, close }: { edit: GoalEditor; write: Write; close: () => void }) {
  const row = edit.row
  if (edit.kind === 'delete')
    return (
      <Modal title="Remove goal?" close={close}>
        <SubmitForm
          danger
          close={close}
          submit="Remove goal"
          onSave={async () => {
            await write('goals/' + edit.row.id, { revision: edit.row.revision }, 'DELETE', 'Goal removed')
            close()
          }}
        >
          <p>Remove “{edit.row.title}” and its progress?</p>
        </SubmitForm>
      </Modal>
    )
  return (
    <Modal title={row ? 'Update goal' : 'New academic goal'} close={close}>
      <SubmitForm
        close={close}
        submit="Save goal"
        onSave={async (d) => {
          await write(
            row ? 'goals/' + row.id : 'goals',
            {
              ...Object.fromEntries(d),
              revision: row?.revision,
              target: Number(d.get('target')),
              progress: Number(d.get('progress')),
            },
            row ? 'PATCH' : 'POST',
            'Goal saved',
          )
          close()
        }}
      >
        <label>
          Goal name
          <input
            name="title"
            data-focus
            required
            maxLength={120}
            defaultValue={row?.title}
            placeholder="Finish the algebra practice set"
          />
        </label>
        <label>
          Unit
          <input name="unit" required maxLength={30} defaultValue={row?.unit} placeholder="e.g. problems" />
        </label>
        <div className="mentor-pair">
          <label>
            Target
            <input name="target" type="number" required min={1} max={100000} defaultValue={row?.target} />
          </label>
          <label>
            Completed so far
            <input
              name="progress"
              type="number"
              required
              min={0}
              max={100000}
              defaultValue={row?.progress ?? 0}
            />
          </label>
        </div>
        <label>
          Target date
          <input name="dueDate" type="date" required defaultValue={row?.dueDate} />
        </label>
        <label>
          Action plan (optional)
          <textarea
            className="mentor-text"
            name="plan"
            rows={3}
            maxLength={500}
            defaultValue={row?.plan}
            placeholder="Do five problems after class on Mondays."
          />
        </label>
      </SubmitForm>
    </Modal>
  )
}

function Goals({ school, write }: Actions) {
  const goals = school.mentor?.goals || []
  const [edit, open] = useState<GoalEditor>()
  const today = new Date(serverTime()).toISOString().slice(0, 10)
  return (
    <section className="panel mentor-panel">
      <div className="mentor-heading">
        <span className="entry-icon tone lilac">
          <Target />
        </span>
        <div>
          <h2>Academic goals</h2>
          <small>
            {school.demo ? 'Sample account · Use fictional goals.' : 'Private · Update your own progress.'}
          </small>
        </div>
        <button className="secondary" onClick={() => open({ kind: 'save' })}>
          <Plus />
          New goal
        </button>
      </div>
      {!goals.length && (
        <Empty title="No goals yet" hint="Set a target, add a date and record your first step." />
      )}
      {goals.map((row) => (
        <article className="mentor-goal" key={row.id}>
          <div className="mentor-row">
            <h3>{row.title}</h3>
            <button
              className="icon-btn"
              onClick={() => open({ kind: 'save', row })}
              aria-label={'Update ' + row.title}
            >
              <Pencil size={17} />
            </button>
            <button
              className="icon-btn danger"
              onClick={() => open({ kind: 'delete', row })}
              aria-label={'Remove ' + row.title}
            >
              <Trash2 size={17} />
            </button>
          </div>
          <p>{row.plan}</p>
          <progress aria-label={row.title} value={row.progress} max={row.target} />
          <div className="mentor-count">
            <b>
              {row.progress} of {row.target} {row.unit}
            </b>
            {row.progress === row.target ? (
              <b className="mentor-done">
                <Check size={15} /> Complete
              </b>
            ) : (
              <small>
                {row.dueDate < today ? 'Past due · ' : 'Due '}
                {displayDate(row.dueDate)}
              </small>
            )}
          </div>
        </article>
      ))}
      {edit && <GoalDialog edit={edit} write={write} close={() => open(undefined)} />}
    </section>
  )
}

export function Mentor(props: Actions) {
  return (
    <div className="mentor">
      <div className="page-head">
        <h1>Study assistant</h1>
        <button className="secondary" onClick={() => props.navigate('careers')}>
          <Compass />
          Career guidance
        </button>
      </div>
      <div className="mentor-columns">
        <Guide school={props.school} />
        <Goals {...props} />
      </div>
    </div>
  )
}

// Descriptive options, not predictions of suitability or admission requirements.
const paths = [
  [
    'Solving puzzles',
    'Technology',
    'Programmer, data analyst, cybersecurity analyst',
    'Mathematics, computer science and English',
    'Build a small program that compares the costs of two school events. Explain your design to a classmate.',
  ],
  [
    'Helping people',
    'Health and care',
    'Nurse, physiotherapist, public health worker',
    'Biology, chemistry and communication',
    'Interview a healthcare worker about their training and compare two local study programs.',
  ],
  [
    'Designing things',
    'Design and engineering',
    'Architect, product designer, civil engineer',
    'Mathematics, physics and art',
    'Sketch an accessible entrance for a public building. Explain how you would test your idea.',
  ],
  [
    'Telling stories',
    'Media and communication',
    'Journalist, illustrator, editor',
    'English, literature, visual arts and social studies',
    'Interview a local volunteer with permission. Write and illustrate a short profile.',
  ],
  [
    'Organizing projects',
    'Business',
    'Accountant, entrepreneur, operations planner',
    'Mathematics, economics and communication',
    'Create a small event budget. Compare two sources of funding and estimate attendance.',
  ],
  [
    'Working outdoors',
    'Environment',
    'Ecologist, environmental scientist, urban planner',
    'Science, geography and mathematics',
    'Map the shaded spaces in your neighborhood and propose a location for one new tree.',
  ],
  [
    'Sharing knowledge',
    'Education',
    'Teacher, librarian, learning designer',
    'Languages, social studies and a subject you enjoy',
    'Create a five-minute lesson on a topic you know well. Ask a peer which example was most useful.',
  ],
  [
    'Making or repairing',
    'Skilled trades',
    'Electrician, carpenter, vehicle technician',
    'Mathematics, design and applied sciences',
    'Compare two apprenticeship programs. Ask about supervision, practical learning and certification.',
  ],
]
type AdviceDialog = { kind: 'ask'; path: string } | { kind: 'review'; row: Guidance }

function AdviceForm({
  dialog,
  teachers,
  write,
  student,
  close,
}: {
  dialog: AdviceDialog
  teachers: Teacher[]
  write: Write
  student: boolean
  close: () => void
}) {
  if (dialog.kind === 'ask')
    return (
      <Modal close={close} title="Request counseling">
        <SubmitForm
          close={close}
          submit="Send request"
          onSave={async (data) => {
            await write('counseling', Object.fromEntries(data), 'POST', 'Counseling request sent')
            close()
          }}
        >
          <label>
            Teacher
            <select name="teacherId" required defaultValue="">
              <option value="" disabled>
                Choose a teacher
              </option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Career interest
            <input name="pathway" defaultValue={dialog.path} required maxLength={90} />
          </label>
          <label>
            Your question
            <textarea
              className="mentor-text"
              name="question"
              required
              maxLength={800}
              rows={4}
              placeholder="Which classes would help me explore this field?"
            />
          </label>
          <small>
            Only you and the selected teacher see this request in Classwell. Keep it focused on study and
            careers.
          </small>
        </SubmitForm>
      </Modal>
    )
  const { row } = dialog
  return (
    <Modal close={close} title={student ? 'Withdraw request?' : 'Reply to ' + row.student}>
      <SubmitForm
        close={close}
        submit={student ? 'Withdraw request' : 'Send advice'}
        danger={student}
        onSave={async (data) => {
          await write(
            'counseling/' + row.id,
            student ? { action: 'withdraw' } : { action: 'respond', response: data.get('response') },
            'PATCH',
            student ? 'Request withdrawn' : 'Advice sent',
          )
          close()
        }}
      >
        <p>
          {row.pathway} · {row.question}
        </p>
        {!student && (
          <label>
            Your advice
            <textarea className="mentor-text" data-focus name="response" required maxLength={1500} rows={5} />
          </label>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Careers({ school, write }: Actions) {
  const student = school.user.role === 'student'
  const teachers = school.mentor?.teachers || []
  const requests = school.mentor?.requests || []
  const [path, setPath] = useState(0)
  const [dialog, open] = useState<AdviceDialog>()
  const [, title, roles, subjects, activity] = paths[path]
  return (
    <div className="mentor">
      <div className="page-head">
        <h1>Career guidance</h1>
        {student && (
          <button
            className="primary"
            disabled={!teachers.length}
            onClick={() => open({ kind: 'ask', path: title })}
          >
            <Send />
            Request counseling
          </button>
        )}
      </div>
      <div className={student ? 'mentor-columns' : ''}>
        {student && (
          <section className="panel mentor-panel">
            <div className="mentor-heading">
              <span className="entry-icon tone mint">
                <Compass />
              </span>
              <div>
                <h2>Explore career paths</h2>
                <small>Choose an interest to get started.</small>
              </div>
            </div>
            <div className="mentor-tags mentor-paths">
              {paths.map(([interest], i) => (
                <button key={interest} aria-pressed={i === path} onClick={() => setPath(i)}>
                  {interest}
                </button>
              ))}
            </div>
            <article className="mentor-interest" aria-live="polite">
              <div className="mentor-label">Field to explore</div>
              <h3>{title}</h3>
              <dl>
                <dt>Possible roles</dt>
                <dd>{roles}</dd>
                <dt>Useful subjects</dt>
                <dd>{subjects}</dd>
                <dt>Try a project</dt>
                <dd>{activity}</dd>
              </dl>
              <small>Check local course and training requirements with a teacher.</small>
            </article>
          </section>
        )}
        <section className="panel mentor-panel">
          <h2>Counseling requests</h2>
          <p className="muted">
            {school.demo && 'Shared sample accounts. Use fictional information. '}
            {student
              ? teachers.length
                ? 'Ask a teacher about subjects, training or your next step.'
                : 'A teacher with sign-in access must teach a subject in your class before you can request counseling.'
              : 'Respond privately to students who contacted you.'}
          </p>
          {!requests.length && <Empty title="No requests yet" />}
          {requests.map((row) => (
            <article key={row.id} className="mentor-case">
              <div className="mentor-label">
                {row.status} · {displayDate(row.requested.slice(0, 10))}
              </div>
              <h3>
                {row.pathway} · {student ? row.teacher : row.student}
              </h3>
              <p>{row.question}</p>
              {row.response && row.decided && (
                <div className="mentor-answer">
                  <small>Advice · {displayDate(row.decided.slice(0, 10))}</small>
                  <p>{row.response}</p>
                </div>
              )}
              {row.status === 'Pending' && (
                <>
                  {student && !row.connected && (
                    <small>
                      This teacher no longer has access to your request. Withdraw it to ask someone else.
                    </small>
                  )}
                  <button className="secondary" onClick={() => open({ kind: 'review', row })}>
                    {student ? 'Withdraw' : 'Reply'}
                  </button>
                </>
              )}
            </article>
          ))}
        </section>
      </div>
      {dialog && (
        <AdviceForm
          close={() => open(undefined)}
          dialog={dialog}
          teachers={teachers}
          student={student}
          write={write}
        />
      )}
    </div>
  )
}
