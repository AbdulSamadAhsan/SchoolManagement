import { schoolDate, schoolSession } from './academics.mjs'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS class_updates (
    id TEXT PRIMARY KEY,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
    classId TEXT NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    studentId TEXT REFERENCES users(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK (type IN ('lesson','announcement','remark')),
    category TEXT CHECK (category IN ('Praise','Progress','Concern','Discipline')),
    date TEXT NOT NULL,
    title TEXT NOT NULL,
    objectives TEXT,
    details TEXT NOT NULL,
    published INTEGER NOT NULL CHECK (published IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 1,
    CHECK ((studentId IS NOT NULL) = (type='remark')),
    CHECK ((category IS NOT NULL) = (type='remark')),
    CHECK ((objectives IS NOT NULL) = (type='lesson'))
  );
  CREATE INDEX IF NOT EXISTS updates_by_author ON class_updates(teacherId,sessionId);
  CREATE INDEX IF NOT EXISTS updates_by_class ON class_updates(classId,sessionId);
  CREATE INDEX IF NOT EXISTS updates_by_student ON class_updates(studentId);
`

// A remark belongs to one student. Checking the child and class in a single
// predicate also prevents exposing a classmate's remark to a linked parent.
function visible(db, user, id = null) {
  const scope =
    user.role === 'teacher'
      ? 'w.teacherId=?'
      : `
    w.published=1 AND EXISTS (
      SELECT 1 FROM users child WHERE child.role='student' AND child.classId=w.classId
        AND (w.studentId IS NULL OR w.studentId=child.id)
        AND ${
          user.role === 'student'
            ? 'child.id=?'
            : 'child.id IN (SELECT studentId FROM parent_students WHERE parentId=?)'
        }
    )
  `
  return db
    .prepare(
      `
    SELECT w.*, t.name AS teacherName, s.name AS studentName FROM class_updates w
    JOIN users t ON t.id=w.teacherId AND t.role='teacher'
    JOIN academic_sessions a ON a.id=w.sessionId AND a.active=1
    JOIN teacher_subjects ts ON ts.teacherId=w.teacherId AND ts.subjectId=w.subjectId
    JOIN subject_classes sc ON sc.subjectId=w.subjectId AND sc.classId=w.classId
    LEFT JOIN users s ON s.id=w.studentId AND s.role='student' AND s.classId=w.classId
    WHERE (w.studentId IS NULL OR s.id IS NOT NULL) AND (${scope}) AND (? IS NULL OR w.id=?)
    ORDER BY w.date DESC, w.rowid DESC
  `,
    )
    .all(user.id, id, id)
    .map((row) => ({ ...row, published: Boolean(row.published) }))
}

export function read(db, user) {
  if (!['student', 'teacher', 'parent'].includes(user?.role)) return {}
  return { updates: visible(db, user) }
}

function paragraph(value, label, length) {
  if (typeof value !== 'string') throw new RequestError(label + ' is required.')
  const text = value.trim().replace(/\r\n?/g, '\n')
  field(text.replaceAll('\n', ' '), label, true, length)
  return text
}

function target(db, teacherId, input) {
  const { type } = input
  if (!['lesson', 'announcement', 'remark'].includes(type)) throw new RequestError('Choose an update type.')
  const subjectId = field(input.subjectId, 'Subject', true)
  const classId = field(input.classId, 'Class', true)
  const pair = db
    .prepare(
      `
    SELECT 1 FROM teacher_subjects ts JOIN subject_classes sc ON sc.subjectId=ts.subjectId
    WHERE ts.teacherId=? AND ts.subjectId=? AND sc.classId=?
  `,
    )
    .get(teacherId, subjectId, classId)
  if (!pair) throw new RequestError('Choose a class that offers one of your subjects.', 403)
  if (type !== 'remark') {
    if (input.studentId != null) throw new RequestError('Only remarks can target one student.')
    return [type, subjectId, classId, null]
  }
  const studentId = field(input.studentId, 'Student', true)
  if (
    !db.prepare("SELECT 1 FROM users WHERE role='student' AND id=? AND classId=?").get(studentId, classId)
  ) {
    throw new RequestError('Choose a student currently enrolled in this class.', 403)
  }
  return [type, subjectId, classId, studentId]
}

const audienceFields = ['sessionId', 'classId', 'subjectId', 'type', 'studentId']
const contentFields = ['title', 'details', 'date', 'published', 'objectives', 'category']

export function edit(db, user, method, collection, id, input) {
  if (user?.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  if (collection !== 'updates' || (id ? !['PATCH', 'DELETE'].includes(method) : method !== 'POST'))
    throw new RequestError('Method not allowed.', 405)
  transaction(db, () => {
    const current = id && visible(db, user, id)[0]
    if (id && !current) throw new RequestError('Update unavailable.', 404)
    if (current && current.revision !== input.revision) {
      throw new RequestError('This update changed. Refresh and try again.', 409)
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM class_updates WHERE id=?').run(id)
      return
    }
    // Never convert a private remark to a class-wide announcement on an edit.
    const allowed = [...contentFields, ...(current ? ['revision'] : audienceFields)]
    if (Object.keys(input).some((key) => !allowed.includes(key)))
      throw new RequestError('Unexpected update fields.')
    const data = { published: false, ...current, ...input }
    const session = schoolSession(db, data.sessionId)
    if (!session.active) throw new RequestError('Choose the active session.', 409)
    const [type, subjectId, classId, studentId] = target(db, user.id, data)
    const date = schoolDate(data.date)
    if (date < session.startDate || date > session.endDate)
      throw new RequestError('Choose a date in the active session.')
    if (typeof data.published !== 'boolean') throw new RequestError('Invalid publication status.')
    const title = field(data.title, 'Title', true)
    const details = paragraph(data.details, 'Details', 3000)
    const category = data.category ?? null
    if (
      type === 'remark'
        ? !['Praise', 'Progress', 'Concern', 'Discipline'].includes(category)
        : category !== null
    )
      throw new RequestError('Choose a valid category for the remark.')
    if (type !== 'lesson' && data.objectives != null)
      throw new RequestError('Only lessons can include objectives.')
    const objectives = type === 'lesson' ? paragraph(data.objectives, 'Learning objectives', 800) : null
    const values = [date, title, details, objectives, category, Number(data.published)]
    if (current) {
      db.prepare(
        `
        UPDATE class_updates SET date=?,title=?,details=?,objectives=?,category=?,published=?,revision=revision+1 WHERE id=?
      `,
      ).run(...values, id)
    } else {
      db.prepare(
        `
        INSERT INTO class_updates (id,teacherId,sessionId,type,subjectId,classId,studentId,date,title,details,objectives,category,published)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      `,
      ).run(nextId(db, 'update'), user.id, session.id, type, subjectId, classId, studentId, ...values)
    }
  })
}
