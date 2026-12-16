import { useEffect, useRef, useState } from 'react'
import { CreditCard, Landmark, Search, Settings2 } from 'lucide-react'
import { amountPattern, displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import type { Actions, Write } from './model'
import { Empty, Modal } from './ui'
import { SettlementTools, Refund, type SettlementState } from './settlement'
import { StripeWallet, type WalletCard } from './stripe-wallet'
import { StripeReports, PaymentStatement } from './stripe-reports'
import './online.css'

interface Charge {
  feeId: string
  studentId: string
  name: string
  sessionId: string
  sessionName: string
}
export interface Balance extends Charge {
  dueDate: string
  balanceMinor: number
  pending: boolean
}
export interface PaymentRequest extends Charge {
  checkoutRequest?: string
  checkoutTotal?: number
  disputeStatus?: string
  id: string
  method: 'card' | 'transfer'
  currency: string
  amountMinor: number
  reference: string
  status: 'Pending' | 'Approved' | 'Declined' | 'Expired' | 'Voided' | 'Refunded' | 'Chargeback'
  refundStatus: 'Pending' | 'Failed' | 'Refunded' | null
  refundReason: string | null
  refundReference: string | null
  refundableMinor: number
  refundMinor: number | null
  refundHistory?: {
    paymentId: string
    chargeback?: number
    replacementId: string
    amountMinor: number
    reason: string
    reference: string | null
    completed: string
  }[]
  simulated: number
  paymentId: string | null
  checkoutUrl: string | null
  returnToken: string | null
  payer: string | null
  createdAt: string
  resolvedAt: string | null
  note: string
}
export interface Payments extends SettlementState {
  currency: string
  revision: number
  instructions: string
  transfer: boolean
  card: boolean
  simulateCards: boolean
  walletCards?: WalletCard[]
  cardAvailable?: boolean
  balances: Balance[]
  requests: PaymentRequest[]
}
export interface OnlineState {
  online?: Payments
}

interface DialogProps {
  write: Write
  close: () => void
  payments: Payments
  demo: boolean
}
const currencies = [
  'PKR',
  'USD',
  'EUR',
  'GBP',
  'INR',
  'AED',
  'AUD',
  'CAD',
  'SAR',
  'BDT',
  'ZAR',
  'NGN',
  'KES',
  'PHP',
  'SGD',
  'MYR',
  'NZD',
]

function Settings({ write, close, payments, demo }: DialogProps) {
  const [transfer, setTransfer] = useState(payments.transfer)
  const [stripe, setStripe] = useState(payments.card)
  const [simulation, setSimulation] = useState(payments.simulateCards)
  const locked = payments.currencyLocked
  return (
    <Modal title="Payment settings" close={close}>
      <SubmitForm
        close={close}
        submit="Save settings"
        onSave={async (data) => {
          await write(
            'online',
            {
              action: 'configure',
              revision: payments.revision,
              currency: locked ? payments.currency : data.get('currency'),
              transfer,
              instructions: data.get('instructions'),
              card: data.has('card'),
              simulateCards: simulation,
              installments: data.has('installments'),
            },
            'POST',
            'Payment settings saved',
          )
          close()
        }}
      >
        <label>
          School fee currency
          <select name="currency" required data-focus disabled={locked} defaultValue={payments.currency}>
            <option value="">Choose a currency</option>
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <small>
            {locked
              ? 'The currency is locked to preserve existing payment records and balances.'
              : 'Choose the currency of your existing fees. Manual receipts also lock this setting.'}
          </small>
        </label>
        <label className="online-switch">
          <input type="checkbox" checked={transfer} onChange={(e) => setTransfer(e.target.checked)} />
          Bank or mobile transfer
        </label>
        <label>
          Transfer instructions
          <input
            name="instructions"
            maxLength={500}
            defaultValue={payments.instructions}
            required={transfer}
            placeholder="Bank or wallet name, account and payment details"
          />
          <small>Share only receiving details. You must verify each transfer before issuing a receipt.</small>
        </label>
        <div>
          <label className="online-switch">
            <input
              type="checkbox"
              name="card"
              checked={stripe}
              onChange={(event) => {
                setStripe(event.target.checked)
                setSimulation(false)
              }}
              disabled={!payments.cardAvailable}
            />
            Stripe Checkout
          </label>
          <small>
            {payments.cardAvailable
              ? demo
                ? 'Stripe sandbox · No money moves. Use a sample card.'
                : 'Families can pay some or all of a fee by card.'
              : 'Set a ' +
                (demo ? 'sandbox' : 'live') +
                ' STRIPE_SECRET_KEY and a secure school URL on the server to enable card payments.'}
          </small>
        </div>
        {demo && (
          <div>
            <label className="online-switch">
              <input
                type="checkbox"
                checked={simulation}
                onChange={(event) => {
                  setSimulation(event.target.checked)
                  setStripe(false)
                }}
              />
              Simulate card payments
            </label>
            <small>
              Try one-time payments and refunds locally. No money moves. Enabling this turns off Stripe
              Checkout.
            </small>
          </div>
        )}
        <div>
          <label className="online-switch">
            <input type="checkbox" name="installments" defaultChecked={payments.installments} />
            Monthly installment plans
          </label>
          <small>
            {demo
              ? 'Enable Stripe Checkout to collect scheduled installments in the sandbox. Otherwise, receipts are simulated locally.'
              : 'Requires Stripe Checkout and a daily scheduler. Parents must authorize the schedule and card with Stripe.'}
          </small>
        </div>
        <small>Use Refund on an approved Stripe payment to return funds to the original card.</small>
      </SubmitForm>
    </Modal>
  )
}

function Pay({
  payments,
  demo,
  write,
  close,
  fee,
  redirect,
}: DialogProps & { fee: Balance; redirect: () => void }) {
  const [card, setCard] = useState(payments.card || payments.simulateCards)
  const simulate = card && payments.simulateCards
  const [value, setValue] = useState((fee.balanceMinor / 100).toFixed(2))
  const minor = amountPattern.test(value) ? parseAmount(value) : 0
  const maximum = card && !simulate ? Math.min(fee.balanceMinor, 99999999) : fee.balanceMinor
  const valid = minor > 0 && minor <= maximum
  return (
    <Modal title="Pay fee" close={close}>
      <SubmitForm
        close={close}
        submit={simulate ? 'Simulate payment' : card ? 'Continue to Stripe' : 'Submit transfer'}
        disabled={!valid}
        onSave={async (data) => {
          await write(
            'online',
            {
              action: 'submit',
              method: card ? 'card' : 'transfer',
              simulate,
              revision: payments.revision,
              feeId: fee.feeId,
              amountMinor: minor,
              expectedBalanceMinor: fee.balanceMinor,
              reference: data.get('reference'),
            },
            'POST',
            simulate ? 'Simulated payment recorded' : card ? undefined : 'Transfer submitted for review',
          )
          if (card && !simulate) redirect()
          close()
        }}
      >
        <div className="online-summary">
          <strong>
            {fee.name} · {payments.currency} {displayAmount(fee.balanceMinor)}
          </strong>
          <small>
            {fee.sessionName} · {fee.studentId} · {fee.feeId} · Due {displayDate(fee.dueDate)}
          </small>
        </div>
        {(payments.card || payments.simulateCards) && payments.transfer && (
          <label>
            Payment method
            <select value={card ? 'card' : 'transfer'} onChange={(e) => setCard(e.target.value === 'card')}>
              <option value="card">{payments.simulateCards ? 'Simulated card' : 'Card via Stripe'}</option>
              <option value="transfer">Bank or mobile transfer</option>
            </select>
          </label>
        )}
        <label>
          {card ? 'Amount to pay' : 'Amount sent'} ({payments.currency})
          <input
            name="amount"
            inputMode="decimal"
            required
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <small aria-live="polite">
          {valid
            ? 'Balance after payment · ' + payments.currency + ' ' + displayAmount(fee.balanceMinor - minor)
            : 'Enter a positive amount up to ' + displayAmount(maximum) + ' with at most two decimal places.'}
        </small>
        {simulate ? (
          <p>Simulated card payment. No card details are required and no money moves.</p>
        ) : card ? (
          <p>
            {demo ? 'Use a Stripe sample card. No money moves. ' : ''}Stripe handles your card details. Return
            here after payment to confirm the receipt.
          </p>
        ) : (
          <>
            <div className="online-summary">
              <b>Transfer to the school</b>
              <p>{payments.instructions}</p>
            </div>
            <label>
              Transaction reference
              <input
                name="reference"
                maxLength={70}
                required
                placeholder="Enter your bank or wallet transaction ID"
              />
            </label>
            <small>
              Submit each transfer once. Check your receipts first if the school office already recorded it.
              Never enter a PIN, password or card number.
            </small>
          </>
        )}
      </SubmitForm>
    </Modal>
  )
}

function Combined({
  payments,
  write,
  close,
  fees,
  names,
  redirect,
  demo,
}: DialogProps & {
  fees: Balance[]
  names: Map<string, string>
  redirect: (id: string) => void
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const picked = fees.filter((fee) => fee.feeId in values)
  const allocations = picked.map((fee) => ({
    feeId: fee.feeId,
    expectedBalanceMinor: fee.balanceMinor,
    amountMinor: amountPattern.test(values[fee.feeId]) ? parseAmount(values[fee.feeId]) : 0,
  }))
  const total = allocations.reduce((sum, line) => sum + line.amountMinor, 0)
  const valid =
    picked.length >= 2 &&
    picked.length <= 30 &&
    total <= 99999999 &&
    allocations.every((line) => line.amountMinor > 0 && line.amountMinor <= line.expectedBalanceMinor)
  const simulate = payments.simulateCards
  return (
    <Modal title="Pay multiple fees" close={close}>
      <SubmitForm
        close={close}
        disabled={!valid}
        submit={simulate ? 'Simulate payment' : 'Continue to Stripe'}
        onSave={async () => {
          await write(
            'online',
            {
              action: 'submit',
              method: 'card',
              simulate,
              revision: payments.revision,
              allocations,
              amountMinor: total,
            },
            'POST',
          )
          if (!simulate) redirect(allocations[0].feeId)
          close()
        }}
      >
        <p>
          Choose 2 to 30 fees across your children. Enter the amount to pay on each. One card payment creates
          a separate receipt for each fee.
        </p>
        {fees.map((fee) => {
          const id = fee.feeId
          const selected = id in values
          const set = (value: string) => setValues({ ...values, [id]: value })
          const name = (names.get(fee.studentId) || fee.studentId) + ' · ' + fee.name
          return (
            <div className="online-summary" key={id}>
              <label className="online-switch">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={(e) => {
                    if (e.target.checked) set((fee.balanceMinor / 100).toFixed(2))
                    else {
                      const next = { ...values }
                      delete next[id]
                      setValues(next)
                    }
                  }}
                />
                {name}
              </label>
              <small>
                {fee.sessionName} · {id} · {payments.currency} {displayAmount(fee.balanceMinor)} due{' '}
                {displayDate(fee.dueDate)}
              </small>
              {selected && (
                <label>
                  Amount to pay ({payments.currency})
                  <input
                    aria-label={name + ' · ' + id + ' amount'}
                    inputMode="decimal"
                    required
                    value={values[id]}
                    onChange={(e) => set(e.target.value)}
                  />
                </label>
              )}
            </div>
          )
        })}
        <div aria-live="polite" className="online-summary">
          <strong>
            {picked.length} fees · {payments.currency} {displayAmount(total)}
          </strong>
          {!valid && picked.length >= 2 && (
            <p>
              Select up to 30 fees and enter a positive amount up to each balance, with a total up to
              999,999.99.
            </p>
          )}
          {demo && (
            <small>
              {simulate ? 'Simulation only.' : 'Stripe sandbox. Use a sample card.'} No money moves.
            </small>
          )}
        </div>
      </SubmitForm>
    </Modal>
  )
}
function Review({ payments, write, close, row }: DialogProps & { row: PaymentRequest }) {
  const [action, setAction] = useState('')
  const card = row.method === 'card'
  const balance = payments.balances.find((b) => b.feeId === row.feeId)?.balanceMinor || 0
  return (
    <Modal title={card ? 'Check card payment' : 'Review transfer'} close={close}>
      <SubmitForm
        close={close}
        disabled={!action}
        danger={action === 'decline' || action === 'expire'}
        submit={card ? 'Check with Stripe' : 'Save decision'}
        onSave={async (data) => {
          await write(
            'online/' + row.id,
            { action, note: data.get('note') },
            'PATCH',
            'Payment status updated',
          )
          close()
        }}
      >
        <div className="online-summary">
          <strong>
            {row.name} · {row.currency} {displayAmount(row.amountMinor)}
          </strong>
          <p>
            {row.sessionName} · {row.feeId} · {row.studentId}
          </p>
          {!!row.payer && <p>Submitted by {row.payer}</p>}
          {!!row.reference && (
            <p>
              Reference · <b>{row.reference}</b>
            </p>
          )}
          <small>
            Outstanding balance · {row.currency} {displayAmount(balance)}
          </small>
        </div>
        {card ? (
          <>
            {row.checkoutTotal && (
              <p>
                Checking or closing this checkout applies to all fees in {row.checkoutRequest} ·{' '}
                {row.currency} {displayAmount(row.checkoutTotal)}.
              </p>
            )}
            <p>
              Stripe will confirm any completed payment before a receipt is issued. Closing an unpaid checkout
              releases the fee for another payment.
            </p>
            <label>
              Action
              <select required data-focus value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="">Choose an action</option>
                <option value="verify">Verify payment</option>
                <option value="expire">Close unpaid checkout</option>
              </select>
            </label>
          </>
        ) : (
          <>
            <p>
              {balance < row.amountMinor
                ? 'The transfer exceeds the remaining balance. Resolve the difference with the payer before approving.'
                : 'Match the amount and reference against the school account. Approving issues a receipt and updates the fee.'}
            </p>
            <label>
              Decision
              <select required data-focus value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="">Choose a decision</option>
                <option value="approve" disabled={balance < row.amountMinor}>
                  Approve verified transfer
                </option>
                <option value="decline">Decline</option>
              </select>
            </label>
            <label>
              Response to payer
              <input
                name="note"
                required={action === 'decline'}
                maxLength={300}
                placeholder={action === 'decline' ? 'Explain why it was declined' : 'Optional note'}
              />
            </label>
          </>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Online({ school, write }: Actions) {
  const [settings, setSettings] = useState(false)
  const [fee, setFee] = useState<Balance>()
  const [combined, setCombined] = useState(false)
  const [review, setReview] = useState<PaymentRequest>()
  const [redirect, setRedirect] = useState('')
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [session, setSession] = useState('')
  const [error, setError] = useState('')
  const checked = useRef(false)
  const payments = school.online
  const hash = window.location.hash
  const admin = school.user.role === 'admin'
  useEffect(() => {
    if (!payments || admin || !hash.startsWith('#online?')) return
    const id = new URLSearchParams(hash.split('?')[1]).get('fee')
    if (!id) return
    window.history.replaceState(null, '', '#online')
    const selected = payments.balances.find((b) => b.feeId === id)
    if (!selected || selected.pending || !payments.card) {
      setError(
        'This fee is no longer available for card payment. Check the current balance and pending payments.',
      )
      return
    }
    setFee(selected)
  }, [hash, payments, admin])
  useEffect(() => {
    if (!payments || admin) return
    if (redirect) {
      const row = payments.requests.find((r) => r.feeId === redirect && r.checkoutUrl)
      if (row?.checkoutUrl) window.location.assign(row.checkoutUrl)
      return
    }
    const url = new URL(window.location.href)
    const token = url.searchParams.get('payment')
    if (!token || checked.current) return
    checked.current = true
    url.searchParams.delete('payment')
    window.history.replaceState(null, '', url)
    const row = payments.requests.find((r) => r.returnToken === token && r.status === 'Pending')
    if (row)
      void write('online/' + row.id, { action: 'verify' }, 'PATCH', 'Card payment checked').catch((err) =>
        setError(err.message),
      )
  }, [admin, payments, redirect, write])
  if (!payments) return null
  const enabled = payments.transfer || payments.card || payments.simulateCards
  const plansEnabled = !!payments.installments
  const sessions = new Map(
    [...payments.balances, ...payments.requests, ...(payments.settlement?.plans || [])].map((r) => [
      r.sessionId,
      r.sessionName,
    ]),
  )
  const inSession = (row: Charge) => !session || row.sessionId === session
  const balances = payments.balances.filter(inSession)
  const available = balances.filter((b) => !b.pending)
  const names = new Map(school.students.map((s) => [s.id, s.name]))
  const name = (r: Charge) => names.get(r.studentId) || r.studentId
  const rows = payments.requests.filter(
    (r) =>
      inSession(r) &&
      (!status ||
        status === r.status ||
        (status === 'Partially refunded' && r.status === 'Approved' && r.refundHistory?.length)) &&
      [
        r.id,
        r.feeId,
        r.name,
        name(r),
        r.studentId,
        r.reference,
        r.payer,
        r.paymentId,
        r.refundReference,
        ...(r.refundHistory || []).flatMap((item) => [item.paymentId, item.reference]),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const pending = payments.requests.filter((r) => inSession(r) && r.status === 'Pending').length
  const props = {
    write,
    payments,
    demo: school.demo,
    close: () => {
      setCombined(false)
      setSettings(false)
      setFee(undefined)
      setReview(undefined)
    },
  }
  return (
    <>
      <div className="page-head online-head">
        <h1>Online payments</h1>
        {admin && (
          <button className="primary" onClick={() => setSettings(true)}>
            <Settings2 size={17} /> Payment settings
          </button>
        )}
      </div>
      <div className="online-page">
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <section className="panel online-methods">
          <div className="entry-icon tone mint">
            {payments.card ? <CreditCard size={21} /> : <Landmark size={21} />}
          </div>
          <div>
            <h2>
              {enabled || plansEnabled
                ? [
                    payments.transfer && 'Bank or mobile transfer',
                    payments.card && (school.demo ? 'Stripe sandbox' : 'Stripe Checkout'),
                    payments.simulateCards && 'Simulated cards',
                    plansEnabled &&
                      (school.demo && !payments.card ? 'Simulated installments' : 'Monthly installments'),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'Payments are off'}
            </h2>
            <small>
              {admin
                ? enabled || plansEnabled
                  ? payments.currency + ' · ' + pending + ' pending for review'
                  : 'Choose a currency and payment methods in Payment settings.'
                : enabled
                  ? 'Submit a payment against an outstanding fee.'
                  : plansEnabled
                    ? 'Split an outstanding fee into monthly payments.'
                    : 'Contact the school to arrange payment.'}
            </small>
          </div>
          <select aria-label="Payment session" value={session} onChange={(e) => setSession(e.target.value)}>
            <option value="">All sessions</option>
            {[...sessions].map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </select>
        </section>
        {payments.settlement && (
          <SettlementTools
            payments={payments}
            info={payments.settlement}
            write={write}
            admin={admin}
            demo={school.demo}
            session={session}
            names={names}
          />
        )}
        {admin && payments.settlement?.reports && (
          <StripeReports
            reports={payments.settlement.reports}
            payments={payments}
            write={write}
            demo={school.demo}
          />
        )}
        {!admin && (
          <section className="panel">
            <div className="online-toolbar">
              <h2>Outstanding fees</h2>
              {school.user.role === 'parent' &&
                (payments.card || payments.simulateCards) &&
                available.length >= 2 && (
                  <button className="secondary" onClick={() => setCombined(true)}>
                    Pay multiple fees
                  </button>
                )}
            </div>
            {balances.map((b) => (
              <div key={b.feeId} className="online-row online-charge">
                <div>
                  <b>
                    {b.name} · {name(b)}
                  </b>
                  <small>
                    {b.sessionName} · {b.feeId} · Due {displayDate(b.dueDate)}
                  </small>
                </div>
                <b>
                  {payments.currency} {displayAmount(b.balanceMinor)}
                </b>
                {b.pending ? (
                  <span className="online-badge Pending">Pending</span>
                ) : enabled || !plansEnabled ? (
                  <button className="secondary" disabled={!enabled} onClick={() => setFee(b)}>
                    Pay fee
                  </button>
                ) : (
                  <span className="online-badge">Unpaid</span>
                )}
              </div>
            ))}
            {!balances.length && <Empty title="No outstanding fees" />}
          </section>
        )}
        <StripeWallet school={school} write={write} />
        <section className="panel">
          <div className="online-toolbar">
            <div>
              <h2>{admin ? 'Payment requests' : 'My payments'}</h2>
              <PaymentStatement payments={payments} names={names} />
            </div>
            <label className="filter-search">
              <Search size={16} />
              <input
                aria-label="Search payments"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search payments"
              />
            </label>
            <select aria-label="Payment status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {[
                'Pending',
                'Approved',
                'Declined',
                'Expired',
                'Voided',
                'Refunded',
                'Chargeback',
                'Partially refunded',
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          {rows.map((r) => (
            <div className="online-row" key={r.id}>
              <div>
                <b>
                  {name(r)} · {r.name}
                </b>
                <small>
                  {r.sessionName} · {r.id} · {displayDate(r.createdAt.slice(0, 10))}
                </small>
                {!!r.reference && (
                  <small>
                    {r.simulated ? 'Simulation' : r.method === 'card' ? 'Stripe' : 'Transfer'} · {r.reference}
                  </small>
                )}
                {r.checkoutTotal && (
                  <small>
                    Combined checkout · {r.checkoutRequest} · {r.currency} {displayAmount(r.checkoutTotal)}
                  </small>
                )}
                {r.disputeStatus && <p>Card dispute · {r.disputeStatus.replaceAll('_', ' ')}</p>}
                {r.note && <p>{r.note}</p>}
                {r.refundHistory && (
                  <details className="refund-list">
                    <summary>
                      {r.refundHistory.some((i) => i.chargeback)
                        ? 'Payment reversals'
                        : r.status === 'Approved'
                          ? 'Partially refunded'
                          : 'Previous refunds'}{' '}
                      · {r.currency}{' '}
                      {displayAmount(r.refundHistory.reduce((sum, item) => sum + item.amountMinor, 0))}
                    </summary>
                    {r.refundHistory.map((item) => (
                      <p key={item.paymentId}>
                        {displayDate(item.completed.slice(0, 10))} · {r.currency}{' '}
                        {displayAmount(item.amountMinor)} · {item.reason}
                        <small>
                          {item.paymentId} → {item.replacementId}
                          {item.reference && ' · ' + item.reference}
                        </small>
                      </p>
                    ))}
                  </details>
                )}
                {r.refundStatus && (
                  <p>
                    {r.status === 'Chargeback'
                      ? 'Chargeback'
                      : r.refundStatus === 'Refunded'
                        ? 'Refund'
                        : 'Refund ' + r.refundStatus.toLowerCase()}{' '}
                    · {r.refundReason}
                    <small>
                      {r.currency} {displayAmount(r.refundMinor ?? r.amountMinor)}
                    </small>
                  </p>
                )}
                {!!r.refundReference && <small>Refund reference · {r.refundReference}</small>}
              </div>
              <div>
                <b>
                  {r.currency} {displayAmount(r.amountMinor)}
                </b>
                <small>{r.paymentId || (r.method === 'card' ? 'Stripe Checkout' : 'Transfer')}</small>
                {!!r.refundHistory && r.status === 'Approved' && (
                  <small>
                    Net paid · {r.currency} {displayAmount(r.refundableMinor)}
                  </small>
                )}
              </div>
              <span className={'online-badge ' + r.status}>{r.status}</span>
              <div className="online-actions">
                {admin && r.status === 'Approved' && (!r.disputeStatus || r.refundStatus === 'Pending') && (
                  <Refund key={r.paymentId} row={r} demo={school.demo} write={write} onError={setError} />
                )}
                {r.checkoutUrl && (
                  <button className="text-btn" onClick={() => window.location.assign(r.checkoutUrl!)}>
                    Resume
                  </button>
                )}
                {r.status === 'Pending' && (admin || r.method === 'card') && (
                  <button className="text-btn" onClick={() => setReview(r)}>
                    {r.method === 'card' ? 'Check status' : 'Review'}
                  </button>
                )}
              </div>
            </div>
          ))}
          {!rows.length && (
            <Empty
              title={query || status ? 'No matching payments' : 'No payment requests'}
              hint={admin ? 'New submissions will appear here.' : 'Your submitted payments will appear here.'}
            />
          )}
        </section>
      </div>
      {combined && <Combined {...props} fees={available} names={names} redirect={setRedirect} />}
      {settings && <Settings {...props} />}
      {fee && <Pay {...props} fee={fee} redirect={() => setRedirect(fee.feeId)} />}
      {review && <Review {...props} row={review} />}
    </>
  )
}
