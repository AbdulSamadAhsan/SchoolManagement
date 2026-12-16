import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { amount, field, maxAmount, RequestError } from './validation.mjs'
import { checkout, checkoutResult, stripeConfig } from './stripe-checkout.mjs'
import { record, stripe } from './settlement.mjs'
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
  CREATE TABLE IF NOT EXISTS wallet_refunds (
    refundKey TEXT PRIMARY KEY,
    checkoutId TEXT NOT NULL REFERENCES wallet_checkouts(id),
    amountMinor INTEGER NOT NULL CHECK(amountMinor BETWEEN 1 AND 99999999),
    status TEXT NOT NULL CHECK(status IN ('Pending','Refunded','Failed')),
    remoteId TEXT UNIQUE,
    reason TEXT NOT NULL, actorId TEXT NOT NULL,
    created TEXT NOT NULL, updated TEXT NOT NULL, submitted TEXT,
    entryId TEXT NOT NULL UNIQUE REFERENCES wallet_entries(id),
    reversalId TEXT UNIQUE REFERENCES wallet_entries(id)
  );
  CREATE INDEX IF NOT EXISTS wallet_refund_history ON wallet_refunds(checkoutId);
  CREATE UNIQUE INDEX IF NOT EXISTS wallet_refund_pending ON wallet_refunds(checkoutId) WHERE status='Pending';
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
  const admin = user.role === 'admin'
  const walletCards = db
    .prepare(
      `
    SELECT c.id,c.studentId,c.currency,c.amountMinor,c.status,c.createdAt,c.entryId,
      CASE WHEN c.status='Pending' AND c.payerId=? THEN checkoutUrl END checkoutUrl,
      CASE WHEN c.status='Pending' AND c.payerId=? THEN returnToken END returnToken,
      (SELECT coalesce(sum(d.amountMinor),0) FROM stripe_disputes d
         WHERE d.paymentIntent=c.reference AND d.posted IS NOT NULL) chargebackMinor,
      ${disputeStatus} AS disputeStatus
      ${admin ? ', ' + refundAvailability : ''}
    FROM wallet_checkouts c WHERE ${where} ORDER BY c.status='Pending' DESC, c.rowid DESC
  `,
    )
    .all(user.id, user.id, ...args)
  const byId = new Map()
  for (const row of walletCards) {
    if (admin && row.disputeStatus) row.refundableMinor = 0
    byId.set(row.id, row)
  }
  for (const { checkoutId, ...refund } of db
    .prepare(
      `
    SELECT r.checkoutId,r.status,r.amountMinor,r.reason,r.created,r.updated,r.entryId,r.reversalId
      ${admin ? ', r.refundKey,r.remoteId' : ''}
    FROM wallet_refunds r JOIN wallet_checkouts c ON r.checkoutId=c.id
    WHERE ${where} ORDER BY r.rowid DESC
  `,
    )
    .iterate(...args)) {
    const card = byId.get(checkoutId)
    if (!card.refunds) card.refunds = []
    card.refunds.push(refund)
  }
  return { walletCards }
}

const disputeStatus = `(SELECT d.status FROM stripe_disputes d WHERE d.paymentIntent=c.reference
  AND d.status NOT IN ('won','warning_closed','prevented') ORDER BY d.updated DESC LIMIT 1)`
// Only an administrator can see the student's spendable balance. The original
// top-up and current balance both cap a return, including after partial refunds.
const refundAvailability = `
  (SELECT id FROM wallet_entries WHERE studentId=c.studentId ORDER BY rowid DESC LIMIT 1) AS latest,
  CASE WHEN c.status='Approved' AND NOT EXISTS(
    SELECT 1 FROM wallet_refunds r WHERE r.checkoutId=c.id AND r.status='Pending'
  ) THEN MAX(0,MIN(
    c.amountMinor-(SELECT COALESCE(SUM(r.amountMinor),0) FROM wallet_refunds r WHERE r.checkoutId=c.id AND r.status='Refunded'),
    (SELECT COALESCE(SUM(e.amountMinor),0) FROM wallet_entries e WHERE e.studentId=c.studentId)
  )) ELSE 0 END AS refundableMinor`

export function reservedCredit(db, studentId) {
  return db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(amountMinor),0) FROM wallet_checkouts WHERE studentId=? AND status='Pending')
        + (SELECT COALESCE(SUM(r.amountMinor),0) FROM wallet_refunds r JOIN wallet_checkouts c ON c.id=r.checkoutId
           WHERE c.studentId=? AND r.status='Pending') total`,
    )
    .get(studentId, studentId).total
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
      if (db.prepare("SELECT 1 FROM online_requests WHERE method='card' AND reference=?").get(reference))
        throw new RequestError('This card payment has already been posted.', 409)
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

// Debit the spendable balance in the same transaction as the durable refund
// request. Every wallet consumer sees the hold even if Stripe is unreachable.
export function refund(db, user, input) {
  if (user.role !== 'admin' || user.id.startsWith('OFC-'))
    throw new RequestError('Administrator access required.', 403)
  if (input.confirm !== true) throw new RequestError('Confirm the card refund.')
  const checkoutId = field(input.checkoutId, 'Wallet deposit', true)
  const reason = field(input.reason, 'Refund reason', true, 240)
  const refundMinor = amount(input.refundMinor)
  transaction(db, () => {
    const row = db
      .prepare(
        `
      SELECT c.*, ${refundAvailability}, ${disputeStatus} AS disputed
      FROM wallet_checkouts c JOIN wallet_entries e ON e.id=c.entryId AND e.studentId=c.studentId
      WHERE c.id=? AND c.status='Approved' AND e.kind='deposit' AND e.amountMinor=c.amountMinor
    `,
      )
      .get(checkoutId)
    if (!row) throw new RequestError('Approved wallet deposit not found.', 404)
    if (row.disputed) throw new RequestError('Resolve the card dispute before requesting a refund.', 409)
    if (row.latest !== input.latest || row.refundableMinor < refundMinor)
      throw new RequestError(
        'Check the remaining deposit and available wallet balance before refunding.',
        409,
      )
    checkProvider(db, row)
    const now = new Date().toISOString()
    const entryId = nextId(db, 'wallet')
    db.prepare(
      `
      INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,created,actorId)
      VALUES (?,?,'return',?,?,?,?)
    `,
    ).run(
      entryId,
      row.studentId,
      -refundMinor,
      'Stripe wallet · card refund ' + checkoutId + ' · ' + entryId,
      now,
      user.id,
    )
    db.prepare(
      `
      INSERT INTO wallet_refunds(refundKey,checkoutId,amountMinor,status,reason,actorId,created,updated,entryId)
      VALUES (?,?,?,'Pending',?,?,?,?,?)
    `,
    ).run(randomUUID(), checkoutId, refundMinor, reason, user.id, now, now, entryId)
    record(
      db,
      checkoutId,
      'Wallet refund reserved · ' +
        row.currency +
        ' ' +
        (refundMinor / 100).toFixed(2) +
        ' · ' +
        entryId +
        ' by ' +
        user.id,
    )
  })
}

function checkProvider(db, row) {
  const config = stripeConfig(db)
  if (
    !config ||
    !/^pi_[a-zA-Z0-9]+$/.test(row.reference) ||
    !row.checkoutId.startsWith(config.demo ? 'cs_test_' : 'cs_live_')
  )
    throw new RequestError('Check the Stripe configuration for this wallet deposit.', 409)
  return config
}

function settleRefund(db, row, status, remoteId) {
  transaction(db, () => {
    const now = new Date().toISOString()
    const current = db
      .prepare("SELECT remoteId FROM wallet_refunds WHERE refundKey=? AND status='Pending'")
      .get(row.refundKey)
    if (!current) return
    if (current.remoteId && current.remoteId !== remoteId)
      throw new RequestError('The Stripe refund ID changed.', 409)
    if (status === 'Pending' && current.remoteId) return
    let reversal = null
    if (status === 'Failed') {
      reversal = nextId(db, 'wallet')
      db.prepare(
        `
        INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,created,actorId)
        VALUES (?,?,'reversal',?,?,?,'system')
      `,
      ).run(reversal, row.studentId, row.amountMinor, 'Stripe wallet · release ' + row.entryId, now)
    }
    db.prepare('UPDATE wallet_refunds SET status=?,updated=?,remoteId=?,reversalId=? WHERE refundKey=?').run(
      status,
      now,
      remoteId,
      reversal,
      row.refundKey,
    )
    record(
      db,
      row.depositId,
      'Wallet refund · ' + status + ' · ' + row.entryId + (reversal ? ' · credit restored ' + reversal : ''),
    )
  })
}

const refundId = /^re_[A-Za-z0-9]+$/
export async function processRefund(db, refundKey, event = null) {
  const row = db
    .prepare(
      `
    SELECT r.*, c.id AS depositId, c.checkoutId AS providerId,c.studentId,c.currency,c.reference,
      ${disputeStatus} AS disputed
    FROM wallet_refunds r JOIN wallet_checkouts c ON c.id=r.checkoutId
    WHERE r.refundKey=? AND r.status='Pending' AND c.status='Approved'
  `,
    )
    .get(refundKey)
  if (!row) return false
  const config = checkProvider(db, { reference: row.reference, checkoutId: row.providerId })
  const matches = (r) => r?.metadata?.classwell_wallet_refund === refundKey
  if (event && (!refundId.test(event.id) || !matches(event) || (row.remoteId && event.id !== row.remoteId)))
    return false
  const expectedId = row.remoteId || event?.id
  // Stripe can discard idempotency keys after 24 hours. Recover an earlier
  // response before resubmitting, and never guess from a truncated list.
  async function lookup() {
    const list = await stripe(db, 'refunds?payment_intent=' + row.reference + '&limit=100')
    const match = list?.data?.find(matches)
    if (!match && (!Array.isArray(list?.data) || list.has_more !== false))
      throw new RequestError('Check the full Stripe refund history before retrying.', 409)
    return match
  }
  let result
  if (expectedId) result = await stripe(db, 'refunds/' + expectedId)
  else {
    // The hold is committed before the Stripe request. A crash after submission
    // can lose even the submitted timestamp on snapshot-backed deployments.
    if (row.disputed || Date.now() - Date.parse(row.created) >= 20 * 3600000) result = await lookup()
    if (!result && row.disputed && !row.submitted) {
      settleRefund(db, row, 'Failed', null)
      return true
    }
    if (!result) {
      const ready = db
        .prepare(
          `UPDATE wallet_refunds SET submitted=COALESCE(submitted,?)
        WHERE refundKey=? AND status='Pending' AND remoteId IS NULL AND NOT EXISTS(
          SELECT 1 FROM stripe_disputes WHERE paymentIntent=? AND status NOT IN ('won','warning_closed','prevented')
        )`,
        )
        .run(new Date().toISOString(), refundKey, row.reference)
      if (!ready.changes) {
        if (row.disputed) throw new RequestError('Check the disputed wallet deposit with Stripe.', 409)
        return false
      }
      try {
        result = await stripe(
          db,
          'refunds',
          {
            payment_intent: row.reference,
            amount: String(row.amountMinor),
            'metadata[classwell_wallet_refund]': refundKey,
          },
          'classwell-wallet-refund-' + refundKey,
        )
      } catch (error) {
        result = await lookup()
        if (!result) throw error
      }
    }
  }
  if (
    !refundId.test(result?.id) ||
    (expectedId && result.id !== expectedId) ||
    result.payment_intent !== row.reference ||
    result.amount !== row.amountMinor ||
    result.currency !== row.currency.toLowerCase() ||
    !matches(result) ||
    (result.livemode !== undefined && result.livemode !== !config.demo)
  )
    throw new RequestError('The Stripe refund does not match this deposit.', 409)
  const status =
    result.status === 'succeeded'
      ? 'Refunded'
      : ['failed', 'canceled'].includes(result.status)
        ? 'Failed'
        : 'Pending'
  settleRefund(db, row, status, result.id)
  return true
}
