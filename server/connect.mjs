import { requireDeparture } from './shift-safety.mjs'
import { bookingError, lessonConflict, meetingConflict } from './booking.mjs'
import { changeVideo, videoForLesson } from './studio-video.mjs'
import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS live_lessons (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    classId TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    notes TEXT NOT NULL,
    startsAt TEXT NOT NULL,
    endsAt TEXT NOT NULL,
    room TEXT NOT NULL,
    recording TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS lessons_by_teacher ON live_lessons(teacherId,startsAt);
  CREATE INDEX IF NOT EXISTS lessons_by_group ON live_lessons(sessionId,classId,subjectId);
  CREATE TABLE IF NOT EXISTS discussions (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
    classId TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    authorId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS threads_by_group ON discussions(sessionId,classId,subjectId);
  CREATE TABLE IF NOT EXISTS discussion_replies (
    id TEXT PRIMARY KEY,
    discussionId TEXT NOT NULL REFERENCES discussions(id) ON DELETE CASCADE,
    authorId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS replies_by_thread ON discussion_replies(discussionId);
  CREATE TABLE IF NOT EXISTS bus_positions (
    id TEXT PRIMARY KEY,
    routeId TEXT NOT NULL UNIQUE REFERENCES routes(id) ON DELETE CASCADE,
    lease TEXT NOT NULL,
    startedAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy REAL NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS bus_position_reset AFTER UPDATE OF vehicleId ON routes
    WHEN NEW.vehicleId IS NOT OLD.vehicleId
    BEGIN DELETE FROM bus_positions WHERE routeId=NEW.id; END;
`

function denied() {
  throw new RequestError('Access denied.', 403)
}
function unavailable() {
  throw new RequestError('This record is unavailable. Refresh and try again.', 404)
}
function unsupported() {
  throw new RequestError('Method not allowed.', 405)
}

function groups(db, user) {
  const teacher = user.role === 'teacher'
  if (!teacher && user.role !== 'student') denied()
  return db
    .prepare(
      `SELECT c.id AS classId,c.name AS className,s.id AS subjectId,s.name AS subjectName
    FROM subject_classes sc JOIN subjects s ON s.id=sc.subjectId JOIN classes c ON c.id=sc.classId
    WHERE ${
      teacher
        ? 's.id IN (SELECT subjectId FROM teacher_subjects WHERE teacherId=?)'
        : "c.id IN (SELECT classId FROM users WHERE id=? AND role='student')"
    }
    ORDER BY c.name,s.name`,
    )
    .all(user.id)
}

function access(db, user) {
  const permitted = groups(db, user)
  const session = db.prepare('SELECT id,name FROM academic_sessions WHERE active=1').get()
  const keys = new Set(permitted.map((g) => g.classId + '/' + g.subjectId))
  return {
    session,
    permitted,
    can: (view) => view?.sessionId === session.id && keys.has(view.classId + '/' + view.subjectId),
  }
}

function readClasses(db, user) {
  const { session, permitted, can } = access(db, user)
  const now = Date.now()
  const teacher = user.role === 'teacher'
  const lessons = db
    .prepare(
      `SELECT l.*,u.name AS teacher FROM live_lessons l
    JOIN users u ON u.id=l.teacherId
    JOIN teacher_subjects ts ON ts.teacherId=l.teacherId AND ts.subjectId=l.subjectId
    WHERE l.sessionId=? AND (? IS NULL OR l.teacherId=?) ORDER BY l.startsAt DESC,l.rowid DESC`,
    )
    .all(session.id, teacher ? user.id : null, user.id)
    .filter(can)
    .map(({ room, teacherId, ...lesson }) => ({
      ...lesson,
      ...videoForLesson(db, lesson.id),
      room:
        teacher || (Date.parse(lesson.startsAt) - 600000 <= now && Date.parse(lesson.endsAt) > now)
          ? room
          : '',
    }))
  const discussions = db
    .prepare(
      `SELECT d.id,d.sessionId,d.classId,d.subjectId,d.title,d.createdAt,d.locked,d.revision,
    u.name AS author,u.role, d.authorId=? AS mine,
    (SELECT COUNT(*) FROM discussion_replies WHERE discussionId=d.id) AS replies
    FROM discussions d JOIN users u ON u.id=d.authorId WHERE d.sessionId=? ORDER BY d.rowid DESC`,
    )
    .all(user.id, session.id)
    .filter(can)
    .map((d) => ({ ...d, locked: Boolean(d.locked), mine: Boolean(d.mine) }))
  return { session, groups: permitted, lessons, discussions }
}

// Check the current assignment on every request, including updates from an
// already sharing device. Dispatch uses the same scope for events and delivery.
export const transporterRouteIds = `
  SELECT t.routeId FROM active_transporters t
  JOIN transporter_accounts a ON a.userId=t.userId
  WHERE t.userId=? AND a.enabled=1
`

function buses(db, user) {
  if (!['admin', 'parent', 'transporter'].includes(user.role)) denied()
  const scope =
    user.role === 'transporter'
      ? `r.id IN (${transporterRouteIds})`
      : `EXISTS (
      SELECT 1 FROM stops s JOIN riders b ON b.stopId=s.id
      JOIN parent_students ps ON ps.studentId=b.studentId
      WHERE ps.parentId=? AND s.routeId=r.id)`
  return db
    .prepare(
      `SELECT r.id,r.name,v.name AS vehicle,v.id AS vehicleId
    FROM routes r JOIN vehicles v ON v.id=r.vehicleId
    WHERE ? OR ${scope}
    ORDER BY r.name`,
    )
    .all(Number(user.role === 'admin'), user.id)
}

export function read(db, user) {
  if (['admin', 'parent', 'transporter'].includes(user.role)) return { connect: { buses: buses(db, user) } }
  if (['student', 'teacher'].includes(user.role)) return { connect: readClasses(db, user) }
  return {}
}

function findDiscussion(db, user, id) {
  const row = db.prepare('SELECT * FROM discussions WHERE id=?').get(id)
  if (!row || !access(db, user).can(row)) unavailable()
  return row
}

function readThread(db, user, collection, id) {
  if (!['student', 'teacher'].includes(user.role)) denied()
  const cursor =
    collection === 'replies'
      ? db.prepare('SELECT discussionId,rowid AS seq FROM discussion_replies WHERE id=?').get(id)
      : null
  if (collection === 'replies' && !cursor) unavailable()
  const row = findDiscussion(db, user, cursor?.discussionId || id)
  const replies = db
    .prepare(
      `SELECT r.id,r.body,r.createdAt,u.name AS author,u.role,r.authorId=? AS mine
    FROM discussion_replies r JOIN users u ON u.id=r.authorId
    WHERE r.discussionId=? AND r.rowid<=? ORDER BY r.rowid DESC LIMIT 31`,
    )
    .all(user.id, row.id, cursor?.seq ?? Number.MAX_SAFE_INTEGER)
  const previous = replies.length > 30 ? replies.pop().id : null
  return {
    body: row.body,
    previous,
    replies: replies.reverse().map((r) => ({ ...r, mine: Boolean(r.mine) })),
  }
}

function requireRoute(db, user, id) {
  const route = buses(db, user).find((r) => r.id === id)
  if (!route) unavailable()
  return route
}

// Retain a single fix, never a travel history. The short lease also covers a
// device losing signal or a browser being closed before it can stop sharing.
const stale = 75000
const tripLimit = 2 * 60 * 60 * 1000
function position(db, id) {
  const row = db
    .prepare(
      'SELECT b.*, f.leg FROM current_bus_positions b LEFT JOIN fleet_sessions f ON f.tripId=b.id WHERE b.routeId=?',
    )
    .get(id)
  const now = Date.now()
  if (row && now - row.updatedAt < stale && now - row.startedAt < tripLimit) return row
  return null
}

export function readDetail(db, user, collection, id) {
  if (collection === 'discussions' || collection === 'replies') return readThread(db, user, collection, id)
  if (collection !== 'tracking') unavailable()
  const route = requireRoute(db, user, id)
  const row = position(db, id)
  if (!row) return { route, position: null }
  const { lease, ...fix } = row
  return {
    route,
    position: { ...fix, expiresAt: Math.min(row.updatedAt + stale, row.startedAt + tripLimit) },
  }
}

function track(db, user, method, id, input) {
  if (user.role !== 'admin' && user.role !== 'transporter') denied()
  if (method !== 'PATCH' || !id) unsupported()
  const route = requireRoute(db, user, id)
  const now = Date.now()
  db.prepare('DELETE FROM bus_positions WHERE updatedAt<=? OR startedAt<=?').run(now - stale, now - tripLimit)
  const current = position(db, id)
  const { action, latitude, longitude, accuracy, lease, capturedAt } = input
  if (action === 'stop') {
    if (!current || current.id === input.tripId || lease === current.lease) {
      db.prepare('DELETE FROM bus_positions WHERE routeId=?').run(id)
      return
    }
    throw new RequestError('Another trip is active. Refresh before ending it.', 409)
  }
  if (action !== 'start' && action !== 'update') unsupported()
  if (typeof lease !== 'string' || !/^[0-9a-f-]{36}$/i.test(lease) || route.vehicleId !== input.vehicleId) {
    throw new RequestError('Select the current bus and start a new trip.', 409)
  }
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    !Number.isFinite(accuracy) ||
    accuracy < 0 ||
    !Number.isSafeInteger(capturedAt) ||
    capturedAt > now + 10000 ||
    now - capturedAt > 45000
  ) {
    throw new RequestError('A recent and valid GPS position is required.')
  }
  if (action === 'start') {
    if (current) throw new RequestError('A trip is already sharing this route.', 409)
    if (input.leg !== undefined && !['pickup', 'dropoff'].includes(input.leg))
      throw new RequestError('Choose pickup or drop-off.')
    requireDeparture(db, route.id, route.vehicleId, input.leg)
    db.prepare('DELETE FROM bus_positions WHERE routeId=?').run(id)
    const tripId = nextId(db, 'trip')
    db.prepare('INSERT OR REPLACE INTO bus_positions VALUES (?,?,?,?,?,?,?,?)').run(
      tripId,
      id,
      lease,
      now,
      Math.min(now, capturedAt),
      latitude,
      longitude,
      accuracy,
    )
    if (input.leg) db.prepare('UPDATE fleet_sessions SET leg=? WHERE tripId=?').run(input.leg, tripId)
  } else {
    if (!current || current.lease !== lease || capturedAt <= current.updatedAt)
      throw new RequestError('This trip or GPS fix has expired. Start a new trip.', 409)
    db.prepare('UPDATE bus_positions SET updatedAt=?,latitude=?,longitude=?,accuracy=? WHERE routeId=?').run(
      Math.min(now, capturedAt),
      latitude,
      longitude,
      accuracy,
      id,
    )
  }
}

export function secureLink(value) {
  const text = field(value, 'Video URL', true, 1800)
  try {
    const url = new URL(text)
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.hostname &&
      url.pathname !== '/' &&
      !/[\s\\]/u.test(text) &&
      /^https:\/\//i.test(text)
    )
      return url.href
  } catch {}
  throw new RequestError('Use a complete HTTPS meeting or recording link.')
}
function groupCheck(ctx, input) {
  const { classId, subjectId, sessionId } = input
  if (typeof classId !== 'string' || typeof subjectId !== 'string' || !ctx.can(input)) denied()
  return [sessionId, classId, subjectId]
}
function changeGuard(row, input) {
  if (input.revision !== row.revision)
    throw new RequestError('This item changed. Refresh before continuing.', 409)
}

function lesson(db, user, method, id, input, files) {
  if (user.role !== 'teacher') denied()
  const ctx = access(db, user)
  const existing = id && db.prepare('SELECT * FROM live_lessons WHERE id=? AND teacherId=?').get(id, user.id)
  if (id) {
    if (!existing || !ctx.can(existing)) unavailable()
    changeGuard(existing, input)
    if (method === 'DELETE') {
      changeVideo(db, files, user, id, null)
      db.prepare('DELETE FROM live_lessons WHERE id=?').run(id)
      return
    }
    if (method !== 'PATCH') unsupported()
  } else if (method !== 'POST') unsupported()
  const [sessionId, classId, subjectId] = groupCheck(ctx, input)
  if (existing && (existing.classId !== classId || existing.subjectId !== subjectId))
    throw new RequestError('Create a new class to change the audience.')
  const title = field(input.title, 'Title', true)
  const notes = field(input.notes, 'Description', false, 400)
  const recording = input.recording ? secureLink(input.recording) : ''
  const videoId = Object.hasOwn(input, 'videoId')
    ? field(input.videoId, 'Video')
    : existing && !recording
      ? videoForLesson(db, id).video?.id
      : ''
  if (recording && videoId) throw new RequestError('Choose a single recording or external link.')
  let startsAt = '',
    endsAt = '',
    room = ''
  if (input.kind === 'live') {
    startsAt = input.startsAt
    if (
      typeof startsAt !== 'string' ||
      !Number.isFinite(Date.parse(startsAt)) ||
      !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:00\.000Z$/.test(startsAt) ||
      new Date(startsAt).toISOString() !== startsAt ||
      ![15, 20, 30, 45, 60, 90, 120].includes(input.minutes)
    )
      throw new RequestError('Choose a valid class time and duration.')
    endsAt = new Date(Date.parse(startsAt) + input.minutes * 60000).toISOString()
    if (Date.parse(endsAt) <= Date.now() && (existing?.startsAt !== startsAt || existing?.endsAt !== endsAt))
      throw new RequestError('The class must still be in progress or upcoming.')
    room = input.room ? secureLink(input.room) : 'https://meet.jit.si/Classwell-' + randomUUID()
    const slot = { teacherId: user.id, startsAt, endsAt }
    const other = lessonConflict(db, slot, sessionId, id || '')
    if (other) throw bookingError('You already have a class', other, input.timeZone)
    const meeting = meetingConflict(db, slot)
    if (meeting) throw bookingError('You have a scheduled parent meeting', meeting, input.timeZone)
  } else if (input.kind !== 'recording' || (!recording && !videoId))
    throw new RequestError('Add a recording or a link.')
  if (existing) {
    db.prepare(
      `UPDATE live_lessons SET title=?,notes=?,startsAt=?,endsAt=?,room=?,recording=?,revision=revision+1 WHERE id=?`,
    ).run(title, notes, startsAt, endsAt, room, recording, id)
  } else {
    id = nextId(db, 'lesson')
    db.prepare('INSERT INTO live_lessons VALUES (?,?,?,?,?,?,?,?,?,?,?,1)').run(
      id,
      sessionId,
      user.id,
      classId,
      subjectId,
      title,
      notes,
      startsAt,
      endsAt,
      room,
      recording,
    )
  }
  changeVideo(db, files, user, id, videoId)
}

function body(input) {
  const text = typeof input.body === 'string' ? input.body.trim().replace(/\r\n?/g, '\n') : ''
  if (!text || text.length > 2000 || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(text))
    throw new RequestError('Write a message of up to 2,000 characters.')
  return text
}

function discuss(db, user, method, collection, id, input) {
  const ctx = access(db, user)
  const teacher = user.role === 'teacher'
  if (method === 'POST' && !id) {
    if (collection === 'discussions') {
      const audience = groupCheck(ctx, input)
      db.prepare('INSERT INTO discussions VALUES (?,?,?,?,?,?,?,?,0,1)').run(
        nextId(db, 'discussion'),
        ...audience,
        user.id,
        field(input.title, 'Title', true),
        body(input),
        new Date().toISOString(),
      )
      return
    }
    const row = findDiscussion(db, user, field(input.discussionId, 'Discussion', true))
    if (row.locked) throw new RequestError('This topic is locked.', 409)
    db.prepare('INSERT INTO discussion_replies VALUES (?,?,?,?,?)').run(
      nextId(db, 'reply'),
      row.id,
      user.id,
      body(input),
      new Date().toISOString(),
    )
    db.prepare('UPDATE discussions SET revision=revision+1 WHERE id=?').run(row.id)
    return
  }
  if (!id) unsupported()
  if (collection === 'replies') {
    if (method !== 'DELETE') unsupported()
    const reply = db.prepare('SELECT * FROM discussion_replies WHERE id=?').get(id)
    if (!reply) unavailable()
    const row = findDiscussion(db, user, reply.discussionId)
    if (!teacher && (reply.authorId !== user.id || row.locked)) denied()
    db.prepare('DELETE FROM discussion_replies WHERE id=?').run(id)
    db.prepare('UPDATE discussions SET revision=revision+1 WHERE id=?').run(row.id)
    return
  }
  const row = findDiscussion(db, user, id)
  changeGuard(row, input)
  if (method === 'DELETE') {
    if (
      !teacher &&
      (row.authorId !== user.id ||
        row.locked ||
        db.prepare('SELECT 1 FROM discussion_replies WHERE discussionId=?').get(id))
    )
      denied()
    db.prepare('DELETE FROM discussions WHERE id=?').run(id)
  } else if (method === 'PATCH' && teacher && typeof input.locked === 'boolean') {
    db.prepare('UPDATE discussions SET locked=?,revision=revision+1 WHERE id=?').run(Number(input.locked), id)
  } else denied()
}

export function edit(db, user, method, collection, id, input, req, files) {
  return transaction(db, () => {
    if (collection === 'lessons') return lesson(db, user, method, id, input, files)
    if (collection === 'discussions' || collection === 'replies')
      return discuss(db, user, method, collection, id, input)
    if (collection === 'tracking') return track(db, user, method, id, input)
    unsupported()
  })
}
