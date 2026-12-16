import { useState } from 'react'
import { CalendarPlus, Clock3, Search, Video } from 'lucide-react'
import type { Actions } from './model'
import { Messages, type Conversation } from './messages'
import { Empty, Modal } from './ui'
import { SubmitForm } from './forms'
import './contact.css'

interface Meeting {
  id: string
  requesterId: string
  teacherId: string
  parentId: string
  studentId: string
  startsAt: string
  endsAt: string
  topic: string
  location: string
  response: string
  revision: number
  change?: { requesterId: string; startsAt: string; endsAt: string; location: string; note: string }
  status: 'Pending' | 'Scheduled' | 'Declined' | 'Cancelled' | 'Past' | 'Expired'
}
interface MeetingSlot {
  id: number
  teacherId: string
  startsAt: string
  endsAt: string
  location: string
  blocked: boolean
}
export interface ContactState {
  meetingSlots?: MeetingSlot[]
  chats?: Conversation[]
  meetings?: Meeting[]
}

export function Contact(props: Actions & { refresh?: () => Promise<void> }) {
  return (
    <>
      <div className="page-head">
        <h1>{props.school.user.role === 'teacher' ? 'Student chat' : 'Teacher chat'}</h1>
      </div>
      <Messages {...props} studentChat refresh={props.refresh || (async () => window.location.reload())} />
    </>
  )
}

const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function lengthOf(row: Pick<Meeting, 'startsAt' | 'endsAt'>) {
  return (Date.parse(row.endsAt) - Date.parse(row.startsAt)) / 60000
}
function requestKey(c: Conversation) {
  return c.contactId + '/' + c.studentId
}

function videoHost(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.hostname
  } catch {
    return ''
  }
  return ''
}

function Slot({ row }: { row?: Meeting }) {
  const [video, setVideo] = useState(!!videoHost(row?.location || ''))
  return (
    <>
      <label>
        Meeting time
        <input type="datetime-local" name="startsAt" required />
        <small>Times shown in {zone}. Timetable and leave checks use UTC.</small>
      </label>
      <label>
        Duration
        <select name="minutes" defaultValue={row ? lengthOf(row) : 30}>
          {[15, 20, 30, 45, 60].map((n) => (
            <option key={n} value={n}>
              {n} minutes
            </option>
          ))}
        </select>
      </label>
      <label className="meeting-video">
        <input type="checkbox" name="video" checked={video} onChange={(e) => setVideo(e.target.checked)} />
        Video meeting
      </label>
      <label>
        {video ? 'Video link (optional)' : 'Location or video link'}
        <input
          key={String(video)}
          name="location"
          type={video ? 'url' : 'text'}
          defaultValue={!!videoHost(row?.location || '') === video ? row?.location : ''}
          maxLength={1800}
          required={!video}
          placeholder={video ? 'https://…' : 'Room or meeting link'}
        />
        {video && (
          <small>Leave blank to generate a unique Jitsi room. The host may need to sign in on Jitsi.</small>
        )}
      </label>
    </>
  )
}
function slotFields(data: FormData) {
  return {
    timeZone: zone,
    startsAt: new Date(String(data.get('startsAt'))).toISOString(),
    minutes: Number(data.get('minutes')),
    location: data.get('location'),
    video: data.has('video'),
  }
}

function Appointment({
  row,
  changing,
  write,
  school,
  close,
}: Pick<Actions, 'school' | 'write'> & { row?: Meeting; changing: boolean; close: () => void }) {
  const contacts = school.conversations || []
  const cancel = !changing && row && (row.requesterId === school.user.id || row.status === 'Scheduled')
  const withdraw = changing && row?.change?.requesterId === school.user.id
  const [action, setAction] = useState(
    cancel ? 'cancel' : withdraw ? 'withdrawChange' : changing && !row?.change ? 'reschedule' : '',
  )
  if (!row)
    return (
      <Modal title="Request a meeting" close={close}>
        <SubmitForm
          submit="Send request"
          close={close}
          onSave={async (data) => {
            const [contactId, studentId] = String(data.get('contact')).split('/')
            await write(
              'meetings',
              { contactId, studentId, topic: data.get('topic'), ...slotFields(data) },
              'POST',
              'Meeting requested',
            )
            close()
          }}
        >
          <label>
            {school.user.role === 'teacher' ? 'Parent' : 'Teacher'} and student
            <select name="contact" data-focus required defaultValue="">
              <option value="">Choose a contact</option>
              {contacts.map((c) => (
                <option key={requestKey(c)} value={requestKey(c)}>
                  {c.name} · {c.studentName} · {c.className} · {c.studentId}
                </option>
              ))}
            </select>
          </label>
          <label>
            Topic
            <input name="topic" maxLength={240} required placeholder="What would you like to discuss?" />
          </label>
          <Slot />
          <small>The other participant must accept the meeting before it is scheduled.</small>
        </SubmitForm>
      </Modal>
    )
  return (
    <Modal
      title={
        cancel
          ? 'Cancel meeting'
          : changing
            ? row.change
              ? 'Proposed change'
              : 'Reschedule meeting'
            : 'Review meeting'
      }
      close={close}
    >
      <SubmitForm
        close={close}
        disabled={!action}
        danger={cancel || action === 'decline'}
        submit={
          cancel
            ? 'Confirm cancellation'
            : withdraw
              ? 'Withdraw change'
              : action === 'reschedule'
                ? 'Propose change'
                : 'Send response'
        }
        onSave={async (data) => {
          await write(
            'meetings/' + row.id,
            {
              action,
              revision: row.revision,
              timeZone: zone,
              response: data.get('response'),
              ...(['propose', 'reschedule'].includes(action) ? slotFields(data) : {}),
            },
            'PATCH',
            cancel ? 'Meeting cancelled' : action === 'reschedule' ? 'Change proposed' : 'Response saved',
          )
          close()
        }}
      >
        <div className="meeting-summary">
          <b>{row.topic}</b>
          <p>
            {format.format(new Date(row.startsAt))} · {lengthOf(row)} minutes
          </p>
          <p>{row.location}</p>
          {row.response && <p>{row.response}</p>}
        </div>
        {changing && (
          <>
            <small>The original booking stays confirmed until both participants agree to the new time.</small>
            {row.change && (
              <>
                <div className="meeting-summary">
                  <b>Proposed time</b>
                  <p>
                    {format.format(new Date(row.change.startsAt))} · {lengthOf(row.change)} minutes
                  </p>
                  <p>{row.change.location}</p>
                  {row.change.note && <p>{row.change.note}</p>}
                </div>
                {!withdraw && (
                  <label>
                    Decision
                    <select value={action} data-focus required onChange={(e) => setAction(e.target.value)}>
                      <option value="">Choose a response</option>
                      <option value="acceptChange">Accept new time</option>
                      <option value="declineChange">Keep original time</option>
                    </select>
                  </label>
                )}
              </>
            )}
          </>
        )}
        {!cancel && !changing && (
          <label>
            Decision
            <select value={action} data-focus required onChange={(e) => setAction(e.target.value)}>
              <option value="">Choose a response</option>
              <option value="accept">Accept and schedule</option>
              <option value="propose">Suggest another time</option>
              <option value="decline">Decline request</option>
            </select>
          </label>
        )}
        {['propose', 'reschedule'].includes(action) && <Slot row={row} />}
        <label>
          Message (optional)
          <input name="response" maxLength={300} placeholder="Add a note for the other participant" />
        </label>
      </SubmitForm>
    </Modal>
  )
}

function SlotPicker({ school, write }: Pick<Actions, 'school' | 'write'>) {
  const teacher = school.user.role === 'teacher'
  const [selection, setSelection] = useState<'offer' | MeetingSlot>()
  const slots = school.meetingSlots || []
  const families = (slot: MeetingSlot) =>
    (school.conversations || []).filter((c) => c.contactId === slot.teacherId)
  const close = () => setSelection(undefined)
  if (!teacher && !slots.length) return null
  return (
    <section className="panel meeting-panel meeting-slots">
      <div className="meeting-tools">
        <div>
          <h2>{teacher ? 'Your open slots' : 'Available slots'}</h2>
          <small>
            {teacher
              ? 'Offer times that parents can book immediately.'
              : 'Book directly without sending a request.'}{' '}
            Times shown in {zone}.
          </small>
        </div>
        {teacher && (
          <button className="secondary" onClick={() => setSelection('offer')}>
            <Clock3 size={16} /> Offer a slot
          </button>
        )}
      </div>
      {!!slots.length && (
        <div className="meeting-slot-list">
          {slots.map((slot) => (
            <div className="meeting-slot" key={slot.id}>
              <div>
                {!teacher && <small>{families(slot)[0]?.name}</small>}
                <b>{format.format(new Date(slot.startsAt))}</b>
                <small>
                  {lengthOf(slot)} minutes · {slot.location}
                </small>
                {slot.blocked && <small className="danger">Schedule conflict · Hidden from parents</small>}
              </div>
              <button className="text-btn" onClick={() => setSelection(slot)}>
                {teacher ? 'Withdraw' : 'Book'}
              </button>
            </div>
          ))}
        </div>
      )}
      {selection === 'offer' ? (
        <Modal title="Offer a meeting slot" close={close}>
          <SubmitForm
            submit="Publish slot"
            close={close}
            onSave={async (data) => {
              await write(
                'meetings',
                { action: 'offer', ...slotFields(data) },
                'POST',
                'Meeting slot published',
              )
              close()
            }}
          >
            <Slot />
            <small>
              Any parent in your classes can book this time. Only the family that books can see the video
              link.
            </small>
          </SubmitForm>
        </Modal>
      ) : (
        selection && (
          <Modal title={teacher ? 'Withdraw this slot?' : 'Book a meeting'} close={close}>
            <SubmitForm
              submit={teacher ? 'Withdraw slot' : 'Confirm booking'}
              danger={teacher}
              close={close}
              onSave={async (data) => {
                const body = teacher
                  ? { action: 'withdraw' }
                  : {
                      action: 'book',
                      timeZone: zone,
                      contactId: selection.teacherId,
                      studentId: data.get('studentId'),
                      topic: data.get('topic'),
                    }
                await write(
                  'meetings',
                  { ...body, slotId: selection.id },
                  'POST',
                  teacher ? 'Meeting slot withdrawn' : 'Meeting scheduled',
                )
                close()
              }}
            >
              <div className="meeting-summary">
                {!teacher && <b>{families(selection)[0]?.name}</b>}
                <p>
                  {format.format(new Date(selection.startsAt))} · {lengthOf(selection)} minutes
                </p>
                <p>{selection.location}</p>
              </div>
              {!teacher && (
                <>
                  <label>
                    Student
                    <select name="studentId" required>
                      {families(selection).map((c) => (
                        <option key={c.studentId} value={c.studentId}>
                          {c.studentName} · {c.className} · {c.studentId}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Topic
                    <input
                      name="topic"
                      maxLength={240}
                      required
                      data-focus
                      placeholder="What would you like to discuss?"
                    />
                  </label>
                </>
              )}
            </SubmitForm>
          </Modal>
        )
      )}
    </section>
  )
}

export function Meetings({ school, write }: Actions) {
  const [dialog, setDialog] = useState<Meeting | 'new'>()
  const [changing, change] = useState(false)
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const contacts = new Map((school.conversations || []).map((c) => [requestKey(c), c]))
  const teacher = school.user.role === 'teacher'
  const key = (row: Meeting) => (teacher ? row.parentId : row.teacherId) + '/' + row.studentId
  const rows = (school.meetings || []).filter((r) => {
    if (status && r.status !== status) return false
    const person = contacts.get(key(r))
    return [r.topic, person?.name, person?.studentName, r.studentId, r.location]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim())
  })
  return (
    <>
      <div className="page-head meetings-head">
        <h1>Parent meetings</h1>
        <button className="primary" disabled={!contacts.size} onClick={() => setDialog('new')}>
          <CalendarPlus size={17} /> Request a meeting
        </button>
      </div>
      <SlotPicker school={school} write={write} />
      <section className="panel meeting-panel">
        <div className="meeting-tools">
          <div>
            <h2>Appointments</h2>
            <small>Times shown in {zone}</small>
          </div>
          <label className="filter-search">
            <Search size={16} />
            <input
              aria-label="Search meetings"
              placeholder="Search meetings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select aria-label="Meeting status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {['Pending', 'Scheduled', 'Declined', 'Cancelled', 'Expired', 'Past'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        {rows.map((r) => {
          const person = contacts.get(key(r))
          const review = r.status === 'Pending' && r.requesterId !== school.user.id
          const host = videoHost(r.location)
          return (
            <div key={r.id} className="meeting-row">
              <div>
                <b>{r.topic}</b>
                <small>
                  {person?.name} · {person?.studentName} · {person?.className}
                </small>
                {r.response && <p>{r.response}</p>}
                {r.change && (
                  <p>
                    <strong>
                      {r.change.requesterId === school.user.id ? 'Change sent' : 'Change requested'}
                    </strong>{' '}
                    · {format.format(new Date(r.change.startsAt))}
                  </p>
                )}
              </div>
              <div>
                <b>{format.format(new Date(r.startsAt))}</b>
                <small>
                  {lengthOf(r)} minutes · {host || r.location}
                </small>
                {host && r.status === 'Scheduled' && Date.parse(r.endsAt) > Date.now() && (
                  <a className="meeting-join" href={r.location} rel="noopener noreferrer" target="_blank">
                    <Video size={15} /> Join video
                  </a>
                )}
              </div>
              <span className={'meeting-status ' + r.status}>{r.status}</span>
              <div>
                {(r.status === 'Pending' || r.status === 'Scheduled') &&
                  Date.parse(r.startsAt) > Date.now() && (
                    <div className="meeting-actions">
                      {r.status === 'Scheduled' && (
                        <button
                          className="text-btn"
                          onClick={() => {
                            change(true)
                            setDialog(r)
                          }}
                        >
                          {r.change
                            ? r.change.requesterId === school.user.id
                              ? 'View change'
                              : 'Review change'
                            : 'Reschedule'}
                        </button>
                      )}
                      <button className="text-btn" onClick={() => setDialog(r)}>
                        {review ? 'Review' : 'Cancel'}
                      </button>
                    </div>
                  )}
              </div>
            </div>
          )
        })}
        {!rows.length && (
          <Empty
            title={
              !contacts.size
                ? 'No meeting contacts'
                : query || status
                  ? 'No matching meetings'
                  : 'No meetings yet'
            }
            hint={
              contacts.size
                ? 'Request a meeting with a contact from Messages.'
                : teacher
                  ? 'Parents need a login and a child in a class offering one of your subjects.'
                  : 'A teacher with a login must teach a subject offered in your child’s class.'
            }
          />
        )}
      </section>
      {dialog && (
        <Appointment
          school={school}
          write={write}
          row={dialog === 'new' ? undefined : dialog}
          changing={changing}
          close={() => {
            change(false)
            setDialog(undefined)
          }}
        />
      )}
    </>
  )
}
