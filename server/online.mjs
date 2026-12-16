import * as settlement from './settlement.mjs'
import { checkout, checkoutResult, stripeConfig } from './stripe-checkout.mjs'
import * as wallet from './stripe-wallet.mjs'
import { siteId, schedulerEnabled } from './school-scope.mjs'
import { settlementSchema, reservation } from './settlement-schema.mjs'
import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { postLinkedPayment } from './fees.mjs'
import { checkTransferReference } from './transfer-references.mjs'
import { amount, field, RequestError } from './validation.mjs'

export { stripeConfig }

export const schema = `
  CREATE TABLE IF NOT EXISTS online_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    currency TEXT NOT NULL,
    instructions TEXT NOT NULL,
    transfer INTEGER NOT NULL,
    card INTEGER NOT NULL,
    revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS online_requests (
    id TEXT PRIMARY KEY,
    feeId TEXT NOT NULL REFERENCES fees(id) ON DELETE RESTRICT,
    payerId TEXT NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('transfer','card')),
    currency TEXT NOT NULL,
    amountMinor INTEGER NOT NULL CHECK (amountMinor > 0),
    reference TEXT COLLATE NOCASE NOT NULL,
    checkoutId TEXT UNIQUE,
    checkoutUrl TEXT,
    returnToken TEXT UNIQUE,
    createdAt TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Pending','Approved','Declined','Expired')),
    resolvedAt TEXT,
    note TEXT NOT NULL DEFAULT '',
    paymentId TEXT UNIQUE REFERENCES payments(id) ON DELETE RESTRICT
  );
  CREATE INDEX IF NOT EXISTS online_by_fee ON online_requests(feeId);
  CREATE UNIQUE INDEX IF NOT EXISTS online_pending ON online_requests(feeId) WHERE status='Pending';
  CREATE UNIQUE INDEX IF NOT EXISTS online_reference ON online_requests(reference)
    WHERE method='transfer' AND status IN ('Pending','Approved');
  CREATE TABLE IF NOT EXISTS demo_card_settings (
    id INTEGER PRIMARY KEY CHECK(id=1)
  );
  CREATE TABLE IF NOT EXISTS demo_checkouts (
    requestId TEXT PRIMARY KEY REFERENCES online_requests(id)
  );
  ${settlementSchema}
`

// A card checkout reserves the balance until Stripe confirms payment or expiry.
// Manual transfers are reviewed against the latest balance before posting.
export function checkFeeChange(db, method, collection, id, input) {
  let feeId = collection === 'fees' ? id : input.feeId
  if (id && (collection === 'payments' || collection === 'adjustments')) {
    const table = collection === 'payments' ? 'payments' : 'fee_adjustments'
    feeId = db.prepare('SELECT feeId FROM ' + table + ' WHERE id=?').get(id)?.feeId
  }
  // A direct void would reopen a balance which the family has already paid.
  // Only the confirmed refund path may reverse a provider-backed receipt.
  const corrections =
    collection === 'payments' && id
      ? [id]
      : collection === 'fees' && Array.isArray(input.voidPaymentIds)
        ? input.voidPaymentIds
        : []
  if (corrections.length) {
    const captured = db.prepare(`
      SELECT 1 FROM online_requests o
      LEFT JOIN installments i ON i.requestId=o.id
      LEFT JOIN installment_plans p ON p.id=i.planId
      WHERE o.paymentId=? AND o.method='card' AND o.status='Approved'
        AND (o.checkoutId IS NOT NULL OR EXISTS(SELECT 1 FROM checkout_allocations a WHERE a.requestId=o.id) OR p.simulated=0)
        AND NOT EXISTS(SELECT 1 FROM online_refunds r WHERE r.requestId=o.id AND r.status='Refunded')
    `)
    if (corrections.some((receipt) => typeof receipt === 'string' && captured.get(receipt)))
      throw new RequestError('Refund the Stripe payment in Online payments before correcting this fee.', 409)
  }
  if (typeof feeId !== 'string') return
  // Match the canonical identifier used by both fee ledger insertion paths.
  feeId = field(feeId, 'Fee ID', true)
  if (
    collection === 'fees' &&
    Array.isArray(input.voidPaymentIds) &&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='wallet_entries'").get()
  ) {
    const wallet = db.prepare("SELECT 1 FROM wallet_entries WHERE paymentId=? AND kind='payment'")
    if (input.voidPaymentIds.some((receipt) => typeof receipt === 'string' && wallet.get(receipt)))
      throw new RequestError(
        "Void the wallet receipt individually to restore the student's balance before editing this status.",
        409,
      )
  }
  if (db.prepare(`SELECT 1 FROM (${reservation}) WHERE feeId=?`).get(feeId))
    throw new RequestError(
      'Cancel the installment plan or finish the pending refund before changing this fee.',
      409,
    )
  if (
    collection === 'fees' &&
    method === 'DELETE' &&
    db.prepare('SELECT 1 FROM installment_plans WHERE feeId=?').get(feeId)
  )
    throw new RequestError('Keep fees with installment history.', 409)
  if (
    collection === 'fees' &&
    method === 'DELETE' &&
    db.prepare('SELECT 1 FROM online_requests WHERE feeId=?').get(feeId)
  ) {
    throw new RequestError('Fees with online payment history cannot be deleted.', 409)
  }
  if (
    db
      .prepare("SELECT 1 FROM online_requests WHERE feeId=? AND method='card' AND status='Pending'")
      .get(feeId)
  ) {
    throw new RequestError(
      'Check or close this card checkout in Online payments before changing the fee.',
      409,
    )
  }
}

function canPay(user) {
  return user?.role === 'student' || user?.role === 'parent'
}

function scope(user) {
  if (user?.role === 'admin') return ['1', []]
  if (user?.role === 'student') return ['f.studentId=?', [user.id]]
  if (user?.role === 'parent')
    return ['f.studentId IN (SELECT studentId FROM parent_students WHERE parentId=?)', [user.id]]
  throw new RequestError('Access denied.', 403)
}

export function balances(db, user, feeId = null) {
  const [clause, args] = scope(user)
  return db
    .prepare(
      `
    SELECT f.id AS feeId, f.name, f.studentId, f.sessionId, s.name AS sessionName, f.dueDate,
      f.amountMinor +
        coalesce((SELECT SUM(CASE type WHEN 'fine' THEN amountMinor ELSE -amountMinor END)
          FROM fee_adjustments WHERE feeId=f.id AND voided=0),0) -
        coalesce((SELECT SUM(amountMinor) FROM payments WHERE feeId=f.id AND voided=0),0) AS balanceMinor,
      (EXISTS(SELECT 1 FROM online_requests WHERE feeId=f.id AND status='Pending') OR f.id IN (${reservation})) AS pending
    FROM fees f JOIN academic_sessions s ON s.id=f.sessionId
    WHERE ${clause} AND (? IS NULL OR f.id=?) AND balanceMinor>0 ORDER BY f.dueDate, f.id
  `,
    )
    .all(...args, feeId, feeId)
    .map((b) => ({ ...b, pending: Boolean(b.pending) }))
}

export function settings(db) {
  const row = db.prepare('SELECT * FROM online_settings WHERE id=1').get()
  return {
    currency: row?.currency || '',
    instructions: row?.instructions || '',
    transfer: Boolean(row?.transfer),
    card: Boolean(row?.card && stripeConfig(db)),
    simulateCards:
      !row?.card &&
      db.prepare('SELECT mode FROM school').get()?.mode === 'demo' &&
      !!db.prepare('SELECT 1 FROM demo_card_settings').get(),
    revision: row?.revision || 0,
  }
}

export function read(db, user) {
  const admin = user?.role === 'admin'
  if (!admin && !canPay(user)) return {}
  const [clause, args] = scope(user)
  const config = settings(db)
  if (user.role === 'parent' && !db.prepare('SELECT 1 FROM parent_students WHERE parentId=?').get(user.id)) {
    config.transfer = false
    config.card = false
    config.simulateCards = false
  }
  if (!admin && !config.transfer) config.instructions = ''
  const requests = db
    .prepare(
      `
    SELECT (SELECT d.status FROM stripe_disputes d WHERE d.paymentIntent=o.reference AND o.method='card'
      AND d.status NOT IN ('won','warning_closed','prevented') ORDER BY d.updated DESC LIMIT 1) disputeStatus,
      o.id,o.feeId,o.method,o.currency,o.amountMinor,o.reference,o.createdAt,o.resolvedAt,o.note,
      o.paymentId,a.checkoutRequest,CASE WHEN r.remoteId LIKE 'Chargeback %' THEN 'Chargeback' WHEN r.status='Refunded' THEN 'Refunded' WHEN p.voided=1 THEN 'Voided' ELSE o.status END AS status,
      r.status AS refundStatus,r.reason AS refundReason,i.cycle,
      (coalesce(plan.simulated,0) OR EXISTS(SELECT 1 FROM demo_checkouts d WHERE d.requestId=o.id)) AS simulated,
      CASE WHEN p.voided=0 THEN p.amountMinor ELSE 0 END AS refundableMinor,
      CASE WHEN r.status IS NOT NULL THEN coalesce(q.amountMinor,p.amountMinor) END AS refundMinor,
      f.studentId,f.name,f.sessionId,s.name AS sessionName,
      CASE WHEN o.payerId=? AND o.status='Pending' THEN coalesce(head.checkoutUrl,o.checkoutUrl) END AS checkoutUrl,
      CASE WHEN o.payerId=? AND o.status='Pending' THEN o.returnToken END AS returnToken,
      CASE WHEN ? THEN u.name END AS payer,CASE WHEN ? THEN r.remoteId END AS refundReference
    FROM online_requests o
    LEFT JOIN checkout_allocations a ON a.requestId=o.id
    LEFT JOIN online_requests head ON head.id=a.checkoutRequest
    JOIN fees f ON f.id=o.feeId
    JOIN academic_sessions s ON s.id=f.sessionId
    LEFT JOIN payments p ON p.id=o.paymentId
    LEFT JOIN online_refunds r ON r.requestId=o.id
    LEFT JOIN partial_refunds q ON q.paymentId=p.id
    LEFT JOIN installments i ON i.requestId=o.id
    LEFT JOIN installment_plans plan ON plan.id=i.planId
    LEFT JOIN users u ON u.id=o.payerId
    WHERE ${clause} AND (? OR o.payerId=?)
    ORDER BY o.status='Pending' DESC, o.rowid DESC
  `,
    )
    .all(user.id, user.id, Number(admin), Number(admin), ...args, Number(admin), user.id)
  // Keep the original charged amount visible. Like the online request itself,
  // refund reasons are restricted to the payer and the school.
  const byId = new Map(requests.map((r) => [r.id, r]))
  // Do not expose an open Stripe link covering a child who is no longer linked.
  const countLines = db.prepare('SELECT count(*) n FROM checkout_allocations WHERE checkoutRequest=?')
  const groups = new Map()
  for (const row of requests)
    if (row.checkoutRequest) {
      if (!groups.has(row.checkoutRequest)) groups.set(row.checkoutRequest, [])
      groups.get(row.checkoutRequest).push(row)
    }
  for (const [id, lines] of groups) {
    if (countLines.get(id).n !== lines.length) {
      for (const row of lines) row.checkoutUrl = row.checkoutRequest = row.returnToken = null
    } else {
      const total = lines.reduce((sum, r) => sum + r.amountMinor, 0)
      for (const row of lines) row.checkoutTotal = total
    }
  }
  const history = db.prepare(`
    SELECT q.requestId,q.paymentId,q.replacementId,q.completed,q.amountMinor,q.reason, q.remoteId LIKE 'Chargeback %' chargeback,
      CASE WHEN ? THEN q.remoteId END AS reference
    FROM partial_refunds q JOIN online_requests o ON o.id=q.requestId JOIN fees f ON f.id=o.feeId
    WHERE q.completed IS NOT NULL AND ${clause} AND (? OR o.payerId=?)
    ORDER BY q.rowid DESC
  `)
  for (const { requestId, ...item } of history.iterate(Number(admin), ...args, Number(admin), user.id)) {
    const request = byId.get(requestId)
    if (!request.refundHistory) request.refundHistory = []
    request.refundHistory.push(item)
  }
  return {
    online: {
      ...config,
      ...wallet.read(db, user),
      ...settlement.read(db, user),
      ...(admin && {
        cardAvailable: Boolean(stripeConfig(db)),
        currencyLocked: Boolean(config.currency && currencyLocked(db)),
      }),
      balances: balances(db, user),
      requests,
    },
  }
}

function log(db, name, action) {
  db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('fee',?,?,?)").run(
    name,
    action,
    new Date().toISOString(),
  )
}

function currencyLocked(db) {
  return (
    db.prepare('SELECT 1 FROM payments LIMIT 1').get() ||
    db.prepare("SELECT 1 FROM online_requests WHERE status IN ('Pending','Approved')").get() ||
    db.prepare("SELECT 1 FROM installment_plans WHERE status IN ('Setup','Active','Paused')").get() ||
    db.prepare("SELECT 1 FROM wallet_checkouts WHERE status='Pending'").get() ||
    (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='payroll_payouts'").get() &&
      db.prepare("SELECT 1 FROM payroll_payouts WHERE status IN ('Scheduled','Review')").get()) ||
    (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='wallet_entries'").get() &&
      db.prepare('SELECT 1 FROM wallet_entries LIMIT 1').get())
  )
}
const currencies = new Set([
  'PKR',
  'USD',
  'EUR',
  'GBP',
  'INR',
  'AED',
  'AUD',
  'CAD',
  'SAR',
  'BDT',
  'ZAR',
  'NGN',
  'KES',
  'PHP',
  'SGD',
  'MYR',
  'NZD',
])
function configure(db, input) {
  const before = settings(db)
  if (input.revision !== before.revision)
    throw new RequestError('Payment settings changed. Reload and try again.', 409)
  const { currency, card, transfer } = input
  if (typeof card !== 'boolean' || typeof transfer !== 'boolean')
    throw new RequestError('Choose the payment methods.')
  if (!currencies.has(currency)) {
    throw new RequestError('Choose a currency for all school fees.')
  }
  if (
    (!card || currency !== before.currency) &&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='application_fee_settings'").get() &&
    (db.prepare('SELECT 1 FROM application_fee_settings WHERE amountMinor>0').get() ||
      db.prepare("SELECT 1 FROM application_payments WHERE status IN ('Due','Pending','Expired')").get())
  )
    throw new RequestError('Disable the application fee and settle open applications first.', 409)
  if (before.currency && currency !== before.currency && currencyLocked(db)) {
    throw new RequestError('Currency cannot change after payments have started.', 409)
  }
  if (card && !stripeConfig(db)) throw new RequestError('Stripe Checkout is unavailable.', 409)
  const simulateCards =
    input.simulateCards === undefined ? before.simulateCards && !card : input.simulateCards
  if (
    typeof simulateCards !== 'boolean' ||
    (simulateCards && (card || db.prepare('SELECT mode FROM school').get()?.mode !== 'demo'))
  )
    throw new RequestError(
      'Card simulation is only available in sample schools with Stripe Checkout off.',
      409,
    )
  settlement.configure(db, input)
  const instructions = field(input.instructions, 'Transfer instructions', transfer, 500)
  db.exec(
    simulateCards ? 'INSERT OR IGNORE INTO demo_card_settings VALUES(1)' : 'DELETE FROM demo_card_settings',
  )
  db.prepare('INSERT OR REPLACE INTO online_settings VALUES (1,?,?,?,?,?)').run(
    currency,
    instructions,
    Number(transfer),
    Number(card),
    before.revision + 1,
  )
  log(db, 'Online payment settings', 'were updated')
}

// An explicit deployment opt-in activates this school's sandbox exactly once.
// Never reset admin choices on later cold starts or enable live charges here.
export function activateSandbox(db) {
  const currency = process.env.CLASSWELL_STRIPE_SANDBOX_CURRENCY
  if (
    !currencies.has(currency) ||
    siteId(db) ||
    !stripeConfig(db)?.demo ||
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='stripe_sandbox_activation'").get()
  )
    return false
  const before = settings(db)
  configure(db, {
    ...before,
    currency: before.currency || currency,
    card: true,
    simulateCards: false,
    installments: schedulerEnabled(db) || undefined,
  })
  db.exec(
    `CREATE TABLE stripe_sandbox_activation AS SELECT revision, currency, CURRENT_TIMESTAMP AS activated FROM online_settings WHERE id=1`,
  )
  return true
}

function validateIntent(db, user, input) {
  if (!canPay(user)) throw new RequestError('Student or parent access required.', 403)
  const config = settings(db)
  if (config.revision !== input.revision)
    throw new RequestError('Payment settings changed. Reload and try again.', 409)
  const simulate = input.method === 'card' && input.simulate === true
  if (
    !['card', 'transfer'].includes(input.method) ||
    !(simulate ? config.simulateCards : config[input.method])
  )
    throw new RequestError('This payment method is unavailable.', 409)
  const amountMinor = amount(input.amountMinor)
  const feeId = field(input.feeId, 'Fee', true)
  const [fee] = balances(db, user, feeId)
  if (!fee) throw new RequestError('Outstanding fee not found.', 404)
  if (fee.pending) throw new RequestError('There is a pending payment for this fee.', 409)
  // Older clients always chose the full balance. Require partial checkouts
  // to also send the balance shown before the payer entered an amount.
  if (
    amountMinor > fee.balanceMinor ||
    (input.method === 'card' && (input.expectedBalanceMinor ?? amountMinor) !== fee.balanceMinor)
  ) {
    throw new RequestError('Review the outstanding balance before submitting.', 409)
  }
  let reference = ''
  if (input.method === 'transfer') {
    reference = field(input.reference, 'Transaction reference', true, 70)
    checkTransferReference(db, feeId, reference, amountMinor)
  }
  return {
    feeId,
    amountMinor,
    currency: config.currency,
    reference,
    simulate,
    sessionId: fee.sessionId,
  }
}

function validateCart(db, user, input) {
  if (input.allocations === undefined) return [validateIntent(db, user, input)]
  if (user.role !== 'parent') throw new RequestError('Parent access required for a combined checkout.', 403)
  const lines = input.allocations
  if (input.method !== 'card' || !Array.isArray(lines) || lines.length < 2 || lines.length > 30)
    throw new RequestError('Select 2 to 30 fees for one card payment.')
  const intents = lines.map((line) =>
    validateIntent(db, user, {
      method: 'card',
      simulate: input.simulate,
      revision: input.revision,
      feeId: line?.feeId,
      amountMinor: line?.amountMinor,
      expectedBalanceMinor: line?.expectedBalanceMinor,
    }),
  )
  if (new Set(intents.map((i) => i.feeId)).size !== intents.length)
    throw new RequestError('Choose each fee only once.')
  if (input.amountMinor !== intents.reduce((sum, i) => sum + i.amountMinor, 0))
    throw new RequestError('Review the checkout total.', 409)
  return intents
}
async function initiate(db, user, input) {
  const lines = validateCart(db, user, input)
  const first = lines[0]
  const returnToken = input.method === 'card' && !first.simulate ? randomUUID() : null
  const provider = returnToken
    ? await checkout(db, {
        ...first,
        amountMinor: input.amountMinor,
        allocations: lines,
        returnToken,
      })
    : null
  transaction(db, () => {
    // Repeat authorization and the balance check after any network round trip.
    validateCart(db, user, input)
    const now = new Date().toISOString()
    let head
    for (const intent of lines) {
      const id = nextId(db, 'online')
      head ||= id
      if (intent.simulate) {
        const receipt = postLinkedPayment(db, {
          feeId: intent.feeId,
          sessionId: intent.sessionId,
          date: now.slice(0, 10),
          amountMinor: intent.amountMinor,
          reference: 'Simulated card payment ' + id,
        })
        db.prepare(
          `INSERT INTO online_requests(id,feeId,payerId,method,currency,amountMinor,reference,
          createdAt,status,resolvedAt,paymentId,note) VALUES(?,?,?,'card',?,?,?,?,'Approved',?,?,'Simulated card payment')`,
        ).run(
          id,
          intent.feeId,
          user.id,
          intent.currency,
          intent.amountMinor,
          'SIM-' + head,
          now,
          now,
          receipt.name,
        )
        db.prepare('INSERT INTO demo_checkouts VALUES(?)').run(id)
        log(db, id, 'was simulated for ' + intent.feeId + ' · ' + receipt.name)
      } else {
        // Keep the provider session and return token unique on the first allocation.
        db.prepare(
          `
          INSERT INTO online_requests(id,feeId,payerId,method,currency,amountMinor,reference,
            checkoutId,checkoutUrl,returnToken,createdAt,status)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,'Pending')
        `,
        ).run(
          id,
          intent.feeId,
          user.id,
          input.method,
          intent.currency,
          intent.amountMinor,
          intent.reference,
          id === head ? (provider?.checkoutId ?? null) : null,
          id === head ? (provider?.checkoutUrl ?? null) : null,
          id === head ? returnToken : null,
          now,
        )
        log(db, id, 'was submitted for ' + intent.feeId)
      }
      if (lines.length > 1) db.prepare('INSERT INTO checkout_allocations VALUES(?,?)').run(id, head)
    }
  })
}

function find(db, user, id) {
  const [clause, args] = scope(user)
  const row = db
    .prepare(
      `
    SELECT o.*, f.sessionId FROM online_requests o JOIN fees f ON f.id=o.feeId
    WHERE o.id=? AND ${clause} AND (? OR o.payerId=?)
  `,
    )
    .get(id, ...args, Number(user.role === 'admin'), user.id)
  if (!row) throw new RequestError('Online payment not found.', 404)
  return row
}

export async function reconcile(db, user, id, input) {
  const row = find(db, user, id)
  const card = row.method === 'card'
  if (!card && user.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (row.status !== 'Pending') {
    if (card && input.action === 'verify') return
    throw new RequestError('This payment was already reviewed.', 409)
  }
  let status,
    reference = row.reference,
    note = ''
  const group = db.prepare('SELECT checkoutRequest FROM checkout_allocations WHERE requestId=?').get(row.id)
  const lines = group
    ? db
        .prepare('SELECT requestId FROM checkout_allocations WHERE checkoutRequest=?')
        .all(group.checkoutRequest)
        .map(({ requestId }) => find(db, user, requestId))
    : [row]
  if (card) {
    const head = lines.find((line) => line.checkoutId)
    if (
      !head ||
      lines.some(
        (line) =>
          line.currency !== head.currency || line.payerId !== head.payerId || line.status !== 'Pending',
      )
    )
      throw new RequestError('Review the checkout allocations.', 409)
    const result = await checkoutResult(
      db,
      {
        ...head,
        amountMinor: lines.reduce((sum, line) => sum + line.amountMinor, 0),
      },
      input.action,
    )
    status = result.status
    reference = result.reference
  } else {
    if (!['approve', 'decline'].includes(input.action)) throw new RequestError('Choose a transfer decision.')
    status = input.action === 'approve' ? 'Approved' : 'Declined'
    note = field(input.note, 'Response', status === 'Declined', 300)
  }
  transaction(db, () => {
    const latest = find(db, user, id)
    if (latest.status !== 'Pending') return
    if (
      card &&
      status === 'Approved' &&
      (db
        .prepare("SELECT 1 FROM online_requests WHERE reference=? AND method='card' AND status='Approved'")
        .get(reference) ||
        db.prepare('SELECT 1 FROM wallet_checkouts WHERE reference=?').get(reference))
    )
      throw new RequestError('This card payment has already been posted.', 409)
    const now = new Date().toISOString()
    for (const line of lines) {
      const row = find(db, user, line.id)
      if (row.status !== 'Pending') throw new RequestError('This checkout has already changed.', 409)
      if (!card && status === 'Approved')
        checkTransferReference(db, row.feeId, row.reference, row.amountMinor, row.id)
      db.prepare(
        'UPDATE online_requests SET status=?,resolvedAt=?,reference=?,note=?,checkoutUrl=NULL WHERE id=?',
      ).run(status, now, reference, note, row.id)
      let action = 'was ' + status.toLowerCase()
      if (status === 'Approved') {
        const receipt = postLinkedPayment(db, {
          sessionId: row.sessionId,
          feeId: row.feeId,
          date: now.slice(0, 10),
          amountMinor: row.amountMinor,
          reference: (card ? 'Stripe ' : 'Transfer ') + reference,
        })
        db.prepare('UPDATE online_requests SET paymentId=? WHERE id=?').run(receipt.name, row.id)
        action += ' · ' + receipt.name + ' ' + receipt.action
      }
      log(db, row.id, action)
    }
  })
}

export async function edit(db, user, method, collection, id, input) {
  if (collection !== 'online') throw new RequestError('Unknown endpoint.', 404)
  if (user?.role === 'admin' && user.id?.startsWith('OFC-'))
    throw new RequestError('Administrator access required.', 403)
  if (method === 'POST' && !id) {
    if (input.action === 'configure') {
      if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
      return transaction(db, () => configure(db, input))
    }
    if (input.action === 'fundWallet') return wallet.initiate(db, user, input)
    if (input.action === 'submit') return initiate(db, user, input)
    return settlement.edit(db, user, input)
  }
  if (method === 'PATCH' && id?.startsWith('WCO-')) return wallet.reconcile(db, user, id, input.action)
  if (method === 'PATCH' && id) return reconcile(db, user, id, input)
  throw new RequestError('Unsupported online payment action.', 405)
}
