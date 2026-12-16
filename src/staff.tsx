import { useBranding } from './school-brand'
import { useEffect, useState } from 'react'
import {
  Banknote,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Ellipsis,
  History,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  Save,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'
import { colors, defaultDate, RegisterHistory, statuses, Totals } from './attendance'
import { SubmitForm } from './forms'
import { accessible, compare, firstLetter, matches, type ManagementProps, type Teacher } from './model'
import { Avatar, Empty, Modal, Popup } from './ui'
import type { TransferState } from './treasury'
import './fees.css'
import './staff.css'

type Status = (typeof statuses)[number]
type Counts = Record<Status, number>

export interface TeacherAttendanceRecord {
  sessionId: string
  teacherId: string
  date: string
  status: Status
}

export const salaryMethods = {
  cash: 'Cash',
  bank: 'Bank transfer',
  cheque: 'Cheque',
  other: 'Other',
} as const

export interface PayrollRecord {
  paymentMethod?: keyof typeof salaryMethods
  paymentSource?: 'transfer' | 'simulated'
  paymentReserved?: boolean
  id: string
  teacherId: string
  sessionId: string
  month: string
  baseMinor: number
  allowancesMinor: number
  deductionsMinor: number
  netMinor: number
  status: 'paid' | 'pending'
  revision: number
  paidOn: string | null
  paidName: string | null
  reference: string
  attendanceSnapshot: Counts | null
}

function NoTeachers({ open, school }: Pick<ManagementProps, 'open' | 'school'>) {
  if (!accessible(school.user, 'teachers'))
    return (
      <section className="panel">
        <Empty title="No teachers assigned" hint="Ask an administrator to check the teaching roster." />
      </section>
    )
  return (
    <section className="panel">
      <Empty title="No teachers yet" hint="Add a teacher to manage attendance and payroll.">
        <button className="primary" onClick={() => open({ type: 'editor', kind: 'teachers' })}>
          <Plus />
          Add teacher
        </button>
      </Empty>
    </section>
  )
}

function TeacherName({ teacher }: { teacher: Teacher }) {
  return (
    <div className="identity">
      <Avatar person={teacher} />
      <div>
        <b>{teacher.name}</b>
        <small>{teacher.id}</small>
      </div>
    </div>
  )
}

function StaffGroup({
  support,
  change,
  disabled,
}: {
  support: boolean
  change: (support: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="att-tabs staff-roster" role="group" aria-label="Employee group">
      {['Teachers', 'Support staff'].map((name, i) => (
        <button
          disabled={disabled}
          key={name}
          aria-pressed={support === Boolean(i)}
          onClick={() => change(Boolean(i))}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

function SearchTeachers({
  value,
  change,
  support,
}: {
  support: boolean
  value: string
  change: (query: string) => void
}) {
  return (
    <label className="filter-search">
      <Search size={18} />
      <input
        aria-label={support ? 'Search support staff' : 'Search teachers'}
        type="search"
        placeholder={support ? 'Search support staff…' : 'Search teachers…'}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}

export function TeacherAttendance(props: ManagementProps) {
  return <StaffRegister key={props.session.id} {...props} />
}

function StaffRegister({ school, session, open, write, onPendingChange }: ManagementProps) {
  const [date, setDate] = useState(() => defaultDate(session))
  const [history, setHistory] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')
  const [query, setQuery] = useState('')
  const [changes, setChanges] = useState(new Map<string, Status | null>())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const pending = saving || changes.size > 0

  useEffect(() => {
    onPendingChange?.(pending)
    if (!pending) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      onPendingChange?.(false)
    }
  }, [pending, onPendingChange])

  const [supportSelected, selectSupport] = useState(false)
  const support = !!school.supportStaff?.length && (supportSelected || !school.teachers.length)
  const roster: Teacher[] = support
    ? school.supportStaff!.map((s) => ({ ...s, subjectIds: [], email: '' }))
    : school.teachers
  if (!roster.length) return <NoTeachers open={open} school={school} />
  const validDate = date >= session.startDate && date <= session.endDate
  const records = ((support ? school.supportAttendance : school.teacherAttendance) || []).filter(
    (r) => r.sessionId === session.id,
  )
  const saved = new Map(records.filter((r) => r.date === date).map((r) => [r.teacherId, r.status]))
  const teachers = [...roster].sort(compare)
  const visible = teachers.filter((t) => matches(t, query))
  const included = new Set(visible.map((t) => t.id))
  const filteredHistory = records.filter(
    (r) => included.has(r.teacherId) && (!statusFilter || r.status === statusFilter),
  )
  const current = ({ id }: Teacher) => (changes.has(id) ? changes.get(id)! : (saved.get(id) ?? null))
  const marks = teachers.map(current)

  function reset() {
    setChanges(new Map())
    setError('')
  }
  function move(toHistory: boolean, selected = date) {
    if (saving || (pending && !window.confirm('Discard unsaved attendance changes?'))) return
    reset()
    setDate(selected)
    setHistory(toHistory)
    setStatusFilter('')
    setQuery('')
  }
  function mark(people: Teacher[], status: Status | null) {
    const updated = new Map(changes)
    for (const { id } of people) {
      if ((saved.get(id) ?? null) === status) updated.delete(id)
      else updated.set(id, status)
    }
    setError('')
    setChanges(updated)
  }
  async function save() {
    if (!changes.size || !validDate || saving) return
    setSaving(true)
    setError('')
    try {
      const records = [...changes].map(([teacherId, status]) => ({
        teacherId,
        status,
        previous: saved.get(teacherId) ?? null,
      }))
      await write(
        'staffattendance',
        { sessionId: session.id, date, records },
        'POST',
        support ? 'Support attendance saved' : 'Teacher attendance saved',
      )
      reset()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      className="panel attendance staff-register"
      aria-label={support ? 'Support attendance' : 'Teacher attendance'}
    >
      {!!school.supportStaff?.length &&
        (school.teachers.length ? (
          <StaffGroup
            disabled={pending}
            support={support}
            change={(value) => {
              reset()
              setQuery('')
              selectSupport(value)
            }}
          />
        ) : (
          <h2>Support staff</h2>
        ))}
      <div className="att-options">
        <div className="att-tabs" role="group" aria-label="Attendance view">
          <button aria-pressed={!history} disabled={saving} onClick={() => history && move(false)}>
            <ClipboardList size={17} />
            Daily register
          </button>
          <button aria-pressed={history} disabled={saving} onClick={() => !history && move(true)}>
            <History size={17} />
            History
          </button>
        </div>
        {history ? (
          <>
            <SearchTeachers support={support} value={query} change={setQuery} />
            <select
              aria-label="Filter by attendance status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {firstLetter(status)}
                </option>
              ))}
            </select>
          </>
        ) : (
          <input
            aria-label="Attendance date"
            type="date"
            value={date}
            disabled={saving}
            min={session.startDate}
            max={session.endDate}
            onChange={(e) => move(false, e.target.value)}
          />
        )}
      </div>
      {history ? (
        filteredHistory.length || !records.length ? (
          <RegisterHistory records={filteredHistory} reopen={(day) => move(false, day)} />
        ) : (
          <Empty title="No matching attendance">
            <button className="text-btn" onClick={() => move(true)}>
              Clear filters
            </button>
          </Empty>
        )
      ) : !validDate ? (
        <p role="alert" className="error">
          Select a date from {session.startDate} to {session.endDate}.
        </p>
      ) : (
        <>
          <div className="att-overview" aria-live="polite">
            <span>
              <b>
                {marks.filter(Boolean).length} of {teachers.length}
              </b>{' '}
              marked
            </span>
            <Totals marks={marks} />
          </div>
          <div className="att-toolbar">
            <div className="att-actions">
              <SearchTeachers support={support} value={query} change={setQuery} />
              <button
                className="secondary"
                disabled={saving || visible.every((t) => current(t) === 'present')}
                onClick={() => mark(visible, 'present')}
              >
                <CheckCheck />
                {query.trim() ? 'Mark results present' : 'Mark all present'}
              </button>
              <button className="primary" disabled={saving || !changes.size} onClick={save}>
                <Save />
                {saving ? 'Saving…' : 'Save attendance'}
              </button>
            </div>
            {!!changes.size && (
              <div className="att-changes">
                <span>
                  {changes.size} unsaved {changes.size === 1 ? 'change' : 'changes'}
                </span>
                <button className="text-btn" disabled={saving} onClick={reset}>
                  Discard changes
                </button>
              </div>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
          </div>
          {visible.length ? (
            visible.map((teacher) => {
              const active = current(teacher)
              return (
                <div key={teacher.id} className="att-row">
                  <TeacherName teacher={teacher} />
                  <div className="att-marks" role="group" aria-label={'Attendance for ' + teacher.name}>
                    {statuses.map((value) => (
                      <button
                        key={value}
                        className={colors[value]}
                        disabled={saving}
                        aria-pressed={active === value}
                        aria-label={firstLetter(value) + ' for ' + teacher.name}
                        onClick={() => mark([teacher], value)}
                      >
                        {active === value && <Check size={14} />}
                        {firstLetter(value)}
                      </button>
                    ))}
                    <button
                      className="icon-btn"
                      aria-label={'Clear attendance for ' + teacher.name}
                      title="Clear attendance"
                      disabled={!active || saving}
                      onClick={() => mark([teacher], null)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              )
            })
          ) : (
            <Empty title={support ? 'No matching employees' : 'No matching teachers'}>
              <button className="text-btn" onClick={() => setQuery('')}>
                Clear search
              </button>
            </Empty>
          )}
        </>
      )}
    </section>
  )
}

export const monthName = (month: string) =>
  new Date(month + '-01T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
const amount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const display = (minor: number) => amount.format(minor / 100)
export const blankCounts = (): Counts => ({ present: 0, absent: 0, late: 0, excused: 0 })
export type Slip = PayrollRecord & { teacher: Teacher; counts: Counts }
type PayDialog = { view: 'create' } | { view: 'edit' | 'view' | 'pay' | 'delete'; slip: Slip }

export function monthAttendance(records: TeacherAttendanceRecord[], sessionId: string, month: string) {
  const counts = new Map<string, Counts>()
  for (const r of records) {
    if (r.sessionId !== sessionId || r.date.slice(0, 7) !== month) continue
    const row = counts.get(r.teacherId) ?? blankCounts()
    row[r.status]++
    counts.set(r.teacherId, row)
  }
  return counts
}

export function MonthSummary({ slips }: { slips: PayrollRecord[] }) {
  const total = slips.reduce((sum, row) => sum + row.netMinor, 0)
  const paid = slips.reduce((sum, row) => sum + (row.paidOn ? row.netMinor : 0), 0)
  const items = [
    { label: 'Net payroll', icon: ReceiptText, tone: 'lilac', value: total },
    { label: 'Paid', icon: CheckCircle2, tone: 'mint', value: paid },
    { label: 'Pending', icon: Wallet, tone: 'peach', value: total - paid },
  ]
  return (
    <div className="fee-totals">
      {items.map(({ label, icon: Icon, tone, value }) => (
        <div key={label} className="panel">
          <span className={'entry-icon tone ' + tone}>
            <Icon size={20} />
          </span>
          <div>
            <small>{label}</small>
            <strong>{display(value)}</strong>
          </div>
        </div>
      ))}
    </div>
  )
}

export function Payroll(props: ManagementProps) {
  return <MonthlyPayroll key={props.session.id} {...props} />
}

function MonthlyPayroll({ school, session, write, open, navigate, refresh }: ManagementProps) {
  const transfers: TransferState | undefined = school.treasury?.payouts ?? school.extras?.paytools
  const prepare = !school.officeAccess || school.officeAccess.grants.includes('payroll')
  const confirmPayment = !school.officeAccess || school.officeAccess.grants.includes('salaryReview')
  const reserved = new Set(
    (transfers?.items || [])
      .filter((s) => s.status === 'Scheduled' || s.status === 'Review')
      .map((s) => s.slipId),
  )
  for (const row of [...(school.payroll || []), ...(school.supportPayroll || [])])
    if (row.paymentReserved) reserved.add(row.id)
  const [month, setMonth] = useState(() => defaultDate(session).slice(0, 7))
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [dialog, setDialog] = useState<PayDialog | null>(null)
  const [supportSelected, selectSupport] = useState(false)
  const support = !!school.supportStaff?.length && (supportSelected || !school.teachers.length)
  const roster: Teacher[] = support
    ? school.supportStaff!.map((s) => ({ ...s, subjectIds: [], email: '' }))
    : school.teachers
  if (!roster.length) return <NoTeachers open={open} school={school} />

  const start = session.startDate.slice(0, 7)
  const end = session.endDate.slice(0, 7)
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= start && month <= end
  const teachers = [...roster].sort(compare)
  const people = new Map(teachers.map((t) => [t.id, t]))
  const attendance = monthAttendance(
    (support ? school.supportAttendance : school.teacherAttendance) || [],
    session.id,
    month,
  )
  const slips = ((support ? school.supportPayroll : school.payroll) || [])
    .filter((p) => p.sessionId === session.id && p.month === month)
    .map((p) => ({
      ...p,
      teacher: people.get(p.teacherId)!,
      counts: p.attendanceSnapshot ?? attendance.get(p.teacherId) ?? blankCounts(),
    }))
    .sort((a, b) => compare(a.teacher, b.teacher))
  const assigned = new Set(slips.map((p) => p.teacherId))
  const available = teachers.filter((t) => !assigned.has(t.id))
  const visible = slips.filter((p) => (!status || p.status === status) && matches(p.teacher, query))
  function reset() {
    setStatus('')
    setQuery('')
  }
  const close = () => setDialog(null)
  const create = () => setDialog({ view: 'create' })

  return (
    <>
      {!!school.supportStaff?.length &&
        (school.teachers.length ? (
          <StaffGroup
            support={support}
            change={(value) => {
              reset()
              selectSupport(value)
            }}
          />
        ) : (
          <h2>Support staff</h2>
        ))}
      <div className="staff-month">
        <label>
          Pay month
          <input
            aria-label="Pay month"
            type="month"
            min={start}
            max={end}
            value={month}
            onChange={(e) => {
              setMonth(e.target.value)
              reset()
            }}
          />
        </label>
        {validMonth && (
          <span>
            {slips.length} of {teachers.length} payslips created
          </span>
        )}
        {accessible(school.user, 'salaries') && (
          <button className="secondary" onClick={() => navigate('salaries')}>
            Salary payments
          </button>
        )}
        {transfers && (
          <button
            className="secondary"
            onClick={() => navigate(school.treasury?.payouts ? 'payouts' : 'paytools')}
          >
            Payroll transfers
          </button>
        )}
        {prepare && (
          <button className="primary" disabled={!validMonth || !available.length} onClick={create}>
            <Plus />
            Create payslip
          </button>
        )}
      </div>
      {!validMonth ? (
        <p role="alert" className="error">
          Select a pay month from {monthName(start)} to {monthName(end)}.
        </p>
      ) : (
        <>
          <MonthSummary slips={slips} />
          <section className="panel staff-payroll" aria-label="Payslips">
            <div className="staff-filters">
              <h2>{monthName(month)}</h2>
              <SearchTeachers support={support} value={query} change={setQuery} />
              <select
                aria-label="Filter by payment status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="pending">Pending</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            {!slips.length ? (
              <Empty
                title="No payslips yet"
                hint={
                  prepare
                    ? 'Create a payslip to start this month’s payroll.'
                    : 'No payroll entries are available for this month.'
                }
              />
            ) : !visible.length ? (
              <Empty title="No matching payslips">
                <button className="text-btn" onClick={reset}>
                  Clear filters
                </button>
              </Empty>
            ) : (
              <>
                <div className="staff-pay-row staff-columns" aria-hidden="true">
                  <span>{support ? 'Employee' : 'Teacher'}</span>
                  <span>Attendance</span>
                  <span>Net pay</span>
                  <span>Status</span>
                </div>
                {visible.map((slip) => (
                  <div className="staff-pay-row" key={slip.id}>
                    <button
                      className="staff-link"
                      aria-label={'View payslip for ' + slip.teacher.name}
                      onClick={() => setDialog({ view: 'view', slip })}
                    >
                      <TeacherName teacher={slip.teacher} />
                    </button>
                    <div className="staff-days">
                      <span>
                        {slip.counts.present} present · {slip.counts.late} late
                      </span>
                      <small>
                        {slip.counts.absent} absent · {slip.counts.excused} excused
                      </small>
                    </div>
                    <b className="staff-pay-value">{display(slip.netMinor)}</b>
                    <span className={'staff-badge tone ' + (slip.paidOn ? 'mint' : 'yellow')}>
                      {reserved.has(slip.id) ? 'Reserved' : firstLetter(slip.status)}
                    </span>
                    <Popup label={'Actions for ' + slip.teacher.name} trigger={<Ellipsis size={20} />}>
                      <button onClick={() => setDialog({ view: 'view', slip })}>
                        <ReceiptText />
                        View payslip
                      </button>
                      {!slip.paidOn && !reserved.has(slip.id) && (
                        <>
                          {confirmPayment && (
                            <button onClick={() => setDialog({ view: 'pay', slip })}>
                              <Banknote />
                              Mark paid
                            </button>
                          )}
                          {prepare && (
                            <>
                              <button onClick={() => setDialog({ view: 'edit', slip })}>
                                <Pencil />
                                Edit payslip
                              </button>
                              <button className="danger" onClick={() => setDialog({ view: 'delete', slip })}>
                                <Trash2 />
                                Delete payslip
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </Popup>
                  </div>
                ))}
              </>
            )}
          </section>
        </>
      )}
      {dialog &&
        (dialog.view === 'create' || dialog.view === 'edit' ? (
          <PayEditor
            {...{ session, month, available, attendance, write, close, reset }}
            slip={dialog.view === 'edit' ? dialog.slip : undefined}
          />
        ) : (
          <PayDetails
            key={dialog.view}
            {...{ session, write, close, reset, refresh }}
            view={dialog.view}
            slip={dialog.slip}
            pay={
              !confirmPayment || reserved.has(dialog.slip.id)
                ? undefined
                : () => setDialog({ view: 'pay', slip: dialog.slip })
            }
          />
        ))}
    </>
  )
}

function Days({ counts, paid = false }: { counts: Counts; paid?: boolean }) {
  return (
    <div className="staff-counts">
      <small>{paid ? 'Attendance at payment' : 'Recorded attendance'}</small>
      <div className="att-totals">
        {statuses.map((status) => (
          <span className={'tone ' + colors[status]} key={status}>
            {firstLetter(status)} <b>{counts[status]}</b>
          </span>
        ))}
      </div>
    </div>
  )
}

function minor(value: string) {
  if (!value) return 0
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(value)) return NaN
  const [whole, fraction = ''] = value.split('.')
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return result <= 99999999999 ? result : NaN
}

type DialogProps = Pick<ManagementProps, 'session' | 'write'> & { close: () => void; reset: () => void }

export function PayEditor({
  session,
  write,
  close,
  reset,
  month,
  available,
  attendance,
  slip,
  period,
}: DialogProps & {
  period?: { months: string[]; change: (month: string) => void }
  month: string
  available: Teacher[]
  attendance: Map<string, Counts>
  slip?: Slip
}) {
  const [teacherId, setTeacherId] = useState(slip?.teacherId ?? '')
  const employeeLabel = period
    ? 'Employee'
    : available[0]?.id.startsWith('APL-')
      ? 'Support employee'
      : 'Teacher'
  const [base, setBase] = useState(slip ? (slip.baseMinor / 100).toFixed(2) : '')
  const [allowances, setAllowances] = useState(
    slip?.allowancesMinor ? (slip.allowancesMinor / 100).toFixed(2) : '',
  )
  const [deductions, setDeductions] = useState(
    slip?.deductionsMinor ? (slip.deductionsMinor / 100).toFixed(2) : '',
  )
  const values = {
    baseMinor: minor(base),
    allowancesMinor: minor(allowances),
    deductionsMinor: minor(deductions),
  }
  const net = values.baseMinor + values.allowancesMinor - values.deductionsMinor
  async function submit() {
    if (!Number.isFinite(net))
      throw new Error('Enter amounts up to 999,999,999.99 with at most two decimal places.')
    if (values.baseMinor <= 0) throw new Error('Base salary must be greater than zero.')
    if (net < 0) throw new Error('Deductions cannot exceed total earnings.')
    const data = { sessionId: session.id, ...values }
    if (slip)
      await write('payroll/' + slip.id, { ...data, revision: slip.revision }, 'PATCH', 'Payslip updated')
    else await write('payroll', { ...data, teacherId, month }, 'POST', 'Payslip created')
    reset()
    close()
  }
  return (
    <Modal title={slip ? 'Edit payslip' : 'Create payslip'} close={close}>
      <SubmitForm
        submit={slip ? 'Save changes' : 'Create payslip'}
        disabled={!slip && !available.length}
        onSave={submit}
        close={close}
      >
        {period ? (
          <label>
            Pay month
            <select
              aria-label="Pay month"
              value={month}
              onChange={(e) => {
                setTeacherId('')
                period.change(e.target.value)
              }}
            >
              {period.months.map((m) => (
                <option value={m} key={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="staff-period">
            {monthName(month)} · {session.name}
          </div>
        )}
        {slip ? (
          <TeacherName teacher={slip.teacher} />
        ) : (
          <label>
            {employeeLabel}
            <select
              aria-label={employeeLabel}
              value={teacherId}
              required
              onChange={(e) => setTeacherId(e.target.value)}
              data-focus
            >
              <option value="">
                {!available.length
                  ? 'All employees have a payslip for this month'
                  : employeeLabel === 'Teacher'
                    ? 'Select a teacher'
                    : 'Select employee'}
              </option>
              {available.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {teacherId && <Days counts={attendance.get(teacherId) ?? blankCounts()} />}
        <label>
          Base salary
          <input
            inputMode="decimal"
            required
            placeholder="0.00"
            value={base}
            onChange={(e) => setBase(e.target.value)}
          />
        </label>
        <div className="staff-pair">
          <label>
            Allowances
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={allowances}
              onChange={(e) => setAllowances(e.target.value)}
            />
          </label>
          <label>
            Deductions
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={deductions}
              onChange={(e) => setDeductions(e.target.value)}
            />
          </label>
        </div>
        <div>
          <div className="staff-total" aria-live="polite">
            Net pay <strong>{Number.isFinite(net) ? display(net) : '—'}</strong>
          </div>
          <small>Enter any attendance deductions manually.</small>
        </div>
      </SubmitForm>
    </Modal>
  )
}

function today() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export function PayDetails({
  session,
  write,
  close,
  reset,
  slip,
  view,
  pay,
  salary = false,
  refresh,
}: DialogProps & {
  refresh?: () => Promise<void>
  slip: Slip
  view: 'view' | 'pay' | 'delete'
  pay?: () => void
  salary?: boolean
}) {
  const [method, setMethod] = useState('')
  const [stale, setStale] = useState(false)
  const needsReference = method === 'bank' || method === 'cheque'
  const todayUTC = new Date().toISOString().slice(0, 10)
  const data = { sessionId: session.id, revision: slip.revision }
  const path = 'payroll/' + slip.id
  const month = monthName(slip.month)
  if (view === 'delete')
    return (
      <Modal title="Delete payslip" close={close}>
        <SubmitForm
          submit="Delete payslip"
          danger
          close={close}
          onSave={async () => {
            await write(path, data, 'DELETE', 'Payslip deleted')
            close()
          }}
        >
          <p>
            Delete the pending payslip for <b>{slip.teacher.name}</b> for {month} with net pay of{' '}
            <b>{display(slip.netMinor)}</b>? This cannot be undone.
          </p>
        </SubmitForm>
      </Modal>
    )
  if (view === 'pay')
    return (
      <Modal title={salary ? 'Record salary payment' : 'Mark paid'} close={close}>
        <SubmitForm
          submit={salary ? 'Record payment' : 'Mark paid'}
          close={close}
          disabled={stale}
          onSave={async (form) => {
            try {
              await write(
                path,
                {
                  ...data,
                  status: 'paid',
                  paidOn: form.get('paidOn'),
                  reference: form.get('reference'),
                  ...(method && { paymentMethod: method }),
                },
                'PATCH',
                'Payment recorded',
              )
            } catch (err) {
              const code = (err as { status?: number }).status
              if (refresh && (code === 409 || code === 404)) {
                setStale(true)
                await refresh()
              }
              throw err
            }
            reset()
            close()
          }}
        >
          <TeacherName teacher={slip.teacher} />
          <div className="staff-total">
            {month}
            <strong>{display(slip.netMinor)}</strong>
          </div>
          <Days counts={slip.counts} />
          <label>
            Payment date
            <input
              type="date"
              name="paidOn"
              required
              max={salary || method ? todayUTC : undefined}
              defaultValue={salary ? todayUTC : today()}
            />
          </label>
          <label>
            Payment method
            <select
              aria-label="Payment method"
              required={salary}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="">{salary ? 'Choose a payment method' : 'Not specified'}</option>
              {Object.entries(salaryMethods).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Payment reference
            <input
              name="reference"
              required={needsReference}
              maxLength={120}
              placeholder={
                method === 'bank' ? 'Transaction ID' : method === 'cheque' ? 'Cheque number' : 'Optional'
              }
            />
          </label>
          {stale && <p className="hint">Close this window to review the latest payroll records.</p>}
          <p className="staff-confirm">
            Confirm only after paying the employee. This records the payment and locks the payslip. No money
            will be sent.
          </p>
        </SubmitForm>
      </Modal>
    )
  return <Payslip session={session} slip={slip} close={close} pay={pay} salary={salary} />
}

export function salaryMethodLabel(slip: Pick<PayrollRecord, 'paymentMethod' | 'paymentSource'>) {
  if (slip.paymentMethod) return salaryMethods[slip.paymentMethod]
  if (slip.paymentSource === 'transfer') return 'Payroll transfer'
  if (slip.paymentSource === 'simulated') return 'Simulated transfer'
  return ''
}

export function Payslip({
  session,
  slip,
  close,
  pay,
  salary,
  download,
}: Pick<DialogProps, 'session' | 'close'> & {
  download?: React.ReactNode
  slip: Omit<PayrollRecord, 'revision'> & { teacher: { name: string }; counts: Counts }
  pay?: () => void
  salary?: boolean
}) {
  const { name: schoolName, logo } = useBranding()
  const month = monthName(slip.month)
  return (
    <Modal title="Payslip" close={close}>
      <article className="form-body staff-slip">
        {logo && <img src={logo} width="44" alt="" />}
        <div>
          <small>
            {schoolName} · {session.name}
          </small>
          <h2>{month} payslip</h2>
          <small>{slip.id}</small>
        </div>
        <div className="staff-line">
          <b>
            {slip.paidName || slip.teacher.name} · {slip.teacherId}
          </b>
          <span className={'staff-badge tone ' + (slip.paidOn ? 'mint' : 'yellow')}>
            {firstLetter(slip.status)}
          </span>
        </div>
        <Days counts={slip.counts} paid={!!slip.paidOn} />
        <dl>
          <div className="staff-line">
            <dt>Base salary</dt>
            <dd>{display(slip.baseMinor)}</dd>
          </div>
          <div className="staff-line">
            <dt>Allowances</dt>
            <dd>{display(slip.allowancesMinor)}</dd>
          </div>
          <div className="staff-line">
            <dt>Deductions</dt>
            <dd>{display(slip.deductionsMinor)}</dd>
          </div>
          <div className="staff-total">
            <dt>Net pay</dt>
            <dd>{display(slip.netMinor)}</dd>
          </div>
        </dl>
        {slip.paidOn && (
          <div>
            <b>Paid on {slip.paidOn}</b>
            {salaryMethodLabel(slip) && <small>Payment method · {salaryMethodLabel(slip)}</small>}
            {slip.reference && <small>Reference · {slip.reference}</small>}
          </div>
        )}
      </article>
      <div className="modal-actions">
        <button className="secondary" onClick={() => window.print()}>
          <Printer />
          Print payslip
        </button>
        {download}
        {pay && !slip.paidOn && (
          <button className="primary" onClick={pay}>
            <Banknote />
            {salary ? 'Record payment' : 'Mark paid'}
          </button>
        )}
      </div>
    </Modal>
  )
}
