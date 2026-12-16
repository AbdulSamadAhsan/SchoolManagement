import { transaction } from './sqlite.mjs'
import { RequestError, field } from './validation.mjs'
import { schoolDate } from './academics.mjs'
import { check, permit, fresh, instant, note } from './safety-base.mjs'
import * as fleet from './shift-safety.mjs'

export const schema = `
 ${fleet.schema}
 CREATE TABLE IF NOT EXISTS gate_entries(
   id INTEGER PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id), arrived TEXT NOT NULL,
   enteredBy TEXT NOT NULL, contactId TEXT, contact TEXT, departed TEXT, releasedBy TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS gate_present ON gate_entries(studentId) WHERE departed IS NULL;
 CREATE TABLE IF NOT EXISTS gate_receipts(
   entryId INTEGER NOT NULL REFERENCES gate_entries(id), parentId TEXT NOT NULL, studentId TEXT NOT NULL,
   seen TEXT, PRIMARY KEY(entryId,parentId),
   FOREIGN KEY(parentId,studentId) REFERENCES parent_students(parentId,studentId) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS gate_incidents(
   id INTEGER PRIMARY KEY, title TEXT NOT NULL, detail TEXT NOT NULL, created TEXT NOT NULL, author TEXT NOT NULL,
   resolution TEXT, resolved TEXT, resolvedBy TEXT);
 CREATE TABLE IF NOT EXISTS protection_cases(
   id INTEGER PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id), created TEXT NOT NULL, authorId TEXT NOT NULL,
   detail TEXT NOT NULL, ownerId TEXT NOT NULL, reviewerId TEXT NOT NULL, deadline TEXT NOT NULL,
   escalated TEXT, closed TEXT, revision INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS protection_steps(
   id INTEGER PRIMARY KEY, caseId INTEGER NOT NULL REFERENCES protection_cases(id), created TEXT NOT NULL,
   author TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS discipline_followup(
   incidentId INTEGER PRIMARY KEY REFERENCES student_incidents(id), ownerId TEXT NOT NULL, due TEXT NOT NULL,
   assignedBy TEXT NOT NULL, updated TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS clinic_schedule(
   id INTEGER PRIMARY KEY, medicationId INTEGER NOT NULL REFERENCES clinic_medications(id), due TEXT NOT NULL,
   scheduledBy TEXT NOT NULL, doseId INTEGER UNIQUE REFERENCES clinic_doses(id), skipped TEXT, reason TEXT,
   recordedBy TEXT, UNIQUE(medicationId,due));
 CREATE TABLE IF NOT EXISTS outing_passes(
   id INTEGER PRIMARY KEY, stayId TEXT NOT NULL REFERENCES hostel_stays(id), place TEXT NOT NULL,
   due TEXT NOT NULL, issued TEXT NOT NULL, author TEXT NOT NULL, returned TEXT, receivedBy TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS outing_open ON outing_passes(stayId) WHERE returned IS NULL;
 CREATE TABLE IF NOT EXISTS visitor_bookings(
   id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, purpose TEXT NOT NULL,
   hostId TEXT NOT NULL, host TEXT NOT NULL, expected TEXT NOT NULL, author TEXT NOT NULL,
   decision TEXT, reviewed TEXT, visitId TEXT REFERENCES campus_visits(id), cancelled TEXT);
`
import { receiveVisitor } from './campus.mjs'
import { medication, appointment } from './wellbeing.mjs'

const activeStudents = `SELECT id,name FROM users u WHERE role='student' AND NOT EXISTS
 (SELECT 1 FROM inactive_students i WHERE i.studentId=u.id)`
const verified = `SELECT c.id,c.studentId,c.name,c.relationship,c.revision,c.untilDate FROM family_contacts c
 JOIN parent_students p ON p.studentId=c.studentId AND p.parentId=c.parentId
 WHERE c.status='Verified' AND c.untilDate>=date('now')`
function student(db, id) {
  const row = db.prepare(activeStudents + ' AND id=?').get(field(id, 'Student', true))
  check(row, 'Choose a current student.', 409)
  return row.id
}
function eligible(db, grant) {
  return db
    .prepare(
      `SELECT id,name FROM users u WHERE role='admin' AND password IS NOT NULL AND
   (u.id NOT LIKE 'OFC-%' OR EXISTS(SELECT 1 FROM office_members m JOIN office_assignments a ON m.userId=a.userId
     JOIN access_roles r ON r.id=a.roleId JOIN json_each(r.grants) p WHERE m.userId=u.id AND m.enabled=1 AND p.value=?
     AND NOT EXISTS(SELECT 1 FROM office_scopes o WHERE o.userId=m.userId))) ORDER BY name`,
    )
    .all(grant)
}
function gate(db, user) {
  if (user.role === 'parent')
    return {
      receipts: db
        .prepare(
          `SELECT e.id,s.name,e.contact,e.departed,r.seen FROM gate_receipts r
    JOIN gate_entries e ON e.id=r.entryId JOIN users s ON s.id=r.studentId WHERE r.parentId=? ORDER BY e.departed DESC`,
        )
        .all(user.id),
    }
  return {
    students: db.prepare(activeStudents + ' ORDER BY name').all(),
    contacts: db.prepare(verified + ' ORDER BY c.name').all(),
    entries: db
      .prepare(
        `SELECT e.*,u.name FROM gate_entries e JOIN users u ON u.id=e.studentId
      ORDER BY e.departed IS NOT NULL,e.id DESC`,
      )
      .all(),
    incidents: db.prepare('SELECT * FROM gate_incidents ORDER BY resolved IS NOT NULL,id DESC').all(),
  }
}
function changeGate(db, user, input, author, now) {
  const { action, id } = input
  if (user.role === 'parent') {
    permit(action === 'seen')
    fresh(
      db
        .prepare('UPDATE gate_receipts SET seen=? WHERE entryId=? AND parentId=? AND seen IS NULL')
        .run(now, id ?? 0, user.id).changes,
    )
  } else if (action === 'entry') {
    const studentId = student(db, input.studentId)
    check(
      !db.prepare('SELECT 1 FROM gate_entries WHERE studentId=? AND departed IS NULL').get(studentId),
      'This student is already checked in.',
      409,
    )
    db.prepare('INSERT INTO gate_entries(studentId,arrived,enteredBy) VALUES(?,?,?)').run(
      studentId,
      now,
      author,
    )
  } else if (action === 'handoff') {
    const studentId = student(db, input.studentId)
    const contact = db
      .prepare(verified + ' AND c.studentId=? AND c.id=?')
      .get(studentId, field(input.contactId, 'Contact', true))
    check(
      contact && contact.revision === input.revision,
      'This pickup authorization is no longer current.',
      409,
    )
    check(input.checked === true, 'Verify the adult’s identity before release.')
    fresh(
      db
        .prepare(
          'UPDATE gate_entries SET contactId=?,contact=?,departed=?,releasedBy=? WHERE id=? AND studentId=? AND departed IS NULL',
        )
        .run(contact.id, contact.name, now, author, id ?? 0, studentId).changes,
    )
    fresh(
      db
        .prepare(
          'INSERT INTO gate_receipts(entryId,parentId,studentId) SELECT ?,parentId,studentId FROM parent_students WHERE studentId=?',
        )
        .run(id, studentId).changes,
    )
  } else if (action === 'incident') {
    db.prepare('INSERT INTO gate_incidents(title,detail,created,author) VALUES(?,?,?,?)').run(
      field(input.title, 'Title', true),
      note(input.detail),
      now,
      author,
    )
  } else if (action === 'resolve') {
    fresh(
      db
        .prepare(
          'UPDATE gate_incidents SET resolution=?,resolved=?,resolvedBy=? WHERE id=? AND resolved IS NULL',
        )
        .run(note(input.detail, 'Resolution'), now, author, id ?? 0).changes,
    )
  } else throw new RequestError('Unknown gate action.')
}

// The reviewer only sees escalated referrals. Elapsed deadlines take effect on every read and write,
// even when the daily maintenance job has not run. Notes never enter the general activity stream.
const escalated = `coalesce(c.escalated,CASE WHEN c.closed IS NULL AND c.deadline<=strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN c.deadline END)`
const referrals = `SELECT c.id,c.created,c.studentId,u.name,c.detail,c.revision,c.deadline,c.closed,${escalated} escalated,
  a.name author,b.name owner,r.name reviewer FROM protection_cases c JOIN users u ON u.id=c.studentId
  JOIN users a ON a.id=c.authorId JOIN users b ON b.id=c.ownerId JOIN users r ON r.id=c.reviewerId
  WHERE (c.authorId=? OR c.ownerId=? OR (c.reviewerId=? AND ${escalated} IS NOT NULL))`
export function daily(db) {
  db.prepare(
    `UPDATE protection_cases SET escalated=deadline WHERE closed IS NULL AND escalated IS NULL
    AND deadline<=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run()
}
function protection(db, user) {
  const cases = db
    .prepare(referrals + ' ORDER BY c.closed IS NOT NULL,c.deadline')
    .all(user.id, user.id, user.id)
  const records = db.prepare('SELECT * FROM protection_steps WHERE caseId=? ORDER BY id')
  for (const entry of cases) entry.steps = records.all(entry.id)
  return {
    students: db.prepare(activeStudents + ' ORDER BY name').all(),
    officers: eligible(db, 'safeguarding'),
    cases,
  }
}
function changeProtection(db, user, input, author, now) {
  const { action, id } = input
  const detail = note(input.detail)
  if (action === 'refer') {
    const { ownerId, reviewerId } = input
    const officers = eligible(db, 'safeguarding').map((x) => x.id)
    check(
      officers.includes(ownerId) && officers.includes(reviewerId) && ownerId !== reviewerId,
      'Choose a case owner and a different reviewer.',
    )
    const deadline = instant(input.deadline, 'Escalation deadline')
    check(deadline > now, 'Choose a future deadline.')
    db.prepare(
      'INSERT INTO protection_cases(studentId,created,authorId,detail,ownerId,reviewerId,deadline) VALUES(?,?,?,?,?,?,?)',
    ).run(student(db, input.studentId), now, user.id, detail, ownerId, reviewerId, deadline)
    return
  }
  daily(db)
  const row = db.prepare(referrals + ' AND c.id=?').get(user.id, user.id, user.id, id ?? 0)
  permit(row)
  fresh(!row.closed && row.revision === input.revision)
  check(['Action', 'Escalate', 'Close'].includes(action), 'Choose a referral action.')
  if (action === 'Escalate') fresh(!row.escalated)
  db.prepare('INSERT INTO protection_steps(caseId,created,author,kind,detail) VALUES(?,?,?,?,?)').run(
    id,
    now,
    author,
    action,
    detail,
  )
  db.prepare('UPDATE protection_cases SET revision=revision+1,escalated=?,closed=? WHERE id=?').run(
    action === 'Escalate' ? now : row.escalated,
    action === 'Close' ? now : null,
    id,
  )
}

const hosts =
  "SELECT id,name FROM users WHERE password IS NOT NULL AND (role='teacher' OR (role='admin' AND id NOT LIKE 'OFC-%'))"
function followups(db, user, ctx) {
  const result = {}
  if (ctx.has('visitors') || user.role === 'teacher') {
    const reception = ctx.has('visitors')
    if (reception) result.hosts = db.prepare(hosts + ' ORDER BY name').all()
    result.bookings = db
      .prepare(
        `SELECT id,name,hostId,host,purpose,expected,decision,reviewed,visitId,cancelled,author${reception ? ',phone' : ''}
      FROM visitor_bookings WHERE ? OR hostId=? ORDER BY expected DESC`,
      )
      .all(+reception, user.id)
  }
  if (ctx.has('residence')) {
    result.residents = db
      .prepare(
        `SELECT s.id,u.name,s.studentId FROM hostel_stays s JOIN users u ON u.id=s.studentId WHERE s.departure IS NULL ORDER BY u.name`,
      )
      .all()
    result.outings = db
      .prepare(
        `SELECT p.*,s.studentId,u.name FROM outing_passes p JOIN hostel_stays s ON s.id=p.stayId JOIN users u ON u.id=s.studentId
      ORDER BY p.returned IS NOT NULL,p.due`,
      )
      .all()
  }
  if (ctx.has('discipline')) {
    result.owners = eligible(db, 'discipline')
    result.cases = db
      .prepare(
        `SELECT i.id,i.title,i.date,i.studentId,s.name,d.ownerId,d.due,d.assignedBy,u.name owner,coalesce(d.revision,0) revision
      FROM student_incidents i JOIN users s ON s.id=i.studentId LEFT JOIN discipline_followup d ON d.incidentId=i.id
      LEFT JOIN users u ON u.id=d.ownerId WHERE i.area='discipline' AND i.resolvedAt IS NULL ORDER BY d.due,i.date`,
      )
      .all()
  }
  if (ctx.has('clinic')) {
    result.medications = db
      .prepare(
        `SELECT m.id,m.studentId,u.name,m.medication,m.directions,m.untilDate,m.revision FROM clinic_medications m JOIN users u ON u.id=m.studentId
      JOIN parent_students p ON p.studentId=m.studentId AND p.parentId=m.parentId WHERE m.status='Approved' AND m.untilDate>=date('now') ORDER BY u.name`,
      )
      .all()
    result.schedule = db
      .prepare(
        `SELECT d.id,d.medicationId,d.due,d.skipped,d.reason,d.recordedBy,c.time given,c.detail,c.author,d.scheduledBy,
      m.medication,m.studentId,u.name,m.status,m.untilDate,m.closedAt,m.revision FROM clinic_schedule d JOIN clinic_medications m ON m.id=d.medicationId
      JOIN users u ON u.id=m.studentId LEFT JOIN clinic_doses c ON c.id=d.doseId ORDER BY d.due`,
      )
      .all()
  }
  if (ctx.has('counseling')) {
    result.students = db.prepare(activeStudents + ' ORDER BY name').all()
    result.appointments = db
      .prepare(
        `SELECT a.id,a.startsAt,a.studentId,a.place,s.name,coalesce(d.minutes,30) duration FROM counselor_appointments a JOIN users s ON s.id=a.studentId LEFT JOIN counselor_duration d ON d.appointmentId=a.id
      WHERE a.counselorId=? AND a.status='Scheduled' ORDER BY a.startsAt`,
      )
      .all(user.id)
  }
  return result
}
function booking(db, user, input, author, now, ctx) {
  const { action, id } = input
  permit(ctx.has('visitors') || (user.role === 'teacher' && action === 'review'))
  if (action === 'book') {
    const host = db.prepare(hosts + ' AND id=?').get(field(input.hostId, 'Host', true))
    fresh(host)
    const expected = instant(input.expected, 'Visit time')
    check(expected > now, 'Choose a future visit.')
    db.prepare(
      'INSERT INTO visitor_bookings(name,phone,purpose,hostId,host,expected,author) VALUES(?,?,?,?,?,?,?)',
    ).run(
      field(input.name, 'Visitor', true),
      field(input.phone, 'Phone', false, 40),
      field(input.purpose, 'Purpose', true, 250),
      host.id,
      host.name,
      expected,
      author,
    )
    return
  }
  const row = db.prepare('SELECT * FROM visitor_bookings WHERE id=?').get(id ?? 0)
  if (action === 'review') permit(row?.hostId === user.id)
  fresh(row && !row.visitId && !row.cancelled)
  if (action === 'cancelVisit') {
    db.prepare('UPDATE visitor_bookings SET cancelled=? WHERE id=?').run(now, id)
    return
  }
  fresh(row.expected.slice(0, 10) >= now.slice(0, 10))
  if (action === 'review') {
    fresh(!row.decision)
    check(['Approve', 'Decline'].includes(input.decision), 'Choose a decision.')
    db.prepare('UPDATE visitor_bookings SET decision=?,reviewed=? WHERE id=?').run(input.decision, now, id)
  } else if (action === 'arrive') {
    check(
      row.decision === 'Approve' && row.expected.slice(0, 10) === now.slice(0, 10),
      'An approved visit for today (UTC) is required.',
      409,
    )
    fresh(db.prepare(hosts + ' AND id=?').get(row.hostId))
    const { name, phone, host, purpose } = row
    const visitId = receiveVisitor(db, { name, phone, host, purpose, badge: input.badge }, now)
    db.prepare('UPDATE visitor_bookings SET visitId=? WHERE id=?').run(visitId, id)
  } else throw new RequestError('Unknown visitor action.')
}
export function read(db, user, ctx) {
  if (ctx.scope) return {}
  const result = {}
  if (ctx.has('gate') || user.role === 'parent') result.gate = gate(db, user)
  if (ctx.has('safeguarding')) result.safeguarding = protection(db, user)
  if (ctx.has('fleet') || user.role === 'transporter')
    result.shifts = fleet.roster(db, user, ctx.has('fleet'))
  const care = followups(db, user, ctx)
  if (Object.keys(care).length) result.followups = care
  return result
}
export async function edit(db, user, input, ctx) {
  return transaction(db, () => {
    permit(!ctx.scope)
    if (input.id !== undefined) check(Number.isSafeInteger(input.id) && input.id > 0, 'Invalid record ID.')
    const author = db.prepare('SELECT name FROM users WHERE id=? AND role=?').get(user.id, user.role)?.name
    permit(author)
    const now = new Date().toISOString()
    if (input.page === 'shifts') {
      permit(ctx.has('fleet') || user.role === 'transporter')
      return fleet.changeRoster(db, user, input, ctx.has('fleet'), author, now)
    }
    if (input.page === 'gate') {
      permit(ctx.has('gate') || user.role === 'parent')
      return changeGate(db, user, input, author, now)
    }
    if (input.page === 'safeguarding') {
      permit(ctx.has('safeguarding'))
      return changeProtection(db, user, input, author, now)
    }
    if (input.page === 'followups') return changeCare(db, user, input, author, now, ctx)
    throw new RequestError('Unknown safety action.')
  })
}
// Calendar series use local wall times from the browser. Allow the offset to move for daylight saving.
// Validate every occurrence and create them in the same transaction so conflicts never leave partial series.
function series(times, period, limit, now) {
  check(
    Array.isArray(times) && times.length >= 1 && times.length <= limit,
    'Choose a valid number of occurrences.',
  )
  let previous
  for (const t of times) {
    const slot = instant(t, 'Scheduled time')
    check(slot > now, 'Choose future times.')
    if (previous)
      check(
        Math.abs(Date.parse(slot) - Date.parse(previous) - period * 86400000) <= 3600000,
        'Invalid interval.',
      )
    previous = slot
  }
  return times
}
function changeCare(db, user, input, author, now, ctx) {
  const { action, id } = input
  if (['book', 'cancelVisit', 'arrive', 'review'].includes(action))
    return booking(db, user, input, author, now, ctx)
  if (action === 'pass' || action === 'return') {
    permit(ctx.has('residence'))
    if (action === 'return') {
      fresh(
        db
          .prepare('UPDATE outing_passes SET returned=?,receivedBy=? WHERE id=? AND returned IS NULL')
          .run(now, author, id ?? 0).changes,
      )
      return
    }
    const stayId = field(input.stayId, 'Resident', true)
    const due = instant(input.due, 'Expected return')
    check(due > now, 'Choose a future return time.')
    fresh(db.prepare('SELECT 1 FROM hostel_stays WHERE id=? AND departure IS NULL').get(stayId))
    check(
      !db.prepare('SELECT 1 FROM outing_passes WHERE stayId=? AND returned IS NULL').get(stayId),
      'This resident is already out.',
      409,
    )
    db.prepare('INSERT INTO outing_passes(stayId,place,due,issued,author) VALUES(?,?,?,?,?)').run(
      stayId,
      field(input.place, 'Destination', true),
      due,
      now,
      author,
    )
  } else if (action === 'assign') {
    permit(ctx.has('discipline'))
    const due = schoolDate(input.due, 'Follow-up date')
    check(due >= now.slice(0, 10), 'Choose today or a future date (UTC).')
    check(
      eligible(db, 'discipline').some((x) => x.id === input.ownerId),
      'Choose a current discipline officer.',
    )
    const current = db
      .prepare(
        `SELECT coalesce(d.revision,0) revision FROM student_incidents i LEFT JOIN discipline_followup d ON d.incidentId=i.id
      WHERE i.id=? AND i.area='discipline' AND i.resolvedAt IS NULL`,
      )
      .get(id ?? 0)
    fresh(current && current.revision === input.revision)
    db.prepare(
      `INSERT INTO discipline_followup(incidentId,ownerId,due,assignedBy,updated) VALUES(?,?,?,?,?)
      ON CONFLICT(incidentId) DO UPDATE SET ownerId=excluded.ownerId,due=excluded.due,assignedBy=excluded.assignedBy,updated=excluded.updated,revision=revision+1`,
    ).run(id, input.ownerId, due, author, now)
  } else if (action === 'appointments') {
    permit(ctx.has('counseling'))
    const studentId = student(db, input.studentId)
    check([7, 14].includes(input.period), 'Choose a weekly or fortnightly interval.')
    for (const startsAt of series(input.times, input.period, 26, now)) {
      appointment(
        db,
        user,
        { action: 'schedule', studentId, startsAt, place: input.place, duration: input.duration },
        now,
      )
    }
  } else if (action === 'schedule') {
    permit(ctx.has('clinic'))
    const plan = db
      .prepare(
        `SELECT m.* FROM clinic_medications m JOIN parent_students p ON p.studentId=m.studentId AND p.parentId=m.parentId
      WHERE m.id=? AND m.status='Approved'`,
      )
      .get(id ?? 0)
    fresh(plan && plan.revision === input.revision)
    const insert = db.prepare(
      'INSERT OR IGNORE INTO clinic_schedule(medicationId,due,scheduledBy) VALUES(?,?,?)',
    )
    for (const due of series(input.times, 1, 90, now)) {
      check(due.slice(0, 10) <= plan.untilDate, 'A dose falls outside the approved dates (UTC).')
      check(insert.run(id, due, author).changes, 'A dose is already scheduled for this time.', 409)
    }
    db.prepare('UPDATE clinic_medications SET revision=revision+1 WHERE id=?').run(id)
  } else if (action === 'dose' || action === 'missed') {
    permit(ctx.has('clinic'))
    const slot = db
      .prepare(
        `SELECT s.*,m.revision,m.closedAt FROM clinic_schedule s JOIN clinic_medications m ON m.id=s.medicationId
      WHERE s.id=? AND s.doseId IS NULL AND s.skipped IS NULL AND s.due<=?`,
      )
      .get(id ?? 0, now)
    fresh(slot && slot.revision === input.revision && (!slot.closedAt || slot.closedAt >= slot.due))
    if (action === 'dose') {
      medication(
        db,
        user,
        { id: slot.medicationId, revision: input.revision, action: 'dose', detail: input.detail },
        now,
        author,
        id,
      )
    } else {
      db.prepare('UPDATE clinic_schedule SET skipped=?,reason=?,recordedBy=? WHERE id=?').run(
        now,
        note(input.detail, 'Missed dose follow-up'),
        author,
        id,
      )
      db.prepare('UPDATE clinic_medications SET revision=revision+1 WHERE id=?').run(slot.medicationId)
    }
  } else throw new RequestError('Unknown follow-up action.')
}
