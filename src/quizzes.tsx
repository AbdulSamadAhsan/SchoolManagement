import { useState } from 'react'
import { CheckCircle2, ClipboardList, Plus, Search, Trash2, X } from 'lucide-react'
import { displayDate } from './billing'
import { SubmitForm } from './forms'
import { type Actions, type School, type Write } from './model'
import { Empty, Modal } from './ui'
import './quizzes.css'

interface Question {
  prompt: string
  choices: string[]
  correct?: number
  points: number
}
interface Attempt {
  studentId: string
  studentName: string
  score?: number
  answers?: number[]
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
        <label>
          Question order
          <select name="order" defaultValue={quiz?.shuffle ? 'random' : 'fixed'}>
            <option value="fixed">As written</option>
            <option value="random">Shuffle automatically for each student</option>
          </select>
          <small>Each student keeps the same order when reopening the quiz.</small>
        </label>
        {questions.map((question, i) => {
          const { choices, correct, points } = question
          function removeChoice(index: number) {
            update(i, {
              choices: choices.filter((_, j) => j !== index),
              correct:
                correct === undefined || correct === index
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
                {choices.length < 6 && (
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
                <label>
                  Correct answer
                  <select
                    required
                    value={correct ?? ''}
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
  async function submit(form: FormData) {
    const answers = quiz.questions.map((_, i) => Number(form.get('answer' + i)))
    await write('attempts', { quizId: quiz.id, answers }, 'POST', 'Quiz submitted')
    close()
  }
  return (
    <Modal wide title="Take quiz" close={close}>
      <SubmitForm onSave={submit} close={close} submit="Submit quiz">
        <div className="qz-intro">
          <h3>{quiz.title}</h3>
          <p>Answer all questions. You have one attempt and cannot change submitted answers.</p>
        </div>
        {quiz.questions.map(({ prompt, choices, points }, i) => (
          <fieldset key={i} className="qz-question">
            <legend>
              {i + 1}. {prompt}
            </legend>
            <small>
              {points} {points === 1 ? 'point' : 'points'}
            </small>
            {choices.map((option, j) => (
              <label className="qz-option" key={j}>
                <input required type="radio" name={'answer' + i} value={j} />
                <span>{option}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </SubmitForm>
    </Modal>
  )
}

const scoreLabel = (attempt: Attempt, quiz: Quiz) =>
  `${attempt.score} / ${quiz.total} · ${Math.round((100 * attempt.score!) / quiz.total)}%`
function Review({ quiz, close, teacher }: { quiz: Quiz; close: () => void; teacher: boolean }) {
  const [selected, choose] = useState(teacher ? '' : quiz.attempts[0]?.studentId)
  const attempt = quiz.attempts.find((item) => item.studentId === selected)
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
        {teacher && quiz.attempts.length > 0 && (
          <label>
            View answers
            <select value={selected} onChange={(event) => choose(event.target.value)}>
              <option value="">Answer key</option>
              {quiz.attempts.map((item) => (
                <option key={item.studentId} value={item.studentId}>
                  {item.studentName} · {item.studentId}
                </option>
              ))}
            </select>
          </label>
        )}
        {teacher && !attempt && quiz.attempts.length > 0 && (
          <div>
            <h3>Submissions</h3>
            {quiz.attempts.map((item) => (
              <button key={item.studentId} className="qz-attempt" onClick={() => choose(item.studentId)}>
                <span>
                  {item.studentName} <small>{item.studentId}</small>
                </span>
                <b>{scoreLabel(item, quiz)}</b>
              </button>
            ))}
          </div>
        )}
        {attempt && (
          <div className="qz-intro">
            <b>{scoreLabel(attempt, quiz)}</b>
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
                  {answer === correct ? points : 0} of {points} points
                </small>
              )}
              {choices.map((text, j) => (
                <p key={j} className={j === correct ? 'qz-correct' : j === answer ? 'danger' : ''}>
                  {text}
                  {j === correct && <strong> · Correct</strong>}
                  {j === answer && <strong> · Selected</strong>}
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
  open: ['Publish quiz', 'Students in this class can submit once. Questions and scores will be locked.'],
  closed: ['Close quiz', 'End submissions now. Scores stay private until you release them.'],
  released: [
    'Release results',
    'End submissions and share each score with the student and linked parents. Students can review their answers. This cannot be undone.',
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
          const label = released
            ? 'Results released'
            : draft
              ? 'Draft'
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
                  {quiz.dueDate && ' · Due ' + displayDate(quiz.dueDate) + ' (UTC)'}
                  {teacher && !draft && ' · ' + attempts.length + ' submitted'}
                </small>
                {released &&
                  !teacher &&
                  attempts.map((attempt) => (
                    <div className="qz-grade" key={attempt.studentId}>
                      <CheckCircle2 size={17} />
                      {!student && attempt.studentName + ' · '}
                      {scoreLabel(attempt, quiz)}
                    </div>
                  ))}
                {submitted && !released && <p>Waiting for your teacher to release results.</p>}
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
                {student && (released || !submitted) && (
                  <div className="qz-actions">
                    {released ? (
                      <button className="secondary" onClick={() => show('review')}>
                        Review answers
                      </button>
                    ) : (
                      <button className="primary" onClick={() => show('take')}>
                        Take quiz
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
