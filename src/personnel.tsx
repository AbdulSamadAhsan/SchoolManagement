import { useState } from 'react'
import { ArrowRight, BriefcaseBusiness, FilePlus2, Plus } from 'lucide-react'
import { accessible, type Actions, type AcademicSession } from './model'
import { Modal, Empty } from './ui'
import { SubmitForm } from './forms'
import { displayAmount, displayDate, today, parseAmount } from './billing'
import './treasury.css'
import './personnel.css'

type Candidate = {
  id: string
  name: string
  type: 'Teaching' | 'Support'
  title: string | null
  department: string | null
}
type Contract = {
  id: string
  name: string
  type: Candidate['type']
  employeeId: string
  title: string
  department: string
  startDate: string
  endDate: string
  endedOn: string | null
  endReason: string | null
  schedule: string
  allowance: number
  used: number
  baseMinor: number
}
type Review = {
  id: string
  contractId: string
  date: string
  rating: number
  feedback: string
  goal: string
  reviewer: string
}
export interface PersonnelState {
  personnel?: {
    candidates: Candidate[]
    contracts: Contract[]
    appraisals: Review[]
    preparePay: boolean
    leave: { contractId: string; startDate: string; endDate: string }[]
    slips: { slipId: string; contractId: string; month: string; paidOn: string | null }[]
  }
}
type Dialog =
  | { action: 'contract'; employeeId?: string }
  | { action: 'end' | 'appraisal' | 'payslip' | 'leave'; contract: Contract }

const titles = {
  contract: 'Add contract',
  end: 'End contract early',
  appraisal: 'Add appraisal',
  payslip: 'Prepare payslip',
  leave: 'Record approved leave',
}
const lastDay = (c: Contract) => c.endedOn || c.endDate
function status(c: Contract, day: string) {
  return c.startDate > day ? 'Upcoming' : lastDay(c) < day ? 'Ended' : 'Active'
}
function PayFields({ contract, sessions }: { contract: Contract; sessions: AcademicSession[] }) {
  const choices = sessions.filter((s) => s.startDate <= lastDay(contract) && s.endDate >= contract.startDate)
  const [id, select] = useState('')
  const session = choices.find((s) => s.id === id) || choices.find((s) => s.active) || choices[0]
  const [payMonth, pickMonth] = useState('')
  const [prorate, toggle] = useState(true)
  if (!session) return <p>Add an academic session covering this contract before preparing a payslip.</p>
  const min = [session.startDate, contract.startDate].sort()[1].slice(0, 7)
  const max = [session.endDate, lastDay(contract)].sort()[0].slice(0, 7)
  const current = today().slice(0, 7)
  const month = payMonth || (current >= min && current <= max ? current : min)
  const first = Date.parse(month + '-01T00:00:00Z')
  const next = new Date(first)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const days = (+next - first) / 86400000
  const worked =
    (Math.min(+next, Date.parse(lastDay(contract)) + 86400000) -
      Math.max(first, Date.parse(contract.startDate))) /
    86400000
  const base = prorate ? Math.round((contract.baseMinor * worked) / days) : contract.baseMinor
  return (
    <>
      <label>
        Academic session
        <select
          name="sessionId"
          value={session.id}
          onChange={(e) => {
            select(e.target.value)
            pickMonth('')
          }}
        >
          {choices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Pay month
        <input
          key={session.id}
          type="month"
          name="month"
          required
          min={min}
          max={max}
          value={month}
          onChange={(e) => pickMonth(e.target.value)}
        />
      </label>
      <label className="online-switch">
        <input
          type="checkbox"
          name="prorate"
          value="calendar"
          checked={prorate}
          onChange={(e) => toggle(e.target.checked)}
        />{' '}
        Prorate by calendar days
      </label>
      <p>
        {worked > 0 && (
          <strong>
            {displayAmount(base)} · {prorate ? worked + ' of ' + days + ' days' : 'Full monthly base'}
          </strong>
        )}{' '}
        Review allowances and deductions in Payroll before recording payment.
      </p>
    </>
  )
}
function ContractFields({ candidates, employeeId }: { candidates: Candidate[]; employeeId?: string }) {
  const [id, select] = useState(employeeId || '')
  const employee = candidates.find((c) => c.id === id)
  const [start, setStart] = useState(today())
  return (
    <>
      <label>
        Employee
        <select data-focus name="employeeId" value={id} required onChange={(e) => select(e.target.value)}>
          <option value="">Choose a teacher or hire</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.type} · {c.id}
            </option>
          ))}
        </select>
      </label>
      <div className="hr-fields" key={id}>
        <label>
          Job title
          <input name="title" defaultValue={employee?.title || ''} required maxLength={120} />
        </label>
        <label>
          Department
          <input name="department" defaultValue={employee?.department || ''} required maxLength={120} />
        </label>
      </div>
      <label>
        Work schedule
        <select name="schedule">
          {['Full time', 'Part time', 'Temporary'].map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </label>
      <div className="hr-fields">
        <label>
          Start date
          <input
            type="date"
            name="startDate"
            required
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label>
          End date
          <input type="date" name="endDate" required min={start} />
        </label>
        <label>
          Monthly base pay
          <input name="base" required placeholder="0.00" inputMode="decimal" />
        </label>
        <label>
          Leave days
          <input type="number" min="0" name="allowance" required />
        </label>
      </div>
      <p>
        Enter the leave entitlement for the full contract. Approved leave counts in calendar days, including
        weekends.
      </p>
    </>
  )
}
function PersonnelDialog({
  school,
  write,
  dialog,
  close,
  saved,
}: Pick<Actions, 'school' | 'write'> & { dialog: Dialog; close: () => void; saved: () => void }) {
  const { action } = dialog
  const c = dialog.action === 'contract' ? null : dialog.contract
  const title = titles[action]
  const range = c ? { min: c.startDate, max: lastDay(c) } : {}
  const sessions = school.academicSessions!
  const noSession =
    action === 'payslip' &&
    c !== null &&
    !sessions.some((s) => s.startDate <= lastDay(c) && s.endDate >= c.startDate)
  return (
    <Modal title={title} close={close}>
      <SubmitForm
        close={close}
        submit={title}
        danger={action === 'end'}
        disabled={noSession}
        onSave={async (data) => {
          const input: Record<string, unknown> = { action, ...Object.fromEntries(data) }
          if (c) input.contractId = c.id
          if (action === 'contract') {
            input.baseMinor = parseAmount(data.get('base'))
            input.allowance = Number(data.get('allowance'))
            delete input.base
          }
          if (action === 'appraisal') input.rating = Number(data.get('rating'))
          await write(
            'personnel',
            input,
            'POST',
            action === 'payslip' ? 'Payslip prepared' : 'Employee record saved',
          )
          saved()
        }}
      >
        {c && (
          <p>
            <b>
              {c.name} · {c.title}
            </b>
            <br />
            {displayDate(c.startDate)} – {displayDate(lastDay(c))}
          </p>
        )}
        {dialog.action === 'contract' && (
          <ContractFields employeeId={dialog.employeeId} candidates={school.personnel!.candidates} />
        )}
        {action === 'end' && (
          <>
            <label>
              Last working day
              <input type="date" name="endedOn" required {...range} />
            </label>
            <label>
              Reason
              <input name="reason" required maxLength={350} />
            </label>
            <p>
              This permanently shortens the contract. Directory access, leave requests and payroll remain
              separate.
            </p>
          </>
        )}
        {action === 'appraisal' && c && (
          <>
            <div className="hr-fields">
              <label>
                Review date
                <input
                  name="date"
                  type="date"
                  required
                  min={c.startDate}
                  max={[today(), lastDay(c)].sort()[0]}
                  defaultValue={[today(), lastDay(c)].sort()[0]}
                />
              </label>
              <label>
                Rating out of 5
                <select name="rating" required defaultValue="">
                  <option value="">Select rating</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Feedback
              <input name="feedback" maxLength={500} required />
            </label>
            <label>
              Next goal
              <input name="goal" maxLength={350} required />
            </label>
            <p>Saved with your name as reviewer. Only staff with personnel access can read this appraisal.</p>
          </>
        )}
        {action === 'leave' && (
          <>
            <p>
              Enter approved calendar days for this support employee. Days over the allowance appear as a
              negative balance.
            </p>
            <div className="hr-fields">
              <label>
                First day
                <input {...range} type="date" name="startDate" required />
              </label>
              <label>
                Last day
                <input {...range} type="date" name="endDate" required />
              </label>
            </div>
          </>
        )}
        {action === 'payslip' && c && <PayFields contract={c} sessions={sessions} />}
      </SubmitForm>
    </Modal>
  )
}

export function Personnel({ school, write, navigate }: Actions) {
  const { candidates, contracts, appraisals, preparePay, slips, leave } = school.personnel!
  const [dialog, show] = useState<Dialog>()
  const [query, search] = useState('')
  const [filter, choose] = useState('All contracts')
  const day = today()
  const active = contracts.filter((c) => status(c, day) === 'Active')
  const soon = active.filter((c) => Date.parse(lastDay(c)) - Date.parse(day) <= 30 * 86400000)
  const covered = new Set(contracts.filter((c) => lastDay(c) >= day).map((c) => c.employeeId))
  const ready = candidates.filter((c) => !covered.has(c.id))
  const match = (fields: (string | null)[]) =>
    fields.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const rows = contracts.filter(
    (c) =>
      (filter === 'All contracts' ||
        status(c, day) === filter ||
        (filter === 'Ending soon' && soon.includes(c))) &&
      match([c.employeeId, c.name, c.title, c.department, c.type, c.id]),
  )
  const waiting = ready.filter((e) => match([e.id, e.name, e.title, e.type, e.department]))
  const add = (employeeId?: string) => show({ action: 'contract', employeeId })
  return (
    <div className="treasury hr-records">
      <div className="page-head">
        <div>
          <h1>Employee records</h1>
          <p className="date">Contracts, leave and performance for teachers and support staff.</p>
        </div>
        <div className="treasury-actions">
          {accessible(school.user, 'recruitment') && (
            <button className="secondary" onClick={() => navigate('recruitment')}>
              <BriefcaseBusiness />
              Recruitment
            </button>
          )}
          <button className="primary" disabled={!candidates.length} onClick={() => add()}>
            <Plus />
            Add contract
          </button>
        </div>
      </div>
      <div className="treasury-metrics">
        <div className="panel">
          <small>Active contracts</small>
          <strong>{active.length}</strong>
          <small>
            {active.filter((c) => c.type === 'Teaching').length} teaching ·{' '}
            {active.filter((c) => c.type === 'Support').length} support
          </small>
        </div>
        <div className="panel">
          <small>Ending in 30 days</small>
          <strong>{soon.length}</strong>
          <button
            className="text-btn"
            onClick={() => {
              choose('Ending soon')
              search('')
            }}
          >
            Review contracts <ArrowRight />
          </button>
        </div>
        <div className="panel">
          <small>Without a current or future contract</small>
          <strong>{ready.length}</strong>
          <button
            className="text-btn"
            onClick={() => {
              choose('Needs contract')
              search('')
            }}
          >
            View employees <ArrowRight />
          </button>
        </div>
      </div>
      <section className="panel">
        <div className="panel-head">
          <input
            className="treasury-description"
            type="search"
            aria-label="Find employees"
            value={query}
            placeholder="Employee, job title or department…"
            onChange={(e) => search(e.target.value)}
          />
          <select aria-label="Contract status" value={filter} onChange={(e) => choose(e.target.value)}>
            {['All contracts', 'Active', 'Upcoming', 'Ending soon', 'Ended', 'Needs contract'].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
        {!rows.length && filter !== 'Needs contract' && (
          <Empty
            title={contracts.length ? 'No matching contracts' : 'No contracts yet'}
            hint={
              candidates.length
                ? 'Add a contract for a teacher or a hired support employee.'
                : 'Add a teacher or hire an applicant through Recruitment.'
            }
          />
        )}
        {filter === 'Needs contract' && !waiting.length && <Empty title="No matching employees" />}
        {filter === 'Needs contract' &&
          waiting.map((e) => (
            <div className="treasury-row" key={e.id}>
              <div className="treasury-description">
                <b>{e.name}</b>
                <small>
                  {e.id} · {e.type}
                  {e.title ? ' · ' + e.title : ''}
                </small>
              </div>
              <button className="secondary" onClick={() => add(e.id)}>
                <FilePlus2 />
                Add contract
              </button>
            </div>
          ))}
        {rows.map((c) => {
          const reviews = appraisals.filter((r) => r.contractId === c.id)
          const remaining = c.allowance - c.used
          const state = status(c, day)
          return (
            <div key={c.id} className="treasury-row">
              <div className="treasury-description">
                <b>
                  {c.name} · {c.employeeId}
                </b>
                <small>
                  {c.title} · {c.department}
                </small>
                <small>
                  {c.schedule} · {displayAmount(c.baseMinor)} / month
                </small>
              </div>
              <div className="treasury-description">
                <b>
                  {displayDate(c.startDate)} – {displayDate(lastDay(c))}
                </b>
                <small className={remaining < 0 ? 'warning' : ''}>
                  {remaining} leave days left · {c.used} of {c.allowance} used
                </small>
                <small>
                  {reviews.length} {reviews.length === 1 ? 'appraisal' : 'appraisals'}
                  {reviews.length ? ' · Latest rating ' + reviews[0].rating + '/5' : ''}
                </small>
              </div>
              <span
                className={
                  'treasury-status tone ' +
                  (soon.includes(c) ? 'peach' : state === 'Active' ? 'mint' : 'blue')
                }
              >
                {soon.includes(c) ? 'Ending soon' : state}
              </span>
              <details className="hr-history">
                <summary>Contract details · {c.id}</summary>
                <div>
                  {c.endedOn && (
                    <p>
                      Shortened from {displayDate(c.endDate)} · {c.endReason}
                    </p>
                  )}
                  {c.type === 'Teaching' ? (
                    <small>Leave counts approved calendar days in Leave requests.</small>
                  ) : (
                    <small>
                      Manage support attendance in the staff register. Confirm salary payments in Payroll.
                    </small>
                  )}
                  {leave
                    .filter((l) => l.contractId === c.id)
                    .map((l) => (
                      <p key={l.startDate}>
                        Leave · {displayDate(l.startDate)} – {displayDate(l.endDate)}
                      </p>
                    ))}
                  {reviews.map((r) => (
                    <div key={r.id}>
                      <b>
                        {displayDate(r.date)} · {r.rating}/5 · {r.reviewer}
                      </b>
                      <p>{r.feedback}</p>
                      <small>Next goal · {r.goal}</small>
                    </div>
                  ))}
                  {slips
                    .filter((s) => s.contractId === c.id)
                    .map((s) => (
                      <p key={s.slipId}>
                        {s.month} · {s.slipId} · {s.paidOn ? 'Paid ' + displayDate(s.paidOn) : 'Pending'}
                      </p>
                    ))}
                  <div className="treasury-actions">
                    {state !== 'Upcoming' && (
                      <button
                        className="secondary"
                        onClick={() => show({ action: 'appraisal', contract: c })}
                      >
                        Add appraisal
                      </button>
                    )}
                    {c.type === 'Support' && (
                      <button className="secondary" onClick={() => show({ action: 'leave', contract: c })}>
                        Record approved leave
                      </button>
                    )}
                    {preparePay && (
                      <button className="secondary" onClick={() => show({ action: 'payslip', contract: c })}>
                        Prepare payslip
                      </button>
                    )}
                    {accessible(school.user, 'payroll') && (
                      <button className="text-btn" onClick={() => navigate('payroll')}>
                        Payroll <ArrowRight />
                      </button>
                    )}
                    <button className="text-btn" onClick={() => add(c.employeeId)}>
                      New contract
                    </button>
                    {!c.endedOn && state !== 'Ended' && c.startDate !== c.endDate && (
                      <button
                        className="text-btn danger"
                        onClick={() => show({ action: 'end', contract: c })}
                      >
                        End early
                      </button>
                    )}
                  </div>
                </div>
              </details>
            </div>
          )
        })}
      </section>
      {dialog && (
        <PersonnelDialog
          school={school}
          write={write}
          dialog={dialog}
          close={() => show(undefined)}
          saved={() => {
            if (dialog.action === 'contract') {
              choose('All contracts')
              search('')
            }
            show(undefined)
          }}
        />
      )}
    </div>
  )
}
