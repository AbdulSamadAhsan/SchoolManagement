import { BranchField, branchName } from './office-branch'
import { useState } from 'react'
import { ArrowRight, PackagePlus, Plus, X } from 'lucide-react'
import { accessible, type Actions, type School } from './model'
import { Modal, Empty } from './ui'
import { SubmitForm } from './forms'
import { displayAmount, displayDate, parseAmount, today, amountPattern } from './billing'
import './treasury.css'
import './purchasing.css'

type Supplier = {
  branchId?: string | null
  id: string
  name: string
  contact: string
  phone: string
  email: string
  address: string
  archived: boolean
  revision: number
}
type Order = {
  id: string
  supplierId: string
  date: string
  expected: string
  notes: string
  totalMinor: number
  status: 'Ordered' | 'Part received' | 'Received' | 'Cancelled'
  revision: number
}
type Line = {
  orderId: string
  itemId: string
  name: string
  location: string
  quantity: number
  unitMinor: number
  received: number
}
type Delivery = {
  orderId: string
  id: string
  itemId: string
  quantity: number
  date: string
  reference: string
  stockId: string
}
type Invoice = {
  paid: number
  reserved: number
  remaining: number
  history: {
    id: number
    status: string
    payment: string
    paidOn: string
    amountMinor: number
    transactionId: string | null
    expenseId: string | null
  }[]
  orderId: string
  id: string
  reference: string
  date: string
  dueDate: string
  amountMinor: number
  paidOn: string | null
  payment: string | null
  voided: boolean
}

export interface PurchasingState {
  purchasing?: {
    canPost: boolean
    canRequest: boolean
    suppliers: Supplier[]
    orders: Order[]
    lines: Line[]
    deliveries: Delivery[]
    invoices: Invoice[]
  }
}
type Dialog =
  | { action: 'supplier'; supplier?: Supplier }
  | { action: 'archive'; supplier: Supplier }
  | { action: 'order'; supplierId?: string }
  | { action: 'receive'; order: Order; line: Line }
  | { action: 'invoice'; order: Order; unbilled: number }
  | { action: 'cancel'; order: Order }
  | { action: 'settle' | 'void'; order: Order; invoice: Invoice }

const labels = {
  supplier: 'Add supplier',
  archive: 'Archive supplier',
  order: 'Create purchase order',
  receive: 'Receive stock',
  invoice: 'Record invoice',
  settle: 'Record invoice payment',
  void: 'Void invoice',
  cancel: 'Cancel order',
}
const open = (o: Order) => o.status === 'Ordered' || o.status === 'Part received'
const amountTotal = (entries: Invoice[]) => entries.reduce((sum, i) => sum + i.amountMinor, 0)

function SupplierFields({ supplier }: { supplier?: Supplier }) {
  return (
    <>
      <label>
        Supplier name
        <input name="name" required maxLength={120} defaultValue={supplier?.name} readOnly={!!supplier} />
      </label>
      <label>
        Contact person
        <input name="contact" required maxLength={120} defaultValue={supplier?.contact} />
      </label>
      <label>
        Email
        <input type="email" name="email" maxLength={254} defaultValue={supplier?.email} />
      </label>
      <label>
        Phone
        <input type="tel" name="phone" maxLength={40} defaultValue={supplier?.phone} />
        <small>Provide an email or phone number.</small>
      </label>
      <label>
        Address
        <input name="address" maxLength={300} defaultValue={supplier?.address} />
      </label>
    </>
  )
}
function OrderFields({ school, supplierId }: { school: School; supplierId?: string }) {
  const [vendor, setVendor] = useState(supplierId || '')
  const targetBranch = school.purchasing!.suppliers.find((s) => s.id === vendor)?.branchId
  const inventory = school.inventory!.filter((i) => !i.archived && (!vendor || i.branchId === targetBranch))
  const suppliers = school.purchasing!.suppliers.filter((s) => !s.archived)
  const [items, change] = useState([{ itemId: '', quantity: '1', unit: '' }])
  const [date, setDate] = useState(today())
  function set(index: number, values: Partial<(typeof items)[number]>) {
    change(items.map((item, i) => (i === index ? { ...item, ...values } : item)))
  }
  const total = items.reduce(
    (sum, item) => sum + (amountPattern.test(item.unit) ? parseAmount(item.unit) * Number(item.quantity) : 0),
    0,
  )
  return (
    <>
      <label>
        Supplier
        <select
          name="supplierId"
          value={vendor}
          onChange={(e) => {
            setVendor(e.target.value)
            change([{ itemId: '', quantity: '1', unit: '' }])
          }}
          required
          data-focus
        >
          <option value="">Choose supplier</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {branchName(school, s.branchId) && ' · ' + branchName(school, s.branchId)}
            </option>
          ))}
        </select>
      </label>
      {vendor && !inventory.length && (
        <small>Add inventory for this supplier’s branch before ordering.</small>
      )}
      <div className="purchase-dates">
        <label>
          Order date
          <input
            type="date"
            required
            name="date"
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          Expected delivery
          <input type="date" required name="expected" min={date} />
        </label>
      </div>
      {items.map((item, index) => (
        <div className="purchase-item" key={index}>
          <label>
            Inventory item
            <select
              name="itemId"
              required
              value={item.itemId}
              onChange={(e) => set(index, { itemId: e.target.value })}
            >
              <option value="">Choose item</option>
              {inventory.map((i) => (
                <option
                  key={i.id}
                  value={i.id}
                  disabled={items.some((other, j) => index !== j && other.itemId === i.id)}
                >
                  {i.name}
                  {i.location ? ' · ' + i.location : ''} · {i.quantity} in stock
                </option>
              ))}
            </select>
          </label>
          <label>
            Quantity
            <input
              type="number"
              min="1"
              max="999999999"
              name="quantity"
              required
              value={item.quantity}
              onChange={(e) => set(index, { quantity: e.target.value })}
            />
          </label>
          <label>
            Unit cost
            <input
              name="unit"
              required
              inputMode="decimal"
              placeholder="0.00"
              value={item.unit}
              onChange={(e) => set(index, { unit: e.target.value })}
            />
          </label>
          <button
            type="button"
            className="icon-btn"
            aria-label={'Remove item ' + (index + 1)}
            disabled={items.length === 1}
            onClick={() => change(items.filter((_, i) => i !== index))}
          >
            <X />
          </button>
        </div>
      ))}
      <div className="purchase-tally">
        <button
          type="button"
          className="text-btn"
          disabled={items.length >= Math.min(inventory.length, 50)}
          onClick={() => change([...items, { itemId: '', quantity: '1', unit: '' }])}
        >
          <Plus />
          Add item
        </button>
        <b>Order total · {displayAmount(total)}</b>
      </div>
      <label>
        Notes
        <input name="notes" maxLength={350} />
      </label>
      <p>
        Save this order for tracking. Send it to the supplier separately. Stock changes when you record a
        delivery.
      </p>
    </>
  )
}
function PurchasingDialog({
  school,
  write,
  dialog,
  close,
  saved,
}: Pick<Actions, 'school' | 'write'> & { dialog: Dialog; close: () => void; saved: () => void }) {
  const { action } = dialog
  const [mode, setMode] = useState('external')
  const { canRequest, canPost } = school.purchasing!
  const years = school.academicSessions || []
  const submit =
    action === 'settle'
      ? mode === 'approval'
        ? 'Submit for approval'
        : mode === 'expense'
          ? 'Post expense'
          : 'Record payment'
      : undefined
  const supplier = 'supplier' in dialog ? dialog.supplier : undefined
  const order = 'order' in dialog ? dialog.order : undefined
  const title = supplier
    ? action === 'supplier'
      ? 'Edit supplier'
      : supplier.archived
        ? 'Restore supplier'
        : 'Archive supplier'
    : labels[action]
  const day = today()
  return (
    <Modal title={title} close={close} wide={action === 'order'}>
      <SubmitForm
        close={close}
        submit={submit || title}
        danger={action === 'cancel' || action === 'void'}
        onSave={async (data) => {
          let input: Record<string, unknown> = { action, ...Object.fromEntries(data) }
          if (supplier) Object.assign(input, { supplierId: supplier.id, revision: supplier.revision })
          if (order) Object.assign(input, { orderId: order.id, revision: order.revision })
          if (dialog.action === 'order') {
            const quantities = data.getAll('quantity')
            const units = data.getAll('unit')
            const lines = data.getAll('itemId').map((itemId, i) => ({
              itemId,
              quantity: Number(quantities[i]),
              unitMinor: parseAmount(units[i]),
            }))
            input = {
              action,
              supplierId: data.get('supplierId'),
              date: data.get('date'),
              expected: data.get('expected'),
              notes: data.get('notes'),
              lines,
            }
          }
          if (dialog.action === 'receive')
            Object.assign(input, { itemId: dialog.line.itemId, quantity: Number(data.get('quantity')) })
          if ('invoice' in dialog) input.invoiceId = dialog.invoice.id
          if (action === 'invoice' || action === 'settle') {
            input.amountMinor = parseAmount(data.get('amount'))
            delete input.amount
          }
          await write(
            'purchasing',
            input,
            'POST',
            action === 'receive'
              ? 'Inventory updated'
              : action === 'order'
                ? 'Order created'
                : 'Purchasing record saved',
          )
          saved()
        }}
      >
        {action === 'supplier' && (
          <>
            <SupplierFields supplier={supplier} />
            {!supplier && <BranchField school={school} />}
          </>
        )}
        {dialog.action === 'archive' && (
          <p>
            {dialog.supplier.archived ? 'Allow new orders for ' : 'Stop new orders for '}
            {dialog.supplier.name}? You can still complete existing orders.
          </p>
        )}
        {dialog.action === 'order' && <OrderFields school={school} supplierId={dialog.supplierId} />}
        {order && (
          <p>
            <b>
              {order.id} · {school.purchasing!.suppliers.find((s) => s.id === order.supplierId)?.name}
            </b>
            <br />
            Ordered {displayDate(order.date)} · {displayAmount(order.totalMinor)}
          </p>
        )}
        {dialog.action === 'cancel' && (
          <p>Cancel this entire order? It will stay in your history and can no longer receive deliveries.</p>
        )}
        {dialog.action === 'receive' && (
          <>
            <label>
              Quantity received · {dialog.line.name}
              <input
                type="number"
                name="quantity"
                min="1"
                max={dialog.line.quantity - dialog.line.received}
                defaultValue={dialog.line.quantity - dialog.line.received}
                required
              />
              <small>
                {dialog.line.quantity - dialog.line.received} remaining. Receiving adds this quantity to
                inventory{dialog.line.location ? ' at ' + dialog.line.location : ''}.
              </small>
            </label>
            <label>
              Delivery date
              <input type="date" required name="date" min={dialog.order.date} max={day} defaultValue={day} />
            </label>
            <label>
              Delivery note number
              <input name="reference" required maxLength={80} />
            </label>
          </>
        )}
        {dialog.action === 'invoice' && (
          <>
            <label>
              Invoice number
              <input name="reference" required maxLength={80} />
            </label>
            <label>
              Invoice amount
              <input
                name="amount"
                required
                inputMode="decimal"
                defaultValue={(dialog.unbilled / 100).toFixed(2)}
              />
              <small>Up to {displayAmount(dialog.unbilled)} of delivered goods remains unbilled.</small>
            </label>
            <div className="purchase-dates">
              <label>
                Invoice date
                <input
                  type="date"
                  required
                  name="date"
                  min={dialog.order.date}
                  max={day}
                  defaultValue={day}
                />
              </label>
              <label>
                Due date
                <input type="date" required name="dueDate" min={dialog.order.date} />
              </label>
            </div>
          </>
        )}
        {'invoice' in dialog && (
          <p>
            Invoice {dialog.invoice.reference} · {displayAmount(dialog.invoice.amountMinor)}
          </p>
        )}
        {dialog.action === 'void' && (
          <p>
            Void this invoice to release its amount for correction? A record of the original stays on the
            order.
          </p>
        )}
        {dialog.action === 'settle' && (
          <>
            <label>
              Amount to record
              <input
                type="number"
                name="amount"
                step="0.01"
                required
                min="0.01"
                max={(dialog.invoice.remaining / 100).toFixed(2)}
                defaultValue={(dialog.invoice.remaining / 100).toFixed(2)}
              />
              <small>Available balance · {displayAmount(dialog.invoice.remaining)}</small>
            </label>
            <label>
              Finance action
              <select name="mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="external">Record reference only</option>
                {canRequest && <option value="approval">Submit expense for approval</option>}
                {canPost && <option value="expense">Post expense to ledger</option>}
              </select>
            </label>
            {mode !== 'external' && (
              <label>
                Academic session
                <select name="sessionId" required defaultValue={years.find((y) => y.active)?.id}>
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {mode === 'approval' ? 'Expense date' : 'Payment date'}
              <input
                type="date"
                required
                name="paidOn"
                min={dialog.invoice.date}
                max={day}
                defaultValue={day}
              />
            </label>
            <label>
              Payment reference
              <input name="payment" required maxLength={mode === 'external' ? 120 : 100} />
            </label>
            <p>
              {mode === 'approval'
                ? 'The requested amount stays reserved until another reviewer decides. Approval records the expense and applies it to this invoice.'
                : mode === 'expense'
                  ? 'Confirm money already paid. This creates one linked expense. Do not enter it again in Finance.'
                  : 'For a payment already handled elsewhere. This saves the reference without adding a ledger entry.'}{' '}
              No money is transferred.
            </p>
          </>
        )}
      </SubmitForm>
    </Modal>
  )
}

function PurchaseCard({
  order,
  school,
  show,
}: {
  order: Order
  school: School
  show: (dialog: Dialog) => void
}) {
  const { lines, invoices, deliveries, suppliers } = school.purchasing!
  const items = lines.filter((l) => l.orderId === order.id)
  const bills = invoices.filter((i) => i.orderId === order.id)
  const receipts = deliveries.filter((d) => d.orderId === order.id)
  const delivered = items.reduce((sum, l) => sum + l.received * l.unitMinor, 0)
  const unbilled = delivered - amountTotal(bills.filter((i) => !i.voided))
  const name = suppliers.find((s) => s.id === order.supplierId)?.name
  const late = open(order) && order.expected < today()
  return (
    <section className="panel purchase-card">
      <div className="panel-head">
        <div className="treasury-description">
          <h2>
            {name} · {order.id}
          </h2>
          <small className={late ? 'warning' : ''}>
            Ordered {displayDate(order.date)} · {late ? 'Overdue since' : 'Expected'}{' '}
            {displayDate(order.expected)}
          </small>
          {order.notes && <small>{order.notes}</small>}
        </div>
        <b>{displayAmount(order.totalMinor)}</b>
        <span
          className={
            'treasury-status tone ' +
            (order.status === 'Received' ? 'mint' : late || order.status === 'Cancelled' ? 'peach' : 'blue')
          }
        >
          {order.status}
        </span>
        {order.status === 'Ordered' && (
          <button className="text-btn danger" onClick={() => show({ action: 'cancel', order })}>
            Cancel order
          </button>
        )}
      </div>
      {items.map((line) => (
        <div className="treasury-row" key={line.itemId}>
          <div className="treasury-description">
            <b>{line.name}</b>
            {line.location && <small>{line.location}</small>}
            <small>
              {line.quantity} × {displayAmount(line.unitMinor)} ·{' '}
              {displayAmount(line.quantity * line.unitMinor)}
            </small>
          </div>
          {order.status !== 'Cancelled' && (
            <div className="treasury-progress">
              <small>
                {line.received} of {line.quantity} received
              </small>
              <progress value={line.received} max={line.quantity} />
            </div>
          )}
          {open(order) && line.received < line.quantity && (
            <button className="secondary" onClick={() => show({ action: 'receive', order, line })}>
              <PackagePlus />
              Receive stock
            </button>
          )}
        </div>
      ))}
      {receipts.length > 0 && (
        <div className="treasury-row">
          <div className="treasury-description">
            <details>
              <summary>
                {receipts.length} {receipts.length === 1 ? 'delivery' : 'deliveries'} ·{' '}
                {displayAmount(delivered)} received
              </summary>
              {receipts.map((d) => (
                <small key={d.id}>
                  {displayDate(d.date)} · {d.quantity} × {items.find((i) => i.itemId === d.itemId)?.name} ·{' '}
                  {d.reference} · {d.stockId}
                </small>
              ))}
            </details>
            <small>{displayAmount(unbilled)} unbilled</small>
          </div>
          {unbilled > 0 && (
            <button className="secondary" onClick={() => show({ action: 'invoice', order, unbilled })}>
              Record invoice
            </button>
          )}
        </div>
      )}
      {bills.map((invoice) => {
        const pending = !invoice.voided && !invoice.paidOn
        const overdue = pending && invoice.dueDate < today()
        return (
          <div className="treasury-row" key={invoice.id}>
            <div className="treasury-description">
              <b>
                Invoice {invoice.reference} · {displayAmount(invoice.amountMinor)}
              </b>
              <small className={overdue ? 'warning' : ''}>
                {displayDate(invoice.date)} ·{' '}
                {invoice.voided
                  ? 'Voided'
                  : invoice.paidOn
                    ? 'Paid ' + displayDate(invoice.paidOn) + ' · ' + invoice.payment
                    : (overdue ? 'Overdue since ' : 'Due ') + displayDate(invoice.dueDate)}
              </small>
              {pending && (
                <small>
                  Paid {displayAmount(invoice.paid)} · Pending approval {displayAmount(invoice.reserved)} ·
                  Available {displayAmount(invoice.remaining)}
                </small>
              )}
              {invoice.history.map((item) => (
                <small key={item.id}>
                  {displayDate(item.paidOn)} · {item.status} · {displayAmount(item.amountMinor)} ·{' '}
                  {[item.payment, item.expenseId, item.transactionId].filter(Boolean).join(' · ')}
                </small>
              ))}
            </div>
            {pending && (
              <>
                {invoice.remaining > 0 && (
                  <button className="secondary" onClick={() => show({ action: 'settle', invoice, order })}>
                    Record payment
                  </button>
                )}
                {!invoice.paid && !invoice.reserved && (
                  <button
                    className="text-btn danger"
                    onClick={() => show({ action: 'void', invoice, order })}
                  >
                    Void
                  </button>
                )}
              </>
            )}
          </div>
        )
      })}
    </section>
  )
}

export function Purchasing({ school, write, navigate }: Actions) {
  const { suppliers, orders, invoices } = school.purchasing!
  const [dialog, show] = useState<Dialog>()
  const [directory, toggle] = useState(false)
  const [query, search] = useState('')
  const [filter, choose] = useState('All orders')
  const pending = invoices.filter((i) => !i.paidOn && !i.voided)
  const overdue = pending.filter((i) => i.dueDate < today())
  const active = suppliers.filter((s) => !s.archived)
  const stocked = school.inventory!.some((i) => !i.archived)
  const match = (values: (string | undefined)[]) =>
    values.join(' ').toLowerCase().includes(query.toLowerCase().trim())
  const vendors = suppliers.filter((s) => match([s.name, s.id, s.contact, s.email, s.phone]))
  const filtered = orders.filter(
    (o) =>
      (filter === 'All orders' ||
        filter === o.status ||
        (filter === 'Unpaid invoices' && pending.some((i) => i.orderId === o.id))) &&
      match([
        o.id,
        suppliers.find((s) => s.id === o.supplierId)?.name,
        ...invoices.filter((i) => i.orderId === o.id).map((i) => i.reference),
      ]),
  )
  const switchTab = (suppliers: boolean) => {
    toggle(suppliers)
    search('')
    choose('All orders')
  }
  return (
    <div className="treasury purchasing">
      <div className="page-head">
        <div>
          <h1>Purchasing</h1>
          <p className="date">Suppliers, purchase orders and deliveries to inventory.</p>
        </div>
        <div className="treasury-actions">
          <button className="secondary" onClick={() => show({ action: 'supplier' })}>
            <Plus />
            Add supplier
          </button>
          <button
            className="primary"
            disabled={!active.length || !stocked}
            onClick={() => show({ action: 'order' })}
          >
            <Plus />
            New order
          </button>
        </div>
      </div>
      <div className="treasury-metrics">
        <div className="panel">
          <small>Active suppliers</small>
          <strong>{active.length}</strong>
          <small>{suppliers.length - active.length} archived</small>
        </div>
        <div className="panel">
          <small>Awaiting delivery</small>
          <strong>{orders.filter(open).length}</strong>
          <small>{orders.filter((o) => open(o) && o.expected < today()).length} overdue</small>
        </div>
        <div className="panel">
          <small>Unpaid invoices</small>
          <strong>{displayAmount(pending.reduce((total, i) => total + i.amountMinor - i.paid, 0))}</strong>
          <small className={overdue.length ? 'warning' : ''}>
            {pending.length} open · {overdue.length} overdue
          </small>
        </div>
      </div>
      <div className="panel">
        <div className="panel-head">
          <div className="treasury-actions">
            <button className="secondary" aria-pressed={!directory} onClick={() => switchTab(false)}>
              Purchase orders
            </button>
            <button className="secondary" aria-pressed={directory} onClick={() => switchTab(true)}>
              Suppliers
            </button>
          </div>
          <input
            type="search"
            className="treasury-description"
            aria-label="Search purchasing"
            placeholder={directory ? 'Name or contact…' : 'Order, supplier or invoice…'}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {!directory && (
            <select aria-label="Order status" value={filter} onChange={(e) => choose(e.target.value)}>
              {['All orders', 'Ordered', 'Part received', 'Received', 'Cancelled', 'Unpaid invoices'].map(
                (f) => (
                  <option key={f}>{f}</option>
                ),
              )}
            </select>
          )}
        </div>
        {!stocked && (
          <div className="treasury-row">
            <small className="treasury-description">
              Add an active item to Inventory before creating an order.
            </small>
            {accessible(school.user, 'inventory') && (
              <button className="text-btn" onClick={() => navigate('inventory')}>
                Open inventory <ArrowRight />
              </button>
            )}
          </div>
        )}
        {directory ? (
          <>
            {!vendors.length && (
              <Empty
                title={suppliers.length ? 'No matching suppliers' : 'No suppliers yet'}
                hint="Use Add supplier to save a company and contact person."
              />
            )}
            {vendors.map((s) => (
              <div className="treasury-row" key={s.id}>
                <div className="treasury-description">
                  <b>
                    {s.name} · {s.id}
                    {branchName(school, s.branchId) && ' · ' + branchName(school, s.branchId)}
                    {s.archived ? ' · Archived' : ''}
                  </b>
                  <small>{[s.contact, s.email, s.phone].filter(Boolean).join(' · ')}</small>
                  {s.address && <small>{s.address}</small>}
                </div>
                {!s.archived && (
                  <>
                    <button
                      className="secondary"
                      disabled={!stocked}
                      onClick={() => show({ action: 'order', supplierId: s.id })}
                    >
                      Order
                    </button>
                    <button className="text-btn" onClick={() => show({ action: 'supplier', supplier: s })}>
                      Edit
                    </button>
                  </>
                )}
                <button className="text-btn" onClick={() => show({ action: 'archive', supplier: s })}>
                  {s.archived ? 'Restore' : 'Archive'}
                </button>
              </div>
            ))}
          </>
        ) : (
          !filtered.length && (
            <Empty
              title={orders.length ? 'No matching orders' : 'No purchase orders yet'}
              hint={
                orders.length
                  ? 'Change the search or order status.'
                  : 'Add a supplier and select inventory items to create your first order.'
              }
            />
          )
        )}
      </div>
      {!directory &&
        filtered.map((order) => <PurchaseCard key={order.id} order={order} school={school} show={show} />)}
      {dialog && (
        <PurchasingDialog
          school={school}
          write={write}
          dialog={dialog}
          close={() => show(undefined)}
          saved={() => {
            if (dialog.action === 'supplier') switchTab(true)
            else if (dialog.action === 'order') switchTab(false)
            show(undefined)
          }}
        />
      )}
    </div>
  )
}
