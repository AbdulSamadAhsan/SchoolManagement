import { RequestError } from './validation.mjs'

// A teacher reaches the class through a subject. Re-evaluate the relationship
// on every read and write, including requests for old messages and meetings.
export const teaching = `
  FROM users student
  JOIN classes c ON c.id=student.classId
  JOIN subject_classes sc ON sc.classId=c.id
  JOIN teacher_subjects ts ON ts.subjectId=sc.subjectId
  JOIN users teacher ON teacher.id=ts.teacherId AND teacher.role='teacher' AND teacher.password IS NOT NULL
`
export const families = `
  SELECT DISTINCT teacher.id AS teacherId, student.id AS studentId, parent.id AS parentId
  ${teaching}
  JOIN parent_students ps ON ps.studentId=student.id
  JOIN users parent ON parent.id=ps.parentId AND parent.role='parent' AND parent.password IS NOT NULL
  WHERE student.role='student'
`
export const activeMeetings = `
  FROM parent_meetings m JOIN (${families}) a USING(teacherId,studentId,parentId)
`

// Stored UTC intervals are half-open. A booking can start when another ends.
// Pending requests only restrict duplicate requests and offers. They do not
// reserve the teacher's time, nor do proposed changes to scheduled meetings.
export function meetingConflict(
  db,
  { teacherId, parentId = null, studentId = null, startsAt, endsAt, id = '' },
  includePending = false,
) {
  return db
    .prepare(
      `SELECT m.startsAt,m.endsAt ${activeMeetings}
      WHERE m.id<>:id AND m.startsAt<:endsAt AND m.endsAt>:startsAt
      AND ((m.status='Scheduled' AND (m.teacherId=:teacherId OR m.parentId=:parentId OR m.studentId=:studentId))
        OR (:pending AND m.status='Pending' AND m.teacherId=:teacherId
          AND (:parentId IS NULL OR (m.parentId=:parentId AND m.studentId=:studentId))))
      ORDER BY m.startsAt LIMIT 1`,
    )
    .get({ id, startsAt, endsAt, teacherId, parentId, studentId, pending: Number(includePending) })
}

export function lessonConflict(db, { teacherId, startsAt, endsAt }, sessionId = null, lessonId = '') {
  return db
    .prepare(
      `SELECT startsAt,endsAt FROM live_lessons WHERE teacherId=:teacherId AND startsAt<:endsAt AND endsAt>:startsAt
      AND (:sessionId IS NULL OR sessionId=:sessionId) AND id<>:lessonId ORDER BY startsAt LIMIT 1`,
    )
    .get({ teacherId, startsAt, endsAt, sessionId, lessonId })
}

// The browser's zone only affects the error text. Keep names, topics and links private.
export function bookingError(message, { startsAt, endsAt }, timeZone) {
  const options = { dateStyle: 'medium', timeStyle: 'short' }
  let format
  try {
    format = new Intl.DateTimeFormat('en-GB', {
      ...options,
      timeZone: typeof timeZone === 'string' ? timeZone : 'UTC',
    })
  } catch {
    format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' })
  }
  const range = format.formatRange(new Date(startsAt), new Date(endsAt))
  return new RequestError(
    `${message} on ${range} ${format.resolvedOptions().timeZone}. Choose another time.`,
    409,
  )
}
