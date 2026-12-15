import { useState } from 'react'
import { BookOpen, MessageSquareHeart, Megaphone, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { compare, schoolYear, serverTime, type Actions, type School } from './model'
import { Empty, Modal } from './ui'
import { SubmitForm } from './forms'
import './publications.css'
import './planner.css'

const kinds = {
  lesson: { label: 'Lesson plan', tab: 'Lesson plans', icon: BookOpen, tone: 'mint' },
  announcement: { label: 'Class announcement', tab: 'Announcements', icon: Megaphone, tone: 'blue' },
  remark: { label: 'Student remark', tab: 'Behavior & discipline', icon: MessageSquareHeart, tone: 'lilac' },
}
type Kind = keyof typeof kinds

interface Update {
  id: string
  teacherName: string
  classId: string
  subjectId: string
  studentId: string | null
  studentName: string | null
  title: string
  details: string
  date: string
  type: Kind
  category: string | null
  objectives: string | null
  published: boolean
  revision: number
}

export interface PlannerState {
  updates?: Update[]
}

function classesFor(school: School) {
  return school.teaching?.classes || school.classes
}

function UpdateForm({
  school,
  write,
  entry,
  initialKind,
  close,
  saved,
}: Pick<Actions, 'school' | 'write'> & {
  entry?: Update
  initialKind: Kind
  close: () => void
  saved: () => void
}) {
  const teaching = school.teaching!
  const { session } = teaching
  const today = new Date(serverTime()).toISOString().slice(0, 10)
  const initialDate =
    today < session.startDate ? session.startDate : today > session.endDate ? session.endDate : today
  const classes = [...teaching.classes].sort(compare)
  const [classId, setClassId] = useState(entry?.classId || classes[0]?.id)
  const subjects = teaching.subjects.filter((s) => s.classIds.includes(classId)).sort(compare)
  const students = teaching.students.filter((s) => s.classId === classId).sort(compare)
  const [kind, setKind] = useState(entry?.type || initialKind)
  const [publish, setPublish] = useState(entry?.published || false)
  const privateRemark = kind === 'remark'
  const canSave = !!subjects.length && (!privateRemark || !!students.length)
  async function save(data: FormData) {
    const target = entry ? { revision: entry.revision } : { type: kind, classId, sessionId: session.id }
    const payload = { ...target, ...Object.fromEntries(data), published: publish }
    await write(
      entry ? 'updates/' + entry.id : 'updates',
      payload,
      entry ? 'PATCH' : 'POST',
      publish ? 'Update published' : 'Draft saved',
    )
    saved()
  }
  return (
    <Modal wide title={entry ? 'Edit update' : 'Add update'} close={close}>
      <SubmitForm
        onSave={save}
        close={close}
        submit={publish ? 'Publish update' : 'Save draft'}
        disabled={!canSave}
      >
        <div className="publication-fields">
          <label>
            Update type
            <select
              disabled={!!entry}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Kind)
                setPublish(false)
              }}
            >
              {Object.entries(kinds).map(([id, k]) => (
                <option key={id} value={id}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {kind === 'lesson' ? 'Lesson date' : 'Date'}
            <input
              type="date"
              name="date"
              min={session.startDate}
              max={session.endDate}
              defaultValue={entry?.date || initialDate}
              required
            />
          </label>
          <label>
            Class
            <select
              disabled={!!entry}
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value)
                setPublish(false)
              }}
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Subject
            <select
              key={classId}
              name="subjectId"
              disabled={!!entry}
              defaultValue={entry?.subjectId}
              required
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {privateRemark && (
            <>
              <label>
                Student
                <select
                  key={classId}
                  name="studentId"
                  onChange={() => setPublish(false)}
                  disabled={!!entry}
                  defaultValue={entry?.studentId || ''}
                  required
                >
                  <option value="" disabled>
                    {students.length ? 'Choose a student' : 'No enrolled students'}
                  </option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select name="category" defaultValue={entry?.category || 'Progress'}>
                  {['Praise', 'Progress', 'Concern', 'Discipline'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        <label>
          Title
          <input name="title" maxLength={120} defaultValue={entry?.title} required />
        </label>
        {kind === 'lesson' && (
          <label>
            Learning objectives
            <textarea
              className="publication-message"
              name="objectives"
              rows={2}
              maxLength={800}
              defaultValue={entry?.objectives || ''}
              required
            />
          </label>
        )}
        <label>
          {kind === 'lesson' ? 'Activities and assessment' : privateRemark ? 'Remark' : 'Message'}
          <textarea
            className="publication-message"
            name="details"
            rows={4}
            maxLength={3000}
            defaultValue={entry?.details}
            required
          />
        </label>
        <label>
          Visibility
          <select
            aria-label="Visibility"
            value={publish ? 'published' : 'draft'}
            onChange={(e) => setPublish(e.target.value === 'published')}
          >
            <option value="draft">Draft · Only me</option>
            <option value="published">
              {privateRemark
                ? 'Publish to this student and linked parents'
                : 'Publish to this class and linked parents'}
            </option>
          </select>
        </label>
        <small>
          {publish
            ? 'The update becomes visible immediately, even if its date is in the future.'
            : 'Edit the draft later to publish it.'}{' '}
          The audience is fixed once you save.
        </small>
      </SubmitForm>
    </Modal>
  )
}

type Editor = { edit?: Update } | { remove: Update }

export function Planner({ school, write }: Actions) {
  const [type, setType] = useState<Kind | ''>('')
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [dialog, setDialog] = useState<Editor | null>(null)
  const teacher = !!school.teaching
  const parent = school.user.role === 'parent'
  const roster = parent ? school.students : classesFor(school)
  const child = parent && school.students.find((s) => s.id === group)
  const rows = school.updates || []
  const classes = new Map(school.classes.map((c) => [c.id, c.name]))
  const subjects = new Map(school.subjects.map((s) => [s.id, s.name]))
  const search = query.toLowerCase().trim()
  const filtered = rows.filter((row) => {
    if (
      group &&
      (child
        ? row.studentId
          ? row.studentId !== child.id
          : row.classId !== child.classId
        : row.classId !== group)
    )
      return false
    return [
      row.title,
      row.details,
      row.teacherName,
      row.studentName,
      row.category,
      row.objectives,
      subjects.get(row.subjectId),
      classes.get(row.classId),
    ].some((text) => text?.toLowerCase().includes(search))
  })
  const results = filtered.filter((row) => !type || row.type === type)
  const close = () => setDialog(null)
  const canAdd = teacher && !!roster.length
  function reset() {
    setType('')
    setQuery('')
    setGroup('')
    close()
  }
  return (
    <div className="publication-page planner-page">
      <div className="page-head">
        <div>
          <h1>Class updates</h1>
          <small>{schoolYear(school)}</small>
        </div>
        {teacher && (
          <button className="primary" disabled={!canAdd} onClick={() => setDialog({})}>
            <Plus /> Add update
          </button>
        )}
      </div>
      <section className="panel">
        <div className="planner-tabs">
          <button aria-pressed={!type} onClick={() => setType('')}>
            All <span>{filtered.length}</span>
          </button>
          {(Object.keys(kinds) as Kind[]).map((key) => (
            <button key={key} aria-pressed={key === type} onClick={() => setType(key)}>
              {kinds[key].tab} <span>{filtered.filter((row) => row.type === key).length}</span>
            </button>
          ))}
        </div>
        <div className="toolbar">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search updates"
              placeholder="Search updates"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {roster.length > 1 && (
            <select
              aria-label={parent ? 'Child' : 'Class'}
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            >
              <option value="">{parent ? 'All children' : 'All classes'}</option>
              {[...roster].sort(compare).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {results.map((row) => {
          const { icon: Icon, label, tone } = kinds[row.type]
          const date = new Date(row.date + 'T00:00:00Z').toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          })
          return (
            <article className="publication-notice" key={row.id}>
              <span className={'entry-icon tone ' + tone}>
                <Icon size={18} />
              </span>
              <div className="planner-entry">
                <div className="publication-meta">
                  <small>{date}</small>
                  <span className={'tone ' + tone}>{row.category || label}</span>
                  {teacher && <span>{row.published ? 'Published' : 'Draft'}</span>}
                </div>
                <h2>{row.title}</h2>
                <small>
                  {[
                    row.studentName,
                    classes.get(row.classId),
                    subjects.get(row.subjectId),
                    !teacher && row.teacherName,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {row.objectives && (
                  <p>
                    <b>Learning objectives</b>
                    {row.objectives}
                  </p>
                )}
                <p>
                  {row.objectives && <b>Activities and assessment</b>}
                  {row.details}
                </p>
              </div>
              {teacher && (
                <div className="publication-controls">
                  <button
                    className="icon-btn"
                    aria-label={'Edit update ' + row.title}
                    onClick={() => setDialog({ edit: row })}
                  >
                    <Pencil size={17} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={'Delete update ' + row.title}
                    onClick={() => setDialog({ remove: row })}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              )}
            </article>
          )
        })}
        {!results.length && (
          <Empty
            title={rows.length ? 'No matching updates' : 'No class updates yet'}
            hint={
              rows.length
                ? 'Try a different search or filter.'
                : !teacher
                  ? 'Published updates from teachers will appear here.'
                  : canAdd
                    ? 'Plan a lesson, post a class announcement or write a student remark.'
                    : 'Ask an administrator to link one of your subjects to a class.'
            }
          />
        )}
      </section>
      {dialog &&
        ('remove' in dialog ? (
          <Modal title="Delete update?" close={close}>
            <SubmitForm
              close={close}
              submit="Delete update"
              danger
              onSave={async () => {
                await write(
                  'updates/' + dialog.remove.id,
                  { revision: dialog.remove.revision },
                  'DELETE',
                  'Update deleted',
                )
                close()
              }}
            >
              <p>
                Delete <b>{dialog.remove.title}</b>? This removes the update for everyone and cannot be
                undone.
              </p>
            </SubmitForm>
          </Modal>
        ) : (
          <UpdateForm
            school={school}
            write={write}
            entry={dialog.edit}
            initialKind={type || 'lesson'}
            close={close}
            saved={reset}
          />
        ))}
    </div>
  )
}
