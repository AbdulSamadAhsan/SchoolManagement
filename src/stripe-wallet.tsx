import { useEffect, useRef, useState } from 'react'
import { Wallet } from 'lucide-react'
import { amountPattern, displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import type { Actions, Entry } from './model'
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
}

const maximum = 99_999_999
const sandbox = 'Stripe sandbox · No money moves. Use a sample card.'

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
        {rows.map((row) => (
          <div className="online-row" key={row.id}>
            <div>
              <b>{names.get(row.studentId) || row.studentId}</b>
              <small>
                {admin && row.studentId + ' · '}
                {row.id} · {displayDate(row.createdAt.slice(0, 10))}
              </small>
            </div>
            <div>
              <b>
                {row.currency} {displayAmount(row.amountMinor)}
              </b>
              {row.entryId && <small>Wallet credit · {row.entryId}</small>}
            </div>
            <span className={'online-badge ' + row.status}>{row.status}</span>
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
        ))}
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
