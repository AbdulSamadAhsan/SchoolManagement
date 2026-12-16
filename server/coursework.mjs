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
  CREATE TABLE IF NOT EXISTS work_deadlines (
    courseworkId TEXT NOT NULL REFERENCES coursework(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
    dueDate TEXT NOT NULL,
    PRIMARY KEY(courseworkId,studentId)
  );
  CREATE TABLE IF NOT EXISTS work_series (
    courseworkId TEXT PRIMARY KEY REFERENCES coursework(id) ON DELETE CASCADE,
    seriesId TEXT NOT NULL,
    publishDate TEXT NOT NULL,
    cadence INTEGER NOT NULL,
    occurrence INTEGER NOT NULL,
    total INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS work_drafts (
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    courseworkId TEXT NOT NULL REFERENCES coursework(id) ON DELETE CASCADE,
    details TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    savedAt TEXT NOT NULL,
    PRIMARY KEY (studentId,courseworkId)
  );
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
  CREATE TABLE IF NOT EXISTS work_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    courseworkId TEXT REFERENCES coursework(id) ON DELETE CASCADE,
    submissionId TEXT REFERENCES submissions(id) ON DELETE CASCADE,
    fileKey TEXT NOT NULL UNIQUE,
    fileName TEXT NOT NULL,
    fileSize INTEGER NOT NULL,
    content BLOB,
    retired INTEGER NOT NULL DEFAULT 0,
    CHECK ((courseworkId IS NULL) <> (submissionId IS NULL))
  );
  CREATE INDEX IF NOT EXISTS work_files_publication ON work_attachments(courseworkId);
  CREATE INDEX IF NOT EXISTS work_files_answer ON work_attachments(submissionId);
  CREATE TABLE IF NOT EXISTS history_attachments (
    historyId INTEGER NOT NULL REFERENCES submission_history(id) ON DELETE CASCADE,
    fileId INTEGER NOT NULL REFERENCES work_attachments(id) ON DELETE CASCADE,
    PRIMARY KEY(historyId,fileId)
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
    SELECT w.*, seriesId,publishDate,cadence,occurrence,total,t.name AS teacherName, EXISTS(
      SELECT 1 FROM submissions s WHERE s.courseworkId=w.id
    ) AS hasSubmissions FROM coursework w
    JOIN academic_sessions a ON a.id=w.sessionId AND a.active=1
    LEFT JOIN work_series ON courseworkId=w.id
    JOIN users t ON t.id=w.teacherId
    JOIN teacher_subjects ts ON ts.teacherId=w.teacherId AND ts.subjectId=w.subjectId
    JOIN subject_classes sc ON sc.subjectId=w.subjectId AND sc.classId=w.classId
    WHERE ${scope} AND (? IS NULL OR w.id=?)
    ${teacher ? '' : "AND (publishDate IS NULL OR publishDate <= date('now'))"}
    ORDER BY w.createdAt DESC, w.rowid DESC
  `,
    )
    .all(user.id, id, id)
}

// The original attachment slot stays readable at the existing file URL.
// Extra files have opaque database IDs. Resolve access through the owning
// publication or submission, including archived submission versions.
function extras(db, id) {
  const fields = "'AUX-'||id AS id,fileName AS name,fileSize AS size"
  if (id.startsWith('HST-'))
    return db
      .prepare(
        `SELECT ${fields} FROM work_attachments
      JOIN history_attachments ON fileId=id WHERE historyId=? ORDER BY fileId`,
      )
      .all(id.slice(4))
  const owner = id.startsWith('ANS-') ? 'submissionId' : 'courseworkId'
  return db
    .prepare(
      `SELECT ${fields} FROM work_attachments WHERE ${owner}=? AND retired=0 ORDER BY work_attachments.id`,
    )
    .all(id)
}

function additional(db, id) {
  const extraFiles = extras(db, id)
  return extraFiles.length ? { extraFiles } : {}
}

// A parent can inspect the child's work, but never receives unfinished drafts.
// Keep this separate from readCoursework, which is also called for linked children.
export function privateDrafts(db, user) {
  if (user.role !== 'student') return []
  const accessible = new Set(visible(db, user).map((item) => item.id))
  return db
    .prepare('SELECT courseworkId,details,revision,savedAt FROM work_drafts WHERE studentId=?')
    .all(user.id)
    .filter((item) => accessible.has(item.courseworkId))
}

export function readCoursework(db, user) {
  const deadlines = db.prepare(`SELECT d.studentId,d.dueDate FROM work_deadlines d
    JOIN users s ON s.id=d.studentId AND s.classId=? AND s.role='student'
    WHERE d.courseworkId=? AND (? IS NULL OR d.studentId=?)`)
  const teacher = user.role === 'teacher'
  return visible(db, user).map(
    ({
      fileKey,
      fileName,
      fileSize,
      hasSubmissions,
      seriesId,
      publishDate,
      cadence,
      occurrence,
      total,
      ...row
    }) => {
      const student = teacher ? null : user.id
      const extensions = deadlines.all(row.classId, row.id, student, student)
      return {
        ...row,
        ...(teacher && hasSubmissions ? { hasSubmissions: true } : {}),
        ...(seriesId
          ? { schedule: { publishDate, cadence, occurrence, total, ...(teacher ? { seriesId } : {}) } }
          : {}),
        ...(extensions.length
          ? teacher
            ? { extensions }
            : { dueDate: extensions[0].dueDate, classDueDate: row.dueDate }
          : {}),
        file: fileKey ? { name: fileName, size: fileSize } : null,
        ...additional(db, row.id),
      }
    },
  )
}

export async function downloadFile(db, user, id, files) {
  if (id.startsWith('AUX-')) {
    const entry = db.prepare('SELECT * FROM work_attachments WHERE id=?').get(id.slice(4))
    if (
      !entry ||
      !(
        entry.courseworkId
          ? visible(db, user, entry.courseworkId)
          : visibleSubmissions(db, user, entry.submissionId)
      ).length
    )
      throw new RequestError('Attachment unavailable.', 404)
    return download(entry, files ? await files.read(entry.fileKey) : entry.content)
  }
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
export function attachment(input) {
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

// A replacement set contains new uploads or references to files already on
// this exact revision. Never accept a storage key or another record's ID.
function planFiles(db, current, input, material = false) {
  const existing = current ? extras(db, current.id) : []
  const legacy = !Object.hasOwn(input, 'files')
  if (legacy && !Object.hasOwn(input, 'file'))
    return { file: current, hasFiles: !!current?.fileKey || !!existing.length }
  if (!legacy && Object.hasOwn(input, 'file')) throw new RequestError('Choose one set of attachments.')
  const items = legacy ? (input.file === null ? [] : [input.file]) : input.files
  if (!Array.isArray(items) || items.length > (material ? 1 : 5))
    throw new RequestError(material ? 'Choose one study material file.' : 'Choose up to five files.')
  let file = null
  const kept = new Set()
  const added = []
  let size = 0
  for (const [index, item] of items.entries()) {
    if (!legacy && item && Object.hasOwn(item, 'id')) {
      if (!index && current?.fileKey && current.id === item.id) {
        file = current
        size += current.fileSize
      } else {
        const old = existing.find((f) => f.id === item.id)
        if (!old || kept.has(old.id)) throw new RequestError('Choose files already attached to this work.')
        kept.add(old.id)
        size += old.size
      }
    } else {
      const upload = attachment(item)
      if (!index) file = upload
      else added.push(upload)
      size += upload.fileSize
    }
    if (size > limit) throw new RequestError('Attachments must total 3 MB or less.')
  }
  const removed = existing.filter((f) => !kept.has(f.id))
  return {
    file,
    hasFiles: !!items.length,
    replacing: file !== current && !!(file || current?.fileKey),
    removed,
    added,
  }
}

function saveExtras(db, files, id, plan) {
  const answer = id.startsWith('ANS-')
  for (const file of plan.removed ?? []) {
    // Submission files still belong to the archived answer.
    if (answer) db.prepare('UPDATE work_attachments SET retired=1 WHERE id=?').run(file.id.slice(4))
    else {
      const old = db
        .prepare('DELETE FROM work_attachments WHERE id=? RETURNING fileKey')
        .get(file.id.slice(4))
      files?.replace(old.fileKey, null)
    }
  }
  for (const file of plan.added ?? []) {
    db.prepare(
      `INSERT INTO work_attachments(courseworkId,submissionId,fileKey,fileName,fileSize,content)
      VALUES (?,?,?,?,?,?)`,
    ).run(
      answer ? null : id,
      answer ? id : null,
      file.fileKey,
      file.fileName,
      file.fileSize,
      files ? null : file.bytes,
    )
    files?.replace(null, file)
  }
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

function setDeadline(db, current, input) {
  if (
    !current ||
    current.type === 'material' ||
    Object.keys(input).some((k) => !['revision', 'action', 'studentId', 'dueDate'].includes(k))
  )
    throw new RequestError('Select a homework task or assignment.')
  const studentId = field(input.studentId, 'Student', true)
  if (
    !db
      .prepare("SELECT 1 FROM users WHERE id=? AND role='student' AND classId=?")
      .get(studentId, current.classId)
  )
    throw new RequestError('Choose a student enrolled in this class.', 403)
  if (input.dueDate === null)
    db.prepare('DELETE FROM work_deadlines WHERE courseworkId=? AND studentId=?').run(current.id, studentId)
  else {
    const date = schoolDate(input.dueDate, 'Extended due date')
    if (date <= current.dueDate || date > schoolSession(db, current.sessionId).endDate)
      throw new RequestError('Choose a later deadline within this session.')
    db.prepare('INSERT OR REPLACE INTO work_deadlines VALUES(?,?,?,?)').run(
      current.id,
      studentId,
      current.sessionId,
      date,
    )
  }
  db.prepare('UPDATE coursework SET revision=revision+1 WHERE id=?').run(current.id)
}

// Materialize dates in the same transaction, publish from the live calendar
// on each read. This works without a scheduler or daily background process.
function repeat(db, user, id, values, schedule) {
  const [sessionId, subjectId, classId, type, title, details, dueDate] = values
  const { cadence, total } = schedule || {}
  if (
    type !== 'homework' ||
    ![1, 7, 14].includes(cadence) ||
    !Number.isInteger(total) ||
    total < 2 ||
    total > 52
  )
    throw new RequestError('Repeat homework daily, weekly or fortnightly for 2 to 52 occurrences.')
  const plusDays = (days) => new Date(Date.parse(dueDate) + 86400000 * days).toISOString().slice(0, 10)
  const last = plusDays((total - 1) * cadence)
  if (last < dueDate || last > schoolSession(db, sessionId).endDate)
    throw new RequestError('All homework dates must fit within this session.')
  const seriesId = randomUUID()
  const today = new Date().toISOString().slice(0, 10)
  const add =
    db.prepare(`INSERT INTO coursework(id,teacherId,sessionId,subjectId,classId,type,title,details,dueDate,createdAt)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
  const track = db.prepare('INSERT INTO work_series VALUES(?,?,?,?,?,?)')
  for (let i = 0; i < total; i++) {
    const publishDate = i ? plusDays((i - 1) * cadence + 1) : today
    if (i) {
      id = nextId(db, 'coursework')
      add.run(
        id,
        user.id,
        sessionId,
        subjectId,
        classId,
        type,
        title,
        details,
        plusDays(i * cadence),
        publishDate + 'T00:00:00.000Z',
      )
    }
    track.run(id, seriesId, publishDate, cadence, i + 1, total)
  }
}

function removePost(db, current, files) {
  if (files)
    for (const { fileKey } of db
      .prepare('SELECT fileKey FROM work_attachments WHERE courseworkId=?')
      .iterate(current.id))
      files.replace(fileKey, null)
  db.prepare('DELETE FROM coursework WHERE id=?').run(current.id)
  if (current.fileKey) files?.replace(current.fileKey, null)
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
    if (method === 'DELETE') return removePost(db, current, files)
    if (input.action === 'deadline') return setDeadline(db, current, input)
    if (input.action === 'stopSeries' && current?.seriesId) {
      const future = visible(db, user).filter(
        (w) => w.seriesId === current.seriesId && w.publishDate > new Date().toISOString().slice(0, 10),
      )
      if (!future.length || future.some((w) => w.hasSubmissions))
        throw new RequestError('No remaining scheduled posts to cancel.', 409)
      for (const item of future) removePost(db, item, files)
      return
    }
    const allowed = [
      'type',
      'sessionId',
      'subjectId',
      'classId',
      'title',
      'details',
      'dueDate',
      'file',
      'files',
    ]
    if (current) allowed.push('revision')
    else allowed.push('schedule')
    if (Object.keys(input).some((k) => !allowed.includes(k)))
      throw new RequestError('Unexpected publication fields.')
    const values = validate(db, user, { ...current, ...input })
    const plan = planFiles(db, current, input, values[3] === 'material')
    const { file, replacing } = plan
    if (input.schedule !== undefined && plan.hasFiles)
      throw new RequestError('Attach files to individual occurrences after publishing the schedule.')
    if (!values[5] && !plan.hasFiles) throw new RequestError('Add instructions or a file.')
    values.push(file?.fileKey ?? null, file?.fileName ?? null, file?.fileSize ?? null)
    if (current) {
      const reassigned =
        values[1] !== current.subjectId || values[2] !== current.classId || values[3] !== current.type
      if (current.seriesId && (reassigned || (current.occurrence > 1 && values[6] < current.publishDate)))
        throw new RequestError(
          'Keep the scheduled class and subject, with a deadline on or after publication.',
        )
      if (reassigned) {
        db.prepare('DELETE FROM work_deadlines WHERE courseworkId=?').run(id)
        db.prepare('DELETE FROM work_drafts WHERE courseworkId=?').run(id)
      } else {
        db.prepare('DELETE FROM work_deadlines WHERE courseworkId=? AND dueDate<=?').run(id, values[6])
      }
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
    if (input.schedule !== undefined) repeat(db, user, id, values, input.schedule)
    if (replacing) saveFile(db, files, 'local_attachments', id, current?.fileKey, file)
    saveExtras(db, files, id, plan)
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
    SELECT s.*,u.name AS studentName,coalesce(d.dueDate,w.dueDate) AS dueDate,g.score,g.comment,g.reviewedAt,gr.assessment FROM submissions s
    LEFT JOIN submission_feedback g ON g.submissionId=s.id
    LEFT JOIN graded_rubrics gr ON gr.submissionId=s.id
    JOIN coursework w ON w.id=s.courseworkId
    LEFT JOIN work_deadlines d ON d.courseworkId=w.id AND d.studentId=s.studentId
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
  const result = db
    .prepare(
      `INSERT INTO submission_history
    (submissionId,revision,action,changedAt,submittedAt,details,fileKey,fileName,fileSize,feedback)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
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
  if (answer)
    db.prepare(
      `INSERT INTO history_attachments (historyId,fileId)
    SELECT ?,id FROM work_attachments WHERE submissionId=? AND retired=0`,
    ).run(result.lastInsertRowid, entry.id)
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
        ...additional(db, event.id),
        ...(feedback ? { feedback: JSON.parse(feedback) } : {}),
      })),
      late: row.submittedAt.slice(0, 10) > dueDate,
      file: fileKey ? { name: fileName, size: fileSize } : null,
      ...additional(db, row.id),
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
    const saving = input.action === 'save'
    const allowed = [
      'details',
      'draftRevision',
      ...(saving ? ['action'] : ['file', 'files']),
      id ? 'revision' : 'courseworkId',
    ]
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
    const draft = db
      .prepare('SELECT revision FROM work_drafts WHERE courseworkId=? AND studentId=?')
      .get(courseworkId, user.id)
    if ((input.draftRevision ?? 0) !== (draft?.revision ?? 0))
      throw new RequestError('Your draft has changed. Refresh to continue.', 409)
    const details = plainText(input.details ?? '')
    if (saving) {
      db.prepare(
        `INSERT INTO work_drafts(courseworkId,studentId,details,savedAt) VALUES(?,?,?,?)
        ON CONFLICT(courseworkId,studentId) DO UPDATE SET details=excluded.details,savedAt=excluded.savedAt,revision=revision+1`,
      ).run(courseworkId, user.id, input.details ?? '', new Date().toISOString())
      return
    }
    db.prepare('DELETE FROM work_drafts WHERE courseworkId=? AND studentId=?').run(courseworkId, user.id)
    const plan = planFiles(db, current, input)
    const { file, replacing } = plan
    if (!details && !plan.hasFiles) throw new RequestError('Enter an answer or attach a file.')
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
    if (replacing) saveFile(db, files, 'local_submission_files', id, null, file)
    saveExtras(db, files, id, plan)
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
