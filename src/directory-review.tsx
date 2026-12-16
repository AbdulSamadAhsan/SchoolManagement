import { useState } from 'react'
import { DeleteDialog, Editor } from './forms'
import {
  classMembers,
  subjectTeachers,
  types,
  type Actions,
  type Collection,
  type Item,
  type Overlay,
  type School,
  type Write,
} from './model'
import { Modal } from './ui'

declare module './model' {
  interface State {
    directoryRevisions?: Record<string, number>
  }
}

type Values = Record<string, string | string[]>
type DirectoryOverlay = Extract<Overlay, { kind: Collection }>
const labels: Record<string, string> = {
  name: 'Name',
  email: 'Email',
  room: 'Room',
  code: 'Subject code',
  classId: 'Class',
  studentIds: 'Students',
  teacherIds: 'Teachers',
  subjectIds: 'Subjects',
  parentIds: 'Parents',
  classIds: 'Classes',
}
const links: Record<string, Collection> = {
  classId: 'classes',
  studentIds: 'students',
  teacherIds: 'teachers',
  subjectIds: 'subjects',
  parentIds: 'parents',
  classIds: 'classes',
}

// Only compare public details. Include reverse links that a deletion would remove.
function values(school: School, item: Item): Values {
  const { name } = item
  if ('room' in item) {
    const members = classMembers(school, item)
    return {
      name,
      room: item.room,
      subjectIds: members.subjects.map((s) => s.id),
      studentIds: members.students.map((s) => s.id),
    }
  }
  if ('code' in item)
    return {
      name,
      code: item.code,
      classIds: item.classIds,
      teacherIds: subjectTeachers(school, item.id).map((t) => t.id),
    }
  const email = item.email
  if ('subjectIds' in item) return { name, email, subjectIds: item.subjectIds }
  if ('studentIds' in item) return { name, email, studentIds: item.studentIds }
  return {
    name,
    email,
    classId: item.classId ?? '',
    parentIds: school.parents.filter((p) => p.studentIds.includes(item.id)).map((p) => p.id),
  }
}

function equal(a: string | string[], b: string | string[]) {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b
  const ids = new Set(b)
  return a.length === b.length && a.every((id) => ids.has(id))
}

function display(school: School, key: string, value: string | string[]) {
  if (!value.length) return 'None'
  if (!links[key]) return value
  const names = new Map(school[links[key]].map((item) => [item.id, item.name]))
  return [value]
    .flat()
    .map((id) => names.get(id) ?? id)
    .join(', ')
}

export function DirectoryDialog({
  overlay,
  refresh,
  ...actions
}: Actions & {
  overlay: DirectoryOverlay
  refresh: () => Promise<void>
}) {
  const { school, open, write } = actions
  const { item, kind } = overlay
  const [base, setBase] = useState(school)
  const [draft, setDraft] = useState<Values>()
  const [review, setReview] = useState<{ edits: Values; passwordEntered: boolean }>()
  const close = () => open(null)
  if (!item) return <Editor {...actions} {...overlay} />
  const original = base[kind].find((row) => row.id === item.id) ?? item

  // Keep the revision paired with the values shown when the form opened.
  const save: Write = async (url, data = {}, method, message) => {
    const revision = base.directoryRevisions?.[item.id] ?? 0
    try {
      await write(url, { ...data, revision }, method, message)
    } catch (error) {
      const { status, message } = error as Error & { status?: number }
      if (!(
        (status === 409 && message.startsWith('This record changed.')) ||
        (status === 404 && message === 'The selected ' + types[kind].label + ' could not be found.')
      ))
        throw error
      try {
        await refresh()
      } catch {
        throw new Error(
          'This record changed. Could not load the latest details. Your draft is still here. Try again to review it.',
        )
      }
      const edits = Object.fromEntries(Object.entries(data).filter(([key]) => Object.hasOwn(labels, key)))
      setReview({ edits, passwordEntered: 'password' in data && Boolean(data.password) })
    }
  }
  if (!review) {
    const props = { ...actions, school: base, write: save, kind, item: original }
    return overlay.type === 'remove' ? (
      <DeleteDialog {...props} />
    ) : (
      <Editor {...overlay} {...props} draft={draft} assign={overlay.type === 'assign'} />
    )
  }

  const latest = school[kind].find((row) => row.id === item.id)
  const before = values(base, original)
  const after = latest ? values(school, latest) : {}
  const mine = Object.entries(review.edits).filter(([key, value]) => !equal(before[key], value))
  const changes = Object.keys(after).filter((key) => !equal(before[key], after[key]))
  const conflicts = mine.filter(([key, value]) => changes.includes(key) && !equal(value, after[key]))
  function reviewForm(useMine: boolean) {
    const restored = Object.fromEntries(mine.filter(([key]) => useMine || !changes.includes(key)))
    setDraft(restored)
    setBase(school)
    setReview(undefined)
  }
  return (
    <Modal title={latest ? 'Review recent changes' : 'Record removed'} close={close}>
      <div className="form-body">
        <p role="alert" className="hint">
          <strong>{original.name}</strong>{' '}
          {latest ? 'changed while this window was open.' : 'has already been removed.'} Nothing was
          overwritten.
        </p>
        {changes.map((key) => {
          const conflict = conflicts.find(([field]) => field === key)
          return (
            <div key={key}>
              <strong>{labels[key]}</strong>
              <p>Latest saved value · {display(school, key, after[key])}</p>
              {conflict && <p>Your edit · {display(base, key, conflict[1])}</p>}
            </div>
          )
        })}
        {!latest &&
          mine.map(([key, value]) => (
            <p key={key}>
              {labels[key]} · {display(base, key, value)}
            </p>
          ))}
        {latest && !changes.length && (
          <p>The visible details match the earlier record. Review it again before continuing.</p>
        )}
        {latest && overlay.type !== 'remove' && (
          <p>
            {conflicts.length > 0
              ? 'Choose which values to review in the form. Your other edits will be kept.'
              : 'Your edits will stay in the form alongside the latest changes.'}
            {review.passwordEntered && ' Enter the new password again before saving.'}
          </p>
        )}
      </div>
      <div className="modal-actions">
        <button className="secondary" onClick={close}>
          {latest ? 'Cancel' : 'Close'}
        </button>
        {latest && conflicts.length > 0 && (
          <button className="secondary" onClick={() => reviewForm(true)}>
            Keep my edits
          </button>
        )}
        {latest && (
          <button className="primary" onClick={() => reviewForm(false)}>
            {overlay.type === 'remove' ? 'Review deletion' : 'Review latest'}
          </button>
        )}
      </div>
    </Modal>
  )
}
