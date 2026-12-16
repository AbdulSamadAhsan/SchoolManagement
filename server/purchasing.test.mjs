import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { edit, read } from './purchasing.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const supplier = { action: 'supplier', name: 'Binder Co', contact: 'Mira', email: 'mira@example.test' }
const first = { itemId: 'ITM-001', quantity: 5, unitMinor: 199 }
const second = { itemId: 'ITM-002', quantity: 2, unitMinor: 300 }
const order = {
  action: 'order',
  supplierId: 'SUP-001',
  date: '2024-02-01',
  expected: '2024-02-10',
  lines: [first, second],
}
const receive = {
  action: 'receive',
  orderId: 'PUR-001',
  revision: 1,
  itemId: first.itemId,
  quantity: 2,
  date: '2024-02-08',
  reference: 'truck 01',
}
const invoice = {
  action: 'invoice',
  orderId: 'PUR-001',
  revision: 2,
  amountMinor: 398,
  date: '2024-02-12',
  dueDate: '2024-03-12',
  reference: 'Bill 42',
}
function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  for (const name of ['Tape', 'Pens']) editRecord(db, 'POST', 'inventory', null, { name, location: 'Desk' })
  const save = (input, user = admin) => edit(db, user, 'POST', 'purchasing', null, input)
  save(supplier)
  return { db, save, state: () => readState(db, false, admin.id) }
}

test('order totals and partial deliveries use stock movements once, even after retries', (t) => {
  const { db, save, state } = setup(t)
  assert.throws(() => save({ ...order, lines: [first, first] }), { status: 400 })
  assert.throws(() => save({ ...order, lines: [{ ...first, unitMinor: 99999999999 }] }), { status: 400 })
  save(order)
  assert.throws(() => editRecord(db, 'DELETE', 'inventory', first.itemId, {}), { status: 409 })
  const [created] = state().purchasing.orders
  assert.equal(created.totalMinor, 1595)
  assert.equal(created.status, 'Ordered')
  assert.throws(() => save({ ...receive, quantity: 6 }), { status: 400 })
  assert.throws(() => save({ ...receive, date: '2024-01-30' }), { status: 400 })
  save(receive)
  const partial = state()
  assert.equal(partial.purchasing.orders[0].status, 'Part received')
  assert.equal(partial.inventory.find((i) => i.id === first.itemId).quantity, 2)
  assert.equal(
    partial.purchasing.deliveries[0].stockId,
    partial.inventory.find((i) => i.id === first.itemId).movements[0].id,
  )
  assert.throws(() => save(receive), { status: 409 })
  assert.throws(() => save({ ...receive, revision: 2, reference: 'TRUCK 01' }), { status: 409 })
  assert.throws(() => save({ ...receive, revision: 2, action: 'cancel' }), { status: 409 })
  assert.deepEqual(state(), partial)
  save({ ...receive, revision: 2, quantity: 3, reference: 'truck 02' })
  editRecord(db, 'PATCH', 'inventory', second.itemId, { archived: true })
  assert.throws(() => save({ ...receive, itemId: second.itemId, revision: 3 }), { status: 409 })
  editRecord(db, 'PATCH', 'inventory', second.itemId, { archived: false })
  save({ ...receive, itemId: second.itemId, revision: 3 })
  const { inventory, purchasing } = state()
  assert.equal(purchasing.orders[0].status, 'Received')
  assert.equal(inventory.find((i) => i.id === first.itemId).quantity, 5)
  assert.equal(purchasing.deliveries.length, 3)
  assert.throws(() => save({ ...receive, revision: 4 }), { status: 409 })
})

test('invoice tracking enforces delivered value, invoice uniqueness and payment finality without ledger mutation', (t) => {
  const { save, state } = setup(t)
  save(order)
  assert.throws(() => save({ ...invoice, revision: 1 }), { status: 409 })
  save(receive)
  assert.throws(() => save({ ...invoice, amountMinor: 399 }), { status: 409 })
  save(invoice)
  assert.throws(() => save({ ...invoice, revision: 3, reference: 'bill 42' }), { status: 409 })
  assert.throws(() => save({ ...invoice, revision: 3, reference: 'Bill 43', amountMinor: 1 }), {
    status: 409,
  })
  save({ action: 'void', invoiceId: 'INV-001', orderId: 'PUR-001', revision: 3 })
  save({ ...invoice, revision: 4 })
  const payment = {
    action: 'settle',
    invoiceId: 'INV-002',
    orderId: 'PUR-001',
    revision: 5,
    paidOn: '2024-02-13',
    payment: 'Ref',
  }
  assert.throws(() => save({ ...payment, paidOn: '2024-02-01' }), { status: 400 })
  save(payment)
  assert.throws(() => save({ ...payment, revision: 6, action: 'void' }), { status: 409 })
  assert.throws(() => save({ ...payment, revision: 6 }), { status: 409 })
  const { purchasing, transactions } = state()
  assert.equal(purchasing.invoices[0].voided, true)
  assert.equal(purchasing.invoices[1].payment, 'Ref')
  assert.deepEqual(transactions, [])
})

test('supplier editing, archiving and cancelled orders retain history and enforce scope', (t) => {
  const { db, save, state } = setup(t)
  assert.throws(() => save({ ...supplier, name: 'binder co' }), { status: 409 })
  const update = { ...supplier, supplierId: 'SUP-001', revision: 1, phone: '+1 555' }
  save(update)
  assert.throws(() => save(update), { status: 409 })
  save(order)
  save({ action: 'archive', supplierId: 'SUP-001', revision: 2 })
  assert.throws(() => save(order), { status: 409 })
  save({ action: 'cancel', orderId: 'PUR-001', revision: 1 })
  assert.throws(() => save({ ...receive, revision: 2 }), { status: 409 })
  assert.equal(state().purchasing.orders[0].status, 'Cancelled')
  const teacher = { id: 'TCH-001', role: 'teacher' }
  assert.deepEqual(read(db, teacher), {})
  assert.throws(() => save(order, teacher), { status: 403 })
  db.exec(`INSERT INTO users(id,role,name) VALUES('OFC-001','admin','Supply');
 INSERT INTO access_roles(id,name,grants) VALUES('ACL-001','Store','["stores"]');
 INSERT INTO office_members(userId,roleId,enabled) VALUES('OFC-001','ACL-001',1);`)
  const officer = { id: 'OFC-001', role: 'admin' }
  assert.deepEqual(read(db, officer), {})
  assert.throws(() => save(order, officer), { status: 403 })
  db.exec(`UPDATE access_roles SET grants='["purchasing"]'`)
  save({ action: 'archive', supplierId: 'SUP-001', revision: 3 }, officer)
  assert.equal(readState(db, false, officer.id).purchasing.suppliers[0].archived, false)
})
