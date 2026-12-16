import { nextId } from './database.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    classId TEXT NOT NULL,
    subjectId TEXT NOT NULL,
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    totalMarks REAL NOT NULL CHECK(totalMarks > 0),
    FOREIGN KEY (subjectId, classId) REFERENCES subject_classes(subjectId, classId) ON DELETE RESTRICT,
    UNIQUE (sessionId, classId, date, time)
  );
  CREATE TABLE IF NOT EXISTS exam_results (
    examId TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    marks REAL NOT NULL CHECK(marks >= 0),
    PRIMARY KEY (examId, studentId)
  );
  CREATE INDEX IF NOT EXISTS exam_results_by_student ON exam_results(studentId);
`

export function read(db) {
  const exams = db.prepare('SELECT * FROM exams ORDER BY date, time, rowid').all()
  const byExam = new Map(
    exams.map((exam) => {
      exam.results = []
      return [exam.id, exam]
    }),
  )
  for (const { examId, studentId, marks } of db
    .prepare('SELECT * FROM exam_results ORDER BY studentId')
    .all()) {
    byExam.get(examId).results.push({ studentId, marks })
  }
  return { exams }
}

export function validMarks(value) {
  return (
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER / 100 &&
    Number(value.toFixed(2)) === value
  )
}

// Treat results as individual changes. Omitted entries are preserved, zero
// is a recorded score and an explicit null clears a student's mark.
export function updateResults(db, id, classId, totalMarks, results) {
  if (!Array.isArray(results)) throw new RequestError('Provide a list of student marks.')
  const seen = new Set()
  const check = db.prepare(`
    SELECT r.marks FROM users u
    LEFT JOIN exam_results r ON r.studentId=u.id AND r.examId=?
    WHERE u.id=? AND u.role='student' AND (u.classId=? OR r.studentId IS NOT NULL)
  `)
  const save = db.prepare(`
    INSERT INTO exam_results (examId, studentId, marks) VALUES (?,?,?)
    ON CONFLICT(examId, studentId) DO UPDATE SET marks=excluded.marks
  `)
  const remove = db.prepare('DELETE FROM exam_results WHERE examId=? AND studentId=?')
  for (const result of results) {
    const studentId = field(result?.studentId, 'Student', true)
    if (seen.has(studentId)) throw new RequestError('Each student can have only one mark.')
    seen.add(studentId)
    const current = check.get(id, studentId, classId)
    if (!current) {
      throw new RequestError('Only students in this class can receive new marks.')
    }
    // Direct entry, offline sync and assistant previews all supply the mark
    // that was reviewed. Legacy imports and approved releases can omit it.
    if (result.previous !== undefined && result.previous !== current.marks) {
      throw new RequestError('Marks changed since you opened this exam. Review the current marks.', 409)
    }
    if (result.marks === null) {
      remove.run(id, studentId)
    } else {
      if (!validMarks(result.marks) || result.marks > totalMarks) {
        throw new RequestError('Enter marks from 0 to ' + totalMarks + ' with up to two decimal places.')
      }
      save.run(id, studentId, result.marks)
    }
  }
}

export function edit(db, method, collection, id, input) {
  if (collection !== 'exams') throw new RequestError('Unknown collection.', 404)
  const previous = id && db.prepare('SELECT * FROM exams WHERE id=?').get(id)
  if (id && !previous) throw new RequestError('Exam not found.', 404)
  if (previous) {
    if (
      (method === 'DELETE' ||
        ['date', 'time', 'classId', 'subjectId'].some(
          (key) => input[key] !== undefined && input[key] !== previous[key],
        )) &&
      db.prepare('SELECT 1 FROM exam_plans WHERE examId=?').get(id)
    )
      throw new RequestError('Remove the seating plan before rescheduling or deleting this exam.', 409)
    // The teacher, office, workbook and assistant paths all pass this boundary.
    // Direct saves remain available for exams outside the approval workflow.
    const managed = db.prepare('SELECT 1 FROM exam_releases WHERE examId=?').get(id)
    if (managed && input.results !== undefined)
      throw new RequestError('Save a draft in Exam review. These marks require approval.', 409)
    const reviewed = db.prepare('SELECT 1 FROM exam_reviews WHERE examId=?').get(id)
    const support = db.prepare('SELECT 1 FROM exam_accommodations WHERE examId=?').get(id)
    if (
      (managed || reviewed || support) &&
      (method === 'DELETE' ||
        ['classId', 'subjectId'].some((key) => input[key] !== undefined && input[key] !== previous[key]))
    )
      throw new RequestError(
        'This exam has linked reviews or accommodations and cannot be removed or reassigned.',
        409,
      )
    if ((managed || reviewed) && input.totalMarks !== undefined && input.totalMarks !== previous.totalMarks)
      throw new RequestError('The mark scale cannot change after review starts.', 409)
  }
  if (method === 'DELETE') {
    db.prepare('DELETE FROM exams WHERE id=?').run(id)
    return { name: previous.name, action: 'was removed from the exam schedule' }
  }

  const data = { ...previous, ...input }
  const name = field(data.name, 'Exam name', true)
  const sessionId = field(data.sessionId, 'Academic session', true)
  const classId = field(data.classId, 'Class', true)
  const subjectId = field(data.subjectId, 'Subject', true)
  const session = schoolSession(db, sessionId)
  const date = schoolDate(data.date, 'Exam date')
  if (date < session.startDate || date > session.endDate) {
    throw new RequestError('Choose an exam date within this academic session.')
  }
  const time = field(data.time, 'Start time', true)
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RequestError('Enter a valid exam start time.')
  const { totalMarks } = data
  if (!validMarks(totalMarks) || totalMarks === 0) {
    throw new RequestError('Total marks must be positive with up to two decimal places.')
  }
  if (!db.prepare('SELECT 1 FROM subject_classes WHERE classId=? AND subjectId=?').get(classId, subjectId)) {
    throw new RequestError('The subject must be assigned to this class.')
  }
  if (previous && previous.sessionId !== sessionId) {
    throw new RequestError('An exam cannot move between academic sessions.')
  }
  if (
    previous &&
    (previous.classId !== classId || previous.subjectId !== subjectId) &&
    db.prepare('SELECT 1 FROM exam_results WHERE examId=?').get(id)
  ) {
    throw new RequestError('The class and subject cannot change after marks are recorded.', 409)
  }
  if (
    db
      .prepare('SELECT 1 FROM exams WHERE sessionId=? AND classId=? AND date=? AND time=? AND id<>?')
      .get(sessionId, classId, date, time, id || '')
  ) {
    throw new RequestError('This class already has an exam at that date and time.', 409)
  }

  if (previous) {
    db.prepare('UPDATE exams SET name=?,classId=?,subjectId=?,date=?,time=?,totalMarks=? WHERE id=?').run(
      name,
      classId,
      subjectId,
      date,
      time,
      totalMarks,
      id,
    )
  } else {
    id = nextId(db, 'exam')
    db.prepare(
      'INSERT INTO exams (id,sessionId,name,classId,subjectId,date,time,totalMarks) VALUES (?,?,?,?,?,?,?,?)',
    ).run(id, sessionId, name, classId, subjectId, date, time, totalMarks)
  }
  if (input.results !== undefined) updateResults(db, id, classId, totalMarks, input.results)
  if (db.prepare('SELECT 1 FROM exam_results WHERE examId=? AND marks>?').get(id, totalMarks)) {
    throw new RequestError('Total marks cannot be lower than a saved mark.', 409)
  }
  const action = !previous
    ? 'was added to the exam schedule'
    : input.results
      ? 'had its marks updated'
      : 'was updated on the exam schedule'
  return { name, action }
}
