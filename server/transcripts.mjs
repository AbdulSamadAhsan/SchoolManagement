import { randomBytes, createHash } from 'node:crypto'
import { RequestError, field } from './validation.mjs'
import { publicBranding } from './settings.mjs'
import { delegation } from './control.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS alumni_transcripts(
  code TEXT PRIMARY KEY,requestId INTEGER NOT NULL REFERENCES alumni_requests(id),ownerId TEXT NOT NULL,
  issuedBy TEXT NOT NULL,issued TEXT NOT NULL,digest TEXT NOT NULL,document TEXT NOT NULL,
  revoked TEXT, revokedBy TEXT, reason TEXT
 );
 CREATE UNIQUE INDEX IF NOT EXISTS one_active_transcript ON alumni_transcripts(requestId) WHERE revoked IS NULL;
`
const admin = (u) => u.role === 'admin' && !u.id.startsWith('OFC-')
const digest = (text) => createHash('sha256').update(text).digest('hex')
const fail = () => {
  throw new RequestError('Transcript unavailable.', 404)
}
function record(db, id) {
  if (!Number.isSafeInteger(id)) fail()
  const row = db
    .prepare(
      `SELECT r.id,r.alumnus,r.userId,a.name,a.className,a.year,a.studentId
    FROM alumni_requests r JOIN alumni a ON r.alumnus=a.id
    JOIN alumni_logins l ON l.userId=r.userId AND l.alumnus=r.alumnus WHERE r.id=?`,
    )
    .get(id)
  if (!row) fail()
  return row
}
// Only released outcomes live in exam_results. Never include mark drafts or review notes.
function preview(db, r) {
  const exams = db
    .prepare(
      `SELECT a.name session,e.date,s.name subject,e.name exam,x.marks,e.totalMarks total
    FROM exam_results x JOIN exams e ON x.examId=e.id JOIN subjects s ON s.id=e.subjectId
    JOIN academic_sessions a ON e.sessionId=a.id WHERE x.studentId=? ORDER BY e.date,e.time,e.id`,
    )
    .all(r.studentId)
  const values = {
    school: publicBranding(db).branding?.name || process.env.VITE_SCHOOL_NAME || 'Greenfield Academy',
    name: r.name,
    year: r.year,
    className: r.className,
    exams,
  }
  return { values, fingerprint: digest(JSON.stringify([r, values])) }
}
export function metadata(db, requests) {
  const find = db.prepare(
    'SELECT code,issued,revoked,reason FROM alumni_transcripts WHERE requestId=? ORDER BY rowid DESC LIMIT 1',
  )
  return requests.map((r) => ({ ...r, transcript: find.get(r.id) }))
}
export function inspect(db, user, input) {
  if (input.action === 'preview' && !admin(user)) throw new RequestError('Full administrator required.', 403)
  const r = record(db, input.request)
  if (input.action === 'preview') return preview(db, r)
  if (!admin(user) && (user.id !== r.userId || !delegation(db, user)?.allowed.includes('graduates'))) fail()
  const saved = db
    .prepare(
      'SELECT document FROM alumni_transcripts WHERE requestId=? AND ownerId=? AND revoked IS NULL AND code=?',
    )
    .get(r.id, r.userId, field(input.code, 'Code', true, 40))
  if (!saved) fail()
  return { document: saved.document }
}
export function change(db, user, input) {
  if (!admin(user)) throw new RequestError('Full administrator required.', 403)
  const now = new Date().toISOString()
  if (input.action === 'revoke') {
    const updated = db
      .prepare(
        `UPDATE alumni_transcripts SET revoked=?,revokedBy=?,reason=? WHERE requestId=? AND code=? AND revoked IS NULL`,
      )
      .run(
        now,
        user.id,
        field(input.reason, 'Reason', true, 250),
        input.request,
        field(input.code, 'Code', true, 40),
      )
    if (!updated.changes) fail()
    return
  }
  const r = record(db, input.request)
  const { values, fingerprint } = preview(db, r)
  if (input.fingerprint !== fingerprint || input.confirm !== true)
    throw new RequestError('Review the latest academic record before issuing.', 409)
  if (db.prepare('SELECT 1 FROM alumni_transcripts WHERE requestId=? AND revoked IS NULL').get(r.id))
    throw new RequestError('Revoke the current transcript before issuing a replacement.', 409)
  const statement = field(input.statement, 'Certified academic record', !values.exams.length, 1500)
  const code = randomBytes(16).toString('hex')
  const document = JSON.stringify(
    {
      code,
      issued: now,
      ...values,
      statement,
      demo: db.prepare('SELECT mode FROM school').get().mode === 'demo',
    },
    null,
    2,
  )
  db.prepare(
    'INSERT INTO alumni_transcripts(code,requestId,ownerId,issuedBy,issued,digest,document) VALUES (?,?,?,?,?,?,?)',
  ).run(code, r.id, r.userId, user.id, now, digest(document), document)
  db.prepare(
    "UPDATE alumni_requests SET response='Transcript issued.',responded=? WHERE id=? AND response IS NULL",
  ).run(now, r.id)
}
// Possession of a high-entropy code confirms issuance only. Names, marks,
// identity numbers and revocation reasons remain private. File comparison is local.
export function verify(db, input) {
  const code = field(input.code, 'Verification code', true, 40).toLowerCase()
  if (!/^[a-f0-9]{32}$/.test(code)) fail()
  const row = db
    .prepare(
      "SELECT issued,digest,revoked,json_extract(document,'$.school') school FROM alumni_transcripts WHERE code=?",
    )
    .get(code)
  if (!row) fail()
  return { ...row, demo: db.prepare('SELECT mode FROM school').get().mode === 'demo' }
}
