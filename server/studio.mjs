import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'
import { primarySchool } from './school-scope.mjs'
export { lectures } from './studio-video.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS grading_rubrics (
   id TEXT PRIMARY KEY,
   teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   title TEXT NOT NULL COLLATE NOCASE,
   criteria TEXT NOT NULL,
   revision INTEGER NOT NULL DEFAULT 1,
   UNIQUE(teacherId,title)
 );
 CREATE TABLE IF NOT EXISTS graded_rubrics (
   submissionId TEXT PRIMARY KEY REFERENCES submission_feedback(submissionId) ON DELETE CASCADE,
   assessment TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS studio_videos (
   id TEXT PRIMARY KEY,
   teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
   title TEXT NOT NULL,
   mime TEXT NOT NULL,
   size INTEGER NOT NULL,
   createdAt TEXT NOT NULL,
   lessonId TEXT UNIQUE REFERENCES live_lessons(id) ON DELETE RESTRICT
 );
 CREATE TABLE IF NOT EXISTS studio_parts (
   videoId TEXT NOT NULL REFERENCES studio_videos(id) ON DELETE CASCADE,
   part INTEGER NOT NULL,
   fileKey TEXT NOT NULL UNIQUE,
   fileSize INTEGER NOT NULL,
   content BLOB,
   PRIMARY KEY(videoId,part)
 );
`
function provider(db) {
  return (
    db.prepare('SELECT mode FROM school').get()?.mode === 'live' &&
    primarySchool(db) &&
    !!process.env.BRAVE_SEARCH_API_KEY
  )
}
export function read(db, user) {
  if (user.role !== 'teacher') return {}
  const rubrics = db
    .prepare('SELECT id,title,criteria,revision FROM grading_rubrics WHERE teacherId=? ORDER BY title')
    .all(user.id)
  return {
    studio: {
      web: provider(db),
      rubrics: rubrics.map(({ criteria, ...r }) => ({ ...r, criteria: JSON.parse(criteria) })),
    },
  }
}
function owned(db, user, id) {
  const current = db
    .prepare('SELECT * FROM grading_rubrics WHERE id=? AND teacherId=?')
    .get(field(id, 'Rubric', true), user.id)
  if (!current) throw new RequestError('Rubric unavailable.', 404)
  return current
}
export function edit(db, user, method, collection, id, input) {
  if (user.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  if (collection !== 'rubrics' || (id ? !['PATCH', 'DELETE'].includes(method) : method !== 'POST'))
    throw new RequestError('Method not allowed.', 405)
  transaction(db, () => {
    if (id && owned(db, user, id).revision !== input.revision)
      throw new RequestError('This rubric has changed. Reload before editing.', 409)
    if (method === 'DELETE') {
      db.prepare('DELETE FROM grading_rubrics WHERE id=?').run(id)
      return
    }
    const title = field(input.title, 'Rubric title', true, 90)
    if (
      db
        .prepare('SELECT 1 FROM grading_rubrics WHERE teacherId=? AND title=? AND id<>?')
        .get(user.id, title, id || '')
    )
      throw new RequestError('Choose another rubric title.', 409)
    if (!Array.isArray(input.criteria) || input.criteria.length < 2 || input.criteria.length > 12)
      throw new RequestError('Include 2 to 12 criteria.')
    const criteria = input.criteria.map((row) => {
      const label = field(row?.label, 'Criterion', true, 100)
      if (!Number.isInteger(row.limit) || row.limit < 1 || row.limit > 99)
        throw new RequestError('Each criterion needs 1 to 99 whole points.')
      return { label, limit: row.limit }
    })
    if (new Set(criteria.map((c) => c.label.toLowerCase())).size !== criteria.length)
      throw new RequestError('Use distinct criteria.')
    if (criteria.reduce((sum, c) => sum + c.limit, 0) !== 100)
      throw new RequestError('Allocate exactly 100 points.')
    if (id)
      db.prepare('UPDATE grading_rubrics SET title=?,criteria=?,revision=revision+1 WHERE id=?').run(
        title,
        JSON.stringify(criteria),
        id,
      )
    else
      db.prepare('INSERT INTO grading_rubrics(id,teacherId,title,criteria) VALUES(?,?,?,?)').run(
        nextId(db, 'rubric'),
        user.id,
        title,
        JSON.stringify(criteria),
      )
  })
}

// Store a snapshot of the chosen template so later edits never rewrite a student's grade.
export function assess(db, user, selection, oldAssessment) {
  const id = field(selection.id, 'Rubric', true)
  let rubric
  if (oldAssessment && oldAssessment.id === id && oldAssessment.revision === selection.revision) {
    rubric = oldAssessment
  } else {
    const row = owned(db, user, id)
    if (row.revision !== selection.revision)
      throw new RequestError('This rubric changed. Refresh before grading.', 409)
    rubric = { id, title: row.title, revision: row.revision, criteria: JSON.parse(row.criteria) }
  }
  const scores = selection.scores
  if (
    !Array.isArray(scores) ||
    scores.length !== rubric.criteria.length ||
    scores.some((n, i) => !Number.isInteger(n) || n < 0 || n > rubric.criteria[i].limit)
  )
    throw new RequestError('Enter a valid whole score for each criterion.')
  return { ...rubric, scores }
}

// Only the teacher-approved query is sent. Never forward a file, identifier or full response.
export async function webcheck(db, user, input, send = fetch) {
  if (user.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  if (!provider(db)) throw new RequestError('Web search is not configured for this school.', 409)
  const query = field(input.query, 'Search text', true, 180)
  if (input.approved !== true || query.length < 8)
    throw new RequestError('Confirm a non-identifying excerpt of at least eight characters.')
  const url = new URL('https://api.search.brave.com/res/v1/web/search')
  url.search = new URLSearchParams({
    q: query,
    count: '8',
    safesearch: 'strict',
    text_decorations: 'false',
    extra_snippets: 'true',
  }).toString()
  let payload
  try {
    const response = await send(url, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': process.env.BRAVE_SEARCH_API_KEY },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error()
    payload = await response.json()
  } catch {
    throw new RequestError('Web search is unavailable. Please try again.', 502)
  }
  const sources = []
  if (Array.isArray(payload?.web?.results))
    for (const result of payload.web.results.slice(0, 8)) {
      let link
      try {
        link = new URL(result.url)
      } catch {
        continue
      }
      if (link.protocol !== 'https:' || link.username || link.password || link.href.length > 2048) continue
      const lines = [
        result.description,
        ...(Array.isArray(result.extra_snippets) ? result.extra_snippets : []),
      ].filter((v) => typeof v === 'string')
      const text = lines
        .join(' ')
        .slice(0, 5000)
        .replace(/<[^>]*>/g, ' ')
      if (text)
        sources.push({ url: link.href, title: String(result.title || link.hostname).slice(0, 140), text })
    }
  return { sources }
}
