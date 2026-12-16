import { AsyncLocalStorage } from 'node:async_hooks'
import { RequestError, field } from './validation.mjs'
import { schoolDate } from './academics.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS audit_events(
    number INTEGER PRIMARY KEY AUTOINCREMENT, time TEXT NOT NULL,
    actorId TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL,
    resource TEXT NOT NULL, operation TEXT NOT NULL, target TEXT NOT NULL,
    changes TEXT NOT NULL, outcome TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS audit_time ON audit_events(time);
  CREATE INDEX IF NOT EXISTS audit_actor ON audit_events(actorId,number);
  CREATE TRIGGER IF NOT EXISTS audit_read_only BEFORE UPDATE ON audit_events BEGIN
    SELECT RAISE(ABORT,'Audit entries are immutable');
  END;
  CREATE TRIGGER IF NOT EXISTS audit_keep BEFORE DELETE ON audit_events BEGIN
    SELECT RAISE(ABORT,'Audit entries are immutable');
  END;
`

const scope = new AsyncLocalStorage()
export function trackCreated(id) {
  scope.getStore()?.push(id)
}
const keys = new Set(
  'name classId routeId routeIds stopId studentId teacherId sessionId subjectId parentId studentIds subjectIds classIds date startDate endDate type title dueDate active status amountMinor amount paidMinor revision email role grants roleId additionalRoleIds enabled room adjustments category permissions records results method reason response decision bookId grade score'.split(
    ' ',
  ),
)
const actions = new Set(
  'switch create update delete approve withdraw decline reject submit publish close open release enable disable verify pause configure void reopen issue revoke graduate transfer enroll checkin checkout accept cancel apply start stop resolve return'.split(
    ' ',
  ),
)

// Record identities, operation, field names and affected IDs. Never store request
// bodies, passwords, upload contents, messages, GPS samples or phone numbers.
function log(db, actor, path, method, input, created, outcome) {
  const [, , resource, id] = path.split('/')
  const ids = new Set(id ? [id] : [])
  for (const key of [
    'studentId',
    'teacherId',
    'subjectId',
    'classId',
    'routeId',
    'stopId',
    'sessionId',
    'feeId',
    'roleId',
    'userId',
    'requestId',
    'bookId',
  ]) {
    const value = input[key]
    if (typeof value === 'string' && /^[A-Z]{2,5}-\d{1,10}$/.test(value)) ids.add(value)
  }
  for (const key of created) ids.add(key)
  const operation =
    resource === 'login'
      ? 'Sign in'
      : resource === 'logout'
        ? 'Sign out'
        : actions.has(input.action)
          ? input.action
          : method === 'DELETE'
            ? 'delete'
            : method === 'PATCH'
              ? 'update'
              : 'save'
  const changes = [
    'login',
    'logout',
    'tracking',
    'chat',
    'messages',
    'apply',
    'security',
    'coach',
    'webcheck',
    'lectures',
    'dispatch',
  ].includes(resource)
    ? ''
    : Object.keys(input)
        .filter((k) => keys.has(k))
        .map((k) => (Array.isArray(input[k]) ? k + ' (' + input[k].length + ')' : k))
        .join(', ')
  // Restricted referrals must not associate a student with the safeguarding team in a general audit.
  if (resource === 'safeguarding') ids.clear()
  const idsText = [...ids].slice(0, 12).join(', ') + (ids.size > 12 ? ' +' + (ids.size - 12) + ' more' : '')
  db.prepare(
    'INSERT INTO audit_events(time,actorId,actor,role,resource,operation,target,changes,outcome) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(
    new Date().toISOString(),
    actor?.id || '',
    actor?.name || 'Applicant',
    actor?.roleName || actor?.customTitle || actor?.role || 'public',
    resource,
    operation,
    idsText,
    changes,
    outcome,
  )
}

export async function trace(db, actor, path, method, input, run) {
  if (
    method === 'GET' ||
    path === '/api/audit' ||
    path === '/api/assistant' ||
    path === '/api/insights' ||
    (path === '/api/security' && input.action === 'status') ||
    (path === '/api/showcase' && input.action === 'list') ||
    (path === '/api/lectures' && ['read', 'part', 'list'].includes(input.action))
  )
    return run()
  const created = []
  return scope.run(created, async () => {
    let result
    try {
      result = await run()
    } catch (error) {
      if (
        actor &&
        (path === '/api/login' || path === '/api/account') &&
        error instanceof RequestError &&
        error.status === 401
      )
        log(db, actor, path, method, input, [], 'Rejected')
      if (error?.errcode === 787)
        throw new RequestError('This record is referenced by another school record.', 409)
      throw error
    }
    if (path === '/api/login') actor = result.user
    if (actor || path === '/api/apply') log(db, actor, path, method, input, created, 'Success')
    return result
  })
}

export function listAudit(db, input) {
  const from = input.from ? schoolDate(input.from) : '0001-01-01'
  const to = input.to ? schoolDate(input.to) : '9999-12-31'
  if (to < from) throw new RequestError('Choose a valid date range.')
  const query = field(input.search, 'Search', false, 100).toLowerCase()
  const resource = field(input.resource, 'Module', false, 50)
  const before = input.before ?? Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(before) || before <= 0) throw new RequestError('Invalid audit page.')
  const events = db
    .prepare(
      `SELECT * FROM audit_events WHERE number<? AND time BETWEEN ? AND ?
    AND (?='' OR resource=?) AND instr(lower(actorId||' '||actor||' '||role||' '||operation||' '||target||' '||outcome||' '||changes||' '||resource),?)>0
    ORDER BY number DESC LIMIT 51`,
    )
    .all(before, from, to + 'T23:59:59.999Z', resource, resource, query)
  const resources = db
    .prepare('SELECT DISTINCT resource FROM audit_events ORDER BY resource')
    .all()
    .map((r) => r.resource)
  return { events: events.slice(0, 50), more: events.length > 50, resources }
}
