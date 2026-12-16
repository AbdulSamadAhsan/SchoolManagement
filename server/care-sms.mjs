import { field, RequestError } from './validation.mjs'
import { transaction } from './sqlite.mjs'
import { services, schoolServices, siteId } from './school-scope.mjs'

// The attendance register is updated by both teachers and administrators. Queue
// new absences inside the same transaction, including multi-student edits.
function trigger(name, action, condition) {
  return `
    CREATE TRIGGER IF NOT EXISTS absence_${name} AFTER ${action} ON attendance
    WHEN NEW.status='absent' AND ${condition} AND NEW.date=date('now')
      AND EXISTS (SELECT 1 FROM academic_sessions WHERE id=NEW.sessionId AND active=1)
      AND EXISTS (SELECT 1 FROM absence_settings WHERE enabled=1)
    BEGIN
      INSERT INTO absence_log(parentId,studentId,studentName,sessionId,date,ending,status)
      SELECT p.parentId,NEW.studentId,u.name,NEW.sessionId,NEW.date,substr(p.phone,-4),'Pending'
      FROM absence_phones p JOIN parent_students ps ON ps.parentId=p.parentId
      JOIN users u ON u.id=ps.studentId
      WHERE ps.studentId=NEW.studentId AND p.enabled=1 AND NOT EXISTS (
        SELECT 1 FROM absence_log l WHERE l.studentId=NEW.studentId AND l.parentId=p.parentId AND l.date=NEW.date
      );
    END;
  `
}

export const schema = `
  CREATE TABLE IF NOT EXISTS absence_settings (
    id INTEGER PRIMARY KEY CHECK(id=1),
    enabled INTEGER NOT NULL,
    revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS absence_phones (
    parentId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    changed TEXT NOT NULL,
    revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS absence_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parentId TEXT NOT NULL,
    studentId TEXT NOT NULL,
    studentName TEXT NOT NULL,
    sessionId TEXT NOT NULL,
    date TEXT NOT NULL,
    ending TEXT NOT NULL,
    status TEXT NOT NULL,
    created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(studentId,parentId,date)
  );
  CREATE TABLE IF NOT EXISTS absence_receipts(
    id INTEGER PRIMARY KEY REFERENCES absence_log(id),
    sid TEXT NOT NULL
  );
  ${trigger('added', 'INSERT', '1')}
  ${trigger('changed', 'UPDATE OF status', "OLD.status <> 'absent'")}
`

function settings(db) {
  return db.prepare('SELECT enabled, revision FROM absence_settings').get() || { enabled: 0, revision: 0 }
}

function mode(db) {
  if (db.prepare('SELECT mode FROM school').get()?.mode !== 'live') return 'Demo'
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM_NUMBER: phone } = services(db)
  return /^AC[a-f\d]{32}$/i.test(sid || '') && token && /^\+[1-9]\d{7,14}$/.test(phone || '')
    ? 'Live'
    : 'Not configured'
}

export function readAlerts(db, user) {
  const admin = user.role === 'admin'
  const config = settings(db)
  const phone =
    !admin && db.prepare('SELECT phone, enabled, revision FROM absence_phones WHERE parentId=?').get(user.id)
  const count = db.prepare('SELECT count(*) AS n FROM absence_phones WHERE enabled=1').get().n
  const log = db
    .prepare(
      `
    SELECT l.id,l.studentName,l.date,l.ending,l.status,l.created,p.name AS parentName
    FROM absence_log l LEFT JOIN users p ON p.id=l.parentId
    WHERE ? OR (l.parentId=? AND EXISTS(SELECT 1 FROM parent_students ps WHERE ps.studentId=l.studentId AND ps.parentId=l.parentId))
    ORDER BY l.id DESC LIMIT 150
  `,
    )
    .all(Number(admin), user.id)
  return {
    mode: mode(db),
    enabled: !!config.enabled,
    log,
    ...(admin
      ? { revision: config.revision, count }
      : { phone: phone?.phone || '', enrolled: !!phone?.enabled, revision: phone?.revision || 0 }),
  }
}

export function preferences(db, user, input) {
  if (typeof input.enabled !== 'boolean') throw new RequestError('Choose whether to receive alerts.')
  if (user.role === 'admin') {
    if (settings(db).revision !== input.revision)
      throw new RequestError('Settings changed. Refresh to review them.', 409)
    db.prepare(
      `
      INSERT INTO absence_settings VALUES(1,?,1)
      ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, revision=revision+1
    `,
    ).run(Number(input.enabled))
    return
  }
  if (user.role !== 'parent') throw new RequestError('Parent access required.', 403)
  const current = db.prepare('SELECT revision FROM absence_phones WHERE parentId=?').get(user.id)
  if ((current?.revision || 0) !== input.revision)
    throw new RequestError('Settings changed. Refresh to review them.', 409)
  const phone = input.enabled ? field(input.phone, 'Mobile number', true, 32).replace(/[() \-]/g, '') : ''
  if (input.enabled && !/^\+[1-9]\d{7,14}$/.test(phone))
    throw new RequestError('Use an international mobile number starting with + and a country code.')
  db.prepare(
    `
    INSERT INTO absence_phones VALUES(?,?,?,?,1)
    ON CONFLICT(parentId) DO UPDATE SET phone=excluded.phone, enabled=excluded.enabled, changed=excluded.changed, revision=revision+1
  `,
  ).run(user.id, phone, Number(input.enabled), new Date().toISOString())
}

export function claimAlerts(db) {
  return transaction(db, () => {
    const channel = mode(db)
    const jobs = db
      .prepare(
        `
      SELECT l.id,l.date,p.phone FROM absence_log l JOIN absence_phones p ON p.parentId=l.parentId
      JOIN parent_students ps ON ps.parentId=l.parentId AND ps.studentId=l.studentId
      JOIN attendance a ON a.sessionId=l.sessionId AND a.date=l.date AND a.studentId=l.studentId
      WHERE l.status='Pending' AND a.status='absent' AND l.date=date('now') AND p.enabled=1
        AND substr(p.phone,-4)=l.ending AND EXISTS (SELECT 1 FROM absence_settings WHERE enabled=1)
    `,
      )
      .all()
    if (!jobs.length && !db.prepare("SELECT 1 FROM absence_log WHERE status='Pending'").get()) return []
    const claim = db.prepare("UPDATE absence_log SET status=? WHERE id=? AND status='Pending'")
    for (const j of jobs) claim.run(channel === 'Live' ? 'Submitting' : channel, j.id)
    db.exec("UPDATE absence_log SET status='Skipped' WHERE status='Pending'")
    return channel === 'Live' ? jobs : []
  })
}

function deliveryStatus(status) {
  if (status === 'delivered' || status === 'read') return 'Delivered'
  if (status === 'sent') return 'Sent'
  if (status === 'undelivered') return 'Undelivered'
  if (status === 'failed' || status === 'canceled') return 'Failed'
  return 'Accepted'
}

export async function checkDelivery(db, user, id, send = fetch) {
  if (user.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (!Number.isSafeInteger(id)) throw new RequestError('Invalid alert.')
  const message = db
    .prepare(
      `
    SELECT r.sid FROM absence_receipts r JOIN absence_log l ON l.id=r.id
    WHERE r.id=? AND l.status IN ('Accepted','Sent')
  `,
    )
    .get(id)
  if (!message || mode(db) !== 'Live') throw new RequestError('Delivery status unavailable.', 409)
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token } = services(db)
  let receipt
  try {
    const response = await send(
      'https://api.twilio.com/2010-04-01/Accounts/' + sid + '/Messages/' + message.sid + '.json',
      {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64') },
      },
    )
    if (response.ok) receipt = await response.json()
  } catch {}
  if (receipt?.sid !== message.sid) throw new RequestError('Could not check delivery. Try again later.', 502)
  transaction(db, () =>
    db
      .prepare("UPDATE absence_log SET status=? WHERE id=? AND status IN ('Accepted','Sent')")
      .run(deliveryStatus(receipt.status), id),
  )
}

async function submit(job, send, site) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM_NUMBER: from } = schoolServices(site)
  if (site && (!sid || !token || !from)) return { status: 'Failed' }
  try {
    const response = await send('https://api.twilio.com/2010-04-01/Accounts/' + sid + '/Messages.json', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64') },
      body: new URLSearchParams({
        To: job.phone,
        From: from,
        Body:
          'Classwell attendance alert. A student linked to your account was marked absent on ' +
          job.date +
          '. Sign in for details. Manage alerts in Absence alerts.',
      }),
    })
    if (!response.ok) return { status: 'Failed' }
    const receipt = await response.json()
    if (!/^(?:SM|MM)[0-9a-f]{32}$/i.test(receipt.sid || '')) return { status: 'Unknown' }
    return { sid: receipt.sid, status: deliveryStatus(receipt.status) }
  } catch {
    // A timeout may occur after acceptance. Never retry a paid message blindly.
    return { status: 'Unknown' }
  }
}

export async function sendAlerts(jobs, send = fetch, site = '') {
  const result = []
  for (let index = 0; index < jobs.length; index += 8) {
    await Promise.all(
      jobs.slice(index, index + 8).map(async (job) => {
        result.push({ id: job.id, ...(await submit(job, send, site)) })
      }),
    )
  }
  return result
}

export function recordAlerts(db, results) {
  transaction(db, () => {
    const statement = db.prepare("UPDATE absence_log SET status=? WHERE id=? AND status='Submitting'")
    const receipt = db.prepare('INSERT INTO absence_receipts VALUES(?,?)')
    for (const result of results) {
      const { changes } = statement.run(result.status, result.id)
      if (changes && result.sid) receipt.run(result.id, result.sid)
    }
  })
}

export async function deliverAlerts(db, jobs, send) {
  if (mode(db) !== 'Live' || !jobs.length) return
  recordAlerts(db, await sendAlerts(jobs, send, siteId(db)))
}
