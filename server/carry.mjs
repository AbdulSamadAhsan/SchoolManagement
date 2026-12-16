import { delegation } from './control.mjs'
import { transaction } from './sqlite.mjs'
import { RequestError } from './validation.mjs'

// A carry is a collection list. Every charge, adjustment and receipt stays on
// the original ledger, including after subsequent activations and reversals.
export const schema = `
  CREATE TABLE IF NOT EXISTS fee_carry_policy (
    id INTEGER PRIMARY KEY CHECK(id=1),
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fee_carry_links (
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    feeId TEXT NOT NULL REFERENCES fees(id) ON DELETE CASCADE,
    originalMinor INTEGER NOT NULL CHECK(originalMinor > 0),
    carriedAt TEXT NOT NULL,
    PRIMARY KEY(sessionId,feeId)
  );
  CREATE INDEX IF NOT EXISTS carry_source ON fee_carry_links(feeId);
  CREATE VIEW IF NOT EXISTS carry_balances AS
    SELECT f.id AS feeId, f.sessionId AS sourceId, f.name, f.studentId, f.dueDate,
      f.amountMinor + COALESCE((
        SELECT SUM(CASE type WHEN 'fine' THEN amountMinor ELSE -amountMinor END)
        FROM fee_adjustments WHERE feeId=f.id AND voided=0
      ),0) - COALESCE((
        SELECT SUM(amountMinor) FROM payments WHERE feeId=f.id AND voided=0
      ),0) AS balanceMinor
    FROM fees f;
`

function allowed(db, user) {
  return user?.role === 'admin' && !delegation(db, user)
}

function policy(db) {
  const row = db.prepare('SELECT enabled,revision FROM fee_carry_policy WHERE id=1').get()
  return { enabled: Boolean(row?.enabled), revision: row?.revision ?? 0 }
}

const eligible = `
  SELECT target.id, b.feeId, b.balanceMinor
  FROM academic_sessions target
  JOIN academic_sessions source ON source.endDate < target.startDate
  JOIN carry_balances b ON b.sourceId=source.id
  WHERE target.id=? AND b.balanceMinor>0 AND NOT EXISTS (
    SELECT 1 FROM fee_carry_links l WHERE l.sessionId=target.id AND l.feeId=b.feeId
  )`

function preview(db, sessionId) {
  return db
    .prepare(`SELECT count(*) AS count, coalesce(sum(balanceMinor),0) AS totalMinor FROM (${eligible})`)
    .get(sessionId)
}

export function read(db, user) {
  if (!allowed(db, user)) return {}
  const { id } = db.prepare('SELECT id FROM academic_sessions WHERE active=1').get()
  const links = db
    .prepare(
      `
    SELECT l.sessionId, l.originalMinor, l.carriedAt, b.*, u.name AS student
    FROM fee_carry_links l JOIN carry_balances b ON l.feeId=b.feeId
    JOIN users u ON u.id=b.studentId
    ORDER BY b.dueDate, u.name, b.feeId
  `,
    )
    .all()
  return { carry: { ...policy(db), links, preview: preview(db, id) } }
}

export function checkCarryDates(db, id, startDate, endDate) {
  if (
    db
      .prepare(
        `
    SELECT 1 FROM fee_carry_links l JOIN fees f ON l.feeId=f.id
    JOIN academic_sessions source ON f.sessionId=source.id
    JOIN academic_sessions target ON l.sessionId=target.id
    WHERE (target.id=? AND source.endDate>=?) OR (source.id=? AND target.startDate<=?) LIMIT 1
  `,
      )
      .get(id, startDate, id, endDate)
  )
    throw new RequestError(
      'Keep sessions with carried balances in chronological order without overlapping dates.',
      409,
    )
}

// Called inside the session activation transaction. Unique links and the
// exclusion above keep the original amount and date on repeated activation.
export function carryOnActivation(db, sessionId) {
  if (!policy(db).enabled) return 0
  return db
    .prepare(
      `INSERT INTO fee_carry_links(sessionId,feeId,originalMinor,carriedAt)
    SELECT id, feeId, balanceMinor, ? FROM (${eligible})`,
    )
    .run(new Date().toISOString(), sessionId).changes
}

export function edit(db, user, method, collection, id, input) {
  if (!allowed(db, user)) throw new RequestError('Administrator access required.', 403)
  if (method !== 'POST' || collection !== 'carry' || id) throw new RequestError('Method not allowed.', 405)
  return transaction(db, () => {
    const current = policy(db)
    if (input.revision !== current.revision)
      throw new RequestError('The carry-forward policy changed. Reload to review it.', 409)
    if (input.action === 'configure') {
      if (typeof input.enabled !== 'boolean') throw new RequestError('Choose a carry-forward policy.')
      db.prepare('INSERT OR REPLACE INTO fee_carry_policy VALUES (1,?,?)').run(
        +input.enabled,
        current.revision + 1,
      )
      return
    }
    if (input.action !== 'apply') throw new RequestError('Choose a carry-forward action.')
    if (!current.enabled) throw new RequestError('Enable automatic carry-forward first.', 409)
    const active = db.prepare('SELECT id FROM academic_sessions WHERE active=1').get()
    if (active.id !== input.sessionId)
      throw new RequestError('The active session changed. Reload to review it.', 409)
    const { count, totalMinor } = preview(db, active.id)
    if (!count || count !== input.count || totalMinor !== input.totalMinor)
      throw new RequestError('Outstanding balances changed. Reload to review them.', 409)
    carryOnActivation(db, active.id)
  })
}
