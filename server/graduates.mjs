import * as transcripts from './transcripts.mjs'
import { field, RequestError } from './validation.mjs'
import { transaction } from './database.mjs'
import { delegation } from './control.mjs'
export const schema = `
CREATE TABLE IF NOT EXISTS alumni_logins(userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,alumnus TEXT UNIQUE NOT NULL REFERENCES alumni(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS alumni_requests(id INTEGER PRIMARY KEY AUTOINCREMENT,userId TEXT NOT NULL,alumnus TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL,response TEXT,responded TEXT);
${transcripts.schema}`
function accounts(db) {
  return db
    .prepare(
      `SELECT u.id,u.name,u.email,l.alumnus FROM office_members m JOIN users u ON m.userId=u.id
 JOIN access_roles r ON r.id=m.roleId LEFT JOIN alumni_logins l ON l.userId=m.userId
 WHERE m.enabled=1 AND r.grants='["graduates"]' ORDER BY u.name`,
    )
    .all()
}
function member(db, user) {
  return user.role === 'admin' && delegation(db, user)?.allowed.includes('graduates')
}
const admin = (user) => user.role === 'admin' && !user.id.startsWith('OFC-')
export function read(db, user) {
  if (admin(user))
    return {
      graduates: {
        accounts: accounts(db),
        roster: db.prepare('SELECT id,name,className,year FROM alumni ORDER BY year DESC,name').all(),
        requests: transcripts.metadata(
          db,
          db
            .prepare(
              'SELECT q.*,a.name FROM alumni_requests q JOIN alumni a ON a.id=q.alumnus ORDER BY q.id DESC',
            )
            .all(),
        ),
      },
    }
  if (!member(db, user)) return {}
  const profile = db
    .prepare(
      'SELECT a.id,a.name,a.className,a.year,a.phone,a.email,a.occupation,a.revision FROM alumni a JOIN alumni_logins l ON l.alumnus=a.id WHERE l.userId=?',
    )
    .get(user.id)
  return {
    graduates: {
      profile,
      requests: profile
        ? transcripts.metadata(
            db,
            db
              .prepare('SELECT * FROM alumni_requests WHERE userId=? AND alumnus=? ORDER BY id DESC')
              .all(user.id, profile.id),
          )
        : [],
    },
  }
}
export function edit(db, user, method, collection, id, input) {
  if (method !== 'POST' || id) throw new RequestError('Invalid method.', 405)
  transaction(db, () => {
    if (['issue', 'revoke'].includes(input.action)) return transcripts.change(db, user, input)
    if (admin(user)) {
      if (input.action === 'link') {
        const current = accounts(db).find((a) => a.id === input.userId)
        if (!current || input.previous !== current.alumnus)
          throw new RequestError('Refresh the member list.', 409)
        if (
          input.alumnus &&
          !db.prepare('SELECT 1 FROM alumni WHERE id=?').get(field(input.alumnus, 'Graduate', true))
        )
          throw new RequestError('Select an existing graduate.')
        if (
          input.alumnus &&
          db
            .prepare('SELECT 1 FROM alumni_logins WHERE alumnus=? AND userId<>?')
            .get(input.alumnus, current.id)
        )
          throw new RequestError('This record already has an account.', 409)
        db.prepare('DELETE FROM alumni_logins WHERE userId=?').run(current.id)
        if (input.alumnus) db.prepare('INSERT INTO alumni_logins VALUES(?,?)').run(current.id, input.alumnus)
        db.prepare('DELETE FROM sessions WHERE userId=?').run(current.id)
        return
      }
      if (
        input.action === 'respond' &&
        Number.isInteger(input.request) &&
        db
          .prepare('UPDATE alumni_requests SET response=?,responded=? WHERE id=? AND response IS NULL')
          .run(field(input.response, 'Response', true, 1000), new Date().toISOString(), input.request).changes
      )
        return
      throw new RequestError('Select a pending request or an account.', 409)
    }
    if (!member(db, user)) throw new RequestError('Alumni account required.', 403)
    const profile = read(db, user).graduates.profile
    if (!profile || input.alumnus !== profile.id)
      throw new RequestError('Ask the school to link your graduate record.', 403)
    if (input.action === 'profile') {
      const email = field(input.email, 'Contact email', false, 254)
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError('Enter a valid email.')
      if (input.revision !== profile.revision)
        throw new RequestError('The record changed. Reload first.', 409)
      db.prepare('UPDATE alumni SET email=?,phone=?,occupation=?,revision=revision+1 WHERE id=?').run(
        email || null,
        field(input.phone, 'Phone', false, 35),
        field(input.occupation, 'Occupation'),
        profile.id,
      )
    } else if (input.action === 'request') {
      db.prepare('INSERT INTO alumni_requests(userId,alumnus,detail,created) VALUES(?,?,?,?)').run(
        user.id,
        profile.id,
        field(input.detail, 'Request', true, 1000),
        new Date().toISOString(),
      )
    } else throw new RequestError('Choose a valid alumni action.')
  })
}
