import { readTransport } from './transport.mjs'
import { read as readAcademics } from './academics.mjs'
import { read as readAttendance } from './attendance.mjs'
import { read as readFees } from './fees.mjs'
import { read as readTransactions } from './transactions.mjs'
import { read as readTimetable } from './timetable.mjs'
import { read as readExams } from './exams.mjs'
import { read as readGrading } from './grading.mjs'
import { read as readCalendar } from './calendar.mjs'
import { read as readResources } from './resources.mjs'
import { read as readStaff } from './staff.mjs'
import { readLearning } from './learning.mjs'
import { readTeaching } from './teaching.mjs'
import { readMessages } from './messages.mjs'
import { readLeave } from './leave.mjs'
import { readCoursework, readSubmissions } from './coursework.mjs'

function groupLinks(pairs) {
  const grouped = new Map()
  for (const { fromId, toId } of pairs) {
    if (!grouped.has(fromId)) grouped.set(fromId, [])
    grouped.get(fromId).push(toId)
  }
  return grouped
}

function profile({ id, name, email, avatar }) {
  return { id, name, email: email || '', avatar: avatar || undefined }
}

// All API responses go through this projection, including the result of a write.
export function readState(db, demo, userId, feeSessionId) {
  const result = {
    demo,
    user: null,
    classes: [],
    subjects: [],
    students: [],
    teachers: [],
    parents: [],
    activity: [],
  }
  if (!userId) return result
  const user = db.prepare('SELECT id,name,email,avatar,role FROM users WHERE id=?').get(userId)
  if (!user) return result
  result.user = { ...profile(user), role: user.role }
  const admin = user.role === 'admin'
  const teacher = user.role === 'teacher'
  const fullCatalog = admin || teacher
  if (teacher) result.teaching = readTeaching(db, user.id)
  if (user.role === 'student') result.learning = readLearning(db, user.id, feeSessionId)
  if (teacher || user.role === 'student') {
    result.coursework = readCoursework(db, user)
    result.submissions = readSubmissions(db, user)
  }
  Object.assign(result, readMessages(db, user), readLeave(db, user))
  const people = db.prepare('SELECT id,name,email,avatar,classId FROM users WHERE role=? ORDER BY rowid')
  if (admin || teacher) {
    const assignments = groupLinks(
      db.prepare('SELECT teacherId AS fromId, subjectId AS toId FROM teacher_subjects ORDER BY rowid').all(),
    )
    result.teachers = (admin ? people.all('teacher') : [user]).map((t) => ({
      ...profile(t),
      subjectIds: assignments.get(t.id) || [],
    }))
  }

  if (admin || user.role === 'parent') {
    const children = groupLinks(
      db.prepare('SELECT parentId AS fromId, studentId AS toId FROM parent_students').all(),
    )
    result.parents = people
      .all('parent')
      .filter((p) => admin || p.id === user.id)
      .map((p) => ({ ...profile(p), studentIds: children.get(p.id) || [] }))
  }

  if (!teacher) {
    const children = new Set(result.parents[0]?.studentIds)
    result.students = people
      .all('student')
      .filter((student) => admin || student.id === user.id || children.has(student.id))
      .map((student) => ({ ...profile(student), classId: student.classId }))
  }

  const enrolled = new Set(result.students.map((s) => s.classId))
  result.classes = db
    .prepare('SELECT id,name,room FROM classes ORDER BY rowid')
    .all()
    .filter((c) => fullCatalog || enrolled.has(c.id))

  const visibleClasses = new Set(result.classes.map((c) => c.id))
  const subjects = groupLinks(
    db.prepare('SELECT subjectId AS fromId, classId AS toId FROM subject_classes').all(),
  )
  result.subjects = db
    .prepare("SELECT id,name,coalesce(code,'') AS code FROM subjects ORDER BY rowid")
    .all()
    .map((s) => ({ ...s, classIds: (subjects.get(s.id) || []).filter((id) => visibleClasses.has(id)) }))
    .filter((s) => fullCatalog || s.classIds.length)
  if (admin) {
    const billing = readFees(db, feeSessionId)
    Object.assign(
      result,
      readTransport(db),
      readAcademics(db),
      readAttendance(db),
      billing,
      readTransactions(db, billing.feeSessionId),
      readTimetable(db),
      readExams(db),
      readGrading(db),
      readCalendar(db),
      readResources(db),
      readStaff(db),
    )
    result.activity = db
      .prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 100')
      .all()
      .map((a) => ({ ...a, id: String(a.id) }))
  } else {
    result.activeSessionName = db.prepare('SELECT name FROM academic_sessions WHERE active=1').get().name
  }
  return result
}
