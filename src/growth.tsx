import { useEffect, useState } from 'react'
import {
  BookOpen,
  ChartNoAxesCombined,
  GraduationCap,
  CalendarClock,
  BusFront,
  NotebookPen,
  FileCheck,
  RefreshCw,
} from 'lucide-react'
import { request, type Actions } from './model'
import { displayAmount as amount } from './billing'
import { SubmitForm } from './forms'
type Props = Actions & { page: string; data: any }
type Loan = { id: string; name: string; borrower: string; dueDate: string; queued: number; renewals: number }
type Renewal = {
  id: number
  loanId: string
  name: string
  borrower: string
  decision: string
  requested: string
  newDue: string
  note: string
}
function Renewals({ write, data }: Props) {
  const { manager, rows, history }: { manager: boolean; rows: Loan[]; history: Renewal[] } = data
  const [term, search] = useState('')
  const match = (x: Loan | Renewal) => (x.name + ' ' + x.borrower).toLowerCase().includes(term.toLowerCase())
  const save = async (id: number | string, action: string, more = {}) =>
    write('extensions', { page: 'renewals', action, id, ...more }, 'POST', 'Renewal updated')
  return (
    <div className="cw-growth">
      <h1>Library renewals</h1>
      <section className="panel gr-panel">
        <h2>
          <BookOpen />
          {manager ? 'Requests for review' : 'Books on loan'}
        </h2>
        <p>
          Each approved renewal adds 14 days. Up to two extensions are available unless someone else is
          waiting.
        </p>
        <input
          type="search"
          placeholder="Find a book or borrower"
          aria-label="Find a book or borrower"
          value={term}
          onChange={(e) => search(e.target.value)}
        />
        {!(manager ? history.some((x) => !x.decision && match(x)) : rows.some(match)) && (
          <p>{manager ? 'No pending requests found.' : 'No matching loans.'}</p>
        )}
        {rows.filter(match).map((l) => {
          const pending = history.find((r) => r.loanId === l.id && !r.decision)
          if (manager && !pending) return null
          const unavailable = l.queued
            ? 'Another student is waiting'
            : l.renewals >= 2
              ? 'Renewal limit reached'
              : ''
          return (
            <div key={l.id} className="gr-block">
              <strong>
                {l.name} · {l.borrower}
              </strong>
              <small>
                Due {l.dueDate} · {l.renewals} of 2 renewals used
              </small>
              {unavailable && <p>{unavailable}</p>}
              {manager && pending ? (
                <SubmitForm
                  submit="Record decision"
                  onSave={(f) => save(pending.id, String(f.get('decision')), { note: f.get('note') })}
                >
                  <div className="gr-columns">
                    <label>
                      Decision
                      <select name="decision" required defaultValue="">
                        <option disabled value="">
                          Choose
                        </option>
                        {!unavailable && <option value="approve">Approve</option>}
                        <option value="decline">Decline</option>
                      </select>
                    </label>
                    <label>
                      Reason if declining
                      <input name="note" maxLength={180} />
                    </label>
                  </div>
                </SubmitForm>
              ) : pending ? (
                <span className="gr-tag">In review</span>
              ) : (
                !unavailable && (
                  <SubmitForm
                    submit="Request renewal"
                    onSave={() => save(l.id, 'request', { dueDate: l.dueDate })}
                  >
                    {null}
                  </SubmitForm>
                )
              )}
            </div>
          )
        })}
      </section>
      <section className="panel gr-panel">
        <h2>Renewal history</h2>
        {!history.some((x) => x.decision && match(x)) && <p>Decisions will appear here.</p>}
        {history
          .filter((x) => x.decision && match(x))
          .map((x) => (
            <div key={x.id} className="gr-block">
              <strong>
                {x.name} · {x.decision}
              </strong>
              <small>
                {x.borrower} · Requested {x.requested.slice(0, 10)} · {x.newDue ? 'Due ' + x.newDue : x.note}
              </small>
            </div>
          ))}
      </section>
    </div>
  )
}

function localDraft(grade: boolean, source: string, criteria: string) {
  if (grade) {
    const keys = Array.from(
      new Set(
        criteria
          .split(/[,،;\n]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    )
    if (!keys.length) throw new Error('Enter at least one expected concept.')
    const present = keys.filter((k) => source.toLowerCase().includes(k.toLowerCase()))
    const missing = keys.filter((k) => !present.includes(k))
    return (
      'Suggested coverage score ' +
      Math.round((100 * present.length) / keys.length) +
      '/100\n' +
      (present.length ? 'Your work mentions ' + present.join(', ') + '. ' : '') +
      (missing.length
        ? 'Explain ' + missing.join(', ') + ' and include examples.'
        : 'Develop your answer with one original example.') +
      '\n\nReview the reasoning and accuracy. This local estimate only checks for exact concepts.'
    )
  }
  const lines = source
    .split(/[.!?۔\n]+/u)
    .map((x) => x.trim())
    .filter((x) => x.length >= 20 && x.length <= 450)
  const used = new Set<string>()
  const tasks = []
  for (const line of lines) {
    const word = (line.match(/[\p{L}\p{M}]{4,}/gu) || [])
      .sort((a, b) => b.length - a.length)
      .find((s) => !used.has(s.toLowerCase()))
    if (!word) continue
    used.add(word.toLowerCase())
    tasks.push({ question: line.replaceAll(word, '________') + '.', answer: word })
    if (tasks.length >= 5) break
  }
  if (!tasks.length)
    throw new Error('Use a passage with at least one complete sentence of 20–450 characters.')
  return (
    'Fill in the missing words\n' +
    tasks.map((x, i) => i + 1 + '. ' + x.question).join('\n') +
    '\n\nAnswer key\n' +
    tasks.map((x, i) => i + 1 + '. ' + x.answer).join('\n')
  )
}
function Drafts({ school, grade, navigate }: Pick<Actions, 'school' | 'navigate'> & { grade: boolean }) {
  const [criteria, guide] = useState(grade ? '' : 'Write five questions in increasing difficulty.')
  const [source, excerpt] = useState('')
  const [draft, set] = useState('')
  const [consent, approve] = useState(false)
  const [busy, wait] = useState(false)
  const [message, note] = useState('')
  const [error, warn] = useState('')
  const [selected, choose] = useState('')
  const replace = (value: string) => {
    excerpt(value.slice(0, 10000))
    approve(false)
    set('')
    note('')
    warn('')
  }
  async function load(file?: File) {
    if (!file) return
    wait(true)
    replace('')
    choose('')
    try {
      if (file.size > 10 * 1024 * 1024 || !/(\.txt|\.pdf|\.docx)$/i.test(file.name)) throw new Error()
      const { extractBytes } = await import('./studio-text')
      const result = await extractBytes(file.name, new Uint8Array(await file.arrayBuffer()))
      if (!result) throw new Error()
      replace(result)
      if (result.length > 10000)
        note('Loaded the first 10,000 characters. Select a shorter excerpt before continuing.')
    } catch {
      warn('Use a text-based PDF, DOCX or TXT up to 10 MB. You can also paste the excerpt.')
    } finally {
      wait(false)
    }
  }
  async function generate(online: boolean) {
    wait(true)
    warn('')
    note('')
    set('')
    try {
      if (online) {
        const r = await request<{ answer?: string; notice?: string }>(
          'insights',
          { action: grade ? 'evaluate' : 'questions', source, criteria, consent },
          'POST',
        )
        if (!r.answer) throw new Error(r.notice || 'Unable to generate a draft.')
        set(r.answer)
      } else set(localDraft(grade, source, criteria))
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const valid = !!source.trim() && !!criteria.trim() && !busy
  return (
    <section className="panel gr-panel">
      <h2>
        {grade ? <FileCheck /> : <NotebookPen />}
        {grade ? 'Assignment evaluation' : 'Textbook questions'}
      </h2>
      <p>
        {grade
          ? 'Review the work against your criteria. Edit the suggestion before entering feedback in Homework & assignments.'
          : 'Extract text from a file on this device, then select a passage. Local drafts create fill-in-the-blank questions with an answer key.'}
      </p>
      {grade && (
        <label>
          Student work
          <select
            disabled={busy}
            value={selected}
            onChange={(e) => {
              choose(e.target.value)
              replace(school.submissions?.find((x) => x.id === e.target.value)?.details || '')
            }}
          >
            <option value="">Paste work or upload a file</option>
            {school.submissions?.map((s) => (
              <option key={s.id} value={s.id}>
                {school.coursework?.find((w) => w.id === s.courseworkId)?.title} · {s.studentName}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {grade ? 'Work file' : 'Upload textbook'}
        <input
          disabled={busy}
          type="file"
          accept=".txt,.pdf,.docx"
          onChange={(e) => load(e.target.files?.[0])}
        />
      </label>
      <label>
        {grade ? 'Anonymized answer' : 'Textbook excerpt'}
        <textarea
          rows={6}
          maxLength={10000}
          disabled={busy}
          value={source}
          onChange={(e) => replace(e.target.value)}
        />
      </label>
      <label>
        {grade ? 'Expected concepts, separated by commas' : 'Instructions for Gemini'}
        <textarea
          rows={2}
          maxLength={600}
          disabled={busy}
          value={criteria}
          onChange={(e) => {
            guide(e.target.value)
            approve(false)
            set('')
          }}
        />
      </label>
      {school.assistant?.enabled && (
        <label>
          <input type="checkbox" checked={consent} onChange={(e) => approve(e.target.checked)} />I removed
          personal details and have permission to send this excerpt and instructions to Google.
        </label>
      )}
      <div className="gr-tabs">
        <button className="secondary" disabled={!valid} onClick={() => generate(false)}>
          Create local draft
        </button>
        {school.assistant?.enabled && (
          <button className="primary" disabled={!valid || !consent} onClick={() => generate(true)}>
            Draft with Gemini
          </button>
        )}
      </div>
      {busy && <p role="status">Preparing…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {!!draft && (
        <>
          <label>
            Draft for teacher review
            <textarea rows={9} value={draft} onChange={(e) => set(e.target.value)} />
          </label>
          <p>Check accuracy and fairness. Nothing has been published or graded.</p>
          <div className="gr-tabs">
            <button
              className="secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(draft)
                  note('Draft copied')
                } catch {
                  warn('Select the text and copy it manually.')
                }
              }}
            >
              Copy draft
            </button>
            <button className="primary" onClick={() => navigate(grade ? 'homework' : 'questions')}>
              {grade ? 'Open assignments' : 'Open question bank'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
type Learner = {
  id: string
  name: string
  className: string
  average: number | null
  absent: number
  marked: number
  reasons: string[]
  topics: { subject: string; exam: string; score: number }[]
}
function Learning({ report }: { report: { rows: Learner[]; family: boolean; count: number } }) {
  return (
    <>
      <h2>
        <GraduationCap />
        {report.family ? 'Personal study suggestions' : 'Attendance & student support'}
      </h2>
      <p>
        {report.family
          ? 'Start with the lowest published results this session.'
          : 'Review attendance and learning signals for ' +
            report.count +
            ' students. Use these to offer help. They cannot establish why a student is absent or predict who will leave school.'}
      </p>
      {!report.family && (
        <details>
          <summary>How students are selected</summary>
          <p>
            Three consecutive absences, two or more absences in the latest ten marked days, a rise of at least
            20 percentage points versus the previous 5–10 days, or a mean below 50% across two or more
            published results. Excused days are excluded. Teachers see only their linked subjects and classes.
          </p>
        </details>
      )}
      {!report.rows.length && (
        <p>{report.family ? 'No student is linked yet.' : 'No current signals for follow-up.'}</p>
      )}
      {report.rows.map((s) => (
        <div key={s.id} className="gr-block">
          <strong>
            {s.name} · {s.className || 'Unassigned'}
          </strong>
          <small>
            {s.marked ? s.absent + ' absences in ' + s.marked + ' marked days' : 'Awaiting attendance'} ·{' '}
            {s.average != null ? 'Average ' + s.average + '%' : 'Awaiting results'}
          </small>
          {s.reasons.length > 0 && <span className="gr-tag">{s.reasons.join(' · ')}</span>}
          {!report.family && (
            <p>
              {s.absent >= 2
                ? 'Arrange a private check-in about missed lessons and agree on a return plan.'
                : 'Review the work together and agree on a short practice goal.'}
            </p>
          )}
          {s.topics.map((t) => (
            <p key={t.subject}>
              <b>
                {t.subject} · {t.exam} ({t.score}%)
              </b>{' '}
              —{' '}
              {t.score < 50
                ? 'Review the lesson notes, then redo two missed questions with a worked example.'
                : t.score < 75
                  ? 'Try three similar questions without notes. Check the answers and revisit mistakes tomorrow.'
                  : 'Explain the main ideas aloud, then try a harder problem next week.'}
            </p>
          ))}
        </div>
      ))}
    </>
  )
}
type Month = { month: string; income: number; expense: number }
function Forecast({ data }: { data: { months: Month[]; estimates: Month[] } }) {
  return (
    <>
      <h2>
        <ChartNoAxesCombined />
        Cash flow outlook
      </h2>
      <p>
        Estimated monthly income and expenses across sessions using the last six complete months of ledger,
        fee and paid salary entries. The model fits a linear trend and reduces its slope by half to limit the
        effect of spikes.
      </p>
      {!data.estimates.length && (
        <p>At least two completed months since the first payment or entry are needed for a forecast.</p>
      )}
      <div className="gr-scroll">
        <table>
          <thead>
            <tr>
              <th>Month</th>
              <th>Basis</th>
              <th>Income</th>
              <th>Expenses</th>
              <th>Net</th>
            </tr>
          </thead>
          <tbody>
            {[...data.months, ...data.estimates].map((m, i) => (
              <tr key={m.month}>
                <td>{m.month}</td>
                <td>{i >= data.months.length ? 'Estimate' : 'Actual'}</td>
                <td>{amount(m.income)}</td>
                <td>{amount(m.expense)}</td>
                <td>{amount(m.income - m.expense)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
const day = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
type Move = {
  id: string
  group: string
  subject: string
  room: string
  time: string
  from: number
  to: number
  reason: string
}
type Route = {
  id: string
  name: string
  count: number
  pinned: number
  plan?: string[]
  before: number
  after: number
}
function Report({
  kind,
  data,
  school,
  navigate,
}: Pick<Actions, 'navigate' | 'school'> & { kind: string; data: any }) {
  if (kind === 'learning') return <Learning report={data} />
  if (kind === 'forecast') return <Forecast data={data} />
  if (kind === 'schedule')
    return (
      <>
        <h2>
          <CalendarClock />
          Timetable suggestions
        </h2>
        <p>
          Review {data.count} periods for class, room and potential teacher overlaps using existing subject
          links. Moves are considered together, staying on teaching days at the same time. Confirm staff
          availability before editing.
        </p>
        {!data.proposals.length && (
          <p>No improving moves found. Add periods on at least two days to compare workloads.</p>
        )}
        {data.proposals.map((m: Move) => (
          <div key={m.id} className="gr-block">
            <strong>
              {m.group} · {m.subject} · {m.room}
            </strong>
            <p>
              {day[m.from]} → {day[m.to]} · {m.time}
            </p>
            <small>{m.reason}</small>
          </div>
        ))}
        <div>
          <button className="secondary" onClick={() => navigate('timetable')}>
            Review timetable
          </button>
        </div>
      </>
    )
  return (
    <>
      <h2>
        <BusFront />
        Route suggestions
      </h2>
      <p>
        Compare stop orders by straight-line distance, keeping both endpoints fixed. Check actual roads,
        safety and pickup windows before changing a route.
      </p>
      {!data.length && <p>No routes are available.</p>}
      {data.map((r: Route) => (
        <div key={r.id} className="gr-block">
          <strong>
            {r.name} · {r.pinned}/{r.count} stops located
          </strong>
          {r.plan ? (
            <>
              <p>{r.plan.join(' → ')}</p>
              <small>
                {r.before.toFixed(2)} km → {r.after.toFixed(2)} km ·{' '}
                {r.before === r.after
                  ? 'No shorter order found'
                  : (r.before - r.after).toFixed(2) + ' km shorter'}
              </small>
            </>
          ) : (
            <p>Use routes with 4–150 stops and pin every stop in Dispatch.</p>
          )}
        </div>
      ))}
      {school.user.role === 'admin' && !school.user.pages && (
        <div>
          <button className="secondary" onClick={() => navigate('transport')}>
            Review routes
          </button>
        </div>
      )}
    </>
  )
}
const labels: Record<string, string> = {
  learning: 'Student support',
  forecast: 'Financial forecast',
  schedule: 'Timetable',
  routes: 'Route planning',
  questions: 'Textbook questions',
  evaluate: 'Assignment review',
}
function Planning({ school, navigate, data }: Pick<Actions, 'school' | 'navigate'> & { data: any }) {
  const options: string[] = [...data.reports, ...(data.teacher ? ['questions', 'evaluate'] : [])]
  const [kind, select] = useState<string>(options[0])
  const [version, refresh] = useState(0)
  const [result, display] = useState<any>()
  const [error, warn] = useState('')
  useEffect(() => {
    let cancelled = false
    warn('')
    display(undefined)
    if (data.reports.includes(kind))
      request<{ report: any }>('insights', { action: 'report', type: kind }, 'POST')
        .then((x) => {
          if (!cancelled) display(x.report)
        })
        .catch((e) => {
          if (!cancelled) warn(e.message)
        })
    return () => {
      cancelled = true
    }
  }, [kind, version, data.session])
  return (
    <div className="cw-growth">
      <div>
        <h1>Insights &amp; planning</h1>
        <p>{data.session} · Suggestions for review</p>
      </div>
      <div className="gr-tabs">
        {options.map((k) => (
          <button
            key={k}
            className={kind === k ? 'primary' : 'secondary'}
            aria-pressed={kind === k}
            onClick={() => {
              if (k !== kind) {
                display(undefined)
                select(k)
              }
            }}
          >
            {k === 'learning' && ['student', 'parent'].includes(school.user.role)
              ? 'Personal study'
              : labels[k]}
          </button>
        ))}
      </div>
      {data.reports.includes(kind) ? (
        <section className="panel gr-panel">
          <div className="gr-tabs">
            <span className="gr-tag">Calculated at school</span>
            <button className="text-btn" onClick={() => refresh((v) => v + 1)}>
              <RefreshCw size={14} />
              Refresh
            </button>
          </div>
          {error ? (
            <p role="alert">{error}</p>
          ) : result ? (
            <Report data={result} kind={kind} school={school} navigate={navigate} />
          ) : (
            <p role="status">Preparing your report…</p>
          )}
        </section>
      ) : (
        <Drafts key={kind} grade={kind === 'evaluate'} school={school} navigate={navigate} />
      )}
    </div>
  )
}
export default function Growth(props: Props) {
  return props.page === 'renewals' ? (
    <Renewals {...props} />
  ) : (
    <Planning key={props.school.user.id + props.school.officeAccess?.roleId} {...props} />
  )
}
