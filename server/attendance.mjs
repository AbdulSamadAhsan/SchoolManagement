import { schoolDate, schoolSession } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

// A move changes the current roster, never the class in an existing register.
export const schema = `
  CREATE TABLE IF NOT EXISTS period_attendance (
    periodId TEXT NOT NULL,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    classId TEXT NOT NULL REFERENCES classes(id),
    date TEXT NOT NULL,
    subjectId TEXT NOT NULL REFERENCES subjects(id),
    startTime TEXT NOT NULL,
    endTime TEXT NOT NULL,
    studentId TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK(status IN ('present','absent','late','excused')),
    PRIMARY KEY(periodId,date,studentId)
  );
  CREATE INDEX IF NOT EXISTS lessons_by_student ON period_attendance(studentId,sessionId);
  CREATE TABLE IF NOT EXISTS attendance (
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    date TEXT NOT NULL,
    classId TEXT NOT NULL REFERENCES classes(id),
    studentId TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
    PRIMARY KEY (sessionId, date, studentId)
  );
  CREATE INDEX IF NOT EXISTS attendance_by_class ON attendance(classId, sessionId, date);
  CREATE INDEX IF NOT EXISTS attendance_by_student ON attendance(studentId);
`

// A register only needs the dates. Keep applications, reasons and decisions
// private, and limit each teacher's view to their current roster and session.
export function readApprovedLeave(db, teacherId) {
  if (!teacherId)
    return db
      .prepare("SELECT studentId,startDate,endDate FROM student_leave_requests WHERE status='approved'")
      .all()
  return db
    .prepare(
      `
    SELECT l.studentId,max(l.startDate,a.startDate) AS startDate,min(l.endDate,a.endDate) AS endDate
    FROM student_leave_requests l
    JOIN users u ON u.id=l.studentId AND u.role='student'
    JOIN academic_sessions a ON a.active=1 AND l.startDate<=a.endDate AND l.endDate>=a.startDate
    WHERE l.status='approved' AND u.classId IN (
      SELECT sc.classId FROM teacher_subjects ts JOIN subject_classes sc USING(subjectId)
      WHERE ts.teacherId=?
    )
  `,
    )
    .all(teacherId)
}

export function read(db) {
  const attendance = db
    .prepare(
      `
    SELECT sessionId, date, classId, studentId, status FROM attendance
    ORDER BY sessionId, date DESC, classId, studentId
  `,
    )
    .all()
  return {
    attendance: attendance.map((row) => ({ ...row })),
    approvedLeave: readApprovedLeave(db),
    periodAttendance: lessonHistory(db),
  }
}

const statuses = new Set(['present', 'absent', 'late', 'excused'])

// The caller runs the entire batch and its activity entry in one transaction.
// Missing students are untouched. Only an explicit null removes a saved mark.
export function edit(db, method, collection, id, input) {
  if (collection !== 'attendance' || method !== 'POST' || id) {
    throw new RequestError('Save attendance as a daily class register.', 405)
  }
  const session = schoolSession(db, input.sessionId)
  const date = schoolDate(input.date, 'Attendance date')
  if (date < session.startDate || date > session.endDate) {
    throw new RequestError('Choose a date within the selected academic session.')
  }
  const classId = field(input.classId, 'Class', true)
  const classroom = db.prepare('SELECT name FROM classes WHERE id=?').get(classId)
  if (!classroom) throw new RequestError('The selected class could not be found.', 404)
  if (!Array.isArray(input.records) || !input.records.length) {
    throw new RequestError('Mark at least one student before saving attendance.')
  }

  if (input.periodId !== undefined) return editLesson(db, input, session, classId, date, classroom)
  if (input.slot !== undefined) throw new RequestError('Choose a scheduled period.')
  const findStudent = db.prepare(`
    SELECT u.classId, a.classId AS recordedClass, a.status
    FROM users u LEFT JOIN attendance a ON a.studentId=u.id AND a.sessionId=? AND a.date=?
    WHERE u.id=? AND u.role='student'
  `)
  const changes = new Map()
  for (const record of input.records) {
    const studentId = field(record?.studentId, 'Student', true)
    if (changes.has(studentId)) throw new RequestError('Each student can appear only once per day.')
    if (record.status !== null && !statuses.has(record.status)) {
      throw new RequestError('Choose Present, Absent, Late or Excused.')
    }
    const student = findStudent.get(session.id, date, studentId)
    if (!student) throw new RequestError('The selected student could not be found.', 404)
    if (student.recordedClass && student.recordedClass !== classId) {
      throw new RequestError(
        'Attendance for this student is already saved in another class on this date.',
        409,
      )
    }
    if (!student.recordedClass && student.classId !== classId) {
      throw new RequestError('This student is no longer enrolled in the selected class.', 409)
    }
    if (record.previous !== undefined && record.previous !== student.status) {
      throw new RequestError('Attendance changed since you opened this register. Reload to review it.', 409)
    }
    changes.set(studentId, record.status)
  }

  const save = db.prepare(`
    INSERT INTO attendance (sessionId,date,studentId,classId,status) VALUES (?,?,?,?,?)
    ON CONFLICT (sessionId,date,studentId) DO UPDATE SET status=excluded.status
  `)
  const remove = db.prepare(
    'DELETE FROM attendance WHERE sessionId=? AND date=? AND studentId=? AND classId=?',
  )
  for (const [studentId, status] of changes) {
    if (status === null) remove.run(session.id, date, studentId, classId)
    else save.run(session.id, date, studentId, classId, status)
  }
  return { name: classroom.name + ' attendance', action: 'was updated for ' + date }
}

// A lesson captures its original subject and times. Changing or removing a
// weekly slot later must not change that day's register or daily totals.
function editLesson(db, input, session, classId, date, classroom) {
  const lesson = db
    .prepare(
      `SELECT p.*,s.name FROM periods p
    JOIN subjects s ON s.id=p.subjectId WHERE p.id=? AND p.classId=? AND p.sessionId=?`,
    )
    .get(field(input.periodId, 'Timetable period', true), classId, session.id)
  if (!lesson || lesson.day !== (new Date(date + 'T12:00Z').getUTCDay() || 7))
    throw new RequestError('Choose a scheduled period for this class and date.', 409)
  if (input.slot !== [lesson.subjectId, lesson.startTime, lesson.endTime].join('/'))
    throw new RequestError('This lesson changed. Reload the timetable before marking attendance.', 409)
  const existing = db
    .prepare('SELECT * FROM period_attendance WHERE periodId=? AND date=?')
    .all(lesson.id, date)
  if (
    existing.some(
      (r) =>
        r.classId !== classId ||
        r.subjectId !== lesson.subjectId ||
        r.startTime !== lesson.startTime ||
        r.endTime !== lesson.endTime,
    )
  )
    throw new RequestError(
      'This date already has a register for the earlier timetable. Review period history.',
      409,
    )
  const previous = new Map(existing.map((r) => [r.studentId, r.status]))
  const enrolled = db.prepare("SELECT 1 FROM users WHERE role='student' AND id=? AND classId=?")
  const changes = new Map()
  for (const r of input.records) {
    const studentId = field(r?.studentId, 'Student', true)
    if (changes.has(studentId)) throw new RequestError('Each student can appear only once per lesson.')
    if (!enrolled.get(studentId, classId) && !previous.has(studentId))
      throw new RequestError('Choose a student enrolled in this class.', 409)
    if (r.status !== null && !statuses.has(r.status))
      throw new RequestError('Choose Present, Absent, Late or Excused.')
    if (r.previous !== (previous.get(studentId) ?? null))
      throw new RequestError('Period attendance changed. Reload and review these marks first.', 409)
    changes.set(studentId, r.status)
  }
  const save = db.prepare(`INSERT INTO period_attendance
    (periodId,sessionId,classId,date,subjectId,startTime,endTime,studentId,status)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(periodId,date,studentId) DO UPDATE SET status=excluded.status`)
  const remove = db.prepare('DELETE FROM period_attendance WHERE periodId=? AND date=? AND studentId=?')
  for (const [id, status] of changes) {
    if (status === null) remove.run(lesson.id, date, id)
    else
      save.run(
        lesson.id,
        session.id,
        classId,
        date,
        lesson.subjectId,
        lesson.startTime,
        lesson.endTime,
        id,
        status,
      )
  }
  return {
    name: classroom.name + ' · ' + lesson.name + ' attendance',
    action: 'was updated for ' + date + ' at ' + lesson.startTime,
  }
}

export function lessonHistory(db, teacherId, studentId) {
  const where = teacherId
    ? `WHERE u.classId=a.classId AND a.sessionId IN (SELECT id FROM academic_sessions WHERE active=1)
      AND EXISTS (SELECT 1 FROM teacher_subjects ts JOIN subject_classes sc USING(subjectId)
      WHERE ts.teacherId=? AND sc.classId=a.classId AND ts.subjectId=a.subjectId)`
    : studentId
      ? 'WHERE a.studentId=?'
      : ''
  return db
    .prepare(
      `SELECT a.*,s.name subjectName,c.name className FROM period_attendance a
    JOIN users u ON a.studentId=u.id JOIN subjects s ON a.subjectId=s.id JOIN classes c ON a.classId=c.id
    ${where} ORDER BY a.date DESC,a.startTime,a.studentId`,
    )
    .all(...(where ? [teacherId || studentId] : []))
}
