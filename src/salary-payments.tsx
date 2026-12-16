import { useState } from 'react'
import { ArrowUpRight, Banknote, Plus, ReceiptText, Search } from 'lucide-react'
import { defaultDate } from './attendance'
import { displayAmount, displayDate } from './billing'
import { accessible, compare, type AcademicSession, type ManagementProps, type Teacher } from './model'
import {
  blankCounts,
  monthAttendance,
  monthName,
  MonthSummary,
  PayDetails,
  PayEditor,
  salaryMethods,
  type Slip,
} from './staff'
import type { TransferState } from './treasury'
import { Avatar, Empty } from './ui'
import './salary-payments.css'

type Dialog = { view: 'create' } | { view: 'view' | 'pay'; slip: Slip }

function payMonths(session: AcademicSession) {
  const months: string[] = []
  const cursor = new Date(session.startDate.slice(0, 7) + '-01T00:00:00Z')
  const last = new Date(session.endDate)
  while (cursor <= last) {
    months.push(cursor.toISOString().slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return months
}

export default function SalaryPayments({ session, school, navigate, write, open, refresh }: ManagementProps) {
  const [month, setMonth] = useState('')
  const [group, setGroup] = useState('')
  const [status, setStatus] = useState('')
  const [term, search] = useState('')
  const [dialog, setDialog] = useState<Dialog>()
  const [createMonth, setCreateMonth] = useState('')
  const [limit, setLimit] = useState(25)
  if (!accessible(school.user, 'salaries')) return null

  const prepare = !school.officeAccess || school.officeAccess.grants.includes('payroll')
  const transfers: TransferState | undefined = school.treasury?.payouts ?? school.extras?.paytools
  const bySlip = new Map(
    (transfers?.items || [])
      .filter((t) => t.status === 'Scheduled' || t.status === 'Review' || t.status === 'Paid')
      .map((t) => [t.slipId, t]),
  )
  const teachers: Teacher[] = [
    ...school.teachers,
    ...(school.supportStaff || []).map((row) => ({ ...row, email: '', subjectIds: [] })),
  ].sort(compare)
  const people = new Map(teachers.map((t) => [t.id, t]))
  const all = [...(school.payroll || []), ...(school.supportPayroll || [])]
  const months = payMonths(session)
  const selected = all.filter((s) => s.sessionId === session.id)
  const assigned = new Set(
    all
      .filter(
        (s) => s.month === createMonth && (s.sessionId === session.id || s.teacherId.startsWith('APL-')),
      )
      .map((s) => s.teacherId),
  )
  const available = teachers.filter((t) => !assigned.has(t.id))
  const attendance = [...(school.teacherAttendance || []), ...(school.supportAttendance || [])]
  function detail(id: string) {
    const row = selected.find((s) => s.id === id)
    if (!row) return
    const teacher = people.get(row.teacherId)
    if (!teacher) return
    return {
      ...row,
      teacher,
      counts:
        row.attendanceSnapshot ??
        monthAttendance(attendance, session.id, row.month).get(row.teacherId) ??
        blankCounts(),
    }
  }
  const query = term.trim().toLowerCase()
  const rows = selected
    .flatMap((s) => {
      const employee = people.get(s.teacherId)
      if (!employee) return []
      const support = s.teacherId.startsWith('APL-')
      const name = s.paidName || employee.name
      const transfer = bySlip.get(s.id)
      const reserved =
        !!s.paymentReserved || transfer?.status === 'Scheduled' || transfer?.status === 'Review'
      const method = s.paymentMethod
        ? salaryMethods[s.paymentMethod]
        : transfer?.status === 'Paid'
          ? transfer.mode === 'Live'
            ? 'Payroll transfer'
            : 'Simulated transfer'
          : ''
      const state = s.paidOn ? 'paid' : reserved ? 'reserved' : 'pending'
      if ((month && month !== s.month) || (group && group !== (support ? 'support' : 'teacher'))) return []
      if (
        query &&
        ![s.id, name, s.teacherId, s.reference, method, monthName(s.month)].some((value) =>
          value.toLowerCase().includes(query),
        )
      )
        return []
      return [{ ...s, employee, name, support, method, state, transfer }]
    })
    .sort(
      (a, b) =>
        Number(!!a.paidOn) - Number(!!b.paidOn) ||
        (b.paidOn || b.month).localeCompare(a.paidOn || a.month) ||
        a.name.localeCompare(b.name),
    )
  const visible = rows.filter((row) => !status || row.state === status)
  const close = () => setDialog(undefined)
  function clear() {
    setStatus('')
    setGroup('')
    search('')
    setLimit(25)
  }
  function create() {
    setCreateMonth(month || defaultDate(session).slice(0, 7))
    setDialog({ view: 'create' })
  }
  function show(id: string, view: 'pay' | 'view') {
    const slip = detail(id)
    if (slip) setDialog({ view, slip })
  }
  const transferPage = school.treasury?.payouts ? 'payouts' : 'paytools'
  const canTransfer = transfers && accessible(school.user, transferPage)
  const hasFilters = !!(term || month || status || group)
  return (
    <div className="salary-payments">
      <div className="salary-toolbar">
        <p>
          Record salaries already paid to teachers and support staff. Each paid payslip counts once in
          expenses.
        </p>
        <div>
          {canTransfer && (
            <button className="secondary" onClick={() => navigate(transferPage)}>
              Payroll transfers <ArrowUpRight size={16} />
            </button>
          )}
          {prepare &&
            (teachers.length ? (
              <button className="primary" onClick={create}>
                <Plus size={17} />
                Create payslip
              </button>
            ) : (
              accessible(school.user, 'teachers') && (
                <button className="primary" onClick={() => open({ type: 'editor', kind: 'teachers' })}>
                  <Plus size={17} />
                  Add teacher
                </button>
              )
            ))}
        </div>
      </div>
      <MonthSummary slips={rows} />
      <section className="panel salary-panel">
        <div className="salary-filter">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              value={term}
              onChange={(e) => {
                search(e.target.value)
                setLimit(25)
              }}
              placeholder="Name, ID or reference"
              aria-label="Search salaries"
            />
          </label>
          <select
            aria-label="Filter pay month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value)
              setLimit(25)
            }}
          >
            <option value="">All months</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
          <select
            aria-label="Employee group"
            value={group}
            onChange={(e) => {
              setGroup(e.target.value)
              setLimit(25)
            }}
          >
            <option value="">All employees</option>
            <option value="teacher">Teachers</option>
            <option value="support">Support staff</option>
          </select>
          <select
            aria-label="Payment status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setLimit(25)
            }}
          >
            <option value="">All statuses</option>
            <option value="pending">Unpaid</option>
            <option value="reserved">In transfer</option>
            <option value="paid">Paid</option>
          </select>
        </div>
        <div className="salary-heading">
          <h2>
            Salary register <span>({visible.length})</span>
          </h2>
          {hasFilters && (
            <button
              className="text-btn"
              onClick={() => {
                setMonth('')
                clear()
              }}
            >
              Clear filters
            </button>
          )}
        </div>
        {!visible.length && (
          <Empty
            title={hasFilters ? 'No matching payslips' : 'No payslips yet'}
            hint={
              hasFilters
                ? 'Try another month or clear the filters.'
                : prepare
                  ? 'Create a payslip to calculate net pay before recording a salary payment.'
                  : 'Prepared payslips for this session will appear here.'
            }
          />
        )}
        {visible.slice(0, limit).map((row) => {
          const label =
            row.state === 'paid'
              ? 'Paid'
              : row.state === 'pending'
                ? 'Unpaid'
                : row.transfer?.status === 'Review'
                  ? 'Under review'
                  : 'Scheduled'
          return (
            <article className="salary-row" key={row.id} aria-label={row.name + ' ' + monthName(row.month)}>
              <div className="salary-person">
                <Avatar person={row.employee} />
                <div>
                  <b>{row.name}</b>
                  <small>
                    {row.support ? 'Support staff' : 'Teacher'} · {row.teacherId}
                  </small>
                </div>
              </div>
              <div className="salary-period">
                <b>{monthName(row.month)}</b>
                <small>{row.id}</small>
              </div>
              <div className="salary-amount">
                <small>Net pay</small>
                <b>{displayAmount(row.netMinor)}</b>
              </div>
              <div className="salary-state">
                <span
                  className={
                    'staff-badge tone ' +
                    (row.state === 'paid' ? 'mint' : row.state === 'reserved' ? 'blue' : 'yellow')
                  }
                >
                  {label}
                </span>
                {row.paidOn && (
                  <small>{[displayDate(row.paidOn), row.method].filter(Boolean).join(' · ')}</small>
                )}
                {row.reference && <small>Ref. {row.reference}</small>}
                {row.state === 'reserved' && (
                  <small>
                    {row.transfer ? 'Transfer due ' + displayDate(row.transfer.due) : 'Reserved for transfer'}
                  </small>
                )}
              </div>
              <div className="salary-actions">
                {row.state === 'pending' && (
                  <button className="secondary" onClick={() => show(row.id, 'pay')}>
                    <Banknote size={16} />
                    Record payment
                  </button>
                )}
                <button className="text-btn" onClick={() => show(row.id, 'view')}>
                  <ReceiptText size={15} />
                  View payslip
                </button>
              </div>
            </article>
          )
        })}
        {visible.length > limit && (
          <button className="text-btn salary-more" onClick={() => setLimit(limit + 25)}>
            Show more
          </button>
        )}
      </section>
      {dialog &&
        (dialog.view === 'create' ? (
          <PayEditor
            {...{ session, write, close, available }}
            month={createMonth}
            period={{ months, change: setCreateMonth }}
            attendance={monthAttendance(attendance, session.id, createMonth)}
            reset={() => {
              clear()
              setMonth(createMonth)
            }}
          />
        ) : (
          <PayDetails
            key={dialog.view}
            {...{ session, write, close, refresh }}
            salary
            view={dialog.view}
            slip={dialog.slip}
            reset={() => {
              setStatus('')
              setLimit(25)
            }}
            pay={
              !dialog.slip.paidOn && !dialog.slip.paymentReserved && !bySlip.has(dialog.slip.id)
                ? () => setDialog({ view: 'pay', slip: dialog.slip })
                : undefined
            }
          />
        ))}
    </div>
  )
}
