import { refreshInvoice } from './invoice-links.mjs'
import { assignBranch, owner } from './office-scope.mjs'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'
import { schoolSession } from './academics.mjs'
import { validate, edit as postLedger } from './transactions.mjs'
import { delegation } from './control.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS approval_policy (
    id INTEGER PRIMARY KEY CHECK(id=1), required INTEGER NOT NULL CHECK(required IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS expense_requests (
    id TEXT PRIMARY KEY,sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    requesterId TEXT NOT NULL,requester TEXT NOT NULL, submitted TEXT NOT NULL,
    name TEXT NOT NULL,category TEXT NOT NULL,date TEXT NOT NULL,amountMinor INTEGER NOT NULL,
    reference TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Declined','Withdrawn')),
    note TEXT NOT NULL DEFAULT '', reviewerId TEXT, reviewer TEXT, reviewed TEXT,
    transactionId TEXT UNIQUE REFERENCES ledger_transactions(id),CHECK((status='Approved')=(transactionId IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS spending_by_requester ON expense_requests(requesterId,status);
`
export function required(db) {
  return Boolean(db.prepare('SELECT required FROM approval_policy WHERE id=1').get()?.required)
}
function privileges(db, user) {
  const full = user.role === 'admin' && !user.id.startsWith('OFC-')
  const allowed = delegation(db, user)?.allowed || []
  return {
    review: full || allowed.includes('approve'),
    submit: full || user.role === 'teacher' || allowed.includes('expenses') || allowed.includes('finance'),
    configure: full,
  }
}
export function read(db, user) {
  if (!['admin', 'teacher'].includes(user.role)) return {}
  const permissions = privileges(db, user)
  const requests = db
    .prepare(
      `SELECT r.*,b.branchId,s.name sessionName,coalesce(t.voided,0) voided
    FROM expense_requests r JOIN academic_sessions s ON s.id=r.sessionId
    LEFT JOIN branch_records b ON b.recordId=r.id LEFT JOIN ledger_transactions t ON t.id=r.transactionId
    WHERE ? OR r.requesterId=? ORDER BY (r.status='Pending') DESC,r.rowid DESC`,
    )
    .all(+permissions.review, user.id)
  return { spending: { requests, required: required(db), ...permissions } }
}

export function checkLedger(db, id, input) {
  const row = id && db.prepare('SELECT type FROM ledger_transactions WHERE id=?').get(id)
  if (row && input.voided === true) return
  if (row && db.prepare('SELECT 1 FROM invoice_history WHERE transactionId=?').get(id))
    throw new RequestError('Void this linked payment in Finance before recording a correction.', 409)
  if (row && db.prepare('SELECT 1 FROM expense_requests WHERE transactionId=?').get(id))
    throw new RequestError(
      'Approved expenses are locked. Void this entry and submit a corrected request.',
      409,
    )
  if (required(db) && (input.type === 'expense' || row?.type === 'expense'))
    throw new RequestError('Submit the expense for approval first.', 409)
}

export function requestExpense(db, user, input) {
  if (!privileges(db, user).submit) throw new RequestError('You cannot submit expenses.', 403)
  const session = schoolSession(db, input.sessionId)
  if (user.role === 'teacher' && !session.active) throw new RequestError('Use the active academic year.')
  if (input.type !== 'expense') throw new RequestError('Only expenses can be submitted.')
  const [, name, category, date, value, reference] = validate(input, null, session)
  const actor = db.prepare('SELECT name FROM users WHERE id=?').get(user.id)?.name
  const id = nextId(db, 'expense')
  const branchId =
    user.role === 'teacher'
      ? db.prepare('SELECT branchId FROM branch_teachers WHERE teacherId=?').get(user.id)?.branchId
      : input.branchId
  assignBranch(db, id, branchId)
  db.prepare(
    `INSERT INTO expense_requests(id,sessionId,requesterId,requester,submitted,name,category,date,amountMinor,reference)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, session.id, user.id, actor, new Date().toISOString(), name, category, date, value, reference)
  return id
}
export function edit(db, user, method, collection, id, input) {
  if (!['admin', 'teacher'].includes(user.role)) throw new RequestError('Access denied.', 403)
  const permissions = privileges(db, user)
  return transaction(db, () => {
    if (collection === 'expensepolicy') {
      if (!permissions.configure || method !== 'POST' || id)
        throw new RequestError('Administrator access required.', 403)
      if (typeof input.required !== 'boolean') throw new RequestError('Choose an approval policy.')
      if (input.previous !== required(db))
        throw new RequestError('The policy changed. Reload before updating it.', 409)
      db.prepare('INSERT OR REPLACE INTO approval_policy VALUES(1,?)').run(+input.required)
      return
    }
    const actor = db.prepare('SELECT name FROM users WHERE id=?').get(user.id)?.name
    const now = new Date().toISOString()
    if (method === 'POST' && !id) return requestExpense(db, user, input)
    if (method !== 'PATCH' || !id) throw new RequestError('Method not allowed.', 405)
    const row = db.prepare('SELECT * FROM expense_requests WHERE id=?').get(id)
    const own = row?.requesterId === user.id
    if (!row || (!own && !permissions.review)) throw new RequestError('Request not found.', 404)
    if (row.status !== 'Pending') throw new RequestError('This request has already been decided.', 409)
    const { action } = input
    if (!['approve', 'decline', 'withdraw'].includes(action))
      throw new RequestError('Choose a valid decision.')
    if (action === 'withdraw' ? !own : !permissions.review || own)
      throw new RequestError('A different authorized reviewer must approve or decline the request.', 403)
    const note = field(input.note, 'Reason', action === 'decline', 350)
    let transactionId = null
    if (action === 'approve') {
      const { name, category, date, amountMinor, reference, sessionId } = row
      const posting = postLedger(db, 'POST', 'transactions', null, {
        type: 'expense',
        name,
        category,
        date,
        amountMinor,
        reference,
        sessionId,
        branchId: owner(db, id),
      })
      transactionId = posting.id
      db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('transaction',?,?,?)").run(
        name,
        'was approved and posted as ' + transactionId,
        now,
      )
    }
    db.prepare(
      'UPDATE expense_requests SET status=?,note=?,reviewerId=?,reviewer=?,reviewed=?,transactionId=? WHERE id=?',
    ).run(
      { approve: 'Approved', decline: 'Declined', withdraw: 'Withdrawn' }[action],
      note,
      user.id,
      actor,
      now,
      transactionId,
      id,
    )
    refreshInvoice(
      db,
      db.prepare('SELECT invoiceId FROM invoice_allocations WHERE expenseId=?').get(id)?.invoiceId,
    )
  })
}
