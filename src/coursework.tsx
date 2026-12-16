import { schoolHeaders } from './school-code'
import { Rubrics, RubricManager, RubricResult, RubricScore, rubricInput, type Assessment } from './studio'
import { SimilarityCheck } from './faculty-similarity'
import { createContext, useContext, useRef, useState } from 'react'
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Download,
  Ellipsis,
  FileText,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { displayDate } from './billing'
import { SubmitForm } from './forms'
import { compare, serverTime, type Actions, type School, type Write } from './model'
import { Modal, Popup } from './ui'
import './coursework.css'

export interface Coursework {
  id: string
  teacherId: string
  teacherName: string
  hasSubmissions?: boolean
  type: 'homework' | 'assignment' | 'material'
  sessionId: string
  subjectId: string
  classId: string
  title: string
  details: string
  dueDate: string | null
  createdAt: string
  revision: number
  file: { name: string; size: number } | null
}

const ChildContext = createContext('')
interface ReviewNote {
  rubric?: Assessment
  score: number
  comment: string
  reviewedAt: string
}
interface Version {
  id: string
  action: 'revised' | 'reopened' | 'regraded'
  changedAt: string
  submittedAt: string
  details: string | null
  file: Coursework['file']
  feedback?: ReviewNote
}
export interface Submission {
  feedback?: ReviewNote
  history: Version[]
  id: string
  courseworkId: string
  studentId: string
  studentName: string
  details: string
  submittedAt: string
  late: boolean
  revision: number
  file: { name: string; size: number } | null
}

const kinds = {
  homework: { label: 'Homework', icon: BookOpen, tone: 'mint' },
  assignment: { label: 'Assignment', icon: ClipboardList, tone: 'lilac' },
  material: { label: 'Study material', icon: FileText, tone: 'blue' },
}
type Kind = keyof typeof kinds
type Dialog =
  | { view: 'editor'; type: Kind; entry?: Coursework }
  | { view: 'read' | 'delete' | 'submissions'; entry: Coursework }
  | { view: 'submit'; entry: Coursework; response?: Submission }

const accepted = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,.pptx,.txt,.csv'
const sizeLabel = (size: number) =>
  size < 1024 * 1024 ? Math.ceil(size / 1024) + ' KB' : (size / 1024 / 1024).toFixed(1) + ' MB'

function encode(file: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Unable to read this file. Choose it again.'))
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] })
    reader.readAsDataURL(file)
  })
}

function Attachment({ entry }: { entry: Pick<Coursework, 'id' | 'file'> }) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const child = useContext(ChildContext)
  if (!entry.file) return null
  async function download() {
    setError('')
    setLoading(true)
    try {
      const response = await fetch((child ? '/api/childfiles/' + child + '/' : '/api/files/') + entry.id, {
        cache: 'no-store',
        headers: schoolHeaders,
      })
      if (response.status === 401) {
        window.location.reload()
        return
      }
      if (!response.ok) throw new Error('Attachment unavailable')
      const { name, data } = await response.json()
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch {
      setError('Unable to download the file. Refresh the page and try again.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div>
      <button
        className="cw-file"
        aria-label={'Download ' + entry.file.name}
        disabled={loading}
        onClick={download}
      >
        <Paperclip size={15} />
        <span>{loading ? 'Downloading…' : entry.file.name}</span>
        <small>{sizeLabel(entry.file.size)}</small>
        <Download size={15} />
      </button>
      {error && (
        <small role="alert" className="danger">
          {error}
        </small>
      )}
    </div>
  )
}

function useUpload(entry?: Coursework | Submission) {
  // Undefined keeps an existing attachment. Null explicitly removes it.
  const [upload, setUpload] = useState<File | null>()
  const [fileError, setFileError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const attachment = upload === undefined ? entry?.file : upload
  function choose(file?: File) {
    if (!file) return
    if (input.current) input.current.value = ''
    let error = ''
    if (!file.size || file.size > 3 * 1024 * 1024) error = 'Choose a non-empty file up to 3 MB.'
    else if (file.name.length > 180) error = 'Use a file name of 180 characters or fewer.'
    else if (!accepted.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)))
      error = 'Choose a supported file type.'
    setFileError(error)
    if (!error) setUpload(file)
  }
  return {
    attachment,
    fileError,
    encodeFile: () => (upload ? encode(upload) : upload),
    field: (
      <div className="cw-attachment">
        <input
          type="file"
          hidden
          ref={input}
          aria-label="Attachment"
          accept={accepted}
          onChange={(e) => choose(e.target.files?.[0])}
        />
        {attachment && (
          <div className="cw-current">
            <Paperclip size={16} />
            <span>{attachment.name}</span>
            <small>{sizeLabel(attachment.size)}</small>
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove attachment"
              onClick={() => {
                setUpload(null)
                setFileError('')
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
        <button type="button" className="secondary" onClick={() => input.current?.click()}>
          <Upload />
          {attachment ? 'Replace file' : 'Attach file'}
        </button>
        <small>PDF, JPG, PNG, DOCX, XLSX, PPTX, TXT or CSV up to 3 MB.</small>
        {fileError && (
          <div role="alert" className="error">
            {fileError}
            <button
              type="button"
              className="icon-btn"
              aria-label="Dismiss file error"
              onClick={() => setFileError('')}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    ),
  }
}

function Editor({
  school,
  write,
  dialog,
  initialSubject,
  initialClass,
  close,
  done,
}: {
  school: School
  write: Write
  dialog: Extract<Dialog, { view: 'editor' }>
  initialSubject: string
  initialClass: string
  close: () => void
  done: () => void
}) {
  const { type, entry } = dialog
  const { session, subjects, classes } = school.teaching!
  const offered = subjects.filter((s) => s.classIds.length).sort(compare)
  const [subjectId, setSubject] = useState(
    entry?.subjectId ||
      initialSubject ||
      offered.find((s) => s.classIds.includes(initialClass))?.id ||
      offered[0]?.id,
  )
  const subject = offered.find((s) => s.id === subjectId)
  const linked = classes.filter((c) => subject?.classIds.includes(c.id)).sort(compare)
  const [classId, setClass] = useState(
    entry?.classId || (subject?.classIds.includes(initialClass) ? initialClass : ''),
  )
  const instructions = type !== 'material'
  const { attachment, fileError, encodeFile, field } = useUpload(entry)
  const locked = !!entry?.hasSubmissions
  async function save(data: FormData) {
    const details = String(data.get('details')).trim()
    if (!details && !attachment) throw new Error('Add written details or attach a file.')
    await write(
      entry ? 'coursework/' + entry.id : 'coursework',
      {
        type,
        sessionId: session.id,
        subjectId,
        classId,
        title: data.get('title'),
        details,
        dueDate: data.get('dueDate'),
        file: await encodeFile(),
        revision: entry?.revision,
      },
      entry ? 'PATCH' : 'POST',
      kinds[type].label + (entry ? ' updated' : ' published'),
    )
    done()
  }
  return (
    <Modal title={(entry ? 'Edit ' : 'Add ') + type} close={close} wide>
      <SubmitForm
        submit={entry ? 'Save changes' : 'Publish'}
        close={close}
        onSave={save}
        disabled={!!fileError}
      >
        <label>
          Title
          <input
            data-focus
            name="title"
            required
            maxLength={120}
            defaultValue={entry?.title}
            placeholder={instructions ? 'e.g. Fractions practice' : 'e.g. Chapter 3 revision notes'}
          />
        </label>
        <div className="cw-pair">
          <label>
            Subject
            <select
              aria-label="Subject"
              disabled={locked}
              required
              value={subjectId}
              onChange={(e) => {
                const next = e.target.value
                setSubject(next)
                if (!offered.find((s) => s.id === next)?.classIds.includes(classId)) setClass('')
              }}
            >
              {offered.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Class
            <select
              aria-label="Class"
              disabled={locked}
              required
              value={classId}
              onChange={(e) => setClass(e.target.value)}
            >
              <option value="">Choose a class</option>
              {linked.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {locked && <small>Class and subject are locked because students have submitted work.</small>}
        {instructions && (
          <label>
            Due date
            <input
              type="date"
              name="dueDate"
              required
              min={session.startDate}
              max={session.endDate}
              defaultValue={entry?.dueDate || ''}
            />
          </label>
        )}
        <label>
          {instructions ? 'Instructions' : 'Details'}
          <textarea
            aria-label={instructions ? 'Instructions' : 'Details'}
            name="details"
            className="cw-notes"
            rows={3}
            maxLength={5000}
            defaultValue={entry?.details}
            placeholder={
              instructions ? 'What should students complete?' : 'Describe the material for students'
            }
          />
        </label>
        {field}
        <small>
          Add written details or a file for{' '}
          {linked.find((c) => c.id === classId)?.name || 'the selected class'}.
        </small>
      </SubmitForm>
    </Modal>
  )
}

const currentDay = () => new Date(serverTime()).toISOString().slice(0, 10)

function Due({ date }: { date: string }) {
  const now = currentDay()
  return (
    <span className={'cw-due' + (date === now ? ' today' : date < now ? ' past' : '')}>
      <CalendarDays size={14} />
      {date === now ? 'Due today' : (date < now ? 'Due date passed · ' : 'Due ') + displayDate(date)}
    </span>
  )
}

function Timestamp({ value }: { value: string }) {
  const when = new Date(value).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  })
  return <time dateTime={value}>{when} UTC</time>
}

function SubmissionTime({ response }: { response: Submission }) {
  return (
    <small className="cw-time">
      <span className={'tone ' + (response.late ? 'peach' : 'mint')}>
        {response.late ? 'Submitted late' : 'Submitted'}
      </span>
      <Timestamp value={response.submittedAt} />
    </small>
  )
}

function Feedback({ entry, write }: { entry: Submission; write: Write }) {
  const [editing, edit] = useState(false)
  const [error, setError] = useState('')
  const feedback = entry.feedback
  if (!editing)
    return (
      <>
        <div className="cw-footer">
          <button className="text-btn" onClick={() => edit(true)}>
            {feedback ? 'Edit feedback' : 'Grade submission'}
          </button>
          {feedback && (
            <button
              className="text-btn"
              onClick={async () => {
                if (
                  !window.confirm(
                    'Reopen this work for corrections? The current grade and feedback will move to version history.',
                  )
                )
                  return
                try {
                  await write(
                    'feedback/' + entry.id,
                    { revision: entry.revision },
                    'DELETE',
                    'Submission reopened',
                  )
                } catch (e) {
                  setError((e as Error).message)
                }
              }}
            >
              Reopen work
            </button>
          )}
        </div>
        {error && <small role="alert">{error}</small>}
      </>
    )
  return (
    <SubmitForm
      close={() => edit(false)}
      submit="Save feedback"
      onSave={async (data) => {
        await write(
          'feedback/' + entry.id,
          {
            revision: entry.revision,
            score: Number(data.get('score')),
            rubric: rubricInput(data),
            comment: data.get('comment'),
          },
          'PATCH',
          'Feedback saved',
        )
        edit(false)
      }}
    >
      <RubricScore feedback={feedback} />
      <label>
        Feedback
        <textarea name="comment" defaultValue={feedback?.comment} maxLength={1000} rows={3} />
      </label>
      <small>Grading locks the submission. You can reopen it to allow corrections.</small>
    </SubmitForm>
  )
}
function ReviewDetails({ feedback, archived = false }: { feedback: ReviewNote; archived?: boolean }) {
  return (
    <div className="feedback-box">
      <b>
        {archived ? 'Previous grade' : 'Grade'} · {feedback.score}/100
      </b>
      <small>
        Reviewed <Timestamp value={feedback.reviewedAt} />
      </small>
      {feedback.rubric && <RubricResult assessment={feedback.rubric} />}
      {feedback.comment && <p>{feedback.comment}</p>}
    </div>
  )
}

function VersionHistory({ history }: { history: Version[] }) {
  if (!history.length) return null
  const actions = { revised: 'Answer replaced', regraded: 'Feedback updated', reopened: 'Work reopened' }
  return (
    <details className="cw-versions">
      <summary>Version history ({history.length})</summary>
      {history.map((version) => (
        <div key={version.id}>
          <b>{actions[version.action]}</b> · <Timestamp value={version.changedAt} />
          <small>
            Submitted <Timestamp value={version.submittedAt} />
          </small>
          {version.details && <p>{version.details}</p>}
          <Attachment entry={version} />
          {version.feedback && <ReviewDetails feedback={version.feedback} archived />}
        </div>
      ))}
    </details>
  )
}

function ResponseCard({
  response,
  teacher = false,
  write,
}: {
  response: Submission
  teacher?: boolean
  write?: Write
}) {
  const child = useContext(ChildContext)
  return (
    <article className="cw-response">
      <h3>
        {teacher
          ? response.studentName + ' · ' + response.studentId
          : child
            ? 'Submitted work'
            : 'Your submission'}
      </h3>
      <SubmissionTime response={response} />
      {response.details && <p>{response.details}</p>}
      <Attachment entry={response} />
      {response.feedback && <ReviewDetails feedback={response.feedback} />}
      <VersionHistory history={response.history} />
      {teacher && write && <Feedback entry={response} write={write} />}
    </article>
  )
}

function Review({
  studio,
  entry,
  write,
  submissions,
  close,
}: {
  entry: Coursework
  submissions: Submission[]
  studio: School['studio']
  write: Write
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const results = submissions.filter((s) =>
    (s.studentName + ' ' + s.studentId).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <Modal title="Submissions" close={close} wide>
      <div className="form-body cw-read">
        <h2>{entry.title}</h2>
        {submissions.length > 0 && (
          <label className="filter-search cw-search">
            <Search size={17} />
            <input
              aria-label="Search submissions"
              type="search"
              value={query}
              placeholder="Student name or ID"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
        {submissions.length > 0 && (
          <SimilarityCheck web={studio?.web} submissions={submissions} instructions={entry.details} />
        )}
        <Rubrics.Provider value={studio?.rubrics || []}>
          {results.map((s) => (
            <ResponseCard response={s} teacher write={write} key={s.id + ':' + s.revision} />
          ))}
        </Rubrics.Provider>
        {!results.length && (
          <p className="muted">{submissions.length ? 'No matching students.' : 'No submissions yet.'}</p>
        )}
      </div>
      <div className="modal-actions">
        <button className="secondary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  )
}

function SubmitWork({
  entry,
  response,
  write,
  close,
}: {
  entry: Coursework
  response?: Submission
  write: Write
  close: () => void
}) {
  const { attachment, fileError, encodeFile, field } = useUpload(response)
  const late = entry.dueDate && currentDay() > entry.dueDate
  async function submit(data: FormData) {
    const details = String(data.get('details')).trim()
    if (!details && !attachment) throw new Error('Write your answer or attach a file.')
    const body = { details, file: await encodeFile() }
    if (response) {
      await write(
        'submissions/' + response.id,
        { ...body, revision: response.revision },
        'PATCH',
        'Submission updated',
      )
    } else {
      await write(
        'submissions',
        { ...body, courseworkId: entry.id },
        'POST',
        kinds[entry.type].label + ' submitted',
      )
    }
    close()
  }
  return (
    <Modal title={response ? 'Edit submission' : 'Submit ' + entry.type} close={close} wide>
      <SubmitForm
        submit={response ? 'Update submission' : 'Submit work'}
        onSave={submit}
        close={close}
        disabled={!!fileError}
      >
        <div className="cw-read">
          <h2>{entry.title}</h2>
          {entry.dueDate && (
            <small>
              Due {displayDate(entry.dueDate)} by 23:59 UTC · {entry.teacherName}
            </small>
          )}
        </div>
        {late && (
          <p className="hint cw-warning">
            The due date has passed. {response ? 'Updating' : 'Submitting'} now will mark this work as late.
          </p>
        )}
        {response && <small>Earlier answers and files remain available in version history.</small>}
        <label>
          Your answer
          <textarea
            aria-label="Your answer"
            data-focus
            name="details"
            className="cw-notes"
            rows={5}
            maxLength={5000}
            defaultValue={response?.details}
            placeholder="Write your answer or attach a file below."
          />
        </label>
        {field}
        {response && (
          <small>Updating replaces your previous submission and changes its submission time.</small>
        )}
      </SubmitForm>
    </Modal>
  )
}

function Feed({ school, write, materials }: Actions & { materials: boolean }) {
  const teacher = school.user.role === 'teacher'
  const student = school.user.role === 'student'
  const child = useContext(ChildContext)
  const byEntry = new Map<string, Submission[]>()
  for (const response of school.submissions || []) {
    if (!teacher && response.studentId !== (child || school.user.id)) continue
    const group = byEntry.get(response.courseworkId)
    if (group) group.push(response)
    else byEntry.set(response.courseworkId, [response])
  }
  const submissions = (entry: Coursework) => byEntry.get(entry.id) || []
  const context = school.teaching || school
  const [dialog, show] = useState<Dialog>()
  const [subject, setSubject] = useState('')
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const close = () => show(undefined)
  function workAction(entry: Coursework) {
    if (entry.type === 'material') return null
    const responses = submissions(entry)
    if (teacher && entry.teacherId === school.user.id) {
      return (
        <button className="secondary" onClick={() => show({ view: 'submissions', entry })}>
          View submissions ({responses.length})
        </button>
      )
    }
    if (student) {
      const response = responses[0]
      if (response?.feedback) return null
      return (
        <button
          className={response ? 'secondary' : 'primary'}
          onClick={() => show({ view: 'submit', entry, response })}
        >
          {response ? 'Edit submission' : 'Submit ' + entry.type}
        </button>
      )
    }
    return null
  }
  const reset = () => {
    setSubject('')
    setGroup('')
    setQuery('')
  }
  const subjects = context.subjects.filter((s) => s.classIds.length).sort(compare)
  const classes = context.classes
    .filter((c) => !subject || subjects.find((s) => s.id === subject)?.classIds.includes(c.id))
    .sort(compare)
  const describe = (item: Coursework) =>
    [
      context.subjects.find((s) => s.id === item.subjectId)?.name || item.subjectId,
      context.classes.find((c) => c.id === item.classId)?.name || item.classId,
    ].join(' · ')
  const rows = (school.coursework || [])
    .filter(
      (e) =>
        (e.type === 'material') === materials &&
        (!subject || e.subjectId === subject) &&
        (!group || e.classId === group) &&
        [e.title, e.details, e.teacherName, e.file?.name, kinds[e.type].label, describe(e)]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const canCreate = teacher && !!school.teaching && !!subjects.length && !!classes.length
  const filtered = !!(subject || group || query)
  const newTypes: Kind[] = materials ? ['material'] : ['homework', 'assignment']
  const Icon = materials ? FileText : BookOpen
  const name = materials ? 'study materials' : 'homework or assignments'
  return (
    <section className="panel cw-panel">
      <div className="cw-tools">
        <label className="filter-search">
          <Search size={17} />
          <input
            type="search"
            aria-label={materials ? 'Search materials' : 'Search homework and assignments'}
            value={query}
            placeholder={materials ? 'Search materials…' : 'Search homework…'}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select
          aria-label="Filter by subject"
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value)
            setGroup('')
          }}
        >
          <option value="">All subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {teacher && (
          <select aria-label="Filter by class" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">All classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        {teacher && !materials && school.studio && (
          <RubricManager rubrics={school.studio.rubrics} write={write} />
        )}
        {student && materials && (
          <a href="#offline" className="secondary">
            Offline library
          </a>
        )}
        {teacher && (
          <div className="cw-actions">
            {newTypes.map((type, i) => (
              <button
                key={type}
                className={i ? 'secondary' : 'primary'}
                disabled={!canCreate}
                onClick={() => show({ view: 'editor', type })}
              >
                <Plus />
                Add {type}
              </button>
            ))}
          </div>
        )}
      </div>
      {!rows.length && (
        <div className="empty">
          <span className="entry-icon mint tone">
            <Icon size={19} />
          </span>
          <b>
            {filtered
              ? 'No matching posts'
              : teacher && !canCreate
                ? 'No linked classes'
                : 'No ' + name + ' yet'}
          </b>
          {filtered ? (
            <button className="text-btn" onClick={reset}>
              Clear filters
            </button>
          ) : (
            <span>
              {!teacher
                ? 'Posts from your teachers will appear here.'
                : !canCreate
                  ? 'Ask an administrator to link one of your assigned subjects to a class.'
                  : materials
                    ? 'Share files or notes with a class.'
                    : 'Add homework or an assignment for a class.'}
            </span>
          )}
        </div>
      )}
      {rows.map((entry) => {
        const { label, tone, icon: Badge } = kinds[entry.type]
        const editable = teacher && entry.teacherId === school.user.id
        const read = () => show({ view: 'read', entry })
        return (
          <article className="cw-row" key={entry.id}>
            <span className={'entry-icon tone ' + tone}>
              <Badge size={19} />
            </span>
            <div className="cw-content">
              <div className="cw-tags">
                <span className={'tone ' + tone}>{label}</span>
                {describe(entry)}
              </div>
              <button className="cw-title" onClick={read}>
                {entry.title}
              </button>
              <small>
                {!teacher && entry.teacherName + ' · '}Published{' '}
                {new Date(entry.createdAt).toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </small>
              {entry.dueDate && <Due date={entry.dueDate} />}
              {entry.details && <p>{entry.details}</p>}
              {entry.file && <Attachment entry={entry} />}
              {(student || child) && submissions(entry)[0] && (
                <SubmissionTime response={submissions(entry)[0]} />
              )}
              {(student || child) && submissions(entry)[0]?.feedback && (
                <strong className="feedback-score">
                  Grade · {submissions(entry)[0].feedback?.score}/100
                </strong>
              )}
              {child && entry.type !== 'material' && !submissions(entry).length && (
                <small>Awaiting submission</small>
              )}
              <div className="cw-footer">
                <button className="text-btn" onClick={read}>
                  View details
                </button>
                {workAction(entry)}
              </div>
            </div>
            {editable && (
              <Popup label={'Actions for ' + entry.title} trigger={<Ellipsis size={18} />}>
                <button onClick={() => show({ view: 'editor', type: entry.type, entry })}>
                  <Pencil />
                  Edit {entry.type}
                </button>
                <button
                  disabled={!!entry.hasSubmissions}
                  className="danger"
                  onClick={() => show({ view: 'delete', entry })}
                >
                  <Trash2 />
                  Delete {entry.type}
                </button>
                {!!entry.hasSubmissions && <small className="cw-protected">This post has submissions.</small>}
              </Popup>
            )}
          </article>
        )
      })}
      {dialog?.view === 'editor' && teacher && (
        <Editor
          dialog={dialog}
          school={school}
          write={write}
          initialClass={group}
          initialSubject={subject}
          close={close}
          done={() => {
            close()
            reset()
          }}
        />
      )}
      {dialog?.view === 'submit' && student && (
        <SubmitWork entry={dialog.entry} response={dialog.response} write={write} close={close} />
      )}
      {dialog?.view === 'submissions' && teacher && (
        <Review
          studio={school.studio}
          write={write}
          entry={dialog.entry}
          submissions={submissions(dialog.entry)}
          close={close}
        />
      )}
      {dialog?.view === 'read' && (
        <Modal title={kinds[dialog.entry.type].label} close={close}>
          <div className="form-body cw-read">
            <div>
              <h2>{dialog.entry.title}</h2>
              <small>
                {describe(dialog.entry)} · {dialog.entry.teacherName}
              </small>
            </div>
            {dialog.entry.dueDate && <Due date={dialog.entry.dueDate} />}
            {dialog.entry.details && <p>{dialog.entry.details}</p>}
            <Attachment entry={dialog.entry} />
            {(student || child) &&
              submissions(dialog.entry).map((response) => (
                <ResponseCard key={response.id} response={response} />
              ))}
          </div>
          <div className="modal-actions">
            {workAction(dialog.entry)}
            <button className="secondary" onClick={close}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {dialog?.view === 'delete' && teacher && (
        <Modal title={'Delete ' + dialog.entry.type + '?'} close={close}>
          <SubmitForm
            danger
            close={close}
            submit={'Delete ' + dialog.entry.type}
            onSave={async () => {
              await write(
                'coursework/' + dialog.entry.id,
                { revision: dialog.entry.revision },
                'DELETE',
                kinds[dialog.entry.type].label + ' deleted',
              )
              close()
            }}
          >
            <p>
              Delete <strong>{dialog.entry.title}</strong> and remove its contents from{' '}
              {describe(dialog.entry)}?
            </p>
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}

export function Homework(props: Actions) {
  return <Feed {...props} materials={false} />
}

export function Materials(props: Actions) {
  return <Feed {...props} materials />
}

export function Diary(props: Actions) {
  const { school } = props
  const [id, select] = useState('')
  const [materials, setMaterials] = useState(false)
  const work = school.familyWork?.find((w) => w.studentId === id) || school.familyWork?.[0]
  return (
    <>
      <div className="page-head">
        <h1>Schoolwork</h1>
      </div>
      {work ? (
        <>
          <div className="diary-toolbar">
            <select aria-label="Child" value={work.studentId} onChange={(e) => select(e.target.value)}>
              {school.students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.id}
                </option>
              ))}
            </select>
            <select
              aria-label="Schoolwork type"
              value={materials ? 'materials' : 'homework'}
              onChange={(e) => setMaterials(e.target.value === 'materials')}
            >
              <option value="homework">Homework & assignments</option>
              <option value="materials">Study materials</option>
            </select>
          </div>
          <ChildContext.Provider value={work.studentId}>
            <Feed
              key={work.studentId + String(materials)}
              materials={materials}
              {...props}
              school={{
                ...school,
                coursework: work.coursework,
                submissions: work.submissions,
                classes: school.classes.filter(
                  (c) => c.id === school.students.find((s) => s.id === work.studentId)?.classId,
                ),
                subjects: school.subjects.filter((s) =>
                  s.classIds.includes(
                    school.students.find((student) => student.id === work.studentId)?.classId || '',
                  ),
                ),
              }}
            />
          </ChildContext.Provider>
        </>
      ) : (
        <div className="panel empty">No linked children. Contact the school office.</div>
      )}
    </>
  )
}
