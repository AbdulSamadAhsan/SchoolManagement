import { transaction, nextId } from './database.mjs'
import { schoolDate } from './academics.mjs'
import { stripeConfig } from './stripe-checkout.mjs'
import { stripe, record, reverseChargeback } from './settlement.mjs'
import { amount, field, RequestError } from './validation.mjs'

const now = () => new Date().toISOString()
function verify(ok, message = 'Stripe details could not be verified.') {
  if (!ok) throw new RequestError(message, 409)
}
const ids = {
  payout: /^po_[a-zA-Z0-9]+$/,
  dispute: /^dp_[a-zA-Z0-9]+$/,
  txn: /^txn_[a-zA-Z0-9]+$/,
}
function date(seconds) {
  verify(Number.isSafeInteger(seconds) && seconds > 0 && seconds < 1e11)
  return new Date(seconds * 1000).toISOString()
}
// At a shared processor, a valid event signature alone does not establish
// that a charge belongs to this school. Match our verified payment intents.
function sources(db) {
  const application = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='application_payments'").get()
  const rows = db
    .prepare(
      `SELECT id,reference,currency,amountMinor,'fee' kind FROM online_requests
      WHERE status='Approved' AND method='card' AND reference GLOB 'pi_*'
    UNION ALL SELECT id,reference,currency,amountMinor,'wallet' FROM wallet_checkouts WHERE status='Approved'
    ${application ? "UNION ALL SELECT admissionId,reference,currency,amountMinor,'application' FROM application_payments WHERE status='Approved'" : ''}`,
    )
    .all()
  const map = new Map()
  for (const row of rows) {
    const group = map.get(row.reference) || {
      kind: row.kind,
      ids: [],
      amountMinor: 0,
      currency: row.currency,
    }
    group.ids.push(row.id)
    group.amountMinor += row.amountMinor
    map.set(row.reference, group)
  }
  return map
}
export function read(db) {
  const local = sources(db)
  const label = (id) => local.get(id)?.ids.join(', ')
  return {
    disputes: db
      .prepare('SELECT * FROM stripe_disputes ORDER BY updated DESC')
      .all()
      .map((d) => ({
        ...d,
        kind: local.get(d.paymentIntent)?.kind,
        requests: label(d.paymentIntent),
      })),
    balances: db
      .prepare('SELECT * FROM stripe_balance ORDER BY created DESC')
      .all()
      .map((b) => ({ ...b, requests: label(b.paymentIntent) })),
    payouts: db.prepare('SELECT * FROM stripe_payouts ORDER BY arrival DESC').all(),
    hasMore: !!db.prepare('SELECT 1 FROM stripe_cursor').get(),
  }
}
const closed = ['won', 'lost', 'warning_closed', 'prevented']
export async function dispute(db, id) {
  verify(ids.dispute.test(id), 'Enter a Stripe dispute ID.')
  const d = await stripe(db, 'disputes/' + id)
  verify(d.id === id && d.livemode === !stripeConfig(db).demo)
  const local = sources(db).get(d.payment_intent)
  if (!local) return false
  verify(
    d.currency === local.currency.toLowerCase() &&
      amount(d.amount) <= local.amountMinor &&
      [
        ...closed,
        'needs_response',
        'under_review',
        'warning_needs_response',
        'warning_under_review',
      ].includes(d.status),
  )
  const due = d.evidence_details?.due_by ? date(d.evidence_details.due_by) : null
  const prior = db.prepare('SELECT * FROM stripe_disputes WHERE id=?').get(id)
  if (prior) {
    verify(prior.paymentIntent === d.payment_intent && prior.amountMinor === d.amount)
    if (closed.includes(prior.status)) {
      verify(prior.status === d.status, 'Dispute outcome changed. Review with Stripe before proceeding.')
      return true
    }
    if (prior.status === d.status && prior.due === due) return true
  }
  transaction(db, () => {
    db.prepare(
      `INSERT INTO stripe_disputes(id,paymentIntent,status,reason,amountMinor,currency,due,updated)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,due=excluded.due,updated=excluded.updated`,
    ).run(
      id,
      d.payment_intent,
      d.status,
      field(d.reason, 'Reason', true),
      d.amount,
      local.currency,
      due,
      now(),
    )
    record(db, id, 'Card dispute · ' + d.status.replaceAll('_', ' ') + ' · ' + local.ids.join(', '))
  })
  return true
}
async function postLoss(db, user, input) {
  const id = field(input.id, 'Dispute', true)
  const note = field(input.note, 'Review note', true, 240)
  if (input.confirm !== true) throw new RequestError('Confirm the chargeback.')
  verify(
    db.prepare("SELECT 1 FROM stripe_disputes WHERE id=? AND status='lost' AND posted IS NULL").get(id),
    'No open chargeback found.',
  )
  verify(await dispute(db, id))
  transaction(db, () => {
    const d = db
      .prepare("SELECT * FROM stripe_disputes WHERE id=? AND status='lost' AND posted IS NULL")
      .get(id)
    verify(d && d.amountMinor === input.amountMinor, 'The chargeback changed.')
    const source = sources(db).get(d.paymentIntent)
    const posted = now()
    if (source.kind === 'fee') {
      const lines = input.allocations
      verify(
        Array.isArray(lines) &&
          lines.length <= source.ids.length &&
          new Set(lines.map((l) => l?.id)).size === lines.length &&
          lines.every((l) => source.ids.includes(l?.id)) &&
          lines.reduce((sum, line) => sum + amount(line.amountMinor), 0) === d.amountMinor,
        'Allocate the full chargeback across the affected receipts.',
      )
      for (const line of lines) reverseChargeback(db, user, d, line)
    } else if (source.kind === 'wallet') {
      const wallet = db.prepare('SELECT * FROM wallet_checkouts WHERE id=?').get(source.ids[0])
      const funds = db
        .prepare('SELECT coalesce(sum(amountMinor),0) total FROM wallet_entries WHERE studentId=?')
        .get(wallet.studentId)
      const returned = db
        .prepare(
          "SELECT coalesce(sum(amountMinor),0) total FROM wallet_refunds WHERE checkoutId=? AND status IN ('Pending','Refunded')",
        )
        .get(wallet.id)
      const lost = db
        .prepare(
          'SELECT coalesce(sum(amountMinor),0) total FROM stripe_disputes WHERE paymentIntent=? AND posted IS NOT NULL',
        )
        .get(d.paymentIntent)
      verify(
        !db.prepare("SELECT 1 FROM wallet_refunds WHERE checkoutId=? AND status='Pending'").get(wallet.id) &&
          funds.total >= d.amountMinor &&
          returned.total + lost.total + d.amountMinor <= wallet.amountMinor,
        'Resolve the wallet shortfall or pending refund before applying this loss.',
      )
      db.prepare(
        `INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,created,actorId)
        VALUES(?,?,'return',?,?,?,?)`,
      ).run(
        nextId(db, 'wallet'),
        wallet.studentId,
        -d.amountMinor,
        'Stripe wallet · chargeback ' + id,
        posted,
        user.id,
      )
    }
    // Application payments are historical authorizations. A later loss is
    // tracked here without revoking enrollment or creating a fee receipt.
    db.prepare('UPDATE stripe_disputes SET posted=?,reviewedBy=?,note=? WHERE id=?').run(
      posted,
      user.id,
      note,
      id,
    )
    record(db, id, 'Chargeback recorded by ' + user.id + ' · ' + source.ids.join(', '))
  })
}

async function page(db, payoutId, cursor) {
  const query = new URLSearchParams({
    limit: '100',
    'expand[]': 'data.source',
  })
  if (payoutId) query.set('payout', payoutId)
  if (cursor) query.set('starting_after', cursor)
  const list = await stripe(db, 'balance_transactions?' + query)
  verify(Array.isArray(list.data) && typeof list.has_more === 'boolean')
  const next = list.has_more ? list.data.at(-1)?.id : null
  verify(!list.has_more || (ids.txn.test(next) && next !== cursor))
  return { data: list.data, next }
}
function save(db, local, txn, payoutId = null) {
  const pi = txn.source?.payment_intent
  if (!local.has(pi)) return false
  verify(
    ids.txn.test(txn.id) &&
      [txn.amount, txn.net, txn.fee].every(Number.isSafeInteger) &&
      txn.net === txn.amount - txn.fee &&
      /^[a-z]{3}$/.test(txn.currency) &&
      (txn.source.livemode === undefined || txn.source.livemode === !stripeConfig(db).demo),
  )
  const prior = db.prepare('SELECT paymentIntent FROM stripe_balance WHERE id=?').get(txn.id)
  verify(!prior || prior.paymentIntent === pi)
  db.prepare(
    `INSERT INTO stripe_balance(id,paymentIntent,kind,created,currency,grossMinor,feeMinor,netMinor,payoutId)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payoutId=coalesce(excluded.payoutId,stripe_balance.payoutId),
    grossMinor=excluded.grossMinor,feeMinor=excluded.feeMinor,netMinor=excluded.netMinor`,
  ).run(
    txn.id,
    pi,
    field(txn.type, 'Type', true),
    date(txn.created),
    txn.currency.toUpperCase(),
    txn.amount,
    txn.fee,
    txn.net,
    payoutId,
  )
  return true
}
async function fees(db, more) {
  const cursor = more ? db.prepare('SELECT id FROM stripe_cursor').get()?.id : null
  verify(!more || cursor, 'Refresh the Stripe report first.')
  const { data, next } = await page(db, null, cursor)
  transaction(db, () => {
    const local = sources(db)
    const count = data.filter((txn) => save(db, local, txn)).length
    db.exec('DELETE FROM stripe_cursor')
    if (next) db.prepare('INSERT INTO stripe_cursor VALUES(?)').run(next)
    record(db, 'Stripe fees', count + ' school transactions checked')
  })
}
export async function payout(db, id) {
  verify(ids.payout.test(id), 'Enter a Stripe payout ID.')
  const p = await stripe(db, 'payouts/' + id)
  verify(
    p.id === id &&
      p.livemode === !stripeConfig(db).demo &&
      /^[a-z]{3}$/.test(p.currency) &&
      Number.isSafeInteger(p.amount) &&
      ['paid', 'failed', 'canceled', 'in_transit', 'pending'].includes(p.status),
  )
  if (!p.automatic) return false
  const prior = db.prepare('SELECT * FROM stripe_payouts WHERE id=?').get(id)
  if (prior) {
    verify(prior.amountMinor === p.amount && prior.currency === p.currency.toUpperCase())
    if (['failed', 'canceled'].includes(prior.status)) return true
    if (prior.status === 'paid' && ['pending', 'in_transit'].includes(p.status)) return true
  }
  const data = []
  if (!['failed', 'canceled'].includes(p.status)) {
    let cursor = null
    do {
      const result = await page(db, id, cursor)
      data.push(...result.data)
      cursor = result.next
      verify(!cursor || data.length < 2000, 'Review this large payout with Stripe before reconciling.')
    } while (cursor)
  }
  return transaction(db, () => {
    const local = sources(db)
    const linked = data.filter((t) => local.has(t.source?.payment_intent))
    if (!linked.length && !prior) return false
    verify(
      new Set(linked.map((t) => t.id)).size === linked.length &&
        linked.every((t) => t.currency === p.currency),
    )
    const net = linked.reduce((sum, t) => sum + t.net, 0)
    const complete = linked.length === data.length && linked.length > 0 && net === p.amount
    db.prepare(
      `INSERT INTO stripe_payouts(id,status,amountMinor,currency,arrival,linkedMinor,complete,updated)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,arrival=excluded.arrival,
      linkedMinor=excluded.linkedMinor,complete=excluded.complete,updated=excluded.updated`,
    ).run(
      id,
      p.status,
      p.amount,
      p.currency.toUpperCase(),
      date(p.arrival_date).slice(0, 10),
      net,
      +complete,
      now(),
    )
    db.prepare('UPDATE stripe_balance SET payoutId=NULL WHERE payoutId=?').run(id)
    for (const txn of linked) save(db, local, txn, id)
    record(db, id, 'Stripe payout · ' + p.status + ' · ' + linked.length + ' school transactions')
    return true
  })
}
function match(db, user, input) {
  const id = field(input.id, 'Payout', true)
  const reference = field(input.reference, 'Bank statement reference', true, 100)
  const date = schoolDate(input.date, 'Bank deposit date')
  verify(date <= now().slice(0, 10), 'Enter a posted bank deposit date.')
  transaction(db, () => {
    const p = db
      .prepare(
        "SELECT * FROM stripe_payouts WHERE id=? AND status='paid' AND complete=1 AND bankReference IS NULL",
      )
      .get(id)
    verify(
      p &&
        p.amountMinor === amount(input.amountMinor) &&
        p.currency === input.currency &&
        p.amountMinor === db.prepare('SELECT sum(netMinor) n FROM stripe_balance WHERE payoutId=?').get(id).n,
      'Match the exact currency and amount of an unreconciled paid payout.',
    )
    verify(
      !db.prepare('SELECT 1 FROM stripe_payouts WHERE bankReference=?').get(reference),
      'This bank reference is already matched.',
    )
    db.prepare('UPDATE stripe_payouts SET bankReference=?,bankDate=?,matchedBy=?,matchedAt=? WHERE id=?').run(
      reference,
      date,
      user.id,
      now(),
      id,
    )
    record(db, id, 'Bank deposit matched by ' + user.id)
  })
}
export async function edit(db, user, input) {
  if (user.role !== 'admin' || user.id?.startsWith('OFC-'))
    throw new RequestError('Administrator access required.', 403)
  if (input.action === 'syncFees') return fees(db, input.more === true)
  if (input.action === 'postChargeback') return postLoss(db, user, input)
  if (input.action === 'matchPayout') {
    const id = field(input.id, 'Payout', true)
    verify(
      db
        .prepare("SELECT 1 FROM stripe_payouts WHERE id=? AND status='paid' AND bankReference IS NULL")
        .get(id),
      'Select an unmatched paid payout.',
    )
    verify(await payout(db, id))
    return match(db, user, input)
  }
  const id = field(input.id, 'Stripe ID', true)
  if (ids.dispute.test(id)) verify(await dispute(db, id), 'No matching school payment.')
  else verify(await payout(db, id), 'Enter an automatic Stripe payout containing a verified school payment.')
}
