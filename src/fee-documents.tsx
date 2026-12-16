import { useBranding } from './school-brand'
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Printer } from 'lucide-react'
import { type AcademicSession, type Write } from './model'
import {
  amountPattern,
  adjustmentLabels,
  displayAmount,
  displayDate,
  parseAmount,
  today,
  type Adjustment,
  type FeeRow,
  type Payment,
} from './billing'
import { Modal } from './ui'
import { SubmitForm } from './forms'

export function AdjustmentForm({
  fee,
  sessionLabel,
  write,
  close,
}: {
  fee: FeeRow
  sessionLabel: ReactNode
  write: Write
  close: () => void
}) {
  const [kind, setKind] = useState<Adjustment['type']>(fee.balance ? 'discount' : 'fine')
  const [amount, setAmount] = useState('')
  const minor = amountPattern.test(amount) ? parseAmount(amount) : 0
  const limit = kind === 'fine' ? 99999999999 - fee.amountMinor : fee.balance
  const delta = kind === 'fine' ? minor : -minor
  const valid = minor > 0 && minor <= limit
  return (
    <Modal title="Adjust fee" close={close}>
      <SubmitForm
        submit="Apply adjustment"
        disabled={!valid}
        close={close}
        onSave={async (data) => {
          await write(
            'adjustments',
            {
              feeId: fee.id,
              type: kind,
              amountMinor: minor,
              date: data.get('date'),
              reason: data.get('reason'),
            },
            'POST',
            adjustmentLabels[kind] + ' applied',
          )
          close()
        }}
      >
        {sessionLabel}
        <div className="fee-between">
          <div>
            <b>{fee.student.name}</b>
            <small>
              {fee.student.id} · {fee.name}
            </small>
          </div>
          <strong>{displayAmount(fee.amountMinor)}</strong>
        </div>
        <label>
          Adjustment type
          <select data-focus value={kind} onChange={(e) => setKind(e.target.value as Adjustment['type'])}>
            <option value="discount" disabled={!fee.balance}>
              Discount
            </option>
            <option value="scholarship" disabled={!fee.balance}>
              Scholarship
            </option>
            <option value="fine">Fine</option>
          </select>
        </label>
        <div className="fee-pair">
          <label>
            Amount
            <input
              required
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              max={(limit / 100).toFixed(2)}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <label>
            Adjustment date
            <input type="date" name="date" required defaultValue={today()} />
          </label>
        </div>
        {amount && !valid && (
          <small role="alert">
            Enter a positive amount up to {displayAmount(limit)} with at most two decimal places.
          </small>
        )}
        <label>
          Reason
          <input
            required
            name="reason"
            maxLength={120}
            placeholder={
              kind === 'fine'
                ? 'e.g. Late return'
                : kind === 'discount'
                  ? 'e.g. Sibling discount'
                  : 'e.g. Merit award'
            }
          />
        </label>
        <div className="fee-status-summary" aria-live="polite">
          <div className="fee-between">
            <b>Current balance</b>
            <b>{displayAmount(fee.balance)}</b>
          </div>
          <div className="fee-between">
            <span>Adjusted fee</span>
            <span>{valid ? displayAmount(fee.amountMinor + delta) : '—'}</span>
          </div>
          <div className="fee-between">
            <span>New balance</span>
            <strong>{valid ? displayAmount(fee.balance + delta) : '—'}</strong>
          </div>
        </div>
        <small>
          {kind === 'fine'
            ? 'A fine increases the amount due.'
            : 'Discounts and scholarships reduce the unpaid balance.'}{' '}
          Payments already recorded stay unchanged.
        </small>
      </SubmitForm>
    </Modal>
  )
}

export function FeeReceipt({
  fee,
  payment,
  session,
  back,
}: {
  fee: FeeRow
  payment: Payment
  session: AcademicSession
  back: () => void
}) {
  const { name: schoolName, logo } = useBranding()
  useEffect(() => {
    const title = document.title
    document.title = 'Fee receipt ' + payment.id + ' · ' + schoolName
    window.scrollTo(0, 0)
    return () => {
      document.title = title
    }
  }, [payment.id])
  if (payment.voided) return null
  return (
    <section className="receipt-preview">
      <div className="receipt-controls">
        <button className="text-btn" onClick={back}>
          <ArrowLeft /> Back to fee
        </button>
        <button className="primary" onClick={() => window.print()}>
          <Printer /> Print / Save PDF
        </button>
      </div>
      <article className="panel receipt-sheet">
        <header className="fee-between">
          <div className="receipt-school">
            <img style={{ objectFit: 'contain' }} src={logo || '/classwell.svg'} width="41" alt="" />
            <strong>{schoolName}</strong>
          </div>
          <span>{payment.id}</span>
        </header>
        <h2>Fee receipt</h2>
        <dl>
          <div>
            <dt>Student</dt>
            <dd>{fee.student.name}</dd>
          </div>
          <div>
            <dt>Student ID</dt>
            <dd>{fee.student.id}</dd>
          </div>
          <div>
            <dt>Academic session</dt>
            <dd>{session.name}</dd>
          </div>
          <div>
            <dt>Payment date</dt>
            <dd>{displayDate(payment.date)}</dd>
          </div>
          <div>
            <dt>Fee</dt>
            <dd>{fee.name}</dd>
          </div>
          <div>
            <dt>Fee ID</dt>
            <dd>{fee.id}</dd>
          </div>
          {payment.reference && (
            <div className="receipt-reference">
              <dt>{payment.manualTransfer ? 'Transfer reference' : 'Reference'}</dt>
              <dd>{payment.reference}</dd>
            </div>
          )}
        </dl>
        <div className="fee-between receipt-total">
          <strong>Amount received</strong>
          <b>{displayAmount(payment.amountMinor)}</b>
        </div>
        <p>
          This receipt confirms the payment recorded for {fee.student.name} on {displayDate(payment.date)}.
        </p>
        <footer>Authorized signature</footer>
      </article>
    </section>
  )
}
