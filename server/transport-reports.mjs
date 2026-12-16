import { nextId, transaction } from './database.mjs'
import { delegation } from './control.mjs'
import { field, RequestError } from './validation.mjs'

// Keep the route, vehicle and reporter as they were at submission, even after a reassignment or deletion.
export const schema = `
  CREATE TABLE IF NOT EXISTS transport_reports (
    id TEXT PRIMARY KEY,
    routeId TEXT NOT NULL, routeName TEXT NOT NULL, vehicleName TEXT, plate TEXT,
    reporterId TEXT NOT NULL, reporterName TEXT NOT NULL,
    category TEXT NOT NULL, details TEXT NOT NULL, createdAt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','In review','Resolved')),
    note TEXT NOT NULL DEFAULT '', updatedAt TEXT, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS reports_by_transporter ON transport_reports(reporterId,routeId);
`

function reviewer(db, user) {
  if (user?.role !== 'admin') return false
  if (!user.id.startsWith('OFC-')) return true
  if (!db.prepare('SELECT 1 FROM office_members WHERE userId=? AND enabled=1').get(user.id)) return false
  return delegation(db, user).allowed.includes('journeys')
}

export function read(db, user) {
  const order = " ORDER BY r.status='Resolved',r.rowid DESC"
  if (reviewer(db, user))
    return { transportReports: db.prepare('SELECT r.* FROM transport_reports r' + order).all() }
  if (user?.role !== 'transporter') return {}
  const transportReports = db
    .prepare(
      `SELECT r.* FROM transport_reports r
     JOIN transporter_accounts a ON a.userId=r.reporterId AND a.enabled=1
     JOIN active_transporters t ON t.userId=a.userId AND t.routeId=r.routeId
     WHERE r.reporterId=?` + order,
    )
    .all(user.id)
  return { transportReports }
}

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new RequestError(label + ' is required.')
  const content = value.replace(/\r\n?/g, '\n').trim()
  if (content.length > 1000 || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(content))
    throw new RequestError(label + ' must contain up to 1,000 characters of plain text.')
  return content
}

function submit(db, user, input) {
  if (Object.keys(input).some((key) => !['routeId', 'vehicleId', 'category', 'details'].includes(key)))
    throw new RequestError('Unexpected report fields.')
  const routeId = field(input.routeId, 'Route', true)
  const route = db
    .prepare(
      `SELECT r.name, r.vehicleId, v.name vehicleName, v.plate, u.name reporterName
     FROM active_transporters t JOIN transporter_accounts a ON a.userId=t.userId
     JOIN users u ON u.id=a.userId JOIN routes r ON r.id=t.routeId
     LEFT JOIN vehicles v ON v.id=r.vehicleId
     WHERE t.userId=? AND t.routeId=? AND a.enabled=1 AND u.role='transporter'`,
    )
    .get(user.id, routeId)
  if (!route) throw new RequestError('Choose a route assigned to you.', 403)
  if (input.vehicleId !== undefined && input.vehicleId !== route.vehicleId)
    throw new RequestError('The assigned vehicle changed. Reload before submitting.', 409)
  if (!['Delay', 'Vehicle issue', 'Route issue', 'Other'].includes(input.category))
    throw new RequestError('Choose a report category.')
  const details = text(input.details, 'Details')
  db.prepare(
    `INSERT INTO transport_reports
     (id,routeId,routeName,vehicleName,plate,reporterId,reporterName,category,details,createdAt)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    nextId(db, 'transportreport'),
    routeId,
    route.name,
    route.vehicleName,
    route.plate,
    user.id,
    route.reporterName,
    input.category,
    details,
    new Date().toISOString(),
  )
}

function review(db, id, input) {
  if (Object.keys(input).some((key) => !['revision', 'status', 'note'].includes(key)))
    throw new RequestError('The original report cannot be edited.')
  const report = db.prepare('SELECT status,revision FROM transport_reports WHERE id=?').get(id)
  if (!report) throw new RequestError('Route report not found.', 404)
  if (report.status === 'Resolved' || input.revision !== report.revision)
    throw new RequestError('This report has changed. Reload to see its status.', 409)
  if (!['In review', 'Resolved'].includes(input.status)) throw new RequestError('Choose a report status.')
  const note = text(input.note, 'Response')
  db.prepare('UPDATE transport_reports SET status=?,note=?,updatedAt=?,revision=revision+1 WHERE id=?').run(
    input.status,
    note,
    new Date().toISOString(),
    id,
  )
}

export function edit(db, user, method, collection, id, input) {
  if (collection !== 'transportreports') throw new RequestError('Unknown endpoint.', 404)
  if (method === 'POST' && !id) {
    if (user?.role !== 'transporter') throw new RequestError('Transporter access required.', 403)
    return transaction(db, () => submit(db, user, input))
  }
  if (method === 'PATCH' && id) {
    if (!reviewer(db, user)) throw new RequestError('Transport review access required.', 403)
    return transaction(db, () => review(db, id, input))
  }
  throw new RequestError('Method not allowed.', 405)
}
