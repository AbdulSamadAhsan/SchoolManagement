import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { edit as editFee } from './fees.mjs'
import { schoolDate } from './academics.mjs'
import * as wallet from './stripe-wallet.mjs'
import * as reports from './stripe-reports.mjs'
import { reconcile as verifyWallet } from './stripe-wallet.mjs'
import { stripeVersion, stripeConfig } from './stripe-checkout.mjs'
import { balances, reconcile, settings } from './online.mjs'
import { amount, field, RequestError } from './validation.mjs'
import { schedulerEnabled, services, siteId } from './school-scope.mjs'

const today = () => new Date().toISOString().slice(0, 10)
const timestamp = () => new Date().toISOString()
const demo = (db) => db.prepare('SELECT mode FROM school').get().mode === 'demo'
const permitted = (db) => !!db.prepare('SELECT enabled FROM installment_settings WHERE id=1').get()?.enabled
const system = { role: 'admin', id: 'system' }
const requireThat = (ok, message, status = 409) => {
  if (!ok) throw new RequestError(message, status)
}
const planById = (db, id) => db.prepare('SELECT * FROM installment_plans WHERE id=?').get(id)
const webhookConfigured = (db) => /^whsec_\S+$/.test(services(db).STRIPE_WEBHOOK_SECRET || '')
export function record(db, label, detail) {
  const now = timestamp()
  db.prepare('INSERT INTO reconciliation_log(created,label,detail) VALUES (?,?,?)').run(now, label, detail)
  db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('fee',?,?,?)").run(label, detail, now)
}
export function configure(db, input) {
  const enabled = input.installments ?? permitted(db)
  requireThat(typeof enabled === 'boolean', 'Choose whether to offer installment payments.', 400)
  const blocked = db
    .prepare(
      "SELECT 1 FROM installment_plans WHERE status IN ('Setup','Active','Paused') AND (?=0 OR (?=0 AND simulated=0))",
    )
    .get(+enabled, +input.card)
  if (blocked)
    throw new RequestError('Cancel open installment plans before switching off their payment method.', 409)
  if (enabled && !demo(db))
    requireThat(
      input.card && stripeConfig(db) && schedulerEnabled(db),
      'Enable Stripe Checkout and the daily scheduler before offering live installments.',
    )
  db.prepare('INSERT OR REPLACE INTO installment_settings VALUES (1,?)').run(+enabled)
}
function installment(row) {
  const regular = Math.floor(row.totalMinor / row.cycles)
  return row.completed + 1 === row.cycles ? row.totalMinor - row.completed * regular : regular
}
function nextMonth(starts, months) {
  const d = new Date(starts + 'T00:00:00Z')
  const limit = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0))
  limit.setUTCDate(Math.min(d.getUTCDate(), limit.getUTCDate()))
  return limit.toISOString().slice(0, 10)
}
export function read(db, user) {
  if (!['admin', 'parent'].includes(user.role) || user.id?.startsWith('OFC-')) return {}
  const admin = user.role === 'admin'
  const plans = db
    .prepare(
      `SELECT p.id,p.feeId,p.currency,p.totalMinor,p.starts,p.cycles,p.completed,p.due,p.status,p.note,p.simulated,r.failures,r.nextAttempt,
      f.name,f.studentId,f.sessionId,s.name sessionName,CASE WHEN p.payerId=? THEN p.setupUrl END setupUrl
    FROM installment_plans p LEFT JOIN installment_retries r ON r.planId=p.id JOIN fees f ON f.id=p.feeId JOIN academic_sessions s ON s.id=f.sessionId
    WHERE ? OR (p.payerId=? AND f.studentId IN (SELECT studentId FROM parent_students WHERE parentId=?))
    ORDER BY p.status IN ('Setup','Active','Paused') DESC,p.rowid DESC`,
    )
    .all(user.id, +admin, user.id, user.id)
  return {
    installments: permitted(db),
    settlement: {
      today: today(),
      plans: plans.map((p) => ({ ...p, amountMinor: installment(p) })),
      ...(admin && {
        reports: reports.read(db),
        webhook: !!(stripeConfig(db) && webhookConfigured(db)),
        scheduled: schedulerEnabled(db),
        history: db.prepare('SELECT * FROM reconciliation_log ORDER BY id DESC LIMIT 40').all(),
      }),
    },
  }
}
// Stripe creation and confirmation are separate requests. The ID of the
// unconfirmed intent must have committed before a scheduler can confirm it.
// Merely creating an abandoned setup, customer or intent cannot debit a card.
export async function stripe(db, path, params, key) {
  const cfg = stripeConfig(db)
  requireThat(cfg, 'Stripe is unavailable. Check payment configuration.')
  const headers = {
    'Stripe-Version': stripeVersion,
    Authorization: 'Bearer ' + cfg.key,
  }
  if (params) headers['Idempotency-Key'] = key
  try {
    const res = await fetch('https://api.stripe.com/v1/' + path, {
      method: params ? 'POST' : 'GET',
      headers,
      body: params ? new URLSearchParams(params) : undefined,
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    })
    if (res.ok) return await res.json()
    if (res.status === 402 && path.endsWith('/confirm')) {
      const response = await res.json()
      if (response.error?.payment_intent) return response.error.payment_intent
    }
  } catch {
    // Provider response bodies and device credentials are private.
  }
  throw new RequestError('Could not confirm the provider status. Check again before retrying.', 502)
}
function linked(db, parentId, feeId) {
  return db
    .prepare(
      `SELECT f.id,f.sessionId FROM fees f JOIN parent_students p ON p.studentId=f.studentId
    JOIN users s ON s.id=f.studentId WHERE p.parentId=? AND f.id=? AND s.classId IS NOT NULL AND
    NOT EXISTS (SELECT 1 FROM inactive_students WHERE studentId=f.studentId)`,
    )
    .get(parentId, feeId)
}
function terms(db, user, input) {
  requireThat(user.role === 'parent', 'A parent must authorize the plan.', 403)
  const config = settings(db)
  requireThat(
    permitted(db) && config.currency && config.revision === input.revision,
    'Check current installment settings.',
  )
  requireThat(input.consent === true, 'Confirm the scheduled payments.', 400)
  const feeId = field(input.feeId, 'Fee ID', true)
  const [fee] = balances(db, user, feeId)
  requireThat(fee && linked(db, user.id, feeId), 'Choose an outstanding fee for an enrolled child.', 404)
  requireThat(
    !fee.pending && fee.balanceMinor === input.totalMinor,
    'A payment is pending or the outstanding balance changed.',
  )
  const starts = schoolDate(input.starts, 'First payment')
  const { cycles } = input
  requireThat(
    Number.isInteger(cycles) && cycles >= 2 && cycles <= 12 && fee.balanceMinor >= cycles,
    'Choose 2 to 12 installments of at least 0.01.',
    400,
  )
  requireThat(
    starts >= today() && starts <= nextMonth(today(), 12),
    'Choose a first payment within the next year.',
    400,
  )
  if (!demo(db)) requireThat(config.card && schedulerEnabled(db), 'Automatic card payments are unavailable.')
  return {
    feeId,
    cycles,
    starts,
    totalMinor: fee.balanceMinor,
    currency: config.currency,
    payerId: user.id,
  }
}
async function enroll(db, user, input) {
  const plan = terms(db, user, input)
  const id = randomUUID(),
    simulated = demo(db) && !settings(db).card
  let customer = null,
    checkout = null
  if (!simulated) {
    const cfg = stripeConfig(db)
    const result = await stripe(db, 'customers', { 'metadata[classwell_plan]': id }, id + '-customer')
    requireThat(
      /^cus_[a-zA-Z0-9]+$/.test(result?.id) && result.livemode === !cfg.demo,
      'Invalid customer from provider.',
    )
    customer = result.id
    checkout = await stripe(
      db,
      'checkout/sessions',
      {
        mode: 'setup',
        client_reference_id: id,
        customer,
        'payment_method_types[0]': 'card',
        'setup_intent_data[metadata][classwell_plan]': id,
        success_url: cfg.landing + cfg.query + 'setup=' + id + '#online',
        cancel_url: cfg.landing + '#online',
      },
      id + '-checkout',
    )
    requireThat(
      checkout.mode === 'setup' &&
        checkout.status === 'open' &&
        checkout.livemode === !cfg.demo &&
        checkout.customer === customer &&
        checkout.client_reference_id === id &&
        /^cs_(test|live)_[a-zA-Z0-9]+$/.test(checkout.id) &&
        typeof checkout.url === 'string' &&
        checkout.url.startsWith('https://checkout.stripe.com/'),
      'Invalid setup link.',
    )
  }
  transaction(db, () => {
    terms(db, user, input)
    db.prepare(
      `INSERT INTO installment_plans(id,feeId,payerId,currency,totalMinor,cycles,starts,due,created,status,simulated,customer,checkoutId,setupUrl)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      plan.feeId,
      user.id,
      plan.currency,
      plan.totalMinor,
      plan.cycles,
      plan.starts,
      plan.starts,
      timestamp(),
      simulated ? 'Active' : 'Setup',
      +simulated,
      customer,
      checkout?.id ?? null,
      checkout?.url ?? null,
    )
    if (!simulated && input.retry === true)
      db.prepare('INSERT INTO installment_retries(planId) VALUES(?)').run(id)
    record(
      db,
      plan.feeId,
      'Installment authorization by ' +
        user.id +
        ' · ' +
        plan.cycles +
        ' monthly payments' +
        (simulated
          ? ' · simulation'
          : input.retry === true
            ? ' · retries authorized after 2 and 5 days'
            : ' · awaiting setup'),
    )
  })
}
function validateIntent(db, plan, pi) {
  requireThat(
    pi &&
      pi.livemode === !demo(db) &&
      /^pi_[A-Za-z0-9]+$/.test(pi.id) &&
      (!plan.intent || pi.id === plan.intent) &&
      pi.customer === plan.customer &&
      pi.amount === installment(plan) &&
      pi.currency === plan.currency.toLowerCase() &&
      pi.metadata?.classwell_plan === plan.id &&
      pi.metadata.cycle === String(plan.completed + 1),
    'The provider returned an unexpected installment.',
  )
}
async function prepareIntent(db, plan) {
  const pi = await stripe(
    db,
    'payment_intents',
    {
      amount: String(installment(plan)),
      currency: plan.currency.toLowerCase(),
      customer: plan.customer,
      payment_method: plan.method,
      'payment_method_types[0]': 'card',
      'metadata[classwell_plan]': plan.id,
      'metadata[cycle]': String(plan.completed + 1),
    },
    plan.id + '-prepare-' + plan.completed,
  )
  validateIntent(db, plan, pi)
  requireThat(
    pi.status === 'requires_confirmation' && pi.payment_method === plan.method,
    'Card setup needs review.',
  )
  return pi.id
}
async function activate(db, plan) {
  if (plan.status !== 'Setup') return
  if (!linked(db, plan.payerId, plan.feeId)) return endPlan(db, plan, 'Family link or enrollment ended')
  const check = await stripe(db, 'checkout/sessions/' + plan.checkoutId + '?expand[]=setup_intent')
  requireThat(
    check.id === plan.checkoutId &&
      check.mode === 'setup' &&
      check.livemode === !demo(db) &&
      check.customer === plan.customer &&
      check.client_reference_id === plan.id,
    'Invalid setup response.',
  )
  if (check.status === 'expired') return endPlan(db, plan, 'Checkout expired')
  const authorization = check.setup_intent
  requireThat(
    check.status === 'complete' &&
      authorization?.status === 'succeeded' &&
      authorization.customer === plan.customer &&
      authorization.usage === 'off_session' &&
      authorization.metadata?.classwell_plan === plan.id &&
      /^pm_[A-Za-z0-9]+$/.test(authorization.payment_method),
    'Card setup is incomplete. Finish authorization with Stripe.',
  )
  const intent = await prepareIntent(db, {
    ...plan,
    method: authorization.payment_method,
  })
  transaction(db, () => {
    const latest = planById(db, plan.id)
    if (latest?.status !== 'Setup') return
    requireThat(linked(db, plan.payerId, plan.feeId), 'The child is no longer linked or enrolled.')
    db.prepare("UPDATE installment_plans SET status='Active',method=?,intent=?,setupUrl=NULL WHERE id=?").run(
      authorization.payment_method,
      intent,
      plan.id,
    )
    record(db, plan.feeId, 'Stripe card setup completed for monthly installments')
  })
}
function endPlan(db, plan, note) {
  transaction(db, () => {
    const changed = db
      .prepare(
        `UPDATE installment_plans SET status='Cancelled',intent=NULL,method=NULL,setupUrl=NULL,note=?
      WHERE id=? AND status=? AND intent IS ? AND completed=?`,
      )
      .run(note, plan.id, plan.status, plan.intent, plan.completed)
    requireThat(changed.changes === 1, 'The plan changed. Reload and try again.')
    db.prepare('UPDATE installment_retries SET nextAttempt=NULL WHERE planId=?').run(plan.id)
    record(db, plan.feeId, 'Installment plan cancelled · ' + note)
  })
}
async function cancel(db, plan, note) {
  requireThat(['Active', 'Setup', 'Paused'].includes(plan.status), 'The plan is already closed.')
  // Cancel the provider intent before releasing the local fee lock. An intent
  // that raced to success must be reconciled first; it cannot be charged again.
  if (plan.intent) {
    let pi = await stripe(db, 'payment_intents/' + plan.intent)
    validateIntent(db, plan, pi)
    if (pi.status === 'succeeded') {
      await collect(db, plan, today(), true)
      return cancelRemaining(db, plan.id, note)
    }
    if (pi.status !== 'canceled') {
      pi = await stripe(
        db,
        'payment_intents/' + plan.intent + '/cancel',
        {},
        plan.id + '-cancel-' + plan.completed,
      )
      validateIntent(db, plan, pi)
      requireThat(pi.status === 'canceled', 'The charge is processing. Reconcile before cancellation.')
    }
  }
  return endPlan(db, plan, note)
}
function cancelRemaining(db, id, note) {
  const latest = planById(db, id)
  if (!['Completed', 'Cancelled'].includes(latest.status)) return cancel(db, latest, note)
}
function postReceipt(db, plan, amountMinor, reference, day) {
  transaction(db, () => {
    const latest = planById(db, plan.id)
    if (
      !['Active', 'Paused'].includes(latest.status) ||
      latest.completed !== plan.completed ||
      latest.intent !== plan.intent
    )
      return
    const [fee] = balances(db, system, plan.feeId)
    requireThat(
      fee &&
        fee.balanceMinor === plan.totalMinor - plan.completed * Math.floor(plan.totalMinor / plan.cycles) &&
        fee.balanceMinor >= amountMinor,
      'The balance changed. Review before posting.',
    )
    // Release our own reservation inside this transaction, then use the same
    // guarded receipt writer as other payments. Any failure rolls back both.
    const count = plan.completed + 1,
      finished = count === plan.cycles
    db.prepare(
      "UPDATE installment_plans SET status='Completed',intent=NULL,completed=?,note='' WHERE id=?",
    ).run(count, plan.id)
    db.prepare(
      'UPDATE installment_retries SET failures=0,failedCharge=NULL,nextAttempt=NULL WHERE planId=?',
    ).run(plan.id)
    const receipt = editFee(db, 'POST', 'payments', null, {
      feeId: plan.feeId,
      sessionId: fee.sessionId,
      amountMinor,
      date: day,
      reference: (plan.simulated ? 'Simulated installment ' : 'Stripe ') + reference,
    })
    const id = nextId(db, 'online'),
      now = timestamp()
    db.prepare(
      `INSERT INTO online_requests(id,feeId,payerId,method,currency,amountMinor,reference,createdAt,status,resolvedAt,paymentId,note)
      VALUES (?,?,?,'card',?,?,?,?,'Approved',?,?,?)`,
    ).run(
      id,
      plan.feeId,
      plan.payerId,
      plan.currency,
      amountMinor,
      reference,
      now,
      now,
      receipt.name,
      'Installment ' + count + ' of ' + plan.cycles + (plan.simulated ? ' · simulation' : ''),
    )
    db.prepare('INSERT INTO installments VALUES(?,?,?)').run(id, plan.id, count)
    if (!finished)
      db.prepare("UPDATE installment_plans SET status='Active',due=? WHERE id=?").run(
        nextMonth(plan.starts, count),
        plan.id,
      )
    else db.prepare('UPDATE installment_plans SET method=NULL WHERE id=?').run(plan.id)
    record(
      db,
      id,
      'Installment ' +
        count +
        ' posted to ' +
        plan.feeId +
        ' · ' +
        receipt.name +
        (plan.simulated ? ' · simulation' : ''),
    )
  })
}
const retryFor = (db, plan) => db.prepare('SELECT * FROM installment_retries WHERE planId=?').get(plan.id)
const failureCharge = (pi) => pi.last_payment_error?.charge || pi.latest_charge
// Recheck the provider's decline and card on each attempt, including after
// a delayed callback. A change requiring authentication must pause billing.
function retryable(pi, plan) {
  const error = pi.last_payment_error
  return (
    pi.status === 'requires_payment_method' &&
    [
      'insufficient_funds',
      'issuer_not_available',
      'processing_error',
      'try_again_later',
      'reenter_transaction',
    ].includes(error?.decline_code || error?.code) &&
    !['do_not_try_again', 'confirm_card_data'].includes(error?.advice_code) &&
    /^ch_[a-zA-Z0-9]+$/.test(failureCharge(pi)) &&
    (!error?.payment_method || (error.payment_method.id || error.payment_method) === plan.method)
  )
}
function decline(db, plan, pi, day) {
  transaction(db, () => {
    const current = planById(db, plan.id)
    if (current.status !== 'Active' || current.intent !== plan.intent) return
    const state = retryFor(db, plan)
    const charge = failureCharge(pi)
    if (state?.failedCharge && state.failedCharge === charge && retryable(pi, plan)) return
    const delay = [2, 5][state?.failures]
    const allowed = delay && retryable(pi, plan)
    const next = allowed
      ? new Date(Date.parse(day + 'T00:00:00Z') + delay * 86400000).toISOString().slice(0, 10)
      : null
    const note = next
      ? 'Temporary decline. Retry ' + (state.failures + 1) + ' of 2 scheduled for ' + next + ' (UTC).'
      : 'Card needs attention. Cancel the plan and authorize a new card.'
    db.prepare(
      'UPDATE installment_retries SET failures=failures+1,failedCharge=?,nextAttempt=? WHERE planId=?',
    ).run(typeof charge === 'string' ? charge : null, next, plan.id)
    db.prepare('UPDATE installment_plans SET status=?,note=? WHERE id=?').run(
      next ? 'Active' : 'Paused',
      note,
      plan.id,
    )
    record(db, plan.feeId, next ? note : 'Automatic payments paused · card requires attention')
  })
}
async function collect(db, plan, day, onlyVerify = false) {
  if (plan.status !== 'Active' && !(plan.status === 'Paused' && onlyVerify)) return
  const eligible = linked(db, plan.payerId, plan.feeId)
  if (!eligible && !onlyVerify) return cancel(db, plan, 'Family link or enrollment ended')
  const amount = installment(plan)
  if (plan.simulated) {
    requireThat(demo(db), 'Simulated installments are only available at sample schools.')
    if (!onlyVerify && day >= plan.due)
      postReceipt(db, plan, amount, 'SIM-' + plan.id.slice(0, 8) + '-' + (plan.completed + 1), day)
    return
  }
  if (!plan.intent) {
    if (onlyVerify) return
    const intent = await prepareIntent(db, plan)
    db.prepare(
      "UPDATE installment_plans SET intent=? WHERE id=? AND completed=? AND status='Active' AND intent IS NULL",
    ).run(intent, plan.id, plan.completed)
    return
  }
  if (day < plan.due && !onlyVerify) return
  let pi = await stripe(db, 'payment_intents/' + plan.intent)
  validateIntent(db, plan, pi)
  const retry = retryFor(db, plan)
  const repeat =
    retryable(pi, plan) &&
    retry?.nextAttempt &&
    retry.nextAttempt <= day &&
    failureCharge(pi) === retry.failedCharge
  if (!onlyVerify && ((pi.status === 'requires_confirmation' && !retry?.nextAttempt) || repeat)) {
    const current = planById(db, plan.id)
    const [fee] = balances(db, system, plan.feeId)
    requireThat(
      current.status === 'Active' &&
        plan.intent === current.intent &&
        linked(db, plan.payerId, plan.feeId) &&
        settings(db).card &&
        permitted(db) &&
        fee?.balanceMinor === plan.totalMinor - plan.completed * Math.floor(plan.totalMinor / plan.cycles) &&
        (repeat
          ? !pi.payment_method || pi.payment_method === plan.method
          : pi.payment_method === plan.method),
      'Payment conditions changed. Review before charging.',
    )
    pi = await stripe(
      db,
      'payment_intents/' + plan.intent + '/confirm',
      { off_session: 'true', ...(repeat && { payment_method: plan.method }) },
      plan.id + '-confirm-' + plan.completed + (repeat ? '-retry-' + retry.failures : ''),
    )
    validateIntent(db, plan, pi)
  }
  if (pi.status === 'succeeded') {
    requireThat(
      pi.amount_received === amount && pi.payment_method === plan.method,
      'Installment amount or card mismatch.',
    )
    postReceipt(db, plan, amount, pi.id, day)
  } else if (pi.status === 'canceled') endPlan(db, plan, 'Provider cancelled the payment')
  else if (['requires_action', 'requires_payment_method'].includes(pi.status)) {
    decline(db, plan, pi, day)
  }
}
function refundable(db, requestId) {
  return db
    .prepare(
      `SELECT o.*,f.sessionId,(coalesce(plan.simulated,0) OR EXISTS(SELECT 1 FROM demo_checkouts d WHERE d.requestId=o.id)) simulated,
      p.amountMinor receiptMinor,p.date receiptDate,
      r.status refundStatus,r.remoteId,r.created refundCreated,
      EXISTS(SELECT 1 FROM checkout_allocations WHERE requestId=o.id) grouped,q.refundKey,coalesce(q.amountMinor,p.amountMinor) refundMinor
    FROM online_requests o JOIN payments p ON p.id=o.paymentId AND p.voided=0 JOIN fees f ON f.id=o.feeId
    LEFT JOIN installments i ON i.requestId=o.id LEFT JOIN installment_plans plan ON plan.id=i.planId
    LEFT JOIN online_refunds r ON r.requestId=o.id
    LEFT JOIN partial_refunds q ON q.paymentId=p.id WHERE o.id=? AND o.status='Approved'`,
    )
    .get(requestId)
}
function completeRefund(db, row, remoteId) {
  const now = timestamp()
  const changed = db
    .prepare(
      "UPDATE online_refunds SET status='Refunded',updated=?,remoteId=? WHERE requestId=? AND status='Pending'",
    )
    .run(now, remoteId, row.id)
  if (!changed.changes) return
  editFee(db, 'PATCH', 'payments', row.paymentId, {
    sessionId: row.sessionId,
    voided: true,
  })
  const loss = remoteId.startsWith('Chargeback ')
  const refunded = row.currency + ' ' + (row.refundMinor / 100).toFixed(2)
  if (!row.refundKey) {
    record(
      db,
      row.id,
      (loss ? 'Chargeback posted · ' : 'Refund confirmed · ') +
        refunded +
        ' · receipt ' +
        row.paymentId +
        ' reversed',
    )
    return
  }
  // Preserve the original receipt and its payment date. The replacement is
  // the only live receipt for this checkout in fees, carry-forward and income.
  const replacement = editFee(db, 'POST', 'payments', null, {
    feeId: row.feeId,
    sessionId: row.sessionId,
    date: row.receiptDate,
    amountMinor: row.receiptMinor - row.refundMinor,
    reference:
      'Replaces ' + row.paymentId + (loss ? ' after chargeback of ' : ' after refund of ') + refunded,
  })
  db.prepare('UPDATE partial_refunds SET replacementId=?,remoteId=?,completed=? WHERE paymentId=?').run(
    replacement.name,
    remoteId,
    now,
    row.paymentId,
  )
  db.prepare('UPDATE online_requests SET paymentId=? WHERE id=?').run(replacement.name, row.id)
  db.prepare('DELETE FROM online_refunds WHERE requestId=?').run(row.id)
  record(
    db,
    row.id,
    (loss ? 'Partial chargeback posted · ' : 'Partial refund confirmed · ') +
      refunded +
      ' · ' +
      row.paymentId +
      ' replaced by ' +
      replacement.name,
  )
}
// A final lost dispute returns funds through the card network. Reuse the
// audited receipt reversal path, never submit a second refund to Stripe.
export function reverseChargeback(db, user, dispute, line) {
  const row = refundable(db, line.id)
  requireThat(
    row &&
      !row.refundStatus &&
      row.reference === dispute.paymentIntent &&
      row.paymentId === line.paymentId &&
      line.amountMinor <= row.receiptMinor,
    'Review the current receipts before posting the chargeback.',
  )
  requireThat(
    !db.prepare("SELECT 1 FROM online_requests WHERE feeId=? AND status='Pending'").get(row.feeId),
    'Finish the pending checkout before posting a chargeback.',
  )
  const now = timestamp()
  const reason = 'Card chargeback'
  if (line.amountMinor < row.receiptMinor)
    db.prepare(
      `INSERT INTO partial_refunds(paymentId,requestId,refundKey,amountMinor,actorId,reason,created) VALUES(?,?,?,?,?,?,?)`,
    ).run(row.paymentId, row.id, randomUUID(), line.amountMinor, user.id, reason, now)
  db.prepare(
    "INSERT INTO online_refunds(requestId,status,reason,created,actorId,updated) VALUES(?,'Pending',?,?,?,?)",
  ).run(row.id, reason, now, user.id, now)
  completeRefund(db, refundable(db, row.id), 'Chargeback ' + dispute.id + ' ' + row.id)
}
function refund(db, user, input) {
  const reason = field(input.reason, 'Refund reason', true, 240)
  const requestId = field(input.requestId, 'Request ID', true)
  requireThat(input.confirm === true, 'Confirm the refund.', 400)
  transaction(db, () => {
    const row = refundable(db, requestId)
    requireThat(
      row && !row.refundStatus && row.receiptMinor === input.amountMinor && row.paymentId === input.paymentId,
      'Payment changed or refund already requested.',
    )
    // Legacy clients request the entire payment. A new receipt ID after
    // each partial refund also makes resubmitted approvals stale.
    const refundMinor = input.refundMinor === undefined ? row.receiptMinor : amount(input.refundMinor)
    requireThat(refundMinor <= row.receiptMinor, 'The refund exceeds the remaining payment.', 400)
    requireThat(
      !db
        .prepare("SELECT 1 FROM installment_plans WHERE feeId=? AND status IN ('Setup','Active','Paused')")
        .get(row.feeId),
      'Cancel this fee’s active installment plan before issuing a refund.',
    )
    requireThat(
      !db.prepare("SELECT 1 FROM online_requests WHERE feeId=? AND status='Pending'").get(row.feeId) &&
        !db
          .prepare(
            "SELECT 1 FROM online_requests o JOIN online_refunds r ON o.id=r.requestId WHERE feeId=? AND r.status='Pending'",
          )
          .get(row.feeId),
      'Finish the pending payment or refund first.',
    )
    const bank = row.method === 'transfer'
    if (!bank)
      requireThat(
        !db
          .prepare(
            "SELECT 1 FROM stripe_disputes WHERE paymentIntent=? AND status NOT IN ('won','warning_closed','prevented')",
          )
          .get(row.reference),
        'Review the card dispute before refunding.',
      )
    if (row.simulated) requireThat(demo(db), 'Simulated refunds are only available in sample schools.')
    if (!bank && !row.simulated)
      requireThat(stripeConfig(db) && /^pi_[a-zA-Z0-9]+$/.test(row.reference), 'Stripe refund unavailable.')
    const external = bank ? field(input.bankReference, 'Bank refund reference', true, 80) : null
    if (bank)
      requireThat(
        !db.prepare('SELECT 1 FROM online_refunds WHERE remoteId=? COLLATE NOCASE').get('Bank ' + external) &&
          !db
            .prepare('SELECT 1 FROM partial_refunds WHERE remoteId=? COLLATE NOCASE')
            .get('Bank ' + external),
        'Refund reference already used.',
      )
    const now = timestamp()
    if (refundMinor < row.receiptMinor) {
      db.prepare(
        `INSERT INTO partial_refunds(paymentId,requestId,refundKey,amountMinor,actorId,reason,created)
          VALUES(?,?,?,?,?,?,?)`,
      ).run(row.paymentId, row.id, randomUUID(), refundMinor, user.id, reason, now)
    }
    db.prepare(
      "INSERT INTO online_refunds(requestId,status,reason,created,actorId,updated) VALUES(?,'Pending',?,?,?,?)",
    ).run(row.id, reason, now, user.id, now)
    record(
      db,
      row.id,
      'Refund of ' + row.currency + ' ' + (refundMinor / 100).toFixed(2) + ' requested by ' + user.id,
    )
    if (bank || row.simulated)
      completeRefund(
        db,
        refundable(db, row.id),
        bank ? 'Bank ' + external : 'Simulation ' + row.id + ' ' + row.paymentId,
      )
  })
}
const refundId = /^re_[A-Za-z0-9]+$/
async function processRefund(db, requestId, eventRefund = null) {
  const row = refundable(db, requestId)
  if (row?.refundStatus !== 'Pending') return false
  requireThat(
    row.method === 'card' && !row.simulated && /^pi_[A-Za-z0-9]+$/.test(row.reference),
    'Check the payment before refunding.',
  )
  // Each partial refund has its own durable key. Full refunds, including
  // requests pending before the upgrade, keep their existing Stripe key.
  const matches = (r) =>
    r?.metadata?.classwell_request === row.id && (r.metadata.classwell_refund ?? null) === row.refundKey
  // A signed event can arrive before the submission response is saved.
  // Only use its ID for a GET, and ignore events for an earlier partial refund.
  if (eventRefund && (row.remoteId ? row.remoteId !== eventRefund.id : !matches(eventRefund))) return false
  const expectedId = row.remoteId ?? eventRefund?.id
  async function lookup() {
    const prior = await stripe(db, 'refunds?payment_intent=' + row.reference + '&limit=100')
    const match = prior?.data?.find(matches)
    requireThat(
      match || (Array.isArray(prior?.data) && prior.has_more === false),
      'Review the provider refund history before retrying.',
    )
    return match
  }
  let ref
  if (expectedId) ref = await stripe(db, 'refunds/' + expectedId)
  // Don't blindly repeat a partial refund after Stripe may have evicted
  // its idempotency key. Older attempts must first check provider history.
  else if ((row.refundKey || row.grouped) && Date.now() - Date.parse(row.refundCreated) >= 20 * 3600000)
    ref = await lookup()
  if (
    !expectedId &&
    !ref &&
    db
      .prepare(
        "SELECT 1 FROM stripe_disputes WHERE paymentIntent=? AND status NOT IN ('won','warning_closed','prevented')",
      )
      .get(row.reference)
  ) {
    ref = await lookup()
    requireThat(ref, 'Check the disputed charge with Stripe before submitting a refund.')
  }
  if (!expectedId && !ref) {
    try {
      ref = await stripe(
        db,
        'refunds',
        {
          payment_intent: row.reference,
          amount: String(row.refundMinor),
          'metadata[classwell_request]': row.id,
          ...(row.refundKey && { 'metadata[classwell_refund]': row.refundKey }),
        },
        'classwell-refund-' + (row.refundKey || (row.grouped ? row.reference + '-' + row.id : row.reference)),
      )
    } catch (error) {
      // A prior attempt may have completed even when its response was lost.
      // Recover the exact request after Stripe's idempotency window expires.
      ref = await lookup()
      if (!ref) throw error
    }
  }
  requireThat(
    refundId.test(ref?.id) &&
      (!expectedId || expectedId === ref.id) &&
      ref.payment_intent === row.reference &&
      matches(ref) &&
      ref.amount === row.refundMinor &&
      ref.currency === row.currency.toLowerCase(),
    'The refund does not match this receipt.',
  )
  transaction(db, () => {
    // A manual verification, webhook and scheduler can overlap. A delayed
    // result must never settle a subsequent request against a new receipt.
    const current = refundable(db, row.id)
    if (
      current?.refundStatus !== 'Pending' ||
      current.paymentId !== row.paymentId ||
      current.refundKey !== row.refundKey
    )
      return
    requireThat(!current.remoteId || current.remoteId === ref.id, 'The refund provider ID changed.')
    if (ref.status === 'succeeded') completeRefund(db, row, ref.id)
    else {
      const failed = ['failed', 'canceled'].includes(ref.status)
      const changed = db
        .prepare(
          "UPDATE online_refunds SET status=?,remoteId=?,updated=? WHERE requestId=? AND status='Pending' AND (remoteId IS NULL OR ?)",
        )
        .run(failed ? 'Failed' : 'Pending', ref.id, timestamp(), row.id, +failed)
      if (changed.changes)
        record(db, row.id, failed ? 'Stripe refund failed · verify with provider' : 'Stripe refund pending')
    }
  })
  return true
}

async function verifyCheckout(db, id) {
  await reconcile(db, system, id, { action: 'verify' })
  const row = db.prepare('SELECT status,paymentId FROM online_requests WHERE id=?').get(id)
  record(db, id, 'Stripe reconciliation · ' + row.status + (row.paymentId ? ' · ' + row.paymentId : ''))
}

// The same bounded sweep is callable by a daily job or the administrator.
// Only committed authorizations participate. One failure cannot roll back
// a different family's confirmed payment.
export async function runDue(db) {
  const day = today(),
    jobs = []
  for (const plan of db
    .prepare(
      "SELECT * FROM installment_plans WHERE status='Setup' OR (status='Active' AND (coalesce((SELECT nextAttempt FROM installment_retries WHERE planId=installment_plans.id),due)<=? OR (simulated=0 AND intent IS NULL))) ORDER BY due",
    )
    .all(day)) {
    jobs.push([plan.feeId, () => (plan.status === 'Setup' ? activate(db, plan) : collect(db, plan, day))])
  }
  for (const row of db.prepare("SELECT refundKey FROM wallet_refunds WHERE status='Pending'").all())
    jobs.push(['Wallet refund', () => wallet.processRefund(db, row.refundKey)])
  for (const row of db.prepare("SELECT requestId FROM online_refunds WHERE status='Pending'").all())
    jobs.push([row.requestId, () => processRefund(db, row.requestId)])
  for (const row of db
    .prepare(
      "SELECT id FROM online_requests WHERE method='card' AND status='Pending' AND checkoutId IS NOT NULL ORDER BY createdAt",
    )
    .all())
    jobs.push([row.id, () => verifyCheckout(db, row.id)])
  for (const row of db
    .prepare("SELECT id FROM wallet_checkouts WHERE status='Pending' ORDER BY createdAt")
    .all())
    jobs.push([row.id, () => verifyWallet(db, system, row.id, 'verify')])
  let checked = 0,
    attention = 0
  // Rotate large queues across runs to keep unresolved checkouts from
  // starving the rest. Provider-dependent calls are bounded in each batch.
  const cursor = db.prepare("SELECT COUNT(*) n FROM reconciliation_log WHERE label='Reconciliation'").get().n
  const offset = jobs.length ? (cursor * 15) % jobs.length : 0
  const selected = [...jobs.slice(offset), ...jobs.slice(0, offset)].slice(0, 15)
  for (let i = 0; i < selected.length; i += 5) {
    await Promise.all(
      selected.slice(i, i + 5).map(async ([label, run]) => {
        try {
          await run()
          checked++
        } catch (error) {
          attention++
          record(
            db,
            label,
            error instanceof RequestError ? error.message : 'Check the transaction or payment provider.',
          )
        }
      }),
    )
  }
  if (jobs.length)
    record(
      db,
      'Reconciliation',
      checked + ' checked · ' + attention + ' need review · ' + (jobs.length - selected.length) + ' waiting',
    )
  return { checked, attention, waiting: jobs.length - selected.length }
}

export async function edit(db, user, input) {
  requireThat(
    (user.role === 'admin' && !user.id?.startsWith('OFC-')) || user.role === 'parent',
    'Access denied.',
    403,
  )
  const admin = user.role === 'admin'
  if (input.action === 'enroll') return enroll(db, user, input)
  if (['cancelPlan', 'activatePlan'].includes(input.action)) {
    const id = field(input.planId, 'Plan', true)
    const plan = planById(db, id)
    requireThat(plan && (admin || plan.payerId === user.id), 'Installment plan not found.', 404)
    if (input.action === 'activatePlan') return activate(db, plan)
    requireThat(input.completed === plan.completed, 'An installment was processed. Review the updated plan.')
    return cancel(db, plan, 'Stopped by ' + user.id)
  }
  requireThat(admin, 'Administrator access required.', 403)
  if (input.action === 'syncEvents') {
    requireThat(input.confirm === true, 'Confirm the Stripe event update.', 400)
    return syncEvents(db)
  }
  if (['syncFees', 'syncStripeRecord', 'matchPayout', 'postChargeback'].includes(input.action))
    return reports.edit(db, user, input)
  if (input.action === 'refundWallet') return wallet.refund(db, user, input)
  if (input.action === 'submitWalletRefund')
    return wallet.processRefund(db, field(input.refundKey, 'Refund', true))
  if (input.action === 'refund') return refund(db, user, input)
  if (input.action === 'submitRefund') return processRefund(db, field(input.requestId, 'Request', true))
  if (input.action === 'reconcile') {
    const totals = await runDue(db)
    if (totals.checked + totals.attention + totals.waiting === 0)
      record(db, 'Reconciliation', 'No due installments, pending refunds or card checkouts')
    return
  }
  throw new RequestError('Unknown payment action.', 405)
}

async function rawBytes(req) {
  const limit = 512 * 1024
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody
  if (req.readable && req[Symbol.asyncIterator]) {
    const buffers = []
    let size = 0
    for await (const chunk of req) {
      const buffer = Buffer.from(chunk)
      size += buffer.length
      requireThat(size <= limit, 'Event too large.', 413)
      buffers.push(buffer)
    }
    return Buffer.concat(buffers)
  }
  if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) return Buffer.from(req.body)
  throw new RequestError('Raw request body required.', 400)
}
async function signedEvent(db, req) {
  const cfg = stripeConfig(db)
  requireThat(cfg && webhookConfigured(db), 'Stripe webhooks unavailable.', 403)
  const sig = req.headers?.['stripe-signature']
  requireThat(typeof sig === 'string' && sig.length <= 4096, 'Missing signature.', 400)
  const values = sig.split(',').map((s) => s.trim())
  const ts = values.find((v) => /^t=\d{1,12}$/.test(v))?.slice(2)
  requireThat(ts && Math.abs(Date.now() / 1000 - Number(ts)) <= 300, 'Expired signature.', 400)
  const raw = await rawBytes(req)
  requireThat(raw.length <= 512 * 1024, 'Event too large.', 413)
  const expected = createHmac('sha256', services(db).STRIPE_WEBHOOK_SECRET)
    .update(ts + '.')
    .update(raw)
    .digest()
  requireThat(
    values.some(
      (v) => /^v1=[a-f\d]{64}$/i.test(v) && timingSafeEqual(expected, Buffer.from(v.slice(3), 'hex')),
    ),
    'Invalid signature.',
    400,
  )
  let event
  try {
    event = JSON.parse(raw.toString())
  } catch {
    throw new RequestError('Invalid event.', 400)
  }
  requireThat(
    /^evt_[a-zA-Z0-9]+$/.test(event?.id) &&
      event.livemode === !cfg.demo &&
      typeof event?.data?.object?.id === 'string',
    'Invalid event.',
    400,
  )
  return event
}
export async function webhook(db, req) {
  const event = await signedEvent(db, req)
  if (db.prepare('SELECT 1 FROM settlement_events WHERE id=?').get(event.id)) return { received: true }
  const obj = event.data.object
  let handled = false
  if (
    [
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded',
      'checkout.session.expired',
    ].includes(event.type)
  ) {
    const payment = db
      .prepare("SELECT id FROM online_requests WHERE checkoutId=? AND status='Pending'")
      .get(obj.id)
    const plan = db
      .prepare("SELECT * FROM installment_plans WHERE checkoutId=? AND status='Setup'")
      .get(obj.id)
    const deposit = db
      .prepare("SELECT id FROM wallet_checkouts WHERE checkoutId=? AND status='Pending'")
      .get(obj.id)
    if (deposit) {
      await verifyWallet(db, system, deposit.id, 'verify')
      handled = true
    }
    if (payment) {
      await verifyCheckout(db, payment.id)
      handled = true
    }
    if (
      !payment &&
      !plan &&
      !deposit &&
      db.prepare("SELECT 1 FROM sqlite_schema WHERE name='application_payments'").get()
    ) {
      const { verifyApplication } = await import('./application-fees.mjs')
      handled = await verifyApplication(db, obj.id)
    }
    if (plan) {
      await activate(db, plan)
      handled = true
    }
  }
  if (
    ['payment_intent.succeeded', 'payment_intent.payment_failed', 'payment_intent.canceled'].includes(
      event.type,
    )
  ) {
    const plan = db
      .prepare("SELECT * FROM installment_plans WHERE intent=? AND status IN ('Active','Paused')")
      .get(obj.id)
    if (plan) {
      await collect(db, plan, today(), true)
      handled = true
    }
  }
  if (['refund.created', 'refund.updated', 'refund.failed'].includes(event.type) && refundId.test(obj.id)) {
    if (typeof obj.metadata?.classwell_wallet_refund === 'string')
      handled = await wallet.processRefund(db, obj.metadata.classwell_wallet_refund, obj)
    const refund = db
      .prepare("SELECT requestId FROM online_refunds WHERE remoteId=? AND status='Pending'")
      .get(obj.id)
    const requestId = refund?.requestId ?? obj.metadata?.classwell_request
    if (typeof requestId === 'string') handled = await processRefund(db, requestId, obj)
  }
  if (
    [
      'charge.dispute.created',
      'charge.dispute.updated',
      'charge.dispute.closed',
      'charge.dispute.funds_reinstated',
      'charge.dispute.funds_withdrawn',
    ].includes(event.type)
  )
    handled = await reports.dispute(db, obj.id)
  if (
    [
      'payout.paid',
      'payout.failed',
      'payout.canceled',
      'payout.updated',
      'payout.reconciliation_completed',
    ].includes(event.type)
  )
    handled = await reports.payout(db, obj.id)
  if (handled) db.prepare('INSERT OR IGNORE INTO settlement_events VALUES(?,?)').run(event.id, timestamp())
  return { received: true }
}

// Add missing subscriptions only to the existing endpoint at the configured
// school origin. Neither URLs nor provider event names come from the browser.
const stripeEvents = [
  'checkout.session.completed',
  'checkout.session.expired',
  'checkout.session.async_payment_succeeded',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'charge.dispute.funds_reinstated',
  'charge.dispute.funds_withdrawn',
  'payout.paid',
  'payout.failed',
  'payout.canceled',
  'payout.updated',
  'payout.reconciliation_completed',
]
async function syncEvents(db) {
  const config = stripeConfig(db)
  requireThat(config && webhookConfigured(db), 'Set up the Stripe endpoint and its signing secret first.')
  const site = siteId(db)
  const url = config.origin + '/api/stripehook' + (site ? '?school=' + site : '')
  const list = await stripe(db, 'webhook_endpoints?limit=100')
  const matches =
    list.data?.filter((x) => x.url === url && x.livemode === !config.demo && x.status === 'enabled') || []
  const endpoint = matches[0]
  requireThat(
    matches.length === 1 &&
      /^we_[a-zA-Z0-9]+$/.test(endpoint.id) &&
      Array.isArray(endpoint.enabled_events) &&
      !list.has_more,
    'Check Stripe for one active webhook at this school’s address.',
  )
  const current = endpoint.enabled_events
  if (!current.includes('*') && !stripeEvents.every((x) => current.includes(x))) {
    const names = [...new Set([...current, ...stripeEvents])]
    const params = Object.fromEntries(names.map((v, i) => ['enabled_events[' + i + ']', v]))
    const updated = await stripe(db, 'webhook_endpoints/' + endpoint.id, params, randomUUID())
    requireThat(
      updated.id === endpoint.id &&
        updated.url === url &&
        updated.livemode === !config.demo &&
        updated.status === 'enabled' &&
        names.every((x) => updated.enabled_events?.includes(x)),
      'Confirm the event list in Stripe.',
    )
  }
  record(db, 'Stripe events', 'Verified payment, refund, dispute and payout subscriptions')
}
