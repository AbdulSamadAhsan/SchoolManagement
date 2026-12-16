import { randomUUID } from 'node:crypto'
import { transaction } from './sqlite.mjs'
import { checkout, checkoutResult, stripeConfig } from './stripe-checkout.mjs'
import { RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS application_fee_settings(
    id INTEGER PRIMARY KEY CHECK(id=1), amountMinor INTEGER NOT NULL, currency TEXT NOT NULL, revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS application_payments(
    admissionId TEXT PRIMARY KEY REFERENCES web_applications(admissionId) ON DELETE RESTRICT,
    amountMinor INTEGER NOT NULL CHECK(amountMinor>0), currency TEXT NOT NULL,
    checkoutId TEXT UNIQUE, checkoutUrl TEXT, returnToken TEXT UNIQUE, reference TEXT UNIQUE, paidAt TEXT,
    status TEXT NOT NULL CHECK(status IN ('Due','Pending','Expired','Approved','Waived'))
  );
`
const conflict = (message) => {
  throw new RequestError(message, 409)
}
const fetchFee = (db, id) => db.prepare('SELECT * FROM application_payments WHERE admissionId=?').get(id)
const bump = (db, id) => db.prepare('UPDATE admissions SET revision=revision+1 WHERE id=?').run(id)

export function feeSettings(db) {
  const config = db.prepare('SELECT card,currency FROM online_settings WHERE id=1').get()
  const current = db.prepare('SELECT * FROM application_fee_settings WHERE id=1').get()
  return {
    amountMinor: current?.amountMinor || 0,
    revision: current?.revision || 0,
    currency: current?.amountMinor ? current.currency : config?.currency || '',
    ready: Boolean(config?.card && stripeConfig(db)),
  }
}

export function saveFee(db, { amountMinor, revision }) {
  const current = feeSettings(db)
  if (current.revision !== revision) conflict('Fee settings changed. Reload before saving.')
  if (!Number.isInteger(amountMinor) || amountMinor < 0 || amountMinor > 99999999)
    throw new RequestError('Choose an application fee from 0 to 999,999.99.')
  if (amountMinor && !current.ready) conflict('Set up Stripe Checkout in Online payments first.')
  db.prepare('INSERT OR REPLACE INTO application_fee_settings VALUES (1,?,?,?)').run(
    amountMinor,
    current.currency,
    revision + 1,
  )
}

export function feeSummary(db, id) {
  return db
    .prepare('SELECT amountMinor,currency,status,paidAt FROM application_payments WHERE admissionId=?')
    .get(id)
}

export function checkApplicationFee(db, id, action) {
  const item = fetchFee(db, id)
  if (!item) return
  if (action === 'delete') conflict('Keep this application for its payment history.')
  if (item.status === 'Pending') conflict('Verify the outstanding checkout before closing this application.')
  if (action === 'enroll' && !['Waived', 'Approved'].includes(item.status))
    conflict('The application fee must be paid or waived before enrollment.')
}

export function waiveFee(db, id) {
  if (
    !db
      .prepare(
        "UPDATE application_payments SET status='Waived' WHERE admissionId=? AND status IN ('Due','Expired')",
      )
      .run(id).changes
  )
    conflict('Only unpaid fees without an open checkout can be waived.')
  bump(db, id)
}

export async function beginApplicationPayment(db, id) {
  const item = fetchFee(db, id)
  if (!item || !['Pending', 'Due', 'Expired'].includes(item.status))
    conflict('This application has no outstanding payment.')
  if (!feeSettings(db).ready) conflict('Card payments are unavailable. Contact the school.')
  if (item.status === 'Pending') return { checkoutUrl: item.checkoutUrl }
  const returnToken = randomUUID()
  const { checkoutId, checkoutUrl } = await checkout(
    db,
    { ...item, checkoutId: null, returnToken },
    'admission',
  )
  // Only return a Stripe link after winning the conditional write for this application.
  transaction(db, () => {
    const saved = db
      .prepare(
        `UPDATE application_payments SET status='Pending',checkoutId=?,checkoutUrl=?,returnToken=?
      WHERE admissionId=? AND status=? AND checkoutId IS ?
      AND EXISTS(SELECT 1 FROM admissions WHERE id=? AND status='pending')`,
      )
      .run(checkoutId, checkoutUrl, returnToken, id, item.status, item.checkoutId, id)
    if (!saved.changes || !feeSettings(db).ready)
      conflict('Payment details changed. Check the application again.')
    bump(db, id)
  })
  return { checkoutUrl }
}

export async function verifyApplication(db, checkoutId, action = 'verify') {
  const item = db.prepare('SELECT * FROM application_payments WHERE checkoutId=?').get(checkoutId)
  if (!item) return false
  if (item.status !== 'Pending') return true
  const { status, reference } = await checkoutResult(db, item, action)
  const now = new Date().toISOString()
  transaction(db, () => {
    if (
      !db
        .prepare(
          `UPDATE application_payments SET status=?,reference=?,paidAt=?,checkoutUrl=NULL
      WHERE checkoutId=? AND status='Pending'`,
        )
        .run(status, reference || null, status === 'Approved' ? now : null, checkoutId).changes
    )
      return
    bump(db, item.admissionId)
    db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('fee',?,?,?)").run(
      item.admissionId,
      'application payment · ' + status,
      now,
    )
  })
  return true
}

export async function verifyFee(db, id, action = 'verify') {
  const item = fetchFee(db, id)
  if (!item?.checkoutId) conflict('No checkout to verify.')
  await verifyApplication(db, item.checkoutId, action)
}
