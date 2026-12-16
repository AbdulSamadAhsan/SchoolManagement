import { readLeave, readChildLeave } from './leave.mjs'
import { schoolDate } from './academics.mjs'
import { match, dates, select } from './assistant-fields.mjs'
import { RequestError } from './validation.mjs'

const types = ['personal', 'sick', 'family', 'other'].map((id) => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
}))
const note = (name, label, value, optional = false) => ({
  type: 'textarea',
  name,
  label,
  value,
  optional,
  maxLength: 1000,
})
const decisions = [
  { id: 'approved', name: 'Approve' },
  { id: 'declined', name: 'Decline' },
]
const describe = (db, id) => {
  const person = db.prepare('SELECT id,name,role FROM users WHERE id=?').get(id)
  return person.name + ' · ' + person.role + ' · ' + person.id
}

export function plan({ db, user, kind, question, values, studentId, now }) {
  const parent = user.role === 'parent'
  const admin = user.role === 'admin'
  if (
    parent &&
    !db.prepare('SELECT 1 FROM parent_students WHERE parentId=? AND studentId=?').get(user.id, studentId)
  )
    throw new RequestError('Choose a linked child.', 403)
  const target = parent ? studentId : user.id
  const route = parent ? 'childleave' : 'leave'
  if (kind === 'applyLeave' && !admin) {
    const [start = '', end = start] = dates(question, now)
    const type = select('type', 'Leave type', types, values.type ?? match(question, types)?.id)
    const startDate = values.startDate ?? start,
      endDate = values.endDate ?? end
    const reason = values.reason ?? question.match(/\b(?:because|reason[: ]+)\s*(.+)/i)?.[1] ?? ''
    const fields = [
      type,
      { type: 'date', name: 'startDate', label: 'Start date', value: startDate },
      { type: 'date', name: 'endDate', label: 'End date', value: endDate },
      note('reason', 'Reason', reason),
    ]
    const person = describe(db, target)
    if (!type.value || !reason || !startDate || !endDate)
      return { fields, hint: 'Request leave for ' + person + '. Include both dates, even for one day.' }
    schoolDate(startDate)
    schoolDate(endDate)
    if (startDate > endDate) return { fields, hint: 'The end date cannot precede the start date.' }
    const data = { type: type.value, startDate, endDate, reason, ...(parent ? { studentId } : {}) }
    return {
      fields,
      change: {
        path: route,
        method: 'POST',
        data,
        rows: [
          ['Applicant', person],
          ['Leave type', type.value],
          ['Start date', startDate],
          ['End date', endDate],
          ['Reason', reason],
        ],
        success: 'Leave request submitted for review.',
      },
    }
  }
  if (kind !== (admin ? 'decideLeave' : 'cancelLeave')) throw new RequestError('Access denied.', 403)
  const visible = parent
    ? readChildLeave(db, user).filter((r) => r.studentId === studentId)
    : readLeave(db, user).leaveRequests
  const pending = visible.filter((r) => r.status === 'pending' && (admin || !r.viaParent))
  if (!pending.length)
    return {
      fields: [],
      hint: admin
        ? 'No leave requests are waiting for a decision.'
        : 'You have no pending leave requests that you can withdraw.',
    }
  const applicants = pending.map((r) => {
    const id = r.studentId || r.teacherId
    const name = db.prepare('SELECT name FROM users WHERE id=?').get(id).name
    return { id: r.id, name, label: describe(db, id), request: r }
  })
  const byApplicant = applicants.filter((a) =>
    match(question, [{ id: a.request.studentId || a.request.teacherId, name: a.name }]),
  )
  const guess = /\bLEV-\d+\b/i.test(question)
    ? match(
        question,
        applicants.map((a) => ({ id: a.id })),
      )
    : byApplicant.length === 1
      ? byApplicant[0]
      : undefined
  const choice = select(
    'requestId',
    'Leave request',
    applicants.map(({ id, label, request: r }) => ({
      id,
      name: id + ' · ' + label + ' · ' + r.startDate + ' – ' + r.endDate,
    })),
    values.requestId ?? guess?.id,
    true,
  )
  const selected = applicants.find((a) => a.id === choice.value)
  const fields = [choice]
  let data = { status: 'cancelled' }
  if (admin) {
    const accept = /\b(approve|accept|grant)\b/i.test(question)
    const deny = /\b(decline|reject|deny)\b/i.test(question)
    const status = select(
      'status',
      'Decision',
      decisions,
      values.status ?? (accept === deny ? '' : accept ? 'approved' : 'declined'),
    )
    data = { status: status.value, response: values.response ?? '' }
    fields.push(status, note('response', 'Response', data.response, true))
  }
  const r = selected?.request
  const hint = r ? r.type + ' leave · ' + r.reason : 'Choose a pending request to see the reason.'
  if (!r || !data.status) return { fields, hint }
  const rows = [
    ['Request', r.id],
    ['Applicant', selected.label],
    ['Leave type', r.type],
    ['Dates', r.startDate + ' – ' + r.endDate],
    ['Reason', r.reason],
    ['Status', 'Pending → ' + data.status],
  ]
  if (data.response) rows.push(['Response', data.response])
  return {
    fields,
    hint,
    change: {
      path: route + '/' + r.id,
      method: 'PATCH',
      data,
      rows,
      guard: r,
      warning: 'Attendance and payroll stay unchanged.',
      success: 'Leave request ' + r.id + ' ' + data.status + '.',
    },
  }
}
