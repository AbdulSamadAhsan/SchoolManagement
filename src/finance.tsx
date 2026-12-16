import { BranchField, branchName } from './office-branch'
import { useMemo, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  CircleMinus,
  Download,
  Ellipsis,
  Pencil,
  Plus,
  ReceiptText,
  Search,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react'
import { defaultDate } from './attendance'
import { displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import {
  buildLedger,
  defaults,
  exportLedger,
  filterEntries,
  summarize,
  type Direction,
  type LedgerRow,
} from './ledger'
import { accessible, type ManagementProps, type School } from './model'
import { Modal, Popup } from './ui'
import './finance.css'

type Dialog =
  | { view: 'add'; type: Direction }
  | { view: 'edit' | 'void'; row: Extract<LedgerRow, { source: 'Manual' }> }
  | { view: 'details'; row: LedgerRow }
const suggestions = {
  income: ['Donations', 'Grants', 'Fundraising', 'Rent', 'Sales'],
  expense: ['Supplies', 'Utilities', 'Maintenance', 'Transport', 'Rent', 'Equipment'],
}

function Summary({ rows }: { rows: LedgerRow[] }) {
  const { income, expense, balance } = summarize(rows)
  const cards = [
    { label: 'Total income', value: income, icon: ArrowDownLeft, tone: 'mint' },
    { label: 'Total expenses', value: expense, icon: ArrowUpRight, tone: 'peach' },
    { label: 'Net balance', value: balance, icon: Wallet, tone: 'lilac' },
  ]
  const large = cards.some((card) => displayAmount(card.value).length > 9)
  return (
    <section className={'finance-summary fee-totals' + (large ? ' large' : '')} aria-label="Session totals">
      {cards.map(({ label, value, icon: Icon, tone }) => (
        <div key={label} className="panel">
          <span className={'entry-icon tone ' + tone}>
            <Icon size={21} />
          </span>
          <div>
            <small>{label}</small>
            <strong className={value < 0 ? 'negative' : ''}>{displayAmount(value)}</strong>
          </div>
        </div>
      ))}
    </section>
  )
}

function EntryDetails({ row }: { row: LedgerRow }) {
  return (
    <div className="finance-details">
      <b>{row.name}</b>
      <small>
        {row.id} · {displayDate(row.date)}
        {row.voided && ' · Voided'}
      </small>
      <dl>
        <dt>{row.type === 'income' ? 'Income' : 'Expense'}</dt>
        <dd>
          <strong>{displayAmount(row.amountMinor)}</strong>
        </dd>
        <dt>Category</dt>
        <dd>{row.category}</dd>
        <dt>Source</dt>
        <dd>{row.source}</dd>
        {row.source !== 'Manual' && (
          <>
            <dt>
              {row.source === 'Fees'
                ? 'Student'
                : row.origin.startsWith('APL-')
                  ? 'Support employee'
                  : 'Teacher'}
            </dt>
            <dd>{row.person}</dd>
            <dt>
              {row.source === 'Fees'
                ? 'Fee ID'
                : row.origin.startsWith('APL-')
                  ? 'Employee ID'
                  : 'Teacher ID'}
            </dt>
            <dd>{row.origin}</dd>
          </>
        )}
        {row.reference && (
          <>
            <dt>Reference</dt>
            <dd>{row.reference}</dd>
          </>
        )}
      </dl>
    </div>
  )
}

function editable(school: School, row: LedgerRow) {
  return (
    row.type !== 'expense' ||
    (!school.spending?.required && !school.transactions?.find((t) => t.id === row.id)?.approved)
  )
}

interface EditorProps extends ManagementProps {
  dialog: Dialog
  show: (next?: Dialog) => void
  reset: () => void
}
function EntryDialog({ dialog, show, school, session, write, reset }: EditorProps) {
  const [type, setType] = useState(dialog.view === 'add' ? dialog.type : dialog.row.type)
  const close = () => show()
  const year = (
    <p className="fee-session">
      <CalendarRange size={16} />
      {session.name}
    </p>
  )
  if (dialog.view === 'details') {
    const { row } = dialog
    return (
      <Modal title="Transaction details" close={close}>
        <div className="form-body">
          {year}
          <EntryDetails row={row} />
          {row.voided ? (
            <p className="muted">This entry was voided and is excluded from totals.</p>
          ) : (
            row.source !== 'Manual' && (
              <p className="muted">
                {row.source === 'Fees'
                  ? 'This receipt is included automatically. Manage the payment in Fees.'
                  : 'This is the net amount of a paid payslip. Paid payslips are locked in Payroll.'}
              </p>
            )
          )}
        </div>
        <div className="modal-actions">
          {row.source === 'Manual' && !row.voided ? (
            <>
              <button className="secondary danger" onClick={() => show({ view: 'void', row })}>
                Void entry
              </button>
              {editable(school, row) && (
                <button className="primary" onClick={() => show({ view: 'edit', row })}>
                  <Pencil />
                  Edit entry
                </button>
              )}
            </>
          ) : (
            <>
              {row.source === 'Fees' && accessible(school.user, 'fees') && (
                <a className="text-btn" href={'#fees/' + session.id}>
                  Open fees
                </a>
              )}
              <button className="secondary" onClick={close}>
                Done
              </button>
            </>
          )}
        </div>
      </Modal>
    )
  }
  if (dialog.view === 'void') {
    const { row } = dialog
    return (
      <Modal title="Void entry?" close={close}>
        <SubmitForm
          close={close}
          submit="Void entry"
          danger
          onSave={async () => {
            await write(
              'transactions/' + row.id,
              { sessionId: session.id, revision: row.revision, voided: true },
              'PATCH',
              'Entry voided',
            )
            close()
          }}
        >
          {year}
          <EntryDetails row={row} />
          <p className="fee-correction">
            This permanently removes the amount from totals. The entry stays in the voided list and cannot be
            changed.
          </p>
        </SubmitForm>
      </Modal>
    )
  }
  const row = dialog.view === 'edit' ? dialog.row : undefined
  const approval = !row && type === 'expense' && school.spending?.required
  const categories = new Set([
    ...suggestions[type],
    ...(school.transactions || []).filter((e) => e.type === type && !e.voided).map((e) => e.category),
  ])
  return (
    <Modal title={row ? 'Edit entry' : 'Add ' + type} close={close}>
      <SubmitForm
        close={close}
        submit={row ? 'Save changes' : approval ? 'Submit for approval' : 'Save ' + type}
        onSave={async (data) => {
          const amountMinor = parseAmount(data.get('amount'))
          if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 99999999999)
            throw new Error('Enter an amount from 0.01 to 999,999,999.99.')
          const entry = {
            ...(data.has('branchId') ? { branchId: data.get('branchId') } : {}),
            sessionId: session.id,
            type,
            amountMinor,
            name: data.get('name'),
            category: data.get('category'),
            date: data.get('date'),
            reference: data.get('reference'),
          }
          if (row) {
            await write(
              'transactions/' + row.id,
              { ...entry, revision: row.revision },
              'PATCH',
              'Entry updated',
            )
          } else {
            await write(
              approval ? 'expenses' : 'transactions',
              entry,
              'POST',
              type === 'income'
                ? 'Income recorded'
                : approval
                  ? 'Submitted for approval'
                  : 'Expense recorded',
            )
            reset()
          }
          close()
        }}
      >
        {year}
        {!row && <BranchField school={school} />}
        {approval && (
          <small>A different reviewer must approve this request before it appears in the ledger.</small>
        )}
        {row && (
          <label>
            Entry type
            <select value={type} onChange={(e) => setType(e.target.value as Direction)}>
              <option value="income">Income</option>
              <option value="expense" disabled={school.spending?.required}>
                Expense
              </option>
            </select>
          </label>
        )}
        <label>
          Description
          <input
            data-focus
            name="name"
            required
            maxLength={100}
            defaultValue={row?.name}
            placeholder={type === 'income' ? 'e.g. Alumni donation' : 'e.g. Electricity bill'}
          />
        </label>
        <div className="fee-pair">
          <label>
            Amount
            <input
              name="amount"
              inputMode="decimal"
              required
              placeholder="0.00"
              defaultValue={row ? (row.amountMinor / 100).toFixed(2) : ''}
            />
          </label>
          <label>
            Date
            <input
              name="date"
              type="date"
              min={session.startDate}
              max={session.endDate}
              required
              defaultValue={row?.date || defaultDate(session)}
            />
          </label>
        </div>
        <label>
          Category
          <input
            list="finance-categories"
            name="category"
            required
            maxLength={50}
            defaultValue={row?.category}
            placeholder="Choose or type a category"
            autoComplete="off"
          />
        </label>
        <datalist id="finance-categories">
          {[...categories].sort().map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <label>
          Reference <span className="muted">(optional)</span>
          <input
            name="reference"
            maxLength={100}
            defaultValue={row?.reference}
            placeholder="Receipt or invoice number"
          />
        </label>
        <p className="fee-payment-note">
          {type === 'income'
            ? 'Student fee payments appear automatically. Only add other income here.'
            : 'Paid payslips appear automatically. Only add other expenses here.'}
        </p>
      </SubmitForm>
    </Modal>
  )
}

const pageSize = 10
export function Finance(props: ManagementProps) {
  const { session, school } = props
  const [dialog, show] = useState<Dialog>()
  const [filter, setFilter] = useState(defaults)
  const [expanded, expand] = useState(false)
  const [page, setPage] = useState(0)
  function update(changes: Partial<typeof defaults>) {
    setFilter({ ...filter, ...changes })
    setPage(0)
  }
  function reset() {
    update(defaults)
    expand(false)
  }
  const entries = useMemo(() => buildLedger(school, session.id), [school, session.id])
  const categories = [...new Set([...entries.map((r) => r.category), filter.category].filter(Boolean))].sort()
  const rows = filterEntries(entries, filter)
  const count = [filter.from, filter.to, filter.category, filter.source].filter(Boolean).length
  const filtered = !!(count || filter.query || filter.type || filter.status !== 'active')
  const pages = Math.ceil(rows.length / pageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const offset = current * pageSize
  const invalidRange = !!filter.to && filter.from > filter.to
  return (
    <>
      <Summary rows={entries} />
      <section className="panel finance-list">
        <div className="finance-head">
          <div>
            <h2>Transactions</h2>
            <small>Fee receipts and paid payslips appear automatically.</small>
            {accessible(school.user, 'approvals') && (
              <a className="text-btn" href="#approvals">
                Expense approvals
              </a>
            )}
          </div>
          <div className="finance-actions">
            <button className="primary" onClick={() => show({ view: 'add', type: 'income' })}>
              <Plus />
              Add income
            </button>
            <button className="secondary" onClick={() => show({ view: 'add', type: 'expense' })}>
              <Plus />
              Add expense
            </button>
          </div>
        </div>
        <div className="finance-filters">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search transactions"
              placeholder="Search transactions…"
              value={filter.query}
              onChange={(e) => update({ query: e.target.value })}
            />
          </label>
          <select
            aria-label="Transaction type"
            value={filter.type}
            onChange={(e) => update({ type: e.target.value })}
          >
            <option value="">All types</option>
            <option value="income">Income</option>
            <option value="expense">Expenses</option>
          </select>
          <select
            aria-label="Entry status"
            value={filter.status}
            onChange={(e) => update({ status: e.target.value })}
          >
            <option value="active">Active</option>
            <option value="voided">Voided</option>
          </select>
          <button
            className="secondary"
            aria-expanded={expanded}
            aria-controls="more-filters"
            onClick={() => expand(!expanded)}
          >
            <SlidersHorizontal />
            Filters{count > 0 && ' (' + count + ')'}
          </button>
          <button className="secondary" disabled={!rows.length} onClick={() => exportLedger(rows, session)}>
            <Download />
            Export CSV
          </button>
        </div>
        <div id="more-filters" hidden={!expanded} className="finance-more">
          <label>
            From
            <input
              type="date"
              value={filter.from}
              max={filter.to}
              onChange={(e) => update({ from: e.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={filter.to}
              min={filter.from}
              onChange={(e) => update({ to: e.target.value })}
            />
          </label>
          <label>
            Category
            <select value={filter.category} onChange={(e) => update({ category: e.target.value })}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Source
            <select value={filter.source} onChange={(e) => update({ source: e.target.value })}>
              <option value="">All sources</option>
              <option>Manual</option>
              <option>Fees</option>
              <option>Payroll</option>
            </select>
          </label>
        </div>
        {filtered && (
          <div className="finance-subtotal">
            <span>
              {invalidRange ? (
                'End date must be on or after the start date.'
              ) : filter.status === 'voided' ? (
                'Voided entries are excluded from totals.'
              ) : (
                <>
                  {rows.length} {rows.length === 1 ? 'match' : 'matches'} · Net change{' '}
                  <b>{displayAmount(summarize(rows).balance)}</b>
                </>
              )}
            </span>
            <button className="text-btn" onClick={reset}>
              Clear filters
            </button>
          </div>
        )}
        {rows.length ? (
          <table>
            <thead>
              <tr>
                <th>Description</th>
                <th>Date</th>
                <th>Category</th>
                <th>Source</th>
                <th className="fee-num">Amount</th>
                <th className="actions-cell">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(offset, offset + pageSize).map((row) => {
                const details = () => show({ view: 'details', row })
                const incoming = row.type === 'income'
                const Icon = incoming ? ArrowDownLeft : ArrowUpRight
                return (
                  <tr
                    key={row.source + row.id}
                    className={'finance-row' + (row.voided ? ' voided' : '')}
                    onClick={details}
                  >
                    <td>
                      <button
                        className="item-link"
                        onClick={(e) => {
                          e.stopPropagation()
                          details()
                        }}
                      >
                        <span className={'entry-icon tone ' + (incoming ? 'mint' : 'peach')}>
                          <Icon size={18} />
                        </span>
                        <span>
                          {row.name}
                          <small>
                            {row.source === 'Manual'
                              ? [branchName(school, row.branchId), row.reference || row.id]
                                  .filter(Boolean)
                                  .join(' · ')
                              : row.person}
                          </small>
                        </span>
                      </button>
                      <small className="finance-mobile">
                        {displayDate(row.date)} · {row.category} · {row.source}
                      </small>
                    </td>
                    <td>{displayDate(row.date)}</td>
                    <td>{row.category}</td>
                    <td>
                      <span className="finance-origin">{row.source}</span>
                    </td>
                    <td className="fee-num">
                      <b className={incoming ? 'positive' : 'negative'}>
                        {incoming ? '+' : '−'}
                        {displayAmount(row.amountMinor)}
                      </b>
                      <small>{row.voided ? 'Voided' : incoming ? 'Income' : 'Expense'}</small>
                    </td>
                    <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                      {row.source === 'Manual' && !row.voided ? (
                        <Popup label={'Actions for ' + row.name} trigger={<Ellipsis size={18} />}>
                          <button onClick={details}>
                            <ReceiptText />
                            View details
                          </button>
                          {editable(school, row) && (
                            <button onClick={() => show({ view: 'edit', row })}>
                              <Pencil />
                              Edit entry
                            </button>
                          )}
                          <button className="danger" onClick={() => show({ view: 'void', row })}>
                            <CircleMinus />
                            Void entry
                          </button>
                        </Popup>
                      ) : (
                        <button className="icon-btn" aria-label={'View ' + row.id} onClick={details}>
                          <ChevronRight size={18} />
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <div className="empty">
            <span className="round-icon tone mint">
              <ReceiptText size={19} />
            </span>
            <b>{filtered ? 'No matching transactions' : 'No transactions yet'}</b>
            <span>
              {filtered
                ? 'Try changing the filters.'
                : 'Add income or an expense to start tracking this session.'}
            </span>
          </div>
        )}
        {pages > 1 && (
          <div className="pagination">
            <span>
              Showing {offset + 1}–{Math.min(offset + pageSize, rows.length)} of {rows.length}
            </span>
            <button
              className="icon-btn"
              aria-label="Previous page"
              disabled={!current}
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
      </section>
      {dialog && <EntryDialog key={dialog.view} {...props} dialog={dialog} show={show} reset={reset} />}
    </>
  )
}
