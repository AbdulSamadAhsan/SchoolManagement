import { schoolDate, schoolSession } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

// A move changes the current roster, never the class in an existing register.
export const schema = `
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
  return { attendance: attendance.map((row) => ({ ...row })), approvedLeave: readApprovedLeave(db) }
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
