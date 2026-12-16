import { schoolDate } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS class_limits(
    classId TEXT PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
    capacity INTEGER, alert INTEGER NOT NULL, revision INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS roster_class ON users(classId);
  CREATE TABLE IF NOT EXISTS admission_queue(
    admissionId TEXT PRIMARY KEY REFERENCES admissions(id) ON DELETE CASCADE,
    enteredAt TEXT NOT NULL, stage TEXT NOT NULL CHECK(stage IN ('Waiting','Offered','Accepted','Declined')),
    expires TEXT
  );
  CREATE TABLE IF NOT EXISTS roll_settings(
    classId TEXT PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
    prefix TEXT NOT NULL, start INTEGER NOT NULL, width INTEGER NOT NULL,
    ordering TEXT NOT NULL, next INTEGER NOT NULL, revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS roll_numbers(
    studentId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    classId TEXT NOT NULL REFERENCES roll_settings(classId) ON DELETE CASCADE,
    number INTEGER NOT NULL, UNIQUE(classId,number)
  );
  -- Allocate once upon joining a configured class. Leaving never renumbers classmates.
  CREATE TRIGGER IF NOT EXISTS roll_on_admission AFTER INSERT ON users WHEN NEW.classId IS NOT NULL BEGIN
    INSERT INTO roll_numbers SELECT NEW.id,classId,next FROM roll_settings WHERE classId=NEW.classId;
    UPDATE roll_settings SET next=next+1 WHERE classId=NEW.classId;
  END;
  CREATE TRIGGER IF NOT EXISTS roll_on_transfer AFTER UPDATE OF classId ON users WHEN NEW.classId IS NOT OLD.classId BEGIN
    DELETE FROM roll_numbers WHERE studentId=OLD.id;
    INSERT INTO roll_numbers SELECT NEW.id,classId,next FROM roll_settings WHERE classId=NEW.classId;
    UPDATE roll_settings SET next=next+1 WHERE classId=NEW.classId;
  END;
`
const today = () => new Date().toISOString().slice(0, 10)
const conflict = (message) => {
  throw new RequestError(message, 409)
}

export function seatCount(db, classId) {
  const row = db
    .prepare(
      `SELECT
    (SELECT COUNT(*) FROM users WHERE classId=?) AS enrolled,
    (SELECT COUNT(*) FROM admission_queue q JOIN admissions a ON a.id=q.admissionId
       WHERE a.classId=? AND a.status='pending' AND
       (q.stage='Accepted' OR (q.stage='Offered' AND q.expires>=?))) AS held`,
    )
    .get(classId, classId, today())
  const rule = db.prepare('SELECT * FROM class_limits WHERE classId=?').get(classId)
  const capacity = rule?.capacity ?? null
  const seats = capacity == null ? null : capacity - row.enrolled - row.held
  return { ...row, capacity, seats, alert: rule?.alert ?? 2, revision: rule?.revision ?? 0 }
}

export function checkSeats(db, classId, count = 1) {
  const { seats } = seatCount(db, classId)
  if (seats !== null && seats < count) conflict('Not enough seats. Check class capacity and reserved offers.')
}

export function saveCapacity(db, classId, { capacity, alert, revision }) {
  const current = seatCount(db, classId)
  if (current.revision !== revision) conflict('The class limit changed. Reload before saving.')
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000))
    throw new RequestError('Choose a capacity from 1 to 100,000 or leave it blank.')
  if (!Number.isInteger(alert) || alert < 0 || alert > 100000)
    throw new RequestError('Choose a nonnegative seat alert threshold up to 100,000.')
  if (capacity !== null && capacity < current.enrolled + current.held)
    conflict('Capacity must cover enrolled students and reserved seats.')
  db.prepare('INSERT OR REPLACE INTO class_limits VALUES (?,?,?,?)').run(
    classId,
    capacity,
    alert,
    revision + 1,
  )
}

export function placement(db, id) {
  const item = db.prepare('SELECT stage,expires FROM admission_queue WHERE admissionId=?').get(id)
  if (!item) return null
  if (item.stage === 'Offered' && item.expires < today()) item.stage = 'Expired'
  if (item.stage === 'Waiting') {
    item.position = db
      .prepare(
        `SELECT COUNT(*) AS n FROM admission_queue q
      JOIN admissions a ON a.id=q.admissionId
      JOIN admission_queue s ON s.admissionId=?
      JOIN admissions b ON b.id=s.admissionId
      WHERE a.classId=b.classId AND a.sessionId=b.sessionId AND a.status='pending'
      AND q.stage='Waiting' AND (q.enteredAt,q.rowid)<=(s.enteredAt,s.rowid)`,
      )
      .get(id).n
  }
  return item
}

export function clearPlacement(db, id) {
  db.prepare('DELETE FROM admission_queue WHERE admissionId=?').run(id)
}

export function holdForEnrollment(db, current, target) {
  const item = placement(db, current.id)
  if (item) {
    if (!['Offered', 'Accepted'].includes(item.stage) || target !== current.classId)
      conflict('Issue a valid offer or release this application from the waiting list first.')
    clearPlacement(db, current.id)
  }
  if (target) checkSeats(db, target)
}

export function changePlacement(db, row, { action, expires, revision }) {
  if (row.status !== 'pending' || row.revision !== revision)
    conflict('The application changed. Reload before continuing.')
  if (!row.classId) conflict('Assign a class in Admissions first.')
  const item = placement(db, row.id)
  if (action === 'wait') {
    if (item && !['Expired', 'Declined'].includes(item.stage)) conflict('Release this place first.')
    db.prepare("INSERT OR REPLACE INTO admission_queue VALUES(?,?,'Waiting',NULL)").run(
      row.id,
      new Date().toISOString(),
    )
  } else if (action === 'offer') {
    schoolDate(expires, 'Offer expiry')
    if (expires < today()) throw new RequestError('Offer expiry cannot be in the past.')
    if (item?.stage !== 'Waiting' || item.position !== 1)
      conflict('Offer the place to the first applicant on this waiting list.')
    checkSeats(db, row.classId)
    db.prepare("UPDATE admission_queue SET stage='Offered',expires=? WHERE admissionId=?").run(
      expires,
      row.id,
    )
  } else if (action === 'release' && item) {
    clearPlacement(db, row.id)
  } else if (['accept', 'refuse'].includes(action) && item?.stage === 'Offered') {
    if (item.expires !== expires) conflict('This offer changed. Check its expiry before responding.')
    db.prepare('UPDATE admission_queue SET stage=? WHERE admissionId=?').run(
      action === 'accept' ? 'Accepted' : 'Declined',
      row.id,
    )
  } else conflict('This offer is no longer available.')
  db.prepare('UPDATE admissions SET revision=revision+1 WHERE id=?').run(row.id)
}

export function roster(db, classId) {
  return db
    .prepare(
      `SELECT u.id,u.name,
    CASE WHEN r.number IS NOT NULL THEN s.prefix||printf('%0*d',s.width,r.number) END AS roll
    FROM users u LEFT JOIN roll_numbers r ON r.studentId=u.id LEFT JOIN roll_settings s ON s.classId=r.classId
    WHERE u.classId=? AND u.role='student' ORDER BY u.name COLLATE NOCASE,u.id`,
    )
    .all(classId)
}

export function saveRolls(db, classId, input) {
  const prefix = field(input.prefix, 'Roll prefix', false, 24)
  const { start, width, ordering, revision } = input
  if (
    !Number.isInteger(start) ||
    start < 1 ||
    start > 999999 ||
    !Number.isInteger(width) ||
    width < 1 ||
    width > 8 ||
    !['name', 'id'].includes(ordering)
  )
    throw new RequestError('Check the roll number format and sort order.')
  const current = db.prepare('SELECT revision FROM roll_settings WHERE classId=?').get(classId)
  const students = roster(db, classId)
  if (ordering === 'id') students.sort((a, b) => Number(a.id.split('-')[1]) - Number(b.id.split('-')[1]))
  if (
    (current?.revision ?? 0) !== revision ||
    JSON.stringify(input.studentIds) !== JSON.stringify(students.map((s) => s.id))
  )
    conflict('The roster or roll settings changed. Review the new preview.')
  db.prepare('DELETE FROM roll_settings WHERE classId=?').run(classId)
  db.prepare('INSERT INTO roll_settings VALUES(?,?,?,?,?,?,?)').run(
    classId,
    prefix,
    start,
    width,
    ordering,
    start + students.length,
    revision + 1,
  )
  const add = db.prepare('INSERT INTO roll_numbers VALUES (?,?,?)')
  students.forEach((student, i) => add.run(student.id, classId, start + i))
}
