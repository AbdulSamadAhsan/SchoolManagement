import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowRight, CalendarRange, Check, CircleAlert, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  accessible,
  managementPages,
  request,
  type ManagementProps,
  type AcademicSession,
  type Actions,
  type ManagementPage,
  type State,
} from './model'
import { Modal, Popup } from './ui'
import { SubmitForm } from './forms'
import { displayAmount } from './billing'
import { Transport } from './transport'
import { Attendance } from './attendance'
import { StudentFees } from './student-fees'
import { Fees } from './fees'

import { Finance } from './finance'
import { Timetable } from './timetable'
import { Exams } from './exams'
import { TeacherAttendance, Payroll } from './staff'
import { CalendarPage } from './calendar'
import { Reports } from './reports'
import { IdCards } from './id-cards'
import { Library, Inventory } from './resources'

const Analytics = lazy(() => import('./analytics').then((m) => ({ default: m.Analytics })))

const modules = {
  attendance: Attendance,
  timetable: Timetable,
  exams: Exams,
  reports: Reports,
  calendar: CalendarPage,
  staffattendance: TeacherAttendance,
  payroll: Payroll,
  salaries: lazy(() => import('./salary-payments')),
}

function dateLabel(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

type SessionDialog =
  { mode: 'edit'; session?: AcademicSession } | { mode: 'remove'; session: AcademicSession }

function AcademicSessions({ school, write, navigate }: Actions) {
  const sessions = [...(school.academicSessions || [])].sort(
    (a, b) => Number(b.active) - Number(a.active) || b.startDate.localeCompare(a.startDate),
  )
  const [dialog, setDialog] = useState<SessionDialog | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const selected = dialog?.session
  const close = () => setDialog(null)
  async function activate(session: AcademicSession) {
    setBusy(session.id)
    setError('')
    try {
      await write('academics/' + session.id, { active: true }, 'PATCH', 'Active session updated')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }
  function edit(session?: AcademicSession) {
    setError('')
    setDialog({ mode: 'edit', session })
  }
  return (
    <>
      <div className="page-head session-heading">
        <h1>Academic sessions</h1>
        <button className="primary" onClick={() => edit()}>
          <Plus size={18} />
          Add session
        </button>
      </div>
      <section className="panel year-panel">
        <div className="session-info">
          <span className="entry-icon tone mint">
            <CalendarRange size={22} />
          </span>
          <div>
            <h2>School years</h2>
            <p>
              The active year opens by default. Choose Manage fees to open a year's charges and payments
              without changing the active session.
            </p>
            {school.carry && (
              <button className="text-btn" onClick={() => navigate('carry')}>
                Automatic fee carry-forward · {school.carry.enabled ? 'On' : 'Off'} <ArrowRight />
              </button>
            )}
          </div>
        </div>
        {!!error && (
          <div role="alert" className="error">
            <CircleAlert size={17} />
            {error}
          </div>
        )}
        <table className="session-table">
          <thead>
            <tr>
              <th>Session</th>
              <th>Starts</th>
              <th>Ends</th>
              <th>Status</th>
              <th>Fees</th>
              <th className="actions-cell">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((session) => (
              <tr key={session.id}>
                <td>
                  <button className="item-link" onClick={() => edit(session)}>
                    <span>
                      {session.name}
                      <small>
                        {dateLabel(session.startDate)} – {dateLabel(session.endDate)}
                      </small>
                    </span>
                  </button>
                </td>
                <td>{dateLabel(session.startDate)}</td>
                <td>{dateLabel(session.endDate)}</td>
                <td>
                  {session.active ? (
                    <span className="year-badge">
                      <Check size={14} />
                      Active
                    </span>
                  ) : (
                    <button className="text-btn" disabled={!!busy} onClick={() => activate(session)}>
                      {busy === session.id ? 'Saving…' : 'Set active'}
                    </button>
                  )}
                </td>
                <td className="session-fees">
                  <a
                    className="text-btn"
                    href={'#fees/' + session.id}
                    aria-label={'Manage fees for ' + session.name}
                  >
                    Manage fees <ArrowRight />
                  </a>
                </td>
                <td className="actions-cell">
                  <Popup label={'Actions for ' + session.name} trigger={<Ellipsis size={20} />}>
                    <button onClick={() => edit(session)}>
                      <Pencil />
                      Edit session
                    </button>
                    {!session.active && (
                      <button
                        className="danger"
                        onClick={() => {
                          setError('')
                          setDialog({ mode: 'remove', session })
                        }}
                      >
                        <Trash2 />
                        Delete session
                      </button>
                    )}
                  </Popup>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {dialog?.mode === 'edit' && (
        <Modal title={selected ? 'Edit session' : 'Add session'} close={close}>
          <SubmitForm
            submit={selected ? 'Save changes' : 'Add session'}
            close={close}
            onSave={async (data) => {
              await write(
                selected ? 'academics/' + selected.id : 'academics',
                {
                  name: data.get('name'),
                  startDate: data.get('startDate'),
                  endDate: data.get('endDate'),
                  active: selected?.active || data.has('active'),
                },
                selected ? 'PATCH' : 'POST',
                selected ? 'Session updated' : 'Session added',
              )
              close()
            }}
          >
            <label>
              Session name
              <input
                data-focus
                name="name"
                required
                maxLength={120}
                defaultValue={selected?.name}
                placeholder="e.g. 2027 – 2028"
              />
            </label>
            <div className="session-dates">
              <label>
                Start date
                <input type="date" name="startDate" required defaultValue={selected?.startDate} />
              </label>
              <label>
                End date
                <input type="date" name="endDate" required defaultValue={selected?.endDate} />
              </label>
            </div>
            {selected?.active ? (
              <p className="hint">
                To change the active session, choose Set active on a different school year.
              </p>
            ) : (
              <div>
                <label className="year-activation">
                  <input type="checkbox" name="active" />
                  Make active
                </label>
                <small className="year-note">
                  Sets this as the default session. Records stay in their original years.
                </small>
              </div>
            )}
          </SubmitForm>
        </Modal>
      )}
      {dialog?.mode === 'remove' && selected && (
        <Modal title="Delete session?" close={close}>
          <SubmitForm
            danger
            close={close}
            submit="Delete session"
            onSave={async () => {
              await write('academics/' + selected.id, {}, 'DELETE', 'Session deleted')
              close()
            }}
          >
            <p>
              Delete <strong>{selected.name}</strong>? Only inactive sessions with no records can be deleted.
            </p>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

// Fees and manual transactions are loaded together, one session at a time.
export function FinancialRecords({
  page,
  onLoaded,
  ...props
}: ManagementProps & { page: 'fees' | 'finance' | 'analytics' | 'myfees'; onLoaded: (next: State) => void }) {
  const { school, session } = props
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const personal = page === 'myfees'
  const ready = (personal ? school.learning?.feeSessionId : school.feeSessionId) === session.id
  useEffect(() => {
    if (ready) return
    // Ignore late responses if the administrator has already switched years.
    let current = true
    setError('')
    request((personal ? 'myfees/' : 'fees/') + session.id)
      .then((next) => {
        if (!current) return
        const data = personal ? next.learning : next
        if (data?.feeSessionId !== session.id || !data.fees) {
          throw new Error('The selected session could not be loaded.')
        }
        onLoaded(next)
      })
      .catch((err) => {
        if (current) setError(err.message)
      })
    return () => {
      current = false
    }
  }, [ready, personal, session.id, attempt, onLoaded, school])
  if (ready && page === 'analytics')
    return (
      <Suspense
        fallback={
          <div className="panel empty" role="status">
            Loading reports…
          </div>
        }
      >
        <Analytics {...props} />
      </Suspense>
    )
  if (ready && personal) return <StudentFees {...props} />
  if (ready) return page === 'fees' ? <Fees {...props} /> : <Finance {...props} />
  return (
    <div className="panel empty" role={error ? 'alert' : 'status'}>
      {error ? (
        <>
          <b>{error}</b>
          <button className="secondary" onClick={() => setAttempt(attempt + 1)}>
            Retry
          </button>
        </>
      ) : (
        <span>
          Loading {page === 'finance' ? 'transactions' : 'fees'} for {session.name}…
        </span>
      )}
    </div>
  )
}

export function Management({
  page,
  feeSessionId,
  onFeesLoaded,
  canLeave,
  onPendingChange,
  ...actions
}: {
  page: ManagementPage
  refresh?: () => Promise<void>
  feeSessionId?: string
  onFeesLoaded: (next: State) => void
  canLeave: () => boolean
  onPendingChange: (pending: boolean) => void
} & Actions) {
  const sessions = actions.school.academicSessions || []
  const [sessionId, setSessionId] = useState('')
  const financial = page === 'fees' || page === 'finance' || page === 'analytics'
  const session =
    financial && feeSessionId !== undefined
      ? sessions.find((s) => s.id === feeSessionId)
      : sessions.find((s) => s.id === sessionId) || sessions.find((s) => s.active)
  if (page === 'transport') return accessible(actions.school.user, page) ? <Transport {...actions} /> : null
  if (actions.school.user.role !== 'admin') return null
  if (page === 'library') return <Library {...actions} />
  if (page === 'inventory') return <Inventory {...actions} />
  if (page === 'idcards') return <IdCards {...actions} />
  if (page === 'academics') return <AcademicSessions {...actions} />
  if (!session)
    return (
      <div className="panel empty">
        <b>This academic session is unavailable.</b>
        <button className="primary" onClick={() => actions.navigate('academics')}>
          Open academic sessions
        </button>
      </div>
    )
  const View = financial ? null : modules[page]
  const carried =
    page === 'fees' &&
    session.active &&
    actions.school.carry?.links
      .filter((l) => l.sessionId === session.id)
      .reduce((sum, l) => sum + l.balanceMinor, 0)
  return (
    <>
      <div className="page-head management-heading">
        <div>
          <h1>{page === 'timetable' ? 'Class timetable' : managementPages[page].title}</h1>
          {financial && (
            <p className="fee-year">
              <strong>{session.name}</strong>
              <span>
                {dateLabel(session.startDate)} – {dateLabel(session.endDate)}
              </span>
            </p>
          )}
        </div>
        <label className="year-picker">
          <CalendarRange size={17} />
          <select
            aria-label="Academic session"
            value={session.id}
            onChange={(e) => {
              if (!canLeave()) return
              if (financial) window.location.hash = page + '/' + e.target.value
              else setSessionId(e.target.value)
            }}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.active ? ' · Active' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!!carried && (
        <div className="school-alerts">
          <button onClick={() => actions.navigate('carry')}>
            Earlier sessions · {displayAmount(carried)} outstanding in carried fees <ArrowRight />
          </button>
        </div>
      )}
      {View ? (
        <Suspense
          fallback={
            <div className="panel empty" role="status">
              Loading {managementPages[page].title.toLowerCase()}…
            </div>
          }
        >
          <View key={session.id} session={session} onPendingChange={onPendingChange} {...actions} />
        </Suspense>
      ) : (
        <FinancialRecords
          page={page === 'analytics' ? page : page === 'fees' ? 'fees' : 'finance'}
          key={session.id}
          session={session}
          onLoaded={onFeesLoaded}
          {...actions}
        />
      )}
    </>
  )
}
