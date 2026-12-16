import { schoolDate } from './academics.mjs'
import { dates, match, select, today } from './assistant-fields.mjs'
import { RequestError } from './validation.mjs'

const statuses = ['present', 'absent', 'late', 'excused']
const statusName = (status) => (status ? status[0].toUpperCase() + status.slice(1) : 'Unmarked')
const identify = (person) => `${person.name} · ${person.id}`
const option = (person) => ({ id: person.id, name: identify(person) })

// An unavailable ID must never redirect an action to someone with a matching name.
// A teacher may take attendance for a linked class, but may only enter
// results for the exact subject/class pairs they currently teach.
function choices({ db, user, classId = '', subjectId = '', kind }) {
  const query = (sql) =>
    db
      .prepare(
        `
    WITH scope AS (
      SELECT c.id classId, c.name className, sc.subjectId
      FROM classes c LEFT JOIN subject_classes sc ON sc.classId=c.id
      WHERE ($classId='' OR c.id=$classId) AND ($subjectId='' OR sc.subjectId=$subjectId)
        AND ($teacher='' OR EXISTS (
          SELECT 1 FROM teacher_subjects ts WHERE ts.teacherId=$teacher AND ts.subjectId=sc.subjectId
        ))
    ) ${sql}`,
      )
      .all({ $teacher: user.role === 'teacher' ? user.id : '', $classId: classId, $subjectId: subjectId })
  const classes = query('SELECT DISTINCT classId id, className name FROM scope ORDER BY name, id')
  const students = query(`
    SELECT id, name, classId FROM users WHERE role='student' AND classId IN (SELECT classId FROM scope)
    ORDER BY name COLLATE NOCASE, id`)
  const exams =
    kind === 'marks'
      ? query(`
    SELECT e.*, s.name subject FROM exams e JOIN subjects s ON s.id=e.subjectId
    JOIN scope c ON c.classId=e.classId AND c.subjectId=e.subjectId
    JOIN academic_sessions a ON a.id=e.sessionId AND a.active=1
    ORDER BY e.date DESC, e.time, e.id`)
      : []
  return { classes, students, exams }
}

function attendanceFields({ question, values, now }, session, fields) {
  const days = dates(question, now)
  const date = values.date ?? (days.length > 1 ? '' : (days[0] ?? today(now)))
  const found = statuses.filter((s) => new RegExp(`\\b${s}\\b`, 'i').test(question))
  const status = select(
    'status',
    'Status',
    statuses.map((id) => ({ id, name: statusName(id) })),
    values.status ?? (found.length === 1 ? found[0] : ''),
  )
  fields.push({ name: 'date', label: 'Attendance date', type: 'date', value: date }, status)
  try {
    schoolDate(date)
  } catch (error) {
    if (!(error instanceof RequestError)) throw error
    return { hint: 'Choose a valid attendance date.' }
  }
  if (date < session.startDate || date > session.endDate)
    return { hint: `Choose a date from ${session.startDate} to ${session.endDate}.` }
  if (!status.value) return { hint: 'Choose an attendance status.' }
  return { date, status: status.value }
}

function staffAttendance(input, session) {
  const { db, question, values } = input
  const teachers = db
    .prepare("SELECT id,name FROM users WHERE role='teacher' ORDER BY name COLLATE NOCASE,id")
    .all()
  if (!teachers.length) return { fields: [], hint: 'Add a teacher to start taking staff attendance.' }
  const target = select(
    'teacherId',
    'Teacher',
    teachers.map(option),
    values.teacherId ?? match(question, teachers)?.id,
  )
  const fields = [target]
  const { date, status, hint } = attendanceFields(input, session, fields)
  const teacher = teachers.find((t) => t.id === target.value)
  if (!teacher || hint) return { fields, hint: teacher ? hint : 'Choose a teacher.' }
  const teacherId = teacher.id
  const previous =
    db
      .prepare('SELECT status FROM teacher_attendance WHERE sessionId=? AND date=? AND teacherId=?')
      .get(session.id, date, teacherId)?.status ?? null
  if (previous === status) return { fields, hint: `${teacher.name} is already marked ${status} on ${date}.` }
  return {
    fields,
    change: {
      path: 'staffattendance',
      method: 'POST',
      data: { sessionId: session.id, date, records: [{ teacherId, status, previous }] },
      rows: [
        ['Teacher', identify(teacher)],
        ['Academic session', session.name],
        ['Date', date],
        ['Attendance', `${statusName(previous)} → ${statusName(status)}`],
      ],
      success: 'Teacher attendance saved.',
    },
  }
}

function studentAttendance(input, session, fields, group, roster, studentId) {
  const { db, user, now } = input
  const { date, status, hint } = attendanceFields(input, session, fields)
  if (!studentId || hint) return { fields, hint: studentId ? hint : 'Choose a student or the whole class.' }
  const all = studentId === 'all'
  const targets = all ? roster : roster.filter((s) => s.id === studentId)
  // A student can only be marked once a day after a transfer. Never expose
  // the previous class or its recorded status in the new class.
  const saved = db
    .prepare(
      `
    SELECT a.studentId, a.classId<>u.classId locked, CASE WHEN a.classId=u.classId THEN a.status END status
    FROM users u JOIN attendance a ON a.studentId=u.id
    WHERE u.classId=? AND a.sessionId=? AND a.date=?`,
    )
    .all(group.id, session.id, date)
  const byStudent = new Map(saved.map((r) => [r.studentId, r]))
  const records = []
  const rows = []
  const warnings = []
  const leave = new Set(
    db
      .prepare(
        `SELECT l.studentId FROM student_leave_requests l JOIN users u ON u.id=l.studentId
      WHERE u.classId=? AND l.status='approved' AND ? BETWEEN l.startDate AND l.endDate`,
      )
      .all(group.id, date)
      .map((r) => r.studentId),
  )
  const reviewed = []
  let locked = 0
  for (const student of targets) {
    const current = byStudent.get(student.id)
    if (current?.locked) {
      locked++
      continue
    }
    const previous = current?.status ?? null
    if (all && (previous || leave.has(student.id))) {
      const reason = previous ? 'Saved · ' + statusName(previous) : 'Approved leave'
      reviewed.push([identify(student), reason + ' · skipped'])
      continue
    }
    if (leave.has(student.id))
      warnings.push('This student has approved leave. Check the individual correction.')
    if (previous === status) continue
    records.push({ studentId: student.id, status, previous })
    rows.push([identify(student), `${statusName(previous)} → ${statusName(status)}`])
  }
  if (locked)
    warnings.push(
      locked === 1
        ? 'One student already has attendance in another class for this date.'
        : `${locked} students already have attendance in another class for this date.`,
    )
  if (reviewed.length)
    warnings.push(
      'Bulk attendance skips saved marks and students with approved leave. Choose one student to make a correction.',
    )
  if (!records.length)
    return {
      fields,
      hint: warnings.join(' ') || `Attendance is already marked ${status} for this selection.`,
    }
  rows.push(...reviewed)
  if (all) rows.unshift(['Class register', `${records.length} of ${targets.length} will be marked ${status}`])
  rows.unshift(['Class', group.name], ['Academic session', session.name], ['Date', date])
  if (status === 'absent' && date === today(now))
    warnings.push('Saving today’s absences may send text alerts to parents who opted in.')
  return {
    fields,
    change: {
      path: user.role === 'teacher' ? 'register' : 'attendance',
      method: 'POST',
      data: { sessionId: session.id, classId: group.id, date, records },
      rows,
      ...(warnings.length ? { warning: warnings.join(' ') } : {}),
      ...(all ? { guard: targets.map((s) => [s.id, Boolean(byStudent.get(s.id)?.locked)]) } : {}),
      success: 'Attendance saved.',
    },
  }
}

const score = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/
function inferMarks(question, group, student, exam) {
  // Numbers in IDs, class names and exam titles are not scores.
  let text = question.replace(/\b(?:[a-z]+-\d+|\d{4}-\d\d-\d\d)\b/gi, ' ')
  for (const name of [group.name, student?.name, exam?.name, exam?.subject])
    if (name && /\d/.test(name) && /\p{L}/u.test(name))
      text = text.replace(new RegExp(RegExp.escape(name), 'gi'), ' ')
  text = text.replace(/\b(?:class|grade|exam|paper|term|test|quiz|unit)\s+\d+\b/gi, ' ')
  const found = [
    ...text.matchAll(/(?:^|\s)(\d+(?:\.\d+)?)(?:\s*(?:\/|out\s+of)\s*(\d+(?:\.\d+)?))?(?=\s|[.!?]?$)/gi),
  ]
  if (found.length !== 1 || /%|percent/i.test(text)) return ''
  const [, marks, total] = found[0]
  return total === undefined || Number(total) === exam?.totalMarks ? marks : ''
}

function examMarks(input, fields, group, exams, student) {
  const { db, user, question, values } = input
  const choice = select(
    'examId',
    'Exam',
    exams.map((e) => ({
      id: e.id,
      name: `${e.name} · ${e.subject} · ${e.date} · ${e.totalMarks} marks · ${e.id}`,
    })),
    values.examId ?? match(question, exams)?.id,
  )
  const exam = exams.find((e) => e.id === choice.value)
  const value = values.marks ?? inferMarks(question, group, student, exam)
  fields.push(choice, { name: 'marks', label: 'Marks', type: 'number', value })
  if (!exam || !student) return { fields, hint: exam ? 'Choose a student.' : 'Choose an exam.' }
  const marks = Number(value)
  if (!score.test(value) || marks > exam.totalMarks || Number(marks.toFixed(2)) !== marks)
    return { fields, hint: `Enter marks from 0 to ${exam.totalMarks} with up to two decimal places.` }
  const previous =
    db.prepare('SELECT marks FROM exam_results WHERE examId=? AND studentId=?').get(exam.id, student.id)
      ?.marks ?? null
  if (previous === marks) return { fields, hint: `${student.name} already has ${marks} marks for this exam.` }
  return {
    fields,
    change: {
      path: `${user.role === 'teacher' ? 'marks' : 'exams'}/${exam.id}`,
      method: 'PATCH',
      data: { results: [{ studentId: student.id, marks, previous }] },
      rows: [
        ['Student', identify(student)],
        ['Class', group.name],
        ['Subject', exam.subject],
        ['Exam', `${identify(exam)} · ${exam.date}`],
        ['Marks', `${previous ?? 'Unmarked'} → ${marks} out of ${exam.totalMarks}`],
      ],
      guard: [exam.sessionId, exam.classId, exam.subjectId],
      success: 'Exam marks saved.',
    },
  }
}

export function plan(request) {
  const input = { question: '', values: {}, ...request }
  const { db, user, kind, question, values, classId } = input
  if (
    !['admin', 'teacher'].includes(user?.role) ||
    typeof user.id !== 'string' ||
    !user.id ||
    user.id.startsWith('OFC-') ||
    (kind === 'staffAttendance' && user.role !== 'admin') ||
    !db.prepare('SELECT 1 FROM users WHERE id=? AND role=?').get(user.id, user.role)
  )
    throw new RequestError('Access denied.', 403)
  const session = db.prepare('SELECT * FROM academic_sessions WHERE active=1').get()
  if (!session) return { fields: [], hint: 'There is no active academic session.' }
  if (kind === 'staffAttendance') return staffAttendance(input, session)
  if (!['attendance', 'marks'].includes(kind)) throw new RequestError('Unknown register action.')
  const { classes, students, exams } = choices(input)
  if (!classes.length) return { fields: [], hint: 'No classes are available for this selection.' }
  const suggested = /\bCLS-\d+\b/i.test(question)
    ? match(question, classes)?.id
    : classId ||
      match(question, classes)?.id ||
      match(question, students)?.classId ||
      match(question, exams)?.classId
  const classroom = select('classId', 'Class', classes, values.classId ?? suggested, true)
  const fields = [classroom]
  const group = classes.find((c) => c.id === classroom.value)
  if (!group) return { fields, hint: 'Choose a class.' }
  const roster = students.filter((s) => s.classId === group.id)
  if (!roster.length) return { fields, hint: 'There are no students in this class.' }
  const options = roster.map(option)
  let suggestedStudent = match(question, roster)?.id
  if (kind === 'attendance') {
    options.unshift({ id: 'all', name: `All students in ${group.name} (${roster.length})` })
    if (/\b(all|everyone|everybody|every student|whole class|entire class)\b/i.test(question))
      suggestedStudent = suggestedStudent || /\b(except|but|excluding|STU-\d+)\b/i.test(question) ? '' : 'all'
  }
  const target = select('studentId', 'Student', options, values.studentId ?? suggestedStudent)
  fields.push(target)
  if (kind === 'attendance') return studentAttendance(input, session, fields, group, roster, target.value)
  const classExams = exams.filter((e) => e.classId === group.id)
  if (!classExams.length)
    return { fields, hint: 'No exams are available for this class in the active session.' }
  return examMarks(
    input,
    fields,
    group,
    classExams,
    roster.find((s) => s.id === target.value),
  )
}
