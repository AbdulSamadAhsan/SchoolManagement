import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ChartColumn, Download, Printer } from 'lucide-react'
import { displayAmount, today, totalPaid } from './billing'
import { buildLedger, summarize, type LedgerRow } from './ledger'
import { compare, schoolName, type ManagementProps, type School, type Student } from './model'
import { Empty } from './ui'
import './analytics.css'

export const ratio = (part: number, total: number) =>
  total ? Math.round((part * 10000) / total) / 100 : null
export const percent = (value: number | null) => (value === null ? '—' : value + '%')
const monthLabel = (month: string) =>
  new Date(month + '-01T12:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

type Cell = string | number | null
function csvCell(value: Cell) {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}

function download(name: string, rows: Cell[][]) {
  const data = rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF' + data], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type ReportProps = Pick<ManagementProps, 'school' | 'session'>
export function Report({
  school,
  session,
  title,
  scope,
  controls,
  exportRows,
  empty,
  children,
}: ReportProps & {
  title: string
  scope: string
  controls: ReactNode
  exportRows: () => Cell[][]
  empty: boolean
  children: ReactNode
}) {
  return (
    <>
      <div className="insight-print">
        <img src={school.branding?.logo || '/classwell.svg'} width="38" height="38" alt="" />
        <div>
          <h2>{school.branding?.name || schoolName}</h2>
          <b>
            {title} · {session.name}
          </b>
          <small>{scope}</small>
        </div>
      </div>
      <div className="panel insight-tools">
        {controls}
        <button
          className="secondary"
          disabled={empty}
          onClick={() => download(title.replaceAll(' ', '-').toLowerCase() + '-' + session.id, exportRows())}
        >
          <Download />
          Export CSV
        </button>
        <button className="primary" disabled={empty} onClick={() => window.print()}>
          <Printer />
          Print / Save as PDF
        </button>
      </div>
      {empty ? (
        <section className="panel">
          <Empty title="No matching records" hint="Try a different session or filter." />
        </section>
      ) : (
        children
      )}
    </>
  )
}

export function Summary({ cards }: { cards: [string, string, string][] }) {
  return (
    <section className="insight-metrics" aria-label="Report totals" aria-live="polite">
      {cards.map(([label, value, note]) => (
        <article className="panel" key={label}>
          <b>{label}</b>
          <strong>{value}</strong>
          <small>{note}</small>
        </article>
      ))}
    </section>
  )
}

function Bar({ value, max, text }: { value: number | null; max: number; text: string }) {
  return (
    <div className="insight-bar">
      <span aria-hidden="true">
        <i style={{ width: ((value || 0) / (max || 1)) * 100 + '%' }} />
      </span>
      {text}
    </div>
  )
}

type Point = { month: string; a: number | null; b: number | null }
export function Trend({ points, finance = false }: { points: Point[]; finance?: boolean }) {
  const max = finance ? points.reduce((top, point) => Math.max(top, point.a || 0, point.b || 0), 0) : 100
  const format = (v: number | null) => (finance ? displayAmount(v || 0) : percent(v))
  return (
    <article className={'panel insight-chart' + (finance ? ' insight-amounts' : '')}>
      <h2>Monthly trends</h2>
      <small>Months with recorded {finance ? 'transactions' : 'attendance or marks'}</small>
      {points.length ? (
        <div className="insight-scroll">
          <table aria-label="Monthly trends">
            <thead>
              <tr>
                <th>Month</th>
                <th>{finance ? 'Income' : 'Attendance'}</th>
                <th>{finance ? 'Expenses' : 'Exam score'}</th>
              </tr>
            </thead>
            <tbody>
              {points.map(({ month, a, b }) => (
                <tr key={month}>
                  <td>{monthLabel(month)}</td>
                  <td>
                    <Bar value={a} max={max} text={format(a)} />
                  </td>
                  <td>
                    <Bar value={b} max={max} text={format(b)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No attendance or marks for this group.</p>
      )}
    </article>
  )
}

export function Breakdown({
  title,
  note,
  groups,
  max,
}: {
  title: string
  note: string
  groups: [string, number, string][]
  max?: number
}) {
  const largest = groups.reduce((top, [, value]) => Math.max(top, value), 0)
  return (
    <article className="panel insight-chart">
      <h2>{title}</h2>
      <small>{note}</small>
      <div className="insight-scroll">
        {groups.map(([name, value, text]) => (
          <div className="insight-group" key={name}>
            <b>{name}</b>
            <Bar value={value} max={max ?? largest} text={text} />
          </div>
        ))}
      </div>
    </article>
  )
}

const metrics = () => ({ present: 0, late: 0, absent: 0, excused: 0, earned: 0, possible: 0 })
type Metrics = ReturnType<typeof metrics>
function combine(total: Metrics, part: Metrics) {
  for (const key of Object.keys(total) as (keyof Metrics)[]) total[key] += part[key]
}
const attendance = (m: Metrics) => ratio(m.present + m.late, m.present + m.late + m.absent)
const score = (m: Metrics) => ratio(m.earned, m.possible)

type ReportData = Pick<School, 'classes' | 'attendance' | 'exams' | 'gradingScales' | 'fees'> & {
  students: Pick<Student, 'id' | 'name' | 'classId'>[]
}

export function progress(school: ReportData, sessionId: string, date = today()) {
  const classes = new Map(school.classes.map((c) => [c.id, c.name]))
  const bands = school.gradingScales?.find((s) => s.sessionId === sessionId)?.bands || []
  const people = new Map(
    school.students.map((student) => [
      student.id,
      {
        ...student,
        group: classes.get(student.classId || '') || 'Unassigned',
        months: new Map<string, Metrics>(),
        fees: 0,
        billed: 0,
        paid: 0,
        overdue: 0,
      },
    ]),
  )
  function monthFor(id: string, when: string) {
    const months = people.get(id)!.months
    const key = when.slice(0, 7)
    if (!months.has(key)) months.set(key, metrics())
    return months.get(key)!
  }
  for (const r of school.attendance || []) {
    if (r.sessionId === sessionId && people.has(r.studentId)) monthFor(r.studentId, r.date)[r.status]++
  }
  for (const exam of school.exams || []) {
    if (exam.sessionId !== sessionId) continue
    for (const r of exam.results) {
      if (!people.has(r.studentId)) continue
      // Use hundredths, the same precision as the student's report card.
      const m = monthFor(r.studentId, exam.date)
      m.earned += Math.round(r.marks * 100)
      m.possible += Math.round(exam.totalMarks * 100)
    }
  }
  for (const fee of school.fees || []) {
    if (fee.sessionId !== sessionId) continue
    const p = people.get(fee.studentId)
    if (!p) continue
    const paid = totalPaid(fee)
    p.fees++
    p.billed += fee.amountMinor
    p.paid += paid
    if (fee.dueDate < date) p.overdue += fee.amountMinor - paid
  }
  const rows = [...people.values()]
    .filter((p) => p.months.size || p.fees)
    .sort(compare)
    .map((p) => {
      const total = metrics()
      for (const month of p.months.values()) combine(total, month)
      const result = score(total)
      const grade = result === null ? null : bands.find((b) => result >= b.min)?.grade
      return { ...p, ...total, score: result, rate: attendance(total), grade }
    })
  return { bands, rows }
}

export function summarizeProgress(filtered: ReturnType<typeof progress>['rows']) {
  const total = metrics()
  let paid = 0,
    billed = 0,
    overdue = 0,
    graded = 0
  const months = new Map<string, Metrics>()
  const grades = new Map<string, number>()
  for (const p of filtered) {
    for (const [month, data] of p.months) {
      if (!months.has(month)) months.set(month, metrics())
      combine(months.get(month)!, data)
    }
    combine(total, p)
    billed += p.billed
    paid += p.paid
    overdue += p.overdue
    if (p.grade) {
      grades.set(p.grade, (grades.get(p.grade) || 0) + 1)
      graded++
    }
  }
  const points = [...months.keys()]
    .sort()
    .map((month) => ({ month, a: attendance(months.get(month)!), b: score(months.get(month)!) }))
  return {
    total,
    paid,
    billed,
    overdue,
    graded,
    grades,
    points,
    rate: attendance(total),
    result: score(total),
  }
}

const focusLabels = {
  all: 'All students with records',
  attendance: 'Attendance below 75%',
  marks: 'Exam score below 60%',
  overdue: 'Overdue fees',
}
function Students({ school, session }: ReportProps) {
  const [classId, setClass] = useState('')
  const [focus, setFocus] = useState<keyof typeof focusLabels>('all')
  const date = today()
  const { bands, rows } = useMemo(() => progress(school, session.id, date), [school, session.id, date])
  const filtered = rows.filter((p) => {
    if (classId && (p.classId || 'none') !== classId) return false
    if (focus === 'attendance') return p.rate !== null && p.rate < 75
    if (focus === 'marks') return p.score !== null && p.score < 60
    if (focus === 'overdue') return p.overdue > 0
    return true
  })
  const { total, paid, billed, overdue, graded, grades, points } = summarizeProgress(filtered)
  const classLabel = classId
    ? school.classes.find((c) => c.id === classId)?.name || 'Unassigned'
    : 'All classes'
  return (
    <Report
      school={school}
      session={session}
      title="Student progress"
      empty={!filtered.length}
      scope={classLabel + ' · ' + focusLabels[focus]}
      controls={
        <>
          <select aria-label="Current class" value={classId} onChange={(e) => setClass(e.target.value)}>
            <option value="">All classes</option>
            {[...school.classes].sort(compare).map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
            <option value="none">Unassigned</option>
          </select>
          <select
            aria-label="Student filter"
            value={focus}
            onChange={(e) => setFocus(e.target.value as keyof typeof focusLabels)}
          >
            {Object.entries(focusLabels).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </>
      }
      exportRows={() => [
        [
          'Session',
          'Student ID',
          'Student',
          'Current class',
          'Present',
          'Late',
          'Absent',
          'Excused',
          'Attendance %',
          'Earned',
          'Possible',
          'Exam score %',
          'Grade',
          'Adjusted fees',
          'Paid',
          'Balance',
          'Overdue',
        ],
        ...filtered.map((p) => [
          session.name,
          p.id,
          p.name,
          p.group,
          p.present,
          p.late,
          p.absent,
          p.excused,
          p.rate,
          p.earned / 100,
          p.possible / 100,
          p.score,
          p.grade || null,
          p.billed / 100,
          p.paid / 100,
          (p.billed - p.paid) / 100,
          p.overdue / 100,
        ]),
      ]}
    >
      <Summary
        cards={[
          ['Attendance', percent(attendance(total)), total.absent + ' absent · ' + total.late + ' late'],
          ['Exam score', percent(score(total)), graded + ' of ' + filtered.length + ' graded'],
          [
            'Fees collected',
            percent(ratio(paid, billed)),
            displayAmount(paid) + ' of ' + displayAmount(billed),
          ],
          ['Balance due', displayAmount(billed - paid), displayAmount(overdue) + ' overdue'],
        ]}
      />
      <section className="insight-charts">
        <Trend points={points} />
        <Breakdown
          title="Grade distribution"
          note="Students by overall grade"
          groups={bands.map(({ grade }) => [grade, grades.get(grade) || 0, String(grades.get(grade) || 0)])}
        />
      </section>
      <section className="panel insight-detail">
        <h2>Student progress · {filtered.length}</h2>
        <small>
          Class filters use the current roster. Attendance counts late arrivals and excludes excused days.
          Exam scores divide marks earned by marks possible across graded exams.
        </small>
        <div className="insight-scroll">
          <table aria-label="Student progress">
            <thead>
              <tr>
                <th>Student</th>
                <th>Attendance</th>
                <th>Exam score</th>
                <th>Fees paid</th>
                <th>Balance</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b>
                    <small>
                      {p.id} · {p.group}
                    </small>
                  </td>
                  <td data-label="Attendance">
                    {percent(p.rate)}
                    <small>
                      {p.absent} absent · {p.late} late
                    </small>
                  </td>
                  <td data-label="Exam score">
                    {percent(p.score)}
                    {p.grade && <small>Grade {p.grade}</small>}
                  </td>
                  <td data-label="Fees paid">{p.fees ? displayAmount(p.paid) : '—'}</td>
                  <td data-label="Balance">
                    {p.fees ? displayAmount(p.billed - p.paid) : '—'}
                    {p.overdue > 0 && (
                      <small className="insight-alert">{displayAmount(p.overdue)} overdue</small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </Report>
  )
}

function groupLedger(rows: LedgerRow[], key: (row: LedgerRow) => string) {
  const groups = new Map<string, LedgerRow[]>()
  for (const row of rows) {
    const label = key(row)
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label)!.push(row)
  }
  return [...groups.keys()].sort().map((name) => {
    const entries = groups.get(name)!
    return { name, count: entries.length, ...summarize(entries) }
  })
}

function CashFlow({ school, session }: ReportProps) {
  const [source, setSource] = useState('')
  const [category, setCategory] = useState('')
  const rows = useMemo(() => buildLedger(school, session.id).filter((r) => !r.voided), [school, session.id])
  const scope = rows.filter((r) => !source || r.source === source)
  const filtered = scope.filter((r) => !category || r.category === category)
  const { income, expense, balance } = summarize(filtered)
  const months = groupLedger(filtered, (r) => r.date.slice(0, 7))
  const groups = groupLedger(filtered, (r) => r.category).sort(
    (a, b) => b.income + b.expense - a.income - a.expense,
  )
  const bySource = groupLedger(filtered, (r) => r.source)
  return (
    <Report
      school={school}
      session={session}
      title="Cash flow"
      empty={!filtered.length}
      scope={(source || 'All sources') + ' · ' + (category || 'All categories')}
      controls={
        <>
          <select
            aria-label="Transaction source"
            value={source}
            onChange={(e) => {
              setSource(e.target.value)
              setCategory('')
            }}
          >
            <option value="">All sources</option>
            <option value="Fees">Fee receipts</option>
            <option value="Payroll">Paid salaries</option>
            <option value="Manual">Manual entries</option>
          </select>
          <select
            aria-label="Transaction category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {[...new Set(scope.map((r) => r.category))].sort().map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </>
      }
      exportRows={() => [
        ['Session', 'Source filter', 'Category', 'Transactions', 'Income', 'Expenses', 'Net'],
        ...groups.map((r) => [
          session.name,
          source || 'All',
          r.name,
          r.count,
          r.income / 100,
          r.expense / 100,
          r.balance / 100,
        ]),
      ]}
    >
      <Summary
        cards={[
          ['Income', displayAmount(income), 'Recorded receipts'],
          ['Expenses', displayAmount(expense), 'Paid expenses'],
          [
            'Net balance',
            displayAmount(balance),
            balance < 0 ? 'Deficit' : balance ? 'Surplus' : 'Break-even',
          ],
          ['Net margin', percent(ratio(balance, income)), 'Net balance ÷ income'],
        ]}
      />
      <section className="insight-charts">
        <Trend
          finance
          points={months.map(({ name, income, expense }) => ({ month: name, a: income, b: expense }))}
        />
        <Breakdown
          title="Activity by source"
          note="Number of transactions"
          groups={bySource.map(({ name, count }) => [name, count, String(count)])}
        />
      </section>
      <section className="panel insight-detail">
        <h2>Cash flow by category</h2>
        <small>
          Shows active receipts, paid salaries and manual entries for this session, including payments made
          outside its dates.
        </small>
        <div className="insight-scroll">
          <table aria-label="Cash flow by category">
            <thead>
              <tr>
                <th>Category</th>
                <th>Transactions</th>
                <th>Income</th>
                <th>Expenses</th>
                <th>Net</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.name}>
                  <td>
                    <b>{g.name}</b>
                  </td>
                  <td data-label="Transactions">{g.count}</td>
                  <td data-label="Income">{displayAmount(g.income)}</td>
                  <td data-label="Expenses">{displayAmount(g.expense)}</td>
                  <td data-label="Net" className={g.balance < 0 ? 'insight-alert' : ''}>
                    {displayAmount(g.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </Report>
  )
}

export function Analytics({ school, session }: ManagementProps) {
  const [finance, showFinance] = useState(false)
  const View = finance ? CashFlow : Students
  return (
    <div className="insights">
      <div className="insight-mode" role="group" aria-label="Report type">
        <button aria-pressed={!finance} onClick={() => showFinance(false)}>
          <ChartColumn size={17} />
          Student progress
        </button>
        <button aria-pressed={finance} onClick={() => showFinance(true)}>
          <ArrowLeftRight size={17} />
          Cash flow
        </button>
      </div>
      <View key={session.id} school={school} session={session} />
    </div>
  )
}
