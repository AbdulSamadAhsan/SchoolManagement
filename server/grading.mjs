import { schoolSession } from './academics.mjs'
import { RequestError, field } from './validation.mjs'

// Thresholds are inclusive. Store hundredths of one percentage point.
export const schema = `
  CREATE TABLE IF NOT EXISTS grading_bands (
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
    grade TEXT COLLATE NOCASE NOT NULL,
    threshold INTEGER NOT NULL CHECK (threshold BETWEEN 0 AND 10000),
    PRIMARY KEY (sessionId, threshold),
    UNIQUE (sessionId, grade)
  );
`

const defaults = [
  { grade: 'A', min: 90 },
  { grade: 'B', min: 80 },
  { grade: 'C', min: 70 },
  { grade: 'D', min: 60 },
  { grade: 'F', min: 0 },
]

export function read(db) {
  const sessions = db.prepare('SELECT id FROM academic_sessions ORDER BY rowid').all()
  const grouped = new Map(sessions.map(({ id }) => [id, []]))
  const rows = db.prepare('SELECT * FROM grading_bands ORDER BY sessionId, threshold DESC').all()
  for (const row of rows) {
    grouped.get(row.sessionId).push({ grade: row.grade, min: row.threshold / 100 })
  }
  const gradingScales = Array.from(grouped, ([sessionId, bands]) => ({
    sessionId,
    bands: bands.length ? bands : defaults.map((band) => ({ ...band })),
  }))
  return { gradingScales }
}

function validate(bands) {
  if (!Array.isArray(bands) || bands.length < 2 || bands.length > 30) {
    throw new RequestError('Use between 2 and 30 grades.')
  }
  const names = new Set()
  const cutoffs = new Set()
  const rows = bands.map((band) => {
    const grade = field(band?.grade, 'Grade', true, 12)
    const key = grade.normalize().toLowerCase()
    if (names.has(key)) throw new RequestError('Give each grade a different label.')
    names.add(key)
    const min = band.min
    if (!Number.isFinite(min) || min < 0 || min > 100 || Number(min.toFixed(2)) !== min) {
      throw new RequestError('Use percentages from 0 to 100 with at most two decimal places.')
    }
    const threshold = Math.round(min * 100)
    if (cutoffs.has(threshold)) throw new RequestError('Give each grade a different minimum percentage.')
    cutoffs.add(threshold)
    return { grade, threshold }
  })
  if (!cutoffs.has(0)) throw new RequestError('Include a minimum of 0% for the lowest grade.')
  return rows
}

export function edit(db, method, collection, id, input) {
  if (collection !== 'grading' || method !== 'POST' || id) {
    throw new RequestError('Save the grading scale for an academic session.', 405)
  }
  const session = schoolSession(db, input.sessionId)
  const reset = input.bands === null
  const rows = reset ? [] : validate(input.bands)
  db.prepare('DELETE FROM grading_bands WHERE sessionId=?').run(session.id)
  const insert = db.prepare('INSERT INTO grading_bands (sessionId, grade, threshold) VALUES (?, ?, ?)')
  for (const { grade, threshold } of rows) insert.run(session.id, grade, threshold)
  return {
    name: session.name,
    action: reset ? 'returned to the default grading scale' : 'has a new grading scale',
  }
}
