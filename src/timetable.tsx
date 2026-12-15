import { useState } from 'react'
import { Clock3, DoorOpen, Link2, Plus, School, Trash2 } from 'lucide-react'
import { compare, type ManagementProps, type Subject } from './model'
import { Modal } from './ui'
import { SubmitForm } from './forms'
import './timetable.css'

export interface Period {
  id: string
  sessionId: string
  classId: string
  subjectId: string
  day: number
  startTime: string
  endTime: string
  room: string
}

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const tones = ['mint', 'lilac', 'peach', 'blue', 'yellow', 'pink']

type EditorState = { day: number; period?: Period }

interface PeriodEditorProps extends Pick<ManagementProps, 'school' | 'write' | 'session'>, EditorState {
  classId: string
  close: () => void
  selectClass: (id: string) => void
}

function PeriodEditor({
  school,
  write,
  session,
  classId,
  day,
  period,
  close,
  selectClass,
}: PeriodEditorProps) {
  const [selected, setSelected] = useState(classId)
  const [deleting, setDeleting] = useState(false)
  const subjects = school.subjects.filter((s) => s.classIds.includes(selected)).sort(compare)
  const title = period ? 'Edit period' : 'Add period'
  const action = period ? 'periods/' + period.id : 'periods'

  async function save(data: FormData) {
    const fields = { ...Object.fromEntries(data), day: Number(data.get('day')), sessionId: session.id }
    await write(action, fields, period ? 'PATCH' : 'POST', period ? 'Period updated' : 'Period added')
    selectClass(selected)
    close()
  }

  if (deleting && period) {
    const subject = school.subjects.find((s) => s.id === period.subjectId)
    const group = school.classes.find((c) => c.id === period.classId)
    return (
      <Modal key="confirm-delete" title="Delete period?" close={close}>
        <SubmitForm
          danger
          submit="Delete period"
          close={close}
          onSave={async () => {
            await write(action, {}, 'DELETE', 'Period deleted')
            close()
          }}
        >
          <p>
            Remove <strong>{subject?.name}</strong> from {group?.name} on {days[period.day - 1]} at{' '}
            {period.startTime} for {session.name}?
          </p>
        </SubmitForm>
      </Modal>
    )
  }

  return (
    <Modal title={title} close={close}>
      <SubmitForm
        submit={period ? 'Save changes' : title}
        close={close}
        disabled={!subjects.length}
        onSave={save}
      >
        <div className="tt-pair">
          <label>
            Class
            <select name="classId" value={selected} required onChange={(e) => setSelected(e.target.value)}>
              {[...school.classes].sort(compare).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Day
            <select name="day" defaultValue={day} required>
              {days.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Subject
          <select
            data-focus
            key={selected}
            name="subjectId"
            defaultValue={subjects.some((s) => s.id === period?.subjectId) ? period?.subjectId : ''}
            disabled={!subjects.length}
            required
          >
            <option value="" disabled>
              {subjects.length ? 'Select a subject' : 'No subjects assigned'}
            </option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {!subjects.length && (
          <p className="hint">Assign a subject to this class before scheduling a period.</p>
        )}
        <div className="tt-pair tt-times">
          <label>
            Start time
            <input type="time" name="startTime" defaultValue={period?.startTime} required />
          </label>
          <label>
            End time
            <input type="time" name="endTime" defaultValue={period?.endTime} required />
          </label>
        </div>
        <label>
          Room <span className="muted">(optional)</span>
          <input
            name="room"
            aria-label="Room"
            maxLength={120}
            defaultValue={period?.room}
            placeholder="e.g. Science lab"
          />
        </label>
        {period && (
          <button type="button" className="text-btn tt-remove" onClick={() => setDeleting(true)}>
            <Trash2 /> Delete period
          </button>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Timetable({ school, session, write, open }: ManagementProps) {
  const classes = [...school.classes].sort(compare)
  const [classId, selectClass] = useState('')
  const [editor, setEditor] = useState<EditorState | null>(null)
  const group = classes.find((c) => c.id === classId) || classes[0]
  if (!group) {
    return (
      <div className="panel empty">
        <School size={26} />
        <b>No classes yet</b>
        <span>Create a class and assign subjects to start scheduling periods.</span>
        <button className="primary" onClick={() => open({ type: 'editor', kind: 'classes' })}>
          <Plus size={18} />
          Add class
        </button>
      </div>
    )
  }

  const subjects = school.subjects.filter((s) => s.classIds.includes(group.id))
  const periods = (school.periods || []).filter((p) => p.sessionId === session.id && p.classId === group.id)
  return (
    <section className="panel tt-panel" aria-label="Weekly schedule">
      <div className="tt-bar">
        <label>
          <span>Class</span>
          <select aria-label="Class" value={group.id} onChange={(e) => selectClass(e.target.value)}>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {subjects.length > 0 && (
          <button className="primary" onClick={() => setEditor({ day: 1 })}>
            <Plus /> Add period
          </button>
        )}
      </div>
      {!subjects.length ? (
        <div className="empty tt-empty">
          <Link2 size={24} />
          <b>No subjects assigned to {group.name}</b>
          <span>Link subjects to this class to start scheduling periods.</span>
          <button className="primary" onClick={() => open({ type: 'assign', kind: 'classes', item: group })}>
            Assign subjects
          </button>
        </div>
      ) : (
        <WeeklySchedule subjects={subjects} periods={periods} active={session.active} edit={setEditor} />
      )}
      {editor && (
        <PeriodEditor
          {...editor}
          school={school}
          session={session}
          write={write}
          classId={group.id}
          selectClass={selectClass}
          close={() => setEditor(null)}
        />
      )}
    </section>
  )
}

interface ScheduleProps {
  periods: Period[]
  subjects: Subject[]
  active: boolean
  classNames?: Map<string, string>
  edit?: (editor: EditorState) => void
}

export function WeeklySchedule({ periods, subjects, active, classNames, edit }: ScheduleProps) {
  const labels = new Map(subjects.map((s, i) => [s.id, { name: s.name, tone: tones[i % tones.length] }]))
  const subjectCount = new Set(periods.map((p) => p.subjectId)).size
  const today = (new Date().getDay() || 7) - 1
  return (
    <>
      <div className="tt-summary">
        <h2>Weekly schedule</h2>
        <span aria-live="polite">
          {periods.length} {periods.length === 1 ? 'period' : 'periods'} · {subjectCount}{' '}
          {subjectCount === 1 ? 'subject' : 'subjects'}
        </span>
      </div>
      {days.map((name, i) => {
        const list = periods
          .filter((period) => period.day === i + 1)
          .sort((a, b) => a.startTime.localeCompare(b.startTime))
        return (
          <section className="tt-day" key={name} aria-label={name}>
            <h3>
              {name}
              {active && i === today && <span>Today</span>}
            </h3>
            <div className="tt-entries">
              {list.map((p) => {
                const subject = labels.get(p.subjectId)
                const className = 'tt-period tone ' + subject?.tone
                const content = (
                  <>
                    <strong>{subject?.name}</strong>
                    {classNames && (
                      <span>
                        <School size={13} />
                        {classNames.get(p.classId)}
                      </span>
                    )}
                    <span>
                      <Clock3 size={13} />
                      {p.startTime}–{p.endTime}
                    </span>
                    {p.room && (
                      <span>
                        <DoorOpen size={13} />
                        {p.room}
                      </span>
                    )}
                  </>
                )
                return edit ? (
                  <button
                    key={p.id}
                    className={className}
                    aria-label={'Edit period ' + subject?.name + ' ' + name + ' ' + p.startTime}
                    onClick={() => edit({ day: p.day, period: p })}
                  >
                    {content}
                  </button>
                ) : (
                  <div key={p.id} className={className}>
                    {content}
                  </div>
                )
              })}
              {edit ? (
                <button
                  aria-label={'Add period on ' + name}
                  className={'tt-add' + (!list.length ? ' tt-free' : '')}
                  onClick={() => edit({ day: i + 1 })}
                >
                  <Plus size={16} />
                  {!list.length && 'Add period'}
                </button>
              ) : (
                !list.length && <small>No periods</small>
              )}
            </div>
          </section>
        )
      })}
    </>
  )
}
