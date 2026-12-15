import { useState } from 'react'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  MapPin,
  Pencil,
  Plus,
  Sun,
  Trash2,
} from 'lucide-react'
import { serverTime, type AcademicSession, type ManagementProps, type Write } from './model'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import './calendar.css'

export interface SchoolEvent {
  id: string
  sessionId: string
  name: string
  type: 'event' | 'holiday'
  startDate: string
  endDate: string
  time: string
  location: string
  details: string
}

type EventDraft = { type: SchoolEvent['type']; date: string; entry?: SchoolEvent }
type View = 'month' | 'session' | 'day'
const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const digits = (n: number) => String(n).padStart(2, '0')

// Treat school dates as local calendar labels. UTC calendar arithmetic avoids
// changing the day when a device crosses a time zone or daylight-saving boundary.
const dateOf = (iso: string) => new Date(iso + 'T00:00:00Z')
const label = (iso: string, options: Intl.DateTimeFormatOptions) =>
  dateOf(iso).toLocaleDateString('en-US', { timeZone: 'UTC', ...options })
const shortDate = (iso: string) => label(iso, { month: 'short', day: 'numeric', year: 'numeric' })

function monthCells(month: string) {
  const first = dateOf(month + '-01')
  const leading = (first.getUTCDay() + 6) % 7
  const last = new Date(first)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  const length = last.getUTCDate()
  return Array.from({ length: Math.ceil((length + leading) / 7) * 7 }, (_, index) => {
    const day = index + 1 - leading
    return day < 1 || day > length ? '' : month + '-' + digits(day)
  })
}

function CalendarForm({
  draft,
  session,
  write,
  close,
  onSaved,
}: {
  draft: EventDraft
  session: AcademicSession
  write: Write
  close: () => void
  onSaved: (day: string) => void
}) {
  const { entry } = draft
  const [type, setType] = useState(draft.type)
  const [start, setStart] = useState(draft.date)
  const [end, setEnd] = useState(entry?.endDate || draft.date)
  const [remove, setRemove] = useState(false)
  const title = (entry ? 'Edit ' : 'Add ') + type
  const noun = type === 'holiday' ? 'Holiday' : 'Event'

  async function save(data: FormData) {
    await write(
      entry ? 'events/' + entry.id : 'events',
      { ...Object.fromEntries(data), sessionId: session.id },
      entry ? 'PATCH' : 'POST',
      noun + (entry ? ' updated' : ' added'),
    )
    onSaved(start)
  }

  if (remove && entry) {
    const action = 'Delete ' + entry.type
    return (
      <Modal key="delete" title={action + '?'} close={close}>
        <SubmitForm
          close={close}
          danger
          submit={action}
          onSave={async () => {
            await write(
              'events/' + entry.id,
              {},
              'DELETE',
              entry.type === 'holiday' ? 'Holiday deleted' : 'Event deleted',
            )
            close()
          }}
        >
          <p>
            Remove <strong>{entry.name}</strong> from the {session.name} calendar? This deletes the
            entire date range.
          </p>
        </SubmitForm>
      </Modal>
    )
  }

  return (
    <Modal title={title} close={close}>
      <SubmitForm close={close} submit={entry ? 'Save changes' : title} onSave={save}>
        <label>
          Title
          <input
            data-focus
            name="name"
            maxLength={120}
            defaultValue={entry?.name}
            placeholder={type === 'holiday' ? 'e.g. Winter break' : 'e.g. Sports day'}
            required
          />
        </label>
        <div className="cal-pair">
          <label>
            Type
            <select
              name="type"
              value={type}
              onChange={(e) => setType(e.target.value as SchoolEvent['type'])}
            >
              <option value="event">Event</option>
              <option value="holiday">Holiday</option>
            </select>
          </label>
          <label>
            Time <span className="muted">(optional)</span>
            <input name="time" aria-label="Time" type="time" defaultValue={entry?.time} />
          </label>
        </div>
        <div className="cal-pair">
          <label>
            Start date
            <input
              type="date"
              name="startDate"
              value={start}
              min={session.startDate}
              max={session.endDate}
              onChange={(e) => {
                const day = e.target.value
                if (end === start || end < day) setEnd(day)
                setStart(day)
              }}
              required
            />
          </label>
          <label>
            End date
            <input
              type="date"
              name="endDate"
              min={start || session.startDate}
              max={session.endDate}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              required
            />
          </label>
        </div>
        <label>
          Location <span className="muted">(optional)</span>
          <input
            aria-label="Location"
            name="location"
            maxLength={120}
            defaultValue={entry?.location}
            placeholder="e.g. Main hall"
          />
        </label>
        <label>
          Details <span className="muted">(optional)</span>
          <textarea
            aria-label="Details"
            className="cal-notes"
            name="details"
            rows={3}
            maxLength={1200}
            defaultValue={entry?.details}
            placeholder="Additional information"
          />
        </label>
        {entry && (
          <button type="button" className="text-btn cal-delete" onClick={() => setRemove(true)}>
            <Trash2 /> Delete {entry.type}
          </button>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function CalendarPage({ school, session, write }: ManagementProps) {
  const editable = school.user.role === 'admin'
  const AgendaItem = editable ? 'button' : 'article'
  const now = new Date(serverTime())
  const today = [now.getFullYear(), digits(now.getMonth() + 1), digits(now.getDate())].join('-')
  const inSession = (day: string) => day >= session.startDate && day <= session.endDate
  const [day, setDay] = useState(inSession(today) ? today : session.startDate)
  const [view, setView] = useState<View>('month')
  const [draft, setDraft] = useState<EventDraft | null>(null)
  const month = day.slice(0, 7)
  const monthName = label(month + '-01', { month: 'long', year: 'numeric' })
  const events = (school.events || []).filter((entry) => entry.sessionId === session.id)
  const inMonth = events.filter(
    (e) => e.startDate.slice(0, 7) <= month && e.endDate.slice(0, 7) >= month,
  )
  const onDay = (date: string) => inMonth.filter((e) => e.startDate <= date && e.endDate >= date)
  const entries = view === 'session' ? events : view === 'month' ? inMonth : onDay(day)
  function chooseDay(date: string) {
    setDay(date)
    setView('day')
  }
  function move(offset: number) {
    const first = dateOf(month + '-01')
    first.setUTCMonth(first.getUTCMonth() + offset)
    const date = first.toISOString().slice(0, 10)
    setDay(date < session.startDate ? session.startDate : date)
    setView('month')
  }
  return (
    <section className="panel cal-panel" aria-label="Holidays and events">
      <div className="cal-bar">
        <div className="cal-page">
          <button
            className="icon-btn"
            aria-label="Previous month"
            onClick={() => move(-1)}
            disabled={month === session.startDate.slice(0, 7)}
          >
            <ChevronLeft size={18} />
          </button>
          <h2 aria-live="polite">{monthName}</h2>
          <button
            className="icon-btn"
            aria-label="Next month"
            onClick={() => move(1)}
            disabled={month === session.endDate.slice(0, 7)}
          >
            <ChevronRight size={18} />
          </button>
          <button
            className="text-btn cal-today"
            onClick={() => chooseDay(today)}
            disabled={!inSession(today)}
          >
            Today
          </button>
        </div>
        {editable && (
          <div className="cal-add">
            <button className="secondary" onClick={() => setDraft({ type: 'holiday', date: day })}>
              <Sun />
              Add holiday
            </button>
            <button className="primary" onClick={() => setDraft({ type: 'event', date: day })}>
              <Plus />
              Add event
            </button>
          </div>
        )}
      </div>
      <div className="cal-content">
        <div>
          <div className="cal-month" aria-label={monthName}>
            {week.map((name) => (
              <span className="cal-dow" key={name}>
                {name}
              </span>
            ))}
            {monthCells(month).map((date, i) => {
              if (!date) return <span key={i} className="cal-blank" />
              const daily = onDay(date)
              const selected = date === day && view === 'day'
              return (
                <button
                  key={date}
                  type="button"
                  className="cal-cell"
                  disabled={!inSession(date)}
                  aria-current={date === today ? 'date' : undefined}
                  aria-pressed={selected}
                  aria-label={[shortDate(date), ...daily.map((e) => e.name)].join(', ')}
                  onClick={() => chooseDay(date)}
                >
                  <span className="cal-date">{Number(date.slice(-2))}</span>
                  <span className="cal-markers">
                    {daily.slice(0, 2).map((e) => (
                      <span key={e.id} className={'cal-mark cal-' + e.type}>
                        {e.name}
                      </span>
                    ))}
                    {daily.length > 2 && <span className="cal-more">+{daily.length - 2}</span>}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="cal-key">
            <span className="cal-event">Event</span>
            <span className="cal-holiday">Holiday</span>
          </div>
        </div>
        <section className="cal-agenda" aria-label="Calendar entries">
          <div className="cal-list-bar">
            <h3>Agenda</h3>
            <select
              aria-label="Show calendar entries"
              value={view}
              onChange={(e) => setView(e.target.value as View)}
            >
              <option value="day">{shortDate(day)}</option>
              <option value="month">This month</option>
              <option value="session">Whole session</option>
            </select>
          </div>
          {entries.length === 0 && (
            <div className="cal-none">
              <span className="round-icon tone mint">
                <CalendarDays size={20} />
              </span>
              <b>No events or holidays</b>
              <span>
                {view === 'day'
                  ? 'Nothing is scheduled for this date.'
                  : view === 'month'
                    ? 'No entries for ' + monthName + '.'
                    : 'No entries for this academic session.'}
              </span>
            </div>
          )}
          <div className="cal-list">
            {entries.map((entry) => (
              <AgendaItem
                key={entry.id}
                className="cal-item"
                aria-label={editable ? 'Edit ' + entry.type + ' ' + entry.name : entry.name}
                onClick={
                  editable
                    ? () => setDraft({ type: entry.type, date: entry.startDate, entry })
                    : undefined
                }
              >
                <span className={'cal-tag cal-' + entry.type}>
                  {entry.type === 'event' ? 'Event' : 'Holiday'}
                </span>
                <strong>{entry.name}</strong>
                <small>
                  {shortDate(entry.startDate)}
                  {entry.endDate !== entry.startDate && ' – ' + shortDate(entry.endDate)}
                </small>
                {entry.time && (
                  <small>
                    <Clock3 size={14} />
                    {entry.time}
                  </small>
                )}
                {entry.location && (
                  <small>
                    <MapPin size={14} />
                    {entry.location}
                  </small>
                )}
                {entry.details && <span className="cal-excerpt">{entry.details}</span>}
                {editable && <Pencil size={15} aria-hidden="true" />}
              </AgendaItem>
            ))}
          </div>
          {view === 'day' && (
            <button className="text-btn cal-reset" onClick={() => setView('month')}>
              Show full month
            </button>
          )}
        </section>
      </div>
      {editable && draft && (
        <CalendarForm
          session={session}
          write={write}
          draft={draft}
          close={() => setDraft(null)}
          onSaved={(date) => {
            setDay(date)
            setView('month')
            setDraft(null)
          }}
        />
      )}
    </section>
  )
}
