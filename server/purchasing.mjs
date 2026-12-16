import { schoolDate } from './academics.mjs'
import { delegation } from './control.mjs'
import { nextId, transaction } from './database.mjs'
import { edit as inventory } from './resources.mjs'
import { accountFields, amount, field, RequestError } from './validation.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS suppliers (
   id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, contact TEXT NOT NULL,
   email TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
   archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
   revision INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS purchase_orders (
   id TEXT PRIMARY KEY, supplierId TEXT NOT NULL REFERENCES suppliers(id),
   date TEXT NOT NULL, expected TEXT NOT NULL CHECK(expected>=date),
   notes TEXT NOT NULL, totalMinor INTEGER NOT NULL CHECK(totalMinor>0),
   status TEXT NOT NULL CHECK(status IN ('Ordered','Part received','Received','Cancelled')),
   revision INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS purchase_lines (
   orderId TEXT NOT NULL REFERENCES purchase_orders(id),
   itemId TEXT NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
   name TEXT NOT NULL, location TEXT NOT NULL,
   quantity INTEGER NOT NULL CHECK(quantity>0), unitMinor INTEGER NOT NULL CHECK(unitMinor>0),
   received INTEGER NOT NULL DEFAULT 0 CHECK(received BETWEEN 0 AND quantity),
   PRIMARY KEY(orderId,itemId)
 );
 CREATE INDEX IF NOT EXISTS purchases_by_item ON purchase_lines(itemId);
 CREATE TABLE IF NOT EXISTS purchase_deliveries (
   id TEXT PRIMARY KEY, orderId TEXT NOT NULL, itemId TEXT NOT NULL,
   date TEXT NOT NULL, reference TEXT NOT NULL COLLATE NOCASE,
   quantity INTEGER NOT NULL CHECK(quantity>0), stockId TEXT UNIQUE NOT NULL REFERENCES stock(id),
   FOREIGN KEY(orderId,itemId) REFERENCES purchase_lines(orderId,itemId),
   UNIQUE(orderId,itemId,reference)
 );
 CREATE TABLE IF NOT EXISTS purchase_invoices (
   id TEXT PRIMARY KEY, orderId TEXT NOT NULL REFERENCES purchase_orders(id),
   supplierId TEXT NOT NULL REFERENCES suppliers(id),
   reference TEXT NOT NULL COLLATE NOCASE, amountMinor INTEGER NOT NULL CHECK(amountMinor>0),
   date TEXT NOT NULL, dueDate TEXT NOT NULL CHECK(dueDate>=date),
   paidOn TEXT, payment TEXT, voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),
   CHECK(paidOn IS NULL OR (paidOn>=date AND voided=0))
 );
 CREATE UNIQUE INDEX IF NOT EXISTS supplier_bills ON purchase_invoices(supplierId,reference) WHERE voided=0;
 CREATE INDEX IF NOT EXISTS invoices_by_order ON purchase_invoices(orderId);
`

function allowed(db, user) {
  if (user?.role !== 'admin') return false
  const access = delegation(db, user)
  return !access || access.allowed.includes('purchasing')
}

export function read(db, user) {
  if (!allowed(db, user)) return {}
  const suppliers = db
    .prepare('SELECT * FROM suppliers ORDER BY archived,name')
    .all()
    .map((row) => ({ ...row, archived: Boolean(row.archived) }))
  const orders = db.prepare('SELECT * FROM purchase_orders ORDER BY rowid DESC').all()
  const lines = db.prepare('SELECT * FROM purchase_lines ORDER BY rowid').all()
  const deliveries = db.prepare('SELECT * FROM purchase_deliveries ORDER BY date DESC,rowid DESC').all()
  const invoices = db
    .prepare('SELECT * FROM purchase_invoices ORDER BY dueDate,rowid')
    .all()
    .map((row) => ({ ...row, voided: Boolean(row.voided) }))
  return { purchasing: { suppliers, orders, lines, deliveries, invoices } }
}

function conflict(message) {
  throw new RequestError(message, 409)
}
function checkRevision(row, input) {
  if (row.revision !== input.revision) conflict('This record changed. Reload and review it before saving.')
}
function completedDate(value, label) {
  const date = schoolDate(value, label)
  if (date > new Date().toISOString().slice(0, 10))
    throw new RequestError(label + ' cannot be in the future.')
  return date
}
function supplierById(db, id) {
  const current = db.prepare('SELECT * FROM suppliers WHERE id=?').get(field(id, 'Supplier', true))
  if (!current) throw new RequestError('Supplier not found.', 404)
  return current
}

function saveSupplier(db, input) {
  const old = input.supplierId === undefined ? null : supplierById(db, input.supplierId)
  if (old) {
    checkRevision(old, input)
    if (input.action === 'archive') {
      db.prepare('UPDATE suppliers SET archived=?, revision=revision+1 WHERE id=?').run(
        old.archived ? 0 : 1,
        old.id,
      )
      return
    }
    if (old.archived) conflict('Restore this supplier before editing it.')
  } else if (input.action === 'archive') throw new RequestError('Select a supplier to archive.')
  const { name, email } = accountFields({ name: old?.name ?? input.name, email: input.email })
  const contact = field(input.contact, 'Contact', true)
  const phone = field(input.phone, 'Phone', false, 40)
  const address = field(input.address, 'Address', false, 300)
  if (!phone && !email) throw new RequestError('Enter a contact phone number or email.')
  if (old) {
    db.prepare('UPDATE suppliers SET contact=?,email=?,phone=?,address=?,revision=revision+1 WHERE id=?').run(
      contact,
      email || '',
      phone,
      address,
      old.id,
    )
    return
  }
  if (db.prepare('SELECT 1 FROM suppliers WHERE name=?').get(name))
    conflict('This supplier already exists. Check the archived suppliers too.')
  db.prepare('INSERT INTO suppliers(id,name,contact,email,phone,address) VALUES(?,?,?,?,?,?)').run(
    nextId(db, 'supplier'),
    name,
    contact,
    email || '',
    phone,
    address,
  )
}

function createOrder(db, input) {
  const supplier = supplierById(db, input.supplierId)
  if (supplier.archived) conflict('Restore the supplier before placing an order.')
  const date = completedDate(input.date, 'Order date')
  const expected = schoolDate(input.expected, 'Expected delivery')
  if (expected < date) throw new RequestError('Expected delivery must be on or after the order date.')
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 50)
    throw new RequestError('Choose 1 to 50 inventory items.')
  const lookup = db.prepare('SELECT * FROM inventory WHERE id=? AND archived=0')
  const items = new Set()
  let total = 0
  const lines = input.lines.map((line) => {
    const item = lookup.get(field(line?.itemId, 'Inventory item', true))
    if (!item) throw new RequestError('Choose an active inventory item.', 404)
    if (items.has(item.id)) throw new RequestError('List each stock item just once.')
    items.add(item.id)
    const quantity = line.quantity
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 999999999)
      throw new RequestError('Order a whole quantity between 1 and 999,999,999.')
    const unit = amount(line.unitMinor)
    total = amount(total + quantity * unit)
    return [item.id, item.name, item.location, quantity, unit]
  })
  const id = nextId(db, 'purchase')
  db.prepare(
    `INSERT INTO purchase_orders(id,supplierId,date,expected,notes,totalMinor,status)
    VALUES(?,?,?,?,?,?,'Ordered')`,
  ).run(id, supplier.id, date, expected, field(input.notes, 'Notes', false, 350), total)
  const insert = db.prepare(
    'INSERT INTO purchase_lines(orderId,itemId,name,location,quantity,unitMinor) VALUES(?,?,?,?,?,?)',
  )
  for (const line of lines) insert.run(id, ...line)
}

function receive(db, order, input) {
  if (order.status === 'Received') conflict('This order is already fully received.')
  const itemId = field(input.itemId, 'Item ID', true)
  const line = db.prepare('SELECT * FROM purchase_lines WHERE orderId=? AND itemId=?').get(order.id, itemId)
  if (!line) throw new RequestError('Item is not on this order.', 404)
  const quantity = input.quantity
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > line.quantity - line.received)
    throw new RequestError('Receive a whole quantity up to the remaining order quantity.')
  const reference = field(input.reference, 'Delivery note', true, 80)
  if (
    db
      .prepare('SELECT 1 FROM purchase_deliveries WHERE orderId=? AND itemId=? AND reference=?')
      .get(order.id, itemId, reference)
  )
    conflict('This delivery note is already recorded for this item.')
  const date = completedDate(input.date, 'Delivery date')
  if (date < order.date) throw new RequestError('Delivery cannot precede the order.')
  const delivery = nextId(db, 'delivery')
  const movement = inventory(db, 'POST', 'stock', null, {
    direction: 'in',
    itemId,
    quantity,
    date,
    note: order.id + ' · ' + delivery + ' · ' + reference,
  })
  db.prepare('INSERT INTO purchase_deliveries VALUES(?,?,?,?,?,?,?)').run(
    delivery,
    order.id,
    itemId,
    date,
    reference,
    quantity,
    movement.stockId,
  )
  db.prepare('UPDATE purchase_lines SET received=received+? WHERE orderId=? AND itemId=?').run(
    quantity,
    order.id,
    itemId,
  )
  const remaining = db
    .prepare('SELECT 1 FROM purchase_lines WHERE orderId=? AND received<quantity')
    .get(order.id)
  return remaining ? 'Part received' : 'Received'
}

function bill(db, order, input) {
  const reference = field(input.reference, 'Invoice number', true, 80)
  const date = completedDate(input.date, 'Invoice date')
  const due = schoolDate(input.dueDate, 'Due date')
  if (date < order.date || due < date) throw new RequestError('Check the order, invoice and due dates.')
  if (
    db
      .prepare('SELECT 1 FROM purchase_invoices WHERE supplierId=? AND reference=? AND voided=0')
      .get(order.supplierId, reference)
  )
    conflict('This invoice number has already been used by this supplier.')
  const { delivered, invoiced } = db
    .prepare(
      `
    SELECT SUM(received*unitMinor) AS delivered,
      (SELECT COALESCE(SUM(amountMinor),0) FROM purchase_invoices WHERE orderId=? AND voided=0) AS invoiced
    FROM purchase_lines WHERE orderId=?
  `,
    )
    .get(order.id, order.id)
  const value = amount(input.amountMinor)
  if (value > delivered - invoiced) conflict('The invoice exceeds the remaining value of received goods.')
  db.prepare(
    'INSERT INTO purchase_invoices(id,orderId,supplierId,reference,amountMinor,date,dueDate) VALUES(?,?,?,?,?,?,?)',
  ).run(nextId(db, 'invoice'), order.id, order.supplierId, reference, value, date, due)
}

function settle(db, order, input) {
  const invoice = db
    .prepare('SELECT * FROM purchase_invoices WHERE id=? AND orderId=?')
    .get(field(input.invoiceId, 'Invoice', true), order.id)
  if (!invoice) throw new RequestError('Invoice not found on this order.', 404)
  if (invoice.voided || invoice.paidOn) conflict('This invoice is already closed.')
  if (input.action === 'void') db.prepare('UPDATE purchase_invoices SET voided=1 WHERE id=?').run(invoice.id)
  else {
    const paidOn = completedDate(input.paidOn, 'Payment date')
    if (paidOn < invoice.date) throw new RequestError('Payment cannot precede the invoice.')
    // This reference reconciles a payment made elsewhere. Do not create a
    // second ledger expense or bypass the school's spending approval process.
    db.prepare('UPDATE purchase_invoices SET paidOn=?,payment=? WHERE id=?').run(
      paidOn,
      field(input.payment, 'Payment reference', true),
      invoice.id,
    )
  }
}

export function edit(db, user, method, collection, id, input) {
  if (!allowed(db, user)) throw new RequestError('Purchasing access required.', 403)
  if (method !== 'POST' || id || collection !== 'purchasing')
    throw new RequestError('Method not allowed.', 405)
  return transaction(db, () => {
    if (['supplier', 'archive'].includes(input.action)) return saveSupplier(db, input)
    if (input.action === 'order') return createOrder(db, input)
    const order = db
      .prepare('SELECT * FROM purchase_orders WHERE id=?')
      .get(field(input.orderId, 'Order', true))
    if (!order) throw new RequestError('Purchase order not found.', 404)
    checkRevision(order, input)
    let status = order.status
    if (status === 'Cancelled') conflict('This purchase order was cancelled.')
    if (input.action === 'cancel') {
      if (status !== 'Ordered') conflict('An order with deliveries cannot be cancelled.')
      status = 'Cancelled'
    } else if (input.action === 'receive') status = receive(db, order, input)
    else if (input.action === 'invoice') bill(db, order, input)
    else if (['settle', 'void'].includes(input.action)) settle(db, order, input)
    else throw new RequestError('Choose a purchasing action.')
    db.prepare('UPDATE purchase_orders SET status=?,revision=revision+1 WHERE id=?').run(status, order.id)
  })
}
