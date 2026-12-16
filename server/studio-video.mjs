import { randomUUID } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

const unit = 2 * 1024 * 1024
const maxSize = 64 * unit
function unavailable() {
  throw new RequestError('Video unavailable.', 404)
}
function summary(row) {
  return { id: row.id, mime: row.mime, size: row.size, parts: Math.ceil(row.size / unit) }
}
function retire(db, id, files) {
  if (files)
    for (const { fileKey } of db.prepare('SELECT fileKey FROM studio_parts WHERE videoId=?').all(id))
      files.replace(fileKey, null)
  db.prepare('DELETE FROM studio_videos WHERE id=?').run(id)
}
export function videoForLesson(db, lessonId) {
  const row = db.prepare('SELECT id,mime,size FROM studio_videos WHERE lessonId=?').get(lessonId)
  return row ? { video: summary(row) } : {}
}
export function changeVideo(db, files, user, lessonId, newId) {
  const current = db
    .prepare('SELECT id FROM studio_videos WHERE lessonId=? AND teacherId=?')
    .get(lessonId, user.id)
  if (current?.id === newId) return
  if (!newId) {
    if (current) retire(db, current.id, files)
    return
  }
  const row = db
    .prepare('SELECT * FROM studio_videos WHERE id=? AND teacherId=? AND lessonId IS NULL')
    .get(newId, user.id)
  if (!row) unavailable()
  const { total } = db.prepare('SELECT SUM(fileSize) AS total FROM studio_parts WHERE videoId=?').get(newId)
  if (total !== row.size) throw new RequestError('Upload all parts before publishing.', 409)
  if (current) retire(db, current.id, files)
  db.prepare('UPDATE studio_videos SET lessonId=? WHERE id=?').run(lessonId, newId)
}
function validateClip(input, row) {
  if (!Number.isSafeInteger(input.index) || input.index < 0 || input.index >= Math.ceil(row.size / unit))
    throw new RequestError('Invalid video part.')
}
async function readPart(db, user, id, input, files) {
  // Check the current class, subject links, teacher and publication on every chunk.
  const row = db
    .prepare(
      `SELECT v.* FROM studio_videos v JOIN live_lessons l ON l.id=v.lessonId AND l.teacherId=v.teacherId
 JOIN academic_sessions a ON a.id=l.sessionId AND a.active=1
 JOIN subject_classes sc ON sc.subjectId=l.subjectId AND sc.classId=l.classId
 JOIN teacher_subjects ts ON ts.subjectId=l.subjectId AND ts.teacherId=l.teacherId
 WHERE v.id=? AND ${user.role === 'teacher' ? 'v.teacherId=?' : "l.classId=(SELECT classId FROM users WHERE id=? AND role='student')"}`,
    )
    .get(id, user.id)
  if (!row) unavailable()
  validateClip(input, row)
  const part = db
    .prepare('SELECT fileKey,fileSize,content FROM studio_parts WHERE videoId=? AND part=?')
    .get(id, input.index)
  if (!part) unavailable()
  const bytes = files ? await files.read(part.fileKey) : part.content
  if (!bytes || bytes.length !== part.fileSize) unavailable()
  return { data: Buffer.from(bytes).toString('base64') }
}
export function lectures(db, user, input, files) {
  const { action } = input
  if (!['student', 'teacher'].includes(user.role) || (action !== 'read' && user.role !== 'teacher'))
    throw new RequestError('Access denied.', 403)
  const id = field(input.id, 'Recording', !['begin', 'drafts'].includes(action))
  if (action === 'read') return readPart(db, user, id, input, files)
  if (action === 'drafts') {
    const drafts = db
      .prepare(
        'SELECT id,title,size,createdAt FROM studio_videos WHERE teacherId=? AND lessonId IS NULL ORDER BY createdAt DESC',
      )
      .all(user.id)
    return { drafts }
  }
  return transaction(db, () => {
    if (action === 'begin') {
      const { size, mime } = input
      if (
        !Number.isSafeInteger(size) ||
        size < 12 ||
        size > maxSize ||
        !['video/webm', 'video/mp4'].includes(mime)
      )
        throw new RequestError('Choose a WebM or MP4 file up to 128 MiB.')
      const title = field(input.title, 'Video title', true, 120)
      if (
        !db
          .prepare(
            'SELECT 1 FROM teacher_subjects t JOIN subject_classes s ON s.subjectId=t.subjectId WHERE teacherId=?',
          )
          .get(user.id)
      )
        throw new RequestError('Choose a linked teaching subject first.', 403)
      if (
        db
          .prepare('SELECT COUNT(*) AS n FROM studio_videos WHERE teacherId=? AND lessonId IS NULL')
          .get(user.id).n >= 4
      )
        throw new RequestError('Discard an unfinished upload before starting another.', 409)
      const videoId = nextId(db, 'recording')
      db.prepare('INSERT INTO studio_videos VALUES(?,?,?,?,?,?,NULL)').run(
        videoId,
        user.id,
        title,
        mime,
        size,
        new Date().toISOString(),
      )
      return { id: videoId, unit }
    }
    const row = db
      .prepare('SELECT * FROM studio_videos WHERE id=? AND teacherId=? AND lessonId IS NULL')
      .get(id, user.id)
    if (!row) unavailable()
    if (action === 'discard') {
      retire(db, id, files)
      return { discarded: true }
    }
    if (action !== 'part') throw new RequestError('Unknown video action.')
    validateClip(input, row)
    const { index, data } = input
    const expected = Math.min(unit, row.size - index * unit)
    if (typeof data !== 'string' || data.length !== 4 * Math.ceil(expected / 3))
      throw new RequestError('Wrong video part size.')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length !== expected || bytes.toString('base64') !== data)
      throw new RequestError('Invalid video part.')
    if (
      index === 0 &&
      (row.mime === 'video/mp4'
        ? bytes.subarray(4, 8).toString() !== 'ftyp'
        : bytes.subarray(0, 4).toString('hex') !== '1a45dfa3')
    )
      throw new RequestError('Video content does not match the file format.')
    const previous = db.prepare('SELECT fileKey FROM studio_parts WHERE videoId=? AND part=?').get(id, index)
    const fileKey = randomUUID()
    db.prepare('INSERT OR REPLACE INTO studio_parts VALUES(?,?,?,?,?)').run(
      id,
      index,
      fileKey,
      expected,
      files ? null : bytes,
    )
    if (files) files.replace(previous?.fileKey, { fileKey, bytes })
    return { index }
  })
}
