import { verifyOffline } from './teacher-sync.mjs'
import { attachment } from './coursework.mjs'
import { delegation } from './control.mjs'
import { updateResults, validMarks } from './exams.mjs'
import { transaction } from './sqlite.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS exam_releases (
    examId TEXT PRIMARY KEY REFERENCES exams(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('draft','submitted','approved','published')),
    revision INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
    updatedBy TEXT NOT NULL, updatedAt TEXT NOT NULL, publishedAt TEXT
  );
  CREATE TABLE IF NOT EXISTS exam_drafts (
    examId TEXT NOT NULL REFERENCES exam_releases(examId) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    marks REAL CHECK(marks IS NULL OR marks>=0),
    PRIMARY KEY (examId,studentId)
  );
  CREATE TABLE IF NOT EXISTS exam_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT, examId TEXT NOT NULL REFERENCES exams(id) ON DELETE RESTRICT,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    requestedBy TEXT NOT NULL, requesterName TEXT NOT NULL, requestedAt TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('recheck','appeal','review')),
    reason TEXT NOT NULL, originalMarks REAL NOT NULL,
    reply TEXT, repliedBy TEXT, repliedAt TEXT,
    decision TEXT CHECK(decision IN ('confirmed','corrected','declined')),
    response TEXT, resolvedBy TEXT, resolvedAt TEXT, finalMarks REAL,
    revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS exam_evidence (
    requestId INTEGER PRIMARY KEY REFERENCES exam_reviews(id) ON DELETE CASCADE,
    fileKey TEXT NOT NULL UNIQUE,
    fileName TEXT NOT NULL,
    fileSize INTEGER NOT NULL,
    content BLOB
  );
  CREATE UNIQUE INDEX IF NOT EXISTS exam_reviews_pending
    ON exam_reviews(examId, studentId, requestedBy, kind) WHERE decision IS NULL;
  CREATE TABLE IF NOT EXISTS exam_accommodations (
    examId TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 0 AND 480),
    instructions TEXT NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY (examId,studentId)
  );
`

function controller(db, user) {
  if (user.role !== 'admin') return false
  const delegated = delegation(db, user)
  return !delegated || (!delegated.scope && delegated.allowed.includes('assessment'))
}

const assigned = `a.active=1 AND EXISTS (
  SELECT 1 FROM teacher_subjects t WHERE t.subjectId=e.subjectId AND t.teacherId=?
)`

// Match updateResults eligibility. A controller may correct a former
// student's published result, but cannot issue a new one after a transfer.
function transferredDrafts(db, examId = null) {
  return db
    .prepare(
      `SELECT d.examId,d.studentId,u.name FROM exam_drafts d
    JOIN exams e ON e.id=d.examId JOIN users u ON u.id=d.studentId
    LEFT JOIN exam_results r ON r.examId=d.examId AND r.studentId=d.studentId
    WHERE (? IS NULL OR d.examId=?) AND u.classId IS NOT e.classId AND r.studentId IS NULL
    ORDER BY d.studentId`,
    )
    .all(examId, examId)
}

export function read(db, user) {
  const manager = controller(db, user)
  const teacher = user.role === 'teacher'
  const family = ['student', 'parent'].includes(user.role)
  if (!manager && !teacher && !family) return {}

  // Keep the marks used by reports, rankings and notifications in exam_results.
  // Neither unpublished values nor the reviewer's notes belong in family state.
  const visibility = manager
    ? '1'
    : teacher
      ? assigned + ' AND u.classId=e.classId'
      : user.role === 'student'
        ? 'u.id=?'
        : 'EXISTS (SELECT 1 FROM parent_students p WHERE p.parentId=? AND p.studentId=u.id)'
  const args = manager ? [] : [user.id]
  const access = `JOIN exams e ON e.id=x.examId JOIN academic_sessions a ON a.id=e.sessionId
    JOIN subjects s ON s.id=e.subjectId JOIN users u ON u.id=x.studentId AND u.role='student'`
  const labels = `e.name AS examName, e.date, e.time, e.totalMarks, s.name AS subjectName,
    a.name AS sessionName, u.name AS studentName`
  const accommodations = db
    .prepare(
      `SELECT x.*, ${labels} FROM exam_accommodations x
    ${access} WHERE ${visibility} ${family ? 'AND u.classId=e.classId' : ''}
    ORDER BY e.date,e.time,u.name`,
    )
    .all(...args)
  const requests = db
    .prepare(
      `SELECT x.*, ${labels}, r.marks AS currentMarks FROM exam_reviews x
    ${access} LEFT JOIN exam_results r ON r.examId=e.id AND r.studentId=u.id
    WHERE ${visibility} ${family ? 'AND x.requestedBy=?' : ''}
    ORDER BY x.decision IS NOT NULL, x.id DESC`,
    )
    .all(...args, ...(family ? [user.id] : []))
  const evidence = db.prepare(
    "SELECT 'EVD-'||requestId AS id,fileName AS name,fileSize AS size FROM exam_evidence WHERE requestId=?",
  )
  for (const request of requests) {
    const file = evidence.get(request.id)
    if (file) request.evidence = file
  }
  if (family) {
    const results = db
      .prepare(
        `SELECT x.*, ${labels} FROM exam_results x
      ${access} WHERE ${visibility} ORDER BY e.date DESC,e.time DESC,u.name`,
      )
      .all(...args)
    return { assessment: { accommodations, requests, results } }
  }
  const releases = db
    .prepare(
      `SELECT x.* FROM exam_releases x JOIN exams e ON e.id=x.examId
    JOIN academic_sessions a ON a.id=e.sessionId WHERE ${manager ? '1' : assigned}`,
    )
    .all(...args)
  const drafts = new Map()
  for (const release of releases) {
    release.results = []
    drafts.set(release.examId, release)
  }
  for (const { examId, ...result } of db
    .prepare(
      `SELECT x.* FROM exam_drafts x ${access}
      WHERE ${visibility} ORDER BY u.name`,
    )
    .iterate(...args)) {
    drafts.get(examId).results.push(result)
  }
  if (manager) {
    for (const { examId, studentId } of transferredDrafts(db)) {
      const release = drafts.get(examId)
      release.transferIds ??= []
      release.transferIds.push(studentId)
    }
  }
  return { assessment: { accommodations, requests, releases } }
}

function deny() {
  throw new RequestError('This exam action is unavailable to your account.', 403)
}
function conflict(message = 'This record changed. Refresh to review the latest version.') {
  throw new RequestError(message, 409)
}
function checkRevision(row, input) {
  if ((row?.revision ?? 0) !== input.revision) conflict()
}
function only(input, ...fields) {
  if (Object.keys(input).some((key) => !['action', 'examId', ...fields].includes(key)))
    throw new RequestError('Unexpected assessment fields.')
}
function note(text, label) {
  return field(typeof text === 'string' ? text.replace(/\r?\n/g, ' ') : text, label, true, 1000)
}

function mark(db, examId, studentId) {
  return (
    db.prepare('SELECT marks FROM exam_results WHERE examId=? AND studentId=?').get(examId, studentId)
      ?.marks ?? null
  )
}

export async function downloadEvidence(db, user, id, files) {
  // Re-evaluate the request's present visibility on every download. Parents
  // can access only their own requests for children still linked to them.
  const request = read(db, user).assessment?.requests.find((row) => row.evidence?.id === id)
  if (!request) throw new RequestError('Evidence unavailable.', 404)
  const file = db.prepare('SELECT * FROM exam_evidence WHERE requestId=?').get(request.id)
  const bytes = files ? await files.read(file.fileKey) : file.content
  if (!bytes || bytes.length !== file.fileSize) throw new RequestError('Evidence unavailable.', 404)
  return { name: file.fileName, data: Buffer.from(bytes).toString('base64') }
}

function requestReview(db, user, exam, input, now, files) {
  only(input, 'studentId', 'kind', 'reason', 'previous', 'evidence')
  const studentId = field(input.studentId, 'Student', true)
  const { kind } = input
  if (user.role === 'student') {
    if (studentId !== user.id || !['recheck', 'appeal'].includes(kind)) deny()
  } else if (
    user.role !== 'parent' ||
    kind !== 'review' ||
    !db.prepare('SELECT 1 FROM parent_students WHERE studentId=? AND parentId=?').get(studentId, user.id)
  )
    deny()
  const original = mark(db, exam.id, studentId)
  if (original === null || original !== input.previous)
    conflict('The published mark changed. Refresh and try again.')
  const reason = note(input.reason, 'Reason')
  if (
    db
      .prepare(
        `SELECT 1 FROM exam_reviews WHERE examId=? AND studentId=? AND requestedBy=?
      AND kind=? AND decision IS NULL`,
      )
      .get(exam.id, studentId, user.id, kind)
  )
    conflict('This request is already open.')
  const request = db
    .prepare(
      `INSERT INTO exam_reviews (examId,studentId,requestedBy,requesterName,requestedAt,kind,reason,originalMarks)
    VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(exam.id, studentId, user.id, user.name, now, kind, reason, original)
  if (input.evidence != null) {
    const file = attachment(input.evidence)
    db.prepare('INSERT INTO exam_evidence VALUES(?,?,?,?,?)').run(
      request.lastInsertRowid,
      file.fileKey,
      file.fileName,
      file.fileSize,
      files ? null : file.bytes,
    )
    files?.replace(null, file)
  }
}

function review(db, user, exam, input, now, manager) {
  if (!Number.isSafeInteger(input.requestId)) throw new RequestError('Choose a request.')
  const request = db
    .prepare('SELECT * FROM exam_reviews WHERE id=? AND examId=?')
    .get(input.requestId, exam.id)
  if (!request || (!manager && !enrolled(db, exam, request.studentId))) deny()
  checkRevision(request, input)
  if (request.decision) conflict('This request is already closed.')
  if (input.action === 'reply') {
    only(input, 'requestId', 'revision', 'reply')
    if (user.role !== 'teacher') deny()
    if (request.reply) conflict('This request already has a teacher response.')
    db.prepare(`UPDATE exam_reviews SET reply=?,repliedBy=?,repliedAt=?,revision=revision+1 WHERE id=?`).run(
      note(input.reply, 'Teacher response'),
      user.name,
      now,
      request.id,
    )
    return
  }
  if (!manager) deny()
  only(input, 'requestId', 'revision', 'decision', 'response', 'marks', 'previous')
  const { decision } = input
  if (!['confirmed', 'corrected', 'declined'].includes(decision)) throw new RequestError('Choose a decision.')
  const response = note(input.response, 'Decision explanation')
  const previous = mark(db, exam.id, request.studentId)
  if (input.previous !== previous) conflict()
  if (decision === 'corrected') {
    if (previous === null || !validMarks(input.marks) || input.marks === previous)
      throw new RequestError('Enter a different mark for the published result.')
    if (
      db.prepare('SELECT 1 FROM exam_drafts WHERE examId=? AND studentId=?').get(exam.id, request.studentId)
    )
      conflict('Resolve the pending draft for this result before correcting it.')
    // A controller's explicit correction is a final, approved decision. Commit
    // the revised mark and the outcome together, including its original value.
    updateResults(db, exam.id, exam.classId, exam.totalMarks, [
      { studentId: request.studentId, marks: input.marks },
    ])
  } else if (input.marks !== undefined) throw new RequestError('Only a correction can change marks.')
  else if (decision === 'confirmed' && previous === null) conflict('There is no published result to confirm.')
  db.prepare(
    `UPDATE exam_reviews SET decision=?,response=?,resolvedBy=?,resolvedAt=?,finalMarks=?,
    revision=revision+1 WHERE id=?`,
  ).run(decision, response, user.name, now, decision === 'corrected' ? input.marks : previous, request.id)
}

function enrolled(db, exam, studentId) {
  return db
    .prepare("SELECT 1 FROM users WHERE id=? AND role='student' AND classId=?")
    .get(studentId, exam.classId)
}

function accommodation(db, exam, input, manager) {
  only(input, 'studentId', 'revision', 'minutes', 'instructions')
  const studentId = field(input.studentId, 'Student', true)
  const row = db
    .prepare('SELECT revision FROM exam_accommodations WHERE examId=? AND studentId=?')
    .get(exam.id, studentId)
  if (!enrolled(db, exam, studentId) && !(row && manager && input.action === 'remove')) deny()
  checkRevision(row, input)
  if (input.action === 'remove') {
    if (!row) conflict()
    db.prepare('DELETE FROM exam_accommodations WHERE examId=? AND studentId=?').run(exam.id, studentId)
    return
  }
  const { minutes } = input
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 480)
    throw new RequestError('Use 0 to 480 extra minutes.')
  const instructions = input.instructions ? field(input.instructions, 'Instructions', false, 500) : ''
  if (!minutes && !instructions) throw new RequestError('Enter extra minutes or instructions.')
  db.prepare(
    `INSERT INTO exam_accommodations(examId,studentId,minutes,instructions,revision)
    VALUES(?,?,?,?,1) ON CONFLICT(examId,studentId) DO UPDATE SET minutes=excluded.minutes,
    instructions=excluded.instructions, revision=revision+1`,
  ).run(exam.id, studentId, minutes, instructions)
}

function saveDraft(db, exam, results, manager) {
  if (!Array.isArray(results) || !results.length) throw new RequestError('Enter at least one change.')
  const seen = new Set()
  const existing = db.prepare('SELECT marks FROM exam_drafts WHERE examId=? AND studentId=?')
  const save = db.prepare(`INSERT INTO exam_drafts(examId,studentId,marks) VALUES(?,?,?)
    ON CONFLICT(examId,studentId) DO UPDATE SET marks=excluded.marks`)
  const remove = db.prepare('DELETE FROM exam_drafts WHERE examId=? AND studentId=?')
  for (const row of results) {
    const studentId = field(row?.studentId, 'Student', true)
    if (seen.has(studentId)) throw new RequestError('Only one mark per student is allowed.')
    seen.add(studentId)
    const current = mark(db, exam.id, studentId)
    const draft = existing.get(exam.id, studentId)
    if (!enrolled(db, exam, studentId)) {
      if (!manager || (current === null && !draft)) deny()
      if (current === null && row.marks !== null)
        conflict('This student left the class. Review the transfer before entering new marks.')
    }
    if (row.previous !== (draft ? draft.marks : current)) conflict()
    if (row.marks !== null && (!validMarks(row.marks) || row.marks > exam.totalMarks))
      throw new RequestError('Enter marks from 0 to ' + exam.totalMarks + ' with up to two decimal places.')
    if (row.marks === current) remove.run(exam.id, studentId)
    else save.run(exam.id, studentId, row.marks)
  }
}

function release(db, user, exam, input, now, manager) {
  const { action } = input
  if (!manager && !['draft', 'submit'].includes(action)) deny()
  const record = db.prepare('SELECT * FROM exam_releases WHERE examId=?').get(exam.id)
  checkRevision(record, input)
  const status = record?.status
  only(
    input,
    'revision',
    ...(action === 'draft'
      ? ['results', 'sync']
      : action === 'return'
        ? ['note']
        : action === 'excludeTransfers'
          ? ['studentIds']
          : []),
  )
  if (action === 'draft') verifyOffline(db, user.id, input, exam)
  const changes = db.prepare('SELECT studentId,marks FROM exam_drafts WHERE examId=?').all(exam.id)
  let next
  let message = ''
  let publishedAt = record?.publishedAt ?? null
  if (action === 'approve' || action === 'publish') {
    const moved = transferredDrafts(db, exam.id)
    if (moved.length) {
      const names = moved
        .slice(0, 3)
        .map((row) => row.name + ' (' + row.studentId + ')')
        .join(', ')
      const others = moved.length > 3 ? ' and ' + (moved.length - 3) + ' more' : ''
      conflict(
        names +
          others +
          ' left this class. Review transfers in Exam review. All proposed marks are still saved.',
      )
    }
  }
  if (action === 'excludeTransfers' && ['draft', 'submitted', 'approved'].includes(status)) {
    // Enrollment can change without changing the release revision. Only
    // remove the exact rows a controller reviewed and require fresh approval.
    const moved = transferredDrafts(db, exam.id)
    const ids = Array.isArray(input.studentIds) ? new Set(input.studentIds) : new Set()
    if (!moved.length || moved.length !== ids.size || moved.some((row) => !ids.has(row.studentId)))
      conflict('Class enrollment changed. Review the transfers again.')
    const remove = db.prepare('DELETE FROM exam_drafts WHERE examId=? AND studentId=?')
    for (const row of moved) remove.run(exam.id, row.studentId)
    next = 'draft'
    message = record.note
  } else if (action === 'draft' || action === 'enable') {
    if (action === 'enable' && record) conflict()
    if (status === 'approved' || status === 'submitted') conflict('Return these marks before editing them.')
    next = 'draft'
    if (status === 'draft') message = record.note
  } else if (action === 'submit' && status === 'draft') {
    if (!changes.length) conflict('Save a change before submitting marks.')
    next = 'submitted'
  } else if (action === 'return' && ['approved', 'submitted'].includes(status)) {
    next = 'draft'
    message = note(input.note, 'Reason for return')
  } else if (action === 'approve' && status === 'submitted') {
    next = 'approved'
  } else if (action === 'publish' && status === 'approved') {
    updateResults(db, exam.id, exam.classId, exam.totalMarks, changes)
    db.prepare('DELETE FROM exam_drafts WHERE examId=?').run(exam.id)
    next = 'published'
    publishedAt = now
  } else if (action === 'discard' && status === 'draft') {
    if (!record.publishedAt) {
      db.prepare('DELETE FROM exam_releases WHERE examId=?').run(exam.id)
      return
    }
    db.prepare('DELETE FROM exam_drafts WHERE examId=?').run(exam.id)
    next = 'published'
  } else conflict('This action is unavailable at this stage of review.')
  db.prepare(
    `INSERT INTO exam_releases(examId,status,note,updatedBy,updatedAt,publishedAt,revision)
      VALUES(?,?,?,?,?,?,1) ON CONFLICT(examId) DO UPDATE SET status=excluded.status,
      updatedBy=excluded.updatedBy, updatedAt=excluded.updatedAt, publishedAt=excluded.publishedAt,
      note=excluded.note, revision=revision+1`,
  ).run(exam.id, next, message, user.name, now, publishedAt)
  if (action === 'draft') saveDraft(db, exam, input.results, manager)
}

export function edit(db, user, method, collection, id, input, _req, files) {
  if (method !== 'POST' || collection !== 'assessment' || id)
    throw new RequestError('Method not allowed.', 405)
  return transaction(db, () => {
    const actor = db.prepare('SELECT id,role,name FROM users WHERE id=? AND role=?').get(user.id, user.role)
    if (!actor) deny()
    const examId = field(input.examId, 'Exam', true)
    const exam = db.prepare('SELECT * FROM exams WHERE id=?').get(examId)
    const now = new Date().toISOString()
    if (!exam) deny()
    if (input.action === 'request') return requestReview(db, actor, exam, input, now, files)
    const manager = controller(db, actor)
    if (
      !manager &&
      (actor.role !== 'teacher' ||
        !db
          .prepare(
            `SELECT 1 FROM exams e JOIN academic_sessions a
      ON a.id=e.sessionId WHERE e.id=? AND ${assigned}`,
          )
          .get(exam.id, actor.id))
    )
      deny()
    if (['reply', 'resolve'].includes(input.action)) return review(db, actor, exam, input, now, manager)
    if (['accommodate', 'remove'].includes(input.action)) return accommodation(db, exam, input, manager)
    return release(db, actor, exam, input, now, manager)
  })
}
