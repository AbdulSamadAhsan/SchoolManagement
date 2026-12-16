import { useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Banknote,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleMinus,
  Ellipsis,
  Pencil,
  Plus,
  Printer,
  SlidersHorizontal,
  ReceiptText,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react'
import { compare, matches, type ManagementProps, type Student } from './model'
import { SubmitForm } from './forms'
import { Avatar, Modal, Popup } from './ui'
import './fees.css'

import {
  canEditFee,
  adjustmentAmount,
  adjustmentLabels,
  displayAmount,
  displayDate,
  today,
  amountPattern,
  parseAmount,
  totalPaid,
  type Adjustment,
  type FeeRow,
  type FeeStatus,
  type Payment,
} from './billing'
import { AdjustmentForm, FeeReceipt } from './fee-documents'

type FeeDialog =
  | { view: 'add' }
  | { view: 'edit' | 'delete' | 'details' | 'payment' | 'status' | 'adjust'; fee: FeeRow }
  | { view: 'void-adjustment'; fee: FeeRow; adjustment: Adjustment }
  | { view: 'receipt' | 'void'; fee: FeeRow; payment: Payment }

function feeRows({ school, session }: ManagementProps): FeeRow[] {
  const students = new Map(school.students.map((s) => [s.id, s]))
  const now = today()
  return (school.fees || [])
    .filter((f) => f.sessionId === session.id)
    .map((f) => {
      const paid = totalPaid(f)
      const balance = f.amountMinor - paid
      return {
        ...f,
        student: students.get(f.studentId)!,
        paid,
        balance,
        status: !balance ? 'Paid' : paid ? 'Partial' : 'Unpaid',
        overdue: balance > 0 && f.dueDate < now,
      }
    })
}

function FeeTotals({ fees }: { fees: FeeRow[] }) {
  const charged = fees.reduce((sum, f) => sum + f.amountMinor, 0)
  const paid = fees.reduce((sum, f) => sum + f.paid, 0)
  const summary = [
    { label: 'Total fees', icon: ReceiptText, tone: 'lilac', value: charged },
    { label: 'Collected', icon: CheckCircle2, tone: 'mint', value: paid },
    { label: 'Outstanding', icon: Wallet, tone: 'peach', value: charged - paid },
  ]
  return (
    <div className="fee-totals">
      {summary.map(({ label, icon: Icon, tone, value }) => (
        <div key={label} className="panel">
          <span className={'entry-icon tone ' + tone}>
            <Icon size={20} />
          </span>
          <div>
            <small>{label}</small>
            <strong>{displayAmount(value)}</strong>
          </div>
        </div>
      ))}
    </div>
  )
}

function StudentName({ student }: { student: Student }) {
  return (
    <div className="identity">
      <Avatar person={student} />
      <div>
        <b>{student.name}</b>
        <small>{student.id}</small>
      </div>
    </div>
  )
}

function FeeStudent({ students, choose }: { students: Student[]; choose: (s: Student) => void }) {
  const [query, setQuery] = useState('')
  const options = students.filter((s) => matches(s, query)).sort(compare)
  return (
    <fieldset>
      <legend>Student</legend>
      <div className="selection">
        <div className="selection-tools">
          <Search size={16} />
          <input
            type="search"
            aria-label="Find a student"
            placeholder="Find a student by name or ID"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-focus
          />
        </div>
        <div className="options">
          {options.map((s) => (
            <button key={s.id} className="class-link" type="button" onClick={() => choose(s)}>
              <Avatar person={s} size={28} />
              <span>{s.name}</span>
              <small>{s.id}</small>
            </button>
          ))}
          {!options.length && <p className="no-match">No matching students</p>}
        </div>
      </div>
    </fieldset>
  )
}

interface DialogProps extends ManagementProps {
  dialog: FeeDialog
  close: () => void
  show: (next: FeeDialog) => void
}

function StatusButton({ fee, edit }: { fee: FeeRow; edit: () => void }) {
  if (!fee.amountMinor) return <span className="fee-status Paid">Covered</span>
  return (
    <button
      type="button"
      className={'fee-status ' + fee.status}
      title="Edit fee status"
      aria-haspopup="dialog"
      onClick={(event) => {
        event.stopPropagation()
        edit()
      }}
    >
      {fee.status}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  )
}

// Preview the same newest-first receipt corrections the server verifies before saving.
function receiptChanges(fee: FeeRow, target: number) {
  const voids: Payment[] = []
  let retained = fee.paid
  for (const payment of fee.payments) {
    if (retained <= target) break
    if (payment.voided) continue
    voids.push(payment)
    retained -= payment.amountMinor
  }
  return { voids, additional: target - retained }
}

function ReceiptFields({ fee }: { fee: FeeRow }) {
  const [transfer, setTransfer] = useState(false)
  return (
    <>
      {fee.pendingTransfer && (
        <p className="hint">
          A transfer for this fee awaits review in Online payments. Only record a separate payment here.
        </p>
      )}
      <div className="fee-pair">
        <label>
          Payment method
          <select name="method" onChange={(e) => setTransfer(e.target.value === 'transfer')}>
            <option value="other">Cash or other</option>
            <option value="transfer">Bank or mobile transfer</option>
          </select>
        </label>
        <label>
          Reference {!transfer && <span className="muted">(optional)</span>}
          <input
            name="reference"
            maxLength={120}
            required={transfer}
            placeholder={transfer ? 'Transaction ID' : 'Receipt number or payment method'}
          />
        </label>
      </div>
      {transfer && <small>Use the verified transaction ID. This receipt stays out of Cash handover.</small>}
    </>
  )
}

function EditStatus({
  fee,
  sessionLabel,
  close,
  write,
}: Pick<DialogProps, 'close' | 'write'> & { fee: FeeRow; sessionLabel: ReactNode }) {
  const [status, setStatus] = useState(fee.status)
  const [partial, setPartial] = useState(fee.status === 'Partial' ? (fee.paid / 100).toFixed(2) : '')
  const [confirmed, setConfirmed] = useState(false)
  const partialMinor = amountPattern.test(partial) ? parseAmount(partial) : 0
  const target = status === 'Paid' ? fee.amountMinor : status === 'Unpaid' ? 0 : partialMinor
  const valid = status !== 'Partial' || (target > 0 && target < fee.amountMinor)
  const { voids, additional } = receiptChanges(fee, valid ? target : fee.paid)
  const correcting = voids.length > 0
  const changed = valid && target !== fee.paid
  const enabled = changed && (!correcting || confirmed)
  return (
    <Modal title="Edit fee status" close={close}>
      <SubmitForm
        close={close}
        submit="Save status"
        disabled={!enabled}
        danger={correcting}
        onSave={async (data) => {
          await write(
            'fees/' + fee.id,
            {
              status,
              paidMinor: target,
              expectedAmountMinor: fee.amountMinor,
              expectedPaidMinor: fee.paid,
              voidPaymentIds: voids.map((payment) => payment.id),
              date: data.get('date') || today(),
              reference: data.get('reference') || '',
              ...(data.get('method') === 'transfer' && { manualTransfer: true }),
            },
            'PATCH',
            'Fee status updated',
          )
          close()
        }}
      >
        {sessionLabel}
        <div className="fee-between">
          <StudentName student={fee.student} />
          <span className={'fee-status ' + fee.status}>{fee.status}</span>
        </div>
        <div className="fee-status-summary">
          <div className="fee-between">
            <b>{fee.name}</b>
            <b>{displayAmount(fee.amountMinor)}</b>
          </div>
          <div className="fee-between">
            <span>Already paid</span>
            <span>{displayAmount(fee.paid)}</span>
          </div>
          <div className="fee-between">
            <span>Balance after saving</span>
            <strong aria-live="polite">{valid ? displayAmount(fee.amountMinor - target) : '—'}</strong>
          </div>
        </div>
        <div className={status === 'Partial' ? 'fee-pair' : undefined}>
          <label>
            Fee status
            <select
              data-focus
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as FeeStatus)
                setConfirmed(false)
              }}
            >
              <option>Unpaid</option>
              <option disabled={fee.amountMinor <= 1}>Partial</option>
              <option>Paid</option>
            </select>
          </label>
          {status === 'Partial' && (
            <label>
              Total paid
              <input
                type="number"
                inputMode="decimal"
                required
                min="0.01"
                step="0.01"
                max={((fee.amountMinor - 1) / 100).toFixed(2)}
                placeholder="0.00"
                value={partial}
                onChange={(event) => {
                  setPartial(event.target.value)
                  setConfirmed(false)
                }}
              />
            </label>
          )}
        </div>
        {status === 'Partial' && !valid && (
          <small>
            Enter the total received so far, between 0.01 and {displayAmount(fee.amountMinor - 1)}.
          </small>
        )}
        {correcting && (
          <div className="fee-correction">
            <strong>Receipts to void</strong>
            {voids.map((payment) => (
              <div className="fee-between" key={payment.id}>
                <span>
                  {payment.id} · {displayDate(payment.date)}
                </span>
                <b>{displayAmount(payment.amountMinor)}</b>
              </div>
            ))}
            <p>Voided receipts stay in payment history. No refund will be issued.</p>
            <label>
              <input
                type="checkbox"
                required
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              Void the listed {voids.length === 1 ? 'receipt' : 'receipts'} and correct the balance
            </label>
          </div>
        )}
        {additional > 0 && (
          <>
            <p className="fee-payment-note">
              {correcting ? 'This creates a replacement receipt for ' : 'This records a payment of '}
              <strong>{displayAmount(additional)}</strong>. No money will be transferred.
            </p>
            <label key={voids.at(-1)?.id || 'new'}>
              Payment date
              <input type="date" name="date" required defaultValue={voids.at(-1)?.date || today()} />
            </label>
            <ReceiptFields key={'reference-' + (voids.at(-1)?.id || 'new')} fee={fee} />
          </>
        )}
      </SubmitForm>
    </Modal>
  )
}

function FeeModal({ school, session, dialog, close, show, write }: DialogProps) {
  const [chosen, choose] = useState<Student>()
  const sessionLabel = (
    <div className="fee-session">
      <CalendarRange size={17} />
      <span>
        Academic session · <strong>{session.name}</strong>
      </span>
    </div>
  )
  if (dialog.view === 'add' || dialog.view === 'edit') {
    const record = dialog.view === 'edit' ? dialog.fee : undefined
    const student = record?.student || chosen
    const now = today()
    const dueDate =
      now < session.startDate ? session.startDate : now > session.endDate ? session.endDate : now
    return (
      <Modal title={record ? 'Edit fee' : 'Add fee'} close={close}>
        <SubmitForm
          close={close}
          submit={record ? 'Save changes' : 'Add fee'}
          disabled={!student}
          onSave={async (data) => {
            await write(
              record ? 'fees/' + record.id : 'fees',
              {
                studentId: student!.id,
                name: data.get('name'),
                amountMinor: parseAmount(data.get('amount')),
                dueDate: data.get('dueDate'),
              },
              record ? 'PATCH' : 'POST',
              record ? 'Fee updated' : 'Fee added',
            )
            close()
          }}
        >
          {sessionLabel}
          {student ? (
            <div className="fee-between">
              <StudentName student={student} />
              {!record && (
                <button type="button" className="text-btn" onClick={() => choose(undefined)}>
                  Change
                </button>
              )}
            </div>
          ) : (
            <FeeStudent students={school.students} choose={choose} />
          )}
          <label>
            Fee name
            <input
              name="name"
              maxLength={120}
              required
              defaultValue={record?.name}
              placeholder="e.g. Tuition, January"
              data-focus={record ? true : undefined}
            />
          </label>
          <div className="fee-pair">
            <label>
              Amount
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                max="999999999.99"
                step="0.01"
                name="amount"
                required
                placeholder="0.00"
                defaultValue={record && (record.amountMinor / 100).toFixed(2)}
              />
            </label>
            <label>
              Due date
              <input
                type="date"
                required
                name="dueDate"
                min={session.startDate}
                max={session.endDate}
                defaultValue={record?.dueDate || dueDate}
              />
            </label>
          </div>
        </SubmitForm>
      </Modal>
    )
  }
  const { fee } = dialog
  if (dialog.view === 'adjust') {
    return <AdjustmentForm fee={fee} sessionLabel={sessionLabel} close={close} write={write} />
  }
  if (dialog.view === 'void-adjustment') {
    const entry = dialog.adjustment
    return (
      <Modal title="Void adjustment?" close={close}>
        <SubmitForm
          submit="Void adjustment"
          danger
          close={() => show({ view: 'details', fee })}
          onSave={async () => {
            await write('adjustments/' + entry.id, { voided: true }, 'PATCH', 'Adjustment voided')
            close()
          }}
        >
          {sessionLabel}
          <p>
            Void the {entry.type} of <strong>{displayAmount(entry.amountMinor)}</strong> for{' '}
            {fee.student.name} on {fee.name}? This entry will stay in the adjustment history.
          </p>
          <div className="hint">
            {entry.id} · {displayDate(entry.date)}
            <br />
            {entry.reason}
          </div>
        </SubmitForm>
      </Modal>
    )
  }
  if (dialog.view === 'status') {
    return <EditStatus fee={fee} sessionLabel={sessionLabel} close={close} write={write} />
  }
  if (dialog.view === 'delete') {
    return (
      <Modal title="Delete fee?" close={close}>
        <SubmitForm
          close={close}
          submit="Delete fee"
          danger
          onSave={async () => {
            await write('fees/' + fee.id, {}, 'DELETE', 'Fee deleted')
            close()
          }}
        >
          {sessionLabel}
          <p>
            Delete <strong>{fee.name}</strong> for {fee.student.name} ({displayAmount(fee.amountMinor)})?{' '}
            {fee.payments.length > 0 && 'This also deletes the history of voided payments. '}This cannot be
            undone.
          </p>
        </SubmitForm>
      </Modal>
    )
  }
  if (dialog.view === 'void') {
    const payment = dialog.payment
    return (
      <Modal title="Void payment?" close={close}>
        <SubmitForm
          close={() => show({ view: 'details', fee })}
          submit="Void payment"
          danger
          onSave={async () => {
            await write('payments/' + payment.id, { voided: true }, 'PATCH', 'Payment voided')
            close()
          }}
        >
          {sessionLabel}
          <p>
            Void {payment.id} for <strong>{fee.student.name}</strong>? This will add{' '}
            {displayAmount(payment.amountMinor)} back to the balance for {fee.name}. The payment stays in the
            history. No money will be transferred.
          </p>
        </SubmitForm>
      </Modal>
    )
  }
  if (dialog.view === 'payment') {
    return (
      <Modal title="Record payment" close={close}>
        <SubmitForm
          close={close}
          submit="Record payment"
          onSave={async (data) => {
            await write(
              'payments',
              {
                feeId: fee.id,
                amountMinor: parseAmount(data.get('amount')),
                date: data.get('date'),
                reference: data.get('reference'),
                ...(data.get('method') === 'transfer' && { manualTransfer: true }),
              },
              'POST',
              'Payment recorded',
            )
            close()
          }}
        >
          {sessionLabel}
          <StudentName student={fee.student} />
          <div className="fee-between hint">
            <b>{fee.name}</b>
            <span>Balance {displayAmount(fee.balance)}</span>
          </div>
          <div className="fee-pair">
            <label>
              Payment amount
              <input
                type="number"
                name="amount"
                required
                inputMode="decimal"
                min="0.01"
                step="0.01"
                max={(fee.balance / 100).toFixed(2)}
                defaultValue={(fee.balance / 100).toFixed(2)}
                data-focus
              />
            </label>
            <label>
              Payment date
              <input type="date" name="date" required defaultValue={today()} />
            </label>
          </div>
          <ReceiptFields fee={fee} />
          <small>Record money already received. Classwell does not transfer funds.</small>
        </SubmitForm>
      </Modal>
    )
  }
  return (
    <Modal title="Fee details" close={close}>
      <div className="form-body">
        {sessionLabel}
        <StudentName student={fee.student} />
        <div className="fee-detail">
          <div className="fee-between">
            <b>{fee.name}</b>
            <StatusButton fee={fee} edit={() => show({ view: 'status', fee })} />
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
            <span>{fee.adjustments ? 'Adjusted fee' : 'Amount'}</span>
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
        <div>
          <div className="fee-between">
            <h3>Adjustments</h3>
            <button className="text-btn" onClick={() => show({ view: 'adjust', fee })}>
              <SlidersHorizontal />
              Adjust fee
            </button>
          </div>
          {!fee.adjustments?.length && <small>Discounts, scholarships and fines</small>}
          {fee.adjustments?.map((entry) => (
            <div key={entry.id} className="fee-between fee-receipt">
              <div>
                <strong>
                  {adjustmentLabels[entry.type]} · {adjustmentAmount(entry)}
                </strong>
                <small>{entry.reason}</small>
                <small>
                  {entry.id} · {displayDate(entry.date)}
                </small>
              </div>
              {entry.voided ? (
                <span className="tag extra">Voided</span>
              ) : (
                <button
                  className="text-btn"
                  aria-label={'Void adjustment ' + entry.id}
                  onClick={() => show({ view: 'void-adjustment', fee, adjustment: entry })}
                >
                  <CircleMinus /> Void
                </button>
              )}
            </div>
          ))}
        </div>
        <div>
          <h3>Payment history</h3>
          {!fee.payments.length && <small>No payments recorded.</small>}
          {fee.payments.map((p) => (
            <div key={p.id} className="fee-between fee-receipt">
              <div>
                <strong>{displayAmount(p.amountMinor)}</strong> · {displayDate(p.date)}
                <small>
                  {p.id}
                  {p.manualTransfer && ' · Bank or mobile transfer'}
                  {p.reference && ' · ' + p.reference}
                </small>
              </div>
              {p.voided ? (
                <span className="tag extra">Voided</span>
              ) : (
                <div className="receipt-actions">
                  <button
                    className="text-btn"
                    aria-label={'Print receipt ' + p.id}
                    onClick={() => show({ view: 'receipt', fee, payment: p })}
                  >
                    <Printer /> Print receipt
                  </button>
                  <button
                    className="text-btn"
                    aria-label={'Void payment ' + p.id}
                    onClick={() => show({ view: 'void', fee, payment: p })}
                  >
                    <CircleMinus />
                    Void payment
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="modal-actions">
        {canEditFee(fee) && (
          <button className="secondary" onClick={() => show({ view: 'edit', fee })}>
            <Pencil />
            Edit fee
          </button>
        )}
        {fee.balance ? (
          <button className="primary" onClick={() => show({ view: 'payment', fee })}>
            <Banknote />
            Record payment
          </button>
        ) : (
          <button className="secondary" onClick={close}>
            Done
          </button>
        )}
      </div>
    </Modal>
  )
}

const pageSize = 10
export function Fees(props: ManagementProps) {
  const [dialog, show] = useState<FeeDialog>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  function reset() {
    setPage(0)
    setFilter('')
    setQuery('')
  }
  const fees = feeRows(props)
  const rows = fees.filter((f) => {
    const matchesStatus =
      filter === 'Outstanding'
        ? f.balance > 0
        : filter === 'Overdue'
          ? f.overdue
          : !filter || filter === (f.amountMinor ? f.status : 'Covered')
    if (!matchesStatus) return false
    return (
      matches(f.student, query) ||
      [
        f.name,
        f.id,
        ...f.payments.map((p) => p.id + ' ' + p.reference),
        ...(f.adjustments || []).map((a) => a.type + ' ' + a.reason + ' ' + a.id),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim())
    )
  })
  const pages = Math.ceil(rows.length / pageSize)
  const current = Math.max(0, Math.min(pages - 1, page))
  const from = current * pageSize
  const noStudents = !props.school.students.length
  if (dialog?.view === 'receipt') {
    return (
      <FeeReceipt
        fee={dialog.fee}
        payment={dialog.payment}
        session={props.session}
        back={() => show({ view: 'details', fee: dialog.fee })}
      />
    )
  }
  return (
    <>
      <FeeTotals fees={fees} />
      <section className="panel fee-list">
        <div className="toolbar">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search fees"
              placeholder="Student, fee or receipt…"
              value={query}
              onChange={(e) => {
                setPage(0)
                setQuery(e.target.value)
              }}
            />
          </label>
          <select
            aria-label="Filter fees"
            value={filter}
            onChange={(e) => {
              setPage(0)
              setFilter(e.target.value)
            }}
          >
            <option value="">All fees</option>
            {['Outstanding', 'Unpaid', 'Partial', 'Overdue', 'Paid', 'Covered'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <button className="primary" onClick={() => show({ view: 'add' })} disabled={noStudents}>
            <Plus />
            Add fee
          </button>
        </div>
        {rows.length ? (
          <>
            <table>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Fee</th>
                  <th className="fee-num">Amount</th>
                  <th className="fee-num">Balance</th>
                  <th>Status</th>
                  <th className="actions-cell">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(from, from + pageSize).map((fee) => (
                  <tr key={fee.id} onClick={() => show({ view: 'details', fee })}>
                    <td>
                      <button
                        className="item-link"
                        onClick={(e) => {
                          e.stopPropagation()
                          show({ view: 'details', fee })
                        }}
                      >
                        <Avatar person={fee.student} />
                        <span>
                          {fee.student.name}
                          <small>{fee.student.id}</small>
                        </span>
                      </button>
                      <small className="fee-mobile">{fee.name}</small>
                      {fee.overdue && <small className="fee-mobile fee-overdue">Overdue</small>}
                    </td>
                    <td>
                      {fee.name}
                      <small className={fee.overdue ? 'fee-overdue' : undefined}>
                        {fee.overdue ? 'Overdue since ' : 'Due '}
                        {displayDate(fee.dueDate)}
                      </small>
                    </td>
                    <td className="fee-num">
                      {displayAmount(fee.amountMinor)}
                      {fee.baseMinor !== undefined && fee.baseMinor !== fee.amountMinor && (
                        <small>Adjusted</small>
                      )}
                    </td>
                    <td className="fee-num">
                      <strong>{displayAmount(fee.balance)}</strong>
                      <div className="fee-mobile">
                        <StatusButton fee={fee} edit={() => show({ view: 'status', fee })} />
                      </div>
                    </td>
                    <td>
                      <StatusButton fee={fee} edit={() => show({ view: 'status', fee })} />
                    </td>
                    <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                      <Popup label={'Actions for ' + fee.name} trigger={<Ellipsis size={20} />}>
                        <button onClick={() => show({ view: 'details', fee })}>
                          <ArrowRight />
                          View details
                        </button>
                        {!!fee.amountMinor && (
                          <button onClick={() => show({ view: 'status', fee })}>
                            <Pencil />
                            Edit status
                          </button>
                        )}
                        <button onClick={() => show({ view: 'adjust', fee })}>
                          <SlidersHorizontal />
                          Adjust fee
                        </button>
                        {!!fee.paid && (
                          <button
                            onClick={() => {
                              const active = fee.payments.filter((p) => !p.voided)
                              show(
                                active.length === 1
                                  ? { view: 'receipt', fee, payment: active[0] }
                                  : { view: 'details', fee },
                              )
                            }}
                          >
                            <Printer />
                            {fee.payments.filter((p) => !p.voided).length === 1
                              ? 'Print receipt'
                              : 'View receipts'}
                          </button>
                        )}
                        {!!fee.balance && (
                          <button onClick={() => show({ view: 'payment', fee })}>
                            <Banknote />
                            Record payment
                          </button>
                        )}
                        {canEditFee(fee) && (
                          <>
                            <button onClick={() => show({ view: 'edit', fee })}>
                              <Pencil />
                              Edit fee
                            </button>
                            {!fee.adjustments?.length && (
                              <button className="danger" onClick={() => show({ view: 'delete', fee })}>
                                <Trash2 />
                                Delete fee
                              </button>
                            )}
                          </>
                        )}
                      </Popup>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pages > 1 && (
              <div className="pagination">
                <span>
                  Showing {from + 1}–{Math.min(from + pageSize, rows.length)} of {rows.length}
                </span>
                <button
                  className="icon-btn"
                  aria-label="Previous page"
                  disabled={current === 0}
                  onClick={() => setPage(current - 1)}
                >
                  <ChevronLeft />
                </button>
                <span>
                  {current + 1} / {pages}
                </span>
                <button
                  className="icon-btn"
                  aria-label="Next page"
                  disabled={current + 1 === pages}
                  onClick={() => setPage(current + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="empty">
            <span className="round-icon tone mint">
              <ReceiptText size={19} />
            </span>
            <b>{fees.length ? 'No matching fees' : 'No fees for this session'}</b>
            {fees.length ? (
              <button className="text-btn" onClick={reset}>
                Clear filters
              </button>
            ) : noStudents ? (
              <button className="text-btn" onClick={() => props.navigate('students')}>
                Add a student first <ArrowRight />
              </button>
            ) : (
              <span>Add a fee to start tracking payments and balances for {props.session.name}.</span>
            )}
          </div>
        )}
      </section>
      {dialog && (
        <FeeModal
          {...props}
          dialog={dialog}
          key={dialog.view}
          show={show}
          close={() => show(undefined)}
          write={async (url, data, method, message) => {
            await props.write(url, { ...data, sessionId: props.session.id }, method, message)
            if (dialog.view === 'add') reset()
          }}
        />
      )}
    </>
  )
}
