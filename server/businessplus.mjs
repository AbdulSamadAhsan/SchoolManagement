import { trackCreated } from './audit.mjs'
import { transaction } from './sqlite.mjs'
import { schoolDate } from './academics.mjs'
import { branchOptions, displayName } from './office-scope.mjs'
import { edit as inventory } from './resources.mjs'
import { createOrder } from './purchasing.mjs'
import { readPayouts, schedule, runDue } from './treasury-payout.mjs'
import { amount, field, maxAmount, RequestError } from './validation.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS bank_statement_lines(
   id TEXT PRIMARY KEY,branchId TEXT REFERENCES branches(id),account TEXT NOT NULL COLLATE NOCASE,
   date TEXT NOT NULL,reference TEXT NOT NULL COLLATE NOCASE,description TEXT NOT NULL,
   amountMinor INTEGER NOT NULL CHECK(amountMinor!=0),importedBy TEXT NOT NULL,imported TEXT NOT NULL,
   ledgerId TEXT UNIQUE,ledgerRevision INTEGER,matchedBy TEXT,matched TEXT,revision INTEGER NOT NULL DEFAULT 1
 );
 CREATE UNIQUE INDEX IF NOT EXISTS bank_line_identity ON bank_statement_lines(
   coalesce(branchId,''),account,date,reference,amountMinor
 );
 CREATE TABLE IF NOT EXISTS cash_shifts(
   id TEXT PRIMARY KEY, branchId TEXT REFERENCES branches(id),date TEXT NOT NULL,
   cashierId TEXT NOT NULL,cashier TEXT NOT NULL,opened TEXT NOT NULL,openingMinor INTEGER NOT NULL,
   closed TEXT,expectedMinor INTEGER,countedMinor INTEGER,notes TEXT,received TEXT,receiverId TEXT,receiver TEXT
 );
 CREATE UNIQUE INDEX IF NOT EXISTS open_cash_shift ON cash_shifts(cashierId) WHERE closed IS NULL;
 CREATE TABLE IF NOT EXISTS cash_receipts(
   paymentId TEXT PRIMARY KEY,shiftId TEXT NOT NULL REFERENCES cash_shifts(id),amountMinor INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS shift_payments ON cash_receipts(shiftId);
 CREATE TABLE IF NOT EXISTS stocktakes(
   id TEXT PRIMARY KEY,branchId TEXT REFERENCES branches(id),created TEXT NOT NULL,
   counterId TEXT NOT NULL,counter TEXT NOT NULL,notes TEXT NOT NULL,
   status TEXT NOT NULL CHECK(status IN ('Pending','Approved','Rejected')),
   reviewerId TEXT,reviewer TEXT,reviewed TEXT,decision TEXT
 );
 CREATE TABLE IF NOT EXISTS stocktake_items(
   countId TEXT NOT NULL REFERENCES stocktakes(id),itemId TEXT NOT NULL,
   name TEXT NOT NULL,location TEXT NOT NULL,expected INTEGER NOT NULL,counted INTEGER NOT NULL,
   previous TEXT,stockId TEXT REFERENCES stock(id),PRIMARY KEY(countId,itemId)
 );
 CREATE TABLE IF NOT EXISTS quote_requests(
   id TEXT PRIMARY KEY,branchId TEXT REFERENCES branches(id),itemId TEXT NOT NULL,
   name TEXT NOT NULL,location TEXT NOT NULL,quantity INTEGER NOT NULL,created TEXT NOT NULL,
   requestedBy TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,
   orderId TEXT UNIQUE REFERENCES purchase_orders(id),closed TEXT,decidedBy TEXT,reason TEXT
 );
 CREATE TABLE IF NOT EXISTS supplier_offers(
   requestId TEXT NOT NULL REFERENCES quote_requests(id),supplierId TEXT NOT NULL REFERENCES suppliers(id),
   reference TEXT NOT NULL,unitMinor INTEGER NOT NULL,delivery TEXT NOT NULL,terms TEXT NOT NULL,
   PRIMARY KEY(requestId,supplierId)
 );
`

function fail(message, status = 400) {
  throw new RequestError(message, status)
}
const deny = () => fail('This action is outside your assigned permissions.', 403)
const changed = () => fail('This record has changed. Refresh and review it before continuing.', 409)
const now = () => new Date().toISOString()
const today = () => now().slice(0, 10)
function next(db, prefix) {
  const { number } = db
    .prepare(
      `INSERT INTO sequences(kind,number) VALUES(?,1)
  ON CONFLICT(kind) DO UPDATE SET number=number+1 RETURNING number`,
    )
    .get('business-' + prefix)
  const id = prefix + '-' + String(number).padStart(3, '0')
  trackCreated(id)
  return id
}
function name(db, user) {
  return db.prepare('SELECT name FROM users WHERE id=?').get(user.id).name
}
function rows(db, ctx, sql) {
  const branch = ctx.scope?.id ?? null
  return db.prepare('SELECT * FROM (' + sql + ') WHERE ? IS NULL OR branchId=?').all(branch, branch)
}
function branchFor(db, ctx, input) {
  const branchId = field(input.branchId, 'Branch') || ctx.scope?.id || null
  if (ctx.scope && branchId !== ctx.scope.id) deny()
  if (branchId && !db.prepare('SELECT 1 FROM branches WHERE id=?').get(branchId))
    fail('Choose an existing branch.')
  return branchId
}
function lookup(db, ctx, table, input) {
  const row = db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(field(input.id, 'Record', true))
  if (!row || (ctx.scope && ctx.scope.id !== row.branchId)) deny()
  if (row.revision !== undefined && row.revision !== input.revision) changed()
  trackCreated(row.id)
  return row
}
function quantity(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum || value > 999999999)
    fail('Enter a whole quantity between ' + minimum + ' and 999,999,999.')
  return value
}
function cash(value) {
  return value === 0 ? 0 : amount(value)
}

// Use the same cash basis and privacy rules as Finance. Only unallocated,
// non-wallet receipts are available for deposit reconciliation.
function ledger(db, ctx) {
  return rows(
    db,
    ctx,
    `
    SELECT t.id,t.date,t.name,t.reference,t.revision,b.branchId,
      CASE t.type WHEN 'expense' THEN -t.amountMinor ELSE t.amountMinor END amountMinor
    FROM ledger_transactions t LEFT JOIN branch_records b ON b.recordId=t.id WHERE t.voided=0
    UNION ALL
    SELECT p.id,p.date,'Fee · '||f.name, ${ctx.has('billing') ? 'p.reference' : "''"},1,b.branchId,p.amountMinor
    FROM payments p JOIN fees f ON f.id=p.feeId JOIN users u ON u.id=f.studentId
    LEFT JOIN branch_classes b ON b.classId=u.classId
    WHERE p.voided=0 AND NOT EXISTS(SELECT 1 FROM wallet_entries w WHERE w.paymentId=p.id)
      AND NOT EXISTS(SELECT 1 FROM cash_receipts c WHERE c.paymentId=p.id)
    UNION ALL
    SELECT p.id,p.paidOn,'Salary · '||p.paidName,${ctx.has('payroll') ? 'p.reference' : "''"},p.revision,b.branchId,
      -(p.baseMinor+p.allowancesMinor-p.deductionsMinor)
    FROM payroll p LEFT JOIN branch_teachers b ON b.teacherId=p.teacherId WHERE p.paidOn IS NOT NULL
    UNION ALL
    SELECT p.id,p.paidOn,'Salary · '||p.paidName,${ctx.has('payroll') ? 'p.reference' : "''"},p.revision,b.branchId,
      -(p.baseMinor+p.allowancesMinor-p.deductionsMinor)
    FROM support_payroll p JOIN job_applicants a ON a.id=p.teacherId
    LEFT JOIN branch_records b ON b.recordId=a.vacancyId WHERE p.paidOn IS NOT NULL
    ORDER BY date DESC`,
  )
}
function bank(db, user, input, ctx) {
  if (input.action === 'import') {
    const account = field(input.account, 'Account name', true, 80)
    const branch = branchFor(db, ctx, input)
    if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 500)
      fail('Import 1 to 500 statement lines at a time.')
    const insert =
      db.prepare(`INSERT INTO bank_statement_lines(id,branchId,account,date,reference,description,amountMinor,importedBy,imported)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
    const imported = now()
    for (const [i, line] of input.lines.entries()) {
      const date = schoolDate(line?.date, 'Row ' + (i + 2) + ' date')
      const ref = field(line.reference, 'Row ' + (i + 2) + ' reference', true)
      const memo = field(line.description, 'Description', false, 300)
      if (!Number.isSafeInteger(line.amountMinor)) fail('Enter a valid amount on row ' + (i + 2) + '.')
      amount(Math.abs(line.amountMinor))
      if (
        !insert.run(next(db, 'BNK'), branch, account, date, ref, memo, line.amountMinor, user.id, imported)
          .changes
      )
        fail('Duplicate statement entry on row ' + (i + 2) + '. No lines were imported.', 409)
    }
    return
  }
  const line = lookup(db, ctx, 'bank_statement_lines', input)
  if (input.action === 'unmatch' && line.ledgerId) {
    db.prepare(
      'UPDATE bank_statement_lines SET ledgerId=NULL,ledgerRevision=NULL,matchedBy=NULL,matched=NULL,revision=revision+1 WHERE id=?',
    ).run(line.id)
    return
  }
  if (input.action === 'remove' && !line.ledgerId) {
    db.prepare('DELETE FROM bank_statement_lines WHERE id=?').run(line.id)
    return
  }
  if (input.action !== 'match' || line.ledgerId) changed()
  const entry = ledger(db, ctx).find((e) => e.id === input.ledgerId)
  if (!entry || entry.branchId !== line.branchId) deny()
  if (
    entry.amountMinor !== line.amountMinor ||
    entry.revision !== input.ledgerRevision ||
    db.prepare('SELECT 1 FROM bank_statement_lines WHERE ledgerId=?').get(entry.id)
  )
    changed()
  db.prepare(
    'UPDATE bank_statement_lines SET ledgerId=?,ledgerRevision=?,matchedBy=?,matched=?,revision=revision+1 WHERE id=?',
  ).run(entry.id, entry.revision, user.id, now(), line.id)
}

function receipts(db, ctx) {
  return rows(
    db,
    ctx,
    `SELECT p.id,p.date,p.amountMinor,p.reference,u.name,b.branchId
    FROM payments p JOIN fees f ON f.id=p.feeId JOIN users u ON u.id=f.studentId
    LEFT JOIN branch_classes b ON b.classId=u.classId
    WHERE p.voided=0
    AND NOT EXISTS(SELECT 1 FROM manual_transfers t WHERE t.paymentId=p.id)
    AND NOT EXISTS(SELECT 1 FROM online_requests o WHERE o.paymentId=p.id)
    AND NOT EXISTS(SELECT 1 FROM partial_refunds r WHERE r.paymentId=p.id)
    AND NOT EXISTS(SELECT 1 FROM wallet_entries w WHERE w.paymentId=p.id)
    AND NOT EXISTS(SELECT 1 FROM bank_statement_lines l WHERE l.ledgerId=p.id)
    AND NOT EXISTS(SELECT 1 FROM cash_receipts c WHERE c.paymentId=p.id)
    ORDER BY p.date DESC,p.rowid DESC`,
  )
}
function tills(db, user, input, ctx) {
  if (input.action === 'open') {
    const date = schoolDate(input.date)
    if (date > today()) fail('A shift cannot open in the future.')
    if (db.prepare('SELECT 1 FROM cash_shifts WHERE cashierId=? AND closed IS NULL').get(user.id))
      fail('Close your open shift first.', 409)
    db.prepare(
      `INSERT INTO cash_shifts(id,branchId,date,cashierId,cashier,opened,openingMinor) VALUES(?,?,?,?,?,?,?)`,
    ).run(
      next(db, 'CSH'),
      branchFor(db, ctx, input),
      date,
      user.id,
      name(db, user),
      now(),
      cash(input.openingMinor),
    )
    return
  }
  const shift = lookup(db, ctx, 'cash_shifts', input)
  const signer = name(db, user)
  if (field(input.signature, 'Signature', true) !== signer) fail('Sign with your full account name.')
  if (input.action === 'receive') {
    if (shift.cashierId === user.id) deny()
    if (!shift.closed || shift.received || input.countedMinor !== shift.countedMinor) changed()
    db.prepare('UPDATE cash_shifts SET received=?,receiverId=?,receiver=? WHERE id=?').run(
      now(),
      user.id,
      signer,
      shift.id,
    )
    return
  }
  if (input.action !== 'close' || shift.cashierId !== user.id) deny()
  if (shift.closed) changed()
  const ids = input.receiptIds
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) fail('Select each cash receipt only once.')
  const eligible = new Map(
    receipts(db, ctx)
      .filter((r) => r.date === shift.date && r.branchId === shift.branchId)
      .map((r) => [r.id, r]),
  )
  let expected = shift.openingMinor
  const add = db.prepare('INSERT INTO cash_receipts(paymentId,shiftId,amountMinor) VALUES(?,?,?)')
  for (const id of ids) {
    const receipt = eligible.get(id)
    if (!receipt) changed()
    expected += receipt.amountMinor
    add.run(id, shift.id, receipt.amountMinor)
  }
  if (expected > maxAmount) fail('The till total exceeds 999,999,999.99.')
  if (input.expectedMinor !== expected) changed()
  const counted = cash(input.countedMinor)
  const notes = field(input.notes, 'Reason for difference', expected !== counted, 320)
  db.prepare(
    'UPDATE cash_shifts SET cashier=?,closed=?,expectedMinor=?,countedMinor=?,notes=? WHERE id=?',
  ).run(signer, now(), expected, counted, notes, shift.id)
}

function items(db, ctx) {
  return rows(
    db,
    ctx,
    `SELECT i.id,i.name,i.location,i.quantity,b.branchId,
    (SELECT s.id FROM stock s WHERE s.itemId=i.id ORDER BY s.rowid DESC LIMIT 1) AS previous
    FROM inventory i LEFT JOIN branch_records b ON b.recordId=i.id WHERE i.archived=0 ORDER BY i.name,i.location`,
  ).map((r) => ({ ...r, name: displayName(r.name) }))
}
function checkSnapshot(item, line) {
  if (
    !item ||
    item.quantity !== line.expected ||
    item.previous !== line.previous ||
    item.name !== line.name ||
    item.location !== line.location
  )
    fail('Stock changed after the count. Recount this item before posting a variance.', 409)
}
function stocks(db, user, input, ctx) {
  const current = new Map(items(db, ctx).map((i) => [i.id, i]))
  if (input.action === 'submit') {
    const branch = branchFor(db, ctx, input)
    const lines = input.lines
    if (
      !Array.isArray(lines) ||
      !lines.length ||
      lines.length > 500 ||
      new Set(lines.map((l) => l?.itemId)).size !== lines.length
    )
      fail('Count 1 to 500 distinct items.')
    const countId = next(db, 'CNT')
    db.prepare(
      `INSERT INTO stocktakes(id,branchId,created,counterId,counter,notes,status) VALUES(?,?,?,?,?,?,'Pending')`,
    ).run(countId, branch, now(), user.id, name(db, user), field(input.notes, 'Count notes', false, 320))
    const add = db.prepare(
      'INSERT INTO stocktake_items(countId,itemId,name,location,expected,counted,previous) VALUES(?,?,?,?,?,?,?)',
    )
    for (const line of lines) {
      const item = current.get(line?.itemId)
      if (!item || item.branchId !== branch) deny()
      checkSnapshot(item, line)
      add.run(
        countId,
        item.id,
        item.name,
        item.location,
        item.quantity,
        quantity(line.counted),
        item.previous,
      )
    }
    return
  }
  const row = lookup(db, ctx, 'stocktakes', input)
  if (row.status !== 'Pending') changed()
  const approve = input.action === 'approve'
  if (!approve && input.action !== 'reject') fail('Choose a stock count decision.')
  if (approve && row.counterId === user.id) fail('Another inventory officer must approve the count.', 403)
  const decision = field(input.decision, 'Decision notes', !approve, 320)
  if (approve) {
    const lines = db.prepare('SELECT * FROM stocktake_items WHERE countId=?').all(row.id)
    for (const line of lines) {
      checkSnapshot(current.get(line.itemId), line)
      const difference = line.counted - line.expected
      if (!difference) continue
      const movement = inventory(db, 'POST', 'stock', null, {
        itemId: line.itemId,
        direction: difference > 0 ? 'in' : 'out',
        quantity: Math.abs(difference),
        date: today(),
        note: 'Stocktake ' + row.id + ' · Approved by ' + user.id,
      })
      db.prepare('UPDATE stocktake_items SET stockId=? WHERE countId=? AND itemId=?').run(
        movement.stockId,
        row.id,
        line.itemId,
      )
    }
  }
  db.prepare('UPDATE stocktakes SET status=?,reviewerId=?,reviewer=?,reviewed=?,decision=? WHERE id=?').run(
    approve ? 'Approved' : 'Rejected',
    user.id,
    name(db, user),
    now(),
    decision,
    row.id,
  )
}

function suppliers(db, ctx) {
  return rows(
    db,
    ctx,
    `SELECT s.id,s.name,s.archived,b.branchId FROM suppliers s LEFT JOIN branch_records b ON b.recordId=s.id ORDER BY s.name`,
  ).map((s) => ({ ...s, name: displayName(s.name) }))
}
function quotes(db, user, input, ctx) {
  if (input.action === 'create') {
    const item = items(db, ctx).find((i) => i.id === input.itemId)
    if (!item) deny()
    db.prepare(
      'INSERT INTO quote_requests(id,branchId,itemId,name,location,quantity,created,requestedBy) VALUES(?,?,?,?,?,?,?,?)',
    ).run(
      next(db, 'RFQ'),
      item.branchId,
      item.id,
      item.name,
      item.location,
      quantity(input.quantity, 1),
      now(),
      user.id,
    )
    return
  }
  const row = lookup(db, ctx, 'quote_requests', input)
  if (row.closed) changed()
  if (input.action === 'cancel') {
    db.prepare('UPDATE quote_requests SET closed=?,decidedBy=?,reason=?,revision=revision+1 WHERE id=?').run(
      now(),
      user.id,
      field(input.reason, 'Reason', true, 250),
      row.id,
    )
    return
  }
  const candidates = suppliers(db, ctx).filter((s) => !s.archived && s.branchId === row.branchId)
  const supplier = candidates.find((s) => s.id === input.supplierId)
  if (!supplier) deny()
  if (input.action === 'offer') {
    const delivery = schoolDate(input.delivery, 'Delivery date')
    if (delivery < today()) fail('Delivery cannot be in the past.')
    const unit = amount(input.unitMinor)
    amount(unit * row.quantity)
    db.prepare(
      `INSERT INTO supplier_offers(requestId,supplierId,reference,unitMinor,delivery,terms)
      VALUES(?,?,?,?,?,?) ON CONFLICT(requestId,supplierId) DO UPDATE SET
      reference=excluded.reference,unitMinor=excluded.unitMinor,delivery=excluded.delivery,terms=excluded.terms`,
    ).run(
      row.id,
      supplier.id,
      field(input.reference, 'Quote reference', true, 80),
      unit,
      delivery,
      field(input.terms, 'Terms', false, 250),
    )
    db.prepare('UPDATE quote_requests SET revision=revision+1 WHERE id=?').run(row.id)
    return
  }
  if (input.action !== 'award') fail('Choose a quotation action.')
  const offers = db
    .prepare('SELECT * FROM supplier_offers WHERE requestId=? AND delivery>=?')
    .all(row.id, today())
    .filter((o) => candidates.some((s) => s.id === o.supplierId))
  const selected = offers.find((o) => o.supplierId === supplier.id)
  if (!selected || offers.length < 2)
    fail('Compare at least two current quotations from different suppliers before awarding.', 409)
  const item = items(db, ctx).find((i) => i.id === row.itemId)
  if (!item || item.name !== row.name || item.location !== row.location) changed()
  const reason = field(input.reason, 'Award reason', true, 250)
  const orderId = createOrder(db, {
    supplierId: supplier.id,
    date: today(),
    expected: selected.delivery,
    notes: row.id + ' · ' + selected.reference,
    lines: [{ itemId: row.itemId, quantity: row.quantity, unitMinor: selected.unitMinor }],
  })
  db.prepare(
    'UPDATE quote_requests SET closed=?,decidedBy=?,reason=?,orderId=?,revision=revision+1 WHERE id=?',
  ).run(now(), user.id, reason, orderId, row.id)
}

const canTransfer = (ctx) => ctx.has('payroll') && ctx.has('salaryReview') && ctx.has('salaryTransfer')

export function read(db, user, ctx) {
  const result = {}
  if (user.role !== 'admin') return result
  const branches = ctx.scope
    ? [{ id: ctx.scope.id, name: ctx.scope.name }]
    : [{ id: null, name: 'Unassigned' }, ...branchOptions(db)]
  if (ctx.has('finance'))
    result.bankmatch = {
      branches,
      lines: rows(db, ctx, 'SELECT * FROM bank_statement_lines ORDER BY date DESC,rowid DESC'),
      ledger: ledger(db, ctx),
    }
  if (ctx.has('billing'))
    result.tills = {
      branches,
      today: today(),
      shifts: rows(db, ctx, 'SELECT * FROM cash_shifts ORDER BY rowid DESC'),
      receipts: receipts(db, ctx),
      linked: rows(
        db,
        ctx,
        `SELECT r.*,s.branchId,coalesce(p.voided,1) voided FROM cash_receipts r
      JOIN cash_shifts s ON s.id=r.shiftId LEFT JOIN payments p ON p.id=r.paymentId`,
      ),
    }
  if (ctx.has('stores'))
    result.stocks = {
      branches,
      items: items(db, ctx),
      counts: rows(db, ctx, 'SELECT * FROM stocktakes ORDER BY rowid DESC'),
      lines: rows(
        db,
        ctx,
        'SELECT i.*,s.branchId FROM stocktake_items i JOIN stocktakes s ON s.id=i.countId',
      ),
    }
  if (ctx.has('purchasing'))
    result.quotes = {
      branches,
      today: today(),
      items: items(db, ctx),
      suppliers: suppliers(db, ctx),
      requests: rows(
        db,
        ctx,
        `SELECT q.*,o.supplierId,o.status FROM quote_requests q LEFT JOIN purchase_orders o ON o.id=q.orderId ORDER BY q.rowid DESC`,
      ),
      offers: rows(
        db,
        ctx,
        `SELECT o.*,q.branchId FROM supplier_offers o JOIN quote_requests q ON q.id=o.requestId ORDER BY o.unitMinor,o.delivery`,
      ),
    }
  if (!ctx.admin && canTransfer(ctx)) result.paytools = readPayouts(db, ctx.scope)
  return result
}

const pages = {
  bankmatch: ['finance', bank],
  tills: ['billing', tills],
  stocks: ['stores', stocks],
  quotes: ['purchasing', quotes],
}
export async function edit(db, user, input, ctx) {
  if (user.role !== 'admin') deny()
  if (ctx.scope && input.branchId && input.branchId !== ctx.scope.id) deny()
  if (input.page === 'paytools') {
    if (!canTransfer(ctx)) deny()
    if (input.action === 'run') {
      const config = readPayouts(db, ctx.scope)
      if (input.confirmed !== true || config.mode !== input.mode || config.currency !== input.currency)
        changed()
      return runDue(db, fetch, ctx.scope)
    }
    const cancel = input.action === 'cancel'
    return transaction(db, () =>
      schedule(
        db,
        user,
        cancel ? 'PATCH' : 'POST',
        cancel ? field(input.id, 'Transfer', true) : null,
        input,
        ctx.scope,
      ),
    )
  }
  if (!Object.hasOwn(pages, input.page)) deny()
  const [grant, operation] = pages[input.page]
  if (!ctx.has(grant)) deny()
  return transaction(db, () => operation(db, user, input, ctx))
}
