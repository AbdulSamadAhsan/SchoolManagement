import { attach } from './extensions.mjs'
import * as fleet from './fleet.mjs'
import * as assessment from './assessment.mjs'
import * as wellbeing from './wellbeing.mjs'
import * as personnel from './personnel.mjs'
import * as purchasing from './purchasing.mjs'
import * as carry from './carry.mjs'
import * as graduates from './graduates.mjs'
import * as network from './network.mjs'
import * as policy from './policy.mjs'
import * as transporters from './transporters.mjs'
import * as transportReports from './transport-reports.mjs'
import * as assistant from './assistant.mjs'
import * as mentor from './mentor.mjs'
import * as studio from './studio.mjs'
import * as dispatch from './dispatch.mjs'
import * as treasury from './treasury.mjs'
import * as studentlife from './studentlife.mjs'
import * as connect from './connect.mjs'
import * as checkin from './checkin.mjs'
import * as faculty from './faculty.mjs'
import * as registry from './registry.mjs'
import * as care from './care.mjs'
import * as spending from './spending.mjs'
import * as control from './control.mjs'
import * as contact from './contact.mjs'
import * as services from './services.mjs'
import * as quizzes from './quizzes.mjs'
import * as planner from './planner.mjs'
import { read as readProgress } from './progress.mjs'
import { readChildLeave } from './leave.mjs'
import * as settings from './settings.mjs'
import { readRevisions } from './directory-revisions.mjs'
import * as online from './online.mjs'
import * as campus from './campus.mjs'
import * as publications from './publications.mjs'
import * as enrollment from './enrollment.mjs'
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
export function readState(db, demo, userId, feeSessionId, staffRoleId) {
  const result = {
    demo,
    ...settings.publicBranding(db),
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
  if (staffRoleId && user.id.startsWith('OFC-')) user.staffRoleId = staffRoleId
  result.user = { ...profile(user), role: user.role }
  if (policy.needsEnrollment(db, user)) return { ...result, enrollFactor: true }
  if (user.role === 'transporter') {
    Object.assign(result, fleet.read(db, user))
    // Avoid the academic, finance, family, notifications and directory projections.
    return attach(
      db,
      user,
      Object.assign(
        result,
        transporters.read(db, user),
        transportReports.read(db, user),
        connect.read(db, user),
        dispatch.read(db, user),
        { activeSessionName: db.prepare('SELECT name FROM academic_sessions WHERE active=1').get().name },
      ),
    )
  }
  const admin = user.role === 'admin'
  const teacher = user.role === 'teacher'
  const staff = control.delegation(db, user)
  // Read revisions before the directory. A concurrent write can require a
  // refresh, but can never give older details a newer revision.
  const revisions =
    admin && (!staff || (!staff.scope && staff.allowed.includes('people'))) && readRevisions(db)
  Object.assign(
    result,
    fleet.read(db, user),
    assessment.read(db, user),
    wellbeing.read(db, user),
    personnel.read(db, user),
    purchasing.read(db, user),
    carry.read(db, user),
    graduates.read(db, user),
    network.read(db, user),
    policy.read(db, user),
    assistant.read(db, user),
    mentor.read(db, user),
    studio.read(db, user),
    dispatch.read(db, user),
    treasury.read(db, user),
    control.read(db, user),
    spending.read(db, user),
    care.read(db, user),
    registry.read(db, user),
    faculty.read(db, user),
    checkin.read(db, user),
    connect.read(db, user),
    studentlife.read(db, user),
    planner.read(db, user),
    quizzes.read(db, user),
    services.read(db, user),
    contact.read(db, user),
    readProgress(db, user),
  )
  const paymentState = online.read(db, user)
  Object.assign(
    result,
    publications.read(db, user),
    paymentState,
    settings.read(db, user, paymentState.online?.balances || []),
  )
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

  if (user.role === 'parent') {
    result.familyWork = result.students.map(({ id }) => {
      const child = { role: 'student', id }
      return { studentId: id, coursework: readCoursework(db, child), submissions: readSubmissions(db, child) }
    })
    result.childLeave = readChildLeave(db, user)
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
      campus.read(db, user),
      enrollment.read(db, user),
      readTransport(db, user),
      transporters.read(db, user),
      transportReports.read(db, user),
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
  const view = control.project(result, staff)
  if (revisions) view.directoryRevisions = revisions
  return attach(db, user, view)
}
