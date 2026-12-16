import { refreshInvoice } from './invoice-links.mjs'
import { assignBranch } from './office-scope.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { nextId } from './database.mjs'
import { amount, field, RequestError } from './validation.mjs'

// This table holds manual entries only. Fee receipts and paid payslips are
// already part of the administrator's state and retain their original IDs.
export const schema = `
  CREATE TABLE IF NOT EXISTS ledger_transactions (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK (type IN ('income','expense')),
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    date TEXT NOT NULL,
    amountMinor INTEGER NOT NULL CHECK (amountMinor > 0),
    reference TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS transactions_by_session ON ledger_transactions(sessionId, date);
`

export function read(db, sessionId) {
  const entries = db
    .prepare(
      'SELECT t.*,b.branchId FROM ledger_transactions t LEFT JOIN branch_records b ON b.recordId=t.id WHERE sessionId=? ORDER BY date DESC, t.rowid DESC',
    )
    .all(sessionId)
  const locked = new Set(
    db
      .prepare(
        'SELECT transactionId FROM expense_requests WHERE sessionId=? AND transactionId IS NOT NULL UNION ALL SELECT transactionId FROM invoice_allocations WHERE transactionId IS NOT NULL',
      )
      .all(sessionId)
      .map((row) => row.transactionId),
  )
  return {
    transactions: entries.map(({ branchId, ...entry }) => ({
      ...entry,
      ...(branchId ? { branchId } : {}),
      voided: Boolean(entry.voided),
      ...(locked.has(entry.id) ? { approved: true } : {}),
    })),
  }
}

const fields = ['type', 'name', 'category', 'date', 'amountMinor', 'reference']

export function validate(input, current, session) {
  const allowed = current ? [...fields, 'sessionId', 'revision'] : [...fields, 'sessionId', 'branchId']
  if (Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new RequestError('Unexpected transaction fields.')
  }
  if (current && !fields.some((key) => Object.hasOwn(input, key))) {
    throw new RequestError('Enter the updated transaction details.')
  }
  const data = { ...current, ...input }
  if (data.type !== 'income' && data.type !== 'expense') {
    throw new RequestError('Choose Income or Expense.')
  }
  const name = field(data.name, 'Description', true, 100)
  const category = field(data.category, 'Category', true, 50)
  const date = schoolDate(data.date, 'Transaction date')
  if (date < session.startDate || date > session.endDate) {
    throw new RequestError('Choose a transaction date within the selected academic session.')
  }
  const reference = field(data.reference, 'Reference', false, 100)
  return [data.type, name, category, date, amount(data.amountMinor), reference]
}

export function edit(db, method, collection, id, input) {
  if (method === 'DELETE') throw new RequestError('Void the transaction to keep its history.', 405)
  const session = schoolSession(db, input.sessionId)
  const current = id && db.prepare('SELECT * FROM ledger_transactions WHERE id=?').get(id)
  if (id) {
    if (!current) throw new RequestError('Transaction not found.', 404)
    if (current.sessionId !== session.id) {
      throw new RequestError('This transaction belongs to a different academic session.')
    }
    if (current.voided) throw new RequestError('Voided transactions cannot be changed.', 409)
    if (input.revision !== current.revision) {
      throw new RequestError('This transaction has changed. Reload before making changes.', 409)
    }
    if (Object.hasOwn(input, 'voided')) {
      if (input.voided !== true || Object.keys(input).length !== 3) {
        throw new RequestError('Void the transaction without changing its details.')
      }
      db.prepare('UPDATE ledger_transactions SET voided=1, revision=revision+1 WHERE id=?').run(id)
      refreshInvoice(
        db,
        db.prepare('SELECT invoiceId FROM invoice_history WHERE transactionId=?').get(id)?.invoiceId,
      )
      return { name: current.name, action: 'was voided (' + session.name + ')' }
    }
  }

  const values = validate(input, current, session)
  if (current) {
    db.prepare(
      `UPDATE ledger_transactions
       SET type=?, name=?, category=?, date=?, amountMinor=?, reference=?, revision=revision+1 WHERE id=?`,
    ).run(...values, id)
  } else {
    id = nextId(db, 'transaction')
    assignBranch(db, id, input.branchId)
    db.prepare(
      `INSERT INTO ledger_transactions(id, sessionId, type, name, category, date, amountMinor, reference)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).run(id, session.id, ...values)
  }
  const [type, name] = values
  const change = current ? 'was updated' : 'was recorded'
  return { id, name, action: change + ' as ' + type + ' (' + session.name + ')' }
}
