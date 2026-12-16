import { check, permit, fresh, instant, note } from './safety-base.mjs'
import { field, RequestError } from './validation.mjs'

// Keep permanent assignments intact. The live view expires cover even if no job runs.
export const schema = `
 CREATE TABLE IF NOT EXISTS driver_shifts(
   id INTEGER PRIMARY KEY, routeId TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
   driverId TEXT NOT NULL REFERENCES transporter_accounts(userId) ON DELETE CASCADE,
   starts TEXT NOT NULL, ends TEXT NOT NULL, leg TEXT NOT NULL, handover TEXT NOT NULL, author TEXT NOT NULL,
   accepted TEXT, cancelled TEXT, cancelledBy TEXT);
 CREATE INDEX IF NOT EXISTS shift_starts ON driver_shifts(routeId, starts, ends) WHERE cancelled IS NULL;
 CREATE VIEW IF NOT EXISTS active_shifts AS
   SELECT * FROM driver_shifts WHERE cancelled IS NULL AND starts<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   AND ends>strftime('%Y-%m-%dT%H:%M:%fZ','now');
 CREATE VIEW IF NOT EXISTS active_transporters AS
   SELECT t.userId,t.routeId FROM transporter_routes t JOIN transporter_accounts a ON a.userId=t.userId
   WHERE a.enabled=1 AND NOT EXISTS (SELECT 1 FROM active_shifts s WHERE s.routeId=t.routeId)
   UNION ALL SELECT s.driverId,s.routeId FROM active_shifts s JOIN transporter_accounts a ON a.userId=s.driverId WHERE a.enabled=1;
 CREATE TRIGGER IF NOT EXISTS disable_cover AFTER UPDATE OF enabled ON transporter_accounts
 WHEN NEW.enabled=0 AND OLD.enabled=1 BEGIN
   DELETE FROM bus_positions WHERE routeId IN (SELECT routeId FROM active_shifts WHERE driverId=NEW.userId);
   UPDATE driver_shifts SET cancelled=strftime('%Y-%m-%dT%H:%M:%fZ','now'),cancelledBy='Account disabled'
     WHERE driverId=NEW.userId AND cancelled IS NULL AND ends>strftime('%Y-%m-%dT%H:%M:%fZ','now');
 END;
 -- Never let a driver inherit a live GPS lease from a different shift.
 CREATE TABLE IF NOT EXISTS trip_shifts(
   tripId TEXT PRIMARY KEY REFERENCES bus_positions(id) ON DELETE CASCADE,
   shiftId INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS trip_shift_start AFTER INSERT ON bus_positions BEGIN
   INSERT INTO trip_shifts SELECT NEW.id,id FROM active_shifts WHERE routeId=NEW.routeId;
 END;
 CREATE VIEW IF NOT EXISTS current_bus_positions AS
   SELECT b.* FROM bus_positions b LEFT JOIN trip_shifts t ON t.tripId=b.id
   LEFT JOIN active_shifts s ON s.routeId=b.routeId WHERE s.id IS t.shiftId;
 CREATE TABLE IF NOT EXISTS vehicle_checks(
   id INTEGER PRIMARY KEY, routeId TEXT NOT NULL, vehicleId TEXT NOT NULL, leg TEXT NOT NULL,
   driverId TEXT, shiftId INTEGER, created TEXT NOT NULL, author TEXT NOT NULL, checks TEXT NOT NULL,
   defect TEXT, clearance TEXT, cleared TEXT, clearedBy TEXT);
 CREATE INDEX IF NOT EXISTS vehicle_checks_lookup ON vehicle_checks(vehicleId,created);
 CREATE TABLE IF NOT EXISTS inspection_routes(routeId TEXT PRIMARY KEY REFERENCES routes(id) ON DELETE CASCADE);
`

const items = ['Brakes', 'Tyres', 'Lights and signals', 'Seat belts', 'Emergency exits', 'First aid kit']
function canDrive(db, user, routeId) {
  return !!db.prepare('SELECT 1 FROM active_transporters WHERE routeId=? AND userId=?').get(routeId, user.id)
}
function status(db, routeId, vehicleId, leg) {
  const current = db
    .prepare(
      `SELECT s.id,s.accepted,s.leg,t.userId FROM routes r LEFT JOIN active_shifts s ON s.routeId=r.id
    LEFT JOIN active_transporters t ON t.routeId=r.id WHERE r.id=?`,
    )
    .get(routeId)
  if (!vehicleId) return 'Assign a vehicle'
  if (current.id && current.leg !== leg) return 'Outside assigned shift'
  if (
    db
      .prepare('SELECT 1 FROM vehicle_checks WHERE vehicleId=? AND defect IS NOT NULL AND cleared IS NULL')
      .get(vehicleId)
  )
    return 'Defect awaiting clearance'
  if (current.id && !current.accepted) return 'Driver must accept handover'
  if (
    !current.id &&
    !db.prepare('SELECT 1 FROM inspection_routes WHERE routeId=?').get(routeId) &&
    !db.prepare('SELECT 1 FROM vehicle_checks WHERE vehicleId=? AND defect IS NOT NULL').get(vehicleId)
  )
    return 'Optional'
  const passed = db
    .prepare(
      `SELECT 1 FROM vehicle_checks c WHERE c.routeId=? AND c.vehicleId=? AND c.leg=? AND c.driverId IS ?
    AND c.shiftId IS ? AND c.created>=date('now') AND c.defect IS NULL AND NOT EXISTS(
      SELECT 1 FROM vehicle_checks d WHERE d.vehicleId=c.vehicleId AND d.cleared IS NOT NULL AND (d.id>c.id OR d.cleared>c.created))`,
    )
    .get(routeId, vehicleId, leg ?? '', current.userId, current.id)
  return passed ? 'Ready' : 'Pre-trip check required'
}
export function requireDeparture(db, routeId, vehicleId, leg) {
  const message = status(db, routeId, vehicleId, leg)
  check(['Ready', 'Optional'].includes(message), message + '. Open the shift roster before departure.', 409)
}
export function roster(db, user, manager) {
  const drivers = manager
    ? db
        .prepare(
          `SELECT u.id,u.name FROM users u JOIN transporter_accounts a ON a.userId=u.id
    WHERE a.enabled=1 ORDER BY u.name`,
        )
        .all()
    : undefined
  const routes = db
    .prepare(
      `SELECT r.id,r.name,r.vehicleId,v.name vehicle,v.plate,u.name driver,b.name regular
    FROM routes r LEFT JOIN vehicles v ON v.id=r.vehicleId LEFT JOIN active_transporters a ON a.routeId=r.id
    LEFT JOIN users u ON u.id=a.userId LEFT JOIN transporter_routes t ON t.routeId=r.id LEFT JOIN users b ON b.id=t.userId
    WHERE ? OR a.userId=? ORDER BY r.name`,
    )
    .all(+manager, user.id)
  for (const r of routes) {
    r.pickup = status(db, r.id, r.vehicleId, 'pickup')
    r.dropoff = status(db, r.id, r.vehicleId, 'dropoff')
    r.history = db
      .prepare(`SELECT * FROM vehicle_checks WHERE vehicleId=? AND (? OR routeId=?) ORDER BY id DESC`)
      .all(r.vehicleId, +manager, r.id)
  }
  const shifts = db
    .prepare(
      `SELECT s.*,u.name driver,r.name route,t.userId IS NOT s.driverId AS substitute
    FROM driver_shifts s JOIN users u ON u.id=s.driverId JOIN routes r ON r.id=s.routeId
    LEFT JOIN transporter_routes t ON t.routeId=s.routeId WHERE ? OR (s.driverId=? AND EXISTS(
    SELECT 1 FROM transporter_accounts a WHERE a.userId=s.driverId AND a.enabled=1)) ORDER BY s.ends DESC`,
    )
    .all(+manager, user.id)
  return { items, routes, drivers, shifts }
}

export function changeRoster(db, user, input, manager, author, now) {
  const { action, id } = input
  if (action === 'cancelShift' || action === 'accept') {
    const shift = db.prepare('SELECT * FROM driver_shifts WHERE id=?').get(id ?? 0)
    permit(
      action === 'cancelShift'
        ? manager
        : user.role === 'transporter' && shift?.driverId === user.id && canDrive(db, user, shift.routeId),
    )
    fresh(shift && !shift.cancelled && shift.ends > now)
    if (action === 'accept') {
      fresh(!shift.accepted && shift.starts <= now)
      db.prepare('UPDATE driver_shifts SET accepted=? WHERE id=?').run(now, id)
    } else {
      db.prepare('UPDATE driver_shifts SET cancelled=?,cancelledBy=? WHERE id=?').run(now, author, id)
      if (shift.starts <= now) db.prepare('DELETE FROM bus_positions WHERE routeId=?').run(shift.routeId)
    }
    return
  }
  if (action === 'clear') {
    permit(manager)
    fresh(
      db
        .prepare(
          'UPDATE vehicle_checks SET clearance=?,cleared=?,clearedBy=? WHERE id=? AND defect IS NOT NULL AND cleared IS NULL',
        )
        .run(note(input.clearance, 'Repair and verification'), now, author, id ?? 0).changes,
    )
    return
  }
  const routeId = field(input.routeId, 'Route', true)
  permit(manager || canDrive(db, user, routeId))
  const route = db
    .prepare(
      'SELECT r.vehicleId,t.userId,s.id shiftId,s.leg FROM routes r LEFT JOIN active_transporters t ON t.routeId=r.id LEFT JOIN active_shifts s ON s.routeId=r.id WHERE r.id=?',
    )
    .get(routeId)
  fresh(route)
  if (action === 'shift') {
    permit(manager)
    const starts = input.starts === 'now' ? now : instant(input.starts, 'Start')
    const ends = instant(input.ends, 'End')
    check(
      starts >= now && ends > starts && Date.parse(ends) - Date.parse(starts) <= 24 * 3600000,
      'Choose a future shift of up to 24 hours or start now.',
    )
    const driver = field(input.driverId, 'Driver', true)
    fresh(db.prepare('SELECT 1 FROM transporter_accounts WHERE userId=? AND enabled=1').get(driver))
    check(
      !db
        .prepare(
          `SELECT 1 FROM driver_shifts WHERE cancelled IS NULL AND (routeId=? OR driverId=?) AND starts<? AND ends>?`,
        )
        .get(routeId, driver, ends, starts),
      'There is an overlapping shift for this driver or route.',
      409,
    )
    check(['pickup', 'dropoff'].includes(input.leg), 'Choose a pickup or drop-off shift.')
    db.prepare(
      'INSERT INTO driver_shifts(routeId,driverId,starts,ends,leg,handover,author) VALUES(?,?,?,?,?,?,?)',
    ).run(routeId, driver, starts, ends, input.leg, note(input.handover, 'Handover'), author)
    if (starts === now) db.prepare('DELETE FROM bus_positions WHERE routeId=?').run(routeId)
    return
  }
  if (action === 'require') {
    permit(manager)
    db.prepare('INSERT OR IGNORE INTO inspection_routes VALUES(?)').run(routeId)
    return
  }
  if (action !== 'inspect') throw new RequestError('Unknown roster action.')
  const { vehicleId, leg, checks } = input
  fresh(route.vehicleId && route.vehicleId === vehicleId)
  check(
    ['pickup', 'dropoff'].includes(leg) && (!route.shiftId || route.leg === leg),
    'Choose the assigned leg.',
  )
  check(
    Array.isArray(checks) &&
      checks.length === items.length &&
      checks.every((x) => ['Pass', 'Fail'].includes(x)),
    'Complete all checks.',
  )
  const failed = checks.includes('Fail')
  if (!failed)
    check(
      !db
        .prepare('SELECT 1 FROM vehicle_checks WHERE vehicleId=? AND defect IS NOT NULL AND cleared IS NULL')
        .get(vehicleId),
      'Resolve open defects before reinspection.',
      409,
    )
  db.prepare('INSERT OR IGNORE INTO inspection_routes VALUES(?)').run(routeId)
  db.prepare(
    `INSERT INTO vehicle_checks(routeId,vehicleId,leg,driverId,shiftId,created,author,checks,defect) VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    routeId,
    vehicleId,
    leg,
    route.userId,
    route.shiftId,
    now,
    author,
    JSON.stringify(checks),
    failed ? note(input.defect, 'Defect') : null,
  )
}
