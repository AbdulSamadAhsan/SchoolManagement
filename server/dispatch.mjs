import { field, RequestError } from './validation.mjs'
import { transaction } from './sqlite.mjs'
import { schedulerEnabled } from './school-scope.mjs'
import { channels, validateSubscription, preview } from './dispatch-delivery.mjs'
import { transporterRouteIds } from './connect.mjs'
import { confirmDispatch } from './fleet.mjs'
import { balances } from './online.mjs'
import { read as settings } from './settings.mjs'
export { deliver } from './dispatch-delivery.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS dispatch_control(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS dispatch_preferences(
 userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, prefs TEXT NOT NULL, revision INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS dispatch_devices(
 userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,endpoint TEXT UNIQUE NOT NULL,subscription TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS dispatch_items(
 id INTEGER PRIMARY KEY AUTOINCREMENT,userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 studentId TEXT REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL,topic TEXT NOT NULL,
 detail TEXT NOT NULL,created TEXT NOT NULL,inApp INTEGER NOT NULL, mailStatus TEXT NOT NULL,pushStatus TEXT NOT NULL,
 workId TEXT REFERENCES coursework(id) ON DELETE CASCADE, stopId TEXT,noticeId TEXT REFERENCES notices(id) ON DELETE CASCADE,
 seen INTEGER NOT NULL DEFAULT 0, UNIQUE(userId,code));
 CREATE INDEX IF NOT EXISTS dispatch_latest ON dispatch_items(userId,id DESC);
 CREATE INDEX IF NOT EXISTS dispatch_unsent ON dispatch_items(id) WHERE mailStatus='Pending' OR pushStatus='Pending';
 CREATE TABLE IF NOT EXISTS dispatch_sites(
 stopId TEXT PRIMARY KEY, routeId TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,lat REAL NOT NULL, lon REAL NOT NULL,radius INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS dispatch_trips(
 tripId TEXT NOT NULL, stopId TEXT NOT NULL,studentId TEXT NOT NULL,event TEXT NOT NULL,created TEXT NOT NULL,
 PRIMARY KEY(tripId,stopId,studentId,event));
 CREATE TRIGGER IF NOT EXISTS dispatch_unlink AFTER DELETE ON parent_students BEGIN
   DELETE FROM dispatch_items WHERE userId=OLD.parentId AND studentId=OLD.studentId;
 END;
 CREATE TRIGGER IF NOT EXISTS dispatch_revoke AFTER UPDATE OF email,password ON users WHEN OLD.email IS NOT NEW.email OR OLD.password IS NOT NEW.password BEGIN
   DELETE FROM dispatch_devices WHERE userId=NEW.id;
   DELETE FROM dispatch_preferences WHERE userId=NEW.id;
   UPDATE dispatch_items SET mailStatus=CASE WHEN mailStatus='Pending' THEN 'Skipped' ELSE mailStatus END,
   pushStatus=CASE WHEN pushStatus='Pending' THEN 'Skipped' ELSE pushStatus END WHERE userId=NEW.id;
 END;
`

const date = (time) => new Date(time).toISOString().slice(0, 10)
const day = 86400000
const allowed = (user) =>
  user && !user.id.startsWith('OFC-') && ['student', 'teacher', 'parent', 'admin'].includes(user.role)
const requireAdmin = (user) => {
  if (user.role !== 'admin') throw new RequestError('Administrator access required.', 403)
}
const ensure = (yes, message, status = 400) => {
  if (!yes) throw new RequestError(message, status)
}
function prefs(db, user) {
  const row = db.prepare('SELECT prefs,revision FROM dispatch_preferences WHERE userId=?').get(user.id)
  const saved = row ? JSON.parse(row.prefs) : {}
  return {
    revision: row?.revision || 0,
    inApp: true,
    email: false,
    push: false,
    notices: true,
    ...(user.role === 'admin' ? {} : { homework: true, lead: 1 }),
    ...(['student', 'parent'].includes(user.role) ? { fees: true } : {}),
    ...(user.role === 'parent'
      ? { arrival: true, pickup: true, dropoff: true, weekly: false, monthly: false }
      : {}),
    ...saved,
  }
}
function savePrefs(db, user, input) {
  const current = prefs(db, user)
  ensure(current.revision === input.revision, 'Reload the latest preferences.', 409)
  const options = {}
  for (const key of Object.keys(current)) {
    if (key === 'revision') continue
    const val = input[key] ?? current[key]
    ensure(
      key === 'lead' ? [0, 1, 3, 7].includes(val) : typeof val === 'boolean',
      'Invalid notification preference.',
    )
    options[key] = val
  }
  const state = channels(db)
  if (options.email && !current.email) {
    ensure(['Demo', 'Live'].includes(state.email), 'Email delivery is unavailable.')
    ensure(
      db.prepare('SELECT email FROM users WHERE id=?').get(user.id)?.email,
      'Add an account email first.',
    )
  }
  if (options.push && !current.push)
    ensure(['Demo', 'Live'].includes(state.push), 'Push delivery is unavailable.')
  if (options.push && !state.demo && input.subscription) {
    const sub = validateSubscription(input.subscription)
    db.prepare('INSERT OR REPLACE INTO dispatch_devices VALUES(?,?,?)').run(
      user.id,
      sub.endpoint,
      JSON.stringify(sub),
    )
  }
  if (!options.push) db.prepare('DELETE FROM dispatch_devices WHERE userId=?').run(user.id)
  else if (!state.demo)
    ensure(
      db.prepare('SELECT 1 FROM dispatch_devices WHERE userId=?').get(user.id),
      'Allow push notifications on this device.',
    )
  db.prepare('INSERT OR REPLACE INTO dispatch_preferences VALUES(?,?,?)').run(
    user.id,
    JSON.stringify(options),
    current.revision + 1,
  )
}

function queue(
  db,
  user,
  p,
  topic,
  code,
  detail,
  now,
  { studentId = null, workId = null, stopId = null, noticeId = null } = {},
) {
  if (!allowed(user) || (topic !== 'test' && !p[topic]) || !(p.inApp || p.push || p.email)) return
  db.prepare(
    `INSERT INTO dispatch_items(userId,studentId,code,topic,detail,created,inApp,mailStatus,pushStatus,workId,stopId,noticeId)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(userId,code) DO NOTHING`,
  ).run(
    user.id,
    studentId,
    code,
    topic,
    detail,
    new Date(now).toISOString(),
    +p.inApp,
    p.email ? 'Pending' : 'Off',
    p.push ? 'Pending' : 'Off',
    workId,
    stopId,
    noticeId,
  )
}
const visible = `
 (d.studentId IS NULL OR d.userId=d.studentId OR EXISTS(SELECT 1 FROM parent_students l WHERE l.studentId=d.studentId AND l.parentId=d.userId))
 AND (d.workId IS NULL OR EXISTS (
 SELECT 1 FROM coursework w JOIN academic_sessions a ON a.id=w.sessionId AND a.active=1
 JOIN teacher_subjects t ON t.teacherId=w.teacherId AND t.subjectId=w.subjectId
 JOIN subject_classes c ON c.subjectId=w.subjectId AND c.classId=w.classId
 WHERE w.id=d.workId AND (w.teacherId=d.userId OR EXISTS(SELECT 1 FROM users u WHERE u.id=d.studentId AND u.classId=w.classId))))
 AND (d.noticeId IS NULL OR EXISTS(SELECT 1 FROM notices n JOIN users u ON u.id=d.userId WHERE n.id=d.noticeId AND
 (u.role='admin' OR (n.audience IN ('all',u.role) AND n.publishDate<=date('now') AND (n.endDate IS NULL OR n.endDate>=date('now'))))))
 AND (d.stopId IS NULL OR EXISTS(SELECT 1 FROM riders r WHERE r.studentId=d.studentId AND r.stopId=d.stopId))
`

function periodSummary(db, parentId, kind, now) {
  const today = new Date(date(now))
  const end =
    kind === 'weekly'
      ? Date.parse(date(now)) - ((today.getUTCDay() + 6) % 7) * day
      : Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)
  const start =
    kind === 'weekly' ? end - 7 * day : Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)
  const from = date(start),
    until = date(end - 1)
  const children = db
    .prepare(
      `SELECT u.id,u.name FROM users u JOIN parent_students ps ON ps.studentId=u.id WHERE ps.parentId=? ORDER BY u.name`,
    )
    .all(parentId)
  const attendance = db.prepare(
    "SELECT count(*) total,sum(status IN ('present','late')) attended FROM attendance WHERE studentId=? AND status!='excused' AND date BETWEEN ? AND ?",
  )
  const exams = db.prepare(
    'SELECT count(*) total,sum(r.marks) marks,sum(e.totalMarks) possible FROM exam_results r JOIN exams e ON r.examId=e.id WHERE r.studentId=? AND e.date BETWEEN ? AND ?',
  )
  const work = db.prepare(
    'SELECT count(*) submitted FROM submissions WHERE studentId=? AND substr(submittedAt,1,10) BETWEEN ? AND ?',
  )
  return children.map(({ id, name }) => {
    const a = attendance.get(id, from, until),
      e = exams.get(id, from, until),
      w = work.get(id, from, until)
    const attended = a.total ? 'Attendance ' + a.attended + '/' + a.total + ' days' : 'No recorded attendance'
    const grade = e.total
      ? 'Exam score ' + Math.round((1000 * e.marks) / e.possible) / 10 + '% (' + e.total + ' graded)'
      : 'No graded exams'
    return {
      studentId: id,
      kind,
      from,
      until,
      detail: [name, from + ' – ' + until, attended, grade, 'Submissions ' + w.submitted].join(' · '),
    }
  })
}
function due(db, user, p, now) {
  if (!p.homework) return []
  const isTeacher = user.role === 'teacher'
  const filter = isTeacher
    ? 'w.teacherId=?'
    : user.role === 'student'
      ? 's.id=?'
      : 's.id IN (SELECT studentId FROM parent_students WHERE parentId=?)'
  const today = date(now),
    before = date(now + p.lead * day)
  const work = db
    .prepare(
      `SELECT w.id, w.dueDate,w.title,w.classId,c.name className,s.id studentId,s.name studentName
 FROM coursework w JOIN users s ON s.classId=w.classId AND s.role='student' JOIN classes c ON c.id=w.classId
 JOIN academic_sessions a ON a.id=w.sessionId AND a.active=1
 JOIN teacher_subjects t ON t.teacherId=w.teacherId AND t.subjectId=w.subjectId
 JOIN subject_classes sc ON sc.subjectId=w.subjectId AND sc.classId=w.classId
 WHERE ${filter} AND w.type IN ('assignment','homework') AND w.dueDate BETWEEN ? AND ?
 AND NOT EXISTS(SELECT 1 FROM submissions a WHERE a.studentId=s.id AND a.courseworkId=w.id)
 ORDER BY w.dueDate,w.title`,
    )
    .all(user.id, today, before)
  const counts = new Map()
  for (const r of work) {
    const key = r.id + (isTeacher ? '' : '-' + r.studentId)
    if (!counts.has(key)) counts.set(key, { ...r, count: 0 })
    counts.get(key).count++
  }
  return [...counts.values()].map((r) => ({
    workId: r.id,
    studentId: isTeacher ? null : r.studentId,
    dueDate: r.dueDate,
    detail:
      (isTeacher ? r.className + ' · ' : user.role === 'parent' ? r.studentName + ' · ' : '') +
      r.title +
      ' · Due ' +
      r.dueDate +
      (isTeacher ? ' · ' + r.count + ' outstanding' : ''),
  }))
}

function workCode(work, today) {
  return [
    'work',
    work.workId,
    work.studentId || 'class',
    work.dueDate,
    work.dueDate === today ? 'today' : 'early',
  ].join('-')
}

function feeDue(db, user, now) {
  const dues = balances(db, user)
  const ids = new Set(settings(db, user, dues, new Date(now)).feeReminders?.feeIds || [])
  const today = date(now)
  return dues
    .filter((f) => ids.has(f.feeId))
    .map((f) => ({
      ...f,
      code: [
        'fee',
        f.feeId,
        f.dueDate,
        f.dueDate < today ? 'overdue' : f.dueDate === today ? 'today' : 'early',
      ].join('-'),
    }))
}
function scheduleFor(db, user, now) {
  const p = prefs(db, user)
  const today = date(now)
  for (const r of due(db, user, p, now)) {
    queue(db, user, p, 'homework', workCode(r, today), r.detail, now, r)
  }
  if (p.notices) {
    for (const n of db
      .prepare(
        `SELECT id,title,publishDate FROM notices WHERE publishDate=? AND (?='admin' OR audience IN ('all',?))`,
      )
      .all(today, user.role, user.role)) {
      queue(db, user, p, 'notices', 'notice-' + n.id + '-' + today, n.title, now, { noticeId: n.id })
    }
  }
  if (p.fees) {
    for (const f of feeDue(db, user, now)) {
      queue(db, user, p, 'fees', f.code, f.name + ' · Due ' + f.dueDate, now, f)
    }
  }
  if (user.role === 'parent') {
    for (const kind of ['weekly', 'monthly']) {
      if (!p[kind]) continue
      for (const r of periodSummary(db, user.id, kind, now))
        queue(db, user, p, kind, kind + '-' + r.studentId + '-' + r.until, r.detail, now, r)
    }
  }
}
function scheduleAll(db, now) {
  for (const user of db
    .prepare(
      "SELECT id,role FROM users WHERE password IS NOT NULL AND id NOT LIKE 'OFC-%' AND id NOT IN(SELECT studentId FROM inactive_students)",
    )
    .all())
    if (allowed(user)) scheduleFor(db, user, now)
  db.prepare('DELETE FROM dispatch_items WHERE created<?').run(new Date(now - 120 * day).toISOString())
  db.prepare('DELETE FROM dispatch_trips WHERE created<?').run(new Date(now - 14 * day).toISOString())
  db.prepare('DELETE FROM dispatch_sites WHERE stopId NOT IN (SELECT id FROM stops)').run()
}
export function schedule(db, now = Date.now()) {
  return transaction(db, () => scheduleAll(db, now))
}

function track(db, trip, stop, event, studentId = '', manual = false) {
  const now = Date.now()
  const tripId = trip.id
  const sent = db
    .prepare('INSERT OR IGNORE INTO dispatch_trips VALUES (?,?,?,?,?)')
    .run(tripId, stop.id, studentId, event, new Date(now).toISOString())
  if (!sent.changes) {
    if (manual) throw new RequestError('This event has already been recorded for this trip.', 409)
    return
  }
  const riders = db
    .prepare(
      `SELECT child.id,child.name,p.parentId FROM riders r
 JOIN users child ON child.id=r.studentId JOIN parent_students p ON p.studentId=child.id
 WHERE r.stopId=? AND (?='' OR r.studentId=?)
 AND NOT EXISTS (
   SELECT 1 FROM fleet_sessions f JOIN fleet_rides m ON f.routeId=m.routeId
   AND f.leg=m.leg AND m.day=? WHERE f.tripId=? AND ?='arrival' AND m.stopId=r.stopId
   AND m.studentId=r.studentId AND m.status IN ('cancelled','no-show'))`,
    )
    .all(stop.id, studentId, studentId, date(now), tripId, event)
  for (const rider of riders) {
    const parent = { role: 'parent', id: rider.parentId }
    const detail =
      event === 'arrival'
        ? rider.name + ' · Bus near ' + stop.name
        : rider.name + (event === 'pickup' ? ' picked up at ' : ' dropped off at ') + stop.name
    queue(db, parent, prefs(db, parent), event, [tripId, stop.id, event, rider.id].join('-'), detail, now, {
      studentId: rider.id,
      stopId: stop.id,
    })
  }
}
function activeTrip(db, routeId) {
  const now = Date.now()
  return db
    .prepare('SELECT * FROM bus_positions WHERE routeId=? AND updatedAt>? AND startedAt>?')
    .get(routeId, now - 75000, now - 7200000)
}
// Trigger once per stop and trip. Ignore imprecise fixes rather than
// notifying a family whenever the accuracy circle touches a stop.
export function arrivals(db, routeId) {
  const trip = activeTrip(db, routeId)
  if (!trip) return
  const rad = Math.PI / 180
  transaction(db, () => {
    for (const stop of db
      .prepare(
        'SELECT s.id,s.name,p.lat,p.lon,p.radius FROM dispatch_sites p JOIN stops s ON s.id=p.stopId WHERE s.routeId=? AND p.routeId=s.routeId',
      )
      .all(routeId)) {
      if (trip.accuracy > stop.radius) continue
      const delta =
        Math.sin(((trip.latitude - stop.lat) * rad) / 2) ** 2 +
        Math.cos(trip.latitude * rad) *
          Math.cos(stop.lat * rad) *
          Math.sin(((trip.longitude - stop.lon) * rad) / 2) ** 2
      if (12742000 * Math.asin(Math.sqrt(delta)) <= stop.radius) track(db, trip, stop, 'arrival')
    }
  })
}
function transport(db, user, input) {
  const scoped = user.role === 'transporter' && input.action === 'trip'
  if (!scoped) requireAdmin(user)
  const scope = scoped ? `AND routeId IN (${transporterRouteIds})` : ''
  const stop = db
    .prepare(`SELECT id,name,routeId FROM stops WHERE id=? AND routeId=? ${scope}`)
    .get(field(input.stopId, 'Stop', true), field(input.routeId, 'Route', true), ...(scoped ? [user.id] : []))
  ensure(stop, 'Select a current route stop.', 404)
  if (input.action === 'clear') {
    db.prepare('DELETE FROM dispatch_sites WHERE stopId=?').run(stop.id)
    return
  }
  if (input.action === 'pin') {
    const { lat, lon, radius } = input
    ensure(
      Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lon) <= 180 &&
        Number.isInteger(radius) &&
        radius >= 50 &&
        radius <= 1000,
      'Enter valid coordinates and a radius from 50 to 1,000 metres.',
    )
    db.prepare('INSERT OR REPLACE INTO dispatch_sites VALUES(?,?,?,?,?)').run(
      stop.id,
      stop.routeId,
      lat,
      lon,
      radius,
    )
    return
  }
  const trip = activeTrip(db, stop.routeId)
  ensure(trip && input.tripId === trip.id, 'This trip has ended or changed. Refresh the location.', 409)
  const { event } = input
  ensure(['arrival', 'pickup', 'dropoff'].includes(event), 'Choose an event.')
  const studentId = event === 'arrival' ? '' : field(input.studentId, 'Student', true)
  if (studentId)
    ensure(
      db.prepare('SELECT 1 FROM riders WHERE stopId=? AND studentId=?').get(stop.id, studentId),
      'Student is not assigned to this stop.',
      409,
    )
  if (studentId) confirmDispatch(db, user, stop.routeId, event, studentId, stop.id)
  track(db, trip, stop, event, studentId, true)
}

export function edit(db, user, method, collection, id, input) {
  ensure(allowed(user) || (user?.role === 'transporter' && input.action === 'trip'), 'Access denied.', 403)
  ensure(method === 'POST' && collection === 'dispatch' && !id, 'Method not allowed.', 405)
  transaction(db, () => {
    const now = Date.now()
    switch (input.action) {
      case 'settings':
        savePrefs(db, user, input)
        scheduleFor(db, user, now)
        return
      case 'school': {
        requireAdmin(user)
        const state = channels(db)
        ensure(!state.demo, 'Real notifications are disabled in the sample school.', 409)
        ensure(
          input.previous === state.enabled && typeof input.enabled === 'boolean',
          'Check the current delivery settings.',
          409,
        )
        ensure(
          !input.enabled || state.email !== 'Unconfigured' || state.push !== 'Unconfigured',
          'Configure at least one delivery provider.',
          409,
        )
        db.prepare('INSERT OR REPLACE INTO dispatch_control VALUES(1,?)').run(+input.enabled)
        return
      }
      case 'run':
        requireAdmin(user)
        scheduleAll(db, now)
        return
      case 'seen':
        db.prepare('UPDATE dispatch_items SET seen=1 WHERE userId=? AND seen=0').run(user.id)
        return
      case 'pin':
      case 'clear':
      case 'trip':
        transport(db, user, input)
        return
      case 'test': {
        const p = prefs(db, user)
        ensure(p.email || p.push, 'Choose email or push and save your preferences first.')
        ensure(
          !db
            .prepare("SELECT 1 FROM dispatch_items WHERE userId=? AND topic='test' AND created>?")
            .get(user.id, new Date(now - 3600000).toISOString()),
          'Only one test is available per hour.',
          429,
        )
        queue(db, user, p, 'test', 'test-' + now, 'Test requested for your selected channels.', now)
        return
      }
      default:
        throw new RequestError('Unknown notification action.')
    }
  })
}

export function claim(db, actor) {
  return transaction(db, () => {
    const mode = channels(db)
    const jobs = []
    // A device reporting its position can flush stop alerts on its assigned
    // routes only. Other pending deliveries wait for the usual school checks.
    const scoped = actor?.role === 'transporter'
    const scope = scoped
      ? `AND d.topic IN ('arrival','pickup','dropoff') AND d.stopId IN (
          SELECT id FROM stops WHERE routeId IN (${transporterRouteIds}))`
      : ''
    // Limit paid requests per function. Pending jobs are drained on the next check.
    const rows = db
      .prepare(
        `
 SELECT d.*,u.email,u.role,s.subscription, (${visible}) authorized,
 (i.studentId IS NOT NULL OR u.password IS NULL) disabled
 FROM dispatch_items d JOIN users u ON d.userId=u.id
 LEFT JOIN inactive_students i ON i.studentId=u.id
 LEFT JOIN dispatch_devices s ON s.userId=d.userId
 WHERE (d.mailStatus='Pending' OR d.pushStatus='Pending') ${scope}
 ORDER BY (d.topic IN ('arrival','pickup','dropoff')) DESC, d.id`,
      )
      .all(...(scoped ? [actor.id] : []))
    const update = db.prepare('UPDATE dispatch_items SET mailStatus=?,pushStatus=? WHERE id=?')
    const now = Date.now()
    const dueCodes = new Map()
    // A payment or submission can arrive while a provider batch is waiting.
    for (const row of rows) {
      const user = { id: row.userId, role: row.role }
      const p = prefs(db, user)
      let enabled =
        allowed(user) && !!row.authorized && !row.disabled && (row.topic === 'test' || p[row.topic])
      if (enabled && ['fees', 'homework'].includes(row.topic)) {
        const key = row.topic + '-' + user.id
        if (!dueCodes.has(key)) {
          const codes =
            row.topic === 'fees'
              ? feeDue(db, user, now).map((f) => f.code)
              : due(db, user, p, now).map((r) => workCode(r, date(now)))
          dueCodes.set(key, new Set(codes))
        }
        enabled = dueCodes.get(key).has(row.code)
      }
      const status = (channel, previous) => {
        if (previous !== 'Pending') return previous
        const maxAge =
          row.topic === 'arrival' ? 120000 : ['pickup', 'dropoff'].includes(row.topic) ? 3600000 : day
        if (!enabled || !p[channel] || now - Date.parse(row.created) > maxAge) return 'Skipped'
        if (mode[channel] !== 'Live') return mode[channel]
        if ((channel === 'email' && !row.email) || (channel === 'push' && !row.subscription)) return 'Skipped'
        if (jobs.length >= 32) return 'Pending'
        jobs.push({
          id: row.id,
          userId: user.id,
          topic: row.topic,
          code: row.code,
          channel,
          ...(channel === 'email' ? { email: row.email } : { sub: JSON.parse(row.subscription) }),
        })
        return 'Submitting'
      }
      update.run(status('email', row.mailStatus), status('push', row.pushStatus), row.id)
    }
    return jobs
  })
}

export function read(db, user) {
  if (user?.role === 'transporter') {
    const now = Date.now()
    const events = db
      .prepare(
        `SELECT t.* FROM dispatch_trips t
         JOIN bus_positions b ON b.id=t.tripId
         JOIN stops s ON s.id=t.stopId AND s.routeId=b.routeId
         WHERE b.updatedAt>? AND b.startedAt>? AND b.routeId IN (${transporterRouteIds})
         AND (t.studentId='' OR EXISTS (
           SELECT 1 FROM riders r WHERE r.studentId=t.studentId AND r.stopId=s.id))`,
      )
      .all(now - 75000, now - 7200000, user.id)
    return { dispatch: { events } }
  }
  if (!allowed(user)) return {}
  const mode = channels(db)
  const p = prefs(db, user)
  const now = Date.now()
  const rows = db
    .prepare(
      `SELECT d.id,d.topic,d.detail,d.created,d.inApp,d.mailStatus,d.pushStatus,d.seen FROM dispatch_items d
 WHERE d.userId=? AND ${visible} ORDER BY d.id DESC LIMIT 100`,
    )
    .all(user.id)
  const dispatch = {
    ...mode,
    preferences: p,
    device: !!db.prepare('SELECT 1 FROM dispatch_devices WHERE userId=?').get(user.id),
    items: rows.map((row) => ({ ...row, inApp: !!row.inApp, seen: !!row.seen, ...preview(row.topic) })),
    deadlines: due(db, user, p, now),
  }
  if (user.role === 'parent')
    dispatch.periods = ['weekly', 'monthly'].flatMap((kind) => periodSummary(db, user.id, kind, now))
  if (user.role === 'admin') {
    dispatch.outbox = db
      .prepare(
        `SELECT mailStatus,pushStatus,count(*) total FROM dispatch_items
 WHERE created>? AND (mailStatus<>'Off' OR pushStatus<>'Off') GROUP BY mailStatus,pushStatus ORDER BY total DESC`,
      )
      .all(new Date(now - day).toISOString())
    dispatch.sites = db
      .prepare('SELECT p.* FROM dispatch_sites p JOIN stops s ON p.stopId=s.id AND s.routeId=p.routeId')
      .all()
    dispatch.events = db
      .prepare(
        'SELECT t.* FROM dispatch_trips t JOIN bus_positions b ON b.id=t.tripId WHERE b.updatedAt>? AND b.startedAt>?',
      )
      .all(now - 75000, now - 7200000)
    dispatch.automatized = schedulerEnabled(db)
  }
  return { dispatch }
}
