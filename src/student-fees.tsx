import { useState } from 'react'
import { ChevronRight, CircleCheck, CreditCard, FileText, ReceiptText, Wallet } from 'lucide-react'
import { learningStudent } from './learning'
import { FeeReceipt } from './fee-documents'
import {
  adjustmentAmount,
  adjustmentLabels,
  displayAmount,
  displayDate,
  today,
  totalPaid,
  type FeeRow,
} from './billing'
import type { ManagementProps } from './model'
import type { Balance } from './online'
import { Modal } from './ui'
import './fees.css'
import './student-fees.css'

function Totals({ fees }: { fees: FeeRow[] }) {
  const total = fees.reduce((sum, fee) => sum + fee.amountMinor, 0)
  const paid = fees.reduce((sum, fee) => sum + fee.paid, 0)
  const cards = [
    { title: 'Total fees', amount: total, icon: ReceiptText, tone: 'lilac' },
    { title: 'Paid', amount: paid, icon: CircleCheck, tone: 'mint' },
    { title: 'Balance', amount: total - paid, icon: Wallet, tone: 'peach' },
  ]
  return (
    <section className="fee-totals my-fee-totals" aria-label="Session totals">
      {cards.map(({ title, amount, icon: Icon, tone }) => (
        <div className="panel" key={title}>
          <span className={'entry-icon tone ' + tone}>
            <Icon size={20} />
          </span>
          <div>
            <small>{title}</small>
            <strong>{displayAmount(amount)}</strong>
          </div>
        </div>
      ))}
    </section>
  )
}

function Status({ fee }: { fee: FeeRow }) {
  return <span className={'fee-status ' + fee.status}>{fee.amountMinor ? fee.status : 'Covered'}</span>
}

export function StripeFeeLink({ charge, compact }: { charge: Balance; compact?: boolean }) {
  if (charge.pending || charge.balanceMinor <= 0) return null
  return (
    <a
      className={'stripe-fee-link ' + (compact ? 'text-btn' : 'primary')}
      href={'#online?fee=' + encodeURIComponent(charge.feeId)}
      aria-label={'Pay with Stripe for ' + charge.name + ' ' + charge.feeId}
    >
      <CreditCard /> Pay with Stripe
    </a>
  )
}

function FeeDetails({
  fee,
  charge,
  close,
  view,
}: {
  fee: FeeRow
  charge?: Balance
  close: () => void
  view: (id: string) => void
}) {
  return (
    <Modal title="Fee details" close={close}>
      <div className="form-body">
        <div className="fee-detail">
          <div className="fee-between">
            <b>{fee.name}</b>
            <Status fee={fee} />
          </div>
          <small>
            {fee.id} · Due {displayDate(fee.dueDate)}
            {fee.overdue && <strong className="fee-overdue"> · Overdue</strong>}
          </small>
          {fee.baseMinor !== undefined && (
            <div className="fee-between">
              <span>Original fee</span>
              {displayAmount(fee.baseMinor)}
            </div>
          )}
          <div className="fee-between">
            <span>{fee.baseMinor !== undefined ? 'Adjusted fee' : 'Amount'}</span>
            {displayAmount(fee.amountMinor)}
          </div>
          <div className="fee-between">
            <span>Paid</span>
            {displayAmount(fee.paid)}
          </div>
          <div className="fee-between">
            <b>Balance</b>
            <b>{displayAmount(fee.balance)}</b>
          </div>
        </div>
        {charge?.pending && <small>Payment pending</small>}
        {!!fee.adjustments?.length && (
          <div>
            <h3>Adjustments</h3>
            {fee.adjustments.map((a) => (
              <div key={a.id} className="fee-between fee-receipt">
                <div>
                  <strong>
                    {adjustmentLabels[a.type]} · {adjustmentAmount(a)}
                  </strong>
                  <small>{a.reason}</small>
                  <small>{displayDate(a.date)}</small>
                </div>
                {a.voided && <span className="tag extra">Voided</span>}
              </div>
            ))}
          </div>
        )}
        <div>
          <h3>Payment history</h3>
          {!fee.payments.length && <small>No payments recorded.</small>}
          {fee.payments.map((p) => (
            <div key={p.id} className="fee-between fee-receipt">
              <div>
                <strong>{displayAmount(p.amountMinor)}</strong> · {displayDate(p.date)}
                <small>
                  {p.id}
                  {p.reference && ' · ' + p.reference}
                </small>
              </div>
              {p.voided ? (
                <span className="tag extra">Voided</span>
              ) : (
                <button className="text-btn" aria-label={'View receipt ' + p.id} onClick={() => view(p.id)}>
                  <FileText />
                  View receipt
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="modal-actions">
        <button className="secondary" onClick={close}>
          Done
        </button>
        {charge && <StripeFeeLink charge={charge} />}
      </div>
    </Modal>
  )
}

export function StudentFees({ school, session, navigate }: ManagementProps) {
  const [tab, setTab] = useState<'charges' | 'receipts'>('charges')
  const [details, showFee] = useState('')
  const [receiptId, showReceipt] = useState('')
  const student = learningStudent(school)
  if (!student) return null
  const now = today()
  const fees: FeeRow[] = (school.learning?.fees || [])
    .filter((f) => f.studentId === student.id && f.sessionId === session.id)
    .map((f): FeeRow => {
      const paid = totalPaid(f)
      const balance = f.amountMinor - paid
      return {
        ...f,
        student,
        paid,
        balance,
        status: !balance ? 'Paid' : paid ? 'Partial' : 'Unpaid',
        overdue: balance > 0 && f.dueDate < now,
      }
    })
    .sort((a, b) => Number(!a.balance) - Number(!b.balance) || a.dueDate.localeCompare(b.dueDate))
  const receipts = fees
    .flatMap((fee) => fee.payments.filter((p) => !p.voided).map((payment) => ({ fee, payment })))
    .sort((a, b) => b.payment.date.localeCompare(a.payment.date))
  const receipt = receipts.find((r) => r.payment.id === receiptId)
  const selected = fees.find((f) => f.id === details)
  if (receipt) return <FeeReceipt {...receipt} session={session} back={() => showReceipt('')} />
  const online = school.online
  const balances = new Map(
    online?.balances
      .filter((b) => b.studentId === student.id && b.sessionId === session.id && b.balanceMinor > 0)
      .map((b) => [b.feeId, b]),
  )
  const stripeCharge = (fee: FeeRow) => {
    const charge = balances.get(fee.id)
    return online?.card && charge?.balanceMinor === fee.balance ? charge : undefined
  }
  return (
    <>
      <Totals fees={fees} />
      {(online?.card || online?.transfer) && balances.size > 0 && (
        <button
          className={'pay-fees-online ' + (online.card ? 'secondary' : 'primary')}
          onClick={() => navigate('online')}
        >
          <CreditCard /> {online.card ? 'Online payments' : 'Pay fees online'}
        </button>
      )}
      <section className="panel my-fees">
        <div className="my-fee-tabs" role="group" aria-label="Fee views">
          <button aria-pressed={tab === 'charges'} onClick={() => setTab('charges')}>
            Charges <span>{fees.length}</span>
          </button>
          <button aria-pressed={tab === 'receipts'} onClick={() => setTab('receipts')}>
            Receipts <span>{receipts.length}</span>
          </button>
        </div>
        {tab === 'charges' && fees.length > 0 ? (
          <div className="my-fee-charges">
            <div className="my-fee-row" aria-hidden>
              <div className="my-fee-columns">
                <span>Fee</span>
                <span>Status</span>
                <span>Amount</span>
                <span>Balance</span>
              </div>
            </div>
            {fees.map((fee) => {
              const charge = stripeCharge(fee)
              return (
                <div className="my-fee-row" key={fee.id}>
                  <button
                    className="my-fee-columns"
                    aria-label={'View details for ' + fee.name + ' ' + fee.id}
                    onClick={() => showFee(fee.id)}
                  >
                    <span>
                      <b>{fee.name}</b>
                      <small>
                        {fee.id} · Due {displayDate(fee.dueDate)}
                      </small>
                      {charge?.pending ? (
                        <small>Payment pending</small>
                      ) : (
                        fee.overdue && <small className="fee-overdue">Overdue</small>
                      )}
                    </span>
                    <Status fee={fee} />
                    <span>{displayAmount(fee.amountMinor)}</span>
                    <span>
                      <small>Balance</small>
                      <b>{displayAmount(fee.balance)}</b>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                  {charge && <StripeFeeLink charge={charge} compact />}
                </div>
              )
            })}
          </div>
        ) : tab === 'receipts' && receipts.length > 0 ? (
          <div>
            <p className="my-receipt-hint">
              Open a receipt and choose <b>Print / Save PDF</b> to download a copy.
            </p>
            {receipts.map(({ fee, payment: p }) => (
              <button
                key={p.id}
                className="my-receipt"
                onClick={() => showReceipt(p.id)}
                aria-label={'View receipt ' + p.id}
              >
                <span className="entry-icon tone mint">
                  <FileText size={18} />
                </span>
                <span>
                  <b>{fee.name}</b>
                  <small>
                    {p.id} · {displayDate(p.date)}
                  </small>
                  {p.reference && <small>{p.reference}</small>}
                </span>
                <strong>{displayAmount(p.amountMinor)}</strong>
                <span>
                  View receipt <ChevronRight size={16} />
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty">
            <span className="round-icon tone mint">
              <ReceiptText size={19} />
            </span>
            <b>{tab === 'receipts' ? 'No receipts yet' : 'No charges for this session'}</b>
            {tab === 'receipts' && <span>Receipts appear when your school records a payment.</span>}
          </div>
        )}
      </section>
      {selected && (
        <FeeDetails
          fee={selected}
          charge={stripeCharge(selected)}
          close={() => showFee('')}
          view={showReceipt}
        />
      )}
    </>
  )
}
