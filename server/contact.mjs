import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { secureLink } from './connect.mjs'
import { meetingNotice } from './dispatch.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS student_chat (
    id TEXT PRIMARY KEY,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sender TEXT NOT NULL CHECK(sender IN ('teacher','student')),
    time TEXT NOT NULL,
    body TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS student_chat_by_teacher ON student_chat(teacherId,studentId);
  CREATE INDEX IF NOT EXISTS student_chat_by_student ON student_chat(studentId);
  CREATE TABLE IF NOT EXISTS parent_meetings (
    id TEXT PRIMARY KEY,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requesterId TEXT NOT NULL,
    startsAt TEXT NOT NULL,
    endsAt TEXT NOT NULL,
    topic TEXT NOT NULL,
    location TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Pending','Scheduled','Declined','Cancelled')),
    response TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS meetings_by_teacher ON parent_meetings(teacherId,startsAt);
  CREATE INDEX IF NOT EXISTS meetings_by_parent ON parent_meetings(parentId,startsAt);
  CREATE TABLE IF NOT EXISTS meeting_changes (
    meetingId TEXT PRIMARY KEY REFERENCES parent_meetings(id) ON DELETE CASCADE,
    requesterId TEXT NOT NULL,
    startsAt TEXT NOT NULL,
    endsAt TEXT NOT NULL,
    location TEXT NOT NULL,
    note TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meeting_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    startsAt TEXT NOT NULL,
    endsAt TEXT NOT NULL,
    location TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS slots_by_teacher ON meeting_slots(teacherId,startsAt);
`

// A teacher reaches the class through a subject. Re-evaluate the relationship
// on every read and write, including requests for old messages and meetings.
const teaching = `
  FROM users student
  JOIN classes c ON c.id=student.classId
  JOIN subject_classes sc ON sc.classId=c.id
  JOIN teacher_subjects ts ON ts.subjectId=sc.subjectId
  JOIN users teacher ON teacher.id=ts.teacherId AND teacher.role='teacher' AND teacher.password IS NOT NULL
`
const families = `
  SELECT DISTINCT teacher.id AS teacherId, student.id AS studentId, parent.id AS parentId
  ${teaching}
  JOIN parent_students ps ON ps.studentId=student.id
  JOIN users parent ON parent.id=ps.parentId AND parent.role='parent' AND parent.password IS NOT NULL
  WHERE student.role='student'
`
const activeMeetings = `
  FROM parent_meetings m JOIN (${families}) a USING(teacherId,studentId,parentId)
`

function chatRoles(user) {
  if (user.role !== 'teacher' && user.role !== 'student') throw new RequestError('Access denied.', 403)
  return user.role === 'teacher' ? 'student' : 'teacher'
}

function chats(db, user) {
  const other = chatRoles(user)
  return db
    .prepare(
      `
    WITH contacts AS (
      SELECT DISTINCT teacher.id AS teacherId,student.id AS studentId,
        student.name AS studentName,c.name AS className,
        ${other}.id AS contactId,${other}.name AS name,${other}.avatar AS avatar
        ${teaching}
        WHERE student.role='student' AND student.password IS NOT NULL AND ${user.role}.id=?
    )
    SELECT a.studentId,a.studentName,a.className,a.contactId,a.name,a.avatar,
      m.id,m.sender,m.time,substr(m.body,1,100) AS body,
      (SELECT count(*) FROM student_chat r WHERE r.teacherId=a.teacherId AND r.studentId=a.studentId
        AND r.sender=? AND r.seen=0) AS unread
    FROM contacts a LEFT JOIN student_chat m ON m.rowid=(
      SELECT max(r.rowid) FROM student_chat r WHERE r.teacherId=a.teacherId AND r.studentId=a.studentId
    )
    ORDER BY m.rowid DESC, a.name COLLATE NOCASE,a.contactId
  `,
    )
    .all(user.id, other)
    .map(({ id, sender, time, body, avatar, ...contact }) => ({
      ...contact,
      ...(avatar && { avatar }),
      ...(id && { latest: { id, sender, time, body } }),
    }))
}

function allowed(db, teacherId, studentId) {
  return db
    .prepare(
      `SELECT 1 ${teaching}
    WHERE teacher.id=? AND student.id=? AND student.role='student' AND student.password IS NOT NULL`,
    )
    .get(teacherId, studentId)
}

function thread(db, user, id) {
  chatRoles(user)
  const row = db
    .prepare(`SELECT rowid AS n, teacherId,studentId FROM student_chat WHERE id=? AND ${user.role}Id=?`)
    .get(id, user.id)
  if (!row || !allowed(db, row.teacherId, row.studentId))
    throw new RequestError('Conversation unavailable.', 404)
  return [row.teacherId, row.studentId, row.n]
}

const within = 'teacherId=? AND studentId=? AND rowid<=?'
export function readChat(db, user, id) {
  const cursor = thread(db, user, id)
  const messages = db
    .prepare(`SELECT id,sender,time,body FROM student_chat WHERE ${within} ORDER BY rowid DESC LIMIT 51`)
    .all(...cursor)
  const previous = messages.length > 50 ? messages.pop().id : null
  return { messages: messages.reverse(), previous }
}

function chat(db, user, method, id, input) {
  chatRoles(user)
  if (method === 'PATCH' && id) {
    if (input.read !== true || Object.keys(input).length !== 1)
      throw new RequestError('Messages can only be marked as read.')
    const cursor = thread(db, user, id)
    db.prepare(`UPDATE student_chat SET seen=1 WHERE ${within} AND sender<>? AND seen=0`).run(
      ...cursor,
      user.role,
    )
    return
  }
  if (method !== 'POST' || id) throw new RequestError('Method not allowed.', 405)
  if (Object.keys(input).some((k) => !['contactId', 'studentId', 'body'].includes(k)))
    throw new RequestError('Unexpected message fields.')
  const contactId = field(input.contactId, 'Contact', true)
  const studentId = field(input.studentId, 'Student', true)
  const teacherId = user.role === 'teacher' ? user.id : contactId
  if (studentId !== (user.role === 'teacher' ? contactId : user.id) || !allowed(db, teacherId, studentId)) {
    throw new RequestError('Contact unavailable. Refresh the conversation list.', 403)
  }
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n').trim() : ''
  if (!body || body.length > 2000 || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(body))
    throw new RequestError('Enter a message of up to 2,000 characters.')
  db.prepare('INSERT INTO student_chat (id,teacherId,studentId,sender,time,body) VALUES (?,?,?,?,?,?)').run(
    nextId(db, 'chat'),
    teacherId,
    studentId,
    user.role,
    new Date().toISOString(),
    body,
  )
}

function meetingRole(user) {
  if (user.role !== 'teacher' && user.role !== 'parent') throw new RequestError('Access denied.', 403)
}

function meetings(db, user) {
  meetingRole(user)
  const now = new Date().toISOString()
  const pending = db.prepare(
    'SELECT requesterId,startsAt,endsAt,location,note FROM meeting_changes WHERE meetingId=? AND startsAt>?',
  )
  return db
    .prepare(
      `SELECT m.* ${activeMeetings} WHERE m.${user.role}Id=?
    ORDER BY (m.status IN ('Pending','Scheduled') AND m.startsAt>?) DESC,m.startsAt ASC`,
    )
    .all(user.id, now)
    .map((row) => ({
      ...row,
      ...(row.status === 'Scheduled' && row.startsAt > now && { change: pending.get(row.id, now) }),
      status:
        row.status === 'Pending' && row.startsAt <= now
          ? 'Expired'
          : row.status === 'Scheduled' && row.endsAt <= now
            ? 'Past'
            : row.status,
    }))
}

export function read(db, user) {
  const result = {}
  if (user.role === 'student' || user.role === 'teacher') result.chats = chats(db, user)
  if (user.role === 'teacher' || user.role === 'parent') {
    result.meetings = meetings(db, user)
    result.meetingSlots = availableSlots(db, user)
  }
  return result
}

function proposal(input) {
  const { startsAt, minutes } = input
  if (
    typeof startsAt !== 'string' ||
    !Number.isFinite(Date.parse(startsAt)) ||
    !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:00\.000Z$/.test(startsAt) ||
    new Date(startsAt).toISOString() !== startsAt ||
    Date.parse(startsAt) <= Date.now()
  ) {
    throw new RequestError('Choose a future meeting time.')
  }
  if (![15, 20, 30, 45, 60].includes(minutes)) throw new RequestError('Choose a meeting length.')
  const endsAt = new Date(Date.parse(startsAt) + minutes * 60000).toISOString()
  const value = field(input.location, 'Location', !input.video, 1800)
  const location = !value
    ? 'https://meet.jit.si/Classwell-' + randomUUID()
    : input.video || /^\w+:\/\//i.test(value)
      ? secureLink(value)
      : field(value, 'Location', true, 180)
  return { startsAt, endsAt, location }
}

// School dates follow UTC. Check both days of an overnight appointment.
// Half-open intervals allow consecutive slots and an end exactly at midnight.
function teachingConflict(db, { teacherId, startsAt, endsAt }) {
  if (
    db
      .prepare('SELECT 1 FROM live_lessons WHERE teacherId=? AND startsAt<? AND endsAt>?')
      .get(teacherId, endsAt, startsAt)
  )
    return true
  const from = startsAt.slice(0, 10)
  const to = endsAt.slice(0, 10)
  for (const date of new Set([from, to])) {
    const start = date === from ? startsAt.slice(11, 16) : '00:00'
    const end = date === to ? endsAt.slice(11, 16) : '24:00'
    if (end === '00:00') continue
    const day = new Date(date + 'T00:00Z').getUTCDay() || 7
    if (
      db
        .prepare(
          `SELECT 1 FROM leave_requests WHERE teacherId=? AND status='approved' AND ? BETWEEN startDate AND endDate
      UNION ALL SELECT 1 FROM periods p JOIN teacher_subjects ts ON ts.subjectId=p.subjectId
      JOIN academic_sessions a ON a.id=p.sessionId
      WHERE ts.teacherId=? AND ? BETWEEN a.startDate AND a.endDate AND p.day=? AND p.startTime<? AND p.endTime>?
      UNION ALL SELECT 1 FROM cover_requests WHERE substituteId=? AND date=? AND status IN ('Offered','Accepted')
        AND startTime<? AND endTime>? LIMIT 1`,
        )
        .get(teacherId, date, teacherId, date, day, end, start, teacherId, date, end, start)
    )
      return true
  }
  return false
}

function availableSlots(db, user) {
  const teacher = user.role === 'teacher'
  const scope = teacher
    ? 's.teacherId=?'
    : `s.teacherId IN (SELECT teacherId FROM (${families}) WHERE parentId=?)`
  const slots = db
    .prepare(`SELECT s.* FROM meeting_slots s WHERE ${scope} AND s.startsAt>? ORDER BY s.startsAt`)
    .all(user.id, new Date().toISOString())
  const result = []
  for (const slot of slots) {
    const blocked = teachingConflict(db, slot)
    if (!teacher && blocked) continue
    // Keep the room URL private until a family has actually booked a slot.
    const location = /^https:\/\//i.test(slot.location) ? 'Video meeting' : slot.location
    result.push({ ...slot, location, blocked })
  }
  return result
}

function checkSlot(db, slot, bookingId = null) {
  const { teacherId, parentId = null, studentId = null, startsAt, endsAt, id } = slot
  const collision = db
    .prepare(
      `SELECT 1 ${activeMeetings} WHERE m.id<>? AND m.startsAt<? AND m.endsAt>?
    AND ((m.status='Scheduled' AND (m.teacherId=? OR m.parentId=? OR m.studentId=?))
      OR (m.status='Pending' AND m.teacherId=? AND (? IS NULL OR (m.parentId=? AND m.studentId=?))))`,
    )
    .get(id || '', endsAt, startsAt, teacherId, parentId, studentId, teacherId, parentId, parentId, studentId)
  if (collision)
    throw new RequestError('This meeting conflicts with another appointment. Choose a different time.', 409)
  if (
    db
      .prepare('SELECT 1 FROM meeting_slots WHERE teacherId=? AND startsAt<? AND endsAt>? AND id<>?')
      .get(teacherId, endsAt, startsAt, bookingId ?? 0)
  )
    throw new RequestError(
      'That time is already offered. Choose another time or book the available slot.',
      409,
    )
  if (teachingConflict(db, slot))
    throw new RequestError('The teacher is unavailable at this time. Choose another time.', 409)
}

function offer(db, user, input) {
  if (user.role !== 'teacher') throw new RequestError('Only teachers may offer meeting slots.', 403)
  const slot = proposal(input)
  checkSlot(db, { teacherId: user.id, ...slot })
  db.prepare('INSERT INTO meeting_slots(teacherId,startsAt,endsAt,location) VALUES (?,?,?,?)').run(
    user.id,
    slot.startsAt,
    slot.endsAt,
    slot.location,
  )
}

function requestMeeting(db, user, input) {
  const booking = input.action === 'book'
  if (booking && user.role !== 'parent') throw new RequestError('Only parents may book meeting slots.', 403)
  const studentId = field(input.studentId, 'Student', true)
  const contactId = field(input.contactId, 'Contact', true)
  const [teacherId, parentId] = user.role === 'teacher' ? [user.id, contactId] : [contactId, user.id]
  if (
    !db
      .prepare(`SELECT 1 FROM (${families}) WHERE teacherId=? AND parentId=? AND studentId=?`)
      .get(teacherId, parentId, studentId)
  )
    throw new RequestError('This meeting contact is unavailable.', 403)
  const topic = field(input.topic, 'Topic', true, 240)
  const slot = booking
    ? db
        .prepare(
          'SELECT startsAt,endsAt,location FROM meeting_slots WHERE id=? AND teacherId=? AND startsAt>?',
        )
        .get(input.slotId, teacherId, new Date().toISOString())
    : proposal(input)
  if (!slot) throw new RequestError('This slot is no longer available. Refresh your meetings.', 409)
  checkSlot(db, { teacherId, parentId, studentId, ...slot }, booking ? input.slotId : null)
  const meetingId = nextId(db, 'meeting')
  db.prepare(
    `INSERT INTO parent_meetings
      (id,teacherId,parentId,studentId,requesterId,topic,startsAt,endsAt,location,status)
      VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    meetingId,
    teacherId,
    parentId,
    studentId,
    user.id,
    topic,
    slot.startsAt,
    slot.endsAt,
    slot.location,
    booking ? 'Scheduled' : 'Pending',
  )
  // Consume the offer in the same transaction. Cancelling a confirmed meeting
  // never republishes a private video link.
  if (booking) db.prepare('DELETE FROM meeting_slots WHERE id=?').run(input.slotId)
  return meetingId
}

// A pending change never releases a confirmed slot or reserves another one.
// Check the calendar both when proposing and when the other person accepts.
function reschedule(db, user, row, input, response) {
  const pending = db
    .prepare('SELECT * FROM meeting_changes WHERE meetingId=? AND startsAt>?')
    .get(row.id, new Date().toISOString())
  if (input.action === 'reschedule') {
    if (pending) throw new RequestError('Respond to the outstanding change first.', 409)
    const slot = proposal(input)
    if (slot.startsAt === row.startsAt && slot.endsAt === row.endsAt && slot.location === row.location)
      throw new RequestError('Choose a different time or location.')
    checkSlot(db, { ...row, ...slot })
    db.prepare('INSERT OR REPLACE INTO meeting_changes VALUES(?,?,?,?,?,?)').run(
      row.id,
      user.id,
      slot.startsAt,
      slot.endsAt,
      slot.location,
      response,
    )
    db.prepare('UPDATE parent_meetings SET revision=revision+1 WHERE id=?').run(row.id)
    return
  }
  if (!pending) throw new RequestError('This proposal is no longer available.', 409)
  if ((pending.requesterId === user.id) !== (input.action === 'withdrawChange'))
    throw new RequestError('Only the other participant can decide on the change.', 403)
  if (input.action === 'acceptChange') {
    const { startsAt, endsAt, location } = pending
    checkSlot(db, { ...row, startsAt, endsAt, location })
    db.prepare(
      'UPDATE parent_meetings SET startsAt=?,endsAt=?,location=?,response=?,revision=revision+1 WHERE id=?',
    ).run(startsAt, endsAt, location, response, row.id)
  } else {
    db.prepare('UPDATE parent_meetings SET response=?,revision=revision+1 WHERE id=?').run(response, row.id)
  }
  db.prepare('DELETE FROM meeting_changes WHERE meetingId=?').run(row.id)
}

function meeting(db, user, method, id, input) {
  meetingRole(user)
  if (method === 'POST' && !id) {
    if (input.action === 'offer') return offer(db, user, input)
    if (input.action === 'book' || input.action === 'withdraw') {
      if (!Number.isSafeInteger(input.slotId) || input.slotId < 1)
        throw new RequestError('Choose a meeting slot.')
      if (input.action === 'withdraw') {
        if (user.role !== 'teacher') throw new RequestError('Only teachers may withdraw meeting slots.', 403)
        const removed = db
          .prepare('DELETE FROM meeting_slots WHERE id=? AND teacherId=?')
          .run(input.slotId, user.id)
        if (!removed.changes)
          throw new RequestError('This slot is no longer available. Refresh your meetings.', 409)
        return
      }
    } else if (input.action !== undefined) throw new RequestError('Choose a meeting action.')
    return requestMeeting(db, user, input)
  }
  if (method !== 'PATCH' || !id) throw new RequestError('Method not allowed.', 405)
  const row = db.prepare(`SELECT m.* ${activeMeetings} WHERE m.${user.role}Id=? AND m.id=?`).get(user.id, id)
  if (!row) throw new RequestError('Appointment unavailable.', 404)
  if (
    input.revision !== row.revision ||
    !['Scheduled', 'Pending'].includes(row.status) ||
    Date.parse(row.startsAt) <= Date.now()
  ) {
    throw new RequestError('This appointment has changed or passed. Refresh your meetings.', 409)
  }
  const { action } = input
  const response = field(input.response, 'Response', false, 300)
  if (
    row.status === 'Scheduled' &&
    ['reschedule', 'acceptChange', 'declineChange', 'withdrawChange'].includes(action)
  )
    return reschedule(db, user, row, input, response)
  const canCancel = row.status === 'Scheduled' || row.requesterId === user.id
  if ((canCancel && action !== 'cancel') || (!canCancel && action === 'cancel'))
    throw new RequestError('You cannot make this decision.', 403)
  if (!['accept', 'decline', 'cancel', 'propose'].includes(action))
    throw new RequestError('Choose a meeting action.')
  if (action === 'propose') {
    const slot = proposal(input)
    checkSlot(db, { ...row, ...slot })
    db.prepare(
      `UPDATE parent_meetings SET requesterId=?,startsAt=?,endsAt=?,location=?,response=?,revision=revision+1 WHERE id=?`,
    ).run(user.id, slot.startsAt, slot.endsAt, slot.location, response, id)
    return
  }
  if (action === 'accept') checkSlot(db, row)
  if (action === 'cancel') db.prepare('DELETE FROM meeting_changes WHERE meetingId=?').run(id)
  const status = action === 'accept' ? 'Scheduled' : action === 'decline' ? 'Declined' : 'Cancelled'
  db.prepare('UPDATE parent_meetings SET status=?,response=?,revision=revision+1 WHERE id=?').run(
    status,
    response,
    id,
  )
}

export function edit(db, user, method, collection, id, input) {
  return transaction(db, () => {
    if (collection === 'chat') return chat(db, user, method, id, input)
    if (collection === 'meetings') {
      const created = meeting(db, user, method, id, input)
      if (created || id) meetingNotice(db, user, created || id, input.action)
      return
    }
    throw new RequestError('Unknown endpoint.', 404)
  })
}
