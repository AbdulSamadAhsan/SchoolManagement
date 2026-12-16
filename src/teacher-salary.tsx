import { useState } from 'react'
import { Banknote, CalendarRange, CheckCircle2, Clock3, Download, ReceiptText } from 'lucide-react'
import { displayAmount, displayDate } from './billing'
import { type AcademicSession, type Actions, firstLetter, type School } from './model'
import { blankCounts, monthName, Payslip, type PayrollRecord, salaryMethodLabel } from './staff'
import { useBranding } from './school-brand'
import { Empty } from './ui'
import './teacher-salary.css'

type PersonalSlip = Omit<PayrollRecord, 'revision'>
export type SalarySlip = PersonalSlip & {
  teacher: { name: string }
  counts: NonNullable<PersonalSlip['attendanceSnapshot']>
}

function DownloadSlip({
  slip,
  session,
  preview = false,
}: {
  slip: SalarySlip
  session: AcademicSession
  preview?: boolean
}) {
  const brand = useBranding()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const label = 'Download salary slip'
  async function download() {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      const { makeSalaryPdf } = await import('./salary-slip-pdf')
      const blob = await makeSalaryPdf(slip, session, brand)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'Salary-slip-' + slip.month + '-' + slip.id + '.pdf'
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ts-download">
      <button
        type="button"
        className={preview ? 'primary' : 'secondary'}
        disabled={busy}
        aria-busy={busy}
        aria-label={preview ? label : label + ' for ' + monthName(slip.month)}
        onClick={download}
      >
        <Download size={16} />
        {busy ? 'Preparing PDF…' : preview ? label : 'Download PDF'}
      </button>
      {error && <small role="alert">Couldn’t create the PDF. Try again or use Print payslip.</small>}
    </div>
  )
}

export function TeacherSlips({
  school,
  slips,
  compact = false,
}: {
  school: School
  slips: PersonalSlip[]
  compact?: boolean
}) {
  const [view, select] = useState('')
  const data = school.myStaff
  if (!data || school.user.role !== 'teacher') return null
  const sessions = new Map(data.sessions.map((s) => [s.id, s]))
  const counts = new Map<string, SalarySlip['counts']>()
  for (const mark of data.attendance) {
    const key = mark.sessionId + '/' + mark.date.slice(0, 7)
    const current = counts.get(key) ?? blankCounts()
    current[mark.status]++
    counts.set(key, current)
  }
  const rows = slips.flatMap((p) => {
    const session = sessions.get(p.sessionId)
    if (!session || p.teacherId !== school.user.id) return []
    const slip: SalarySlip = {
      ...p,
      teacher: { name: p.paidName || school.user.name },
      counts: p.attendanceSnapshot ?? counts.get(p.sessionId + '/' + p.month) ?? blankCounts(),
    }
    return [{ session, slip }]
  })
  const selected = rows.find((item) => item.slip.id === view)
  return (
    <>
      <div className={'ts-list' + (compact ? ' ts-compact' : '')}>
        {rows.map(({ session, slip }) => {
          const method = salaryMethodLabel(slip)
          return (
            <article
              key={slip.id}
              className="ts-item"
              aria-label={monthName(slip.month) + ' · ' + session.name}
            >
              <div className="ts-month">
                {!compact && (
                  <span className="entry-icon tone mint">
                    <ReceiptText size={19} />
                  </span>
                )}
                <div>
                  <b>{monthName(slip.month)}</b>
                  <small>
                    {compact ? '' : session.name + ' · '}
                    {slip.id}
                  </small>
                </div>
              </div>
              <div className="ts-pay">
                <small>Net pay</small>
                <b>{displayAmount(slip.netMinor)}</b>
              </div>
              <div className="ts-status">
                <span className={'staff-badge tone ' + (slip.paidOn ? 'mint' : 'yellow')}>
                  {firstLetter(slip.status)}
                </span>
                {slip.paidOn && (
                  <small>{[displayDate(slip.paidOn), method].filter(Boolean).join(' · ')}</small>
                )}
                {slip.paidOn && slip.reference && <small>Ref. {slip.reference}</small>}
              </div>
              <div className="ts-row-actions">
                <button
                  className="text-btn"
                  aria-label={'View payslip for ' + monthName(slip.month)}
                  onClick={() => select(slip.id)}
                >
                  View payslip
                </button>
                <DownloadSlip slip={slip} session={session} />
              </div>
            </article>
          )
        })}
      </div>
      {selected && (
        <Payslip {...selected} close={() => select('')} download={<DownloadSlip {...selected} preview />} />
      )}
    </>
  )
}

export default function TeacherSalary({ school }: Actions) {
  const [sessionId, chooseSession] = useState('')
  const [status, chooseStatus] = useState('')
  const data = school.myStaff
  if (school.user.role !== 'teacher' || !data) return null
  const slips = data.slips.filter(
    (s) => s.teacherId === school.user.id && (!sessionId || s.sessionId === sessionId),
  )
  const paid = slips.filter((s) => s.paidOn)
  const total = (items: PersonalSlip[]) => items.reduce((sum, s) => sum + s.netMinor, 0)
  const visible = slips
    .filter((s) => !status || s.status === status)
    .sort(
      (a, b) =>
        (b.paidOn || b.month + '-01').localeCompare(a.paidOn || a.month + '-01') ||
        b.month.localeCompare(a.month),
    )
  const summary = [
    { title: 'Total paid', value: displayAmount(total(paid)), icon: CheckCircle2, tone: 'mint' },
    { title: 'Pending pay', value: displayAmount(total(slips) - total(paid)), icon: Clock3, tone: 'yellow' },
    { title: 'Payslips', value: String(slips.length), icon: Banknote, tone: 'blue' },
  ]
  return (
    <div className="ts-history">
      <div className="page-head management-heading portal-heading">
        <div>
          <h1>Salary payment history</h1>
          <p className="date">Review your payments and download a PDF for each pay month.</p>
        </div>
        <label className="year-picker">
          <CalendarRange size={17} />
          <select
            aria-label="Academic session"
            value={sessionId}
            onChange={(e) => chooseSession(e.target.value)}
          >
            <option value="">All sessions</option>
            {data.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.active ? ' · Active' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="fee-totals" role="group" aria-label="Selected session totals">
        {summary.map(({ title, value, tone, icon: Icon }) => (
          <div key={title} className="panel">
            <span className={'entry-icon tone ' + tone}>
              <Icon size={20} />
            </span>
            <div>
              <small>{title}</small>
              <strong>{value}</strong>
            </div>
          </div>
        ))}
      </div>
      <section className="panel ts-panel">
        <div className="panel-head">
          <h2>
            My payslips <span>({visible.length})</span>
          </h2>
          <select aria-label="Payment status" value={status} onChange={(e) => chooseStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
          </select>
        </div>
        {visible.length ? (
          <TeacherSlips school={school} slips={visible} />
        ) : data.slips.length ? (
          <Empty title="No matching payslips" hint="Try another session or payment status.">
            <button
              className="secondary"
              onClick={() => {
                chooseSession('')
                chooseStatus('')
              }}
            >
              Clear filters
            </button>
          </Empty>
        ) : (
          <Empty
            title="No payslips yet"
            hint="Your payslips will appear here when the school prepares payroll."
          />
        )}
      </section>
    </div>
  )
}
