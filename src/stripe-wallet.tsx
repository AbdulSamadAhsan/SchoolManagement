import { useEffect, useRef, useState } from 'react'
import { Wallet } from 'lucide-react'
import { amountPattern, displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import type { Actions, Entry, Write } from './model'
import { Modal } from './ui'
import './stripe-wallet.css'

export interface WalletCard {
  id: string
  studentId: string
  amountMinor: number
  currency: string
  createdAt: string
  status: 'Pending' | 'Approved' | 'Expired'
  entryId: string | null
  checkoutUrl: string | null
  returnToken: string | null
  latest?: string
  disputeStatus: string | null
  chargebackMinor: number
  refundableMinor?: number
  refunds?: {
    status: 'Pending' | 'Refunded' | 'Failed'
    amountMinor: number
    reason: string
    created: string
    updated: string
    entryId: string
    reversalId: string | null
    refundKey?: string
    remoteId?: string | null
  }[]
}

const maximum = 99_999_999
const sandbox = 'Stripe sandbox · No money moves. Use a sample card.'

function WalletRefund({
  row,
  name,
  write,
  onError,
  demo,
}: {
  row: WalletCard
  name: string
  write: Write
  onError: (message: string) => void
  demo: boolean
}) {
  const [open, setOpen] = useState<WalletCard>()
  const [value, setValue] = useState('')
  const [queued, setQueued] = useState(false)
  const [busy, setBusy] = useState(false)
  const available = open?.refundableMinor || 0
  const refundMinor = amountPattern.test(value) ? parseAmount(value) : 0
  const valid = refundMinor > 0 && refundMinor <= available
  const close = () => setOpen(undefined)
  const pendingKey = row.refunds?.find((r) => r.status === 'Pending')?.refundKey
  async function submit(refundKey: string) {
    setBusy(true)
    onError('')
    try {
      await write('online', { action: 'submitWalletRefund', refundKey }, 'POST', 'Wallet refund checked')
    } catch (err) {
      onError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  // Wait for the school to commit the hold and return its unique key before
  // requesting a Stripe submission. Reconciliation can resume an interrupted call.
  useEffect(() => {
    if (!queued || !pendingKey) return
    setQueued(false)
    void submit(pendingKey)
  }, [queued, pendingKey])
  if (pendingKey)
    return (
      <button className="text-btn" disabled={busy} onClick={() => submit(pendingKey)}>
        {busy ? 'Checking…' : 'Check refund'}
      </button>
    )
  if (row.disputeStatus || !row.refundableMinor) return null
  return (
    <>
      <button
        className="text-btn"
        onClick={() => {
          setValue(((row.refundableMinor ?? 0) / 100).toFixed(2))
          setOpen(row)
        }}
      >
        Refund to card
      </button>
      {open && (
        <Modal title="Refund wallet deposit" close={close}>
          <SubmitForm
            close={close}
            disabled={!valid}
            danger
            submit="Issue refund"
            onSave={async (form) => {
              await write(
                'online',
                {
                  action: 'refundWallet',
                  checkoutId: open.id,
                  latest: open.latest,
                  refundMinor,
                  reason: form.get('reason'),
                  confirm: form.has('confirm'),
                },
                'POST',
                'Wallet credit reserved',
              )
              close()
              setQueued(true)
            }}
          >
            <div className="online-summary">
              <strong>
                {name} · {open.currency} {displayAmount(available)} available
              </strong>
              <small>
                {open.id} · {open.entryId} · Original deposit {open.currency}{' '}
                {displayAmount(open.amountMinor)}
              </small>
            </div>
            <p>
              The wallet balance will decrease immediately. Stripe returns the money to the original card. If
              Stripe confirms failure, the wallet credit is restored.
            </p>
            {demo && <p className="hint">Stripe sandbox · No money moves.</p>}
            <label>
              Refund amount ({open.currency})
              <input
                name="amount"
                inputMode="decimal"
                data-focus
                required
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <small aria-live="polite">
              {valid
                ? 'The refund is limited to the remaining deposit and available wallet credit.'
                : 'Enter an amount from 0.01 to ' +
                  displayAmount(available) +
                  ' with up to two decimal places.'}
            </small>
            <label>
              Reason shared with payer
              <input required name="reason" maxLength={240} />
            </label>
            <label className="online-switch">
              <input key={value} required name="confirm" type="checkbox" />I confirm this refund to the
              original card.
            </label>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

function Deposit({
  students,
  pending,
  currency,
  demo,
  close,
  fund,
}: {
  students: Entry[]
  pending: Set<string>
  currency: string
  demo: boolean
  close: () => void
  fund: (studentId: string, amountMinor: number) => Promise<void>
}) {
  const [studentId, setStudentId] = useState(students.length === 1 ? students[0].id : '')
  const [value, setValue] = useState('')
  const amount = amountPattern.test(value) ? parseAmount(value) : 0
  const valid = amount > 0 && amount <= maximum
  const choose = students.length > 1
  return (
    <Modal title="Add funds by card" close={close}>
      <SubmitForm
        close={close}
        disabled={!valid || pending.has(studentId) || !students.some((student) => student.id === studentId)}
        submit="Continue to Stripe"
        onSave={() => fund(studentId, amount)}
      >
        {choose ? (
          <label>
            Student wallet
            <select required data-focus value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              <option value="">Choose a student</option>
              {students.map((student) => (
                <option key={student.id} value={student.id} disabled={pending.has(student.id)}>
                  {student.name} · {student.id}
                  {pending.has(student.id) && ' · Pending'}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="online-summary">
            <strong>{students[0].name}</strong>
            <small>Student wallet · {students[0].id}</small>
          </div>
        )}
        <label>
          Amount to add ({currency})
          <input
            name="amount"
            inputMode="decimal"
            placeholder="0.00"
            required
            data-focus={choose ? undefined : true}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={!!value && !valid}
            aria-describedby="wallet-amount-hint"
          />
        </label>
        <small id="wallet-amount-hint" aria-live="polite">
          {valid
            ? 'Deposit amount · ' + currency + ' ' + displayAmount(amount)
            : 'Enter an amount from 0.01 to ' + displayAmount(maximum) + ' with up to two decimal places.'}
        </small>
        <p>
          Stripe handles your card details. Once Stripe confirms payment, the student can use the credit to
          pay school fees.
        </p>
        {demo && <p className="hint">{sandbox}</p>}
      </SubmitForm>
    </Modal>
  )
}

export function StripeWallet({ school, write }: Pick<Actions, 'school' | 'write'>) {
  const panel = useRef<HTMLElement>(null)
  const [deposit, setDeposit] = useState(false)
  const [review, setReview] = useState('')
  const [action, setAction] = useState('verify')
  const [redirect, setRedirect] = useState<{ studentId: string; amountMinor: number }>()
  const [checking, setChecking] = useState('')
  const [error, setError] = useState('')
  const { online, user } = school
  const rows = online?.walletCards
  const admin = user.role === 'admin'
  const students = user.role === 'student' ? [user] : user.role === 'parent' ? school.students : []
  const pending = rows?.filter((row) => row.status === 'Pending') || []
  const pendingIds = new Set(pending.map((row) => row.studentId))
  const canFund =
    !!online?.card && !!online.currency && students.some((student) => !pendingIds.has(student.id))
  const selected = pending.find((row) => row.id === review)
  const names = new Map(school.students.map((student) => [student.id, student.name]))

  useEffect(() => {
    if (!rows) return
    if (redirect) {
      const checkout = rows.find(
        (row) =>
          row.status === 'Pending' &&
          row.studentId === redirect.studentId &&
          row.amountMinor === redirect.amountMinor,
      )
      setRedirect(undefined)
      if (checkout?.checkoutUrl) window.location.assign(checkout.checkoutUrl)
      else setError('Could not open Stripe. Refresh the page to check your deposit.')
      return
    }
    const url = new URL(window.location.href)
    const token = url.searchParams.get('walletPayment')
    const open = url.hash === '#online?wallet=1'
    if (token === null && !open) return
    url.searchParams.delete('walletPayment')
    if (open) url.hash = 'online'
    window.history.replaceState(window.history.state, '', url)
    panel.current?.scrollIntoView({ block: 'center' })
    if (open && !token && canFund) setDeposit(true)
    if (!token || admin) return
    const row = rows.find((r) => r.returnToken === token && r.status === 'Pending')
    if (row) {
      setChecking(row.id)
      void write('online/' + row.id, { action: 'verify' }, 'PATCH', 'Wallet deposit checked')
        .catch((err) => setError(err.message))
        .finally(() => setChecking(''))
    }
  }, [admin, canFund, redirect, rows, write])

  if (!online || !rows || (!online.card && !rows.length)) return null
  const close = () => {
    setDeposit(false)
    setReview('')
  }
  return (
    <section ref={panel} className="panel stripe-wallet" aria-label="Wallet deposits">
      <div className="online-toolbar">
        <div>
          <h2>Wallet deposits</h2>
          <small>
            {admin
              ? 'Stripe Checkout · ' + pending.length + ' pending for review'
              : !online.card
                ? 'New card deposits are unavailable.'
                : school.demo
                  ? sandbox
                  : 'Add prepaid credit for school fees with Stripe.'}
          </small>
        </div>
        {canFund && (
          <button className="secondary" onClick={() => setDeposit(true)}>
            <Wallet size={16} /> Add funds by card
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="wallet-deposits">
        {rows.map((row) => {
          const refunded =
            row.refunds?.reduce((total, r) => total + (r.status === 'Refunded' ? r.amountMinor : 0), 0) || 0
          const pendingRefund = row.refunds?.find((r) => r.status === 'Pending')
          const status = row.disputeStatus
            ? 'Disputed'
            : pendingRefund
              ? 'Refund pending'
              : refunded === row.amountMinor
                ? 'Refunded'
                : refunded
                  ? 'Partially refunded'
                  : row.status
          return (
            <div className="online-row" key={row.id}>
              <div>
                <b>{names.get(row.studentId) || row.studentId}</b>
                <small>
                  {admin && row.studentId + ' · '}
                  {row.id} · {displayDate(row.createdAt.slice(0, 10))}
                </small>
                {row.disputeStatus && <small>Card dispute · {row.disputeStatus.replaceAll('_', ' ')}</small>}
                {pendingRefund && (
                  <small>
                    Reserved for refund · {row.currency} {displayAmount(pendingRefund.amountMinor)}
                  </small>
                )}
                {!!row.refunds?.length && (
                  <details className="refund-list">
                    <summary>Card refunds · {row.refunds.length}</summary>
                    {row.refunds.map((refund) => (
                      <p key={refund.entryId}>
                        {refund.status} · {row.currency} {displayAmount(refund.amountMinor)} ·{' '}
                        {displayDate(refund.updated.slice(0, 10))}
                        <small>
                          {refund.reason} · {refund.entryId}
                          {refund.remoteId && ' · ' + refund.remoteId}
                        </small>
                        {refund.reversalId && <small>Wallet credit restored · {refund.reversalId}</small>}
                      </p>
                    ))}
                  </details>
                )}
              </div>
              <div>
                <b>
                  {row.currency} {displayAmount(row.amountMinor)}
                </b>
                {row.entryId && <small>Wallet credit · {row.entryId}</small>}
                {row.chargebackMinor > 0 && (
                  <small>
                    Chargeback · {row.currency} {displayAmount(row.chargebackMinor)}
                  </small>
                )}
                {refunded > 0 && (
                  <small>
                    Refunded · {row.currency} {displayAmount(refunded)}
                  </small>
                )}
              </div>
              <span
                className={
                  'online-badge ' +
                  (row.disputeStatus
                    ? 'Declined'
                    : pendingRefund
                      ? 'Pending'
                      : refunded
                        ? 'Refunded'
                        : row.status)
                }
              >
                {status}
              </span>
              {admin && row.status === 'Approved' && (
                <div className="online-actions">
                  <WalletRefund
                    row={row}
                    name={names.get(row.studentId) || row.studentId}
                    write={write}
                    onError={setError}
                    demo={school.demo}
                  />
                </div>
              )}
              {row.status === 'Pending' && (
                <div className="online-actions">
                  {!admin && row.checkoutUrl && (
                    <button
                      className="text-btn"
                      disabled={checking === row.id}
                      onClick={() => window.location.assign(row.checkoutUrl!)}
                    >
                      Resume
                    </button>
                  )}
                  <button
                    className="text-btn"
                    disabled={checking === row.id}
                    onClick={() => {
                      setAction('verify')
                      setReview(row.id)
                    }}
                  >
                    {checking === row.id ? 'Checking…' : 'Check status'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {deposit && canFund && (
        <Deposit
          students={students}
          pending={pendingIds}
          currency={online.currency}
          demo={school.demo}
          close={close}
          fund={async (studentId, amountMinor) => {
            setError('')
            await write(
              'online',
              { action: 'fundWallet', studentId, amountMinor, revision: online.revision },
              'POST',
            )
            setRedirect({ studentId, amountMinor })
            close()
          }}
        />
      )}
      {selected && (
        <Modal title="Check wallet deposit" close={close}>
          <SubmitForm
            close={close}
            submit="Check with Stripe"
            danger={action === 'expire'}
            onSave={async () => {
              setError('')
              await write('online/' + selected.id, { action }, 'PATCH', 'Wallet deposit checked')
              close()
            }}
          >
            <div className="online-summary">
              <strong>
                {names.get(selected.studentId) || selected.studentId} · {selected.currency}{' '}
                {displayAmount(selected.amountMinor)}
              </strong>
              <small>
                {selected.id} · {selected.studentId}
              </small>
            </div>
            <label>
              Action
              <select data-focus value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="verify">Verify payment</option>
                <option value="expire">Close unpaid checkout</option>
              </select>
            </label>
            <p>
              {action === 'expire'
                ? 'Closing an unpaid checkout disables its payment link. A completed payment still credits the wallet.'
                : 'The wallet receives credit once Stripe confirms payment.'}
            </p>
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}
