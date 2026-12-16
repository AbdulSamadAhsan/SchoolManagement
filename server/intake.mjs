import { beginApplicationPayment, verifyFee, feeSummary } from './application-fees.mjs'
import { changePlacement, placement } from './enrollment-rules.mjs'
import { randomUUID } from 'node:crypto'
import { authorize } from './control.mjs'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS intake_documents(
    id TEXT PRIMARY KEY,
    admissionId TEXT NOT NULL REFERENCES web_applications(admissionId) ON DELETE RESTRICT,
    category TEXT NOT NULL,
    fileName TEXT NOT NULL,
    fileSize INTEGER NOT NULL,
    fileKey TEXT NOT NULL UNIQUE,
    uploadedAt TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','rejected')),
    UNIQUE(admissionId,category)
  );
  CREATE TABLE IF NOT EXISTS local_intake_files(
    id TEXT PRIMARY KEY REFERENCES intake_documents(id) ON DELETE CASCADE,
    content BLOB NOT NULL
  );
`
const categories = ['Proof of age', 'School report', 'Other document']
const signatures = { pdf: '255044462d', jpg: 'ffd8ff', jpeg: 'ffd8ff', png: '89504e470d0a1a0a' }
const maxSize = 3 * 1024 * 1024

// Keep the private attachment key and all binary data out of school state.
export function readDocuments(db) {
  const groups = new Map()
  for (const { admissionId, ...document } of db
    .prepare(
      'SELECT admissionId,id,category,fileName,fileSize,uploadedAt,status,revision FROM intake_documents ORDER BY rowid',
    )
    .iterate()) {
    if (!groups.has(admissionId)) groups.set(admissionId, [])
    groups.get(admissionId).push(document)
  }
  return groups
}

export function saveDocument(db, admissionId, input, files) {
  if (!categories.includes(input?.category)) throw new RequestError('Choose a document type.')
  const fileName = field(input.name, 'File name', true, 180)
  const extension = /^.+\.(pdf|png|jpe?g)$/i.exec(fileName)?.[1]?.toLowerCase()
  if (!extension || /[/\\\u202a-\u202e\u2066-\u2069]/u.test(fileName))
    throw new RequestError('Choose a PDF, PNG or JPEG with a valid file name.')
  if (typeof input.data !== 'string' || !input.data || input.data.length > (4 * maxSize) / 3)
    throw new RequestError('Choose a nonempty file up to 3 MB.')
  const bytes = Buffer.from(input.data, 'base64')
  if (
    bytes.toString('base64') !== input.data ||
    !bytes.subarray(0, 8).toString('hex').startsWith(signatures[extension])
  )
    throw new RequestError('The file content does not match its extension.')
  const previous = db
    .prepare('SELECT * FROM intake_documents WHERE admissionId=? AND category=?')
    .get(admissionId, input.category)
  if (previous && previous.status !== 'rejected')
    throw new RequestError('A document of this type is already on file.', 409)
  const fileKey = randomUUID()
  const id = previous?.id || nextId(db, 'intakefile')
  db.prepare(
    `INSERT INTO intake_documents(id,admissionId,category,fileName,fileSize,fileKey,uploadedAt) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(admissionId,category) DO UPDATE SET fileName=excluded.fileName,fileSize=excluded.fileSize,
    fileKey=excluded.fileKey,uploadedAt=excluded.uploadedAt,revision=revision+1,status='pending'`,
  ).run(id, admissionId, input.category, fileName, bytes.length, fileKey, new Date().toISOString())
  if (files) files.replace(previous?.fileKey, { fileKey, bytes })
  else db.prepare('INSERT OR REPLACE INTO local_intake_files VALUES (?,?)').run(id, bytes)
}

// Bound repeated guesses on a warm server without persisting phone numbers or invalid receipts.
const failures = new Map()
export function track(db, input, req, files) {
  const origin =
    (process.env.VERCEL && req?.headers?.['x-vercel-forwarded-for']) || req?.socket?.remoteAddress || 'local'
  const now = Date.now()
  const last = failures.get(origin)
  if (last?.until > now && last.count >= 10)
    throw new RequestError('Too many attempts. Try again in five minutes.', 429)
  const receipt = field(input.receipt, 'Application reference', true, 35).toUpperCase()
  const phone = field(input.phone, 'Contact number', true, 30).replace(/\D/g, '')
  const row = db
    .prepare(
      `SELECT a.id,a.appliedAt,a.decidedAt,a.status,a.phone,a.classId,a.revision FROM admissions a
    JOIN web_applications w ON w.admissionId=a.id WHERE w.receipt=?`,
    )
    .get(receipt)
  if (!row || row.phone.replace(/\D/g, '') !== phone) {
    if (failures.size >= 4096) failures.delete(failures.keys().next().value)
    failures.set(
      origin,
      last?.until > now ? { ...last, count: last.count + 1 } : { count: 1, until: now + 300000 },
    )
    throw new RequestError('Check the application reference and contact number.', 404)
  }
  if (input.action != null) {
    if (row.status !== 'pending' || input.document != null)
      throw new RequestError('This application cannot be changed.', 409)
    if (input.action === 'pay') return beginApplicationPayment(db, row.id)
    if (input.action === 'verify')
      return verifyFee(db, row.id).then(() => track(db, { receipt, phone }, req, files))
    if (!['accept', 'refuse'].includes(input.action)) throw new RequestError('Choose a valid response.')
    transaction(db, () => changePlacement(db, row, input))
  }
  if (input.document != null) {
    if (row.status !== 'pending') throw new RequestError('This application is closed to uploads.', 409)
    transaction(db, () => {
      saveDocument(db, row.id, input.document, files)
      db.prepare('UPDATE admissions SET revision=revision+1 WHERE id=?').run(row.id)
    })
  }
  const fee = feeSummary(db, row.id)
  const offer = placement(db, row.id)
  return {
    ...(fee && { fee }),
    ...(offer && { offer: { ...offer, revision: row.revision + (input.action || input.document ? 1 : 0) } }),
    status: row.status,
    appliedAt: row.appliedAt,
    decidedAt: row.decidedAt,
    documents: db
      .prepare('SELECT category,status FROM intake_documents WHERE admissionId=? ORDER BY rowid')
      .all(row.id),
  }
}

export async function manage(db, user, method, id, input, files) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  authorize(db, user, 'intakefile', method, input || {}, id)
  const row =
    id &&
    db
      .prepare(
        'SELECT d.*,a.status AS applicationStatus FROM intake_documents d JOIN admissions a ON a.id=d.admissionId WHERE d.id=?',
      )
      .get(id)
  if (!row) throw new RequestError('Document not found.', 404)
  if (method === 'GET') {
    const data = files
      ? await files.read(row.fileKey)
      : db.prepare('SELECT content FROM local_intake_files WHERE id=?').get(id)?.content
    if (!data || data.length !== row.fileSize) throw new RequestError('Document unavailable.', 404)
    return { name: row.fileName, data: Buffer.from(data).toString('base64') }
  }
  if (!['DELETE', 'PATCH'].includes(method)) throw new RequestError('Method not allowed.', 405)
  if (input.revision !== row.revision)
    throw new RequestError('This document changed. Reload before continuing.', 409)
  transaction(db, () => {
    if (method === 'DELETE') {
      db.prepare('DELETE FROM intake_documents WHERE id=?').run(id)
      files?.replace(row.fileKey, null)
    } else {
      if (row.applicationStatus !== 'pending')
        throw new RequestError('Only pending applications can be reviewed.', 409)
      if (!['verified', 'rejected'].includes(input.status)) throw new RequestError('Choose a review status.')
      db.prepare('UPDATE intake_documents SET status=?,revision=revision+1 WHERE id=?').run(input.status, id)
    }
    db.prepare('UPDATE admissions SET revision=revision+1 WHERE id=?').run(row.admissionId)
  })
}
