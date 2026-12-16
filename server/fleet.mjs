import { requireDeparture } from './shift-safety.mjs'
import * as traffic from './traffic.mjs'
import { delegation } from './control.mjs'
import { transporterRouteIds } from './connect.mjs'
import { transaction } from './sqlite.mjs'
import { RequestError, field, maxAmount } from './validation.mjs'

export const schema = `
 ${traffic.schema}
 CREATE TABLE IF NOT EXISTS fleet_log(
   id INTEGER PRIMARY KEY,vehicleId TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
   day TEXT NOT NULL,kind TEXT NOT NULL,km INTEGER NOT NULL,litres REAL NOT NULL,costMinor INTEGER NOT NULL,
   note TEXT NOT NULL,nextKm INTEGER,nextDay TEXT,actor TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS fleet_log_vehicle ON fleet_log(vehicleId,day,id);
 CREATE TABLE IF NOT EXISTS fleet_documents(
   vehicleId TEXT PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
   insurance TEXT NOT NULL,licence TEXT NOT NULL,revision INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS fleet_driver AFTER UPDATE OF driver ON vehicles
   WHEN NEW.driver IS NOT OLD.driver BEGIN
   UPDATE fleet_documents SET licence='',revision=revision+1 WHERE vehicleId=NEW.id;
 END;
 CREATE TABLE IF NOT EXISTS fleet_contact(id INTEGER PRIMARY KEY CHECK(id=1),phone TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS fleet_sos(
   id INTEGER PRIMARY KEY,routeId TEXT NOT NULL,routeName TEXT NOT NULL,reporter TEXT NOT NULL,
   created TEXT NOT NULL,note TEXT NOT NULL,acknowledged TEXT,respondedBy TEXT);
 CREATE TABLE IF NOT EXISTS fleet_backup(id INTEGER PRIMARY KEY CHECK(id=1),
   userId TEXT REFERENCES users(id) ON DELETE SET NULL, minutes INTEGER NOT NULL, revision INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS fleet_escalations(
   alertId INTEGER PRIMARY KEY REFERENCES fleet_sos(id) ON DELETE CASCADE,
   userId TEXT REFERENCES users(id) ON DELETE SET NULL, escalated TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS fleet_resolutions(
   alertId INTEGER PRIMARY KEY REFERENCES fleet_sos(id) ON DELETE CASCADE,
   actor TEXT NOT NULL, resolved TEXT NOT NULL,summary TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS fleet_rides(
   routeId TEXT NOT NULL,day TEXT NOT NULL,leg TEXT NOT NULL,studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   stopId TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,actor TEXT NOT NULL,
   PRIMARY KEY(routeId,day,leg,studentId));
 -- Existing schools may have multiple historical marks after rerouting. Preserve those records.
 CREATE INDEX IF NOT EXISTS fleet_student_day ON fleet_rides(studentId,day,leg);
 CREATE TABLE IF NOT EXISTS fleet_ride_places(
   routeId TEXT NOT NULL,day TEXT NOT NULL,leg TEXT NOT NULL,studentId TEXT NOT NULL,
   routeName TEXT NOT NULL,stopName TEXT NOT NULL, PRIMARY KEY(routeId,day,leg,studentId),
   FOREIGN KEY(routeId,day,leg,studentId) REFERENCES fleet_rides(routeId,day,leg,studentId) ON DELETE CASCADE);
 CREATE TRIGGER IF NOT EXISTS fleet_record_place AFTER INSERT ON fleet_rides BEGIN
   INSERT INTO fleet_ride_places SELECT NEW.routeId,NEW.day,NEW.leg,NEW.studentId,r.name,s.name
   FROM routes r JOIN stops s ON s.routeId=r.id WHERE r.id=NEW.routeId AND s.id=NEW.stopId;
 END;
 CREATE TABLE IF NOT EXISTS fleet_runs(
   routeId TEXT NOT NULL,day TEXT NOT NULL,leg TEXT NOT NULL,vehicle TEXT NOT NULL,closed TEXT NOT NULL,
   confirmed INTEGER NOT NULL,cancelled INTEGER NOT NULL,missing INTEGER NOT NULL,actor TEXT NOT NULL,
   PRIMARY KEY(routeId,day,leg));
 -- A transferred mark can be reconciled on a different route from its original stop.
 CREATE TABLE IF NOT EXISTS fleet_reconciled(
   studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   day TEXT NOT NULL,leg TEXT NOT NULL,routeId TEXT NOT NULL,PRIMARY KEY(studentId,day,leg),
   FOREIGN KEY(routeId,day,leg) REFERENCES fleet_runs(routeId,day,leg) ON DELETE CASCADE);
 -- Keep a summary even if GPS was switched off, a lease expired or short-lived dispatch rows were purged.
 -- Never copy coordinates or device leases into history.
 CREATE TABLE IF NOT EXISTS fleet_sessions(
   tripId TEXT PRIMARY KEY,routeId TEXT NOT NULL,leg TEXT,started INTEGER NOT NULL,lastFix INTEGER NOT NULL,
   arrivals INTEGER NOT NULL DEFAULT 0,pickups INTEGER NOT NULL DEFAULT 0,dropoffs INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS fleet_sessions_route ON fleet_sessions(routeId,started);
 CREATE TRIGGER IF NOT EXISTS fleet_start AFTER INSERT ON bus_positions BEGIN
   INSERT INTO fleet_sessions(tripId,routeId,started,lastFix) VALUES(NEW.id,NEW.routeId,NEW.startedAt,NEW.updatedAt);
 END;
 CREATE TRIGGER IF NOT EXISTS fleet_finish AFTER DELETE ON bus_positions BEGIN
   UPDATE fleet_sessions SET lastFix=OLD.updatedAt WHERE tripId=OLD.id;
 END;
 CREATE TRIGGER IF NOT EXISTS fleet_events AFTER INSERT ON dispatch_trips BEGIN
   UPDATE fleet_sessions SET arrivals=arrivals+(NEW.event='arrival'),
      pickups=pickups+(NEW.event='pickup'),dropoffs=dropoffs+(NEW.event='dropoff') WHERE tripId=NEW.tripId;
 END;
`
const date = (time = Date.now()) => new Date(time).toISOString().slice(0, 10)
const days = (n) => date(Date.now() + n * 86400000)
function check(ok, message, status = 400) {
  if (!ok) throw new RequestError(message, status)
}
function validDate(value) {
  check(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      date(value) === value,
    'Enter a valid date.',
  )
  return value
}
function access(db, user) {
  if (user?.role === 'transporter' || user?.role === 'parent') return true
  if (user?.role !== 'admin') return false
  const office = delegation(db, user)
  return !office || (!office.scope && office.allowed.includes('fleet'))
}
export function escalateSOS(db, now, enqueue) {
  const backup = db
    .prepare(
      `SELECT b.minutes, u.id, u.role FROM fleet_backup b JOIN users u ON u.id=b.userId WHERE u.password IS NOT NULL`,
    )
    .get()
  if (!backup || !eligible(db, backup)) return
  const alerts = db
    .prepare(
      `SELECT id FROM fleet_sos s WHERE acknowledged IS NULL AND created<=?
   AND NOT EXISTS (SELECT 1 FROM fleet_escalations e WHERE e.alertId=s.id)`,
    )
    .all(new Date(now - 60000 * backup.minutes).toISOString())
  for (const { id } of alerts) {
    db.prepare('INSERT INTO fleet_escalations VALUES(?,?,?)').run(id, backup.id, new Date(now).toISOString())
    enqueue(backup, id)
  }
}
function eligible(db, user) {
  if (user.role === 'teacher') return true
  if (user.role !== 'admin') return false
  try {
    return access(db, user)
  } catch {
    return false
  }
}
export function backupRespond(db, user, input) {
  check(user.role === 'teacher', 'Teacher access required.', 403)
  check(
    Number.isSafeInteger(input.alertId) &&
      db
        .prepare(
          `UPDATE fleet_sos SET acknowledged=?,respondedBy=?
    WHERE id=? AND acknowledged IS NULL AND EXISTS(SELECT 1 FROM fleet_escalations e WHERE e.alertId=fleet_sos.id AND e.userId=?)`,
        )
        .run(new Date().toISOString(), user.id, input.alertId, user.id).changes,
    'This SOS was already acknowledged or is unavailable.',
    409,
  )
}
function routes(db, user) {
  const scope =
    user.role === 'transporter'
      ? `r.id IN (${transporterRouteIds})`
      : user.role === 'parent'
        ? `EXISTS(SELECT 1 FROM riders b JOIN stops s ON s.id=b.stopId
    JOIN parent_students p ON p.studentId=b.studentId WHERE p.parentId=? AND s.routeId=r.id)`
        : '1'
  return db
    .prepare(
      `SELECT r.id,r.name,r.vehicleId,v.name vehicle FROM routes r LEFT JOIN vehicles v ON v.id=r.vehicleId WHERE ${scope} ORDER BY r.name`,
    )
    .all(...(user.role === 'admin' ? [] : [user.id]))
}
function vehicles(db, user) {
  const scoped = user.role === 'transporter'
  return db
    .prepare(
      `SELECT v.id,v.name,v.plate,v.driver,d.insurance,d.licence,coalesce(d.revision,0) revision
    FROM vehicles v LEFT JOIN fleet_documents d ON v.id=d.vehicleId
    ${scoped ? `WHERE v.id IN (SELECT vehicleId FROM routes WHERE id IN (${transporterRouteIds}))` : ''} ORDER BY v.name`,
    )
    .all(...(scoped ? [user.id] : []))
}

function distance(a, b) {
  const r = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

// Compare nearest-neighbour routing with the scheduled order. Without a fresh
// start location, keep the first scheduled visit. Never overwrite school times.
function plan(stops, leg, fix) {
  const scheduled = [...stops].sort(
    (a, b) =>
      (a[leg] || '99').localeCompare(b[leg] || '99') ||
      (leg === 'pickup' ? a.position - b.position : b.position - a.position),
  )
  const pinned = scheduled.every((s) => s.lat !== null)
  let order = scheduled,
    saved = 0
  if (pinned && scheduled.length > 1) {
    const pool = scheduled.slice()
    const candidate = fix ? [] : [pool.shift()]
    while (pool.length) {
      const start = candidate.at(-1) || fix
      let best = 0
      for (let i = 1; i < pool.length; i++)
        if (distance(start, pool[i]) < distance(start, pool[best])) best = i
      candidate.push(pool.splice(best, 1)[0])
    }
    const length = (list) =>
      list.reduce((sum, s, i) => sum + (i || fix ? distance(list[i - 1] || fix, s) : 0), 0)
    const improvement = length(scheduled) - length(candidate)
    if (improvement > 0.01) {
      order = candidate
      saved = Math.round(improvement * 100) / 100
    }
  }
  let previous = fix,
    minutes = 0
  const visits = order.map((stop) => {
    let eta = null
    if (fix && stop.lat !== null) {
      if (pinned) {
        minutes += (distance(previous, stop) * 60) / 25
        previous = stop
        eta = Math.ceil(minutes)
        minutes += 2
      } else eta = Math.ceil((distance(fix, stop) * 60) / 25)
    }
    return { id: stop.id, name: stop.name, time: stop[leg], eta }
  })
  return { visits, pinned, saved }
}

// An assignment determines who may see a rider. A mark belongs to one student, UTC day
// and direction, even when their bus or stop changes. Preserve its original place.
function riderMarks(db, user, routeId, enrolled, since) {
  const rows = db
    .prepare(
      `
    SELECT m.*,coalesce(p.routeName,old.name,m.routeId) routeName,coalesce(p.stopName,s.name,m.stopId) stopName,
      (EXISTS(SELECT 1 FROM fleet_runs x WHERE x.routeId=m.routeId AND x.day=m.day AND x.leg=m.leg)
      OR EXISTS(SELECT 1 FROM fleet_reconciled c WHERE c.studentId=m.studentId AND c.day=m.day AND c.leg=m.leg)) locked
    FROM riders b JOIN stops current ON current.id=b.stopId JOIN fleet_rides m ON m.studentId=b.studentId
    LEFT JOIN fleet_ride_places p ON (p.routeId,p.day,p.leg,p.studentId)=(m.routeId,m.day,m.leg,m.studentId)
    LEFT JOIN routes old ON old.id=m.routeId LEFT JOIN stops s ON s.id=m.stopId
    WHERE current.routeId=? AND m.day>=?
    ORDER BY m.day DESC, m.status='confirmed' DESC, m.status='cancelled' DESC, m.created DESC, m.rowid DESC
  `,
    )
    .all(routeId, since)
  const result = new Map()
  for (const m of rows) {
    const rider = enrolled.get(m.studentId)
    if (!rider) continue
    const other = m.routeId !== routeId
    const restricted = other && user.role === 'transporter'
    if (restricted && m.day < date()) continue
    const key = JSON.stringify([m.studentId, m.day, m.leg])
    if (result.has(key)) {
      // Never silently reverse a legacy conflict or show two entries as two passengers.
      result.get(key).locked = true
      continue
    }
    result.set(key, {
      day: m.day,
      leg: m.leg,
      studentId: m.studentId,
      status: m.status,
      created: m.created,
      stopId: restricted ? null : m.stopId,
      place: restricted ? 'Previous route' : (other ? m.routeName + ' · ' : '') + m.stopName,
      moved: other || rider.stopId !== m.stopId,
      locked: !!m.locked,
    })
  }
  return [...result.values()]
}

function routeView(db, user, route, alerts) {
  const parent = user.role === 'parent'
  const stops = db
    .prepare(
      `SELECT s.id,s.name,s.pickup,s.dropoff,s.position,p.lat,p.lon FROM stops s
   LEFT JOIN dispatch_sites p ON p.stopId=s.id AND p.routeId=s.routeId WHERE s.routeId=? ORDER BY s.position`,
    )
    .all(route.id)
  const riders = db
    .prepare(
      `SELECT b.studentId,b.stopId,u.name FROM riders b JOIN users u ON u.id=b.studentId
   JOIN stops s ON s.id=b.stopId WHERE s.routeId=? ${parent ? 'AND EXISTS(SELECT 1 FROM parent_students p WHERE p.studentId=b.studentId AND p.parentId=?)' : ''} ORDER BY u.name`,
    )
    .all(route.id, ...(parent ? [user.id] : []))
  const enrolled = new Map(riders.map((r) => [r.studentId, r]))
  const marks = riderMarks(db, user, route.id, enrolled, days(-90))
  const runs = db
    .prepare(
      'SELECT day,leg,vehicle,closed,confirmed,cancelled,missing FROM fleet_runs WHERE routeId=? AND day>=? ORDER BY closed DESC',
    )
    .all(route.id, days(-90))
  const row = db
    .prepare(
      'SELECT b.id,b.latitude lat,b.longitude lon,b.updatedAt,b.startedAt,b.accuracy,f.leg FROM current_bus_positions b LEFT JOIN fleet_sessions f ON f.tripId=b.id WHERE b.routeId=?',
    )
    .get(route.id)
  const expires = row ? Math.min(row.startedAt + 7200000, row.updatedAt + 75000) : 0
  const fix = expires > Date.now() && row.accuracy <= 500 ? row : null
  const plans = {}
  const assigned = new Set(
    db
      .prepare('SELECT DISTINCT b.stopId FROM riders b JOIN stops s ON s.id=b.stopId WHERE s.routeId=?')
      .all(route.id)
      .map((r) => r.stopId),
  )
  for (const leg of ['pickup', 'dropoff']) {
    const done = new Set(marks.filter((m) => m.leg === leg && m.day === date()).map((m) => m.studentId))
    const pending = new Set(riders.filter((r) => !done.has(r.studentId)).map((r) => r.stopId))
    // Families only receive their own stops. Compute estimates along the same
    // itinerary as the operator, then discard all unrelated stops and metrics.
    const active = parent
      ? new Set(
          db
            .prepare(
              `SELECT DISTINCT b.stopId FROM riders b JOIN stops s ON s.id=b.stopId
     WHERE s.routeId=? AND NOT EXISTS (SELECT 1 FROM fleet_rides f WHERE f.studentId=b.studentId AND f.leg=? AND day=?)`,
            )
            .all(route.id, leg, date())
            .map((r) => r.stopId),
        )
      : pending
    const liveFix = fix && (!fix.leg || fix.leg === leg) ? fix : null
    const result = plan(
      stops.filter((s) => active.has(s.id) || !assigned.has(s.id)),
      leg,
      liveFix,
    )
    traffic.applyTraffic(db, liveFix, leg, result, stops)
    const completed = plan(
      stops.filter((s) => assigned.has(s.id) && !active.has(s.id)),
      leg,
      null,
    )
    result.visits.push(...completed.visits.map((v) => ({ ...v, done: true })))
    if (parent) {
      result.visits = result.visits
        .filter((s) => riders.some((r) => r.stopId === s.id))
        .map((v) => (pending.has(v.id) ? v : { ...v, done: true, eta: null }))
      delete result.saved
    }
    plans[leg] = result
  }
  for (const m of marks.filter(
    (m) => m.day === date() && (parent ? m.status !== 'cancelled' : m.status === 'cancelled'),
  )) {
    alerts.push({
      key: m.created + m.studentId + m.leg,
      label: route.name + ' · ' + m.leg,
      detail: enrolled.get(m.studentId).name + ' · ' + m.status,
    })
  }
  const sessions = parent
    ? undefined
    : db
        .prepare(
          `SELECT f.tripId,f.leg,f.started,coalesce(b.updatedAt,f.lastFix) lastFix,f.arrivals,f.pickups,f.dropoffs
    FROM fleet_sessions f LEFT JOIN current_bus_positions b ON b.id=f.tripId WHERE f.routeId=? AND f.started>=? ORDER BY f.started DESC`,
        )
        .all(route.id, Date.parse(days(-90)))
  return {
    ...route,
    riders,
    marks,
    runs: parent ? runs.map(({ day, leg }) => ({ day, leg })) : runs,
    sessions,
    plans,
    liveLeg: expires > Date.now() ? row.leg : undefined,
    tripExpires: expires,
    shiftLeg:
      user.role === 'transporter'
        ? db.prepare('SELECT leg FROM active_shifts WHERE routeId=?').get(route.id)?.leg
        : undefined,
    expires: fix ? expires : 0,
    updated: fix?.updatedAt,
    signal: !row
      ? 'No live trip'
      : expires <= Date.now()
        ? 'Location expired'
        : !fix
          ? 'GPS accuracy too low'
          : 'GPS estimate',
  }
}

// The tracking endpoint has already authorized this route and accepted a fresh GPS fix.
export async function updateTraffic(db, id, send) {
  if (!traffic.trafficEnabled(db)) return
  const leg = db
    .prepare(
      'SELECT f.leg FROM current_bus_positions b JOIN fleet_sessions f ON b.id=f.tripId WHERE b.routeId=?',
    )
    .get(id)?.leg
  if (!leg) return
  const route = routeView(db, { role: 'admin' }, { id }, [])
  await traffic.refreshTraffic(db, id, leg, route.plans[leg].visits, send)
}

function vehicleView(db, vehicle, alerts) {
  const logs = db
    .prepare(
      'SELECT id,kind,day,km,litres,costMinor,note,nextKm,nextDay FROM fleet_log WHERE vehicleId=? ORDER BY day DESC,id DESC',
    )
    .all(vehicle.id)
  const km = logs[0]?.km ?? 0
  const reminders = []
  const remind = (label, detail) => {
    reminders.push(label + ' · ' + detail)
    alerts.push({ key: vehicle.id + label + detail, label: vehicle.name + ' · ' + label, detail })
  }
  const due = (label, day) => {
    if (day && day <= days(30)) remind(label, (day < date() ? 'Overdue since ' : 'Due ') + day)
  }
  due('Insurance', vehicle.insurance)
  due('Driver licence', vehicle.licence)
  for (const kind of ['Service', 'Inspection']) {
    const last = logs.find((l) => l.kind === kind)
    if (!last) continue
    due(kind, last.nextDay)
    if (last.nextKm && last.nextKm <= km + 500) remind(kind, 'Due at ' + last.nextKm + ' km')
  }
  return { ...vehicle, km, logs, reminders }
}

export function read(db, user) {
  if (!access(db, user)) return {}
  const list = routes(db, user)
  const alerts = []
  const fleet = { today: date(), alerts, routes: [], traffic: traffic.trafficEnabled(db) }
  if (user.role !== 'parent') {
    const admin = user.role === 'admin'
    const backup = db.prepare('SELECT userId,minutes,revision FROM fleet_backup').get() || {
      userId: null,
      minutes: 3,
      revision: 0,
    }
    const person =
      backup.userId &&
      db.prepare('SELECT id,role FROM users WHERE id=? AND password IS NOT NULL').get(backup.userId)
    const enabled = person && eligible(db, person)
    if (admin && !delegation(db, user)) {
      const choices = db
        .prepare(
          "SELECT id,role,name FROM users WHERE role IN ('admin','teacher') AND password IS NOT NULL ORDER BY name",
        )
        .all()
        .filter((u) => eligible(db, u))
      fleet.backup = { ...backup, choices }
    }
    fleet.sos = db
      .prepare(
        `SELECT s.id,s.routeId,s.routeName,s.created,s.note,s.acknowledged,b.escalated,r.resolved
         ${admin ? ',r.summary,s.respondedBy,r.actor AS closedBy,b.userId AS backupId,d.mailStatus,d.pushStatus' : ''}
         FROM fleet_sos s LEFT JOIN fleet_escalations b ON s.id=b.alertId
         LEFT JOIN fleet_resolutions r ON s.id=r.alertId
         LEFT JOIN dispatch_items d ON d.userId=b.userId AND d.code='sos-'||s.id
    WHERE (r.resolved IS NULL OR s.created>=?) ${admin ? '' : `AND s.reporter=? AND s.routeId IN (${transporterRouteIds})`} ORDER BY s.id DESC`,
      )
      .all(days(-90), ...(admin ? [] : [user.id, user.id]))
    for (const a of fleet.sos) {
      if (!a.acknowledged) {
        if (enabled && !a.escalated) a.backupDue = Date.parse(a.created) + backup.minutes * 60000
        alerts.push({
          key: 'sos' + a.id,
          label: (a.backupId === user.id ? 'Escalated SOS · ' : 'SOS · ') + a.routeName,
          detail: a.note || 'Urgent assistance requested',
        })
      }
    }
    if (admin || list.length)
      fleet.phone = db.prepare('SELECT phone FROM fleet_contact WHERE id=1').get()?.phone || ''
    fleet.vehicles = vehicles(db, user).map((v) => vehicleView(db, v, alerts))
  }
  fleet.routes = list.map((r) => routeView(db, user, r, alerts))
  return { fleet }
}

function log(db, user, vehicle, input) {
  const { day, kind, km, costMinor, note, litres, nextDay, nextKm } = input
  check(['Mileage', 'Fuel', 'Service', 'Inspection', 'Repair'].includes(kind), 'Choose an entry type.')
  check(validDate(day) <= date(), 'Choose today or a past date.')
  check(Number.isSafeInteger(km) && km >= 0 && km <= 9999999, 'Use a whole odometer reading in km.')
  const conflict = db
    .prepare('SELECT 1 FROM fleet_log WHERE vehicleId=? AND ((day<=? AND km>?) OR (day>? AND km<?))')
    .get(vehicle.id, day, km, day, km)
  check(!conflict, 'Check the odometer against the previous and following entries.', 409)
  check(Number.isSafeInteger(costMinor) && costMinor >= 0 && costMinor <= maxAmount, 'Enter a valid cost.')
  if (kind === 'Fuel')
    check(
      Number.isFinite(litres) && litres > 0 && litres <= 2000 && costMinor > 0,
      'Enter litres and fuel cost.',
    )
  const maintenance = ['Service', 'Inspection'].includes(kind)
  if (maintenance && nextDay) check(validDate(nextDay) > day, 'Choose a later due date.')
  if (maintenance && nextKm != null)
    check(
      Number.isInteger(nextKm) && nextKm > km && nextKm <= 9999999,
      'Next service must be at a higher reading.',
    )
  db.prepare(
    'INSERT INTO fleet_log(vehicleId,day,kind,km,litres,costMinor,note,nextKm,nextDay,actor) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(
    vehicle.id,
    day,
    kind,
    km,
    kind === 'Fuel' ? litres : 0,
    costMinor,
    field(note, 'Details', maintenance || kind === 'Repair', 400),
    maintenance ? (nextKm ?? null) : null,
    maintenance && nextDay ? nextDay : null,
    user.id,
  )
}

function checkOpen(db, routeId, day, leg) {
  check(
    !db.prepare('SELECT 1 FROM fleet_runs WHERE routeId=? AND day=? AND leg=?').get(routeId, day, leg),
    'This trip is closed.',
    409,
  )
}
function record(db, user, { routeId, day, leg, studentId, stopId }, status) {
  const parent = user.role === 'parent'
  const rider = db
    .prepare(
      `SELECT 1 FROM riders r JOIN stops s ON s.id=r.stopId WHERE s.routeId=? AND s.id=? AND r.studentId=?
   ${parent ? 'AND EXISTS(SELECT 1 FROM parent_students WHERE studentId=r.studentId AND parentId=?)' : ''}`,
    )
    .get(
      routeId,
      field(stopId, 'Stop', true),
      field(studentId, 'Student', true),
      ...(parent ? [user.id] : []),
    )
  check(rider, 'Choose a rider assigned to this stop.', 403)
  checkOpen(db, routeId, day, leg)
  // Both dispatch and the daily list hold a BEGIN IMMEDIATE transaction here.
  const key = [studentId, day, leg]
  const matches = db
    .prepare('SELECT status,routeId FROM fleet_rides WHERE studentId=? AND day=? AND leg=?')
    .all(...key)
  if (status === 'restore') {
    check(
      matches.length === 1 && matches[0].status === (parent ? 'cancelled' : 'no-show'),
      'This ride cannot be restored.',
      409,
    )
    checkOpen(db, matches[0].routeId, day, leg)
    check(
      !db.prepare('SELECT 1 FROM fleet_reconciled WHERE studentId=? AND day=? AND leg=?').get(...key),
      'This ride was already included in a closed trip.',
      409,
    )
    db.prepare('DELETE FROM fleet_rides WHERE studentId=? AND day=? AND leg=?').run(...key)
    return
  }
  check(!matches.length, 'This rider has already been accounted for. Check the daily list.', 409)
  db.prepare('INSERT INTO fleet_rides VALUES(?,?,?,?,?,?,?,?)').run(
    routeId,
    day,
    leg,
    studentId,
    stopId,
    status,
    new Date().toISOString(),
    user.id,
  )
}

// Called in dispatch's transaction after assignment, trip and event validation.
export function confirmDispatch(db, user, routeId, leg, studentId, stopId) {
  requireDeparture(
    db,
    routeId,
    db.prepare('SELECT vehicleId FROM routes WHERE id=?').get(routeId)?.vehicleId,
    leg,
  )
  record(db, user, { routeId, leg, studentId, stopId, day: date() }, 'confirmed')
}

function closeTrip(db, user, route, day, leg) {
  checkOpen(db, route.id, day, leg)
  const riders = db
    .prepare('SELECT b.studentId,b.stopId FROM riders b JOIN stops s ON b.stopId=s.id WHERE s.routeId=?')
    .all(route.id)
  const marks = riderMarks(db, user, route.id, new Map(riders.map((r) => [r.studentId, r])), day).filter(
    (m) => m.day === day && m.leg === leg,
  )
  check(
    riders.length && marks.length === riders.length,
    'Account for every assigned rider before closing the trip.',
    409,
  )
  const count = (status) => marks.filter((m) => !m.locked && m.status === status).length
  db.prepare('INSERT INTO fleet_runs VALUES (?,?,?,?,?,?,?,?,?)').run(
    route.id,
    day,
    leg,
    route.vehicle || '',
    new Date().toISOString(),
    count('confirmed'),
    count('cancelled'),
    count('no-show'),
    user.id,
  )
  const reconcile = db.prepare('INSERT INTO fleet_reconciled(studentId,day,leg,routeId) VALUES(?,?,?,?)')
  for (const m of marks) if (!m.locked) reconcile.run(m.studentId, day, leg, route.id)
}

export function edit(db, user, method, collection, id, input) {
  check(method === 'POST' && collection === 'fleet' && !id, 'Method not allowed.', 405)
  transaction(db, () => {
    check(access(db, user), 'Access denied.', 403)
    const { action, leg, day } = input
    const admin = user.role === 'admin',
      parent = user.role === 'parent'
    if (parent)
      check(['cancel', 'restore'].includes(action), 'Parent access is limited to linked rides.', 403)
    if (action === 'checkSOS') return // The dispatch check runs after this transaction.
    if (action === 'backup') {
      check(admin && !delegation(db, user), 'Full administrator access required.', 403)
      const current = db.prepare('SELECT revision FROM fleet_backup').get()?.revision || 0
      check(current === input.revision, 'Refresh the current backup settings.', 409)
      const target = input.userId
      if (target !== null) {
        const candidate = db
          .prepare('SELECT id,role FROM users WHERE id=? AND password IS NOT NULL')
          .get(field(target, 'Staff account', true))
        check(
          candidate && eligible(db, candidate),
          'Choose a teacher or a fleet administrator with an active login.',
        )
      }
      check([1, 2, 3, 5, 10, 15].includes(input.minutes), 'Choose a backup delay.')
      db.prepare('INSERT OR REPLACE INTO fleet_backup VALUES(1,?,?,?)').run(
        target,
        input.minutes,
        current + 1,
      )
      return
    }
    if (action === 'resolve') {
      check(admin, 'Office access required.', 403)
      check(
        Number.isSafeInteger(input.alertId) &&
          db
            .prepare(
              `INSERT OR IGNORE INTO fleet_resolutions
         SELECT id,?,?,? FROM fleet_sos WHERE id=? AND acknowledged IS NOT NULL`,
            )
            .run(
              user.id,
              new Date().toISOString(),
              field(input.summary, 'Resolution', true, 400),
              input.alertId,
            ).changes,
        'Choose an acknowledged SOS that is still open.',
        409,
      )
      return
    }
    if (action === 'contact') {
      check(admin, 'Office access required.', 403)
      const phone = field(input.phone, 'School phone', true, 32).replace(/[\s().-]/g, '')
      check(/^\+?\d{7,15}$/.test(phone), 'Enter a school phone number with 7 to 15 digits.')
      db.prepare('INSERT OR REPLACE INTO fleet_contact VALUES(1,?)').run(phone)
      return
    }
    if (action === 'acknowledge') {
      check(admin, 'Office access required.', 403)
      check(
        Number.isInteger(input.alertId) &&
          db
            .prepare('UPDATE fleet_sos SET acknowledged=?, respondedBy=? WHERE id=? AND acknowledged IS NULL')
            .run(new Date().toISOString(), user.id, input.alertId).changes,
        'This SOS was already acknowledged or is unavailable.',
        409,
      )
      return
    }
    if (action === 'log' || action === 'documents') {
      const vehicle = vehicles(db, user).find((v) => v.id === input.vehicleId)
      check(vehicle, 'Vehicle unavailable.', 403)
      if (action === 'log') return log(db, user, vehicle, input)
      check(
        vehicle.revision === input.revision && vehicle.driver === input.driver,
        'Vehicle details changed. Reload and check the driver.',
        409,
      )
      const insurance = input.insurance === '' ? '' : validDate(input.insurance)
      const licence = input.licence === '' ? '' : validDate(input.licence)
      check(!licence || vehicle.driver, 'Assign a driver in Transport before adding a licence.')
      db.prepare('INSERT OR REPLACE INTO fleet_documents VALUES(?,?,?,?)').run(
        vehicle.id,
        insurance,
        licence,
        vehicle.revision + 1,
      )
      return
    }
    const route = routes(db, user).find((r) => r.id === input.routeId)
    check(route, 'Route unavailable.', 403)
    if (action === 'sos') {
      check(user.role === 'transporter', 'Transporter access required.', 403)
      check(
        !db
          .prepare('SELECT 1 FROM fleet_sos WHERE reporter=? AND routeId=? AND acknowledged IS NULL')
          .get(user.id, route.id),
        'An SOS is already open for this route. Call the school directly.',
        409,
      )
      db.prepare('INSERT INTO fleet_sos(routeId,routeName,reporter,created,note) VALUES (?,?,?,?,?)').run(
        route.id,
        route.name,
        user.id,
        new Date().toISOString(),
        field(input.note, 'Details', false, 250),
      )
      return
    }
    check(['pickup', 'dropoff'].includes(leg), 'Choose pickup or drop-off.')
    check(validDate(day) >= date() && (parent || day === date()), 'Choose a valid trip date.')
    if (!parent)
      check(input.vehicleId === route.vehicleId && route.vehicleId, 'Check the current vehicle.', 409)
    if (user.role === 'transporter') {
      const shift = db.prepare('SELECT leg FROM active_shifts WHERE routeId=?').get(route.id)
      check(!shift || shift.leg === leg, 'This trip is outside your shift.', 403)
    }
    if (!parent) {
      const now = Date.now()
      const trip = db
        .prepare(
          `SELECT f.leg FROM current_bus_positions b JOIN fleet_sessions f ON f.tripId=b.id
        WHERE b.routeId=? AND b.updatedAt>? AND b.startedAt>?`,
        )
        .get(route.id, now - 75000, now - 7200000)
      check(!trip?.leg || trip.leg === leg, 'Use the current trip direction or end GPS sharing first.', 409)
    }
    if (action === 'confirm') requireDeparture(db, route.id, route.vehicleId, leg)
    if (action === 'close') return closeTrip(db, user, route, day, leg)
    check(
      (parent ? ['cancel', 'restore'] : ['confirm', 'no-show', 'restore']).includes(action),
      'Action unavailable.',
      403,
    )
    record(
      db,
      user,
      input,
      { cancel: 'cancelled', restore: 'restore', confirm: 'confirmed', 'no-show': 'no-show' }[action],
    )
  })
}
