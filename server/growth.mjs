import { field, RequestError } from './validation.mjs'
import { transaction } from './sqlite.mjs'
import { primarySchool } from './school-scope.mjs'
import { withSchool } from './network.mjs'
import { insights, cashflow, report } from './planning.mjs'
import { teacherDraft } from './assistant.mjs'

export const schema = `
CREATE TABLE IF NOT EXISTS book_renewals (
 id INTEGER PRIMARY KEY,loanId TEXT NOT NULL REFERENCES loans(id),dueDate TEXT NOT NULL,
 requested TEXT NOT NULL,decision TEXT,decided TEXT,reviewer TEXT,note TEXT,newDue TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS renewal_in_review ON book_renewals(loanId) WHERE decision IS NULL;
CREATE TABLE IF NOT EXISTS performance_targets (
 sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE, branch TEXT NOT NULL,metric TEXT NOT NULL,
 target REAL NOT NULL,owner TEXT NOT NULL,updated TEXT NOT NULL,revision INTEGER NOT NULL, PRIMARY KEY(sessionId,branch,metric)
);
CREATE TABLE IF NOT EXISTS transcript_deliveries (
 id INTEGER PRIMARY KEY,code TEXT NOT NULL REFERENCES alumni_transcripts(code),recipient TEXT NOT NULL,
 address TEXT NOT NULL,requested TEXT NOT NULL,tracking TEXT,sent TEXT,closed TEXT,outcome TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_in_progress ON transcript_deliveries(code,recipient COLLATE NOCASE) WHERE closed IS NULL;
CREATE TRIGGER IF NOT EXISTS stop_renewals AFTER UPDATE OF returnedDate ON loans WHEN NEW.returnedDate IS NOT NULL
BEGIN UPDATE book_renewals SET decision='Closed',decided=datetime('now'),note='Book returned' WHERE loanId=NEW.id AND decision IS NULL; END;
`

const deny = () => {
  throw new RequestError('This action is unavailable for this account.', 403)
}
const stale = () => {
  throw new RequestError('This request has changed. Refresh and try again.', 409)
}
const active = (db) => db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
function library(db, user, ctx) {
  const manager = ctx.has('library') && !ctx.scope
  if (!manager && user.role !== 'student') return
  const rows = db
    .prepare(
      `SELECT l.id,l.dueDate,b.name,u.name borrower,
 EXISTS(SELECT 1 FROM book_reservations WHERE bookId=l.bookId AND status='Waiting' AND studentId<>l.borrowerId) queued,
 (SELECT count(*) FROM book_renewals WHERE loanId=l.id AND decision='Approved') renewals
 FROM loans l JOIN books b ON b.id=l.bookId JOIN users u ON u.id=l.borrowerId
 WHERE l.returnedDate IS NULL AND (? OR l.borrowerId=?) ORDER BY l.dueDate`,
    )
    .all(+manager, user.id)
  const history = db
    .prepare(
      `SELECT r.id,r.loanId,r.requested,r.decision,r.decided,r.newDue,r.note,b.name,u.name borrower
 FROM book_renewals r JOIN loans l ON l.id=r.loanId JOIN books b ON b.id=l.bookId JOIN users u ON u.id=l.borrowerId
 WHERE ? OR l.borrowerId=? ORDER BY r.decision IS NULL DESC,r.id DESC`,
    )
    .all(+manager, user.id)
  return { manager, rows, history }
}
function alumni(db, user, ctx) {
  if (!ctx.has('graduates') || ctx.scope) return
  const from = ` FROM alumni_transcripts t JOIN alumni_requests r ON t.requestId=r.id AND t.ownerId=r.userId
 JOIN alumni a ON a.id=r.alumnus JOIN alumni_logins m ON m.userId=r.userId AND m.alumnus=r.alumnus`
  const where = ' WHERE (? OR t.ownerId=?)'
  const params = [+ctx.admin, user.id]
  const records = db
    .prepare('SELECT t.code,t.issued,a.name' + from + where + ' AND t.revoked IS NULL ORDER BY t.issued DESC')
    .all(...params)
  const history = db
    .prepare(
      'SELECT d.*,t.revoked,a.name' +
        from +
        ' JOIN transcript_deliveries d ON d.code=t.code' +
        where +
        ' ORDER BY d.id DESC',
    )
    .all(...params)
  return { manager: ctx.admin, records, history }
}
export function read(db, user, ctx, state) {
  const session = active(db)
  const sessionId = state?.oversight?.sessionId || session?.id
  const result = { renewals: library(db, user, ctx), deliveries: alumni(db, user, ctx) }
  if (ctx.has('oversight') && sessionId)
    result.goalsplus = {
      sessionId,
      rows: db
        .prepare(
          'SELECT metric,target,owner,revision FROM performance_targets WHERE sessionId=? AND branch=?',
        )
        .all(sessionId, ctx.scope?.id || ''),
    }
  if (session) result.insights = insights(db, user, ctx, session)
  return result
}
export function edit(db, user, input, ctx) {
  const { page, action, id } = input
  const now = new Date().toISOString()
  return transaction(db, () => {
    if (page === 'renewals') {
      const list = library(db, user, ctx)
      if (!list) deny()
      const request = list.history.find((x) => x.id === id && !x.decision)
      const loan = list.rows.find((x) => x.id === (action === 'request' ? id : request?.loanId))
      if (!loan) stale()
      if (action === 'decline' && list.manager)
        return db
          .prepare(
            "UPDATE book_renewals SET decision='Declined',reviewer=?,decided=?,note=? WHERE id=? AND decision IS NULL",
          )
          .run(user.id, now, field(input.note, 'Reason', true, 180), id)
      if (loan.queued || loan.renewals >= 2)
        throw new RequestError('A book with a waitlist or two renewals must be returned.')
      if (action === 'request' && !list.manager) {
        if (list.history.some((x) => x.loanId === id && !x.decision) || input.dueDate !== loan.dueDate)
          stale()
        return db
          .prepare('INSERT INTO book_renewals(loanId,dueDate,requested) VALUES(?,?,?)')
          .run(id, loan.dueDate, now)
      }
      if (action === 'approve' && list.manager && request) {
        const updated = db
          .prepare(
            `UPDATE loans SET dueDate=date(max(dueDate,date('now')),'+14 days') WHERE id=? AND dueDate=(SELECT dueDate FROM book_renewals WHERE id=?) AND returnedDate IS NULL RETURNING dueDate`,
          )
          .get(loan.id, id)
        if (!updated?.dueDate) stale()
        return db
          .prepare("UPDATE book_renewals SET decision='Approved',reviewer=?,decided=?,newDue=? WHERE id=?")
          .run(user.id, now, updated.dueDate, id)
      }
    }
    if (page === 'goalsplus' && ctx.has('oversight') && action === 'set') {
      const { metric, target, sessionId, revision } = input
      if (
        !['Attendance', 'Fee collection', 'Exam average', 'Staff attendance'].includes(metric) ||
        !Number.isFinite(target) ||
        target <= 0 ||
        target > 100 ||
        !db.prepare('SELECT 1 FROM academic_sessions WHERE id=?').get(field(sessionId, 'Session', true))
      )
        throw new RequestError('Choose a session, metric and percentage between 0 and 100.')
      const args = [sessionId, ctx.scope?.id || '', metric]
      const old = db
        .prepare('SELECT revision FROM performance_targets WHERE sessionId=? AND branch=? AND metric=?')
        .get(...args)
      if ((old?.revision || 0) !== revision) stale()
      return db
        .prepare('INSERT OR REPLACE INTO performance_targets VALUES(?,?,?,?,?,?,?)')
        .run(...args, target, field(input.owner, 'Responsible person', true, 100), now, revision + 1)
    }
    if (page === 'deliveries') {
      const list = alumni(db, user, ctx)
      if (!list) deny()
      if (action === 'request' && !ctx.admin && list.records.some((x) => x.code === input.code)) {
        const result = db
          .prepare(
            'INSERT OR IGNORE INTO transcript_deliveries(code,recipient,address,requested) VALUES(?,?,?,?)',
          )
          .run(
            input.code,
            field(input.recipient, 'University', true),
            field(input.address, 'Delivery address', true, 300),
            now,
          )
        if (!result.changes) throw new RequestError('A delivery to this university is already pending.', 409)
        return
      }
      const item = list.history.find((x) => x.id === id && !x.revoked && !x.closed)
      if (!item || !ctx.admin) deny()
      if (action === 'send' && !item.sent)
        return db
          .prepare('UPDATE transcript_deliveries SET sent=?,tracking=? WHERE id=?')
          .run(now, field(input.tracking, 'Tracking reference', true), id)
      if (['Delivered', 'Returned'].includes(action) && item.sent)
        return db
          .prepare('UPDATE transcript_deliveries SET closed=?,outcome=? WHERE id=?')
          .run(now, action, id)
    }
    deny()
  })
}
function summary(db, name) {
  const session = active(db)
  if (!session) return { name }
  const sid = session.id
  const scores = db
    .prepare(
      'SELECT round(avg(100.0*r.marks/e.totalMarks),1) mean,count(*) marks FROM exam_results r JOIN exams e ON e.id=r.examId WHERE e.sessionId=?',
    )
    .get(sid)
  const attendance = db
    .prepare(
      "SELECT round(avg(status<>'absent')*100,1) present FROM attendance WHERE sessionId=? AND status<>'excused'",
    )
    .get(sid)
  const totals = db
    .prepare(`SELECT type,sum(amountMinor) value FROM (${cashflow}) WHERE sessionId=? GROUP BY type`)
    .all(sid)
  const paid = db
    .prepare(
      'SELECT coalesce(sum(p.amountMinor),0) paid FROM payments p JOIN fees f ON f.id=p.feeId WHERE f.sessionId=? AND p.voided=0',
    )
    .get(sid)
  return {
    name,
    session: session.name,
    ...scores,
    ...attendance,
    ...paid,
    ...Object.fromEntries(totals.map((x) => [x.type, x.value])),
  }
}
export async function tools(db, user, input, ctx, hooks) {
  if (input.action === 'report') return { report: report(db, user, ctx, input.type, active(db)) }
  if (input.action === 'compare' && ctx.has('network') && !ctx.scope && primarySchool(db)) {
    const rows = [summary(db, 'Main school')]
    for (const site of db
      .prepare('SELECT name,code FROM network_schools WHERE enabled=1 ORDER BY name')
      .all()) {
      rows.push(await withSchool(db, site.code, (child) => summary(child, site.name)))
    }
    return { rows }
  }
  if (user.role === 'teacher' && ['evaluate', 'questions'].includes(input.action))
    return teacherDraft(db, user, input, hooks)
  deny()
}
