import { nextId } from './database.mjs'
import { schoolSession } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS periods (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    classId TEXT NOT NULL,
    subjectId TEXT NOT NULL,
    day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 7),
    startTime TEXT NOT NULL,
    endTime TEXT NOT NULL CHECK (endTime > startTime),
    room TEXT NOT NULL,
    FOREIGN KEY (subjectId, classId) REFERENCES subject_classes(subjectId, classId) ON DELETE RESTRICT
  );
  CREATE INDEX IF NOT EXISTS periods_by_class ON periods(sessionId, classId, day, startTime);
`

export function read(db) {
  const periods = db.prepare('SELECT * FROM periods ORDER BY sessionId, classId, day, startTime').all()
  return { periods }
}

function checkTime(time, label) {
  // Fixed-width, local wall-clock times are sortable and independent of browser time zones.
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new RequestError('Enter a valid ' + label + ' in hours and minutes.')
  }
  return time
}

function periodName(db, classId, subjectId) {
  const names = db
    .prepare(
      `
    SELECT c.name AS className, s.name AS subjectName
    FROM subject_classes sc JOIN classes c ON sc.classId=c.id JOIN subjects s ON sc.subjectId=s.id
    WHERE sc.classId=? AND sc.subjectId=?
  `,
    )
    .get(classId, subjectId)
  if (!names) throw new RequestError('Choose a subject assigned to the selected class.')
  return names.subjectName + ' for ' + names.className
}

export function edit(db, method, collection, id, input) {
  if (collection !== 'periods') throw new RequestError('Unknown timetable record.', 404)
  const previous = id && db.prepare('SELECT * FROM periods WHERE id=?').get(id)
  if (id && !previous) throw new RequestError('Period not found.', 404)
  const today = new Date().toISOString().slice(0, 10)
  if (
    previous &&
    db
      .prepare(
        `SELECT 1 FROM cover_requests WHERE periodId=? AND date>=?
        AND status IN ('Requested','Offered','Accepted')`,
      )
      .get(id, today)
  ) {
    throw new RequestError('Cancel the upcoming substitute arrangement before changing this period.', 409)
  }
  if (method === 'DELETE') {
    const name = periodName(db, previous.classId, previous.subjectId)
    db.prepare('DELETE FROM periods WHERE id=?').run(id)
    return { name, action: 'was removed from the timetable' }
  }
  if ('teacherId' in input || 'teacherIds' in input) {
    throw new RequestError('Teachers can only be assigned to subjects.')
  }
  const data = { ...previous, ...input }
  const sessionId = field(data.sessionId, 'Academic session', true)
  schoolSession(db, sessionId)
  if (previous && previous.sessionId !== sessionId) {
    throw new RequestError('Create a new period in the other academic session.')
  }
  const classId = field(data.classId, 'Class', true)
  const subjectId = field(data.subjectId, 'Subject', true)
  const name = periodName(db, classId, subjectId)
  const { day } = data
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new RequestError('Choose a day of the week.')
  const startTime = checkTime(data.startTime, 'start time')
  const endTime = checkTime(data.endTime, 'end time')
  if (endTime <= startTime) throw new RequestError('End time must be later than start time.')
  const room = field(data.room, 'Room')
  // Strict inequalities allow one period to start when another ends.
  const overlap = db
    .prepare(
      `
    SELECT p.startTime, p.endTime, s.name FROM periods p JOIN subjects s ON s.id=p.subjectId
    WHERE p.sessionId=? AND p.classId=? AND p.day=? AND p.id<>?
      AND p.startTime<? AND p.endTime>? LIMIT 1
  `,
    )
    .get(sessionId, classId, day, id || '', endTime, startTime)
  if (overlap) {
    throw new RequestError(
      'This period overlaps with ' +
        overlap.name +
        ' (' +
        overlap.startTime +
        '–' +
        overlap.endTime +
        '). Choose another time.',
      409,
    )
  }
  const cover = db
    .prepare(
      `
    SELECT 1 FROM cover_requests c JOIN teacher_subjects t ON c.substituteId=t.teacherId
    JOIN periods p ON c.periodId=p.id
    WHERE c.sessionId=? AND c.date>=? AND c.status IN ('Offered','Accepted')
      AND t.subjectId=? AND p.day=? AND c.startTime<? AND c.endTime>?
  `,
    )
    .get(sessionId, today, subjectId, day, endTime, startTime)
  if (cover)
    throw new RequestError('This subject has a teacher scheduled for substitute duty at this time.', 409)
  const fields = [classId, subjectId, day, startTime, endTime, room]
  if (previous) {
    db.prepare('UPDATE periods SET classId=?,subjectId=?,day=?,startTime=?,endTime=?,room=? WHERE id=?').run(
      ...fields,
      id,
    )
  } else {
    db.prepare(
      'INSERT INTO periods (id,sessionId,classId,subjectId,day,startTime,endTime,room) VALUES (?,?,?,?,?,?,?,?)',
    ).run(nextId(db, 'period'), sessionId, ...fields)
  }
  return { name, action: previous ? 'was rescheduled' : 'was added to the timetable' }
}
