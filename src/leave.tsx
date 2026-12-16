import { useState } from 'react'
import { CalendarDays, CalendarPlus, Search } from 'lucide-react'
import { displayDate, today } from './billing'
import { SubmitForm } from './forms'
import type { Actions, Write } from './model'
import { Modal } from './ui'
import './leave.css'

const leaveTypes = { personal: 'Personal', sick: 'Sick', family: 'Family', other: 'Other' }
const statuses = { pending: 'Pending', approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' }

type LeaveRequest = ({ teacherId: string } | { studentId: string }) & {
  id: string
  type: keyof typeof leaveTypes
  startDate: string
  endDate: string
  reason: string
  viaParent?: boolean
  submittedAt: string
  status: keyof typeof statuses
  response: string
  resolvedAt: string | null
}

export interface LeaveState {
  leaveRequests?: LeaveRequest[]
  childLeave?: LeaveRequest[]
}

function applicantId(request: LeaveRequest) {
  return 'studentId' in request ? request.studentId : request.teacherId
}

function role(request: LeaveRequest) {
  return 'studentId' in request ? 'Student' : 'Teacher'
}

function duration(start: string, end: string) {
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1
  return days === 1 ? '1 day' : days + ' days'
}

function dates(request: LeaveRequest) {
  const { startDate, endDate } = request
  return displayDate(startDate) + (endDate === startDate ? '' : ' – ' + displayDate(endDate))
}

function timestamp(value: string, withTime = true) {
  return new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: withTime ? '2-digit' : undefined,
    minute: withTime ? '2-digit' : undefined,
  })
}

function Status({ status }: { status: LeaveRequest['status'] }) {
  return <span className={'leave-status ' + status}>{statuses[status]}</span>
}

function Application({
  write,
  close,
  children,
}: {
  write: Write
  close: () => void
  children?: Actions['school']['students']
}) {
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(start)
  return (
    <Modal title="Apply for leave" close={close}>
      <SubmitForm
        close={close}
        submit="Submit request"
        onSave={async (data) => {
          await write(
            children ? 'childleave' : 'leave',
            {
              ...(children ? { studentId: data.get('studentId') } : {}),
              type: data.get('type'),
              reason: data.get('reason'),
              startDate: start,
              endDate: end,
            },
            'POST',
            'Leave request submitted',
          )
          close()
        }}
      >
        {children && (
          <label>
            Child
            <select name="studentId" required>
              {children.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Leave type
          <select name="type" data-focus required>
            {Object.entries(leaveTypes).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div>
          <div className="leave-dates">
            <label>
              Start date
              <input
                type="date"
                required
                value={start}
                onChange={(e) => {
                  const value = e.target.value
                  if (end === start || end < value) setEnd(value)
                  setStart(value)
                }}
              />
            </label>
            <label>
              End date
              <input type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          {start && end >= start && (
            <small className="leave-length">{duration(start, end)} including weekends and holidays</small>
          )}
        </div>
        <label>
          Reason
          <textarea
            className="leave-note"
            name="reason"
            maxLength={1000}
            required
            rows={4}
            placeholder="Briefly explain your request"
          />
        </label>
        <small>
          Your school administrator will review this request. You can cancel it while it is pending.
        </small>
      </SubmitForm>
    </Modal>
  )
}

function RequestDetails({
  request,
  applicant,
  admin,
  close,
  write,
}: {
  request: LeaveRequest
  applicant: string
  admin: boolean
  close: () => void
  write: Write
}) {
  const pending = request.status === 'pending'
  const [decision, setDecision] = useState('')
  const summary = (
    <div className="leave-details">
      <div>
        <b>{leaveTypes[request.type]} leave</b>
        <Status status={request.status} />
      </div>
      {admin && (
        <p>
          {role(request)} · {applicant} · {applicantId(request)}
        </p>
      )}
      <p>
        {dates(request)} · {duration(request.startDate, request.endDate)}
      </p>
      <small>
        {request.id} · Submitted {timestamp(request.submittedAt)}
      </small>
      {request.viaParent && <small>Submitted by a parent</small>}
      <h3>Reason</h3>
      <p>{request.reason}</p>
      {request.resolvedAt && (
        <>
          <h3>
            {statuses[request.status]} on {timestamp(request.resolvedAt)}
          </h3>
          {request.response && <p>{request.response}</p>}
        </>
      )}
    </div>
  )
  return (
    <Modal title={pending && admin ? 'Review leave request' : 'Leave request'} close={close}>
      {pending && (admin || !request.viaParent) ? (
        <SubmitForm
          submit={admin ? 'Save decision' : 'Cancel request'}
          danger={!admin || decision === 'declined'}
          close={admin ? close : undefined}
          disabled={admin && !decision}
          onSave={async (data) => {
            await write(
              'leave/' + request.id,
              admin ? { status: decision, response: data.get('response') } : { status: 'cancelled' },
              'PATCH',
              admin ? 'Leave decision saved' : 'Leave request cancelled',
            )
            close()
          }}
        >
          {summary}
          {admin ? (
            <>
              <label>
                Decision
                <select required data-focus value={decision} onChange={(e) => setDecision(e.target.value)}>
                  <option value="">Choose a decision</option>
                  <option value="approved">Approve</option>
                  <option value="declined">Decline</option>
                </select>
              </label>
              <label>
                Response <span className="muted">(optional)</span>
                <textarea
                  className="leave-note"
                  rows={3}
                  name="response"
                  maxLength={1000}
                  placeholder="Add a note for the applicant"
                />
              </label>
              <small>
                The {role(request).toLowerCase()} will see your decision and response.{' '}
                {'studentId' in request
                  ? 'Approval suggests Excused for unmarked days. Staff review and save attendance separately.'
                  : 'Attendance and payroll are managed separately.'}
              </small>
            </>
          ) : (
            <small>Cancelling withdraws this request from review. It stays in your history.</small>
          )}
        </SubmitForm>
      ) : (
        <>
          <div className="form-body">{summary}</div>
          <div className="modal-actions">
            <button className="secondary" onClick={close}>
              Done
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}

export function Leave({ school, write }: Actions) {
  const [status, setStatus] = useState('')
  const [applicantRole, setApplicantRole] = useState('')
  const [query, setQuery] = useState('')
  const [selected, select] = useState('')
  const [applying, setApplying] = useState(false)
  const admin = school.user.role === 'admin'
  const parent = school.user.role === 'parent'
  if (!admin && !parent && school.user.role !== 'teacher' && school.user.role !== 'student') return null
  const requests = (parent ? school.childLeave : school.leaveRequests) || []
  const applicants = new Map(
    [...school.teachers, ...school.students].map((person) => [person.id, person.name]),
  )
  const applicant = (r: LeaveRequest) => applicants.get(applicantId(r)) || applicantId(r)
  const pending = requests.filter((r) => r.status === 'pending').length
  const visible = requests.filter(
    (r) =>
      (!status || r.status === status) &&
      (!applicantRole || role(r) === applicantRole) &&
      (applicant(r) + ' ' + applicantId(r) + ' ' + r.id).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const request = requests.find((r) => r.id === selected)
  function clear() {
    setApplicantRole('')
    setQuery('')
    setStatus('')
  }
  return (
    <>
      {parent && (
        <div className="page-head">
          <div>
            <h1>Child leave</h1>
            <p className="date">
              {school.students.length
                ? 'Apply for a linked child and track your own requests.'
                : 'No children linked. Contact the school office.'}
            </p>
          </div>
        </div>
      )}
      <section className="panel leave-panel">
        <header className="leave-tools">
          <div>
            <h2>{admin ? 'All requests' : 'Request history'}</h2>
            <small>
              {pending} pending · {requests.length} total
            </small>
          </div>
          {admin && (
            <label className="filter-search">
              <Search size={17} />
              <input
                type="search"
                placeholder="Name or request ID"
                aria-label="Search leave requests"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          {admin && (
            <select
              aria-label="Applicant role"
              value={applicantRole}
              onChange={(e) => setApplicantRole(e.target.value)}
            >
              <option value="">All applicants</option>
              <option value="Teacher">Teachers</option>
              <option value="Student">Students</option>
            </select>
          )}
          <select aria-label="Leave status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          {!admin && (
            <button
              className="primary"
              disabled={parent && !school.students.length}
              onClick={() => setApplying(true)}
            >
              <CalendarPlus />
              Apply for leave
            </button>
          )}
        </header>
        {visible.length ? (
          visible.map((r) => (
            <article className="leave-row" key={r.id}>
              <div className="leave-label">
                <span className="entry-icon tone mint">
                  <CalendarDays size={19} />
                </span>
                <div>
                  <b>{admin || parent ? applicant(r) : leaveTypes[r.type] + ' leave'}</b>
                  <small>
                    {r.id} ·{' '}
                    {admin
                      ? role(r) + ' · ' + leaveTypes[r.type] + ' leave'
                      : 'Sent ' + timestamp(r.submittedAt, false)}
                  </small>
                </div>
              </div>
              <div className="leave-range">
                <span>{dates(r)}</span>
                <small>{duration(r.startDate, r.endDate)}</small>
              </div>
              <Status status={r.status} />
              <button className="text-btn" onClick={() => select(r.id)}>
                {admin && r.status === 'pending' ? 'Review' : 'View details'}
              </button>
            </article>
          ))
        ) : (
          <div className="empty">
            <span className="round-icon tone mint">
              <CalendarDays size={19} />
            </span>
            <b>{requests.length ? 'No matching requests' : 'No leave requests yet'}</b>
            {requests.length ? (
              <button className="text-btn" onClick={clear}>
                Clear filters
              </button>
            ) : (
              <span>
                {admin
                  ? 'Student and teacher requests will appear here for review.'
                  : 'Apply for leave and check your administrator’s response here.'}
              </span>
            )}
          </div>
        )}
      </section>
      {applying && (
        <Application
          children={parent ? school.students : undefined}
          close={() => setApplying(false)}
          write={async (...args) => {
            await write(...args)
            clear()
          }}
        />
      )}
      {request && (
        <RequestDetails
          request={request}
          applicant={applicant(request)}
          admin={admin}
          close={() => select('')}
          write={parent ? (url, ...rest) => write(url.replace('leave/', 'childleave/'), ...rest) : write}
        />
      )}
    </>
  )
}
