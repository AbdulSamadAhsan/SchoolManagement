import { useState, useRef, useEffect } from 'react'
import { CalendarClock, RefreshCw } from 'lucide-react'
import { amountPattern, displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import type { Write } from './model'
import type { Balance, Payments, PaymentRequest } from './online'
import { Modal } from './ui'
import './settlement.css'

interface Plan {
  id: string
  feeId: string
  studentId: string
  name: string
  sessionName: string
  sessionId: string
  currency: string
  totalMinor: number
  amountMinor: number
  cycles: number
  completed: number
  nextAttempt: string | null
  due: string
  starts: string
  status: 'Setup' | 'Active' | 'Paused' | 'Cancelled' | 'Completed'
  note: string
  simulated: number
  setupUrl: string | null
}
interface Settlement {
  reports?: import('./stripe-reports').Reports
  today: string
  plans: Plan[]
  scheduled?: boolean
  webhook?: boolean
  history?: { id: number; created: string; label: string; detail: string }[]
}
export interface SettlementState {
  installments?: boolean
  currencyLocked?: boolean
  settlement?: Settlement
}
interface Props {
  payments: Payments
  info: Settlement
  session: string
  admin: boolean
  demo: boolean
  names: Map<string, string>
  write: Write
}
function Enroll({
  payments,
  write,
  names,
  demo,
  info,
  fees,
  close,
  redirect,
}: Props & {
  fees: Balance[]
  close: () => void
  redirect: (feeId: string) => void
}) {
  const simulated = demo && !payments.card
  const [selected, select] = useState(fees[0].feeId)
  const [cycles, change] = useState(2)
  const [starts, start] = useState(info.today)
  const fee = fees.find((f) => f.feeId === selected)
  const total = fee?.balanceMinor ?? 0
  const amount = Math.floor(total / cycles)
  const money = (n: number) => payments.currency + ' ' + displayAmount(n)
  return (
    <Modal title="New installment plan" close={close}>
      <SubmitForm
        close={close}
        disabled={!fee || !amount}
        submit={simulated ? 'Start simulation' : 'Continue to card setup'}
        onSave={async (data) => {
          await write(
            'online',
            {
              action: 'enroll',
              revision: payments.revision,
              feeId: selected,
              totalMinor: total,
              cycles,
              starts,
              consent: data.has('consent'),
              retry: data.has('retry'),
            },
            'POST',
            simulated ? 'Simulated plan started' : 'Finish card setup with Stripe',
          )
          if (!simulated) redirect(selected)
          close()
        }}
      >
        <label>
          Outstanding fee
          <select
            required
            data-focus
            value={selected}
            onChange={(e) => {
              select(e.target.value)
              change(2)
            }}
          >
            {fees.map((f) => (
              <option key={f.feeId} value={f.feeId}>
                {names.get(f.studentId) || f.studentId} · {f.name} · {f.sessionName} · {f.feeId} ·{' '}
                {money(f.balanceMinor)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Monthly payments
          <select value={cycles} onChange={(e) => change(Number(e.target.value))}>
            {Array.from({ length: Math.max(0, Math.min(12, total) - 1) }, (_, i) => (
              <option value={i + 2} key={i + 2}>
                {i + 2}
              </option>
            ))}
          </select>
        </label>
        <label>
          First payment (UTC)
          <input
            required
            type="date"
            value={starts}
            min={info.today}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <div className="online-summary">
          <strong>{money(total)} total</strong>
          <p>
            {cycles - 1} × {money(amount)}, then a final payment of {money(total - (cycles - 1) * amount)}.
          </p>
          <small>
            Payments run monthly from {starts ? displayDate(starts) : 'the chosen date'}, or on the last day
            of shorter months. Cancel before the next due date to stop future payments. The unpaid balance
            remains due.
          </small>
        </div>
        <p>
          {simulated
            ? 'Simulation only. The school runs the schedule in Online payments. No card is needed and no money moves.'
            : demo
              ? 'Use a sample card for this Stripe schedule. No money moves.'
              : 'The school will charge your card automatically on or after each due date. Complete setup with Stripe to activate this plan. Stripe handles card details.'}
        </p>
        {!simulated && (
          <label className="online-switch">
            <input name="retry" type="checkbox" />
            Allow up to two retries for temporary declines, first after 2 days and again 5 days later.
          </label>
        )}
        <label key={[selected, total, starts, cycles].join('/')} className="online-switch">
          <input type="checkbox" required name="consent" />
          {simulated ? 'I agree to simulate this schedule.' : 'I authorize these automatic card payments.'}
        </label>
      </SubmitForm>
    </Modal>
  )
}
export function SettlementTools(props: Props) {
  const { admin, info, session, names, payments, write, demo } = props
  const [enroll, setEnroll] = useState(false)
  const [redirect, setRedirect] = useState('')
  const [cancel, setCancel] = useState<Plan>()
  const [run, setRun] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const checked = useRef(false)
  const inSession = (row: { sessionId: string }) => !session || session === row.sessionId
  const plans = info.plans.filter(inSession)
  const eligible = payments.balances.filter((b) => inSession(b) && !b.pending && b.balanceMinor >= 2)
  const close = () => {
    setEnroll(false)
    setCancel(undefined)
    setRun(false)
  }
  async function activate(planId: string) {
    setError('')
    setChecking(true)
    try {
      await write('online', { action: 'activatePlan', planId }, 'POST', 'Card setup checked')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setChecking(false)
    }
  }
  useEffect(() => {
    if (redirect) {
      const plan = info.plans.find((p) => p.feeId === redirect && p.setupUrl)
      if (plan?.setupUrl) window.location.assign(plan.setupUrl)
      return
    }
    const url = new URL(window.location.href)
    const id = url.searchParams.get('setup')
    if (admin || !id || checked.current) return
    checked.current = true
    url.searchParams.delete('setup')
    window.history.replaceState(null, '', url)
    if (info.plans.some((p) => p.status === 'Setup' && p.id === id)) void activate(id)
  }, [info, admin, redirect])
  if (!admin && !payments.installments && !plans.length) return null
  const latest = info.history?.find((e) => e.label === 'Reconciliation')
  return (
    <section className="panel plans">
      <div className="online-toolbar">
        <div>
          <h2>{admin ? 'Payment reconciliation' : 'Automatic payments'}</h2>
          <small>
            {admin
              ? [
                  info.scheduled ? 'Daily scheduler configured' : 'Manual runs available',
                  info.webhook ? 'Stripe webhooks configured' : 'Webhooks off',
                ].join(' · ')
              : demo && payments.card
                ? 'Use a Stripe sample card. No money moves.'
                : demo
                  ? 'Try a monthly plan without a card. All installments are simulated.'
                  : 'Spread a fee over 2 to 12 monthly card payments.'}
          </small>
        </div>
        {admin ? (
          <button className="secondary" onClick={() => setRun(true)}>
            <RefreshCw size={16} /> Reconcile now
          </button>
        ) : payments.installments && eligible.length > 0 ? (
          <button className="secondary" onClick={() => setEnroll(true)}>
            <CalendarClock size={16} /> New installment plan
          </button>
        ) : null}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {admin && !!info.history?.length && (
        <details>
          <summary>Recent activity{latest ? ' · ' + latest.detail : ''}</summary>
          <ol>
            {info.history.map((e) => (
              <li key={e.id}>
                <time dateTime={e.created}>{new Date(e.created).toLocaleString()}</time>
                <span>
                  <b>{e.label}</b> · {e.detail}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {admin && plans.length > 0 && <h3>Installment plans</h3>}
      {plans.map((p) => {
        const open = ['Setup', 'Active', 'Paused'].includes(p.status)
        return (
          <div className="online-row plan-row" key={p.id}>
            <div>
              <b>
                {names.get(p.studentId) || p.studentId} · {p.name}
              </b>
              <small>
                {p.sessionName} · {p.feeId} · {p.currency} {displayAmount(p.totalMinor)}
                {p.simulated ? ' · Simulation' : ''}
              </small>
              {p.note && <p>{p.note}</p>}
            </div>
            <div>
              <b>
                {p.completed} of {p.cycles} paid
              </b>
              {open && (
                <small>
                  {p.currency} {displayAmount(p.amountMinor)} {p.nextAttempt ? 'retry' : 'due'}{' '}
                  {displayDate(p.nextAttempt || p.due)}
                </small>
              )}
            </div>
            <span
              className={
                'online-badge ' +
                (p.status === 'Active' || p.status === 'Completed'
                  ? 'Approved'
                  : p.status === 'Cancelled'
                    ? 'Voided'
                    : 'Pending')
              }
            >
              {p.status}
            </span>
            <div className="online-actions">
              {p.setupUrl && (
                <button className="text-btn" onClick={() => window.location.assign(p.setupUrl!)}>
                  Open card setup
                </button>
              )}
              {p.status === 'Setup' && (
                <button className="text-btn" disabled={checking} onClick={() => activate(p.id)}>
                  Check setup
                </button>
              )}
              {open && (
                <button className="text-btn" onClick={() => setCancel(p)}>
                  Cancel plan
                </button>
              )}
            </div>
          </div>
        )
      })}
      {enroll && eligible.length > 0 && (
        <Enroll {...props} fees={eligible} close={close} redirect={setRedirect} />
      )}
      {cancel && (
        <Modal title="Cancel automatic payments?" close={close}>
          <SubmitForm
            close={close}
            submit="Stop payments"
            danger
            onSave={async () => {
              await write(
                'online',
                {
                  action: 'cancelPlan',
                  planId: cancel.id,
                  completed: cancel.completed,
                },
                'POST',
                'Plan stopped',
              )
              close()
            }}
          >
            <p>
              {cancel.name} · {cancel.feeId} · {cancel.sessionName}
            </p>
            <p>
              This stops future payments. Completed payments stay on the account and any remaining balance is
              still due.
            </p>
          </SubmitForm>
        </Modal>
      )}
      {run && (
        <Modal title="Reconcile all sessions?" close={close}>
          <SubmitForm
            close={close}
            submit="Run reconciliation"
            onSave={async () => {
              await write('online', { action: 'reconcile' }, 'POST', 'Reconciliation finished')
              close()
            }}
          >
            <p>
              Check card payments, process pending refunds and {demo ? 'simulate' : 'collect'} authorized
              installments due across all sessions. Transfers still require manual review.
            </p>
            <small>Each run checks up to 15 items. Open Recent activity to see any remaining items.</small>
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}
export function Refund({
  row,
  write,
  demo,
  onError,
}: {
  row: PaymentRequest
  write: Write
  demo: boolean
  onError: (msg: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const fullAmount = (row.refundableMinor / 100).toFixed(2)
  const [value, setValue] = useState(fullAmount)
  const refundMinor = amountPattern.test(value) ? parseAmount(value) : 0
  const valid = refundMinor > 0 && refundMinor <= row.refundableMinor
  const partial = refundMinor < row.refundableMinor
  const close = () => {
    setOpen(false)
    setValue(fullAmount)
  }
  async function check() {
    setBusy(true)
    onError('')
    try {
      await write('online', { action: 'submitRefund', requestId: row.id }, 'POST', 'Refund status checked')
    } catch (err) {
      onError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (row.refundStatus === 'Pending')
    return (
      <button className="text-btn" disabled={busy} onClick={check}>
        Check refund
      </button>
    )
  if (row.refundStatus) return null
  const bank = row.method === 'transfer'
  return (
    <>
      <button className="text-btn" onClick={() => setOpen(true)}>
        Refund
      </button>
      {open && (
        <Modal title="Refund payment" close={close}>
          <SubmitForm
            close={close}
            submit={bank ? 'Record refund' : row.simulated ? 'Simulate refund' : 'Issue refund'}
            disabled={!valid}
            danger
            onSave={async (data) => {
              await write(
                'online',
                {
                  action: 'refund',
                  requestId: row.id,
                  amountMinor: row.refundableMinor,
                  refundMinor,
                  paymentId: row.paymentId,
                  reason: data.get('reason'),
                  bankReference: data.get('bankReference'),
                  confirm: data.has('confirm'),
                },
                'POST',
                bank || row.simulated ? 'Refund recorded' : 'Refund queued',
              )
              close()
              if (!bank && !row.simulated) await check()
            }}
          >
            <div className="online-summary">
              <strong>
                {row.currency} {displayAmount(row.refundableMinor)} available · {row.paymentId}
              </strong>
              <small>
                {row.name} · {row.sessionName} · {row.feeId} · {row.payer}
              </small>
            </div>
            <p>
              {bank
                ? 'Return the funds through the bank or wallet before recording the refund.'
                : demo
                  ? row.simulated
                    ? 'This is a simulation. No money moves.'
                    : 'Stripe will process the refund in its sandbox. No money moves.'
                  : 'Stripe will refund the original card. This cannot be undone.'}{' '}
              Cancel any open plan for this fee first.
            </p>
            <label>
              Refund amount ({row.currency})
              <input
                name="amount"
                inputMode="decimal"
                required
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <small aria-live="polite">
              {valid
                ? partial
                  ? 'A replacement receipt will show the remaining payment of ' +
                    row.currency +
                    ' ' +
                    displayAmount(row.refundableMinor - refundMinor) +
                    '.'
                  : 'The receipt will be voided and the balance restored.'
                : 'Enter a positive amount up to ' +
                  displayAmount(row.refundableMinor) +
                  ' with at most two decimal places.'}
            </small>
            <label>
              Reason shared with payer
              <input data-focus name="reason" required maxLength={240} />
            </label>
            {bank && (
              <label>
                Bank refund reference
                <input name="bankReference" required maxLength={80} />
              </label>
            )}
            <label className="online-switch">
              <input key={value} name="confirm" type="checkbox" required />
              {partial
                ? bank
                  ? 'I have returned this amount.'
                  : 'I confirm this partial refund.'
                : bank
                  ? 'I have returned the full payment.'
                  : 'I confirm the full refund.'}
            </label>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}
