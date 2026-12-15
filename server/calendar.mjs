import { nextId } from './database.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('event','holiday')),
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL CHECK (endDate >= startDate),
    time TEXT NOT NULL,
    location TEXT NOT NULL,
    details TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS calendar_by_session ON calendar_events (sessionId, startDate, time);
`

export function read(db) {
  return {
    events: db
      .prepare('SELECT * FROM calendar_events ORDER BY startDate, time, name COLLATE NOCASE, id')
      .all(),
  }
}

function eventDetails(value) {
  if (value == null) return ''
  if (typeof value !== 'string') throw new RequestError('Invalid details.')
  const text = value.trim().replace(/\r\n?/g, '\n')
  // Preserve line breaks in notes while enforcing the same limits as a text field.
  field(text.replaceAll('\n', ' '), 'Details', false, 1200)
  return text
}

export function edit(db, method, collection, id, input) {
  if (collection !== 'events') throw new RequestError('Unknown calendar section.', 404)
  const previous = id && db.prepare('SELECT * FROM calendar_events WHERE id=?').get(id)
  if (id && !previous) throw new RequestError('Calendar entry not found.', 404)
  if (method === 'DELETE') {
    db.prepare('DELETE FROM calendar_events WHERE id=?').run(id)
    return { name: previous.name, action: 'was removed from the school calendar' }
  }

  const data = { ...previous, ...input }
  const { id: sessionId, startDate: first, endDate: last } = schoolSession(db, data.sessionId)
  if (previous && previous.sessionId !== sessionId) {
    throw new RequestError('Create a new calendar entry in the other academic session.')
  }
  const name = field(data.name, 'Title', true)
  const type = data.type
  if (type !== 'event' && type !== 'holiday') throw new RequestError('Choose Event or Holiday.')
  const startDate = schoolDate(data.startDate, 'Start date')
  // A single-day event stays a single day when only its start date is changed.
  const endDate =
    input.endDate === undefined && (!previous || previous.startDate === previous.endDate)
      ? startDate
      : schoolDate(data.endDate, 'End date')
  if (endDate < startDate) throw new RequestError('End date cannot be before start date.')
  if (startDate < first || endDate > last) {
    throw new RequestError('Choose dates within the selected academic session.')
  }
  const time = field(data.time, 'Time')
  if (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new RequestError('Enter a valid time in hours and minutes.')
  }
  const location = field(data.location, 'Location')
  const details = eventDetails(data.details)
  const values = [name, type, startDate, endDate, time, location, details]
  if (previous) {
    db.prepare(
      `UPDATE calendar_events SET name=?,type=?,startDate=?,endDate=?,time=?,location=?,details=?
      WHERE id=?`,
    ).run(...values, id)
  } else {
    db.prepare(
      `INSERT INTO calendar_events (id,sessionId,name,type,startDate,endDate,time,location,details)
      VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(nextId(db, 'event'), sessionId, ...values)
  }
  return {
    name,
    action: previous ? 'was updated on the school calendar' : 'was added to the school calendar',
  }
}
