import { nextId, transaction } from './database.mjs'
import { accountFields, field, RequestError } from './validation.mjs'
import { readTransport } from './transport.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS transporter_accounts(
   userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
   enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)),
   phone TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS transporter_routes(
   userId TEXT NOT NULL REFERENCES transporter_accounts(userId) ON DELETE CASCADE,
   routeId TEXT PRIMARY KEY REFERENCES routes(id) ON DELETE CASCADE
 );
 CREATE INDEX IF NOT EXISTS routes_by_transporter ON transporter_routes(userId);
 CREATE TRIGGER IF NOT EXISTS transporter_profile_edit AFTER UPDATE OF name,email,password ON users
 WHEN NEW.role='transporter' AND (OLD.name IS NOT NEW.name OR OLD.email IS NOT NEW.email OR OLD.password IS NOT NEW.password)
 BEGIN
   UPDATE transporter_accounts SET revision=revision+1 WHERE userId=NEW.id;
 END;
 CREATE TRIGGER IF NOT EXISTS start_transport_assignment AFTER INSERT ON transporter_routes
 BEGIN
   DELETE FROM bus_positions WHERE routeId=NEW.routeId;
 END;
 CREATE TRIGGER IF NOT EXISTS release_transport_route AFTER DELETE ON transporter_routes
 BEGIN
   DELETE FROM bus_positions WHERE routeId=OLD.routeId;
   UPDATE transporter_accounts SET revision=revision+1 WHERE userId=OLD.userId;
 END;
`

export function enabled(db, id) {
  return !!db.prepare('SELECT 1 FROM transporter_accounts WHERE userId=? AND enabled=1').get(id)
}
function assigned(db, id) {
  return db
    .prepare('SELECT routeId FROM transporter_routes WHERE userId=? ORDER BY routeId')
    .all(id)
    .map((r) => r.routeId)
}

// Only full administrators may list or provision accounts. The operator gets
// a separate, minimal projection and never receives another operator's profile.
export function read(db, user) {
  if (user.role === 'admin' && !user.id.startsWith('OFC-')) {
    const rows = db
      .prepare(
        `SELECT u.id,u.name,u.email,a.phone,a.enabled,a.revision
      FROM transporter_accounts a JOIN users u ON u.id=a.userId WHERE u.role='transporter' ORDER BY u.rowid`,
      )
      .all()
    return {
      transporters: rows.map((row) => ({ ...row, enabled: !!row.enabled, routeIds: assigned(db, row.id) })),
    }
  }
  if (user.role !== 'transporter') return {}
  if (!enabled(db, user.id)) throw new RequestError('This transporter account is disabled.', 403)
  const { routes, riders, vehicles } = readTransport(db, user.id)
  const students = db
    .prepare(
      `SELECT u.id,u.name,'' email,NULL classId FROM users u
   JOIN riders b ON b.studentId=u.id JOIN stops s ON s.id=b.stopId
   JOIN active_transporters tr ON tr.routeId=s.routeId
   WHERE tr.userId=? AND u.role='student' ORDER BY u.name,u.id`,
    )
    .all(user.id)
  return { routes, riders, vehicles, students }
}

const keys = new Set(['name', 'email', 'password', 'phone', 'enabled', 'routeIds', 'revision'])
export function edit(db, user, method, collection, id, input) {
  if (user.role !== 'admin' || user.id.startsWith('OFC-'))
    throw new RequestError('Administrator access required.', 403)
  if (collection !== 'transporters' || (id ? method !== 'PATCH' : method !== 'POST'))
    throw new RequestError('Use Edit to manage or disable a transporter.', 405)
  if (Object.keys(input).some((k) => !keys.has(k))) throw new RequestError('Unexpected transporter field.')
  return transaction(db, () => {
    const current =
      id &&
      db
        .prepare(
          `SELECT u.id,u.name,u.email,u.password,a.phone,a.enabled,a.revision
    FROM users u JOIN transporter_accounts a ON a.userId=u.id WHERE u.role='transporter' AND u.id=?`,
        )
        .get(id)
    if (id && !current) throw new RequestError('Transporter not found.', 404)
    if (current && input.revision !== current.revision)
      throw new RequestError('This account changed. Refresh and check the route assignments.', 409)
    const { name, email, password } = accountFields(input, current || {}, db)
    if (!email || !password) throw new RequestError('Provide an email and a six-character password.')
    const active = input.enabled === undefined ? (current ? !!current.enabled : true) : input.enabled
    if (typeof active !== 'boolean') throw new RequestError('Choose whether this account is enabled.')
    const phone = field(input.phone === undefined ? current?.phone : input.phone, 'Phone', false, 32)
    const previous = current ? assigned(db, id) : []
    const routes = input.routeIds === undefined ? (active ? previous : []) : input.routeIds
    if (
      !Array.isArray(routes) ||
      new Set(routes).size !== routes.length ||
      routes.some((r) => typeof r !== 'string' || !/^RTE-\d+$/.test(r))
    )
      throw new RequestError('Choose each route once.')
    if (!active && routes.length) throw new RequestError('Disabled transporters cannot hold routes.')
    for (const routeId of routes) {
      const route = db
        .prepare(
          'SELECT r.id,t.userId FROM routes r LEFT JOIN transporter_routes t ON t.routeId=r.id WHERE r.id=?',
        )
        .get(routeId)
      if (!route) throw new RequestError('Choose a current route.', 404)
      if (route.userId && route.userId !== id)
        throw new RequestError(
          'That route already has a transporter. Release it from the other account first.',
          409,
        )
    }
    const credentials = current && (current.email !== email || current.password !== password)
    if (current) {
      db.prepare('UPDATE users SET name=?,email=?,password=? WHERE id=?').run(name, email, password, id)
      if (!active || credentials) {
        db.prepare('DELETE FROM sessions WHERE userId=?').run(id)
        db.prepare('DELETE FROM auth_pending WHERE userId=?').run(id)
        db.prepare('DELETE FROM auth_email WHERE userId=?').run(id)
        if (credentials) {
          db.prepare('DELETE FROM auth_rescue WHERE userId=?').run(id)
          db.prepare('DELETE FROM login_failures WHERE userId=?').run(id)
        }
        db.prepare(
          'DELETE FROM bus_positions WHERE routeId IN(SELECT routeId FROM active_transporters WHERE userId=?)',
        ).run(id)
      }
      for (const route of previous)
        if (!routes.includes(route))
          db.prepare('DELETE FROM transporter_routes WHERE routeId=? AND userId=?').run(route, id)
      db.prepare('UPDATE transporter_accounts SET phone=?,enabled=?,revision=? WHERE userId=?').run(
        phone,
        Number(active),
        current.revision + 1,
        id,
      )
    } else {
      id = nextId(db, 'transporter')
      db.prepare("INSERT INTO users(id,role,name,email,password) VALUES (?,'transporter',?,?,?)").run(
        id,
        name,
        email,
        password,
      )
      db.prepare('INSERT INTO transporter_accounts(userId,enabled,phone) VALUES(?,?,?)').run(
        id,
        Number(active),
        phone,
      )
    }
    const insert = db.prepare('INSERT INTO transporter_routes(userId,routeId) VALUES(?,?)')
    for (const route of routes) if (!previous.includes(route)) insert.run(id, route)
    const change = !current
      ? 'was added as a transporter'
      : !active
        ? 'had transporter access disabled'
        : !current.enabled
          ? 'had transporter access enabled'
          : 'had transporter details updated'
    db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('transport',?,?,?)").run(
      name,
      change,
      new Date().toISOString(),
    )
  })
}
