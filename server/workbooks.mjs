import { createHash } from 'node:crypto'
import { transaction } from './database.mjs'
import { editRecordInTransaction } from './records.mjs'
import { field, RequestError } from './validation.mjs'

// A separate update template carries a digest of the original directory row.
// IDs only identify an existing record in that same directory. No credentials
// or other account controls are accepted from either workbook.
const formats = {
  students: ['email', 'classId'],
  teachers: ['email', 'subjectIds'],
  parents: ['email', 'studentIds'],
  classes: ['room', 'subjectIds'],
  subjects: ['code', 'classIds'],
}

const assignments = {
  teachers: ['teacher_subjects', 'teacherId', 'subjectId'],
  classes: ['subject_classes', 'classId', 'subjectId'],
  subjects: ['subject_classes', 'subjectId', 'classId'],
  parents: ['parent_students', 'parentId', 'studentId'],
}

function original(db, kind, row) {
  const id = field(row.id, 'Record ID', true)
  const [detail, link] = formats[kind]
  if (!Object.hasOwn(row, detail) || !Object.hasOwn(row, link))
    throw new RequestError('Use all columns in the edit workbook.')
  const old =
    detail === 'email'
      ? db.prepare('SELECT name,email,classId FROM users WHERE role=? AND id=?').get(kind.slice(0, -1), id)
      : db.prepare(`SELECT name,${detail} FROM ${kind} WHERE id=?`).get(id)
  if (!old) throw new RequestError('Record not found in this directory.', 409)
  let ids = old.classId ? [old.classId] : []
  if (kind !== 'students') {
    const [table, owner, ref] = assignments[kind]
    ids = db
      .prepare(`SELECT ${ref} AS id FROM ${table} WHERE ${owner}=?`)
      .all(id)
      .map((r) => r.id)
      .sort()
  }
  const version = createHash('sha256')
    .update(JSON.stringify([id, old.name, old[detail] || '', ids]))
    .digest('hex')
  if (row.version !== version) throw new RequestError('Record changed. Download a fresh edit workbook.', 409)
  return old
}

export function edit(db, user, method, collection, id, input) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (method !== 'POST' || id || collection !== 'workbooks')
    throw new RequestError('Method not allowed.', 405)
  const { kind, rows } = input
  const updating = input.action === 'update'
  if (input.action !== undefined && !updating) throw new RequestError('Choose a workbook action.')
  if (typeof kind !== 'string' || !Object.hasOwn(formats, kind)) {
    throw new RequestError('Select a directory to import.')
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) {
    throw new RequestError('Import between 1 and 500 rows at a time.')
  }
  const [detail, assignment] = formats[kind]
  const allowed = new Set(['row', 'name', detail, assignment])
  if (updating) {
    allowed.add('id')
    allowed.add('version')
  }
  transaction(db, () => {
    const seen = new Set()
    const people = detail === 'email'
    const existing = people
      ? db.prepare('SELECT name FROM users WHERE role=?').all(kind.slice(0, -1))
      : db.prepare(`SELECT name FROM ${kind}`).all()
    const names = new Map()
    for (const { name } of existing) names.set(name.toLowerCase(), (names.get(name.toLowerCase()) || 0) + 1)
    const emails = new Set(
      db
        .prepare('SELECT email FROM users WHERE email IS NOT NULL')
        .all()
        .map(({ email }) => email.toLowerCase()),
    )
    const codes = new Set(
      db
        .prepare('SELECT code FROM subjects WHERE code IS NOT NULL')
        .all()
        .map(({ code }) => code.toLowerCase()),
    )
    let lastRow = 1
    let assignments = 0
    for (const row of rows) {
      if (!Number.isInteger(row?.row) || row.row <= lastRow || row.row > 1048576) {
        throw new RequestError('Expected Excel row numbers in ascending order.')
      }
      lastRow = row.row
      try {
        if (Object.keys(row).some((key) => !allowed.has(key))) {
          throw new RequestError('Unexpected column. Use the directory template.')
        }
        let previous
        if (updating) {
          if (seen.has(row.id)) throw new RequestError('Duplicate ID.')
          seen.add(row.id)
          previous = original(db, kind, row)
          if (previous.email) emails.delete(previous.email.toLowerCase())
          if (previous.code) codes.delete(previous.code.toLowerCase())
          const key = previous.name.toLowerCase()
          names.set(key, names.get(key) - 1)
        }
        const name = field(row.name, 'Name', true).toLowerCase()
        const value = field(row[detail], detail, false, people ? 254 : 120).toLowerCase()
        if (names.get(name) && !(people && value) && previous?.name.toLowerCase() !== name) {
          throw new RequestError(
            people
              ? 'Name already in use. Add a unique email to distinguish this person.'
              : 'Name already in use.',
            409,
          )
        }
        names.set(name, (names.get(name) || 0) + 1)
        if (people && value) {
          if (emails.has(value)) throw new RequestError('Email already in use.', 409)
          emails.add(value)
        } else if (detail === 'code' && value) {
          if (codes.has(value)) throw new RequestError('Subject code already in use.', 409)
          codes.add(value)
        }
        if (updating && row[assignment] == null) throw new RequestError('Provide assignment values.')
        if (row[assignment] != null) {
          const ids = assignment === 'classId' ? [row.classId] : row[assignment]
          if (
            !Array.isArray(ids) ||
            ids.some((value) => typeof value !== 'string') ||
            new Set(ids).size !== ids.length
          ) {
            throw new RequestError('Use distinct assignment IDs from the reference sheet.')
          }
          assignments += ids.length
          if (assignments > 5000) throw new RequestError('Import at most 5,000 assignments at a time.')
        }
        editRecordInTransaction(db, updating ? 'PATCH' : 'POST', kind, updating ? row.id : null, row, false)
      } catch (error) {
        if (error instanceof RequestError)
          throw new RequestError(`Row ${row.row} · ${error.message}`, error.status)
        throw error
      }
    }
    const count = rows.length === 1 ? '1 record' : `${rows.length} records`
    db.prepare('INSERT INTO activity(kind,name,action,time) VALUES (?,?,?,?)').run(
      'workbook',
      updating ? 'Excel update' : 'Excel import',
      updating ? `updated ${count} in ${kind}` : `added ${count} to ${kind}`,
      new Date().toISOString(),
    )
  })
}
