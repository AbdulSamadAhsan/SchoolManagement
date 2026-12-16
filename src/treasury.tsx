import { useState } from 'react'
import { Plus, Download, Pencil, Trash2, Wallet as WalletIcon, ArrowUpRight, Landmark } from 'lucide-react'
import { type Actions, type School, type AcademicSession, compare } from './model'
import { Modal, Empty } from './ui'
import { SubmitForm } from './forms'
import { displayAmount, displayDate, parseAmount } from './billing'
import { StripeFeeLink } from './student-fees'
import type { PayrollRecord } from './staff'
import './treasury.css'

type Direction = 'income' | 'expense'
type Category = { type: Direction; category: string; sessionId: string }
type Budget = Category & { id: string; amountMinor: number; notes: string; revision: number }
type Actual = Category & { actualMinor: number; plannedMinor: number }
type Forecast = Actual & { line?: Budget }
type WalletEntry = {
  id: string
  studentId: string
  kind: 'deposit' | 'return' | 'payment' | 'reversal'
  created: string
  reference: string
  paymentId: string | null
  amountMinor: number
}
type Payout = {
  id: string
  teacherId: string
  slipId: string
  month: string
  status: 'Scheduled' | 'Review' | 'Cancelled' | 'Paid' | 'Rejected'
  due: string
  amountMinor: number
  currency: string
  mode: 'Demo' | 'Live'
  sessionId: string
  approvedBy: string
  reference: string | null
  checked: string | null
}
export type TransferState = {
  currency: string
  mode: 'Demo' | 'Live' | 'Disabled'
  today: string
  scheduler: boolean
  items: Payout[]
  ready: string[]
}
export interface TreasuryState {
  treasury?: { budgets?: Budget[]; actuals?: Actual[]; entries: WalletEntry[]; payouts?: TransferState }
}

function useSession(school: School) {
  const sessions = school.academicSessions!
  const [id, set] = useState('')
  const active = sessions.find((s) => s.id === id) || sessions.find((s) => s.active) || sessions[0]
  const picker = (
    <select aria-label="Academic session" value={active.id} onChange={(e) => set(e.target.value)}>
      {sessions.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  )
  return { active, picker }
}
function metrics(values: [string, string, string][]) {
  return (
    <section className="treasury-metrics">
      {values.map(([name, value, detail]) => (
        <div className="panel" key={name}>
          <small>{name}</small>
          <strong>{value}</strong>
          <small>{detail}</small>
        </div>
      ))}
    </section>
  )
}

function money(value: number, code?: string) {
  return (code ? code + ' ' : '') + displayAmount(value)
}
function download(rows: Forecast[], session: AcademicSession) {
  const escape = (v: string) => '"' + (/^\s*[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"'
  const amount = (n: number) => (n / 100).toFixed(2)
  const blob = new Blob(
    [
      [
        'Session,Type,Category,Budget,Actual,Pending,Projected variance,Notes',
        ...rows.map((row) => {
          const limit = row.line?.amountMinor || 0
          const projected = row.actualMinor + row.plannedMinor
          return [
            escape(session.name),
            row.type,
            escape(row.category),
            amount(limit),
            amount(row.actualMinor),
            amount(row.plannedMinor),
            amount(row.type === 'income' ? projected - limit : limit - projected),
            escape(row.line?.notes || ''),
          ].join(',')
        }),
      ].join('\r\n'),
    ],
    { type: 'text/csv;charset=utf-8' },
  )
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'budget-' + session.id + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
type BudgetDialog = { kind: 'line'; row?: Forecast; year: AcademicSession } | { kind: 'remove'; line: Budget }
export function Budgets({ school, write }: Actions) {
  const { active, picker } = useSession(school)
  const [filter, setFilter] = useState('')
  const [dialog, show] = useState<BudgetDialog>()
  const [direction, choose] = useState<Direction>('expense')
  const close = () => show(undefined)
  const { budgets = [], actuals = [] } = school.treasury!
  const groups = new Map<string, Forecast>()
  // Match SQLite's NOCASE collation so distinct non-ASCII ledger names keep their own totals.
  const key = (c: Category) => c.type + '-' + c.category.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
  for (const actual of actuals.filter((a) => a.sessionId === active.id)) groups.set(key(actual), actual)
  for (const line of budgets.filter((b) => b.sessionId === active.id)) {
    const actual = groups.get(key(line)) || { ...line, actualMinor: 0, plannedMinor: 0 }
    groups.set(key(line), { ...actual, category: line.category, line })
  }
  const items = [...groups.values()].sort(
    (a, b) => a.type.localeCompare(b.type) || a.category.localeCompare(b.category),
  )
  const visible = items.filter((i) => !filter || i.type === filter)
  function open(row?: Forecast) {
    choose(row?.type || 'expense')
    show({ kind: 'line', row, year: active })
  }
  function total(type: Direction) {
    return items
      .filter((r) => r.type === type)
      .reduce(
        (sum, r) => ({
          limit: sum.limit + (r.line?.amountMinor || 0),
          posted: sum.posted + r.actualMinor,
          pending: sum.pending + r.plannedMinor,
        }),
        { limit: 0, posted: 0, pending: 0 },
      )
  }
  const income = total('income'),
    expense = total('expense')
  const current = dialog?.kind === 'line' ? dialog.row?.line : undefined
  const projected = income.posted - expense.posted - expense.pending
  const categories = new Set([
    direction === 'income' ? 'Student fees' : 'Salaries',
    ...items.filter((r) => r.type === direction).map((r) => r.category),
  ])
  return (
    <div className="treasury">
      <div className="page-head">
        <div>
          <h1>Financial budgets</h1>
          <p className="date">Compare your plan with recorded income and spending.</p>
        </div>
        <div className="treasury-actions">
          {picker}
          <button className="primary" onClick={() => open()}>
            <Plus />
            Add budget
          </button>
        </div>
      </div>
      {metrics([
        ['Income target', money(income.limit), money(income.posted) + ' received'],
        [
          'Expense budget',
          money(expense.limit),
          money(expense.posted) + ' spent · ' + money(expense.pending) + ' pending',
        ],
        ['Projected balance', money(projected), money(income.limit - expense.limit) + ' planned balance'],
      ])}
      <section className="panel">
        <div className="panel-head">
          <h2>Categories</h2>
          <div className="treasury-actions">
            <select aria-label="Budget type" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">All categories</option>
              <option value="expense">Expenses</option>
              <option value="income">Income</option>
            </select>
            <button
              className="secondary"
              disabled={!visible.length}
              onClick={() => download(visible, active)}
            >
              <Download />
              Export CSV
            </button>
          </div>
        </div>
        {visible.length === 0 && (
          <Empty
            title="No categories yet"
            hint="Add a budget or post a transaction for this academic session."
          />
        )}
        {visible.map((row) => {
          const goal = row.line?.amountMinor || 0
          const value = row.actualMinor + row.plannedMinor
          const income = row.type === 'income'
          const variance = income ? value - goal : goal - value
          return (
            <div className="treasury-row" key={key(row)}>
              <div className="treasury-description">
                <b>{row.category}</b>
                <small>
                  {income ? 'Income' : 'Expense'} · {row.line ? money(goal) + ' planned' : 'No budget'}
                  {row.line?.notes ? ' · ' + row.line.notes : ''}
                </small>
              </div>
              <div className="treasury-progress">
                <span>
                  {money(row.actualMinor)} {income ? 'received' : 'spent'}
                  {row.plannedMinor ? ' + ' + money(row.plannedMinor) + ' pending' : ''}
                </span>
                {row.line && (
                  <>
                    <progress
                      className={variance < 0 ? 'warning' : ''}
                      max={goal}
                      value={Math.min(value, goal)}
                      aria-label={'Progress for ' + row.category}
                    />
                    <small className={variance < 0 ? 'warning' : ''}>
                      {money(Math.abs(variance))}{' '}
                      {income
                        ? variance < 0
                          ? 'below target'
                          : 'above target'
                        : variance < 0
                          ? 'over budget'
                          : 'remaining'}
                    </small>
                  </>
                )}
              </div>
              <div className="treasury-actions">
                <button
                  className="secondary"
                  aria-label={(row.line ? 'Edit ' : 'Set budget for ') + row.category}
                  onClick={() => open(row)}
                >
                  {row.line ? <Pencil /> : <Plus />}
                  {row.line ? 'Edit' : 'Set budget'}
                </button>
                {row.line && (
                  <button
                    className="icon-btn danger"
                    aria-label={'Remove ' + row.category}
                    onClick={() => show({ kind: 'remove', line: row.line! })}
                  >
                    <Trash2 size={17} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
        <p className="treasury-detail">
          Projected balance uses recorded receipts and other income, less recorded expenses, unpaid payslips
          and pending expense requests. Use Student fees and Salaries to plan for automatic entries.
        </p>
      </section>
      {dialog?.kind === 'line' && (
        <Modal close={close} title={current ? 'Edit budget' : 'Add budget'}>
          <SubmitForm
            close={close}
            submit="Save budget"
            onSave={async (d) => {
              await write(
                current ? 'budgets/' + current.id : 'budgets',
                {
                  sessionId: dialog.year.id,
                  category: d.get('category'),
                  type: direction,
                  amountMinor: parseAmount(d.get('amount')),
                  notes: d.get('notes'),
                  revision: current?.revision,
                },
                current ? 'PATCH' : 'POST',
                'Budget saved',
              )
              close()
            }}
          >
            <p className="muted">Academic session · {dialog.year.name}</p>
            <label>
              Type
              <select value={direction} onChange={(e) => choose(e.target.value as Direction)}>
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
            </label>
            <label>
              Category
              <input
                name="category"
                list="budget-categories"
                defaultValue={dialog.row?.category}
                required
                maxLength={50}
                placeholder="e.g. Supplies"
                data-focus
              />
            </label>
            <datalist id="budget-categories">
              {[...categories].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <AmountInput
              title={direction === 'income' ? 'Income target' : 'Expense limit'}
              initial={current?.amountMinor}
            />
            <label>
              Notes (optional)
              <input name="notes" maxLength={240} defaultValue={current?.notes} />
            </label>
          </SubmitForm>
        </Modal>
      )}
      {dialog?.kind === 'remove' && (
        <Modal close={close} title="Remove budget?">
          <SubmitForm
            close={close}
            submit="Remove budget"
            danger
            onSave={async () => {
              await write(
                'budgets/' + dialog.line.id,
                { sessionId: dialog.line.sessionId, revision: dialog.line.revision },
                'DELETE',
                'Budget removed',
              )
              close()
            }}
          >
            <p>Remove the plan for {dialog.line.category}? Recorded transactions stay in the ledger.</p>
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}

function AmountInput({
  title,
  initial,
  max = 99999999999,
}: {
  title: string
  initial?: number
  max?: number
}) {
  return (
    <label>
      {title}
      <input
        name="amount"
        type="number"
        step="0.01"
        min="0.01"
        max={max / 100}
        required
        defaultValue={initial ? (initial / 100).toFixed(2) : ''}
        placeholder="0.00"
      />
    </label>
  )
}
const entryNames = {
  deposit: 'Deposit',
  return: 'Returned funds',
  payment: 'Fee payment',
  reversal: 'Receipt voided',
}
type Charge = NonNullable<School['online']>['balances'][number]
type WalletAction = {
  action: 'deposit' | 'return' | 'payment'
  studentId: string
  latest: string | null
  balance: number
  fee?: Charge
}
export function Wallet({ school, write, navigate }: Actions) {
  const admin = school.user.role === 'admin'
  const students = [...school.students].sort(compare)
  const [choice, select] = useState('')
  const [dialog, show] = useState<WalletAction>()
  const close = () => show(undefined)
  const student = students.find((s) => s.id === choice) || students[0]
  const entries = school.treasury!.entries.filter((e) => e.studentId === student?.id)
  const due = school.online?.balances.filter((f) => f.studentId === student?.id) || []
  const currency = school.online?.currency
  const balance = entries.reduce((total, e) => total + e.amountMinor, 0)
  const outstanding = due.reduce((sum, f) => sum + f.balanceMinor, 0)
  const fee = dialog?.fee
  const open = (action: WalletAction['action'], fee?: Charge) =>
    show({ action, studentId: student.id, latest: entries[0]?.id || null, balance, fee })
  const title = fee ? 'Pay from wallet' : dialog?.action === 'deposit' ? 'Record deposit' : 'Return funds'
  const maximum =
    dialog?.action === 'deposit' ? 99999999999 : Math.min(dialog?.balance || 0, fee?.balanceMinor || Infinity)
  return (
    <div className="treasury">
      <div className="page-head">
        <div>
          <h1>Student wallet</h1>
          <p className="date">Prepaid credit for school fees across academic sessions</p>
        </div>
        {admin && !!student && (
          <select
            aria-label="Student wallet owner"
            value={student.id}
            onChange={(e) => select(e.target.value)}
          >
            {students.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name} · {s.id}
              </option>
            ))}
          </select>
        )}
      </div>
      {!student ? (
        <Empty title="No students yet" hint="Add a student to start recording wallet deposits." />
      ) : (
        <>
          <section className="panel treasury-row">
            <span className="entry-icon tone mint">
              <WalletIcon size={20} />
            </span>
            <div className="treasury-description">
              <small>Available balance · {student.name}</small>
              <strong>{money(balance, currency)}</strong>
              <small>{money(outstanding, currency)} in outstanding fees</small>
            </div>
            <div className="treasury-actions">
              {admin ? (
                <>
                  <button className="secondary" disabled={!balance} onClick={() => open('return')}>
                    Return funds
                  </button>
                  <button className="primary" onClick={() => open('deposit')}>
                    <Plus />
                    Record deposit
                  </button>
                </>
              ) : (
                <>
                  <button className="secondary" onClick={() => navigate('myfees')}>
                    Fees &amp; receipts <ArrowUpRight />
                  </button>
                  {school.online?.card && (
                    <a className="primary stripe-fee-link" href="#online?wallet=1">
                      <Plus /> Add funds by card
                    </a>
                  )}
                </>
              )}
            </div>
          </section>
          {!admin && (
            <section className="panel">
              <div className="panel-head">
                <h2>Outstanding fees</h2>
              </div>
              {!due.length && <p className="treasury-detail">No fees are due.</p>}
              {due.map((f) => (
                <div className="treasury-row" key={f.feeId}>
                  <div className="treasury-description">
                    <b>
                      {f.name} · {money(f.balanceMinor, currency)}
                    </b>
                    <small>
                      {f.sessionName} · Due {displayDate(f.dueDate)}
                    </small>
                  </div>
                  <div className="treasury-actions">
                    <button
                      className="secondary"
                      disabled={f.pending || balance <= 0}
                      onClick={() => open('payment', f)}
                    >
                      {f.pending ? 'Payment pending' : 'Pay from wallet'}
                    </button>
                    {school.online?.card && <StripeFeeLink charge={f} />}
                  </div>
                </div>
              ))}
              <p className="treasury-detail">
                Add credit at the school office. A successful fee payment creates a receipt for its academic
                session.
              </p>
            </section>
          )}
          <section className="panel">
            <div className="panel-head">
              <h2>Wallet history</h2>
            </div>
            {!entries.length && <p className="treasury-detail">No wallet transactions recorded.</p>}
            {entries.map((e) => (
              <div key={e.id} className="treasury-row">
                <div className="treasury-description">
                  <b>{entryNames[e.kind]}</b>
                  <small>
                    {e.reference} · {e.paymentId && e.paymentId + ' · '}
                    {e.id} · {displayDate(e.created.slice(0, 10))}
                  </small>
                </div>
                <b className={e.amountMinor > 0 ? 'credit' : ''}>
                  {e.amountMinor > 0 ? '+' : '−'}
                  {money(Math.abs(e.amountMinor), currency)}
                </b>
              </div>
            ))}
            {admin && (
              <p className="treasury-detail">
                Funds stay in the wallet until the student pays a fee. Only the fee receipt counts toward
                income. Voiding a wallet receipt restores the credit.
              </p>
            )}
          </section>
        </>
      )}
      {dialog && (
        <Modal close={close} title={title}>
          <SubmitForm
            close={close}
            submit={title}
            onSave={async (d) => {
              await write(
                'wallets',
                {
                  action: dialog.action,
                  studentId: dialog.studentId,
                  latest: dialog.latest,
                  amountMinor: parseAmount(d.get('amount')),
                  reference: d.get('reference'),
                  feeId: fee?.feeId,
                  sessionId: fee?.sessionId,
                  balanceMinor: fee?.balanceMinor,
                  confirmed: d.has('confirmed'),
                },
                'POST',
                fee ? 'Wallet payment recorded' : 'Wallet updated',
              )
              close()
            }}
          >
            <p>
              <b>{student.name}</b> · {dialog.studentId}
            </p>
            {fee ? (
              <p>
                {fee.name} · {fee.sessionName} · {money(fee.balanceMinor, currency)} due
              </p>
            ) : (
              <p className="muted">
                Record money already{' '}
                {dialog.action === 'deposit' ? 'received by the school' : 'returned to the student'}. This
                entry updates prepaid credit only.
              </p>
            )}
            <AmountInput
              title={currency ? 'Amount (' + currency + ')' : 'Amount'}
              max={maximum}
              initial={fee ? maximum : undefined}
            />
            {!fee && (
              <label>
                Reference
                <input
                  name="reference"
                  required
                  maxLength={90}
                  placeholder="Unique receipt or return number"
                />
              </label>
            )}
            <label className="treasury-check">
              <input type="checkbox" name="confirmed" required />
              {fee ? 'I authorize this payment from my wallet.' : 'I verified the student and amount.'}
            </label>
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}

type BatchDialog =
  | {
      action: 'schedule'
      records: PayrollRecord[]
      session: AcademicSession
      mode: TransferState['mode']
      currency: string
    }
  | { action: 'cancel'; row: Payout }
  | { action: 'run'; mode: TransferState['mode']; currency: string }
const pending = (p: Payout) => p.status === 'Scheduled' || p.status === 'Review'
export function Payouts({ school, write, navigate }: Actions) {
  const { active, picker } = useSession(school)
  const [ids, select] = useState<string[]>([])
  const [dialog, show] = useState<BatchDialog>()
  const close = () => show(undefined)
  const payouts: TransferState = school.treasury?.payouts ?? school.extras?.paytools
  const { mode, items, today, ready, scheduler, currency } = payouts
  const authorized = new Set(ready)
  const configured = mode !== 'Disabled'
  const teachers = new Map([...school.teachers, ...(school.supportStaff || [])].map((t) => [t.id, t.name]))
  const name = (id: string) => teachers.get(id) || id
  const reserved = new Set(items.filter(pending).map((p) => p.slipId))
  const history = items.filter((row) => row.sessionId === active.id)
  const due = items.filter((row) => pending(row) && row.due <= today && row.mode === mode)
  const drafts = [...(school.payroll || []), ...(school.supportPayroll || [])].filter(
    (s) => s.sessionId === active.id && !s.paidOn && !reserved.has(s.id),
  )
  const selected = drafts.filter((s) => ids.includes(s.id) && authorized.has(s.teacherId) && s.netMinor > 0)
  const total = (slips: PayrollRecord[]) => slips.reduce((sum, s) => sum + s.netMinor, 0)
  return (
    <div className="treasury">
      <div className="page-head">
        <div>
          <h1>Payroll transfers</h1>
          <p className="date">Schedule net pay from approved payslips.</p>
        </div>
        <div className="treasury-actions" onChange={() => select([])}>
          {picker}
          <button className="secondary" onClick={() => navigate('payroll')}>
            Payroll <ArrowUpRight />
          </button>
        </div>
      </div>
      <section className="panel treasury-row">
        <span className="entry-icon tone lilac">
          <Landmark size={20} />
        </span>
        <div className="treasury-description">
          <b>
            {mode === 'Demo'
              ? 'Simulated transfers'
              : mode === 'Live'
                ? 'Live transfers'
                : 'Transfers disabled'}
          </b>
          <small>
            {mode === 'Demo'
              ? 'Processing marks these payslips paid. No money moves.'
              : mode === 'Live'
                ? 'Scheduled payments go to your configured payroll provider.'
                : 'Set up your payout provider, staff destinations and school currency to enable live transfers. Manual payments remain available in Payroll.'}
          </small>
          {configured && (
            <small>
              {scheduler
                ? 'The daily job can process scheduled transfers.'
                : 'Daily automation requires a configured server job. You can process due transfers here.'}{' '}
              Dates use UTC.
            </small>
          )}
        </div>
        {configured && (
          <button
            className="secondary"
            onClick={() => show({ action: 'run', mode, currency })}
            disabled={!due.length}
          >
            Run due transfers
          </button>
        )}
      </section>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Unpaid payslips</h2>
            <small>
              {selected.length} selected · {money(total(selected), currency)}
            </small>
          </div>
          <button
            className="primary"
            disabled={!selected.length}
            onClick={() => show({ action: 'schedule', records: selected, mode, currency, session: active })}
          >
            Review transfers
          </button>
        </div>
        {drafts.length === 0 && (
          <Empty
            title="No available payslips"
            hint="Create a pending payslip in Payroll to schedule a transfer."
          />
        )}
        {drafts.map((s) => (
          <label key={s.id} className="treasury-row">
            <input
              type="checkbox"
              aria-label={'Select ' + name(s.teacherId) + ' ' + s.month}
              checked={selected.includes(s)}
              disabled={
                !authorized.has(s.teacherId) ||
                s.netMinor <= 0 ||
                (selected.length >= 50 && !ids.includes(s.id))
              }
              onChange={(e) => select(e.target.checked ? [...ids, s.id] : ids.filter((i) => i !== s.id))}
            />
            <span className="treasury-description">
              <b>{name(s.teacherId)}</b>
              <small>
                {s.teacherId.startsWith('APL-') ? 'Support staff' : 'Teacher'} · {s.month} · {s.id} ·{' '}
                {s.teacherId}
                {!authorized.has(s.teacherId) ? ' · No payout destination' : ''}
              </small>
            </span>
            <b>{money(s.netMinor, currency)}</b>
          </label>
        ))}
        {!!drafts.length && (
          <p className="treasury-detail">
            Select up to 50 payslips per batch. Approved transfers reserve the payslips until payment,
            rejection or cancellation.
          </p>
        )}
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Transfer history</h2>
        </div>
        {!history.length && <p className="treasury-detail">No transfers in this academic session.</p>}
        {history.map((p) => (
          <div className="treasury-row" key={p.id}>
            <div className="treasury-description">
              <b>
                {name(p.teacherId)} · {p.month}
              </b>
              <small>
                {p.id} · Due {displayDate(p.due)} · Approved by {p.approvedBy}
              </small>
              {p.checked && (
                <small>
                  {displayDate(p.checked.slice(0, 10))} ·{' '}
                  {p.reference?.replace(/^Demo transfer · /, 'Simulated transfer · ') || p.status}
                </small>
              )}
              {p.status === 'Review' && (
                <small className="warning">
                  Payment unconfirmed. Check with the provider. Retries use the same transfer ID.
                </small>
              )}
            </div>
            <b>{money(p.amountMinor, p.currency)}</b>
            <span
              className={
                'treasury-status tone ' + (p.status === 'Paid' ? 'mint' : pending(p) ? 'yellow' : 'peach')
              }
            >
              {p.status}
            </span>
            {p.status === 'Scheduled' && (p.mode === 'Demo' || p.due > today) && (
              <button className="secondary" onClick={() => show({ action: 'cancel', row: p })}>
                Cancel transfer
              </button>
            )}
          </div>
        ))}
      </section>
      {dialog?.action === 'schedule' && (
        <Modal close={close} title="Review transfers">
          <SubmitForm
            submit="Schedule transfers"
            close={close}
            onSave={async (d) => {
              await write(
                'transferspay',
                {
                  action: 'schedule',
                  confirmed: d.has('confirmed'),
                  mode: dialog.mode,
                  currency: dialog.currency,
                  due: d.get('due'),
                  sessionId: dialog.session.id,
                  records: dialog.records.map((s) => ({
                    id: s.id,
                    teacherId: s.teacherId,
                    amountMinor: s.netMinor,
                    revision: s.revision,
                  })),
                },
                'POST',
                'Transfers scheduled',
              )
              select([])
              close()
            }}
          >
            <div>
              <b>
                {dialog.session.name} · {dialog.records.length} selected
              </b>
              {dialog.records.map((s) => (
                <p key={s.id}>
                  {name(s.teacherId)} · {s.teacherId} · {s.month} · {money(s.netMinor, dialog.currency)}
                </p>
              ))}
            </div>
            <label>
              Transfer date (UTC)
              <input type="date" name="due" min={today} defaultValue={today} required />
            </label>
            <p>
              {dialog.mode === 'Demo'
                ? 'Simulation only. Processing marks these payslips paid without sending funds.'
                : 'The provider will receive payment orders on or after this date. Cancellation is available only before the due date.'}
            </p>
            <label className="treasury-check">
              <input type="checkbox" name="confirmed" required />I authorize{' '}
              {money(total(dialog.records), dialog.currency)} in{' '}
              {dialog.mode === 'Live' ? 'live' : 'simulated'} transfers to these employees.
            </label>
          </SubmitForm>
        </Modal>
      )}
      {dialog?.action === 'run' && (
        <Modal close={close} title="Run due transfers">
          <SubmitForm
            close={close}
            submit="Process transfers"
            onSave={async (d) => {
              await write(
                'transferspay',
                {
                  action: 'run',
                  mode: dialog.mode,
                  currency: dialog.currency,
                  confirmed: d.has('confirmed'),
                },
                'POST',
                'Processing complete. Check transfer history for each outcome.',
              )
              close()
            }}
          >
            <p>
              Process up to 50 previously authorized transfers across all academic sessions. {due.length}{' '}
              currently due.
            </p>
            <p>
              {dialog.mode === 'Demo'
                ? 'These are simulated transfers. No money moves.'
                : 'This sends live payment instructions and retries unconfirmed requests.'}
            </p>
            <label className="treasury-check">
              <input type="checkbox" name="confirmed" required />
              Process all eligible transfers now.
            </label>
          </SubmitForm>
        </Modal>
      )}
      {dialog?.action === 'cancel' && (
        <Modal close={close} title="Cancel transfer?">
          <SubmitForm
            close={close}
            danger
            submit="Cancel transfer"
            onSave={async () => {
              await write(
                'transferspay/' + dialog.row.id,
                { action: 'cancel' },
                'PATCH',
                'Transfer cancelled',
              )
              close()
            }}
          >
            <p>
              Release the {dialog.row.month} payslip for {name(dialog.row.teacherId)} and cancel the scheduled{' '}
              {money(dialog.row.amountMinor, dialog.row.currency)} transfer?
            </p>
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}
