import { lessonHistory } from './attendance.mjs'
import { read as readAcademics } from './academics.mjs'
import { read as readFees } from './fees.mjs'
import { read as readGrading } from './grading.mjs'
import { RequestError } from './validation.mjs'

function transportFor(db, studentId) {
  const assignment = db
    .prepare(
      `
    SELECT r.id AS routeId, r.name AS route, s.id AS stopId, s.name AS stop, s.pickup, s.dropoff,
           v.id AS vehicleId, v.name AS vehicle, v.plate, v.driver
    FROM riders a JOIN stops s ON s.id=a.stopId
    JOIN routes r ON r.id=s.routeId JOIN vehicles v ON v.id=r.vehicleId
    WHERE a.studentId=?
  `,
    )
    .get(studentId)
  if (!assignment) return null
  const { routeId, route, stopId, stop, pickup, dropoff, vehicleId, vehicle, plate, driver } = assignment
  return {
    route: { id: routeId, name: route },
    stop: { id: stopId, name: stop, pickup, dropoff },
    vehicle: { id: vehicleId, name: vehicle, plate, driver },
  }
}

function examsFor(db, studentId, classId, activeId) {
  // A report includes pending exams for the same class and year as a saved
  // grade. Current enrollment alone only grants access to the active schedule.
  const schedule = db.prepare(`
    WITH enrolled(classId, sessionId) AS (
      SELECT ?, ?
      UNION
      SELECT e.classId, e.sessionId FROM exam_results r JOIN exams e ON e.id=r.examId
      WHERE r.studentId=?
    )
    SELECT e.id, e.sessionId, e.classId, e.subjectId, e.name, e.date, e.time, e.totalMarks, r.marks
    FROM enrolled g JOIN exams e ON g.classId=e.classId AND g.sessionId=e.sessionId
    LEFT JOIN exam_results r ON e.id=r.examId AND r.studentId=?
    ORDER BY e.date, e.time, e.rowid
  `)
  return schedule.all(classId, activeId, studentId, studentId).map(({ marks, ...exam }) => ({
    ...exam,
    results: marks === null ? [] : [{ studentId, marks }],
  }))
}

function catalog(db, classId, attendance, exams) {
  const classIds = new Set(attendance.map((record) => record.classId))
  const links = new Map()
  function link(subjectId, group) {
    if (!links.has(subjectId)) links.set(subjectId, new Set())
    links.get(subjectId).add(group)
    classIds.add(group)
  }
  if (classId) {
    classIds.add(classId)
    for (const row of db.prepare('SELECT subjectId FROM subject_classes WHERE classId=?').iterate(classId)) {
      link(row.subjectId, classId)
    }
  }
  // A transfer must preserve labels used in old reports, without exposing
  // every course now offered by a former class.
  for (const exam of exams) link(exam.subjectId, exam.classId)
  const classes = db
    .prepare('SELECT id,name,room FROM classes ORDER BY rowid')
    .all()
    .filter((c) => classIds.has(c.id))
  const subjects = db
    .prepare("SELECT id,name,coalesce(code,'') AS code FROM subjects ORDER BY rowid")
    .all()
    .filter((s) => links.has(s.id))
    .map((s) => ({ ...s, classIds: [...links.get(s.id)] }))
  return { classes, subjects }
}

export function readLearning(db, studentId, feeSessionId = undefined, viewerId = studentId) {
  const student =
    typeof studentId === 'string' &&
    db.prepare("SELECT classId FROM users WHERE id=? AND role='student'").get(studentId)
  if (!student) throw new RequestError('Student access required.', 403)
  const { classId } = student
  const { academicSessions: sessions } = readAcademics(db)
  const activeId = sessions.find((s) => s.active).id
  const attendance = db
    .prepare(
      `
    SELECT sessionId, date, classId, studentId, status
    FROM attendance WHERE studentId=? ORDER BY date DESC, sessionId
  `,
    )
    .all(studentId)
  const exams = examsFor(db, studentId, classId, activeId)
  const periods = db
    .prepare(
      `
    SELECT id,sessionId,classId,subjectId,day,startTime,endTime,room
    FROM periods WHERE classId=? AND sessionId=? ORDER BY day,startTime
  `,
    )
    .all(classId, activeId)
  const billing = readFees(db, feeSessionId, studentId, viewerId)
  return {
    sessions,
    ...catalog(db, classId, attendance, exams),
    fees: billing.fees.filter((f) => f.studentId === studentId),
    feeSessionId: billing.feeSessionId,
    attendance,
    periodAttendance: lessonHistory(db, null, studentId),
    periods,
    exams,
    ...readGrading(db),
    transport: transportFor(db, studentId),
  }
}
