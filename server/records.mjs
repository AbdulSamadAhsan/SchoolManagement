import { checkSeats } from './enrollment-rules.mjs'
import { checkRevision } from './directory-revisions.mjs'
import { nextId, transaction } from './database.mjs'
import { RequestError, accountFields, checkCredentials, field } from './validation.mjs'
import { editTransport } from './transport.mjs'
import { edit as editSession } from './academics.mjs'
import { edit as editAttendance } from './attendance.mjs'
import { edit as editFee } from './fees.mjs'
import { edit as editTransaction } from './transactions.mjs'
import { edit as editTimetable } from './timetable.mjs'
import { edit as editExam } from './exams.mjs'
import { edit as editGrading } from './grading.mjs'
import { edit as editCalendar } from './calendar.mjs'
import { edit as editResource } from './resources.mjs'
import { edit as editStaff } from './staff.mjs'

const collections = {
  classes: 'class',
  subjects: 'subject',
  teachers: 'teacher',
  students: 'student',
  parents: 'parent',
  vehicles: 'transport',
  routes: 'transport',
  riders: 'transport',
  academics: 'session',
  attendance: 'attendance',
  fees: 'fee',
  payments: 'fee',
  adjustments: 'fee',
  transactions: 'transaction',
  periods: 'timetable',
  exams: 'exam',
  grading: 'grading',
  events: 'event',
  books: 'library',
  loans: 'library',
  inventory: 'inventory',
  stock: 'inventory',
  staffattendance: 'staffattendance',
  payroll: 'payroll',
}

const editors = {
  transport: editTransport,
  session: editSession,
  attendance: editAttendance,
  fee: editFee,
  transaction: editTransaction,
  timetable: editTimetable,
  exam: editExam,
  grading: editGrading,
  event: editCalendar,
  library: editResource,
  inventory: editResource,
  staffattendance: editStaff,
  payroll: editStaff,
}

// The source kind and target kind supply the two ID columns in each join table.
const links = {
  class: { subject: 'subject_classes' },
  subject: { class: 'subject_classes', teacher: 'teacher_subjects' },
  teacher: { subject: 'teacher_subjects' },
  parent: { student: 'parent_students' },
}

function findRecord(db, kind, id) {
  if (typeof id !== 'string') throw new RequestError('Invalid record ID.')
  let item
  if (kind === 'class') item = db.prepare('SELECT * FROM classes WHERE id=?').get(id)
  else if (kind === 'subject') item = db.prepare('SELECT * FROM subjects WHERE id=?').get(id)
  else item = db.prepare('SELECT * FROM users WHERE role=? AND id=?').get(kind, id)
  if (!item) throw new RequestError(`The selected ${kind} could not be found.`, 404)
  return item
}

const protectedRecords = {
  teacher: [
    ['department_reviews', 'protected records'],
    ['employee_contracts', 'employment contracts'],
    ['live_lessons', 'online classes or recordings'],
    ['studio_videos', 'unfinished private lecture uploads'],
    ['faculty_topics', 'syllabus topics'],
    ['faculty_papers', 'question papers'],
    ['faculty_recommendations', 'progress recommendations'],
    ['faculty_questions', 'question bank entries'],
    ['cover_requests', 'substitute duties'],
    ['job_applicants', 'a recruitment record'],
    ['leave_requests', 'leave requests'],
    ['coursework', 'published coursework'],
    ['quizzes', 'online quizzes'],
    ['class_updates', 'class updates'],
    ['teacher_attendance', 'attendance records'],
    ['payroll', 'payslips'],
  ],
  student: [
    ['individual_learning_plans', 'protected records'],
    ['exam_drafts', 'draft marks'],
    ['exam_reviews', 'exam review history'],
    ['clinic_profiles', 'protected records'],
    ['clinic_visits', 'protected records'],
    ['clinic_medications', 'protected records'],
    ['counselor_appointments', 'protected records'],
    ['student_incidents', 'protected records'],
    ['gate_entries', 'protected records'],
    ['protection_cases', 'protected records'],
    ['wallet_entries', 'wallet history'],
    ['portfolio_projects', 'portfolio entries'],
    ['study_plans', 'study plans'],
    ['faculty_recommendations', 'progress recommendations'],
    ['student_movements', 'enrollment history'],
    ['alumni', 'an alumni record'],
    ['scholarship_requests', 'scholarship applications'],
    ['student_badges', 'achievement badges'],
    ['book_reservations', 'book reservations'],
    ['admissions', 'an admission record'],
    ['promotions', 'promotion history'],
    ['hostel_stays', 'hostel history'],
    ['student_leave_requests', 'leave requests'],
    ['submissions', 'submitted coursework'],
    ['quiz_attempts', 'online quiz attempts'],
    ['class_updates', 'class remarks'],
    ['attendance', 'attendance records'],
    ['period_attendance', 'period attendance records'],
    ['fees', 'fees'],
    ['exam_results', 'exam results'],
  ],
  class: [
    ['live_lessons', 'online classes or recordings'],
    ['discussions', 'discussion threads'],
    ['faculty_topics', 'syllabus topics'],
    ['faculty_papers', 'question papers'],
    ['faculty_recommendations', 'progress recommendations'],
    ['admissions', 'admissions'],
    ['coursework', 'published coursework'],
    ['quizzes', 'online quizzes'],
    ['class_updates', 'class updates'],
    ['attendance', 'attendance records'],
    ['period_attendance', 'period attendance records'],
    ['periods', 'timetable entries'],
    ['exams', 'exams'],
  ],
  subject: [
    ['period_attendance', 'period attendance records'],
    ['live_lessons', 'online classes or recordings'],
    ['discussions', 'discussion threads'],
    ['faculty_topics', 'syllabus topics'],
    ['faculty_papers', 'question papers'],
    ['faculty_recommendations', 'progress recommendations'],
    ['coursework', 'published coursework'],
    ['quizzes', 'online quizzes'],
    ['class_updates', 'class updates'],
    ['periods', 'timetable entries'],
    ['exams', 'exams'],
  ],
}

function checkDeletion(db, kind, id) {
  if (
    kind === 'teacher' &&
    db
      .prepare(
        "SELECT 1 FROM exam_plans p, json_each(p.rooms) r WHERE json_extract(r.value,'$.teacherId')=? LIMIT 1",
      )
      .get(id)
  )
    throw new RequestError(
      'Change the invigilator on the exam seating plan before removing this teacher.',
      409,
    )
  if (
    kind === 'student' &&
    db
      .prepare(
        "SELECT 1 FROM exam_plans p, json_each(p.rooms) r, json_each(r.value,'$.studentIds') s WHERE s.value=? LIMIT 1",
      )
      .get(id)
  )
    throw new RequestError('Update the exam seating plan before removing this student.', 409)
  if (
    ['student', 'teacher'].includes(kind) &&
    db
      .prepare(
        'SELECT 1 FROM discussions WHERE authorId=? UNION ALL SELECT 1 FROM discussion_replies WHERE authorId=? LIMIT 1',
      )
      .get(id, id)
  )
    throw new RequestError('This account has discussion history and cannot be deleted.', 409)
  if (kind === 'teacher' && db.prepare('SELECT 1 FROM cover_requests WHERE substituteId=?').get(id))
    throw new RequestError('This teacher has substitute duties and cannot be deleted.', 409)
  if (kind === 'subject' && db.prepare('SELECT 1 FROM faculty_questions WHERE subjectId=?').get(id))
    throw new RequestError('This subject is used in a question bank.', 409)
  if (
    ['student', 'teacher'].includes(kind) &&
    db.prepare('SELECT 1 FROM loans WHERE borrowerId=? LIMIT 1').get(id)
  ) {
    throw new RequestError(`This ${kind} has library loan history and cannot be deleted.`, 409)
  }
  for (const [table, label] of protectedRecords[kind] ?? []) {
    if (db.prepare(`SELECT 1 FROM ${table} WHERE ${kind}Id=? LIMIT 1`).get(id)) {
      throw new RequestError(`This ${kind} has ${label} and cannot be deleted.`, 409)
    }
  }
}

function checkSubjectLink(db, classId, subjectId) {
  for (const [table, label] of protectedRecords.subject) {
    // Lesson history keeps its own class and subject IDs after a timetable
    // change. It should not require a current link or prevent reassignment.
    if (table === 'period_attendance') continue
    if (
      db.prepare(`SELECT 1 FROM ${table} WHERE classId=? AND subjectId=? LIMIT 1`).get(classId, subjectId)
    ) {
      throw new RequestError(
        `This class has ${label} for this subject. Update those records before unlinking it.`,
        409,
      )
    }
  }
}

function updateLinks(db, kind, id, target, ids) {
  if (!Array.isArray(ids)) throw new RequestError('Select a list of assignments.')
  const table = links[kind][target]
  const key = kind + 'Id'
  const targetKey = target + 'Id'
  const existing = new Set(
    db
      .prepare(`SELECT ${targetKey} AS id FROM ${table} WHERE ${key}=?`)
      .all(id)
      .map((row) => row.id),
  )
  const insert = db.prepare(`INSERT INTO ${table} (${key},${targetKey}) VALUES (?,?)`)
  const remove = db.prepare(`DELETE FROM ${table} WHERE ${key}=? AND ${targetKey}=?`)
  const assigned = []
  for (const targetId of new Set(ids)) {
    if (existing.delete(targetId)) continue
    const record = findRecord(db, target, targetId)
    insert.run(id, targetId)
    assigned.push(record.name)
  }
  for (const oldId of existing) {
    if (table === 'subject_classes') {
      if (kind === 'class') checkSubjectLink(db, id, oldId)
      else checkSubjectLink(db, oldId, id)
    }
    remove.run(id, oldId)
  }
  return assigned
}

function savePerson(db, kind, id, input, previous) {
  const { name, email, password } = accountFields(input, previous, db)
  let classId = previous?.classId || null
  if (kind === 'student' && input.classId !== undefined) {
    classId = input.classId === '' ? null : input.classId
    if (classId !== null) {
      if (db.prepare('SELECT 1 FROM inactive_students WHERE studentId=?').get(id))
        throw new RequestError('Use Transfers & withdrawals to re-enroll this student first.', 409)
      findRecord(db, 'class', classId)
      if (classId !== previous?.classId) checkSeats(db, classId)
    }
  }
  if (previous) {
    db.prepare('UPDATE users SET name=?,email=?,password=?,classId=? WHERE id=?').run(
      name,
      email,
      password,
      classId,
      id,
    )
    if (password !== previous.password || email !== previous.email) {
      db.prepare('DELETE FROM auth_rescue WHERE userId=?').run(id)
      db.prepare('DELETE FROM sessions WHERE userId=?').run(id)
      db.prepare('DELETE FROM login_failures WHERE userId=?').run(id)
    }
  } else {
    db.prepare('INSERT INTO users (id,role,name,email,password,classId) VALUES (?,?,?,?,?,?)').run(
      id,
      kind,
      name,
      email,
      password,
      classId,
    )
  }
  return { name, classId }
}

function saveAcademicRecord(db, kind, id, input, previous) {
  const values = { ...previous, ...input }
  const name = field(values.name, 'Name', true)
  if (kind === 'class') {
    const room = field(values.room, 'Room')
    if (previous) db.prepare('UPDATE classes SET name=?,room=? WHERE id=?').run(name, room, id)
    else db.prepare('INSERT INTO classes (name,room,id) VALUES (?,?,?)').run(name, room, id)
  } else {
    const code = field(values.code, 'Subject code') || null
    if (previous) db.prepare('UPDATE subjects SET name=?,code=? WHERE id=?').run(name, code, id)
    else db.prepare('INSERT INTO subjects (name,code,id) VALUES (?,?,?)').run(name, code, id)
  }
  return { name }
}

function describeChange(db, kind, previous, current, assigned) {
  if (kind === 'student' && current.classId !== previous?.classId && current.classId) {
    return 'was enrolled in ' + findRecord(db, 'class', current.classId).name
  }
  if (kind === 'subject' && previous && assigned.class?.length) {
    return (
      'was assigned to ' +
      (assigned.class.length === 1 ? assigned.class[0] : assigned.class.length + ' classes')
    )
  }
  if (kind === 'teacher' && previous && assigned.subject?.length) {
    return (
      'was assigned ' +
      (assigned.subject.length === 1 ? assigned.subject[0] : assigned.subject.length + ' subjects')
    )
  }
  if (previous) return 'was updated'
  if (kind === 'class') return 'was created'
  return 'was added as a new ' + kind
}

export function editRecord(db, method, collection, id, input = {}) {
  return transaction(db, () => editRecordInTransaction(db, method, collection, id, input))
}

// Shared with batch imports so a rejected row rolls back the whole workbook.
export function editRecordInTransaction(db, method, collection, id, input = {}, log = true) {
  if (!Object.hasOwn(collections, collection)) throw new RequestError('Unknown collection.', 404)
  const kind = collections[collection]
  if (
    (kind === 'class' && ('teacherIds' in input || 'teacherId' in input)) ||
    (kind === 'teacher' && ('classIds' in input || 'classId' in input))
  ) {
    throw new RequestError('Teachers can only be assigned to subjects.')
  }
  const edit = editors[kind]
  const previous = id && !edit ? findRecord(db, kind, id) : undefined
  if (previous && input.revision !== undefined) checkRevision(db, id, input.revision)
  let name, action
  if (edit) {
    const change = edit(db, method, collection, id, input)
    name = change.name
    action = change.action
  } else if (method === 'DELETE') {
    checkDeletion(db, kind, id)
    const table = kind === 'class' || kind === 'subject' ? collection : 'users'
    db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id)
    name = previous.name
    action = 'was removed'
  } else {
    id ||= nextId(db, kind)
    const save = kind === 'class' || kind === 'subject' ? saveAcademicRecord : savePerson
    const current = save(db, kind, id, input, previous)
    const assigned = {}
    for (const target of Object.keys(links[kind] ?? {})) {
      const ids = input[target + 'Ids']
      if (ids !== undefined) assigned[target] = updateLinks(db, kind, id, target, ids)
    }
    name = current.name
    action = describeChange(db, kind, previous, current, assigned)
  }
  if (log)
    db.prepare('INSERT INTO activity (kind,name,action,time) VALUES (?,?,?,?)').run(
      kind,
      name,
      action,
      new Date().toISOString(),
    )
  return id
}

export function editOwnAccount(db, userId, tokenHash, input) {
  const updated = transaction(db, () => {
    const current = db.prepare('SELECT * FROM users WHERE id=?').get(userId)
    if (input.role !== undefined && input.role !== current.role) {
      throw new RequestError('You cannot change your account role.', 403)
    }
    const newEmail =
      input.email !== undefined && field(input.email, 'Email', true, 254).toLowerCase() !== current.email
    const newPassword = input.password != null && input.password !== ''
    if ((newEmail || newPassword) && !checkCredentials(db, current, input.currentPassword)) {
      // Commit the failed attempt before returning an authentication error.
      return false
    }
    const { name, email, password } = accountFields(input, current, db)
    db.prepare('UPDATE users SET name=?,email=?,password=? WHERE id=?').run(name, email, password, userId)
    if (newEmail || newPassword) {
      db.prepare('DELETE FROM sessions WHERE userId=? AND tokenHash<>?').run(userId, tokenHash)
    }
    return true
  })
  if (!updated) throw new RequestError('Enter your current password to make this change.', 403)
}
