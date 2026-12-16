import { verifyOffline } from './teacher-sync.mjs'
import { edit as editAttendance, readApprovedLeave, lessonHistory } from './attendance.mjs'
import { transaction } from './database.mjs'
import { edit as editExam } from './exams.mjs'
import { field, RequestError } from './validation.mjs'

// Class access is always derived from live subject links. There is no separate
// teacher roster that could become stale when an administrator changes them.
const linkedClasses = `
  SELECT sc.classId FROM teacher_subjects ts
  JOIN subject_classes sc ON sc.subjectId=ts.subjectId
  WHERE ts.teacherId=?
`

function context(db, teacherId) {
  const teacher = db.prepare("SELECT name FROM users WHERE id=? AND role='teacher'").get(teacherId)
  if (!teacher) throw new RequestError('Teacher access required.', 403)
  const active = db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
  return { teacher, session: { ...active, active: true } }
}

export function readTeaching(db, teacherId) {
  const { session } = context(db, teacherId)
  const classes = db.prepare(`SELECT * FROM classes WHERE id IN (${linkedClasses})`).all(teacherId)
  const subjects = new Map()
  const links = db.prepare(`
    SELECT s.id, s.name, coalesce(s.code,'') AS code, sc.classId
    FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subjectId
    LEFT JOIN subject_classes sc ON sc.subjectId=s.id WHERE ts.teacherId=?
    ORDER BY s.rowid, sc.rowid
  `)
  for (const { classId, ...subject } of links.iterate(teacherId)) {
    if (!subjects.has(subject.id)) subjects.set(subject.id, { ...subject, classIds: [] })
    if (classId) subjects.get(subject.id).classIds.push(classId)
  }
  const students = db
    .prepare(
      `
    SELECT id, name, avatar, classId FROM users
    WHERE role='student' AND classId IN (${linkedClasses})
  `,
    )
    .all(teacherId)
    .map(({ avatar, ...row }) => (avatar ? { ...row, avatar } : row))

  const attendance = []
  const lockedDates = []
  const register = db.prepare(`
    SELECT a.*, u.classId AS currentClass FROM attendance a
    JOIN users u ON u.id=a.studentId AND u.role='student'
    WHERE a.sessionId=? AND u.classId IN (${linkedClasses})
    ORDER BY a.date DESC, a.studentId
  `)
  for (const { currentClass, ...row } of register.iterate(session.id, teacherId)) {
    // A transferred student can only be marked once that day. Do not reveal
    // the former class or its attendance status to the new teacher.
    if (row.classId !== currentClass) lockedDates.push({ studentId: row.studentId, date: row.date })
    else attendance.push(row)
  }

  // Both exams and periods reference an exact subject/class pair enforced by
  // the database. Sharing another subject in that class does not grant access.
  const periods = db
    .prepare(
      `
    SELECT p.* FROM periods p JOIN teacher_subjects ts ON ts.subjectId=p.subjectId
    WHERE ts.teacherId=? AND p.sessionId=? ORDER BY p.day, p.startTime, p.classId
  `,
    )
    .all(teacherId, session.id)
  const exams = db
    .prepare(
      `
    SELECT e.* FROM exams e JOIN teacher_subjects ts ON ts.subjectId=e.subjectId
    WHERE ts.teacherId=? AND e.sessionId=? ORDER BY e.date, e.time, e.rowid
  `,
    )
    .all(teacherId, session.id)
  const results = new Map()
  for (const exam of exams) {
    exam.results = []
    results.set(exam.id, exam.results)
  }
  const scores = db.prepare(`
    SELECT r.examId, r.studentId, r.marks FROM exam_results r
    JOIN exams e ON e.id=r.examId
    JOIN teacher_subjects ts ON ts.subjectId=e.subjectId
    JOIN users u ON u.id=r.studentId AND u.role='student' AND u.classId=e.classId
    WHERE ts.teacherId=? AND e.sessionId=? ORDER BY r.studentId
  `)
  for (const { examId, ...score } of scores.iterate(teacherId, session.id)) {
    results.get(examId).push(score)
  }
  return {
    session,
    classes,
    subjects: [...subjects.values()],
    students,
    attendance,
    approvedLeave: students.length ? readApprovedLeave(db, teacherId) : [],
    lockedDates,
    periodAttendance: lessonHistory(db, teacherId),
    exams,
    periods,
  }
}

function onlyFields(data, allowed) {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some((key) => !allowed.includes(key))
  ) {
    throw new RequestError('Unexpected fields in the teacher update.')
  }
}

// Administrators can correct historical records after transfers. Teachers can
// only change a current student's results in that student's current class.
function checkRoster(db, classId, rows, examId) {
  if (!Array.isArray(rows) || !rows.length) throw new RequestError('Provide at least one student record.')
  const enrolled = db.prepare("SELECT 1 FROM users WHERE role='student' AND classId=? AND id=?")
  const score = examId && db.prepare('SELECT marks FROM exam_results WHERE examId=? AND studentId=?')
  for (const row of rows) {
    onlyFields(row, ['studentId', examId ? 'marks' : 'status', 'previous'])
    const studentId = field(row.studentId, 'Student', true)
    if (!enrolled.get(classId, studentId)) {
      throw new RequestError('Only students currently enrolled in this class can be updated.', 403)
    }
    if (
      score &&
      row.previous !== undefined &&
      row.previous !== (score.get(examId, studentId)?.marks ?? null)
    ) {
      throw new RequestError('Marks changed since you opened this exam. Reload to review them.', 409)
    }
  }
}

export function editTeaching(db, teacherId, method, collection, id, input) {
  transaction(db, () => {
    const { teacher, session } = context(db, teacherId)
    let change
    if (method === 'POST' && collection === 'register' && !id) {
      onlyFields(input, ['sessionId', 'classId', 'date', 'records', 'slot', 'periodId', 'sync'])
      const classId = field(input.classId, 'Class', true)
      if (
        input.sessionId !== session.id ||
        !db.prepare(`SELECT 1 WHERE ? IN (${linkedClasses})`).get(classId, teacherId)
      ) {
        throw new RequestError('This class is unavailable to you in the active session.', 403)
      }
      if (
        input.periodId !== undefined &&
        !db
          .prepare(
            `SELECT 1 FROM periods p JOIN teacher_subjects ts USING(subjectId)
        WHERE p.id=? AND p.classId=? AND p.sessionId=? AND ts.teacherId=?`,
          )
          .get(field(input.periodId, 'Period', true), classId, session.id, teacherId)
      )
        throw new RequestError('Choose a period for one of your assigned subjects.', 403)
      checkRoster(db, classId, input.records)
      verifyOffline(db, teacherId, input)
      change = editAttendance(db, method, 'attendance', null, input)
    } else if (method === 'PATCH' && collection === 'marks' && id) {
      onlyFields(input, ['results', 'sync'])
      const exam = db
        .prepare(
          `
        SELECT e.* FROM exams e JOIN teacher_subjects ts ON ts.subjectId=e.subjectId
        WHERE ts.teacherId=? AND e.sessionId=? AND e.id=?
      `,
        )
        .get(teacherId, session.id, id)
      if (!exam) throw new RequestError('This exam is unavailable to you in the active session.', 403)
      checkRoster(db, exam.classId, input.results, id)
      verifyOffline(db, teacherId, input, exam)
      change = editExam(db, method, 'exams', id, { results: input.results })
    } else {
      throw new RequestError('Teachers may only save attendance and enter marks here.', 405)
    }
    db.prepare('INSERT INTO activity (kind,name,action,time) VALUES (?,?,?,?)').run(
      collection === 'register' ? 'attendance' : 'exam',
      change.name,
      change.action + ' by ' + teacher.name,
      new Date().toISOString(),
    )
  })
}
