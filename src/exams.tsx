import { CopyForOffline, TeacherDrafts } from './teacher-drafts'
import { useRef, useState } from 'react'
import { CircleAlert, ClipboardCheck, Ellipsis, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { compare, matches, request, type ManagementProps, type Student } from './model'
import { Avatar, Empty, Modal, Popup } from './ui'
import { SubmitForm } from './forms'
import './exams.css'

export interface Exam {
  id: string
  name: string
  sessionId: string
  classId: string
  subjectId: string
  date: string
  time: string
  totalMarks: number
  results: { studentId: string; marks: number }[]
}

type DialogState = { mode: 'edit'; exam?: Exam } | { mode: 'marks' | 'delete'; exam: Exam }
type DialogProps = ManagementProps & { close: () => void }

const formatDate = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' })
const formatTime = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' })

function average(marks: number[], total: number) {
  return marks.length
    ? Number(((marks.reduce((a, b) => a + b, 0) / marks.length / total) * 100).toFixed(1)) + '%'
    : '—'
}

function ExamForm({
  school,
  session,
  write,
  close,
  exam,
  filter,
}: DialogProps & { exam?: Exam; filter: string }) {
  const [classId, setClassId] = useState(exam?.classId || filter)
  const subjects = school.subjects.filter((subject) => subject.classIds.includes(classId)).sort(compare)
  const graded = !!exam?.results.length
  const title = exam ? 'Edit exam' : 'Add exam'

  return (
    <Modal title={title} close={close}>
      <SubmitForm
        close={close}
        submit={exam ? 'Save changes' : title}
        disabled={!!classId && !subjects.length}
        onSave={async (data) => {
          await write(
            exam ? 'exams/' + exam.id : 'exams',
            {
              sessionId: session.id,
              name: data.get('name'),
              classId,
              subjectId: graded ? exam!.subjectId : data.get('subjectId'),
              date: data.get('date'),
              time: data.get('time'),
              totalMarks: Number(data.get('totalMarks')),
            },
            exam ? 'PATCH' : 'POST',
            exam ? 'Exam updated' : 'Exam added',
          )
          close()
        }}
      >
        <label>
          Exam name
          <input
            name="name"
            required
            data-focus
            maxLength={120}
            placeholder="e.g. Midterm"
            defaultValue={exam?.name}
          />
        </label>
        <div className="exam-pair">
          <label>
            Class
            <select
              aria-label="Class"
              disabled={graded}
              required
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
            >
              <option value="">Choose class</option>
              {[...school.classes].sort(compare).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Subject
            <select
              aria-label="Subject"
              name="subjectId"
              key={classId}
              required
              disabled={graded || !subjects.length}
              defaultValue={exam?.classId === classId ? exam.subjectId : ''}
            >
              <option value="">Choose subject</option>
              {subjects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {graded && <small>Recorded marks belong to this class and subject.</small>}
        {!school.classes.length ? (
          <p className="hint">Create a class and link its subjects before adding an exam.</p>
        ) : (
          classId &&
          !subjects.length && (
            <p className="hint">Assign a subject to this class in Classes before scheduling an exam.</p>
          )
        )}
        <div className="exam-pair">
          <label>
            Date
            <input
              name="date"
              type="date"
              min={session.startDate}
              max={session.endDate}
              required
              defaultValue={exam?.date}
            />
          </label>
          <label>
            Start time
            <input name="time" type="time" required defaultValue={exam?.time || '09:00'} />
          </label>
        </div>
        <label>
          Total marks
          <input
            name="totalMarks"
            type="number"
            min={0.01}
            step="0.01"
            required
            defaultValue={exam?.totalMarks ?? 100}
          />
        </label>
      </SubmitForm>
    </Modal>
  )
}

const asMark = (value?: string) => (value === undefined || value === '' ? null : Number(value))

export function MarksForm({
  school,
  write,
  close,
  exam,
  draftOnly = false,
  refresh,
}: Pick<ManagementProps, 'school' | 'write' | 'refresh'> & {
  close: () => void
  exam: Exam
  draftOnly?: boolean
}) {
  const teacher = school.user.role === 'teacher'
  const release = school.assessment?.releases?.find((item) => item.examId === exam.id)
  const [draft, setDraft] = useState(draftOnly || !!release)
  const [query, setQuery] = useState('')
  const [saved, setSaved] = useState(() => {
    const original = new Map(exam.results.map((r) => [r.studentId, String(r.marks)]))
    for (const row of release?.results ?? [])
      original.set(row.studentId, row.marks === null ? '' : String(row.marks))
    return original
  })
  const [marks, setMarks] = useState(() => Object.fromEntries(saved))
  const [conflicts, setConflicts] = useState(new Map<string, string>())
  const reviewBox = useRef<HTMLDivElement>(null)
  const refreshOnClose = useRef(false)
  const roster = school.teaching?.students.map((student) => ({ ...student, email: '' })) ?? school.students
  const students = roster.filter((s) => s.classId === exam.classId || saved.has(s.id)).sort(compare)
  const filtered = students.filter((s) => matches(s, query))
  const changed = students.filter((s) => asMark(marks[s.id]) !== asMark(saved.get(s.id)))
  const scores = Object.values(marks)
    .filter((m) => m !== '')
    .map(Number)
  const valid = scores.every(
    (mark) => mark >= 0 && mark <= exam.totalMarks && Number(mark.toFixed(2)) === mark,
  )
  const subject = school.subjects.find((subject) => subject.id === exam.subjectId)
  const group = school.classes.find((c) => c.id === exam.classId)
  function cancel(event?: { preventDefault(): void }) {
    event?.preventDefault()
    if (
      (!teacher && !draft && !refreshOnClose.current) ||
      !changed.length ||
      window.confirm('Discard unsaved marks?')
    ) {
      close()
      if (refreshOnClose.current) refresh?.().catch(() => {})
    }
  }

  async function reviewConflicts() {
    refreshOnClose.current = true
    const state = await request('state')
    if (state.user?.id !== school.user.id || state.user.role !== school.user.role) return false
    const latest = (state.teaching?.exams ?? state.exams)?.find((item) => item.id === exam.id)
    if (
      !latest ||
      latest.classId !== exam.classId ||
      latest.subjectId !== exam.subjectId ||
      latest.totalMarks !== exam.totalMarks ||
      state.assessment?.releases?.some((item) => item.examId === exam.id)
    )
      return false
    const current = new Map(latest.results.map((row) => [row.studentId, row.marks]))
    const rows = new Map<string, string>()
    for (const { id } of changed) {
      const value = current.get(id) ?? null
      if (value !== asMark(saved.get(id))) rows.set(id, String(value ?? ''))
    }
    if (!rows.size) return false
    setConflicts(rows)
    requestAnimationFrame(() => reviewBox.current?.focus())
    return true
  }

  function resolve(id: string, keepCurrent: boolean) {
    const current = conflicts.get(id)!
    setSaved((before) => new Map(before).set(id, current))
    if (keepCurrent) setMarks((before) => ({ ...before, [id]: current }))
    setConflicts((before) => {
      const remaining = new Map(before)
      remaining.delete(id)
      return remaining
    })
  }

  return (
    <Modal wide title={saved.size ? 'Edit marks' : 'Enter marks'} close={cancel}>
      <SubmitForm
        close={cancel}
        submit={draft ? 'Save draft' : 'Save marks'}
        disabled={!changed.length || !valid || conflicts.size > 0}
        onSave={async () => {
          const results = changed.map(({ id }) => ({
            studentId: id,
            marks: asMark(marks[id]),
            previous: asMark(saved.get(id)),
          }))
          if (draft)
            await write(
              'assessment',
              { action: 'draft', examId: exam.id, revision: release?.revision ?? 0, results },
              'POST',
              'Draft saved for review',
            )
          else {
            try {
              await write((teacher ? 'marks/' : 'exams/') + exam.id, { results }, 'PATCH', 'Marks saved')
            } catch (error) {
              if ((error as { status?: number }).status === 409 && (await reviewConflicts())) return
              throw error
            }
          }
          close()
        }}
      >
        <div className="exam-summary">
          <b>{exam.name}</b>
          <small>
            {group?.name} · {subject?.name} · {exam.totalMarks} total marks
          </small>
          <div>
            <span>
              Graded{' '}
              <strong>
                {scores.length}/{students.length}
              </strong>
            </span>
            <span>
              Average <strong>{valid ? average(scores, exam.totalMarks) : '—'}</strong>
            </span>
          </div>
        </div>
        {conflicts.size > 0 && (
          <div className="exam-conflicts" ref={reviewBox} role="alert" tabIndex={-1}>
            <strong>
              <CircleAlert size={17} /> Review changed marks
            </strong>
            <p>
              Someone updated these marks. Nothing was saved. Choose a value for each student, then save your
              changes.
            </p>
            {students
              .filter((student) => conflicts.has(student.id))
              .map(({ id, name }) => (
                <section key={id} aria-label={'Review marks for ' + name}>
                  <b>
                    {name} · {id}
                  </b>
                  <div>
                    <div>
                      Current mark <strong>{conflicts.get(id) || 'Ungraded'}</strong>
                      <button type="button" className="secondary" onClick={() => resolve(id, true)}>
                        Keep current
                      </button>
                    </div>
                    <div>
                      Your proposal <strong>{marks[id] || 'Clear mark'}</strong>
                      <button type="button" className="secondary" onClick={() => resolve(id, false)}>
                        Use my change
                      </button>
                    </div>
                  </div>
                </section>
              ))}
          </div>
        )}
        {school.assessment?.releases && !draftOnly && !release && (
          <label className="exam-draft-choice">
            <input
              type="checkbox"
              checked={draft}
              disabled={conflicts.size > 0}
              onChange={(event) => setDraft(event.target.checked)}
            />
            Save as a draft for approval
          </label>
        )}
        {draft && (
          <small>
            Students keep their published marks until approval and publication. Submit your changes from Exam
            review.
          </small>
        )}
        {teacher && students.length > 0 && (
          <CopyForOffline
            owner={school.user.id}
            done={close}
            disabled={!valid || conflicts.size > 0}
            sheet={{
              title: [group?.name, exam.name, subject?.name, exam.date].join(' · '),
              sessionId: exam.sessionId,
              classId: exam.classId,
              date: exam.date,
              exam: {
                id: exam.id,
                name: exam.name,
                totalMarks: exam.totalMarks,
                subjectId: exam.subjectId,
                draft,
              },
              rows: students.map((student) => ({
                id: student.id,
                name: student.name,
                value: marks[student.id] ?? '',
                original: saved.get(student.id) ?? '',
              })),
            }}
          />
        )}
        {students.length ? (
          <>
            <label className="filter-search exam-find">
              <Search size={17} />
              <input
                aria-label="Search students"
                type="search"
                placeholder="Search students…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="exam-students">
              {filtered.map((student: Student) => (
                <div className="exam-student" key={student.id}>
                  <Avatar person={student} size={32} />
                  <div>
                    <b>{student.name}</b>
                    <small>
                      {student.id}
                      {student.classId !== exam.classId && ' · Former student'}
                    </small>
                  </div>
                  <input
                    aria-label={'Marks for ' + student.name}
                    type="number"
                    min={0}
                    max={exam.totalMarks}
                    step="0.01"
                    disabled={conflicts.has(student.id)}
                    placeholder="—"
                    value={marks[student.id] ?? ''}
                    onChange={(event) => setMarks({ ...marks, [student.id]: event.target.value })}
                  />
                </div>
              ))}
              {!filtered.length && <p className="subtle">No matching students.</p>}
            </div>
            {!valid ? (
              <p className="error" role="alert">
                Use marks between 0 and {exam.totalMarks} with up to two decimal places.
              </p>
            ) : (
              <small>
                Leave ungraded students blank. Clearing a saved mark removes it{' '}
                {draft ? 'on publication' : 'when you save'}.
              </small>
            )}
          </>
        ) : (
          <p className="hint">
            {teacher
              ? 'No students are enrolled in this class.'
              : 'Enroll students in this class before entering marks.'}
          </p>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Exams(props: ManagementProps) {
  const { school, session, write } = props
  const canSchedule = school.user.role === 'admin'
  const [modal, setModal] = useState<DialogState>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const classNames = new Map(school.classes.map((c) => [c.id, c.name]))
  const subjectNames = new Map(school.subjects.map((s) => [s.id, s.name]))
  const exams = (school.exams || []).filter((exam) => exam.sessionId === session.id)
  const filtered = exams.filter(
    (exam) =>
      (!filter || exam.classId === filter) &&
      [exam.name, classNames.get(exam.classId), subjectNames.get(exam.subjectId)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const close = () => setModal(undefined)

  return (
    <>
      {!canSchedule && <TeacherDrafts owner={school.user.id} write={write} />}
      <section className="panel exam-panel">
        <div className="toolbar">
          <label className="filter-search">
            <Search size={18} />
            <input
              type="search"
              aria-label="Search exams"
              placeholder="Search exams…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select aria-label="Filter by class" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All classes</option>
            {[...school.classes].sort(compare).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {canSchedule && (
            <button className="primary" onClick={() => setModal({ mode: 'edit' })}>
              <Plus size={18} />
              Add exam
            </button>
          )}
        </div>
        {!exams.length ? (
          <div className="empty exam-empty">
            <span className="entry-icon tone lilac">
              <ClipboardCheck size={26} />
            </span>
            <b>No exams scheduled</b>
            <span>
              {canSchedule
                ? 'Add an exam for a class to set the date and record marks.'
                : 'Exams appear here when the administrator schedules one for your subjects.'}
            </span>
          </div>
        ) : !filtered.length ? (
          <Empty title="No matching exams">
            <button
              className="text-btn"
              onClick={() => {
                setFilter('')
                setQuery('')
              }}
            >
              Clear filters
            </button>
          </Empty>
        ) : (
          <table className={canSchedule ? 'exam-table' : 'exam-table marks-only'}>
            <thead>
              <tr>
                <th>Exam</th>
                <th>Date &amp; time</th>
                <th>Results</th>
                <th className="exam-score-cell">Marks</th>
                {canSchedule && (
                  <th className="actions-cell">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map((exam) => {
                const marks = exam.results.map((r) => r.marks)
                const date = new Date(exam.date + 'T' + exam.time)
                const edit = () => setModal({ mode: 'edit', exam })
                const release = school.assessment?.releases?.find((item) => item.examId === exam.id)
                const locked = release?.status === 'submitted' || release?.status === 'approved'
                const score = () =>
                  locked ? props.navigate('assessment') : setModal({ mode: 'marks', exam })
                return (
                  <tr key={exam.id} onClick={score}>
                    <td>
                      <button
                        className="item-link"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (canSchedule) edit()
                          else score()
                        }}
                      >
                        <span className="entry-icon tone lilac">
                          <ClipboardCheck size={18} />
                        </span>
                        <span>
                          {exam.name}
                          <small>
                            {classNames.get(exam.classId)} · {subjectNames.get(exam.subjectId)}
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      {formatDate.format(date)}
                      <small>{formatTime.format(date)}</small>
                    </td>
                    <td>
                      {marks.length ? marks.length + ' graded' : 'Not graded'}
                      <small>
                        {marks.length
                          ? 'Average ' + average(marks, exam.totalMarks)
                          : exam.totalMarks + ' total marks'}
                      </small>
                    </td>
                    <td className="exam-score-cell">
                      <button
                        className="tag"
                        onClick={(e) => {
                          e.stopPropagation()
                          score()
                        }}
                      >
                        {locked
                          ? 'In review'
                          : release
                            ? 'Draft marks'
                            : marks.length
                              ? 'Edit marks'
                              : 'Enter marks'}
                      </button>
                    </td>
                    {canSchedule && (
                      <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                        <Popup label={'Actions for ' + exam.name} trigger={<Ellipsis size={20} />}>
                          <button onClick={edit}>
                            <Pencil />
                            Edit exam
                          </button>
                          <button className="danger" onClick={() => setModal({ mode: 'delete', exam })}>
                            <Trash2 />
                            Delete exam
                          </button>
                        </Popup>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {canSchedule && modal?.mode === 'edit' && (
          <ExamForm
            {...props}
            filter={filter}
            exam={modal.exam}
            close={close}
            write={async (...args) => {
              await write(...args)
              setFilter('')
              setQuery('')
            }}
          />
        )}
        {modal?.mode === 'marks' && <MarksForm {...props} close={close} exam={modal.exam} />}
        {canSchedule && modal?.mode === 'delete' && (
          <Modal title="Delete exam?" close={close}>
            <SubmitForm
              submit="Delete exam"
              close={close}
              danger
              onSave={async () => {
                await write('exams/' + modal.exam.id, {}, 'DELETE', 'Exam deleted')
                close()
              }}
            >
              <p>
                Delete <strong>{modal.exam.name}</strong> for {classNames.get(modal.exam.classId)}? This
                cannot be undone.
              </p>
              {modal.exam.results.length > 0 && (
                <p className="error">
                  This will permanently delete {modal.exam.results.length} recorded{' '}
                  {modal.exam.results.length === 1 ? 'mark' : 'marks'}.
                </p>
              )}
            </SubmitForm>
          </Modal>
        )}
      </section>
    </>
  )
}
