import { useState } from 'react'
import { Download } from 'lucide-react'
import type { Write } from './model'
import type { PaymentRequest, Payments } from './online'
import { displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import './stripe-reports.css'

type Cell = string | number | null | undefined
function download(file: string, rows: Cell[][]) {
  const quote = (value: Cell) => {
    let text = String(value ?? '')
    if (typeof value === 'string' && /^\s*[=+@-]/u.test(text)) text = "'" + text
    return '"' + text.replaceAll('"', '""') + '"'
  }
  const csv = rows.map((row) => row.map(quote).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = file + '-' + new Date().toISOString().slice(0, 10) + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function PaymentStatement({ payments, names }: { payments: Payments; names: Map<string, string> }) {
  const cards = payments.walletCards || []
  if (!cards.length && !payments.requests.length) return null
  function exportRows() {
    const rows: Cell[][] = []
    for (const r of payments.requests) {
      const paid = ['Approved', 'Refunded', 'Chargeback'].includes(r.status)
      rows.push([
        r.resolvedAt || r.createdAt,
        r.studentId,
        names.get(r.studentId),
        r.sessionName,
        r.feeId,
        r.id,
        r.checkoutRequest,
        r.paymentId,
        r.simulated ? 'Simulation' : r.method,
        r.status,
        r.currency,
        r.amountMinor / 100,
        paid ? (r.amountMinor - r.refundableMinor) / 100 : 0,
        paid ? r.refundableMinor / 100 : 0,
        r.reference,
        r.disputeStatus,
        r.status === 'Chargeback' ? '' : r.refundStatus,
      ])
    }
    for (const c of cards) {
      const returned =
        (c.refunds?.reduce((sum, r) => sum + (r.status === 'Refunded' ? r.amountMinor : 0), 0) || 0) +
        (c.chargebackMinor || 0)
      rows.push([
        c.createdAt,
        c.studentId,
        names.get(c.studentId),
        '',
        '',
        c.id,
        '',
        c.entryId,
        'Wallet deposit',
        c.status,
        c.currency,
        c.amountMinor / 100,
        returned / 100,
        c.status === 'Approved' ? (c.amountMinor - returned) / 100 : 0,
        '',
        c.disputeStatus,
        c.refunds?.[0]?.status,
      ])
    }
    rows.sort((a, b) => String(b[0]).localeCompare(String(a[0])))
    download('payment-statement', [
      [
        'Date UTC',
        'Student ID',
        'Student',
        'Session',
        'Fee',
        'Request',
        'Combined checkout',
        'Current receipt or credit',
        'Type',
        'Status',
        'Currency',
        'Requested',
        'Reversed',
        'Net paid',
        'Reference',
        'Dispute',
        'Refund status',
      ],
      ...rows,
    ])
  }
  return (
    <button className="text-btn" onClick={exportRows}>
      <Download size={15} /> Download statement · all sessions
    </button>
  )
}

interface StripeLine {
  id: string
  paymentIntent: string
  requests: string
  currency: string
  kind: string
  created: string
  grossMinor: number
  feeMinor: number
  netMinor: number
  payoutId: string | null
}
interface Payout {
  id: string
  status: string
  amountMinor: number
  currency: string
  linkedMinor: number
  complete: number
  arrival: string
  bankDate: string | null
  bankReference: string | null
  matchedBy: string | null
}
interface Dispute {
  id: string
  status: string
  reason: string
  paymentIntent: string
  requests: string
  kind: string
  due: string | null
  amountMinor: number
  currency: string
  posted: string | null
  note: string
}
export interface Reports {
  balances: StripeLine[]
  payouts: Payout[]
  disputes: Dispute[]
  hasMore: boolean
}
const unit = (code: string) =>
  ['ISK', 'UGX'].includes(code)
    ? 2
    : (new Intl.NumberFormat('en', {
        style: 'currency',
        currency: code,
      }).resolvedOptions().maximumFractionDigits ?? 2)
const money = (code: string, n: number) => code + ' ' + (n / 10 ** unit(code)).toFixed(unit(code))

function Chargeback({
  d,
  requests,
  close,
  write,
}: {
  d: Dispute
  requests: PaymentRequest[]
  close: () => void
  write: Write
}) {
  const rows = requests.filter(
    (r) => r.method === 'card' && r.reference === d.paymentIntent && r.refundableMinor > 0,
  )
  return (
    <Modal title="Record chargeback" close={close}>
      <SubmitForm
        submit="Record loss"
        danger
        close={close}
        onSave={async (data) => {
          const allocations = rows
            .map((r) => ({
              id: r.id,
              paymentId: r.paymentId,
              amountMinor: parseAmount(data.get(r.id) || '0'),
            }))
            .filter((a) => a.amountMinor > 0)
          await write(
            'online',
            {
              action: 'postChargeback',
              id: d.id,
              amountMinor: d.amountMinor,
              note: data.get('note'),
              confirm: data.has('confirm'),
              allocations,
            },
            'POST',
            'Chargeback recorded',
          )
          close()
        }}
      >
        <div className="online-summary">
          <strong>{money(d.currency, d.amountMinor)}</strong>
          <small>
            {d.id} · {d.requests}
          </small>
        </div>
        <p>
          {d.kind === 'fee'
            ? 'Allocate the full loss. Each amount reopens that fee and reverses or replaces the original receipt. Cancel active installment plans first.'
            : d.kind === 'wallet'
              ? 'This removes the lost amount from the student wallet.'
              : 'This records the loss against the application payment. Enrollment remains unchanged.'}{' '}
          No refund is sent.
        </p>
        {rows.map((r) => (
          <label key={r.id}>
            {r.studentId} · {r.name} · {r.paymentId} · up to {displayAmount(r.refundableMinor)}
            <input
              inputMode="decimal"
              name={r.id}
              defaultValue={rows.length === 1 ? (d.amountMinor / 100).toFixed(2) : ''}
            />
          </label>
        ))}
        <label>
          Review note
          <input required name="note" maxLength={240} />
        </label>
        <label className="online-switch">
          <input required type="checkbox" name="confirm" /> I verified this loss with Stripe.
        </label>
      </SubmitForm>
    </Modal>
  )
}
function Match({ p, close, write }: { p: Payout; close: () => void; write: Write }) {
  return (
    <Modal title="Match bank deposit" close={close}>
      <SubmitForm
        submit="Match deposit"
        close={close}
        onSave={async (data) => {
          const digits = unit(p.currency)
          const raw = String(data.get('amount')).trim()
          const [whole, decimal = ''] = raw.split('.')
          if (!/^\d+(\.\d+)?$/.test(raw) || decimal.length > digits)
            throw new Error('Enter the exact amount shown on the bank statement.')
          const amountMinor = Number(whole + decimal.padEnd(digits, '0'))
          await write(
            'online',
            {
              action: 'matchPayout',
              id: p.id,
              reference: data.get('reference'),
              date: data.get('date'),
              currency: p.currency,
              amountMinor,
            },
            'POST',
            'Bank deposit matched',
          )
          close()
        }}
      >
        <div className="online-summary">
          <strong>{money(p.currency, p.amountMinor)}</strong>
          <small>
            {p.id} · Expected {displayDate(p.arrival)}
          </small>
        </div>
        <label>
          Bank statement reference
          <input data-focus name="reference" maxLength={100} required />
        </label>
        <label>
          Deposit date
          <input type="date" name="date" required />
        </label>
        <label>
          Amount credited ({p.currency})
          <input name="amount" inputMode="decimal" required />
        </label>
        <small>Matching links the bank deposit to this payout. Fee income is already recorded.</small>
      </SubmitForm>
    </Modal>
  )
}
export function StripeReports({
  reports,
  payments,
  write,
  demo,
}: {
  reports: Reports
  payments: Payments
  write: Write
  demo: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lookup, setLookup] = useState(false)
  const [payout, setPayout] = useState<Payout>()
  const [dispute, setDispute] = useState<Dispute>()
  const { disputes, payouts, balances } = reports
  if (!payments.cardAvailable && !disputes.length && !payouts.length && !balances.length) return null
  const totals = new Map<string, { gross: number; fee: number; net: number }>()
  for (const line of balances) {
    const t = totals.get(line.currency) || { gross: 0, fee: 0, net: 0 }
    t.gross += line.grossMinor
    t.fee += line.feeMinor
    t.net += line.netMinor
    totals.set(line.currency, t)
  }
  async function sync(id?: string, more = false) {
    setError('')
    setBusy(true)
    try {
      await write(
        'online',
        id ? { action: 'syncStripeRecord', id } : { action: 'syncFees', more },
        'POST',
        'Stripe records updated',
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const prefix = demo ? 'stripe-sandbox' : 'stripe'
  const open = disputes.filter((d) => !d.posted && !['won', 'warning_closed', 'prevented'].includes(d.status))
  return (
    <section className="panel plans stripe-reports">
      <div className="online-toolbar">
        <div>
          <h2>Stripe reports</h2>
          <small>
            {demo ? 'Sandbox · ' : ''}All sessions · {open.length} disputes to review ·{' '}
            {payouts.filter((p) => p.status === 'paid' && !p.bankReference).length} unmatched payouts
          </small>
        </div>
        <button className="secondary" onClick={() => setLookup(true)}>
          Find payout or dispute
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {payments.settlement?.webhook && (
        <details>
          <summary>Stripe event subscriptions</summary>
          <p>
            Add missing payment, refund, dispute and payout events to the existing school webhook. Existing
            events stay enabled.
          </p>
          <SubmitForm
            submit="Verify and enable events"
            onSave={() =>
              write('online', { action: 'syncEvents', confirm: true }, 'POST', 'Stripe events verified')
            }
          >
            <label>
              <input type="checkbox" required /> Update this school’s Stripe webhook
            </label>
          </SubmitForm>
        </details>
      )}
      <details>
        <summary>Processing fees · {balances.length} transactions</summary>
        <p>
          Refresh the latest 100 Stripe transactions or load older pages. Only verified school payments and
          related adjustments appear here.
        </p>
        <div className="stripe-buttons">
          <button className="text-btn" disabled={busy} onClick={() => sync()}>
            Refresh fees
          </button>
          {reports.hasMore && (
            <button className="text-btn" disabled={busy} onClick={() => sync(undefined, true)}>
              Load older transactions
            </button>
          )}
          {!!balances.length && (
            <button
              className="text-btn"
              onClick={() =>
                download(prefix + '-fees', [
                  [
                    'Date UTC',
                    'Balance transaction',
                    'Payment intent',
                    'Requests',
                    'Type',
                    'Currency',
                    'Gross',
                    'Stripe fees',
                    'Net',
                    'Payout',
                  ],
                  ...balances.map((l) => [
                    l.created,
                    l.id,
                    l.paymentIntent,
                    l.requests,
                    l.kind,
                    l.currency,
                    l.grossMinor / 10 ** unit(l.currency),
                    l.feeMinor / 10 ** unit(l.currency),
                    l.netMinor / 10 ** unit(l.currency),
                    l.payoutId,
                  ]),
                ])
              }
            >
              Download fee report
            </button>
          )}
        </div>
        {[...totals].map(([code, t]) => (
          <p key={code}>
            <b>{money(code, t.net)} net</b> · Gross {money(code, t.gross)} · Fees {money(code, t.fee)}
          </p>
        ))}
        <ol>
          {balances.map((line) => (
            <li key={line.id}>
              <span>
                <b>{line.requests}</b> · {line.kind} · {displayDate(line.created.slice(0, 10))}
                <small>
                  {line.id} · {line.payoutId || 'Unassigned'}
                </small>
              </span>
              <span>
                Fee {money(line.currency, line.feeMinor)} · Net {money(line.currency, line.netMinor)}
              </span>
            </li>
          ))}
        </ol>
      </details>
      <details>
        <summary>Bank payout reconciliation · {payouts.length}</summary>
        <p>
          Match a paid automatic payout once all transactions add up to the bank deposit. Use Find payout or
          dispute to retrieve a Stripe ID.
        </p>
        {!!payouts.length && (
          <button
            className="text-btn"
            onClick={() =>
              download(prefix + '-payouts', [
                [
                  'Payout',
                  'Status',
                  'Arrival',
                  'Currency',
                  'Stripe amount',
                  'School net',
                  'Fully attributed',
                  'Bank date',
                  'Bank reference',
                  'Matched by',
                ],
                ...payouts.map((p) => [
                  p.id,
                  p.status,
                  p.arrival,
                  p.currency,
                  p.amountMinor / 10 ** unit(p.currency),
                  p.linkedMinor / 10 ** unit(p.currency),
                  p.complete ? 'Yes' : 'No',
                  p.bankDate,
                  p.bankReference,
                  p.matchedBy,
                ]),
              ])
            }
          >
            Download payout statement
          </button>
        )}
        <ol>
          {payouts.map((p) => (
            <li key={p.id}>
              <span>
                <b>
                  {money(p.currency, p.amountMinor)} · {p.status}
                </b>{' '}
                · {displayDate(p.arrival)}
                <small>
                  {p.id} · School net {money(p.currency, p.linkedMinor)}
                </small>
                {p.bankReference && (
                  <small>
                    {p.status === 'paid' && p.complete ? 'Matched' : 'Review bank match'} · {p.bankReference}{' '}
                    · {p.bankDate}
                  </small>
                )}
                {!p.complete && <small>Review the payout breakdown in Stripe.</small>}
              </span>
              {p.status === 'paid' && !!p.complete && !p.bankReference && (
                <button className="text-btn" onClick={() => setPayout(p)}>
                  Match deposit
                </button>
              )}
              <button className="text-btn" disabled={busy} onClick={() => sync(p.id)}>
                Refresh
              </button>
            </li>
          ))}
        </ol>
      </details>
      <details open={open.length > 0}>
        <summary>Disputes and chargebacks · {disputes.length}</summary>
        <p>
          Submit evidence in the Stripe Dashboard before the deadline. Record a loss here only after Stripe
          closes the dispute as lost.
        </p>
        <ol>
          {disputes.map((d) => (
            <li key={d.id}>
              <span>
                <b>
                  {money(d.currency, d.amountMinor)} · {d.status.replaceAll('_', ' ')}
                </b>{' '}
                · {d.reason.replaceAll('_', ' ')}
                <small>
                  {d.id} · {d.requests}
                </small>
                {d.due && d.status.endsWith('needs_response') && (
                  <small>Evidence due {new Date(d.due).toLocaleString()}</small>
                )}
                {d.posted && <small>Loss recorded · {d.note}</small>}
              </span>
              {d.status === 'lost' && !d.posted && (
                <button className="text-btn" onClick={() => setDispute(d)}>
                  Record chargeback
                </button>
              )}
              <button className="text-btn" disabled={busy} onClick={() => sync(d.id)}>
                Refresh
              </button>
            </li>
          ))}
        </ol>
      </details>
      {lookup && (
        <Modal title="Find payout or dispute" close={() => setLookup(false)}>
          <SubmitForm
            submit="Check with Stripe"
            close={() => setLookup(false)}
            onSave={async (data) => {
              await write(
                'online',
                { action: 'syncStripeRecord', id: data.get('id') },
                'POST',
                'Stripe record updated',
              )
              setLookup(false)
            }}
          >
            <label>
              Stripe payout or dispute ID
              <input name="id" data-focus required placeholder="po_… or dp_…" />
            </label>
          </SubmitForm>
        </Modal>
      )}
      {payout && <Match p={payout} close={() => setPayout(undefined)} write={write} />}
      {dispute && (
        <Chargeback
          d={dispute}
          requests={payments.requests}
          close={() => setDispute(undefined)}
          write={write}
        />
      )}
    </section>
  )
}
