import { randomBytes, createHash } from 'node:crypto'
import { RequestError, field } from './validation.mjs'
export const schema = `
 CREATE TABLE IF NOT EXISTS portfolio_links (
  id TEXT PRIMARY KEY,studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,expires INTEGER NOT NULL,snapshot TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS student_shares ON portfolio_links(studentId,expires);
 CREATE TRIGGER IF NOT EXISTS end_shares_on_exit AFTER INSERT ON inactive_students
 BEGIN DELETE FROM portfolio_links WHERE studentId=NEW.studentId; END;
`
const hash = (token) => createHash('sha256').update(token).digest('hex')
export function exhibit(db, { token }) {
  const link =
    typeof token === 'string' &&
    /^[a-f0-9]{64}$/.test(token) &&
    db
      .prepare('SELECT snapshot,expires FROM portfolio_links WHERE digest=? AND expires>?')
      .get(hash(token), Date.now())
  if (!link) throw new RequestError('This portfolio link has expired or is no longer available.', 404)
  return { ...JSON.parse(link.snapshot), expires: link.expires }
}
function safeUrl(url) {
  if (!url) return ''
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href
  } catch {}
  return ''
}
export function manage(db, user, input) {
  if (user.role !== 'student') throw new RequestError('Access denied.', 403)
  const now = Date.now()
  const list = () =>
    db
      .prepare(
        'SELECT id,expires,snapshot FROM portfolio_links WHERE studentId=? AND expires>? ORDER BY expires',
      )
      .all(user.id, now)
      .map(({ id, expires, snapshot }) => ({
        id,
        expires,
        titles: JSON.parse(snapshot).projects.map((p) => p.name),
      }))
  if (input.action === 'list') return { links: list() }
  if (input.action === 'revoke') {
    if (
      !db
        .prepare('DELETE FROM portfolio_links WHERE id=? AND studentId=?')
        .run(field(input.id, 'Link', true), user.id).changes
    )
      throw new RequestError('Portfolio link not found.', 404)
    return { links: list() }
  }
  if (input.action !== 'create' || input.consent !== true || ![1, 7, 30].includes(input.days))
    throw new RequestError('Confirm what to share and for how long.')
  const { ids } = input
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 20 ||
    ids.some((i) => typeof i !== 'string') ||
    new Set(ids).size !== ids.length
  )
    throw new RequestError('Select 1 to 20 projects.')
  const name = field(input.name, 'Display name', false, 60) || 'Student portfolio'
  const find = db.prepare(
    'SELECT name,category,date,details,url FROM portfolio_projects WHERE id=? AND studentId=?',
  )
  const projects = ids.map((id) => {
    const p = find.get(id, user.id)
    if (!p) throw new RequestError('Project not found.', 404)
    return { ...p, url: safeUrl(p.url) }
  })
  db.prepare('DELETE FROM portfolio_links WHERE expires<=?').run(now)
  if (list().length >= 10) throw new RequestError('Revoke an active link first. You can have up to 10 links.')
  const token = randomBytes(32).toString('hex')
  db.prepare('INSERT INTO portfolio_links VALUES(?,?,?,?,?)').run(
    randomBytes(12).toString('hex'),
    user.id,
    hash(token),
    now + input.days * 86400000,
    JSON.stringify({ name, projects }),
  )
  return { token, links: list() }
}
