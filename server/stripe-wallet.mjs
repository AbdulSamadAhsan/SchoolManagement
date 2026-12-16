import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { amount, field, maxAmount, RequestError } from './validation.mjs'
import { checkout, checkoutResult } from './stripe-checkout.mjs'
import { settings } from './online.mjs'

// A card deposit is held credit. It never creates a fee receipt, even when
// Stripe retries an event at the same time as the payer returns.
export const schema = `
  CREATE TABLE IF NOT EXISTS wallet_checkouts (
    id TEXT PRIMARY KEY,
    studentId TEXT NOT NULL REFERENCES users(id),
    payerId TEXT NOT NULL,
    currency TEXT NOT NULL,
    amountMinor INTEGER NOT NULL CHECK(amountMinor BETWEEN 1 AND 99999999),
    status TEXT NOT NULL CHECK(status IN ('Pending','Approved','Expired')),
    createdAt TEXT NOT NULL,
    checkoutId TEXT NOT NULL UNIQUE,
    checkoutUrl TEXT,
    returnToken TEXT NOT NULL UNIQUE,
    reference TEXT UNIQUE,
    entryId TEXT UNIQUE REFERENCES wallet_entries(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS wallet_pending ON wallet_checkouts(studentId,payerId) WHERE status='Pending';
`

function scope(user) {
  if (user.role === 'admin' && !user.id.startsWith('OFC-')) return ['1', []]
  if (user.role === 'student') return ['payerId=? AND studentId=?', [user.id, user.id]]
  if (user.role === 'parent')
    return [
      'payerId=? AND studentId IN (SELECT studentId FROM parent_students WHERE parentId=?)',
      [user.id, user.id],
    ]
  throw new RequestError('Access denied.', 403)
}

export function read(db, user) {
  if (user.role === 'admin' && user.id.startsWith('OFC-')) return {}
  const [where, args] = scope(user)
  return {
    walletCards: db
      .prepare(
        `
    SELECT id,studentId,currency,amountMinor,status,createdAt,entryId,
      CASE WHEN status='Pending' AND payerId=? THEN checkoutUrl END checkoutUrl,
      CASE WHEN status='Pending' AND payerId=? THEN returnToken END returnToken
    FROM wallet_checkouts WHERE ${where} ORDER BY status='Pending' DESC, rowid DESC
  `,
      )
      .all(user.id, user.id, ...args),
  }
}

export function reservedCredit(db, studentId) {
  return db
    .prepare(
      "SELECT COALESCE(SUM(amountMinor),0) total FROM wallet_checkouts WHERE studentId=? AND status='Pending'",
    )
    .get(studentId).total
}

function validate(db, user, input) {
  const studentId = field(input.studentId, 'Student', true)
  const allowed =
    user.role === 'student'
      ? studentId === user.id
      : user.role === 'parent' &&
        db.prepare('SELECT 1 FROM parent_students WHERE studentId=? AND parentId=?').get(studentId, user.id)
  if (!allowed) throw new RequestError('Choose a linked student wallet.', 403)
  const config = settings(db)
  if (!config.card || input.revision !== config.revision)
    throw new RequestError('Check the current card payment settings.', 409)
  if (
    db
      .prepare("SELECT 1 FROM wallet_checkouts WHERE studentId=? AND payerId=? AND status='Pending'")
      .get(studentId, user.id)
  )
    throw new RequestError('Check the open wallet deposit before starting another one.', 409)
  const amountMinor = amount(input.amountMinor)
  const balance = db
    .prepare('SELECT COALESCE(SUM(amountMinor),0) total FROM wallet_entries WHERE studentId=?')
    .get(studentId).total
  if (balance + reservedCredit(db, studentId) + amountMinor > maxAmount)
    throw new RequestError('The deposit would exceed the wallet limit.', 409)
  return { studentId, amountMinor, currency: config.currency }
}

function log(db, id, action, now) {
  db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('fee',?,?,?)").run(id, action, now)
}

export async function initiate(db, user, input) {
  const intent = validate(db, user, input)
  const returnToken = randomUUID()
  const provider = await checkout(db, { ...intent, returnToken }, true)
  transaction(db, () => {
    validate(db, user, input)
    const id = nextId(db, 'walletCheckout')
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO wallet_checkouts(id,studentId,payerId,currency,amountMinor,status,createdAt,checkoutId,checkoutUrl,returnToken)
      VALUES (?,?,?,?,?,'Pending',?,?,?,?)`,
    ).run(
      id,
      intent.studentId,
      user.id,
      intent.currency,
      intent.amountMinor,
      now,
      provider.checkoutId,
      provider.checkoutUrl,
      returnToken,
    )
    log(db, id, 'started a wallet deposit for ' + intent.studentId, now)
  })
}

export async function reconcile(db, user, id, action) {
  const [where, args] = scope(user)
  const find = () => db.prepare(`SELECT * FROM wallet_checkouts WHERE id=? AND ${where}`).get(id, ...args)
  const row = find()
  if (!row) throw new RequestError('Wallet deposit not found.', 404)
  if (row.status !== 'Pending') return
  const { status, reference } = await checkoutResult(db, row, action)
  transaction(db, () => {
    if (find()?.status !== 'Pending') return
    const now = new Date().toISOString()
    let entryId = null
    if (status === 'Approved') {
      entryId = nextId(db, 'wallet')
      db.prepare(
        `INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,created,actorId)
        VALUES (?,?,'deposit',?,?,?,?)`,
      ).run(entryId, row.studentId, row.amountMinor, 'Stripe wallet · ' + id, now, row.payerId)
    }
    db.prepare('UPDATE wallet_checkouts SET status=?,entryId=?,reference=?,checkoutUrl=NULL WHERE id=?').run(
      status,
      entryId,
      reference || null,
      id,
    )
    log(
      db,
      id,
      entryId
        ? 'credited wallet ' + row.studentId + ' · ' + entryId
        : 'expired without posting wallet credit',
      now,
    )
  })
}
