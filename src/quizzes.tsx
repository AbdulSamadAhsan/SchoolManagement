import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ClipboardList, Plus, Search, Trash2, X } from 'lucide-react'
import { displayDate } from './billing'
import { SubmitForm } from './forms'
import { type Actions, type School, type Write } from './model'
import { Empty, Modal } from './ui'
import './quizzes.css'

type Answer = number | string | number[]
const isSelected = (value: Answer | null | undefined, index: number) =>
  Array.isArray(value) ? value.includes(index) : value === index
function toggle(value: Answer | null | undefined, index: number) {
  const choices = Array.isArray(value) ? value : []
  return choices.includes(index) ? choices.filter((i) => i !== index) : [...choices, index]
}
const complete = (value: Answer | null) =>
  typeof value === 'number' || !!(typeof value === 'string' ? value.trim() : value?.length)

interface Question {
  type?: 'single' | 'multiple' | 'short'
  prompt: string
  choices: string[]
  correct?: Answer
  points: number
}
interface Attempt {
  studentId: string
  studentName: string
  number: number
  counts?: boolean
  score?: number
  answers?: Answer[]
  earned?: number[]
  submittedAt: string
}
interface Quiz {
  id: string
  title: string
  subjectId: string
  classId: string
  subjectName: string
  className: string
  teacherName: string
  sessionName: string
  dueDate: string | null
  revision: number
  status: 'draft' | 'open' | 'closed' | 'released'
  closed: boolean
  shuffle?: boolean
  maxAttempts: number
  draft?: { answers: (Answer | null)[]; revision: number; savedAt: string }
  count: number
  total: number
  attempts: Attempt[]
  questions: Question[]
}
export interface QuizzesState {
  quizzes?: Quiz[]
}

const blank = (): Question => ({ prompt: '', choices: ['', ''], points: 1 })
type Controls = { school: School; write: Write; close: () => void }
type Action = 'open' | 'closed' | 'released' | 'delete'
type Dialog = { type: 'edit'; quiz?: Quiz } | { type: Action | 'take' | 'review'; quiz: Quiz }

function QuizEditor({ school, write, close, quiz }: Controls & { quiz?: Quiz }) {
  const { subjects, classes, session } = school.teaching!
  const options = subjects.filter((subject) => subject.classIds.length)
  const [subjectId, setSubject] = useState(quiz?.subjectId ?? options[0].id)
  const available = options.find((subject) => subject.id === subjectId)?.classIds ?? []
  const [questions, setQuestions] = useState(quiz?.questions ?? [blank()])
  const update = (index: number, patch: Partial<Question>) =>
    setQuestions((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  async function save(form: FormData) {
    await write(
      quiz ? 'quizzes/' + quiz.id : 'quizzes',
      {
        title: form.get('title'),
        classId: form.get('classId'),
        dueDate: form.get('dueDate') || null,
        subjectId,
        sessionId: session.id,
        questions,
        shuffle: form.get('order') === 'random',
        maxAttempts: Number(form.get('maxAttempts')),
        revision: quiz?.revision,
      },
      quiz ? 'PATCH' : 'POST',
      'Quiz draft saved',
    )
    close()
  }
  return (
    <Modal wide title={quiz ? 'Edit quiz' : 'Create quiz'} close={close}>
      <SubmitForm onSave={save} close={close} submit="Save draft">
        <label>
          Title
          <input
            data-focus
            name="title"
            defaultValue={quiz?.title}
            required
            maxLength={120}
            placeholder="Quiz title"
          />
        </label>
        <div className="qz-pair">
          <label>
            Subject
            <select value={subjectId} onChange={(e) => setSubject(e.target.value)} required>
              {options.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Class
            <select key={subjectId} name="classId" required defaultValue={quiz?.classId}>
              {classes
                .filter((c) => available.includes(c.id))
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label>
          Due date <span className="muted">(optional)</span>
          <input
            type="date"
            name="dueDate"
            min={session.startDate}
            max={session.endDate}
            defaultValue={quiz?.dueDate ?? ''}
          />
          <small>Submissions close at the end of this day in UTC. Leave blank to close manually.</small>
        </label>
        <div className="qz-pair">
          <label>
            Question order
            <select name="order" defaultValue={quiz?.shuffle ? 'random' : 'fixed'}>
              <option value="fixed">As written</option>
              <option value="random">Shuffle automatically for each student</option>
            </select>
            <small>Each student keeps the same order when reopening the quiz.</small>
          </label>
          <label>
            Attempts per student
            <select name="maxAttempts" defaultValue={quiz?.maxAttempts ?? 1}>
              {[1, 2, 3, 4, 5].map((number) => (
                <option key={number}>{number}</option>
              ))}
            </select>
            <small>The highest score counts. Publish to lock this limit.</small>
          </label>
        </div>
        {questions.map((question, i) => {
          const { choices, correct, points, type = 'single' } = question
          function removeChoice(index: number) {
            update(i, {
              choices: choices.filter((_, j) => j !== index),
              correct: Array.isArray(correct)
                ? correct.filter((j) => j !== index).map((j) => (j > index ? j - 1 : j))
                : typeof correct !== 'number' || correct === index
                  ? undefined
                  : correct > index
                    ? correct - 1
                    : correct,
            })
          }
          return (
            <fieldset className="qz-question" key={i}>
              <legend>Question {i + 1}</legend>
              <label>
                Question type
                <select
                  aria-label="Question type"
                  value={type}
                  onChange={(event) => {
                    const next = event.target.value as Question['type']
                    update(i, {
                      type: next,
                      correct: undefined,
                      choices: next === 'short' ? [] : choices.length ? choices : ['', ''],
                    })
                  }}
                >
                  <option value="single">Single choice</option>
                  <option value="multiple">Multiple selection</option>
                  <option value="short">Short answer</option>
                </select>
              </label>
              {type === 'multiple' && (
                <small>
                  Tick at least two correct choices. Students must select the exact set to earn points.
                </small>
              )}
              <label>
                Question text
                <input
                  value={question.prompt}
                  required
                  maxLength={400}
                  onChange={(e) => update(i, { prompt: e.target.value })}
                />
              </label>
              {choices.map((choice, j) => (
                <div className="qz-choice" key={j}>
                  {type === 'multiple' && (
                    <input
                      className="qz-tick"
                      type="checkbox"
                      aria-label={'Mark choice ' + (j + 1) + ' correct'}
                      checked={isSelected(correct, j)}
                      onChange={() => update(i, { correct: toggle(correct, j) })}
                    />
                  )}
                  <input
                    aria-label={'Choice ' + (j + 1)}
                    placeholder={'Choice ' + (j + 1)}
                    value={choice}
                    required
                    maxLength={180}
                    onChange={(e) =>
                      update(i, {
                        choices: choices.map((value, index) => (j === index ? e.target.value : value)),
                      })
                    }
                  />
                  {choices.length > 2 && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={'Remove choice ' + (j + 1)}
                      onClick={() => removeChoice(j)}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
              <div className="qz-actions">
                {type !== 'short' && choices.length < 6 && (
                  <button type="button" onClick={() => update(i, { choices: [...choices, ''] })}>
                    <Plus size={15} />
                    Add choice
                  </button>
                )}
                {questions.length > 1 && (
                  <button
                    className="danger"
                    type="button"
                    onClick={() => setQuestions(questions.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={15} />
                    Remove question
                  </button>
                )}
              </div>
              <div className="qz-pair">
                {type === 'short' && (
                  <label>
                    Expected answer
                    <input
                      aria-label="Expected answer"
                      required
                      maxLength={300}
                      value={typeof correct === 'string' ? correct : ''}
                      onChange={(event) => update(i, { correct: event.target.value })}
                    />
                    <small>Exact wording, ignoring capitalization and extra spaces.</small>
                  </label>
                )}
                {type === 'single' && (
                  <label>
                    Correct answer
                    <select
                      required
                      value={typeof correct === 'number' ? correct : ''}
                      onChange={(e) =>
                        update(i, { correct: e.target.value === '' ? undefined : Number(e.target.value) })
                      }
                    >
                      <option value="">Select choice</option>
                      {choices.map((_, index) => (
                        <option key={index} value={index}>
                          Choice {index + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Points
                  <input
                    required
                    type="number"
                    min="1"
                    max="100"
                    value={points || ''}
                    onChange={(e) => update(i, { points: Number(e.target.value) })}
                  />
                </label>
              </div>
            </fieldset>
          )
        })}
        {questions.length < 30 && (
          <button type="button" className="secondary" onClick={() => setQuestions([...questions, blank()])}>
            <Plus size={17} />
            Add question
          </button>
        )}
        <small>
          {questions.length} of 30 questions · {questions.reduce((sum, q) => sum + q.points, 0)} points.
          Publish from the quiz list when ready.
        </small>
      </SubmitForm>
    </Modal>
  )
}

function TakeQuiz({ quiz, write, close }: Controls & { quiz: Quiz }) {
  const attemptNumber = quiz.attempts.length + 1
  const [answers, setAnswers] = useState(() => quiz.draft?.answers ?? quiz.questions.map(() => null))
  const [saved, setSaved] = useState(quiz.draft)
  const [busy, setBusy] = useState<'save' | 'submit' | 'auto'>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(false)
  const saving = useRef(false)
  const answered = answers.filter(complete).length
  const changeAnswer = (i: number, answer: Answer) =>
    setAnswers(answers.map((value, index) => (index === i ? answer : value)))
  const changed = answers.some((value, i) => value !== (saved?.answers[i] ?? null))
  const finishing = !!busy && busy !== 'auto'
  function cancel(event?: { preventDefault(): void }) {
    event?.preventDefault()
    if (!saving.current && (!changed || window.confirm('Discard unsaved answers?'))) close()
  }

  // Serialize all writes with the revision that produced the visible draft.
  // Answers stay editable during autosaves. Any edits made in flight are
  // scheduled against the newly acknowledged revision, never an older one.
  async function persist(action: 'save' | 'submit' | 'auto') {
    if (saving.current) return
    if (action === 'save' && !changed) return close()
    saving.current = true
    setBusy(action)
    setError('')
    setRetry(false)
    const draftRevision = saved?.revision ?? 0
    try {
      await write(
        'attempts',
        {
          quizId: quiz.id,
          answers,
          action: action === 'auto' ? 'save' : action,
          attemptNumber,
          draftRevision,
        },
        'POST',
        action === 'auto' ? undefined : action === 'save' ? 'Quiz progress saved' : 'Quiz submitted',
      )
      if (action === 'auto')
        setSaved({ revision: draftRevision + 1, answers, savedAt: new Date().toISOString() })
      else close()
    } catch (err) {
      const failure = err as Error & { status?: number }
      const again =
        action === 'auto' &&
        (!failure.status || failure.status >= 500 || failure.message.startsWith('A record changed while'))
      setRetry(again)
      setError(again ? 'Autosave interrupted. Keep this page open while we retry.' : failure.message)
    } finally {
      saving.current = false
      setBusy(undefined)
    }
  }
  useEffect(() => {
    if (!changed) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed])
  useEffect(() => {
    if (!changed || busy || (error && !retry)) return
    const flush = () => void persist('auto')
    const hide = () => {
      if (document.hidden) flush()
    }
    const timer = window.setTimeout(flush, retry ? 5000 : 650)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('online', flush)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('online', flush)
    }
  }, [answers, saved, busy, changed, error, retry])
  const status =
    busy === 'auto'
      ? 'Saving answers…'
      : changed
        ? 'Unsaved changes'
        : saved
          ? 'Saved at ' + new Date(saved.savedAt).toLocaleTimeString()
          : 'Autosave is on'
  return (
    <Modal
      wide
      title={quiz.draft ? 'Resume quiz' : attemptNumber > 1 ? 'Retake quiz' : 'Take quiz'}
      close={cancel}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void persist('submit')
        }}
      >
        <div className="form-body">
          <div className="qz-intro">
            <h3>{quiz.title}</h3>
            <p>
              Attempt {attemptNumber} of {quiz.maxAttempts}.{' '}
              {quiz.maxAttempts > 1 && 'Your highest score counts. '}
              Answers save automatically. You can resume while this quiz is open.
            </p>
            <small>Submitting locks your answers for this attempt.</small>
          </div>
          {quiz.questions.map(({ prompt, choices, points, type }, i) => (
            <fieldset key={i} className="qz-question">
              <legend>
                {i + 1}. {prompt}
              </legend>
              <small>
                {points} {points === 1 ? 'point' : 'points'}
              </small>
              {type === 'short' && (
                <label>
                  Short answer
                  <input
                    aria-label="Short answer"
                    required
                    disabled={finishing}
                    maxLength={300}
                    value={String(answers[i] ?? '')}
                    onChange={(event) => changeAnswer(i, event.target.value)}
                  />
                  <small>Capitalization and extra spaces do not affect your score.</small>
                </label>
              )}
              {type === 'multiple' && (
                <small>Select all that apply. You need the exact set to earn points.</small>
              )}
              {choices.map((option, j) => (
                <label className="qz-option" key={j}>
                  <input
                    required={type !== 'multiple'}
                    type={type === 'multiple' ? 'checkbox' : 'radio'}
                    name={'answer' + i}
                    value={j}
                    checked={isSelected(answers[i], j)}
                    disabled={finishing}
                    onChange={() => changeAnswer(i, type === 'multiple' ? toggle(answers[i], j) : j)}
                  />
                  <span>{option}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <div className="modal-actions qz-submit">
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <small aria-live="polite">
            {answered} of {quiz.count} answered · {status}
          </small>
          <button
            type="button"
            className="secondary"
            disabled={!!busy || (!changed && !saved)}
            onClick={() => persist('save')}
          >
            {busy === 'save' ? 'Saving…' : 'Save and exit'}
          </button>
          <button type="submit" className="primary" disabled={!!busy || answered < quiz.count}>
            {busy === 'submit' ? 'Submitting…' : 'Submit quiz'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

const scoreLabel = (attempt: Attempt, quiz: Quiz) =>
  `${attempt.score} / ${quiz.total} · ${Math.round((100 * attempt.score!) / quiz.total)}%`
const policyLabel = (quiz: Quiz) =>
  quiz.maxAttempts === 1 ? '1 attempt' : quiz.maxAttempts + ' attempts · Highest score counts'
const attemptLabel = (attempt: Attempt) => 'Attempt ' + attempt.number + (attempt.counts ? ' · Best' : '')
function Review({ quiz, close, teacher }: { quiz: Quiz; close: () => void; teacher: boolean }) {
  const [selected, choose] = useState(teacher ? -1 : quiz.attempts.findIndex((item) => item.counts))
  const attempt = quiz.attempts[selected]
  return (
    <Modal wide title={teacher ? 'Review quiz' : 'Review answers'} close={close}>
      <div className="form-body">
        <div className="qz-intro">
          <h3>{quiz.title}</h3>
          <small>
            {quiz.subjectName} · {quiz.className}
            {quiz.shuffle ? ' · Shuffled' : ''}
          </small>
        </div>
        {quiz.attempts.length > (teacher ? 0 : 1) && (
          <label>
            View answers
            <select value={selected} onChange={(event) => choose(Number(event.target.value))}>
              {teacher && <option value={-1}>Answer key</option>}
              {quiz.attempts.map((item, index) => (
                <option key={index} value={index}>
                  {teacher && item.studentName + ' · ' + item.studentId}
                  {quiz.maxAttempts > 1 && (teacher ? ' · ' : '') + attemptLabel(item)}
                </option>
              ))}
            </select>
          </label>
        )}
        {teacher && !attempt && quiz.attempts.length > 0 && (
          <div>
            <h3>Submissions</h3>
            {quiz.attempts.map((item, index) => (
              <button key={index} className="qz-attempt" onClick={() => choose(index)}>
                <span>
                  {item.studentName}{' '}
                  <small>
                    {item.studentId}
                    {quiz.maxAttempts > 1 && ' · ' + attemptLabel(item)}
                  </small>
                </span>
                <b>{scoreLabel(item, quiz)}</b>
              </button>
            ))}
          </div>
        )}
        {attempt && (
          <div className="qz-intro">
            <b>
              {scoreLabel(attempt, quiz)}
              {quiz.maxAttempts > 1 && ' · ' + attemptLabel(attempt)}
            </b>
            <small>Submitted {new Date(attempt.submittedAt).toLocaleString()}</small>
          </div>
        )}
        {quiz.questions.map(({ prompt, choices, correct, points }, i) => {
          const answer = attempt?.answers?.[i]
          return (
            <div className="qz-result" key={i}>
              <h3>
                {i + 1}. {prompt}
              </h3>
              {attempt && (
                <small>
                  {attempt.earned?.[i]} of {points} points
                </small>
              )}
              {typeof correct === 'string' && (
                <>
                  <p className="qz-correct">Expected answer · {correct}</p>
                  {attempt && <p>Submitted answer · {answer}</p>}
                </>
              )}
              {choices.map((text, j) => (
                <p
                  key={j}
                  className={isSelected(correct, j) ? 'qz-correct' : isSelected(answer, j) ? 'danger' : ''}
                >
                  {text}
                  {isSelected(correct, j) && <strong> · Correct</strong>}
                  {isSelected(answer, j) && <strong> · Selected</strong>}
                </p>
              ))}
            </div>
          )
        })}
      </div>
    </Modal>
  )
}

const changes = {
  open: ['Publish quiz', 'Publishing locks the questions, points and attempt limit.'],
  closed: [
    'Close quiz',
    'End submissions now and discard unfinished drafts. Scores stay private until you release them.',
  ],
  released: [
    'Release results',
    'End submissions and discard unfinished drafts. Students can review every attempt. Linked parents see the highest score. This cannot be undone.',
  ],
  delete: ['Delete draft', 'Remove this unpublished quiz permanently.'],
}
function Confirm({ write, close, quiz, action }: Controls & { quiz: Quiz; action: Action }) {
  const [title, hint] = changes[action]
  async function submit() {
    const revision = quiz.revision
    if (action === 'delete') await write('quizzes/' + quiz.id, { revision }, 'DELETE', 'Quiz draft deleted')
    else
      await write(
        'quizzes/' + quiz.id,
        { revision, status: action },
        'PATCH',
        action === 'released' ? 'Results released' : action === 'open' ? 'Quiz published' : 'Quiz closed',
      )
    close()
  }
  return (
    <Modal title={title} close={close}>
      <SubmitForm close={close} onSave={submit} submit={title} danger={action === 'delete'}>
        <p>
          <b>{quiz.title}</b> · {quiz.className} · {quiz.subjectName}
          {action === 'open' && <small>{policyLabel(quiz)}</small>}
        </p>
        <p>{hint}</p>
      </SubmitForm>
    </Modal>
  )
}

export function Quizzes({ school, write }: Actions) {
  const teacher = school.user.role === 'teacher'
  const student = school.user.role === 'student'
  const canCreate = school.teaching?.subjects.some((subject) => subject.classIds.length)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const close = () => setDialog(null)
  const controls = { school, write, close }
  const [search, setSearch] = useState('')
  const quizzes = (school.quizzes ?? []).filter((quiz) =>
    [
      quiz.title,
      quiz.subjectName,
      quiz.className,
      quiz.teacherName,
      ...quiz.attempts.map((item) => item.studentName),
    ]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  )
  return (
    <div className="qz">
      <div className="page-head">
        <h1>Online quizzes</h1>
        {teacher && (
          <button disabled={!canCreate} className="primary" onClick={() => setDialog({ type: 'edit' })}>
            <Plus size={18} />
            Create quiz
          </button>
        )}
      </div>
      <section className="panel">
        <div className="qz-tools">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search quizzes"
              placeholder="Search quizzes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <small>
            {quizzes.length} {quizzes.length === 1 ? 'quiz' : 'quizzes'}
          </small>
        </div>
        {!quizzes.length && (
          <Empty
            title={search ? 'No matching quizzes' : 'No quizzes yet'}
            hint={
              search
                ? 'Try another search.'
                : teacher
                  ? canCreate
                    ? 'Create a quiz for one of your subjects.'
                    : 'Ask an administrator to link one of your subjects to a class.'
                  : student
                    ? 'Available quizzes and results will appear here.'
                    : 'Released results for your children will appear here.'
            }
          />
        )}
        {quizzes.map((quiz) => {
          const { attempts, status, closed } = quiz
          const released = status === 'released'
          const draft = status === 'draft'
          const submitted = student && attempts.length > 0
          const available = student && status === 'open' && !closed && attempts.length < quiz.maxAttempts
          const label = released
            ? 'Results released'
            : draft
              ? 'Draft'
              : quiz.draft
                ? 'In progress'
                : submitted && available
                  ? 'Retake available'
                  : submitted
                    ? 'Submitted'
                    : closed
                      ? 'Closed'
                      : 'Open'
          const show = (type: Exclude<Dialog['type'], 'edit'>) => setDialog({ type, quiz })
          return (
            <article key={quiz.id} className="qz-row">
              <span className="entry-icon tone mint">
                <ClipboardList size={19} />
              </span>
              <div className="qz-content">
                <div className="qz-labels">
                  <span
                    className={
                      'tone ' + (released || submitted ? 'mint' : draft ? 'yellow' : closed ? 'pink' : 'blue')
                    }
                  >
                    {label}
                  </span>
                  {quiz.className} · {quiz.subjectName} · {quiz.sessionName}
                </div>
                <h2>{quiz.title}</h2>
                <small>
                  {!teacher && quiz.teacherName + ' · '}
                  {quiz.count} {quiz.count === 1 ? 'question' : 'questions'} · {quiz.total}{' '}
                  {quiz.total === 1 ? 'point' : 'points'}
                  {(teacher || student) && ' · ' + policyLabel(quiz)}
                  {quiz.dueDate && ' · Due ' + displayDate(quiz.dueDate) + ' (UTC)'}
                  {teacher && !draft && ' · ' + attempts.filter((a) => a.counts).length + ' submitted'}
                </small>
                {quiz.draft && (
                  <p>
                    Saved {new Date(quiz.draft.savedAt).toLocaleString()} ·{' '}
                    {quiz.draft.answers.filter(complete).length} of {quiz.count} answered
                  </p>
                )}
                {released &&
                  !teacher &&
                  attempts
                    .filter((a) => a.counts)
                    .map((attempt) => (
                      <div className="qz-grade" key={attempt.studentId}>
                        <CheckCircle2 size={17} />
                        {!student && attempt.studentName + ' · '}
                        {scoreLabel(attempt, quiz)}
                        {quiz.maxAttempts > 1 && ' · ' + attemptLabel(attempt)}
                      </div>
                    ))}
                {submitted && !released && (
                  <p>
                    {available
                      ? attempts.length +
                        ' of ' +
                        quiz.maxAttempts +
                        ' attempts submitted. Scores appear after release.'
                      : 'Waiting for your teacher to release results.'}
                  </p>
                )}
                {teacher && (
                  <div className="qz-actions">
                    <button className="secondary" onClick={() => show('review')}>
                      Review quiz
                    </button>
                    {draft && (
                      <>
                        <button className="secondary" onClick={() => setDialog({ type: 'edit', quiz })}>
                          Edit draft
                        </button>
                        <button className="primary" onClick={() => show('open')}>
                          Publish quiz
                        </button>
                        <button
                          className="icon-btn danger"
                          aria-label="Delete draft"
                          onClick={() => show('delete')}
                        >
                          <Trash2 size={17} />
                        </button>
                      </>
                    )}
                    {status === 'open' && !closed && (
                      <button className="secondary" onClick={() => show('closed')}>
                        Close quiz
                      </button>
                    )}
                    {!released && !draft && (
                      <button className="primary" onClick={() => show('released')}>
                        Release results
                      </button>
                    )}
                  </div>
                )}
                {student && (released || available) && (
                  <div className="qz-actions">
                    {released ? (
                      <button className="secondary" onClick={() => show('review')}>
                        Review answers
                      </button>
                    ) : (
                      <button className="primary" onClick={() => show('take')}>
                        {quiz.draft ? 'Resume quiz' : submitted ? 'Retake quiz' : 'Take quiz'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          )
        })}
      </section>
      {dialog &&
        (dialog.type === 'edit' ? (
          <QuizEditor {...controls} quiz={dialog.quiz} />
        ) : dialog.type === 'take' ? (
          <TakeQuiz {...controls} quiz={dialog.quiz} />
        ) : dialog.type === 'review' ? (
          <Review quiz={dialog.quiz} teacher={teacher} close={close} />
        ) : (
          <Confirm {...controls} quiz={dialog.quiz} action={dialog.type} />
        ))}
    </div>
  )
}
