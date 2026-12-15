import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sender TEXT NOT NULL CHECK(sender IN ('teacher', 'parent')),
    time TEXT NOT NULL,
    body TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0, 1))
  );
  CREATE INDEX IF NOT EXISTS messages_by_thread ON messages(teacherId,parentId,studentId);
  CREATE INDEX IF NOT EXISTS messages_by_parent ON messages(parentId);
  CREATE INDEX IF NOT EXISTS messages_by_student ON messages(studentId);
`

// The same relationship gates contact discovery, reads and writes. A thread
// belongs to one child even when the same adults have other children in common.
function participants(user) {
  if (user.role !== 'teacher' && user.role !== 'parent') {
    throw new RequestError('Only teachers and parents can exchange messages.', 403)
  }
  const other = user.role === 'teacher' ? 'parent' : 'teacher'
  const links = `
    FROM parent_students ps
    JOIN users parent ON parent.id=ps.parentId AND parent.role='parent'
    JOIN users student ON student.id=ps.studentId AND student.role='student'
    JOIN classes c ON c.id=student.classId
    JOIN subject_classes sc ON sc.classId=c.id
    JOIN teacher_subjects ts ON ts.subjectId=sc.subjectId
    JOIN users teacher ON teacher.id=ts.teacherId AND teacher.role='teacher'
    WHERE ${user.role}.id=? AND teacher.password IS NOT NULL AND parent.password IS NOT NULL
  `
  return { other, links }
}

export function readMessages(db, user) {
  if (user.role !== 'teacher' && user.role !== 'parent') return {}
  const { other, links } = participants(user)
  // Keep the state payload bounded per contact. Fetch full text and older pages
  // separately only after the reader opens a conversation.
  const rows = db
    .prepare(
      `
    WITH contacts AS (
      SELECT DISTINCT teacher.id AS teacherId, parent.id AS parentId,
          ${other}.id AS contactId, ${other}.name AS name, ${other}.avatar AS avatar,
          student.id AS studentId, student.name AS studentName, c.name AS className
      ${links}
    )
    SELECT a.contactId, a.name, a.avatar, a.studentId, a.studentName, a.className,
      m.id, m.sender, m.time, substr(m.body,1,100) AS body,
      (SELECT count(*) FROM messages r WHERE r.teacherId=a.teacherId AND r.parentId=a.parentId
        AND r.studentId=a.studentId AND r.sender=? AND r.seen=0) AS unread
    FROM contacts a LEFT JOIN messages m ON m.rowid=(
      SELECT max(r.rowid) FROM messages r WHERE r.teacherId=a.teacherId
        AND r.parentId=a.parentId AND r.studentId=a.studentId
    )
    ORDER BY m.rowid DESC, a.name COLLATE NOCASE, a.studentName COLLATE NOCASE, a.studentId
  `,
    )
    .all(user.id, other)
  const conversations = rows.map(({ id, sender, time, body, avatar, ...contact }) => ({
    ...contact,
    ...(avatar && { avatar }),
    ...(id && { latest: { id, sender, time, body } }),
  }))
  return { conversations }
}

function canMessage(db, user, contactId, studentId) {
  const { other, links } = participants(user)
  return db.prepare(`SELECT 1 ${links} AND ${other}.id=? AND student.id=?`).get(user.id, contactId, studentId)
}

function findThread(db, user, id) {
  const { other } = participants(user)
  const row = db
    .prepare(
      `SELECT rowid AS position, teacherId, parentId, studentId FROM messages WHERE id=? AND ${user.role}Id=?`,
    )
    .get(id, user.id)
  if (!row || !canMessage(db, user, row[other + 'Id'], row.studentId)) {
    throw new RequestError('This conversation is unavailable.', 404)
  }
  return [row.teacherId, row.parentId, row.studentId, row.position]
}

const threadWhere = 'teacherId=? AND parentId=? AND studentId=? AND rowid<=?'
const pageSize = 50

export function readThread(db, user, id) {
  const thread = findThread(db, user, id)
  const messages = db
    .prepare(`SELECT id, sender, time, body FROM messages WHERE ${threadWhere} ORDER BY rowid DESC LIMIT ?`)
    .all(...thread, pageSize + 1)
  const previous = messages.length > pageSize ? messages.pop().id : null
  return { messages: messages.reverse(), previous }
}

export function editMessage(db, user, method, collection, id, input) {
  participants(user)
  if (collection !== 'messages') throw new RequestError('Unknown endpoint.', 404)
  return transaction(db, () => {
    if (method === 'PATCH' && id) {
      if (input.read !== true || Object.keys(input).length !== 1)
        throw new RequestError('Messages can only be marked as read.')
      const thread = findThread(db, user, id)
      db.prepare(`UPDATE messages SET seen=1 WHERE ${threadWhere} AND sender<>? AND seen=0`).run(
        ...thread,
        user.role,
      )
      return
    }
    if (method !== 'POST' || id) throw new RequestError('Method not allowed.', 405)
    if (Object.keys(input).some((k) => !['contactId', 'studentId', 'body'].includes(k)))
      throw new RequestError('Unexpected message fields.')
    const contactId = field(input.contactId, 'Recipient', true)
    const studentId = field(input.studentId, 'Student', true)
    const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n').trim() : ''
    if (!body || body.length > 2000 || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(body))
      throw new RequestError('Enter a message of up to 2,000 characters.')
    if (!canMessage(db, user, contactId, studentId)) {
      throw new RequestError('This contact is unavailable. Refresh your conversations.', 403)
    }
    const [teacherId, parentId] = user.role === 'teacher' ? [user.id, contactId] : [contactId, user.id]
    db.prepare(
      `
      INSERT INTO messages (id,teacherId,parentId,studentId,sender,time,body) VALUES (?,?,?,?,?,?,?)
    `,
    ).run(nextId(db, 'message'), teacherId, parentId, studentId, user.role, new Date().toISOString(), body)
  })
}
