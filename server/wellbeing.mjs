import { transaction } from './sqlite.mjs'
import { delegation } from './control.mjs'
import { schoolDate } from './academics.mjs'
import { RequestError, field } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS clinic_profiles (
    studentId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
    allergies TEXT NOT NULL, history TEXT NOT NULL, updated TEXT NOT NULL, author TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS clinic_visits (
    id INTEGER PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    time TEXT NOT NULL, reason TEXT NOT NULL, treatment TEXT NOT NULL, privateNote TEXT NOT NULL, author TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS visits_student ON clinic_visits(studentId);
  CREATE TABLE IF NOT EXISTS clinic_medications (
    id INTEGER PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    medication TEXT NOT NULL, directions TEXT NOT NULL, untilDate TEXT NOT NULL,
    created TEXT NOT NULL, author TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Declined','Withdrawn','Stopped')),
    parentId TEXT, signedBy TEXT, signedAt TEXT, closedAt TEXT, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS medication_student ON clinic_medications(studentId);
  CREATE TABLE IF NOT EXISTS clinic_doses (
    id INTEGER PRIMARY KEY, medicationId INTEGER NOT NULL REFERENCES clinic_medications(id),
    time TEXT NOT NULL, author TEXT NOT NULL, detail TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS dose_medication ON clinic_doses(medicationId);
  CREATE TRIGGER IF NOT EXISTS medication_unlinked AFTER DELETE ON parent_students BEGIN
    UPDATE clinic_medications SET status='Withdrawn',revision=revision+1,closedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE parentId=OLD.parentId AND studentId=OLD.studentId AND status='Approved';
  END;
  CREATE TABLE IF NOT EXISTS counselor_appointments (
    id INTEGER PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    requested TEXT NOT NULL, topic TEXT NOT NULL, counselorId TEXT REFERENCES users(id),
    startsAt TEXT, place TEXT, status TEXT NOT NULL DEFAULT 'Requested'
      CHECK(status IN ('Requested','Scheduled','Completed','Cancelled')),
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS counselor_duration(
    appointmentId INTEGER PRIMARY KEY REFERENCES counselor_appointments(id) ON DELETE CASCADE,
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 15 AND 120)
  );
  CREATE INDEX IF NOT EXISTS appointments_student ON counselor_appointments(studentId);
  CREATE INDEX IF NOT EXISTS appointments_schedule ON counselor_appointments(startsAt) WHERE status='Scheduled';
  CREATE TABLE IF NOT EXISTS counselor_notes (
    id INTEGER PRIMARY KEY, appointmentId INTEGER NOT NULL REFERENCES counselor_appointments(id),
    authorId TEXT NOT NULL REFERENCES users(id), time TEXT NOT NULL, detail TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hostel_roll (
    stayId TEXT NOT NULL REFERENCES hostel_stays(id), date TEXT NOT NULL,
    period TEXT NOT NULL CHECK(period IN ('Morning','Evening')),
    status TEXT NOT NULL CHECK(status IN ('Present','Absent','Excused')),
    author TEXT NOT NULL, updated TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(stayId,date,period)
  );
  CREATE TABLE IF NOT EXISTS student_incidents (
    id INTEGER PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    area TEXT NOT NULL CHECK(area IN ('residence','discipline')), stayId TEXT REFERENCES hostel_stays(id),
    date TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, author TEXT NOT NULL,
    resolution TEXT, resolvedBy TEXT, resolvedAt TEXT
  );
  CREATE INDEX IF NOT EXISTS incidents_by_student ON student_incidents(studentId);
`

const areas = ['clinic', 'counseling', 'residence', 'discipline']
function access(db, user) {
  if (user?.role !== 'admin') return []
  const member = delegation(db, user)
  return member ? areas.filter((key) => member.allowed.includes(key)) : areas
}

function clinic(db, user, staff) {
  // Select family-visible columns explicitly. A change to a clinical table must
  // never automatically add private fields to a family response.
  const scope = staff
    ? '1'
    : user.role === 'student'
      ? 'studentId=?'
      : 'studentId IN (SELECT studentId FROM parent_students WHERE parentId=?)'
  const rows = (sql) => db.prepare(sql).all(...(staff ? [] : [user.id]))
  const profiles = rows(
    `SELECT studentId,allergies,history,updated,author,revision FROM clinic_profiles WHERE ${scope}`,
  )
  const visits = rows(`SELECT id,studentId,time,reason,treatment,author${staff ? ',privateNote' : ''}
    FROM clinic_visits WHERE ${scope} ORDER BY id DESC`)
  const medications = rows(`SELECT id,studentId,medication,directions,untilDate,created,author,
    CASE WHEN status IN ('Pending','Approved') AND untilDate<date('now') THEN 'Expired' ELSE status END AS status,
    signedBy,signedAt,closedAt,revision FROM clinic_medications WHERE ${scope} ORDER BY id DESC`)
  const doses = rows(`SELECT d.id,d.medicationId,d.time,d.author,d.detail
    FROM clinic_doses d JOIN clinic_medications m ON m.id=d.medicationId
    WHERE ${scope} ORDER BY d.id DESC`)
  return { profiles, visits, medications, doses }
}

function counseling(db, user, staff) {
  const appointments = db
    .prepare(
      `
    SELECT a.id,a.studentId,a.requested,a.topic,a.startsAt,a.place,a.status,a.revision,c.name AS counselor,coalesce(d.minutes,30) duration
    FROM counselor_appointments a LEFT JOIN users c ON a.counselorId=c.id LEFT JOIN counselor_duration d ON d.appointmentId=a.id
    WHERE ${staff ? "a.status='Requested' OR a.counselorId=?" : 'a.studentId=?'}
    ORDER BY a.startsAt,a.requested`,
    )
    .all(user.id)
  if (!staff) return { appointments }
  // Notes do not enter the shared request queue, even for another administrator.
  const notes = db
    .prepare('SELECT appointmentId,time,detail FROM counselor_notes WHERE authorId=? ORDER BY id DESC')
    .all(user.id)
  return { appointments, notes }
}

export function read(db, user) {
  const allowed = access(db, user)
  const family = ['parent', 'student'].includes(user?.role)
  if (!allowed.length && !family) return {}
  const wellbeing = {}
  if (allowed.includes('clinic') || family) wellbeing.clinic = clinic(db, user, !family)
  if (allowed.includes('counseling') || user.role === 'student')
    wellbeing.counseling = counseling(db, user, !family)
  if (allowed.includes('residence'))
    wellbeing.roll = db.prepare('SELECT * FROM hostel_roll ORDER BY date DESC,period').all()
  for (const area of ['residence', 'discipline']) {
    if (allowed.includes(area))
      wellbeing[area] = db
        .prepare(
          'SELECT * FROM student_incidents WHERE area=? ORDER BY resolvedAt IS NOT NULL,date DESC,id DESC',
        )
        .all(area)
  }
  return { wellbeing }
}

function check(condition, message, status = 400) {
  if (!condition) throw new RequestError(message, status)
}
function permit(condition) {
  check(condition, 'This action is outside your assigned permissions.', 403)
}
function fresh(row, input) {
  check(row && row.revision === input.revision, 'Record changed. Refresh before continuing.', 409)
}
function paragraph(value, label, required = true) {
  const text = typeof value === 'string' ? value.trim().replace(/\r\n?/g, '\n') : value
  field(typeof text === 'string' ? text.replaceAll('\n', ' ') : text, label, required, 2000)
  return text ?? ''
}
function student(db, input) {
  const id = field(input.studentId, 'Student', true)
  check(db.prepare("SELECT 1 FROM users WHERE role='student' AND id=?").get(id), 'Student unavailable.', 404)
  return id
}
export function medication(db, user, input, now, author, slotId) {
  const { action, id } = input
  const plan = db.prepare('SELECT * FROM clinic_medications WHERE id=?').get(id)
  if (user.role === 'parent') {
    permit(
      plan &&
        db
          .prepare('SELECT 1 FROM parent_students WHERE studentId=? AND parentId=?')
          .get(plan.studentId, user.id),
    )
  }
  fresh(plan, input)
  check(plan.untilDate >= now.slice(0, 10), 'Medication permission has expired.', 409)
  if (action === 'consent') {
    check(
      plan.status === 'Pending' && ['Approved', 'Declined'].includes(input.decision),
      'Choose a decision on a pending request.',
      409,
    )
    db.prepare(
      'UPDATE clinic_medications SET status=?,parentId=?,signedBy=?,signedAt=?,revision=revision+1 WHERE id=?',
    ).run(input.decision, user.id, author, now, id)
  } else if (action === 'dose') {
    check(
      plan.status === 'Approved' &&
        db
          .prepare('SELECT 1 FROM parent_students WHERE studentId=? AND parentId=?')
          .get(plan.studentId, plan.parentId),
      'Current parental approval is required.',
      409,
    )
    if (!slotId)
      check(
        !db
          .prepare(
            'SELECT 1 FROM clinic_schedule WHERE medicationId=? AND doseId IS NULL AND skipped IS NULL',
          )
          .get(id),
        'Use the medication schedule to record this dose.',
        409,
      )
    const dose = db
      .prepare('INSERT INTO clinic_doses(medicationId,time,author,detail) VALUES(?,?,?,?)')
      .run(id, now, author, field(input.detail, 'Dose given', true, 250))
    if (slotId)
      check(
        db
          .prepare(
            'UPDATE clinic_schedule SET doseId=? WHERE id=? AND medicationId=? AND doseId IS NULL AND skipped IS NULL AND due<=?',
          )
          .run(dose.lastInsertRowid, slotId, id, now).changes,
        'Scheduled dose unavailable.',
        409,
      )
    db.prepare('UPDATE clinic_medications SET revision=revision+1 WHERE id=?').run(id)
  } else {
    const stop = action === 'stop'
    check(
      plan.status === 'Approved' || (stop && plan.status === 'Pending'),
      'This request is already closed.',
      409,
    )
    db.prepare('UPDATE clinic_medications SET status=?,closedAt=?,revision=revision+1 WHERE id=?').run(
      stop ? 'Stopped' : 'Withdrawn',
      now,
      id,
    )
  }
}

export function appointment(db, user, input, now) {
  const { action, id } = input
  const studentView = user.role === 'student'
  if (action === 'request') {
    check(
      !db
        .prepare("SELECT 1 FROM counselor_appointments WHERE studentId=? AND status='Requested'")
        .get(user.id),
      'You already have a pending request.',
      409,
    )
    db.prepare('INSERT INTO counselor_appointments(studentId,requested,topic) VALUES(?,?,?)').run(
      user.id,
      now,
      field(input.topic, 'Topic', true, 200),
    )
    return
  }
  const current = id ? db.prepare('SELECT * FROM counselor_appointments WHERE id=?').get(id) : null
  if (id) {
    permit(
      current &&
        (studentView
          ? current.studentId === user.id
          : current.counselorId === user.id || current.status === 'Requested'),
    )
    fresh(current, input)
  } else check(action === 'schedule', 'Choose an appointment.')
  if (action === 'note') {
    permit(current.counselorId === user.id && current.status !== 'Cancelled')
    db.prepare('INSERT INTO counselor_notes(appointmentId,authorId,time,detail) VALUES(?,?,?,?)').run(
      id,
      user.id,
      now,
      paragraph(input.detail, 'Case note'),
    )
    return
  }
  check(!current || ['Requested', 'Scheduled'].includes(current.status), 'This appointment is closed.', 409)
  if (action === 'schedule') {
    const studentId = current?.studentId ?? student(db, input)
    const place = field(input.place, 'Meeting place', true)
    const start = field(input.startsAt, 'Appointment time', true)
    const ms = Date.parse(start)
    check(
      Number.isFinite(ms) && start.length === 24 && new Date(ms).toISOString() === start && start > now,
      'Choose a future appointment time.',
    )
    const duration =
      input.duration ??
      (id
        ? db.prepare('SELECT minutes FROM counselor_duration WHERE appointmentId=?').get(id)?.minutes
        : undefined) ??
      30
    check(
      Number.isInteger(duration) && duration >= 15 && duration <= 120 && duration % 5 === 0,
      'Choose 15–120 minutes in steps of 5.',
    )
    check(
      !db
        .prepare(
          `SELECT 1 FROM counselor_appointments a LEFT JOIN counselor_duration d ON d.appointmentId=a.id
      WHERE a.status='Scheduled' AND a.id<>? AND (a.studentId=? OR a.counselorId=?)
      AND round(unixepoch(a.startsAt,'subsec')*1000)+coalesce(d.minutes,30)*60000>? AND a.startsAt<?`,
        )
        .get(id ?? 0, studentId, user.id, ms, new Date(ms + duration * 60000).toISOString()),
      'The student or counselor has another appointment during this time.',
      409,
    )
    let savedId = id
    if (current)
      db.prepare(
        "UPDATE counselor_appointments SET counselorId=?,startsAt=?,place=?,status='Scheduled',revision=revision+1 WHERE id=?",
      ).run(user.id, start, place, id)
    else
      savedId = db
        .prepare(
          "INSERT INTO counselor_appointments(studentId,requested,topic,counselorId,startsAt,place,status) VALUES(?,?,'',?,?,?,'Scheduled')",
        )
        .run(studentId, now, user.id, start, place).lastInsertRowid
    db.prepare('INSERT OR REPLACE INTO counselor_duration VALUES(?,?)').run(savedId, duration)
  } else {
    if (action === 'complete')
      check(
        current.status === 'Scheduled' && current.startsAt <= now,
        'The appointment has not started.',
        409,
      )
    db.prepare('UPDATE counselor_appointments SET status=?,revision=revision+1 WHERE id=?').run(
      action === 'cancel' ? 'Cancelled' : 'Completed',
      id,
    )
  }
}

function roll(db, input, now, author) {
  const { period, records } = input
  const date = schoolDate(input.date)
  check(date === now.slice(0, 10), 'Roll call is available for today only (UTC).', 409)
  check(['Morning', 'Evening'].includes(period), 'Choose a roll call.')
  check(Array.isArray(records) && records.length > 0, 'Select at least one resident.')
  const seen = new Set()
  const lookup =
    db.prepare(`SELECT coalesce(r.revision,0) AS revision FROM hostel_stays s LEFT JOIN hostel_roll r
    ON s.id=r.stayId AND date=? AND period=? WHERE s.id=? AND departure IS NULL`)
  const save =
    db.prepare(`INSERT INTO hostel_roll(stayId,date,period,status,author,updated) VALUES(?,?,?,?,?,?)
    ON CONFLICT(stayId,date,period) DO UPDATE SET status=excluded.status,author=excluded.author,updated=excluded.updated,revision=revision+1`)
  for (const row of records) {
    const stayId = field(row?.stayId, 'Stay', true)
    check(
      !seen.has(stayId) && ['Present', 'Absent', 'Excused'].includes(row.status),
      'Choose one valid status per resident.',
    )
    seen.add(stayId)
    fresh(lookup.get(date, period, stayId), row)
    save.run(stayId, date, period, row.status, author, now)
  }
}

function incident(db, input, now, author) {
  const { area } = input
  if (input.action === 'resolve') {
    const result = db
      .prepare(
        'UPDATE student_incidents SET resolution=?,resolvedBy=?,resolvedAt=? WHERE id=? AND area=? AND resolvedAt IS NULL',
      )
      .run(paragraph(input.resolution, 'Resolution'), author, now, input.id, area)
    check(result.changes, 'Incident unavailable or already resolved.', 409)
    return
  }
  const studentId = student(db, input)
  const date = schoolDate(input.date)
  check(date <= now.slice(0, 10), 'Choose today or an earlier date.')
  let stayId = null
  if (area === 'residence') {
    stayId = field(input.stayId, 'Hostel stay', true)
    check(
      db
        .prepare(
          'SELECT 1 FROM hostel_stays WHERE id=? AND studentId=? AND substr(arrival,1,10)<=? AND departure IS NULL',
        )
        .get(stayId, studentId, date),
      'Choose a current resident and a date during their stay.',
      409,
    )
  }
  db.prepare(
    'INSERT INTO student_incidents(studentId,area,stayId,date,title,detail,author) VALUES(?,?,?,?,?,?,?)',
  ).run(
    studentId,
    area,
    stayId,
    date,
    field(input.title, 'Incident title', true),
    paragraph(input.detail, 'Incident details'),
    author,
  )
}

export function edit(db, user, method, collection, id, input) {
  check(method === 'POST' && collection === 'wellbeing' && !id, 'Method not allowed.', 405)
  transaction(db, () => {
    const allowed = access(db, user)
    const { action } = input
    const now = new Date().toISOString()
    permit(allowed.length || ['student', 'parent'].includes(user?.role))
    const author = db.prepare('SELECT name FROM users WHERE id=?').get(user.id)?.name
    permit(author)
    if (input.id !== undefined) check(Number.isSafeInteger(input.id) && input.id > 0, 'Invalid record ID.')
    switch (action) {
      case 'profile': {
        permit(allowed.includes('clinic'))
        const studentId = student(db, input)
        fresh(
          db.prepare('SELECT revision FROM clinic_profiles WHERE studentId=?').get(studentId) ?? {
            revision: 0,
          },
          input,
        )
        db.prepare(
          `INSERT INTO clinic_profiles(studentId,allergies,history,updated,author) VALUES(?,?,?,?,?)
          ON CONFLICT(studentId) DO UPDATE SET allergies=excluded.allergies,history=excluded.history,
          updated=excluded.updated,author=excluded.author,revision=revision+1`,
        ).run(
          studentId,
          paragraph(input.allergies, 'Allergies'),
          paragraph(input.history, 'Medical history'),
          now,
          author,
        )
        return
      }
      case 'visit':
        permit(allowed.includes('clinic'))
        db.prepare(
          'INSERT INTO clinic_visits(studentId,time,reason,treatment,privateNote,author) VALUES(?,?,?,?,?,?)',
        ).run(
          student(db, input),
          now,
          field(input.reason, 'Reason for visit', true, 200),
          paragraph(input.treatment, 'Care provided'),
          paragraph(input.privateNote, 'Clinic note', false),
          author,
        )
        return
      case 'medication': {
        permit(allowed.includes('clinic'))
        const studentId = student(db, input)
        const until = schoolDate(input.untilDate)
        check(until >= now.slice(0, 10), 'Choose today or a future date.')
        check(
          db.prepare('SELECT 1 FROM parent_students WHERE studentId=?').get(studentId),
          'Link a parent before requesting permission.',
          409,
        )
        db.prepare(
          'INSERT INTO clinic_medications(studentId,medication,directions,untilDate,created,author) VALUES(?,?,?,?,?,?)',
        ).run(
          studentId,
          field(input.medication, 'Medication', true),
          paragraph(input.directions, 'Directions'),
          until,
          now,
          author,
        )
        return
      }
      case 'consent':
      case 'withdraw':
      case 'dose':
      case 'stop':
        permit(['consent', 'withdraw'].includes(action) ? user.role === 'parent' : allowed.includes('clinic'))
        check(input.id, 'Choose a medication.')
        return medication(db, user, input, now, author)
      case 'request':
      case 'schedule':
      case 'note':
      case 'complete':
      case 'cancel':
        permit(
          action === 'request'
            ? user.role === 'student'
            : allowed.includes('counseling') || (action === 'cancel' && user.role === 'student'),
        )
        return appointment(db, user, input, now)
      case 'roll':
        permit(allowed.includes('residence'))
        return roll(db, input, now, author)
      case 'incident':
      case 'resolve':
        permit(['residence', 'discipline'].includes(input.area) && allowed.includes(input.area))
        if (action === 'resolve') check(input.id, 'Choose an incident.')
        return incident(db, input, now, author)
      default:
        throw new RequestError('Choose a valid action.')
    }
  })
}
