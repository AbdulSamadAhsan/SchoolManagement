import { useState, type ReactNode } from 'react'
import { ArrowUpRight, Plus, Upload } from 'lucide-react'
import { displayDate, displayAmount as money, parseAmount } from './billing'
import { type Actions, type User } from './model'
import { Modal, Empty } from './ui'
import { SubmitForm } from './forms'
import { Payouts } from './treasury'
import { parseStatement, type StatementLine } from '../shared/bank-csv.mjs'
import './businessplus.css'

type Site = { branchId: string | null }
type Branch = { id: string | null; name: string }
type Save = (action: string, body: object, message: string) => Promise<void>
type Props<T> = { data: T; save: Save; user: User; branchId: Site['branchId'] }
type HeadingProps = { title: string; hint: string; children?: ReactNode }
function Heading({ title, hint, children }: HeadingProps) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <p className="date">{hint}</p>
      </div>
      <div className="bp-actions">{children}</div>
    </div>
  )
}
function Wrap({ title, children, tools }: { title: string; children: ReactNode; tools?: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {tools}
      </div>
      {children}
    </section>
  )
}
function Row({ title, children, tools }: { title: ReactNode; children?: ReactNode; tools?: ReactNode }) {
  return (
    <div className="bp-row">
      <div className="bp-info">
        <b>{title}</b>
        {children}
      </div>
      <div className="bp-actions">{tools}</div>
    </div>
  )
}
function Total({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="bp-total">
      <span>{label}</span>
      <b>{money(amount)}</b>
    </div>
  )
}
function Sheet({
  title,
  submit,
  close,
  save,
  children,
  disabled = false,
  danger = false,
}: {
  title: string
  submit: string
  close: () => void
  save: (form: FormData) => Promise<void>
  children: ReactNode
  disabled?: boolean
  danger?: boolean
}) {
  return (
    <Modal title={title} close={close}>
      <SubmitForm
        close={close}
        submit={submit}
        danger={danger}
        disabled={disabled}
        onSave={async (f) => {
          await save(f)
          close()
        }}
      >
        {children}
      </SubmitForm>
    </Modal>
  )
}
const cents = (raw: string) => (/^\d+(\.\d{1,2})?$/.test(raw) ? parseAmount(raw) : 0)
const stamp = (time: string) => new Date(time).toLocaleString()
const text = (f: FormData, k: string) => String(f.get(k) ?? '')
function Price({
  title,
  name,
  value,
  min = 0,
  change,
}: {
  title: string
  name: string
  value?: number
  min?: number
  change?: (n: number) => void
}) {
  return (
    <label>
      {title}
      <input
        required
        type="number"
        min={min}
        max="999999999.99"
        step="0.01"
        inputMode="decimal"
        placeholder="0.00"
        name={name}
        defaultValue={value == null ? '' : (value / 100).toFixed(2)}
        onChange={(e) => change?.(cents(e.target.value))}
      />
    </label>
  )
}

type BankLine = Site &
  StatementLine & {
    id: string
    account: string
    revision: number
    ledgerId: string | null
    ledgerRevision: number
    matchedBy: string
    matched: string
  }
type Entry = Site & {
  id: string
  date: string
  reference: string
  amountMinor: number
  name: string
  revision: number
}
function Import({ close, branchId, save }: { close: () => void; branchId: Site['branchId']; save: Save }) {
  const [lines, set] = useState<StatementLine[]>([])
  const [error, report] = useState('')
  return (
    <Sheet
      title="Import bank statement"
      submit="Import statement"
      close={close}
      disabled={!lines.length}
      save={(f) => save('import', { account: text(f, 'account'), branchId, lines }, 'Statement imported')}
    >
      <label>
        Bank account label
        <input name="account" placeholder="Operating account" maxLength={80} required />
      </label>
      <p>
        Use a CSV with Date (YYYY-MM-DD), Reference, Amount and optional Description. Enter debits as negative
        amounts or use separate Debit and Credit columns.
      </p>
      <a
        download="bank-statement.csv"
        href="data:text/csv;charset=utf-8,Date%2CReference%2CAmount%2CDescription%0A"
      >
        Download CSV template
      </a>
      <label>
        Statement CSV
        <input
          required
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const input = e.currentTarget,
              file = input.files?.[0]
            set([])
            report('')
            if (!file) return
            try {
              if (file.size > 1000000) throw new Error('Choose a CSV under 1 MB.')
              const parsed = parseStatement(await file.text())
              if (file === input.files?.[0]) set(parsed)
            } catch (err) {
              if (file === input.files?.[0]) report((err as Error).message)
            }
          }}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!!lines.length && (
        <>
          <Total
            label={lines.length + ' entries · Net change'}
            amount={lines.reduce((sum, l) => sum + l.amountMinor, 0)}
          />
          <div className="bp-scroll">
            {lines.map((line, i) => (
              <Total key={i} label={line.date + ' · ' + line.reference} amount={line.amountMinor} />
            ))}
          </div>
        </>
      )}
    </Sheet>
  )
}
function Bank({ data, save, branchId }: Props<{ lines: BankLine[]; ledger: Entry[] }>) {
  const [dialog, show] = useState<
    { action: 'import' } | { action: 'match' | 'unmatch' | 'remove'; line: BankLine }
  >()
  const [filter, setFilter] = useState('All')
  const [query, search] = useState('')
  const close = () => show(undefined)
  const records = data.lines.filter((l) => l.branchId === branchId)
  const ledger = new Map(data.ledger.filter((e) => e.branchId === branchId).map((e) => [e.id, e]))
  const linked = new Set(data.lines.map((l) => l.ledgerId))
  const status = (line: BankLine) =>
    !line.ledgerId
      ? 'Unmatched'
      : ledger.get(line.ledgerId)?.revision === line.ledgerRevision
        ? 'Matched'
        : 'Check change'
  const valid = records.filter((l) => status(l) === 'Matched')
  const visible = records.filter(
    (l) =>
      (filter === 'All' || status(l) === filter) &&
      [l.reference, l.account, l.description, l.date, l.ledgerId]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  const choices = (line: BankLine) =>
    [...ledger.values()]
      .filter((e) => e.amountMinor === line.amountMinor && !linked.has(e.id))
      .sort(
        (a, b) =>
          Number(b.reference === line.reference) - Number(a.reference === line.reference) ||
          Number(b.date === line.date) - Number(a.date === line.date),
      )
  const line = dialog && dialog.action !== 'import' ? dialog.line : null
  return (
    <>
      <Heading
        title="Bank reconciliation"
        hint="Match each bank entry to a posted receipt, salary or transaction."
      >
        <button className="primary" onClick={() => show({ action: 'import' })}>
          <Upload />
          Import statement
        </button>
      </Heading>
      <Wrap
        title={valid.length + ' of ' + records.length + ' matched'}
        tools={
          <div className="bp-actions">
            <input
              type="search"
              placeholder="Search statement"
              aria-label="Search statement"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="Match status" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {['All', 'Unmatched', 'Matched', 'Check change'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
        }
      >
        {!visible.length && (
          <Empty
            title={records.length ? 'No entries found' : 'No bank entries yet'}
            hint={
              records.length
                ? 'Change the search or status filter.'
                : 'Import a statement CSV to review deposits and withdrawals.'
            }
          />
        )}
        {visible.map((l) => {
          const entry = l.ledgerId && ledger.get(l.ledgerId)
          return (
            <Row
              key={l.id}
              title={l.reference + ' · ' + money(l.amountMinor)}
              tools={
                <>
                  <span className={'bp-pill ' + (status(l) === 'Matched' ? 'ok' : '')}>{status(l)}</span>
                  {l.ledgerId ? (
                    <button className="secondary" onClick={() => show({ action: 'unmatch', line: l })}>
                      Undo match
                    </button>
                  ) : (
                    <>
                      <button className="secondary" onClick={() => show({ action: 'remove', line: l })}>
                        Remove
                      </button>
                      <button className="secondary" onClick={() => show({ action: 'match', line: l })}>
                        Find match
                      </button>
                    </>
                  )}
                </>
              }
            >
              <small>
                {displayDate(l.date)} · {l.account} {l.description && ' · ' + l.description}
              </small>
              {l.ledgerId && (
                <small>
                  {l.ledgerId} {entry && ' · ' + entry.name} · Matched by {l.matchedBy} · {stamp(l.matched)}
                </small>
              )}
              {status(l) === 'Check change' && (
                <small className="bp-warn">
                  The original entry changed or was removed. Undo the match to review it again.
                </small>
              )}
            </Row>
          )
        })}
      </Wrap>
      {dialog?.action === 'import' && <Import save={save} close={close} branchId={branchId} />}
      {line && dialog?.action === 'match' && (
        <Sheet
          title="Match ledger entry"
          close={close}
          submit="Confirm match"
          disabled={!choices(line).length}
          save={(f) => {
            const entry = ledger.get(text(f, 'ledgerId'))!
            return save(
              'match',
              { id: line.id, revision: line.revision, ledgerId: entry.id, ledgerRevision: entry.revision },
              'Entry matched',
            )
          }}
        >
          <Total label={line.date + ' · ' + line.reference} amount={line.amountMinor} />
          <p>
            {line.account} · {line.description || 'Bank statement'}
          </p>
          {choices(line).length ? (
            <div className="bp-scroll">
              {choices(line).map((e) => (
                <label className="bp-check" key={e.id}>
                  <input required type="radio" name="ledgerId" value={e.id} />
                  <span>
                    {e.name} · {e.id}
                    <small>
                      {e.date} · {e.reference || 'No reference'}
                      {e.reference === line.reference ? ' · Same reference' : ''}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p>
              No available entry has this amount and direction. Check the ledger for missing transactions.
            </p>
          )}
        </Sheet>
      )}
      {line && dialog && (dialog.action === 'unmatch' || dialog.action === 'remove') && (
        <Sheet
          title={dialog.action === 'remove' ? 'Remove statement line?' : 'Undo this match?'}
          close={close}
          danger
          submit={dialog.action === 'remove' ? 'Remove' : 'Undo match'}
          save={() =>
            save(
              dialog.action,
              { id: line.id, revision: line.revision },
              dialog.action === 'remove' ? 'Statement line removed' : 'Match undone',
            )
          }
        >
          <Total label={line.date + ' · ' + line.reference} amount={line.amountMinor} />
          <p>The original ledger entry will stay intact.</p>
        </Sheet>
      )}
    </>
  )
}

type Shift = Site & {
  id: string
  date: string
  cashierId: string
  cashier: string
  opened: string
  closed: string | null
  receiver: string
  received: string | null
  openingMinor: number
  countedMinor: number
  expectedMinor: number
  notes: string
}
type Receipt = Site & { id: string; date: string; name: string; reference: string; amountMinor: number }
type CashData = {
  shifts: Shift[]
  receipts: Receipt[]
  today: string
  linked: { shiftId: string; paymentId: string; amountMinor: number; voided: number }[]
}
function Signature({ user }: { user: User }) {
  return (
    <label>
      Signature
      <input required autoComplete="off" name="signature" maxLength={120} />
      <small>Type your full account name to sign as {user.name}.</small>
    </label>
  )
}
function CloseShift({
  shift,
  receipts,
  close,
  save,
  user,
}: {
  shift: Shift
  receipts: Receipt[]
  close: () => void
  save: Save
  user: User
}) {
  const [ids, select] = useState<string[]>([])
  const [counted, count] = useState(0)
  const expected =
    shift.openingMinor + receipts.reduce((s, r) => s + (ids.includes(r.id) ? r.amountMinor : 0), 0)
  return (
    <Sheet
      title="Balance cash drawer"
      close={close}
      submit="Sign and hand over"
      save={(f) =>
        save(
          'close',
          {
            id: shift.id,
            signature: text(f, 'signature'),
            notes: text(f, 'notes'),
            expectedMinor: expected,
            countedMinor: parseAmount(f.get('counted')),
            receiptIds: ids,
          },
          'Signed handover awaiting receipt',
        )
      }
    >
      <Total label={shift.date + ' · Opening float'} amount={shift.openingMinor} />
      <p>
        Choose the receipts you collected in cash for this shift. Bank transfers, online payments and
        previously assigned receipts are excluded.
      </p>
      {!receipts.length && <p>No unassigned manual receipts for this date.</p>}
      <div className="bp-scroll">
        {receipts.map((r) => (
          <label className="bp-check" key={r.id}>
            <input
              type="checkbox"
              checked={ids.includes(r.id)}
              onChange={(e) => select(e.target.checked ? [...ids, r.id] : ids.filter((id) => id !== r.id))}
            />
            <span>
              {r.name} · {money(r.amountMinor)}
              <small>
                {r.id} {r.reference && ' · ' + r.reference}
              </small>
            </span>
          </label>
        ))}
      </div>
      <Total label="Expected cash" amount={expected} />
      <Price name="counted" title="Cash counted including float" change={count} />
      <Total
        label={counted === expected ? 'Balanced' : counted > expected ? 'Over' : 'Short'}
        amount={Math.abs(counted - expected)}
      />
      <label>
        {counted === expected ? 'Handover notes (optional)' : 'Reason for difference'}
        <input required={counted !== expected} name="notes" maxLength={320} />
      </label>
      <Signature user={user} />
    </Sheet>
  )
}
function Tills({ data, save, branchId, user }: Props<CashData>) {
  const [dialog, show] = useState<Shift | 'open'>()
  const close = () => show(undefined)
  const shifts = data.shifts.filter((s) => s.branchId === branchId)
  const active = data.shifts.find((s) => !s.closed && s.cashierId === user.id)
  return (
    <>
      <Heading
        title="Cash handover"
        hint="Balance the till against cash receipts. A second person signs for the cash."
      >
        {active ? (
          <button className="primary" onClick={() => show(active)}>
            Balance shift · {active.id}
          </button>
        ) : (
          <button className="primary" onClick={() => show('open')}>
            <Plus />
            Open shift
          </button>
        )}
      </Heading>
      <Wrap title="Shift register">
        {!shifts.length && (
          <Empty title="No shifts recorded" hint="Open your shift with the cash float in your drawer." />
        )}
        {shifts.map((s) => {
          const linked = data.linked.filter((l) => l.shiftId === s.id)
          return (
            <Row
              key={s.id}
              title={s.cashier + ' · ' + s.id}
              tools={
                <>
                  <span className={'bp-pill ' + (s.received ? 'ok' : '')}>
                    {s.received ? 'Received' : s.closed ? 'Awaiting receipt' : 'Open'}
                  </span>
                  {s.cashierId !== user.id && s.closed && !s.received && (
                    <button className="secondary" onClick={() => show(s)}>
                      Sign receipt
                    </button>
                  )}
                </>
              }
            >
              <small>
                {displayDate(s.date)} · Opening float {money(s.openingMinor)} · Opened {stamp(s.opened)}
              </small>
              {s.closed && (
                <>
                  <small>
                    Expected {money(s.expectedMinor)} · Counted {money(s.countedMinor)} · Difference{' '}
                    {money(s.countedMinor - s.expectedMinor)}
                  </small>
                  <small>
                    Signed by {s.cashier} · {stamp(s.closed)} {s.notes && ' · ' + s.notes}
                  </small>
                  {s.received && (
                    <small>
                      Received by {s.receiver} · {stamp(s.received)}
                    </small>
                  )}
                  {!!linked.length && (
                    <details>
                      <summary>{linked.length} cash receipts</summary>
                      {linked.map((l) => (
                        <small key={l.paymentId}>
                          {l.paymentId} · {money(l.amountMinor)} {l.voided ? ' · Voided' : ''}
                        </small>
                      ))}
                    </details>
                  )}
                  {linked.some((l) => l.voided) && (
                    <small className="bp-warn">
                      A receipt was voided after closing. Check the signed cash total.
                    </small>
                  )}
                </>
              )}
            </Row>
          )
        })}
      </Wrap>
      {dialog === 'open' ? (
        <Sheet
          title="Open cash shift"
          submit="Open shift"
          close={close}
          save={(f) =>
            save(
              'open',
              { branchId, date: text(f, 'date'), openingMinor: parseAmount(f.get('float')) },
              'Cash shift opened',
            )
          }
        >
          <label>
            Business date
            <input type="date" name="date" defaultValue={data.today} max={data.today} required />
          </label>
          <Price title="Opening cash float" name="float" value={0} />
        </Sheet>
      ) : dialog?.closed ? (
        <Sheet
          title="Receive cash handover"
          submit="Sign receipt"
          close={close}
          save={(f) =>
            save(
              'receive',
              { id: dialog.id, countedMinor: dialog.countedMinor, signature: text(f, 'signature') },
              'Cash receipt signed',
            )
          }
        >
          <Total label={dialog.cashier + ' · ' + dialog.date} amount={dialog.countedMinor} />
          <Total label="Difference" amount={dialog.countedMinor - dialog.expectedMinor} />
          <p>{dialog.notes}</p>
          <p>I confirm that I received the counted cash shown above.</p>
          <Signature user={user} />
        </Sheet>
      ) : (
        dialog && (
          <CloseShift
            shift={dialog}
            user={user}
            close={close}
            save={save}
            receipts={data.receipts.filter((r) => r.date === dialog.date && r.branchId === dialog.branchId)}
          />
        )
      )}
    </>
  )
}
type Item = Site & { id: string; name: string; location: string; quantity: number; previous: string | null }
type Count = Site & {
  id: string
  counter: string
  counterId: string
  created: string
  status: string
  notes: string
  reviewer: string
  reviewed: string
  decision: string
}
type CountLine = {
  countId: string
  itemId: string
  name: string
  location: string
  expected: number
  counted: number
  stockId: string
}
type StockData = { counts: Count[]; lines: CountLine[]; items: Item[] }
function CountForm({
  items,
  save,
  close,
  branchId,
}: {
  items: Item[]
  save: Save
  close: () => void
  branchId: Site['branchId']
}) {
  const [counts, set] = useState<Record<string, string>>({})
  const lines = items
    .filter((i) => counts[i.id])
    .map((i) => ({
      itemId: i.id,
      expected: i.quantity,
      previous: i.previous,
      name: i.name,
      location: i.location,
      counted: Number(counts[i.id]),
    }))
  return (
    <Sheet
      title="Record physical count"
      submit="Submit for approval"
      close={close}
      disabled={!lines.length}
      save={(f) => save('submit', { branchId, lines, notes: text(f, 'notes') }, 'Stock count submitted')}
    >
      <p>Leave uncounted items blank. A second inventory officer must approve any stock changes.</p>
      <div className="bp-scroll">
        {items.map((i) => (
          <label key={i.id} className="bp-count">
            <span>
              {i.name} · {i.location}
              <small>
                On hand {i.quantity} {counts[i.id] && ' · Variance ' + (Number(counts[i.id]) - i.quantity)}
              </small>
            </span>
            <input
              type="number"
              min="0"
              max="999999999"
              step="1"
              inputMode="numeric"
              placeholder="Count"
              value={counts[i.id] || ''}
              onChange={(e) => set({ ...counts, [i.id]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <b>
        {lines.length} counted · {lines.filter((l) => l.counted !== l.expected).length} differences
      </b>
      <label>
        Count notes
        <input name="notes" maxLength={320} placeholder="Location, condition or reason for variance" />
      </label>
    </Sheet>
  )
}
function Variances({ lines }: { lines: CountLine[] }) {
  return (
    <div className="bp-lines">
      {lines.map((l) => (
        <div key={l.itemId}>
          <b>
            {l.name} · {l.location}
          </b>
          <small>
            On hand {l.expected} · Counted {l.counted} · Variance {l.counted > l.expected ? '+' : ''}
            {l.counted - l.expected}
            {l.stockId && ' · ' + l.stockId}
          </small>
        </div>
      ))}
    </div>
  )
}
function Stocks({ data, save, user, branchId }: Props<StockData>) {
  const [dialog, show] = useState<
    { action: 'new'; items: Item[] } | { action: 'approve' | 'reject'; count: Count }
  >()
  const close = () => show(undefined)
  const items = data.items.filter((i) => i.branchId === branchId)
  const counts = data.counts.filter((c) => c.branchId === branchId)
  const lines = (c: Count) => data.lines.filter((l) => l.countId === c.id)
  return (
    <>
      <Heading
        title="Stock counts"
        hint="Count stock by location and review differences before updating inventory."
      >
        <button className="primary" disabled={!items.length} onClick={() => show({ action: 'new', items })}>
          <Plus />
          New stocktake
        </button>
      </Heading>
      <Wrap title={counts.filter((c) => c.status === 'Pending').length + ' awaiting approval'}>
        {!counts.length && (
          <Empty
            title="No counts recorded"
            hint={
              items.length
                ? 'Start a physical count for one or more items.'
                : 'Add active items in Inventory to start a count.'
            }
          />
        )}
        {counts.map((c) => (
          <Row
            key={c.id}
            title={c.id + ' · ' + c.counter}
            tools={
              <>
                <span className={'bp-pill ' + (c.status === 'Approved' ? 'ok' : '')}>{c.status}</span>
                {c.status === 'Pending' && (
                  <>
                    <button className="secondary" onClick={() => show({ action: 'reject', count: c })}>
                      Reject
                    </button>
                    {c.counterId !== user.id && (
                      <button className="secondary" onClick={() => show({ action: 'approve', count: c })}>
                        Review count
                      </button>
                    )}
                  </>
                )}
              </>
            }
          >
            <small>
              {stamp(c.created)} {c.notes && ' · ' + c.notes}
            </small>
            <Variances lines={lines(c)} />
            {c.reviewed ? (
              <small>
                {c.status} by {c.reviewer} · {stamp(c.reviewed)} {c.decision && ' · ' + c.decision}
              </small>
            ) : (
              c.counterId === user.id && <small>Waiting for a second inventory officer to approve.</small>
            )}
          </Row>
        ))}
      </Wrap>
      {dialog?.action === 'new' ? (
        <CountForm save={save} close={close} branchId={branchId} items={dialog.items} />
      ) : (
        dialog && (
          <Sheet
            title={'Review ' + dialog.count.id}
            submit={dialog.action === 'approve' ? 'Approve and post' : 'Reject count'}
            danger={dialog.action === 'reject'}
            close={close}
            save={(f) =>
              save(
                dialog.action,
                { id: dialog.count.id, decision: text(f, 'decision') },
                dialog.action === 'approve' ? 'Inventory updated' : 'Count rejected',
              )
            }
          >
            <p>
              {dialog.action === 'approve'
                ? 'Approval posts the differences as inventory movements.'
                : 'Rejecting this count leaves stock unchanged.'}
            </p>
            <Variances lines={lines(dialog.count)} />
            <label>
              Decision notes
              <input required={dialog.action === 'reject'} maxLength={320} name="decision" />
            </label>
          </Sheet>
        )
      )}
    </>
  )
}
type Supplier = Site & { id: string; name: string; archived: number }
type Request = Site & {
  id: string
  quantity: number
  name: string
  location: string
  created: string
  revision: number
  closed: string | null
  orderId: string
  status: string
  supplierId: string
  reason: string
  decidedBy: string
}
type Offer = {
  supplierId: string
  requestId: string
  unitMinor: number
  delivery: string
  reference: string
  terms: string
}
type QuoteData = { items: Item[]; suppliers: Supplier[]; requests: Request[]; offers: Offer[]; today: string }
function Quotes({ data, save, branchId }: Props<QuoteData>) {
  const [dialog, show] = useState<
    { action: 'create' } | { action: 'offer' | 'award' | 'cancel'; row: Request; offer?: Offer }
  >()
  const [supplier, choose] = useState('')
  const close = () => {
    show(undefined)
    choose('')
  }
  const requests = data.requests.filter((q) => q.branchId === branchId)
  const items = data.items.filter((i) => i.branchId === branchId)
  const suppliers = data.suppliers.filter((s) => s.branchId === branchId)
  const active = suppliers.filter((s) => !s.archived)
  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || id
  const valid = (o: Offer) => active.some((s) => s.id === o.supplierId) && o.delivery >= data.today
  const offers = (r: Request) => data.offers.filter((o) => o.requestId === r.id)
  const row = dialog && dialog.action !== 'create' ? dialog.row : undefined
  const previous = row && offers(row).find((o) => o.supplierId === supplier)
  return (
    <>
      <Heading
        title="Compare quotations"
        hint="Compare prices and delivery terms before awarding a purchase order."
      >
        <button className="primary" disabled={!items.length} onClick={() => show({ action: 'create' })}>
          <Plus />
          New request
        </button>
      </Heading>
      <Wrap title="Quotation requests">
        {!requests.length && (
          <Empty
            title="No requests yet"
            hint={
              items.length
                ? 'Start a request, then record prices from two or more suppliers.'
                : 'Add stock items in Inventory and suppliers in Purchasing.'
            }
          />
        )}
        {requests.map((r) => {
          const bids = offers(r),
            current = bids.filter(valid)
          return (
            <div className="bp-request" key={r.id}>
              <Row
                title={r.name + ' × ' + r.quantity}
                tools={
                  r.closed ? (
                    <span className="bp-pill ok">
                      {r.orderId ? r.orderId + ' · ' + r.status : 'Cancelled'}
                    </span>
                  ) : (
                    <>
                      <button className="secondary" onClick={() => show({ action: 'cancel', row: r })}>
                        Cancel request
                      </button>
                      <button
                        className="secondary"
                        disabled={!active.length}
                        onClick={() => show({ action: 'offer', row: r })}
                      >
                        Add quotation
                      </button>
                    </>
                  )
                }
              >
                <small>
                  {r.id} · {r.location} · {stamp(r.created)}
                </small>
                {!r.closed && current.length < 2 && (
                  <small>
                    {active.length < 2
                      ? 'Add at least two active suppliers in Purchasing.'
                      : 'Two current quotations are needed to award.'}
                  </small>
                )}
                {r.closed && (
                  <small>
                    {r.orderId ? 'Awarded to ' + supplierName(r.supplierId) : 'Cancelled'} by {r.decidedBy} ·{' '}
                    {stamp(r.closed)} · {r.reason}
                  </small>
                )}
              </Row>
              {bids.map((o) => (
                <Row
                  key={o.supplierId}
                  title={supplierName(o.supplierId) + ' · ' + money(o.unitMinor * r.quantity)}
                  tools={
                    !r.closed && (
                      <>
                        {!valid(o) ? (
                          <span className="bp-pill">Out of date</span>
                        ) : (
                          o.unitMinor === current[0]?.unitMinor &&
                          current.length > 1 && <span className="bp-pill ok">Lowest total</span>
                        )}
                        {active.some((s) => s.id === o.supplierId) && (
                          <button
                            className="secondary"
                            onClick={() => {
                              choose(o.supplierId)
                              show({ action: 'offer', row: r })
                            }}
                          >
                            Edit
                          </button>
                        )}
                        <button
                          className="secondary"
                          disabled={current.length < 2 || !valid(o)}
                          onClick={() => show({ action: 'award', row: r, offer: o })}
                        >
                          Award
                        </button>
                      </>
                    )
                  }
                >
                  <small>
                    {o.reference} · {money(o.unitMinor)} each · Delivery {displayDate(o.delivery)}
                  </small>
                  {o.terms && <small>{o.terms}</small>}
                </Row>
              ))}
            </div>
          )
        })}
      </Wrap>
      {dialog?.action === 'create' && (
        <Sheet
          title="New quotation request"
          submit="Create request"
          close={close}
          save={(f) =>
            save(
              'create',
              { itemId: text(f, 'item'), quantity: Number(f.get('quantity')) },
              'Request created',
            )
          }
        >
          <label>
            Stock item
            <select name="item" required>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.location}
                </option>
              ))}
            </select>
          </label>
          <label>
            Quantity
            <input type="number" name="quantity" required min="1" max="999999999" step="1" />
          </label>
        </Sheet>
      )}
      {dialog?.action === 'offer' && row && (
        <Sheet
          title={previous ? 'Edit quotation' : 'Add quotation'}
          submit="Save quotation"
          close={close}
          save={(f) =>
            save(
              'offer',
              {
                id: row.id,
                revision: row.revision,
                supplierId: supplier,
                reference: text(f, 'reference'),
                delivery: text(f, 'delivery'),
                unitMinor: parseAmount(f.get('price')),
                terms: text(f, 'terms'),
              },
              'Quotation saved',
            )
          }
        >
          <p>
            {row.name} × {row.quantity} · Include all charges in the unit price.
          </p>
          <label>
            Supplier
            <select required value={supplier} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose a supplier</option>
              {active.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div key={supplier} className="bp-fields">
            <label>
              Quote reference
              <input name="reference" defaultValue={previous?.reference} required maxLength={80} />
            </label>
            <Price title="Unit price" min={0.01} name="price" value={previous?.unitMinor} />
            <label>
              Delivery date
              <input
                name="delivery"
                type="date"
                min={data.today}
                required
                defaultValue={previous?.delivery}
              />
            </label>
            <label>
              Supplier terms
              <input maxLength={250} name="terms" defaultValue={previous?.terms} />
            </label>
          </div>
        </Sheet>
      )}
      {dialog && dialog.action !== 'offer' && dialog.action !== 'create' && row && (
        <Sheet
          title={dialog.offer ? 'Award purchase order' : 'Cancel request?'}
          submit={dialog.offer ? 'Award and create order' : 'Cancel request'}
          close={close}
          danger={!dialog.offer}
          save={(f) =>
            save(
              dialog.action,
              {
                id: row.id,
                revision: row.revision,
                supplierId: dialog.offer?.supplierId,
                reason: text(f, 'reason'),
              },
              dialog.offer ? 'Order created in Purchasing' : 'Request cancelled',
            )
          }
        >
          <p>
            {row.id} · {row.name} × {row.quantity}
          </p>
          {dialog.offer && (
            <>
              <Total
                label={supplierName(dialog.offer.supplierId)}
                amount={row.quantity * dialog.offer.unitMinor}
              />
              <p>
                Delivery {displayDate(dialog.offer.delivery)} · {dialog.offer.terms}
              </p>
            </>
          )}
          <label>
            {dialog.offer ? 'Award reason' : 'Cancellation reason'}
            <input name="reason" required maxLength={250} />
          </label>
        </Sheet>
      )}
    </>
  )
}

export default function View(props: Actions & { page: string; data: any }) {
  const { school, data, page, write, navigate } = props
  const [site, select] = useState<string | null>()
  const branches: Branch[] = data.branches || []
  const branchId =
    branches.find((b) => b.id === site)?.id ?? (site === null ? null : (branches[0]?.id ?? null))
  const save: Save = (action, body, message) =>
    write('extensions', { page, action, ...body }, 'POST', message)
  const common = { save, data, branchId, user: school.user }
  if (page === 'paytools')
    return (
      <Payouts
        {...props}
        write={(path, body, _method, message) =>
          write('extensions', { page, ...body, id: path.split('/')[1] }, 'POST', message)
        }
      />
    )
  const links = {
    quotes: ['purchasing', 'Purchasing'],
    bankmatch: ['finance', 'Finance'],
    stocks: ['inventory', 'Inventory'],
    tills: ['fees', 'Fees'],
  } as const
  const link = links[page as keyof typeof links]
  return (
    <div className="bp">
      <div className="bp-tools">
        {branches.length > 1 ? (
          <label>
            Branch{' '}
            <select value={branchId ?? ''} onChange={(e) => select(e.target.value || null)}>
              {branches.map((b) => (
                <option key={b.id ?? ''} value={b.id ?? ''}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>{branches[0]?.id ? branches[0].name : ''}</span>
        )}
        {link && (
          <button className="secondary" onClick={() => navigate(link[0])}>
            {link[1]} <ArrowUpRight />
          </button>
        )}
      </div>
      <div key={branchId}>
        {page === 'bankmatch' ? (
          <Bank {...common} />
        ) : page === 'tills' ? (
          <Tills {...common} />
        ) : page === 'stocks' ? (
          <Stocks {...common} />
        ) : (
          <Quotes {...common} />
        )}
      </div>
    </div>
  )
}
