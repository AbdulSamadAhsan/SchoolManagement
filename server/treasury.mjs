import { nextId, transaction } from './database.mjs'
import { schoolSession } from './academics.mjs'
import { edit as editFee } from './fees.mjs'
import { schema as walletCards, reservedCredit } from './stripe-wallet.mjs'
import { balances } from './online.mjs'
import { amount, maxAmount, field, RequestError } from './validation.mjs'
import { schema as payoutSchema, readPayouts, runDue, schedule } from './treasury-payout.mjs'

export { runDue }
export const schema = `
 ${payoutSchema}
 CREATE TABLE IF NOT EXISTS budget_lines (
 id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
 type TEXT NOT NULL CHECK(type IN ('income','expense')),category TEXT NOT NULL COLLATE NOCASE,
 amountMinor INTEGER NOT NULL CHECK(amountMinor>0),notes TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1, UNIQUE(sessionId,type,category)
 );
 CREATE TABLE IF NOT EXISTS wallet_entries(
 id TEXT PRIMARY KEY,studentId TEXT NOT NULL REFERENCES users(id),
 kind TEXT NOT NULL CHECK(kind IN ('deposit','return','payment','reversal')),
 amountMinor INTEGER NOT NULL CHECK(amountMinor!=0),reference TEXT NOT NULL COLLATE NOCASE,
 paymentId TEXT,created TEXT NOT NULL,actorId TEXT NOT NULL
 );
 ${walletCards}
 CREATE INDEX IF NOT EXISTS wallet_owner ON wallet_entries(studentId);
 CREATE UNIQUE INDEX IF NOT EXISTS wallet_receipt ON wallet_entries(paymentId,kind) WHERE paymentId IS NOT NULL;
 CREATE UNIQUE INDEX IF NOT EXISTS wallet_reference ON wallet_entries(studentId,reference) WHERE paymentId IS NULL;
 -- Retain the original debit after a fee receipt is voided and post a compensating credit.
 -- This trigger runs in the same transaction as the existing admin void action.
 CREATE TRIGGER IF NOT EXISTS wallet_reversal AFTER UPDATE OF voided ON payments
 WHEN NEW.voided=1 AND OLD.voided=0
 BEGIN
 INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,paymentId,created,actorId)
 SELECT 'WREV-'||substr(id,5),studentId,'reversal',-amountMinor,reference,paymentId,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'system'
 FROM wallet_entries WHERE paymentId=NEW.id AND kind='payment';
 END;
`

function administrator(user) {
  return user.role === 'admin' && !user.id.startsWith('OFC-')
}
function conflict(message) {
  throw new RequestError(message, 409)
}
function actuals(db) {
  // Same cash basis as the ledger. Deposits into a wallet are held until applied
  // against a fee. Pending requests and draft salaries are only a forecast.
  return db
    .prepare(
      `
 SELECT sessionId,type,category,SUM(actual) actualMinor,SUM(planned) plannedMinor FROM (
 SELECT sessionId,type,category,amountMinor actual,0 planned FROM ledger_transactions WHERE voided=0
 UNION ALL
 SELECT f.sessionId,'income','Student fees',p.amountMinor,0 FROM payments p JOIN fees f ON f.id=p.feeId WHERE p.voided=0
 UNION ALL
 SELECT sessionId,'expense','Salaries',CASE WHEN paidOn IS NOT NULL THEN baseMinor+allowancesMinor-deductionsMinor ELSE 0 END,
 CASE WHEN paidOn IS NULL THEN baseMinor+allowancesMinor-deductionsMinor ELSE 0 END FROM payroll
 UNION ALL
 SELECT sessionId,'expense','Salaries',CASE WHEN paidOn IS NOT NULL THEN baseMinor+allowancesMinor-deductionsMinor ELSE 0 END,
 CASE WHEN paidOn IS NULL THEN baseMinor+allowancesMinor-deductionsMinor ELSE 0 END FROM support_payroll
 UNION ALL
 SELECT sessionId,'expense',category,0,amountMinor FROM expense_requests WHERE status='Pending'
 ) GROUP BY sessionId,type,category COLLATE NOCASE ORDER BY category COLLATE NOCASE
 `,
    )
    .all()
}
export function read(db, user) {
  const full = administrator(user)
  if (!full && user.role !== 'student') return {}
  const entries = db
    .prepare(
      'SELECT id,studentId,kind,amountMinor,reference,paymentId,created FROM wallet_entries WHERE ? OR studentId=? ORDER BY rowid DESC',
    )
    .all(+full, user.id)
  if (!full) return { treasury: { entries } }
  return {
    treasury: {
      entries,
      budgets: db.prepare('SELECT * FROM budget_lines ORDER BY category COLLATE NOCASE').all(),
      actuals: actuals(db),
      payouts: readPayouts(db),
    },
  }
}
function budget(db, method, id, input) {
  const session = schoolSession(db, input.sessionId)
  const row = id && db.prepare('SELECT * FROM budget_lines WHERE id=? AND sessionId=?').get(id, session.id)
  if (id && !row) throw new RequestError('Budget line not found.', 404)
  if (row && row.revision !== input.revision)
    conflict('This budget line has changed. Reload and review the updates.')
  if (method === 'DELETE' && id) {
    db.prepare('DELETE FROM budget_lines WHERE id=?').run(id)
    return
  }
  if (id ? method !== 'PATCH' : method !== 'POST') throw new RequestError('Unsupported budget action.', 405)
  const { type } = input
  if (!['income', 'expense'].includes(type)) throw new RequestError('Choose an income or expense category.')
  const category = field(input.category, 'Category', true, 50)
  const value = amount(input.amountMinor)
  const notes = field(input.notes, 'Notes', false, 240)
  if (
    db
      .prepare('SELECT 1 FROM budget_lines WHERE sessionId=? AND type=? AND category=? AND id<>?')
      .get(session.id, type, category, id || '')
  )
    conflict('This category already has a budget. Edit the existing amount instead.')
  if (row)
    db.prepare(
      'UPDATE budget_lines SET type=?,category=?,amountMinor=?,notes=?,revision=revision+1 WHERE id=?',
    ).run(type, category, value, notes, id)
  else
    db.prepare(
      'INSERT INTO budget_lines(id,sessionId,type,category,amountMinor,notes) VALUES(?,?,?,?,?,?)',
    ).run(nextId(db, 'budget'), session.id, type, category, value, notes)
}
function wallet(db, user, input) {
  const studentId = field(input.studentId, 'Student', true)
  const student = user.role === 'student'
  const kind = input.action
  if (
    student
      ? kind !== 'payment' || user.id !== studentId
      : !administrator(user) || !['deposit', 'return'].includes(kind)
  )
    throw new RequestError('Access denied.', 403)
  if (!db.prepare("SELECT 1 FROM users WHERE id=? AND role='student'").get(studentId))
    throw new RequestError('Student not found.', 404)
  const value = amount(input.amountMinor)
  if (input.confirmed !== true) throw new RequestError('Confirm the transaction before posting.')
  const latest =
    db.prepare('SELECT id FROM wallet_entries WHERE studentId=? ORDER BY rowid DESC LIMIT 1').get(studentId)
      ?.id || null
  if (input.latest !== latest) conflict('Your wallet balance changed. Reload and try again.')
  const balance = db
    .prepare('SELECT COALESCE(SUM(amountMinor),0) balance FROM wallet_entries WHERE studentId=?')
    .get(studentId).balance
  const delta = kind === 'deposit' ? value : -value
  if (balance + delta < 0) conflict('The available wallet balance is too low.')
  if (kind === 'deposit' && balance + delta + reservedCredit(db, studentId) > maxAmount)
    conflict('The wallet balance cannot exceed 999,999,999.99.')
  let paymentId = null,
    reference
  const id = nextId(db, 'wallet')
  const now = new Date().toISOString()
  if (student) {
    const feeId = field(input.feeId, 'Fee', true)
    const [due] = balances(db, user, feeId)
    if (!due || due.pending || due.sessionId !== input.sessionId || due.balanceMinor !== input.balanceMinor)
      conflict('The fee balance changed or another payment is in progress. Check your fees first.')
    const receipt = editFee(db, 'POST', 'payments', null, {
      sessionId: due.sessionId,
      feeId,
      date: now.slice(0, 10),
      amountMinor: value,
      reference: 'Wallet · ' + id,
    })
    paymentId = receipt.name
    reference = due.name + ' · ' + due.sessionName
    db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('fee',?,?,?)").run(
      receipt.name,
      receipt.action + ' via student wallet',
      now,
    )
  } else {
    reference = field(input.reference, 'Deposit or return reference', true, 90)
    if (/^Stripe wallet · /i.test(reference))
      conflict('This reference is reserved for online wallet deposits.')
    if (
      db
        .prepare('SELECT 1 FROM wallet_entries WHERE studentId=? AND reference=? AND paymentId IS NULL')
        .get(studentId, reference)
    )
      conflict('This reference has already been recorded for this student.')
  }
  db.prepare(
    'INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,paymentId,created,actorId) VALUES (?,?,?,?,?,?,?,?)',
  ).run(id, studentId, kind, delta, reference, paymentId, now, user.id)
}

export async function edit(db, user, method, collection, id, input) {
  if (collection === 'wallets' && method === 'POST' && !id)
    return transaction(db, () => wallet(db, user, input))
  if (!administrator(user)) throw new RequestError('Administrator access required.', 403)
  if (collection === 'budgets') return transaction(db, () => budget(db, method, id, input))
  if (collection === 'transferspay') {
    if (method === 'POST' && !id && input.action === 'run') {
      if (input.confirmed !== true) throw new RequestError('Confirm the scheduled transfers first.')
      if (input.mode !== undefined) {
        const config = readPayouts(db)
        if (config.mode !== input.mode || config.currency !== input.currency)
          conflict('Check the payout configuration before processing transfers.')
      }
      return runDue(db)
    }
    return transaction(db, () => schedule(db, user, method, id, input))
  }
  throw new RequestError('Unsupported treasury action.', 405)
}
