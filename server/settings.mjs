import { crc32, inflateSync } from 'node:zlib'
import { transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS school_settings (
    section TEXT PRIMARY KEY CHECK(section IN ('branding','reminders')),
    revision INTEGER NOT NULL,
    data TEXT NOT NULL
  );
`

// The browser resizes uploads on a canvas. Store only a bounded, static PNG,
// without metadata, trailing bytes or an external image URL on the login page.
function logo(value) {
  if (value === '') return ''
  const invalid = new RequestError('Upload a valid school logo of up to 256 × 256 pixels.')
  if (
    typeof value !== 'string' ||
    value.length > 100000 ||
    !/^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(value)
  )
    throw invalid
  const bytes = Buffer.from(value.slice(22), 'base64')
  if (bytes.length < 57 || bytes.readBigUInt64BE() !== 0x89504e470d0a1a0an) throw invalid
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (
    !width ||
    !height ||
    width > 256 ||
    height > 256 ||
    bytes[24] !== 8 ||
    ![2, 6].includes(bytes[25]) ||
    bytes[26] ||
    bytes[27] ||
    bytes[28]
  )
    throw invalid
  const chunks = [bytes.subarray(0, 8)]
  const image = []
  for (let start = 8; start + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(start)
    const type = bytes.toString('latin1', start + 4, start + 8)
    const end = start + 12 + size
    if (end > bytes.length || crc32(bytes.subarray(start + 4, end - 4)) !== bytes.readUInt32BE(end - 4))
      throw invalid
    if (start === 8 && (type !== 'IHDR' || size !== 13)) throw invalid
    if (type === 'IDAT') image.push(bytes.subarray(start + 8, end - 4))
    else if (type === 'IEND') {
      if (size || end !== bytes.length || !image.length) throw invalid
      const length = ((bytes[25] === 6 ? 4 : 3) * width + 1) * height
      try {
        if (inflateSync(Buffer.concat(image), { maxOutputLength: length }).length !== length) throw invalid
      } catch {
        throw invalid
      }
      chunks.push(bytes.subarray(start, end))
      return 'data:image/png;base64,' + Buffer.concat(chunks).toString('base64')
    } else if (start !== 8 && !/^[a-z]/.test(type)) throw invalid
    if (type === 'IDAT' || start === 8) chunks.push(bytes.subarray(start, end))
    start = end
  }
  throw invalid
}

function branding(input) {
  if (!['forest', 'ocean', 'indigo', 'berry', 'slate'].includes(input.accent))
    throw new RequestError('Choose a school color.')
  return {
    name: field(input.name, 'School name', true, 64),
    tagline: field(input.tagline, 'School motto', false, 100),
    accent: input.accent,
    logo: logo(input.logo),
  }
}

function reminders(input) {
  if (!Number.isInteger(input.daysBefore) || input.daysBefore < 0 || input.daysBefore > 60)
    throw new RequestError('Choose a reminder window from 0 to 60 days.')
  const result = { daysBefore: input.daysBefore, message: field(input.message, 'Message', false, 180) }
  for (const key of ['enabled', 'overdue', 'allSessions', 'students', 'parents']) {
    if (typeof input[key] !== 'boolean') throw new RequestError('Choose the reminder options.')
    result[key] = input[key]
  }
  if (result.enabled && !result.students && !result.parents)
    throw new RequestError('Select at least one audience.')
  return result
}

const defaults = {
  enabled: true,
  daysBefore: 7,
  overdue: true,
  allSessions: true,
  students: true,
  parents: true,
  message: '',
  revision: 0,
}
function get(db, section) {
  const row = db.prepare('SELECT data, revision FROM school_settings WHERE section=?').get(section)
  return row && { ...JSON.parse(row.data), revision: row.revision }
}

export function publicBranding(db) {
  const saved = db && get(db, 'branding')
  return saved ? { branding: saved } : {}
}

// Re-evaluate with the same outstanding balances used for checkout on every
// read. Settling, adjusting or reversing a charge updates reminders immediately.
export function read(db, user, balances, now = new Date()) {
  if (!['admin', 'student', 'parent'].includes(user.role)) return {}
  const admin = user.role === 'admin'
  const config = get(db, 'reminders') || defaults
  const today = now.toISOString().slice(0, 10)
  const until = new Date(Date.parse(today) + config.daysBefore * 86400000).toISOString().slice(0, 10)
  const active = db.prepare('SELECT id FROM academic_sessions WHERE active=1').get().id
  const visible = config.enabled && (admin || (user.role === 'student' ? config.students : config.parents))
  const feeIds = visible
    ? balances
        .filter(
          (row) =>
            !row.pending &&
            row.balanceMinor > 0 &&
            (config.allSessions || row.sessionId === active) &&
            (row.dueDate < today ? config.overdue : row.dueDate <= until),
        )
        .map((row) => row.feeId)
    : []
  return {
    ...(admin ? { reminderSettings: config } : {}),
    ...(admin || feeIds.length ? { feeReminders: { today, feeIds, message: config.message } } : {}),
  }
}

export function edit(db, user, method, collection, id, input) {
  if (user.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (method !== 'POST' || id) throw new RequestError('Method not allowed.', 405)
  const brand = collection === 'branding'
  const data = brand ? branding(input) : reminders(input)
  transaction(db, () => {
    if ((get(db, collection)?.revision ?? 0) !== input.revision)
      throw new RequestError('These settings changed. Reload to review the latest settings.', 409)
    db.prepare(
      `INSERT INTO school_settings VALUES (?,1,?)
      ON CONFLICT(section) DO UPDATE SET data=excluded.data,revision=revision+1`,
    ).run(collection, JSON.stringify(data))
    db.prepare('INSERT INTO activity(kind,name,action,time) VALUES (?,?,?,?)').run(
      brand ? 'branding' : 'fee',
      brand ? 'School branding' : 'Fee reminders',
      brand ? 'was updated' : data.enabled ? 'were updated' : 'were paused',
      new Date().toISOString(),
    )
  })
}
