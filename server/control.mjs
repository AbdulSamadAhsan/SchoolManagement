import { transaction, nextId } from './database.mjs'
import { accountFields, RequestError, field } from './validation.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS access_roles(
  id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,grants TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS office_members(
  userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,roleId TEXT NOT NULL REFERENCES access_roles(id),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),revision INTEGER NOT NULL DEFAULT 1
 );
`
// Delegated accounts have distinct IDs and only receive the data needed by
// each selected tool. An unlinked office account never inherits full access.
const grants = {
  people: [
    'Manage directory and sign-ins',
    'students teachers parents classes subjects idcards',
    'students teachers parents classes subjects',
    'students teachers parents classes subjects',
  ],
  attendance: ['Manage student attendance', 'attendance', 'attendance', 'students classes attendance'],
  staff: ['Manage staff attendance', 'staffattendance', 'staffattendance', 'teachers teacherAttendance'],
  academic: [
    'Manage timetable and exams',
    'timetable exams reports',
    'periods exams grading',
    'students classes subjects periods exams attendance gradingScales',
  ],
  calendar: ['Manage school calendar', 'calendar', 'events', 'events'],
  library: [
    'Manage library loans and books',
    'library',
    'books loans reservations',
    'students classes teachers books loans',
  ],
  stores: ['Manage inventory', 'inventory', 'inventory stock', 'inventory'],
  transport: [
    'Manage transport and student routes',
    'transport',
    'routes vehicles riders',
    'students classes routes vehicles riders',
  ],
  billing: [
    'Manage student fees and receipts',
    'fees',
    'fees payments adjustments',
    'fees feeSessionId students classes',
  ],
  finance: [
    'Manage the ledger and view fee receipts and net salary payments',
    'finance approvals',
    'transactions expenses',
    'fees feeSessionId transactions payroll students spending',
  ],
  expenses: ['Submit expense requests', 'approvals', 'expenses', 'spending'],
  approve: ['Review expense requests', 'approvals', 'expenses', 'spending'],
  notices: ['Publish school notices', 'notices', 'notices', 'notices'],
  visitors: ['Manage visitor records', 'visitors', 'visitors', 'visitors'],
  branding: ['Manage school branding', 'branding', 'branding', 'branding'],
  audit: ['Read audit history', 'audit', 'audit', ''],
}
const flatten = (permissions, index) => [
  ...new Set(permissions.flatMap((key) => grants[key][index].split(' ').filter(Boolean))),
]
export function delegation(db, user) {
  if (!user?.id?.startsWith('OFC-')) return null
  const row = db
    .prepare(
      'SELECT r.name,r.grants FROM office_members m JOIN access_roles r ON r.id=m.roleId WHERE m.userId=? AND m.enabled=1',
    )
    .get(user.id)
  if (!row || user.role !== 'admin') throw new RequestError('This account has been paused.', 403)
  const allowed = JSON.parse(row.grants).filter((k) => Object.hasOwn(grants, k))
  return {
    name: row.name,
    allowed,
    pages: flatten(allowed, 1),
    routes: flatten(allowed, 2),
    fields: flatten(allowed, 3),
  }
}
export function authorize(db, user, collection, method, input) {
  const staff = delegation(db, user)
  if (!staff) return
  const deny = () => {
    throw new RequestError('This action is outside your assigned permissions.', 403)
  }
  if (collection === 'fees' && method === 'GET' && staff.allowed.includes('finance')) return
  if (!staff.routes.includes(collection)) deny()
  if (
    collection === 'expenses' &&
    !((method === 'POST' || input.action === 'withdraw') && staff.allowed.includes('finance')) &&
    !staff.allowed.includes(method === 'POST' || input.action === 'withdraw' ? 'expenses' : 'approve')
  )
    deny()
}
export function project(result, staff) {
  if (!staff) return result
  const view = {
    demo: result.demo,
    branding: result.branding,
    user: { ...result.user, customTitle: staff.name, pages: staff.pages },
    classes: [],
    subjects: [],
    students: [],
    teachers: [],
    parents: [],
    activity: [],
    academicSessions: result.academicSessions,
  }
  for (const key of staff.fields) view[key] = result[key]
  if (staff.allowed.includes('library'))
    view.studentlife = { reservations: result.studentlife.reservations, badges: [] }
  if (staff.allowed.includes('finance')) {
    view.payroll = result.payroll
      .filter((p) => p.sessionId === result.feeSessionId && p.status === 'paid')
      .map(({ id, sessionId, month, teacherId, status, paidOn, netMinor, paidName }) => ({
        id,
        sessionId,
        month,
        teacherId,
        status,
        paidOn,
        netMinor,
        paidName,
        reference: '',
      }))
    if (!staff.allowed.includes('billing'))
      view.fees = result.fees.map(({ id, studentId, name, sessionId, payments }) => ({
        id,
        studentId,
        name,
        sessionId,
        payments: payments.map(({ id, amountMinor, date, voided }) => ({
          id,
          amountMinor,
          date,
          voided,
          reference: '',
        })),
      }))
  }
  if (!staff.allowed.includes('people')) {
    for (const key of ['students', 'teachers']) view[key] = view[key].map((s) => ({ ...s, email: '' }))
  }
  return view
}
export function read(db, user) {
  if (user.role !== 'admin' || delegation(db, user)) return {}
  const roles = db
    .prepare('SELECT * FROM access_roles ORDER BY name')
    .all()
    .map((r) => ({ ...r, grants: JSON.parse(r.grants) }))
  const accounts = db
    .prepare(
      `SELECT u.id,u.name,u.email,m.enabled,m.roleId,m.revision FROM office_members m JOIN users u ON u.id=m.userId ORDER BY u.name`,
    )
    .all()
    .map((r) => ({ ...r, enabled: Boolean(r.enabled) }))
  return {
    accessControl: {
      roles,
      accounts,
      options: Object.entries(grants).map(([key, [label]]) => ({ key, label })),
    },
  }
}
function role(db, method, id, input) {
  const current = id && db.prepare('SELECT * FROM access_roles WHERE id=?').get(id)
  if (id && !current) throw new RequestError('Role not found.', 404)
  if (current && current.revision !== input.revision)
    throw new RequestError('Reload the latest role permissions.', 409)
  if (method === 'DELETE') {
    if (db.prepare('SELECT 1 FROM office_members WHERE roleId=?').get(id))
      throw new RequestError('Reassign all staff using this role first.', 409)
    db.prepare('DELETE FROM access_roles WHERE id=?').run(id)
    return
  }
  const name = field(input.name, 'Role name', true, 55)
  if (
    ['admin', 'administrator', 'student', 'teacher', 'parent'].includes(name.toLowerCase()) ||
    db.prepare('SELECT 1 FROM access_roles WHERE name=? AND id<>?').get(name, id || '')
  )
    throw new RequestError('Choose a unique role name.', 409)
  if (
    !Array.isArray(input.grants) ||
    !input.grants.length ||
    !input.grants.every((k) => typeof k === 'string' && Object.hasOwn(grants, k))
  )
    throw new RequestError('Select valid permissions.')
  const selected = JSON.stringify([...new Set(input.grants)])
  if (id) {
    db.prepare('UPDATE access_roles SET name=?,grants=?,revision=revision+1 WHERE id=?').run(
      name,
      selected,
      id,
    )
    db.prepare('DELETE FROM sessions WHERE userId IN (SELECT userId FROM office_members WHERE roleId=?)').run(
      id,
    )
  } else
    db.prepare('INSERT INTO access_roles(id,name,grants) VALUES (?,?,?)').run(
      nextId(db, 'accessrole'),
      name,
      selected,
    )
}
function member(db, id, input) {
  const current =
    id &&
    db
      .prepare('SELECT u.*,m.revision FROM users u JOIN office_members m ON u.id=m.userId WHERE u.id=?')
      .get(id)
  if (id && !current) throw new RequestError('Staff account not found.', 404)
  if (current && current.revision !== input.revision)
    throw new RequestError('Reload the latest staff details.', 409)
  if (
    typeof input.enabled !== 'boolean' ||
    typeof input.roleId !== 'string' ||
    !db.prepare('SELECT 1 FROM access_roles WHERE id=?').get(input.roleId)
  )
    throw new RequestError('Choose a role and account status.')
  const { name, email, password } = accountFields(input, current || {})
  if (!email || !password) throw new RequestError('Enter an email and password.')
  if (current) {
    db.prepare('UPDATE users SET name=?,email=?,password=? WHERE id=?').run(name, email, password, id)
    db.prepare('UPDATE office_members SET roleId=?,enabled=?,revision=revision+1 WHERE userId=?').run(
      input.roleId,
      +input.enabled,
      id,
    )
    db.prepare('DELETE FROM sessions WHERE userId=?').run(id)
    db.prepare('DELETE FROM login_failures WHERE userId=?').run(id)
  } else {
    id = nextId(db, 'officer')
    db.prepare("INSERT INTO users(id,role,name,email,password) VALUES (?,'admin',?,?,?)").run(
      id,
      name,
      email,
      password,
    )
    db.prepare('INSERT INTO office_members(userId,roleId,enabled) VALUES (?,?,?)').run(
      id,
      input.roleId,
      +input.enabled,
    )
  }
}
export function edit(db, user, method, collection, id, input) {
  if (user.role !== 'admin' || delegation(db, user))
    throw new RequestError('Administrator access required.', 403)
  transaction(db, () => {
    if (collection === 'accessroles') role(db, method, id, input)
    else if (collection === 'officers' && method !== 'DELETE') member(db, id, input)
    else throw new RequestError('Method not allowed.', 405)
  })
}
