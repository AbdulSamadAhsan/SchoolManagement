import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { edit as save } from './extensions.mjs'
import { readState } from './state.mjs'
import { edit as campus } from './campus.mjs'
import { edit as purchasing } from './purchasing.mjs'
import { runDue } from './treasury-payout.mjs'
import { delegation } from './control.mjs'
import { parseStatement } from '../shared/bank-csv.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const east = { id: 'OFC-001', role: 'admin' }
const west = { id: 'OFC-002', role: 'admin' }
const restricted = { id: 'OFC-003', role: 'admin' }
const branchId = 'BRN-001'
const denied = { status: 403 },
  conflict = { status: 409 }
function setup(t) {
  const db = openDatabase({
    demo: false,
    dbPath: ':memory:',
    admin: { email: 'office@example.test', password: 'Ab291z' },
  })
  t.after(() => db.close())
  db.exec(`
 INSERT INTO branches(id,name,address,phone,head) VALUES ('BRN-001','East','','',''),('BRN-002','West','','','');
 INSERT INTO access_roles(id,name,grants) VALUES('ACL-901','Operations','["payroll","salaryReview","salaryTransfer","billing","finance","stores","purchasing"]'),('ACL-902','Manual payroll','["payroll","salaryReview"]');
 INSERT INTO users(id,name,role) VALUES ('OFC-001','Sam','admin'),('OFC-002','Alex','admin'),('OFC-003','Max','admin');
 INSERT INTO office_members(userId,roleId,enabled) VALUES ('OFC-001','ACL-901',1),('OFC-002','ACL-901',1),('OFC-003','ACL-902',1);
 INSERT INTO office_scopes VALUES ('OFC-001','BRN-001'),('OFC-002','BRN-002');
 `)
  const { id: sessionId, startDate: date } = db
    .prepare('SELECT * FROM academic_sessions WHERE active=1')
    .get()
  const read = (u = east) => readState(db, false, u.id).extras
  const change = (page, action, data, user = east) => save(db, user, { page, action, ...data })
  const add = (kind, input) => editRecord(db, 'POST', kind, null, input)
  return { db, read, change, add, sessionId, date }
}
test('bank matching is branch-scoped, signed and one-to-one. Duplicate imports roll back atomically', async (t) => {
  const { change, read, add, date, sessionId } = setup(t)
  const lines = parseStatement(
    'Date,Reference,Debit,Credit,Description\r\n' + date + ',001,"1,200.45",,"Lunch, supplies"',
  )
  assert.equal(lines[0].amountMinor, -120045)
  assert.equal(lines[0].description, 'Lunch, supplies')
  assert.throws(() => parseStatement('date,reference,amount\n' + date + ',ABC,3.955'))
  const input = { account: 'Operating', lines }
  await assert.rejects(change('bankmatch', 'import', { ...input, branchId: 'BRN-002' }), denied)
  await assert.rejects(change('bankmatch', 'import', input, restricted), denied)
  await change('bankmatch', 'import', input)
  await assert.rejects(
    change('bankmatch', 'import', { ...input, lines: [{ ...lines[0], reference: '002' }, lines[0]] }),
    conflict,
  )
  assert.equal(read().bankmatch.lines.length, 1)
  assert.deepEqual(read(west).bankmatch.lines, [])
  add('transactions', {
    branchId,
    date,
    sessionId,
    name: 'Lunch',
    category: 'Canteen',
    type: 'expense',
    amountMinor: 120045,
    reference: '001',
  })
  const {
    lines: [line],
    ledger: [entry],
  } = read().bankmatch
  const match = { id: line.id, revision: 1, ledgerId: entry.id, ledgerRevision: 1 }
  await assert.rejects(change('bankmatch', 'match', match, west), denied)
  await change('bankmatch', 'match', match)
  await change('bankmatch', 'import', { ...input, lines: [{ ...lines[0], reference: '003' }] })
  await assert.rejects(change('bankmatch', 'match', { ...match, id: 'BNK-002' }), conflict)
  await change('bankmatch', 'unmatch', { id: line.id, revision: 2 })
  assert.ok(read().bankmatch.lines.every((l) => !l.ledgerId))
})
test('cash handover snapshots claimed receipts, requires a variance note and independent signatures', async (t) => {
  const { db, read, change, date, sessionId, add } = setup(t)
  add('classes', { name: 'A', room: '1' })
  db.exec("INSERT INTO branch_classes(branchId,classId) VALUES ('BRN-001','CLS-001')")
  add('students', { name: 'Elle', classId: 'CLS-001' })
  add('fees', { studentId: 'STU-001', sessionId, dueDate: date, amountMinor: 5000, name: 'Art' })
  add('payments', { feeId: 'FEE-001', sessionId, date, amountMinor: 5000 })
  await change('tills', 'open', { date, openingMinor: 100 })
  const {
    shifts: [shift],
    receipts: [receipt],
  } = read().tills
  assert.deepEqual(read(west).tills.receipts, [])
  const confirm = {
    id: shift.id,
    receiptIds: [receipt.id],
    expectedMinor: 5100,
    countedMinor: 5050,
    signature: 'Sam',
  }
  await assert.rejects(change('tills', 'close', confirm), /Reason/)
  await assert.rejects(change('tills', 'close', { ...confirm, signature: 'Max' }), /Sign/)
  await change('tills', 'close', { ...confirm, notes: 'Short by 0.50' })
  assert.equal(read().tills.receipts.length, 0)
  await assert.rejects(change('tills', 'receive', confirm), denied)
  await assert.rejects(change('tills', 'receive', { ...confirm, signature: 'Alex' }, west), denied)
  const signature = db.prepare('SELECT name FROM users WHERE id=?').get(admin.id).name
  await change('tills', 'receive', { ...confirm, signature }, admin)
  assert.equal(read().tills.shifts[0].receiverId, admin.id)
  editRecord(db, 'PATCH', 'payments', receipt.id, { sessionId, voided: true })
  assert.equal(read().tills.linked[0].voided, 1)
})
test('stocktake requires independent approval, rejects stale movements, posts a variance exactly once', async (t) => {
  const { db, read, change, add, date } = setup(t)
  add('inventory', { name: 'Books', location: 'Store', branchId })
  const [item] = read().stocks.items
  const input = { lines: [{ ...item, itemId: item.id, expected: 0, counted: 4 }] }
  await change('stocks', 'submit', input)
  const [count] = read().stocks.counts
  await assert.rejects(change('stocks', 'approve', count), denied)
  assert.equal(read(west).stocks.lines.length, 0)
  await assert.rejects(change('stocks', 'approve', count, west), denied)
  await change('stocks', 'approve', count, admin)
  await assert.rejects(change('stocks', 'approve', count, admin), conflict)
  assert.equal(read().stocks.items[0].quantity, 4)
  assert.equal(db.prepare('SELECT count(*) n FROM stock').get().n, 1)
  await change('stocks', 'submit', {
    lines: [{ ...read().stocks.items[0], itemId: item.id, expected: 4, counted: 1 }],
  })
  add('stock', { itemId: item.id, direction: 'in', quantity: 2, date })
  await assert.rejects(change('stocks', 'approve', read().stocks.counts[0], admin), conflict)
  assert.equal(read().stocks.items[0].quantity, 6)
})
test('quotation awards require different suppliers and create a single linked order at the chosen price', async (t) => {
  const { db, change, read, add } = setup(t)
  add('inventory', { name: 'Pens', location: 'Store', branchId })
  for (const name of ['North paper', 'Art house'])
    purchasing(db, admin, 'POST', 'purchasing', null, {
      action: 'supplier',
      name,
      phone: '1234',
      contact: 'Sales',
      branchId,
    })
  const itemId = read().quotes.items[0].id
  await change('quotes', 'create', { itemId, quantity: 15 })
  const row = () => read().quotes.requests[0]
  const offer = {
    id: row().id,
    supplierId: 'SUP-001',
    unitMinor: 120,
    reference: 'A',
    delivery: '2099-01-01',
    revision: 1,
  }
  await change('quotes', 'offer', offer)
  await assert.rejects(change('quotes', 'award', { ...offer, revision: 2, reason: 'One quote' }), conflict)
  await change('quotes', 'offer', { ...offer, supplierId: 'SUP-002', unitMinor: 150, revision: 2 })
  assert.equal(read(west).quotes.offers.length, 0)
  const award = { ...offer, revision: 3, reason: 'Lowest price' }
  await assert.rejects(change('quotes', 'award', award, west), denied)
  await change('quotes', 'award', award)
  await assert.rejects(change('quotes', 'award', award), conflict)
  assert.equal(
    db.prepare('SELECT totalMinor FROM purchase_orders WHERE id=?').get(row().orderId).totalMinor,
    1800,
  )
})
test('support transfers require a separate transfer grant, a configured destination and scoped authorization. Gateway calls use a local stub', async (t) => {
  const { db, read, change, add, date, sessionId } = setup(t)
  for (const [i, branch] of ['BRN-001', 'BRN-002'].entries()) {
    campus(db, admin, 'POST', 'vacancies', null, {
      branchId: branch,
      name: 'Reception ' + i,
      type: 'Support',
      openings: 1,
      department: 'Office',
    })
    campus(db, admin, 'POST', 'applicants', null, {
      name: 'Staff ' + i,
      email: 'hire' + i + '@example.test',
      vacancyId: 'VAC-00' + (i + 1),
    })
    const teacherId = 'APL-00' + (i + 1)
    campus(db, admin, 'PATCH', 'applicants', teacherId, { stage: 'Hired' })
    add('payroll', { teacherId, sessionId, month: date.slice(0, 7), baseMinor: 5000 })
  }
  db.prepare("INSERT INTO online_settings VALUES(1,'USD','',0,0,1)").run()
  const config = {
    PAYROLL_TRANSFERS_ENABLED: 'true',
    PAYROLL_TRANSFER_URL: 'https://payroll.invalid/',
    PAYROLL_TRANSFER_SECRET: 'x'.repeat(32),
    PAYROLL_TRANSFER_DESTINATIONS: JSON.stringify({ 'APL-001': 'acct_east', 'APL-002': 'acct_west' }),
  }
  for (const [k, v] of Object.entries(config)) {
    const old = process.env[k]
    process.env[k] = v
    t.after(() => {
      if (old == null) delete process.env[k]
      else process.env[k] = old
    })
  }
  assert.deepEqual(read().paytools.ready, ['APL-001'])
  const [a, b] = db
    .prepare('SELECT id,teacherId,revision,baseMinor amountMinor FROM support_payroll ORDER BY id')
    .all()
  const batch = {
    sessionId,
    due: read().paytools.today,
    mode: 'Live',
    currency: 'USD',
    confirmed: true,
    records: [a],
  }
  assert.equal(read(restricted)?.paytools, undefined)
  await assert.rejects(change('paytools', 'schedule', batch, restricted), denied)
  await assert.rejects(change('paytools', 'schedule', batch, west), denied)
  await assert.rejects(change('paytools', 'schedule', { ...batch, mode: 'Demo' }), conflict)
  await change('paytools', 'schedule', batch)
  await change('paytools', 'schedule', { ...batch, records: [b] }, west)
  assert.equal(read().paytools.items.length, 1)
  assert.throws(
    () => editRecord(db, 'PATCH', 'payroll', a.id, { sessionId, revision: 1, status: 'paid', paidOn: date }),
    conflict,
  )
  const sent = []
  const stub = async (_url, { body }) => {
    const payload = JSON.parse(body)
    sent.push(payload.recipient)
    return { ok: true, json: async () => ({ ...payload, reference: 'gateway_1', status: 'paid' }) }
  }
  await runDue(db, stub, delegation(db, east).scope)
  assert.deepEqual(sent, ['acct_east'])
  assert.equal(read().paytools.items[0].status, 'Paid')
  assert.equal(read(west).paytools.items[0].status, 'Scheduled')
  assert.equal(
    db.prepare('SELECT reference FROM support_payroll WHERE id=?').get(a.id).reference,
    'gateway_1',
  )
})
