import { transaction } from './database.mjs'
import { editRecordInTransaction } from './records.mjs'
import { field, RequestError } from './validation.mjs'

// Only new directory records can be imported. Keep account controls, IDs and
// credential fields out of the workbook and the import API.
const formats = {
  students: ['email', 'classId'],
  teachers: ['email', 'subjectIds'],
  parents: ['email', 'studentIds'],
  classes: ['room', 'subjectIds'],
  subjects: ['code', 'classIds'],
}

export function edit(db, user, method, collection, id, input) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (method !== 'POST' || id || collection !== 'workbooks')
    throw new RequestError('Method not allowed.', 405)
  const { kind, rows } = input
  if (typeof kind !== 'string' || !Object.hasOwn(formats, kind)) {
    throw new RequestError('Select a directory to import.')
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) {
    throw new RequestError('Import between 1 and 500 rows at a time.')
  }
  const [detail, assignment] = formats[kind]
  const allowed = new Set(['row', 'name', detail, assignment])
  transaction(db, () => {
    const people = detail === 'email'
    const existing = people
      ? db.prepare('SELECT name FROM users WHERE role=?').all(kind.slice(0, -1))
      : db.prepare(`SELECT name FROM ${kind}`).all()
    const names = new Set(existing.map(({ name }) => name.toLowerCase()))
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
        const name = field(row.name, 'Name', true).toLowerCase()
        const value = field(row[detail], detail, false, people ? 254 : 120).toLowerCase()
        if (names.has(name) && !(people && value)) {
          throw new RequestError(
            people
              ? 'Name already in use. Add a unique email to distinguish this person.'
              : 'Name already in use.',
            409,
          )
        }
        names.add(name)
        if (people && value) {
          if (emails.has(value)) throw new RequestError('Email already in use.', 409)
          emails.add(value)
        } else if (detail === 'code' && value) {
          if (codes.has(value)) throw new RequestError('Subject code already in use.', 409)
          codes.add(value)
        }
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
        editRecordInTransaction(db, 'POST', kind, null, row, false)
      } catch (error) {
        if (error instanceof RequestError)
          throw new RequestError(`Row ${row.row} · ${error.message}`, error.status)
        throw error
      }
    }
    const count = rows.length === 1 ? '1 record' : `${rows.length} records`
    db.prepare('INSERT INTO activity(kind,name,action,time) VALUES (?,?,?,?)').run(
      'workbook',
      'Excel import',
      `added ${count} to ${kind}`,
      new Date().toISOString(),
    )
  })
}
