import { assess } from './studio.mjs'
import { randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { schoolDate, schoolSession } from './academics.mjs'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS coursework (
    id TEXT PRIMARY KEY,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    classId TEXT NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK(type IN ('homework','assignment','material')),
    title TEXT NOT NULL,
    details TEXT NOT NULL,
    dueDate TEXT,
    createdAt TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    fileKey TEXT,
    fileName TEXT,
    fileSize INTEGER
  );
  CREATE INDEX IF NOT EXISTS coursework_by_class ON coursework(sessionId,classId);
  CREATE INDEX IF NOT EXISTS coursework_by_teacher ON coursework(sessionId,teacherId);
  CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    courseworkId TEXT NOT NULL REFERENCES coursework(id) ON DELETE RESTRICT,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    details TEXT NOT NULL,
    submittedAt TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    fileKey TEXT,
    fileName TEXT,
    fileSize INTEGER,
    UNIQUE(courseworkId,studentId)
  );
  CREATE INDEX IF NOT EXISTS submissions_by_student ON submissions(studentId);
  CREATE TABLE IF NOT EXISTS submission_feedback (
    submissionId TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
    score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
    comment TEXT NOT NULL,
    reviewedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS local_submission_files (
    id TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
    content BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS submission_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    submissionId TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('revised','reopened','regraded')),
    changedAt TEXT NOT NULL,
    submittedAt TEXT NOT NULL,
    details TEXT,
    fileKey TEXT,
    fileName TEXT,
    fileSize INTEGER,
    feedback TEXT,
    UNIQUE(submissionId, revision)
  );
  CREATE TABLE IF NOT EXISTS local_submission_archive (
    fileKey TEXT PRIMARY KEY,
    submissionId TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    content BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS local_attachments (
    id TEXT PRIMARY KEY REFERENCES coursework(id) ON DELETE CASCADE,
    content BLOB NOT NULL
  );
`

// Scope list and download identically. A file ID is never sufficient for access.
function visible(db, user, id = null) {
  const teacher = user.role === 'teacher'
  if (!teacher && user.role !== 'student') return []
  const scope = teacher
    ? 'w.teacherId = ?'
    : "w.classId = (SELECT classId FROM users WHERE id = ? AND role = 'student')"
  return db
    .prepare(
      `
    SELECT w.*, t.name AS teacherName, EXISTS(
      SELECT 1 FROM submissions s WHERE s.courseworkId=w.id
    ) AS hasSubmissions FROM coursework w
    JOIN academic_sessions a ON a.id=w.sessionId AND a.active=1
    JOIN users t ON t.id=w.teacherId
    JOIN teacher_subjects ts ON ts.teacherId=w.teacherId AND ts.subjectId=w.subjectId
    JOIN subject_classes sc ON sc.subjectId=w.subjectId AND sc.classId=w.classId
    WHERE ${scope} AND (? IS NULL OR w.id=?)
    ORDER BY w.createdAt DESC, w.rowid DESC
  `,
    )
    .all(user.id, id, id)
}

export function readCoursework(db, user) {
  return visible(db, user).map(({ fileKey, fileName, fileSize, hasSubmissions, ...row }) => ({
    ...row,
    ...(user.role === 'teacher' && hasSubmissions ? { hasSubmissions: true } : {}),
    file: fileKey ? { name: fileName, size: fileSize } : null,
  }))
}

export async function downloadFile(db, user, id, files) {
  if (id.startsWith('HST-')) {
    const past = db
      .prepare('SELECT submissionId,fileKey,fileName,fileSize FROM submission_history WHERE id=?')
      .get(id.slice(4))
    if (!past?.fileKey || !visibleSubmissions(db, user, past.submissionId).length)
      throw new RequestError('Attachment unavailable.', 404)
    // A text-only edit can keep the same attachment across several versions.
    const bytes = files
      ? await files.read(past.fileKey)
      : db
          .prepare(
            `SELECT content FROM local_submission_archive WHERE fileKey=?
          UNION ALL SELECT f.content FROM local_submission_files f JOIN submissions s ON s.id=f.id
            WHERE s.id=? AND s.fileKey=?`,
          )
          .get(past.fileKey, past.submissionId, past.fileKey)?.content
    return download(past, bytes)
  }
  const answer = id.startsWith('ANS-')
  const [entry] = answer ? visibleSubmissions(db, user, id) : visible(db, user, id)
  const table = answer ? 'local_submission_files' : 'local_attachments'
  if (!entry?.fileKey) throw new RequestError('Attachment unavailable.', 404)
  const bytes = files
    ? await files.read(entry.fileKey)
    : db.prepare('SELECT content FROM ' + table + ' WHERE id=?').get(id)?.content
  return download(entry, bytes)
}

function download(entry, bytes) {
  if (!bytes || bytes.length !== entry.fileSize) throw new RequestError('Attachment unavailable.', 404)
  return { name: entry.fileName, data: Buffer.from(bytes).toString('base64') }
}

const limit = 3 * 1024 * 1024
function attachment(input) {
  const name = field(input?.name, 'File name', true, 180)
  if (
    /[/\\\u202a-\u202e\u2066-\u2069]/u.test(name) ||
    !/^.+\.(pdf|png|jpe?g|docx|xlsx|pptx|csv|txt)$/i.test(name)
  )
    throw new RequestError('Choose a supported document or image with a valid file name.')
  if (typeof input.data !== 'string' || !input.data.length || input.data.length > (limit * 4) / 3)
    throw new RequestError('Choose a nonempty file up to 3 MB.')
  const bytes = Buffer.from(input.data, 'base64')
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== input.data)
    throw new RequestError('Invalid attachment data.')
  const ext = name.split('.').pop().toLowerCase()
  const valid = (() => {
    switch (ext) {
      case 'pdf':
        return bytes.subarray(0, 5).toString() === '%PDF-'
      case 'jpg':
      case 'jpeg':
        return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
      case 'png':
        return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      case 'txt':
      case 'csv':
        return isUtf8(bytes) && !bytes.includes(0)
      default:
        return bytes.subarray(0, 4).toString('hex') === '504b0304'
    }
  })()
  if (!valid)
    throw new RequestError('The file content does not match its extension. Use UTF-8 for text files.')
  return { fileKey: randomUUID(), fileName: name, fileSize: bytes.length, bytes }
}

function validate(db, user, input) {
  const session = schoolSession(db, input.sessionId)
  if (!session.active) throw new RequestError('Only the active academic session can be updated.', 409)
  const classId = field(input.classId, 'Class', true)
  const subjectId = field(input.subjectId, 'Subject', true)
  const allowed = db
    .prepare(
      `
    SELECT 1 FROM teacher_subjects ts JOIN subject_classes sc ON ts.subjectId=sc.subjectId
    WHERE ts.teacherId=? AND ts.subjectId=? AND sc.classId=?
  `,
    )
    .get(user.id, subjectId, classId)
  if (!allowed) throw new RequestError('Choose one of your subjects and a class that offers it.', 403)
  const { type } = input
  if (!['homework', 'assignment', 'material'].includes(type)) throw new RequestError('Choose a valid type.')
  const title = field(input.title, 'Title', true, 120)
  const details = plainText(input.details ?? '')
  const dueDate = type === 'material' ? null : schoolDate(input.dueDate, 'Due date')
  if (dueDate && (dueDate < session.startDate || dueDate > session.endDate))
    throw new RequestError('Choose a due date within the active session.')
  return [session.id, subjectId, classId, type, title, details, dueDate]
}

export function editCoursework(db, user, method, id, input, files) {
  if (user.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  return transaction(db, () => {
    const current = id && visible(db, user, id)[0]
    if (id && !current) throw new RequestError('This publication is unavailable.', 404)
    if (current && current.revision !== input.revision)
      throw new RequestError('This publication changed. Refresh and try again.', 409)
    if (current?.hasSubmissions) {
      if (
        method === 'DELETE' ||
        ['classId', 'subjectId', 'type'].some((k) => Object.hasOwn(input, k) && current[k] !== input[k])
      ) {
        throw new RequestError(
          'Submitted work must remain with the original assignment, subject and class.',
          409,
        )
      }
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM coursework WHERE id=?').run(id)
      if (current.fileKey) files?.replace(current.fileKey, null)
      return
    }
    const allowed = ['type', 'sessionId', 'subjectId', 'classId', 'title', 'details', 'dueDate', 'file']
    if (current) allowed.push('revision')
    if (Object.keys(input).some((k) => !allowed.includes(k)))
      throw new RequestError('Unexpected publication fields.')
    const values = validate(db, user, { ...current, ...input })
    const replacing = Object.hasOwn(input, 'file')
    const upload = replacing && input.file !== null ? attachment(input.file) : null
    const file = replacing ? upload : current
    if (!values[5] && !file?.fileKey) throw new RequestError('Add instructions or a file.')
    values.push(file?.fileKey ?? null, file?.fileName ?? null, file?.fileSize ?? null)
    if (current) {
      db.prepare(
        `
        UPDATE coursework SET sessionId=?,subjectId=?,classId=?,type=?,title=?,details=?,dueDate=?,
          fileKey=?,fileName=?,fileSize=?,revision=revision+1 WHERE id=?
      `,
      ).run(...values, id)
    } else {
      id = nextId(db, 'coursework')
      db.prepare(
        `
        INSERT INTO coursework (sessionId,subjectId,classId,type,title,details,dueDate,fileKey,fileName,fileSize,id,teacherId,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      `,
      ).run(...values, id, user.id, new Date().toISOString())
    }
    if (replacing) saveFile(db, files, 'local_attachments', id, current?.fileKey, upload)
  })
}

function plainText(details) {
  if (
    typeof details !== 'string' ||
    details.length > 5000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(details)
  )
    throw new RequestError('Enter up to 5,000 characters of plain text.')
  return details.trim()
}

function visibleSubmissions(db, user, id = null) {
  if (!['teacher', 'student'].includes(user.role)) return []
  return db
    .prepare(
      `
    SELECT s.*,u.name AS studentName,w.dueDate,g.score,g.comment,g.reviewedAt,gr.assessment FROM submissions s
    LEFT JOIN submission_feedback g ON g.submissionId=s.id
    LEFT JOIN graded_rubrics gr ON gr.submissionId=s.id
    JOIN coursework w ON w.id=s.courseworkId
    JOIN users u ON u.id=s.studentId AND u.classId=w.classId
    JOIN academic_sessions a ON a.id=w.sessionId AND a.active=1
    JOIN teacher_subjects ts ON ts.teacherId=w.teacherId AND ts.subjectId=w.subjectId
    JOIN subject_classes sc ON sc.subjectId=w.subjectId AND sc.classId=w.classId
    WHERE ${user.role === 'teacher' ? 'w.teacherId' : 's.studentId'}=? AND (? IS NULL OR s.id=?)
    ORDER BY s.submittedAt DESC
  `,
    )
    .all(user.id, id, id)
}

function feedbackOf({ score, comment, reviewedAt, assessment }) {
  return { score, comment, reviewedAt, ...(assessment ? { rubric: JSON.parse(assessment) } : {}) }
}

// Archive each superseded answer or review within the transaction that
// replaces it. The current row remains authoritative for grades and reports.
function archive(db, entry, action, changedAt) {
  const answer = action === 'revised'
  db.prepare(
    `INSERT INTO submission_history
    (submissionId,revision,action,changedAt,submittedAt,details,fileKey,fileName,fileSize,feedback)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    entry.id,
    entry.revision,
    action,
    changedAt,
    entry.submittedAt,
    answer ? entry.details : null,
    answer ? entry.fileKey : null,
    answer ? entry.fileName : null,
    answer ? entry.fileSize : null,
    answer ? null : JSON.stringify(feedbackOf(entry)),
  )
}

export function readSubmissions(db, user) {
  const history =
    db.prepare(`SELECT 'HST-'||id AS id,action,changedAt,submittedAt,details,fileName,fileSize,feedback
    FROM submission_history WHERE submissionId=? ORDER BY revision DESC`)
  return visibleSubmissions(db, user).map(
    ({ fileKey, fileName, fileSize, dueDate, score, comment, reviewedAt, assessment, ...row }) => ({
      ...row,
      ...(reviewedAt ? { feedback: feedbackOf({ score, comment, reviewedAt, assessment }) } : {}),
      history: history.all(row.id).map(({ fileName, fileSize, feedback, ...event }) => ({
        ...event,
        file: fileName ? { name: fileName, size: fileSize } : null,
        ...(feedback ? { feedback: JSON.parse(feedback) } : {}),
      })),
      late: row.submittedAt.slice(0, 10) > dueDate,
      file: fileKey ? { name: fileName, size: fileSize } : null,
    }),
  )
}

function saveFile(db, files, table, id, previous, upload) {
  if (files) files.replace(previous, upload)
  else {
    db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(id)
    if (upload) db.prepare('INSERT INTO ' + table + ' VALUES (?,?)').run(id, upload.bytes)
  }
}

export function editSubmission(db, user, method, id, input, files) {
  if (user.role !== 'student') throw new RequestError('Student access required.', 403)
  if (method !== 'POST' && method !== 'PATCH') throw new RequestError('Method not allowed.', 405)
  return transaction(db, () => {
    const allowed = ['details', 'file', id ? 'revision' : 'courseworkId']
    if (Object.keys(input).some((k) => !allowed.includes(k)))
      throw new RequestError('Unexpected submission fields.')
    const current = id && visibleSubmissions(db, user, id)[0]
    if (id && !current) throw new RequestError('Submission unavailable.', 404)
    if (current && current.revision !== input.revision)
      throw new RequestError('Your submission changed. Refresh and try again.', 409)
    if (current?.reviewedAt)
      throw new RequestError('This submission has been graded. Ask your teacher to reopen it.', 409)
    const courseworkId = current?.courseworkId ?? field(input.courseworkId, 'Homework or assignment', true)
    const item = visible(db, user, courseworkId)[0]
    if (!item) throw new RequestError('Homework or assignment unavailable.', 404)
    if (item.type === 'material') throw new RequestError('Only homework and assignments accept submissions.')
    if (
      !id &&
      db.prepare('SELECT 1 FROM submissions WHERE courseworkId=? AND studentId=?').get(courseworkId, user.id)
    ) {
      throw new RequestError('Already submitted. Edit your submission to update it.', 409)
    }
    const details = plainText(input.details ?? '')
    const replacing = Object.hasOwn(input, 'file')
    const upload = replacing && input.file !== null ? attachment(input.file) : null
    const file = replacing ? upload : current
    if (!details && !file?.fileKey) throw new RequestError('Enter an answer or attach a file.')
    const submittedAt = new Date().toISOString()
    const values = [
      details,
      submittedAt,
      file?.fileKey ?? null,
      file?.fileName ?? null,
      file?.fileSize ?? null,
    ]
    if (id) {
      archive(db, current, 'revised', submittedAt)
      if (replacing && current.fileKey && !files)
        db.prepare(
          `INSERT INTO local_submission_archive (fileKey,submissionId,content)
          SELECT ?,id,content FROM local_submission_files WHERE id=?`,
        ).run(current.fileKey, id)
      db.prepare(
        'UPDATE submissions SET details=?,submittedAt=?,fileKey=?,fileName=?,fileSize=?,revision=revision+1 WHERE id=?',
      ).run(...values, id)
    } else {
      id = nextId(db, 'submission')
      db.prepare(
        'INSERT INTO submissions(details,submittedAt,fileKey,fileName,fileSize,id,courseworkId,studentId) VALUES(?,?,?,?,?,?,?,?)',
      ).run(...values, id, courseworkId, user.id)
    }
    // Historical versions still reference the previous private blob.
    if (replacing) saveFile(db, files, 'local_submission_files', id, null, upload)
  })
}

export function editFeedback(db, user, method, id, input) {
  if (user.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  if (!id || !['PATCH', 'DELETE'].includes(method)) throw new RequestError('Method not allowed.', 405)
  transaction(db, () => {
    const [entry] = visibleSubmissions(db, user, id)
    if (!entry) throw new RequestError('Submission unavailable.', 404)
    if (entry.revision !== input.revision)
      throw new RequestError('This submission changed. Reload it before grading.', 409)
    const changedAt = new Date().toISOString()
    if (method === 'DELETE') {
      if (!entry.reviewedAt) throw new RequestError('The work has no grade to remove.', 409)
      archive(db, entry, 'reopened', changedAt)
      db.prepare('DELETE FROM submission_feedback WHERE submissionId=?').run(id)
    } else {
      if (!Number.isInteger(input.score) || input.score < 0 || input.score > 100)
        throw new RequestError('Enter a whole number from 0 to 100.')
      const rubric = input.rubric
        ? assess(db, user, input.rubric, entry.assessment && JSON.parse(entry.assessment))
        : null
      if (rubric && rubric.scores.reduce((sum, n) => sum + n, 0) !== input.score)
        throw new RequestError('The score must match the rubric total.')
      const comment = plainText(input.comment ?? '')
      if (comment.length > 1000) throw new RequestError('Use up to 1,000 characters for feedback.')
      if (entry.reviewedAt) archive(db, entry, 'regraded', changedAt)
      db.prepare('INSERT OR REPLACE INTO submission_feedback VALUES(?,?,?,?)').run(
        id,
        input.score,
        comment,
        changedAt,
      )
      if (rubric) db.prepare('INSERT INTO graded_rubrics VALUES (?,?)').run(id, JSON.stringify(rubric))
    }
    db.prepare('UPDATE submissions SET revision=revision+1 WHERE id=?').run(id)
  })
}
export function downloadChildFile(db, user, studentId, id, files) {
  if (
    user.role !== 'parent' ||
    !db.prepare('SELECT 1 FROM parent_students WHERE parentId=? AND studentId=?').get(user.id, studentId)
  )
    throw new RequestError('Select a linked child.', 403)
  return downloadFile(db, { role: 'student', id: studentId }, id, files)
}
