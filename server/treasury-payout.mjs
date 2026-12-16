import { createHash, createHmac, randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { edit as editStaff } from './staff.mjs'
import { field, RequestError } from './validation.mjs'
import { services, schedulerEnabled } from './school-scope.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS payroll_payouts (
 id TEXT PRIMARY KEY, slipId TEXT NOT NULL, teacherId TEXT NOT NULL, sessionId TEXT NOT NULL,
 month TEXT NOT NULL, amountMinor INTEGER NOT NULL CHECK(amountMinor>0), revision INTEGER NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('Demo','Live')),currency TEXT NOT NULL,
 fingerprint TEXT NOT NULL, requestKey TEXT UNIQUE NOT NULL,
 due TEXT NOT NULL, approvedBy TEXT NOT NULL, created TEXT NOT NULL, checked TEXT, reference TEXT,
 status TEXT NOT NULL CHECK(status IN ('Scheduled','Review','Rejected','Paid','Cancelled'))
 );
 CREATE UNIQUE INDEX IF NOT EXISTS reserved_payslip ON payroll_payouts(slipId)
 WHERE status IN ('Scheduled','Review','Paid');
`
const date = () => new Date().toISOString().slice(0, 10)
const conflict = (message) => {
  throw new RequestError(message, 409)
}
function provider(db) {
  const demo = db.prepare('SELECT mode FROM school').get().mode === 'demo'
  const currency = db.prepare('SELECT currency FROM online_settings WHERE id=1').get()?.currency || ''
  if (demo) return { mode: 'Demo', currency }
  // Teacher IDs are only unique within each school's own database.
  const {
    PAYROLL_TRANSFER_URL: url,
    PAYROLL_TRANSFER_SECRET: secret,
    PAYROLL_TRANSFER_DESTINATIONS: accounts,
    PAYROLL_TRANSFERS_ENABLED: enabled,
  } = services(db)
  if (enabled !== 'true' || !url || !accounts || !secret || secret.length < 32 || !currency)
    return { mode: 'Disabled', currency }
  try {
    const endpoint = new URL(url)
    const destinations = JSON.parse(accounts)
    if (
      endpoint.protocol !== 'https:' ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      endpoint.search ||
      !destinations ||
      typeof destinations !== 'object' ||
      Array.isArray(destinations)
    )
      return { mode: 'Disabled', currency }
    return { mode: 'Live', currency, url: endpoint.href, secret, destinations }
  } catch {
    return { mode: 'Disabled', currency }
  }
}
function destination(config, teacherId) {
  if (config.mode === 'Demo') return 'demo-' + teacherId
  const recipient = config.destinations?.[teacherId]
  return typeof recipient === 'string' && /^[A-Za-z0-9_-]{4,120}$/.test(recipient) ? recipient : null
}
function fingerprint(config, recipient) {
  return createHash('sha256')
    .update(JSON.stringify([config.url, config.currency, recipient]))
    .digest('hex')
}
function inScope(scope, id) {
  return !scope || scope.teachers.has(id) || scope.support.has(id)
}
export function readPayouts(db, scope = null) {
  const config = provider(db)
  const ready = db
    .prepare('SELECT id FROM employee_candidates')
    .all()
    .filter((t) => inScope(scope, t.id) && destination(config, t.id))
    .map((t) => t.id)
  return {
    mode: config.mode,
    currency: config.currency,
    today: date(),
    ready,
    scheduler: schedulerEnabled(db),
    items: db
      .prepare(
        `SELECT id,slipId,teacherId,sessionId,month,amountMinor,mode,currency,due,approvedBy,created,checked,reference,status
 FROM payroll_payouts ORDER BY status IN ('Scheduled','Review') DESC,rowid DESC`,
      )
      .all()
      .filter((row) => inScope(scope, row.teacherId)),
  }
}
export function schedule(db, user, method, id, input, scope = null) {
  if (method === 'PATCH' && id && input.action === 'cancel') {
    const p = db.prepare('SELECT * FROM payroll_payouts WHERE id=?').get(id)
    if (!inScope(scope, p?.teacherId)) throw new RequestError('Transfer outside your branch.', 403)
    if (!p || p.status !== 'Scheduled' || (p.mode === 'Live' && p.due <= date()))
      conflict('Only future transfers or unprocessed simulated transfers can be cancelled.')
    db.prepare("UPDATE payroll_payouts SET status='Cancelled',checked=? WHERE id=?").run(
      new Date().toISOString(),
      id,
    )
    return
  }
  if (method !== 'POST' || id || input.action !== 'schedule')
    throw new RequestError('Unsupported transfer action.', 405)
  const config = provider(db)
  if (config.mode === 'Disabled' || config.mode !== input.mode || config.currency !== input.currency)
    conflict('Review the payout configuration and school currency before scheduling transfers.')
  const session = schoolSession(db, input.sessionId)
  const due = schoolDate(input.due, 'Transfer date')
  if (due < date()) throw new RequestError('Transfer dates must be today or later in UTC.')
  if (
    input.confirmed !== true ||
    !Array.isArray(input.records) ||
    !input.records.length ||
    input.records.length > 50
  )
    throw new RequestError('Confirm between one and 50 payslips.')
  for (const record of input.records) {
    const slipId = field(record?.id, 'Payslip', true)
    if (!inScope(scope, record.teacherId)) throw new RequestError('Employee outside your branch.', 403)
    // The slip and recipient must both agree with the server roster. Support
    // hires retain their applicant IDs throughout payroll and settlement.
    const table = field(record.teacherId, 'Employee', true).startsWith('APL-') ? 'support_payroll' : 'payroll'
    const slip = db
      .prepare(
        'SELECT *,baseMinor+allowancesMinor-deductionsMinor AS net FROM ' +
          table +
          ' WHERE id=? AND sessionId=?',
      )
      .get(slipId, session.id)
    if (
      !slip ||
      slip.paidOn ||
      slip.net <= 0 ||
      slip.net !== record.amountMinor ||
      slip.revision !== record.revision ||
      slip.teacherId !== record.teacherId ||
      db
        .prepare("SELECT 1 FROM payroll_payouts WHERE slipId=? AND status IN ('Scheduled','Review','Paid')")
        .get(slipId)
    )
      conflict(
        'A payslip changed, has no positive net pay or already has a transfer. Refresh and review the batch.',
      )
    const recipient = destination(config, slip.teacherId)
    if (!recipient) conflict('A selected employee has no payout destination configured.')
    db.prepare(
      `INSERT INTO payroll_payouts(id,slipId,teacherId,sessionId,month,amountMinor,revision,mode,currency,fingerprint,requestKey,due,approvedBy,created,status)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'Scheduled')`,
    ).run(
      nextId(db, 'payout'),
      slip.id,
      slip.teacherId,
      session.id,
      slip.month,
      slip.net,
      slip.revision,
      config.mode,
      config.currency,
      fingerprint(config, recipient),
      randomUUID(),
      due,
      user.id,
      new Date().toISOString(),
    )
  }
}

// Never send inside the transaction that creates a job. Its durable key survives
// retries and simultaneous Vercel snapshots. The gateway must deduplicate forever.
async function transfer(config, job, send) {
  if (job.mode === 'Demo') return { status: 'Paid', reference: 'Simulated transfer · ' + job.id }
  const recipient = destination(config, job.teacherId)
  if (!recipient || config.mode !== 'Live' || fingerprint(config, recipient) !== job.fingerprint)
    return { status: 'Review' }
  const { requestKey, amountMinor, currency } = job
  const body = JSON.stringify({ requestKey, amountMinor, currency, recipient })
  const timestamp = String(Date.now())
  const signature = createHmac('sha256', config.secret)
    .update(timestamp + '.' + body)
    .digest('hex')
  try {
    const result = await send(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': requestKey,
        'X-Payroll-Time': timestamp,
        'X-Payroll-Signature': signature,
      },
      redirect: 'error',
      body,
      signal: AbortSignal.timeout(4500),
    })
    if (!result.ok) return { status: 'Review' }
    const reply = await result.json()
    if (
      reply.requestKey !== requestKey ||
      reply.amountMinor !== amountMinor ||
      reply.currency !== currency ||
      reply.recipient !== recipient ||
      !['paid', 'rejected'].includes(reply.status) ||
      !/^[A-Za-z0-9._-]{1,90}$/.test(reply.reference) ||
      typeof reply.reference !== 'string'
    )
      return { status: 'Review' }
    return { status: reply.status === 'paid' ? 'Paid' : 'Rejected', reference: reply.reference }
  } catch {
    return { status: 'Review' }
  }
}

function finalize(db, job, result) {
  return transaction(db, () => {
    const row = db
      .prepare("SELECT * FROM payroll_payouts WHERE id=? AND status IN ('Scheduled','Review')")
      .get(job.id)
    if (!row) return
    const time = new Date().toISOString()
    db.prepare('UPDATE payroll_payouts SET status=?,checked=?,reference=? WHERE id=?').run(
      result.status,
      time,
      result.reference || null,
      job.id,
    )
    if (result.status === 'Paid') {
      editStaff(db, 'PATCH', 'payroll', job.slipId, {
        sessionId: job.sessionId,
        revision: job.revision,
        status: 'paid',
        paidOn: time.slice(0, 10),
        reference: result.reference,
      })
      db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('payroll',?,?,?)").run(
        job.slipId,
        'was paid by ' + (job.mode === 'Demo' ? 'simulated ' : '') + 'transfer ' + job.id,
        time,
      )
    }
    if (row.status !== result.status)
      db.prepare(
        `INSERT INTO audit_events(time,actorId,actor,role,resource,operation,target,changes,outcome) VALUES(?,'','Payroll automation','system','transferspay','process',?,'status',?)`,
      ).run(time, job.id + ', ' + job.slipId, result.status)
  })
}
export async function runDue(db, send = fetch, scope = null) {
  const config = provider(db)
  if (config.mode === 'Disabled') return
  const jobs = db
    .prepare(
      `SELECT * FROM payroll_payouts WHERE mode=? AND status IN ('Scheduled','Review') AND due<=?
      AND (? IS NULL OR teacherId IN (SELECT value FROM json_each(?)))
      ORDER BY checked IS NULL DESC,checked,due,rowid LIMIT 50`,
    )
    .all(
      config.mode,
      date(),
      scope?.id ?? null,
      scope ? JSON.stringify([...scope.teachers, ...scope.support]) : null,
    )
  for (let index = 0; index < jobs.length; index += 10) {
    await Promise.all(
      jobs.slice(index, index + 10).map(async (job) => finalize(db, job, await transfer(config, job, send))),
    )
  }
}
