import * as settlement from './settlement.mjs'
import { services, schoolPath, siteId } from './school-scope.mjs'
import { settlementSchema, reservation } from './settlement-schema.mjs'
import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { edit as editFee } from './fees.mjs'
import { amount, field, RequestError } from './validation.mjs'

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

export function stripeConfig(db) {
  const code = siteId(db)
  // Only a server-configured origin may receive checkout returns.
  const key = services(db).STRIPE_SECRET_KEY || ''
  const demo = db.prepare('SELECT mode FROM school').get()?.mode === 'demo'
  if (!key.startsWith(demo ? 'sk_test_' : 'sk_live_')) return null
  try {
    const url = new URL(
      process.env.SCHOOL_URL || 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || ''),
    )
    if (url.protocol === 'https:' && !url.username && !url.password)
      return {
        key,
        origin: url.origin,
        demo,
        landing: url.origin + schoolPath(code),
        query: code ? '&' : '?',
      }
  } catch {
    // A missing or invalid school URL leaves transfers available.
  }
  return null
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
    SELECT o.id,o.feeId,o.method,o.currency,o.amountMinor,o.reference,o.createdAt,o.resolvedAt,o.note,
      o.paymentId,CASE WHEN r.status='Refunded' THEN 'Refunded' WHEN p.voided=1 THEN 'Voided' ELSE o.status END AS status,
      r.status AS refundStatus,r.reason AS refundReason,i.cycle,
      (coalesce(plan.simulated,0) OR EXISTS(SELECT 1 FROM demo_checkouts d WHERE d.requestId=o.id)) AS simulated,
      CASE WHEN p.voided=0 THEN p.amountMinor ELSE 0 END AS refundableMinor,
      CASE WHEN r.status IS NOT NULL THEN coalesce(q.amountMinor,p.amountMinor) END AS refundMinor,
      f.studentId,f.name,f.sessionId,s.name AS sessionName,
      CASE WHEN o.payerId=? AND o.status='Pending' THEN o.checkoutUrl END AS checkoutUrl,
      CASE WHEN o.payerId=? AND o.status='Pending' THEN o.returnToken END AS returnToken,
      CASE WHEN ? THEN u.name END AS payer,CASE WHEN ? THEN r.remoteId END AS refundReference
    FROM online_requests o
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
  const history = db.prepare(`
    SELECT q.requestId,q.paymentId,q.replacementId,q.completed,q.amountMinor,q.reason,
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
    db.prepare("SELECT 1 FROM online_requests WHERE status IN ('Pending','Approved')").get() ||
    db.prepare("SELECT 1 FROM installment_plans WHERE status IN ('Setup','Active','Paused')").get() ||
    (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='payroll_payouts'").get() &&
      db.prepare("SELECT 1 FROM payroll_payouts WHERE status IN ('Scheduled','Review')").get()) ||
    (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='wallet_entries'").get() &&
      db.prepare('SELECT 1 FROM wallet_entries LIMIT 1').get())
  )
}
function configure(db, input) {
  const before = settings(db)
  if (input.revision !== before.revision)
    throw new RequestError('Payment settings changed. Reload and try again.', 409)
  const { currency, card, transfer } = input
  if (typeof card !== 'boolean' || typeof transfer !== 'boolean')
    throw new RequestError('Choose the payment methods.')
  if (
    ![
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
    ].includes(currency)
  ) {
    throw new RequestError('Choose a currency for all school fees.')
  }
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
    throw new RequestError('Card simulation is only available in demo schools with Stripe Checkout off.', 409)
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

async function stripe(config, path, body) {
  const headers = { Authorization: 'Bearer ' + config.key }
  if (body) headers['Idempotency-Key'] = randomUUID()
  try {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions' + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    })
    if (response.ok) return await response.json()
  } catch {
    // Provider responses and configuration details do not belong in user errors.
  }
  throw new RequestError(
    'Stripe could not complete the request. Check the payment status before retrying.',
    502,
  )
}

function checkIntent(data, config, intent) {
  if (
    data?.mode !== 'payment' ||
    data.livemode !== !config.demo ||
    data.client_reference_id !== intent.returnToken ||
    data.amount_total !== intent.amountMinor ||
    data.currency !== intent.currency.toLowerCase() ||
    !/^cs_(?:test|live)_[a-zA-Z0-9]+$/.test(data.id) ||
    (intent.checkoutId && data.id !== intent.checkoutId)
  )
    throw new RequestError('Stripe details did not match the expected payment.', 409)
}

async function checkout(db, intent) {
  const config = stripeConfig(db)
  if (!config) throw new RequestError('Stripe Checkout is unavailable.', 409)
  const data = await stripe(
    config,
    '',
    new URLSearchParams({
      mode: 'payment',
      client_reference_id: intent.returnToken,
      'payment_method_types[0]': 'card',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': intent.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(intent.amountMinor),
      'line_items[0][price_data][product_data][name]': 'School fee ' + intent.feeId,
      success_url: config.landing + config.query + 'payment=' + intent.returnToken + '#online',
      cancel_url: config.landing + '#online',
    }),
  )
  checkIntent(data, config, intent)
  if (
    data.status !== 'open' ||
    typeof data.url !== 'string' ||
    !data.url.startsWith('https://checkout.stripe.com/')
  ) {
    throw new RequestError('Invalid Stripe checkout link.', 502)
  }
  return { checkoutId: data.id, checkoutUrl: data.url }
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
    if (
      db
        .prepare(
          "SELECT 1 FROM online_requests WHERE method='transfer' AND reference=? AND status IN ('Pending','Approved')",
        )
        .get(reference)
    ) {
      throw new RequestError('This reference has already been submitted.', 409)
    }
  }
  return { feeId, amountMinor, currency: config.currency, reference, simulate, sessionId: fee.sessionId }
}

async function initiate(db, user, input) {
  const intent = validateIntent(db, user, input)
  if (intent.simulate) {
    // Simulation has no Stripe path. Mode and configuration are checked
    // again when validating the amount and payer inside this transaction.
    return transaction(db, () => {
      validateIntent(db, user, input)
      const id = nextId(db, 'online')
      const now = new Date().toISOString()
      const receipt = editFee(db, 'POST', 'payments', null, {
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
        'SIM-' + id,
        now,
        now,
        receipt.name,
      )
      db.prepare('INSERT INTO demo_checkouts VALUES(?)').run(id)
      log(db, id, 'was simulated for ' + intent.feeId + ' · ' + receipt.name)
    })
  }
  const returnToken = input.method === 'card' ? randomUUID() : null
  const provider = returnToken ? await checkout(db, { ...intent, returnToken }) : null
  transaction(db, () => {
    // Repeat authorization and the balance check after any network round trip.
    validateIntent(db, user, input)
    const id = nextId(db, 'online')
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
      provider?.checkoutId ?? null,
      provider?.checkoutUrl ?? null,
      returnToken,
      new Date().toISOString(),
    )
    log(db, id, 'was submitted for ' + intent.feeId)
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
  if (card) {
    if (!['verify', 'expire'].includes(input.action))
      throw new RequestError('Verify this payment with Stripe.')
    const config = stripeConfig(db)
    if (!config) throw new RequestError('Stripe Checkout is unavailable.', 409)
    const path = '/' + encodeURIComponent(row.checkoutId)
    let data = await stripe(config, path)
    checkIntent(data, config, row)
    if (data.status === 'open' && input.action === 'expire') {
      data = await stripe(config, path + '/expire', new URLSearchParams())
      checkIntent(data, config, row)
    }
    if (data.status === 'expired' && data.payment_status === 'unpaid') status = 'Expired'
    else if (
      data.status === 'complete' &&
      data.payment_status === 'paid' &&
      /^pi_[a-zA-Z0-9]+$/.test(data.payment_intent)
    ) {
      status = 'Approved'
      reference = data.payment_intent
    } else throw new RequestError('Payment is unconfirmed. Complete checkout or check again later.', 409)
  } else {
    if (!['approve', 'decline'].includes(input.action)) throw new RequestError('Choose a transfer decision.')
    status = input.action === 'approve' ? 'Approved' : 'Declined'
    note = field(input.note, 'Response', status === 'Declined', 300)
  }
  transaction(db, () => {
    const latest = find(db, user, id)
    if (latest.status !== 'Pending') return
    const now = new Date().toISOString()
    db.prepare(
      'UPDATE online_requests SET status=?,resolvedAt=?,reference=?,note=?,checkoutUrl=NULL WHERE id=?',
    ).run(status, now, reference, note, row.id)
    let action = 'was ' + status.toLowerCase()
    if (status === 'Approved') {
      const receipt = editFee(db, 'POST', 'payments', null, {
        sessionId: row.sessionId,
        feeId: row.feeId,
        date: now.slice(0, 10),
        amountMinor: row.amountMinor,
        reference: (card ? 'Stripe ' : 'Transfer ') + reference,
      })
      db.prepare('UPDATE online_requests SET paymentId=? WHERE id=?').run(receipt.name, id)
      action += ' · ' + receipt.name + ' ' + receipt.action
    }
    log(db, id, action)
  })
}

export async function edit(db, user, method, collection, id, input) {
  if (collection !== 'online') throw new RequestError('Unknown endpoint.', 404)
  if (method === 'POST' && !id) {
    if (input.action === 'configure') {
      if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
      return transaction(db, () => configure(db, input))
    }
    if (input.action === 'submit') return initiate(db, user, input)
    return settlement.edit(db, user, input)
  }
  if (method === 'PATCH' && id) return reconcile(db, user, id, input)
  throw new RequestError('Unsupported online payment action.', 405)
}
