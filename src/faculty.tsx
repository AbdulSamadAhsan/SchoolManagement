import { useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Check, Pencil, Plus, Printer, Search, Sparkles, Trash2 } from 'lucide-react'
import { SubmitForm } from './forms'
import { type Actions, type School, type Write } from './model'
import { Empty, Modal } from './ui'
import { useBranding } from './school-brand'
import { PaperManager } from './faculty-papers'
import { DraftBuilder, type Draft } from './mentor'
import './faculty.css'

interface RecordId {
  id: string
  revision: number
  subjectId: string
}
interface Lesson extends RecordId {
  sessionId: string
  classId: string
}
export const levels = ['Easy', 'Standard', 'Challenge'] as const
export interface BankQuestion extends RecordId {
  level: (typeof levels)[number]
  topic: string
  prompt: string
  choices: string[]
  answer: string
  points: number
}
export interface Paper extends Lesson {
  title: string
  duration: number
  instructions: string
  createdAt: string
  total: number
  subjectName: string
  className: string
  schoolName: string
  sessionName: string
  questions: BankQuestion[]
  approval: null | { signedAt: string; name: string; ink: number[][][] }
  status: 'Verified' | 'Unsigned' | 'Revoked' | 'Invalid'
  digest: string
  reason: string | null
  revokedAt: string | null
}
interface Topic extends Lesson {
  title: string
  planned: number
  taught: number
}
interface Advice extends Lesson {
  studentId: string
  studentName: string
  teacherName: string
  className: string
  subjectName: string
  goal: string
  advice: string
  done: boolean
  updatedAt: string
}
export interface FacultyState {
  faculty?: { questions?: BankQuestion[]; papers?: Paper[]; topics?: Topic[]; recommendations: Advice[] }
}

export const Papers = PaperManager
export type Controls = { school: School; write: Write; close: () => void }
type Editor<T> = { edit?: T } | { remove: T }
export function Remove({
  row,
  write,
  close,
  title,
  label,
  path,
  hint,
}: { row: RecordId; title: string; label: string; path: string; hint?: string } & Controls) {
  return (
    <Modal title={title} close={close}>
      <SubmitForm
        close={close}
        danger
        submit={title}
        onSave={async () => {
          await write(path + '/' + row.id, { revision: row.revision }, 'DELETE', 'Record removed')
          close()
        }}
      >
        <p>
          Remove <b>{label}</b>?
        </p>
        {hint && <p>{hint}</p>}
      </SubmitForm>
    </Modal>
  )
}

function Tools({ label, edit, remove }: { label: string; edit: () => void; remove: () => void }) {
  return (
    <div className="fac-tools">
      <button className="icon-btn" aria-label={'Edit ' + label} onClick={edit}>
        <Pencil size={16} />
      </button>
      <button className="icon-btn danger" aria-label={'Delete ' + label} onClick={remove}>
        <Trash2 size={16} />
      </button>
    </div>
  )
}

type Selection = { subjectId: string; classId: string }
function useSelection(school: School, bank = false) {
  const { subjects } = school.teaching!
  const first = subjects.find((subject) => bank || subject.classIds.length > 0)
  return useState<Selection>({ subjectId: first?.id || '', classId: first?.classIds[0] || '' })
}
export function Scope({
  school,
  selected,
  change,
  bank = false,
}: {
  school: School
  selected: Selection
  change: (value: Selection) => void
  bank?: boolean
}) {
  const { subjects, classes } = school.teaching!
  const allowed = subjects.filter((subject) => bank || subject.classIds.length)
  const subject = allowed.find((item) => item.id === selected.subjectId)
  return (
    <>
      <label>
        Subject
        <select
          aria-label="Subject"
          value={selected.subjectId}
          onChange={(event) => {
            const subjectId = event.target.value
            change({ subjectId, classId: subjects.find((s) => s.id === subjectId)?.classIds[0] || '' })
          }}
          required
        >
          {allowed.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {!bank && (
        <label>
          Class
          <select
            aria-label="Class"
            value={selected.classId}
            onChange={(event) => change({ ...selected, classId: event.target.value })}
            required
          >
            {classes
              .filter((c) => subject?.classIds.includes(c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
      )}
    </>
  )
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="page-head fac-head">
      <h1>{title}</h1>
      {children}
    </div>
  )
}

function QuestionEditor({
  question,
  draft,
  write,
  close,
  subjectId,
  school,
}: Controls & { question?: BankQuestion; draft?: Draft; subjectId: string }) {
  const initial = question || draft
  const [multiple, toggle] = useState(!!initial?.choices?.length)
  const [options, setOptions] = useState(initial?.choices?.join('\n') || '')
  const choices = options
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const [answer, select] = useState(initial?.answer || '')
  async function save(data: FormData) {
    await write(
      question ? 'questions/' + question.id : 'questions',
      {
        ...Object.fromEntries(data),
        subjectId,
        choices: multiple ? choices : [],
        points: Number(data.get('points')),
        revision: question?.revision,
      },
      question ? 'PATCH' : 'POST',
      'Question saved',
    )
    close()
  }
  return (
    <Modal title={question ? 'Edit question' : 'Add question'} close={close} wide>
      <SubmitForm close={close} submit="Save question" onSave={save}>
        {draft && <p className="muted">Check the wording and model answer before saving this draft.</p>}
        <div className="fac-pair">
          <label>
            Topic
            <input
              data-focus
              required
              name="topic"
              maxLength={120}
              defaultValue={initial?.topic}
              placeholder={school.subjects.find((s) => s.id === subjectId)?.name + ' topic'}
            />
          </label>
          <label>
            Format
            <select
              value={multiple ? 'choice' : 'written'}
              onChange={(e) => toggle(e.target.value === 'choice')}
            >
              <option value="written">Written answer</option>
              <option value="choice">Multiple choice</option>
            </select>
          </label>
          <label>
            Difficulty
            <select name="level" defaultValue={initial?.level}>
              {levels.map((level) => (
                <option key={level}>{level}</option>
              ))}
            </select>
          </label>
          <label>
            Marks
            <input
              type="number"
              name="points"
              min={1}
              max={100}
              defaultValue={initial?.points || 1}
              required
            />
          </label>
        </div>
        <label>
          Question text
          <textarea
            className="fac-text"
            name="prompt"
            maxLength={700}
            rows={3}
            defaultValue={initial?.prompt}
            required
          />
        </label>
        {multiple ? (
          <>
            <label>
              Choices
              <textarea
                className="fac-text"
                maxLength={1000}
                rows={4}
                required
                value={options}
                onChange={(e) => setOptions(e.target.value)}
              />
              <small>Write 2 to 6 distinct options, one per line.</small>
            </label>
            <label>
              Correct answer
              <select
                name="answer"
                required
                value={choices.includes(answer) ? answer : ''}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">Choose an option</option>
                {choices.map((choice, i) => (
                  <option key={i} value={choice}>
                    {choice}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label>
            Model answer
            <textarea
              className="fac-text"
              name="answer"
              maxLength={1000}
              rows={3}
              defaultValue={initial?.answer}
              required
            />
          </label>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function QuestionBank({ school, write, navigate }: Actions) {
  const [selected, change] = useSelection(school, true)
  const [query, search] = useState('')
  const [level, filter] = useState('')
  const [generating, toggleDrafts] = useState(false)
  const [dialog, open] = useState<(Editor<BankQuestion> & { draft?: Draft }) | null>(null)
  const controls = { school, write, close: () => open(null) }
  const bank = (school.faculty?.questions || []).filter((q) => q.subjectId === selected.subjectId)
  const rows = bank.filter(
    (q) =>
      (!level || q.level === level) &&
      (q.prompt + ' ' + q.topic).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <div className="faculty">
      <Heading title="Question bank">
        <div className="fac-actions">
          <button
            className="secondary"
            aria-expanded={generating}
            disabled={!selected.subjectId}
            onClick={() => toggleDrafts(!generating)}
          >
            <Sparkles size={16} />
            {generating ? 'Close generator' : 'Generate questions'}
          </button>
          <button className="secondary" onClick={() => navigate('papers')}>
            Question papers <ArrowRight size={16} />
          </button>
          <button className="primary" disabled={!selected.subjectId} onClick={() => open({})}>
            <Plus size={17} />
            Add question
          </button>
        </div>
      </Heading>
      {generating && selected.subjectId && (
        <DraftBuilder school={school} subjectId={selected.subjectId} review={(draft) => open({ draft })} />
      )}
      <section className="panel">
        <div className="fac-filters">
          <Scope school={school} selected={selected} change={change} bank />
          <label>
            Difficulty
            <select value={level} onChange={(e) => filter(e.target.value)}>
              <option value="">All levels</option>
              {levels.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="fac-query">
            Find a question
            <div className="filter-search">
              <Search size={17} />
              <input
                type="search"
                placeholder="Search topics or questions"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </div>
          </label>
        </div>
        <div className="fac-summary">
          {rows.length} of {bank.length} questions · Only you can view this bank.
        </div>
        {rows.map((row) => (
          <article key={row.id} className="fac-row">
            <div className="fac-flex">
              <div className="fac-line">
                <span className={'tone ' + { Easy: 'mint', Standard: 'blue', Challenge: 'peach' }[row.level]}>
                  {row.level}
                </span>
                {row.topic} · {row.points} {row.points === 1 ? 'mark' : 'marks'}
              </div>
              <h3>{row.prompt}</h3>
              {row.choices.length > 0 && (
                <ol type="A">
                  {row.choices.map((choice) => (
                    <li key={choice}>{choice}</li>
                  ))}
                </ol>
              )}
              <details>
                <summary>Model answer</summary>
                <p>{row.answer}</p>
              </details>
            </div>
            <Tools label="question" edit={() => open({ edit: row })} remove={() => open({ remove: row })} />
          </article>
        ))}
        {!rows.length && (
          <Empty
            title={bank.length ? 'No matching questions' : 'No questions yet'}
            hint={
              selected.subjectId
                ? 'Save a question and model answer for your next paper.'
                : 'Ask an administrator to assign you a subject.'
            }
          />
        )}
      </section>
      {dialog &&
        ('remove' in dialog ? (
          <Remove
            {...controls}
            path="questions"
            row={dialog.remove}
            label={dialog.remove.prompt}
            title="Delete question"
            hint="Previously generated papers will keep their copy."
          />
        ) : (
          <QuestionEditor
            {...controls}
            question={dialog.edit}
            draft={dialog.draft}
            subjectId={selected.subjectId}
          />
        ))}
    </div>
  )
}

const complete = (topics: Topic[]) => {
  const planned = topics.reduce((n, t) => n + t.planned, 0)
  const taught = topics.reduce((n, t) => n + t.taught, 0)
  return { planned, taught, percent: planned ? Math.round((100 * taught) / planned) : 0 }
}
function Coverage({ topics }: { topics: Topic[] }) {
  const { planned, taught, percent } = complete(topics)
  return (
    <div className="fac-meter">
      <span>
        {taught} of {planned} lessons · {percent}%
      </span>
      <progress max={planned || 1} value={taught} aria-label="Syllabus completed" />
    </div>
  )
}
export function Syllabus({ school, write }: Actions) {
  const [selected, change] = useSelection(school)
  const [dialog, open] = useState<Editor<Topic> | null>(null)
  const controls = { school, write, close: () => open(null) }
  const topic = dialog && 'edit' in dialog ? dialog.edit : undefined
  const [planned, plan] = useState(1)
  const [taught, record] = useState(0)
  const rows = (school.faculty?.topics || []).filter(
    (row) => row.subjectId === selected.subjectId && row.classId === selected.classId,
  )
  function edit(row?: Topic) {
    plan(row?.planned || 1)
    record(row?.taught || 0)
    open({ edit: row })
  }
  async function save(form: FormData) {
    await write(
      topic ? 'syllabus/' + topic.id : 'syllabus',
      {
        ...selected,
        sessionId: school.teaching!.session.id,
        title: form.get('title'),
        planned,
        taught,
        revision: topic?.revision,
      },
      topic ? 'PATCH' : 'POST',
      'Syllabus updated',
    )
    controls.close()
  }
  return (
    <div className="faculty">
      <Heading title="Syllabus tracker">
        <button className="primary" disabled={!selected.classId} onClick={() => edit()}>
          <Plus size={17} />
          Add topic
        </button>
      </Heading>
      <section className="panel">
        <div className="fac-filters">
          <Scope school={school} selected={selected} change={change} />
          <div className="fac-query">
            <b>{school.teaching!.session.name}</b>
            <Coverage topics={rows} />
          </div>
        </div>
        {rows.map((row) => (
          <article className="fac-row" key={row.id}>
            <div className="fac-flex">
              <div className="fac-line">
                <span
                  className={'tone ' + (row.taught === row.planned ? 'mint' : row.taught ? 'blue' : 'yellow')}
                >
                  {row.taught === row.planned ? 'Complete' : row.taught ? 'In progress' : 'Planned'}
                </span>
              </div>
              <h3>{row.title}</h3>
              <Coverage topics={[row]} />
            </div>
            <Tools label="topic" edit={() => edit(row)} remove={() => open({ remove: row })} />
          </article>
        ))}
        {!rows.length && (
          <Empty
            title="No topics yet"
            hint={
              selected.classId
                ? 'Plan lessons for a topic, then update its completed count as you teach.'
                : 'Your subject needs a linked class.'
            }
          />
        )}
      </section>
      {dialog &&
        ('remove' in dialog ? (
          <Remove
            {...controls}
            path="syllabus"
            row={dialog.remove}
            label={dialog.remove.title}
            title="Delete topic"
          />
        ) : (
          <Modal title={topic ? 'Update topic' : 'Add topic'} close={controls.close}>
            <SubmitForm close={controls.close} submit="Save topic" onSave={save}>
              <label>
                Topic name
                <input name="title" data-focus maxLength={120} defaultValue={topic?.title} required />
              </label>
              <div className="fac-pair">
                <label>
                  Planned lessons
                  <input
                    type="number"
                    value={planned || ''}
                    onChange={(e) => plan(Number(e.target.value))}
                    min="1"
                    max="500"
                    required
                  />
                </label>
                <label>
                  Completed lessons
                  <input
                    type="number"
                    value={taught}
                    onChange={(e) => record(Number(e.target.value))}
                    min="0"
                    max={planned}
                    required
                  />
                </label>
              </div>
              <button type="button" className="secondary" onClick={() => record(planned)}>
                <Check size={16} />
                Mark all complete
              </button>
            </SubmitForm>
          </Modal>
        ))}
    </div>
  )
}

function suggestion(school: School, studentId: string, subjectId: string) {
  const { exams, attendance } = school.teaching!
  const results = exams
    .filter((e) => e.subjectId === subjectId)
    .flatMap((e) => {
      const grade = e.results.find((r) => r.studentId === studentId)
      return grade ? [{ name: e.name, percent: Math.round((100 * grade.marks) / e.totalMarks) }] : []
    })
  const average = results.length
    ? Math.round(results.reduce((sum, r) => sum + r.percent, 0) / results.length)
    : null
  const weak = results.sort((a, b) => a.percent - b.percent)[0]
  const sessions = attendance.filter((r) => r.studentId === studentId && r.status !== 'excused')
  const missed = sessions.filter((r) => r.status === 'absent').length
  const summary = [
    average !== null ? average + '% average across ' + results.length + ' graded exams' : 'No exam marks yet',
    sessions.length ? missed + ' absences across ' + sessions.length + ' recorded days' : 'No attendance yet',
  ].join(' · ')
  const suggestions = []
  if (weak && weak.percent < 75)
    suggestions.push(
      'Review your answers from ' +
        weak.name +
        ' (' +
        weak.percent +
        '%). Retry two missed questions and bring one question to our next lesson.',
    )
  if (missed > 0 && missed / sessions.length >= 0.1)
    suggestions.push('Catch up on material from your missed lessons. Bring a short summary of the key ideas.')
  if (!suggestions.length)
    suggestions.push(
      average !== null && average >= 75
        ? 'Try a more challenging problem and explain your method to a classmate.'
        : 'Complete a short practice exercise and note which steps you would like to review.',
    )
  return { summary, advice: suggestions.join('\n') }
}

function AdviceEditor({
  school,
  write,
  close,
  entry,
  selected,
}: Controls & { entry?: Advice; selected: Selection }) {
  const students = school.teaching!.students.filter((s) => s.classId === selected.classId)
  const [studentId, choose] = useState(entry?.studentId || students[0]?.id)
  const [advice, change] = useState(entry?.advice || '')
  const draft = suggestion(school, studentId, selected.subjectId)
  async function save(data: FormData) {
    await write(
      entry ? 'recommendations/' + entry.id : 'recommendations',
      {
        ...selected,
        studentId,
        sessionId: school.teaching!.session.id,
        goal: data.get('goal'),
        advice,
        done: data.get('status') === 'done',
        revision: entry?.revision,
      },
      entry ? 'PATCH' : 'POST',
      'Recommendation shared',
    )
    close()
  }
  return (
    <Modal title={entry ? 'Edit recommendation' : 'New recommendation'} close={close} wide>
      <SubmitForm close={close} submit="Share recommendation" onSave={save}>
        <label>
          Student
          <select
            disabled={!!entry}
            value={studentId}
            required
            onChange={(e) => {
              choose(e.target.value)
              change('')
            }}
          >
            {students.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name} · {s.id}
              </option>
            ))}
          </select>
        </label>
        <div className="fac-suggestion">
          <b>Recorded progress</b>
          <p>{draft.summary}</p>
          <button
            type="button"
            className="secondary"
            onClick={() => change(advice ? advice + '\n' + draft.advice : draft.advice)}
          >
            Insert suggested steps
          </button>
        </div>
        <label>
          Goal
          <input name="goal" key={studentId} defaultValue={entry?.goal} required maxLength={120} />
        </label>
        <label>
          Next steps
          <textarea
            className="fac-text"
            value={advice}
            onChange={(e) => change(e.target.value)}
            rows={4}
            required
            maxLength={1500}
          />
        </label>
        <label>
          Progress
          <select name="status" defaultValue={entry?.done ? 'done' : 'active'}>
            <option value="active">Active</option>
            <option value="done">Complete</option>
          </select>
        </label>
        <small>Visible to this student and their linked parents while enrolled in this class.</small>
      </SubmitForm>
    </Modal>
  )
}

export function Recommendations({ school, write }: Actions) {
  const teacher = school.user.role === 'teacher'
  const [selected, change] = useState<Selection>(() => {
    const subject = school.teaching?.subjects.find((item) => item.classIds.length)
    return { subjectId: subject?.id || '', classId: subject?.classIds[0] || '' }
  })
  const [dialog, open] = useState<Editor<Advice> | null>(null)
  const [query, search] = useState('')
  const controls = { school, write, close: () => open(null) }
  const canAdd = school.teaching?.students.some((s) => s.classId === selected.classId)
  const rows = (school.faculty?.recommendations || []).filter(
    (row) =>
      (!teacher || (row.subjectId === selected.subjectId && row.classId === selected.classId)) &&
      [row.studentName, row.studentId, row.goal, row.subjectName]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  )
  return (
    <div className="faculty">
      <Heading title="Learning recommendations">
        {teacher && (
          <button className="primary" disabled={!canAdd} onClick={() => open({})}>
            <Plus size={17} />
            New recommendation
          </button>
        )}
      </Heading>
      <section className="panel">
        <div className="fac-filters">
          {teacher && <Scope school={school} selected={selected} change={change} />}
          <label className="fac-query">
            Find a recommendation
            <div className="filter-search">
              <Search size={17} />
              <input
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder={teacher ? 'Search by student or goal' : 'Search by subject or goal'}
              />
            </div>
          </label>
        </div>
        {rows.map((row) => (
          <article className="fac-row" key={row.id}>
            <span className="entry-icon tone mint">
              <BookOpen size={18} />
            </span>
            <div className="fac-flex">
              <div className="fac-line">
                <span className={'tone ' + (row.done ? 'mint' : 'blue')}>
                  {row.done ? 'Complete' : 'Active'}
                </span>
                {row.subjectName} · {row.className}{' '}
                {school.user.role !== 'student' && ' · ' + row.studentName + ' (' + row.studentId + ')'}
              </div>
              <h3>{row.goal}</h3>
              <p>{row.advice}</p>
              <small>
                {row.teacherName} · {new Date(row.updatedAt).toLocaleDateString()}
              </small>
            </div>
            {teacher && (
              <Tools
                label="recommendation"
                edit={() => open({ edit: row })}
                remove={() => open({ remove: row })}
              />
            )}
          </article>
        ))}
        {!rows.length && (
          <Empty
            title="No recommendations"
            hint={
              teacher && !canAdd
                ? 'Choose a class with enrolled students.'
                : teacher
                  ? 'Share a goal and practical next steps with one student.'
                  : 'Recommendations shared by teachers will appear here.'
            }
          />
        )}
      </section>
      {dialog &&
        ('remove' in dialog ? (
          <Remove
            {...controls}
            path="recommendations"
            row={dialog.remove}
            label={dialog.remove.goal}
            title="Delete recommendation"
            hint="This removes it from the student and parent views."
          />
        ) : (
          <AdviceEditor {...controls} entry={dialog.edit} selected={selected} />
        ))}
    </div>
  )
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const duration = (value: number) => Math.floor(value / 60) + 'h ' + (value % 60) + 'm'
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export function Workload({ school }: Actions) {
  const teacher = school.teaching!
  const branding = useBranding()
  const [subject, filter] = useState('')
  const [group, select] = useState('')
  function matches(item: { subjectId: string; classId: string }) {
    return (!subject || item.subjectId === subject) && (!group || item.classId === group)
  }
  const periods = teacher.periods.filter(matches)
  const work = (school.coursework || []).filter(matches)
  const submissions = (school.submissions || []).filter((s) => work.some((w) => w.id === s.courseworkId))
  const ungraded = submissions.filter((s) => !s.feedback).length
  const rows = teacher.subjects.flatMap((s) =>
    s.classIds
      .filter((classId) => matches({ subjectId: s.id, classId }))
      .map((classId) => {
        const here = (item: { subjectId: string; classId: string }) =>
          item.subjectId === s.id && item.classId === classId
        const lessons = periods.filter(here)
        const topics = (school.faculty?.topics || []).filter(here)
        return {
          key: s.id + classId,
          title: s.name + ' · ' + teacher.classes.find((c) => c.id === classId)?.name,
          count: lessons.length,
          minutes: lessons.reduce((sum, p) => sum + minutes(p.endTime) - minutes(p.startTime), 0),
          students: teacher.students.filter((item) => item.classId === classId).length,
          work: work.filter(here).length,
          graded: submissions.filter(
            (s) => s.feedback && work.some((item) => s.courseworkId === item.id && here(item)),
          ).length,
          quizzes: (school.quizzes || []).filter((q) => here(q) && q.status !== 'draft').length,
          topics,
        }
      }),
  )
  const daily = days.map((day, i) => {
    const items = periods
      .filter((p) => p.day === i + 1)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
    let last = 0,
      overlap = 0,
      planned = 0
    for (const item of items) {
      const start = minutes(item.startTime),
        end = minutes(item.endTime)
      planned += end - start
      overlap += Math.max(0, Math.min(last, end) - start)
      last = Math.max(last, end)
    }
    return { day, slots: items.length, planned, overlap }
  })
  const max = Math.max(1, ...daily.map((d) => d.planned))
  const total = daily.reduce((sum, d) => sum + d.planned, 0)
  const overlap = daily.reduce((sum, d) => sum + d.overlap, 0)
  return (
    <div className="faculty fac-print">
      <Heading title="Teaching workload">
        <button className="secondary" onClick={() => window.print()}>
          <Printer size={16} />
          Print report
        </button>
      </Heading>
      <section className="panel fac-work">
        <div className="fac-filters">
          <label>
            Subject
            <select value={subject} onChange={(e) => filter(e.target.value)}>
              <option value="">All subjects</option>
              {teacher.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Class
            <select value={group} onChange={(e) => select(e.target.value)}>
              <option value="">All classes</option>
              {teacher.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="fac-work-body">
          <h2>{branding.name} · Teaching workload</h2>
          <p>
            {school.user.name} · {teacher.session.name} ·{' '}
            {teacher.subjects.find((s) => s.id === subject)?.name || 'All subjects'} ·{' '}
            {teacher.classes.find((c) => c.id === group)?.name || 'All classes'}
          </p>
          <div className="fac-metrics">
            {[
              [duration(total), 'Scheduled per week'],
              [periods.length, 'Weekly periods'],
              [work.length, 'Posts this session'],
              [ungraded, 'Awaiting feedback'],
            ].map(([value, label]) => (
              <div key={label}>
                <strong>{value}</strong>
                <small>{label}</small>
              </div>
            ))}
          </div>
          <p>
            Weekly estimates include all periods linked to your subjects. Shared teaching periods may appear
            for multiple teachers.
          </p>
          {!!overlap && (
            <p className="fac-warning">
              Overlapping periods account for {duration(overlap)}. The weekly schedule covers{' '}
              {duration(total - overlap)} of distinct time.
            </p>
          )}
          {daily.map((d) => (
            <div className="fac-day" key={d.day}>
              <span>{d.day}</span>
              <progress value={d.planned} max={max} aria-label={d.day} />
              <b>{duration(d.planned)}</b>
            </div>
          ))}
        </div>
        {rows.map((row) => (
          <article key={row.key} className="fac-row">
            <div className="fac-flex">
              <h3>{row.title}</h3>
              <p>
                {row.students} students · {row.count} periods per week · {duration(row.minutes)}
              </p>
              <small>
                {row.work} posts · {row.quizzes} published quizzes · {row.graded} graded submissions
              </small>
              {row.topics.length > 0 && <Coverage topics={row.topics} />}
            </div>
          </article>
        ))}
        {!rows.length && <Empty title="No linked subjects for this selection" />}
      </section>
    </div>
  )
}
