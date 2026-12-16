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
 CREATE TABLE IF NOT EXISTS office_scopes(
   userId TEXT PRIMARY KEY REFERENCES office_members(userId) ON DELETE CASCADE,
   branchId TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT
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
// Membership follows the current roster. Recompute per request so a transfer,
// teacher reassignment or branch edit takes effect for existing sessions.
const branchGrants = new Set(['attendance', 'staff', 'academic', 'billing'])
function validateBranchGrants(allowed) {
  if (!allowed.length || allowed.some((key) => !branchGrants.has(key))) {
    throw new RequestError(
      'Branch accounts can only manage student and staff attendance, timetables, exams and fees.',
      409,
    )
  }
}
function scopeFor(db, branchId) {
  const branch = db.prepare('SELECT name FROM branches WHERE id=?').get(branchId)
  if (!branch) throw new RequestError('Branch access is unavailable.', 403)
  const ids = (sql) =>
    new Set(
      db
        .prepare(sql)
        .all(branchId)
        .map((r) => r.id),
    )
  return {
    name: branch.name,
    classes: ids('SELECT classId AS id FROM branch_classes WHERE branchId=?'),
    teachers: ids('SELECT teacherId AS id FROM branch_teachers WHERE branchId=?'),
    students: ids(
      "SELECT u.id FROM users u JOIN branch_classes b ON b.classId=u.classId WHERE b.branchId=? AND u.role='student'",
    ),
  }
}
function deny() {
  throw new RequestError('This action is outside your assigned permissions.', 403)
}
function authorizeBranch(db, scope, collection, method, input, id) {
  const { students, classes, teachers } = scope
  const allIn = (rows, field, allowed) =>
    Array.isArray(rows) && rows.every((row) => allowed.has(row?.[field]))
  switch (collection) {
    case 'attendance':
      if (!classes.has(input.classId) || !allIn(input.records, 'studentId', students)) deny()
      return
    case 'staffattendance':
      if (!allIn(input.records, 'teacherId', teachers)) deny()
      return
    case 'exams':
    case 'periods': {
      const current = id && db.prepare('SELECT classId FROM ' + collection + ' WHERE id=?').get(id)
      if (id && !classes.has(current?.classId)) deny()
      if (!classes.has(input.classId ?? current?.classId)) deny()
      if (collection === 'exams') {
        if (input.results !== undefined && !allIn(input.results, 'studentId', students)) deny()
        // Reassignments can leave marks from students now at a different branch.
        // Even deleting an exam or changing its maximum could affect those marks.
        if (
          id &&
          !allIn(
            db.prepare('SELECT studentId FROM exam_results WHERE examId=?').all(id),
            'studentId',
            students,
          )
        )
          deny()
      }
      return
    }
    case 'fees':
    case 'payments':
    case 'adjustments': {
      if (collection === 'fees' && method === 'GET') return
      if (input.studentId !== undefined && !students.has(input.studentId)) deny()
      if (collection === 'fees' && !id) {
        if (!students.has(input.studentId)) deny()
        return
      }
      let feeId = id || input.feeId
      if (id && collection !== 'fees') {
        const table = collection === 'payments' ? 'payments' : 'fee_adjustments'
        feeId = db.prepare('SELECT feeId FROM ' + table + ' WHERE id=?').get(id)?.feeId
      }
      if (
        typeof feeId !== 'string' ||
        !students.has(db.prepare('SELECT studentId FROM fees WHERE id=?').get(feeId)?.studentId)
      )
        deny()
      // Only receipts from this fee may enter status changes, including
      // wallet-specific checks that run before normal fee validation.
      if (collection === 'fees' && Array.isArray(input.voidPaymentIds)) {
        const receipt = db.prepare('SELECT 1 FROM payments WHERE id=? AND feeId=?')
        if (input.voidPaymentIds.some((value) => typeof value !== 'string' || !receipt.get(value, feeId)))
          deny()
      }
      return
    }
    default:
      deny()
  }
}
function projectBranch(view, { students, classes, teachers }) {
  view.students = view.students.filter((s) => students.has(s.id))
  view.classes = view.classes.filter((c) => classes.has(c.id))
  view.teachers = view.teachers.filter((t) => teachers.has(t.id)).map((t) => ({ ...t, subjectIds: [] }))
  view.subjects = view.subjects
    .map((s) => ({ ...s, classIds: s.classIds.filter((id) => classes.has(id)) }))
    .filter((s) => s.classIds.length)
  if (view.attendance)
    view.attendance = view.attendance.filter((r) => students.has(r.studentId) && classes.has(r.classId))
  if (view.teacherAttendance)
    view.teacherAttendance = view.teacherAttendance.filter((r) => teachers.has(r.teacherId))
  if (view.fees) view.fees = view.fees.filter((f) => students.has(f.studentId))
  if (view.periods) view.periods = view.periods.filter((p) => classes.has(p.classId))
  if (view.exams)
    view.exams = view.exams
      .filter((e) => classes.has(e.classId))
      .map((e) => ({ ...e, results: e.results.filter((r) => students.has(r.studentId)) }))
}
export function delegation(db, user) {
  if (!user?.id?.startsWith('OFC-')) return null
  const row = db
    .prepare(
      `SELECT r.name,r.grants,s.branchId FROM office_members m JOIN access_roles r ON r.id=m.roleId
       LEFT JOIN office_scopes s ON m.userId=s.userId WHERE m.userId=? AND m.enabled=1`,
    )
    .get(user.id)
  if (!row || user.role !== 'admin') throw new RequestError('This account has been paused.', 403)
  const allowed = JSON.parse(row.grants).filter((k) => Object.hasOwn(grants, k))
  const scope = row.branchId === null ? null : scopeFor(db, row.branchId)
  if (scope) validateBranchGrants(allowed)
  return {
    name: scope ? row.name + ' · ' + scope.name : row.name,
    scope,
    allowed,
    pages: flatten(allowed, 1).filter((p) => !scope || p !== 'reports'),
    routes: flatten(allowed, 2).filter((r) => !scope || r !== 'grading'),
    fields: flatten(allowed, 3).filter(
      (f) => !scope || (f !== 'gradingScales' && (f !== 'attendance' || allowed.includes('attendance'))),
    ),
  }
}
export function authorize(db, user, collection, method, input, id) {
  const staff = delegation(db, user)
  if (!staff) return
  if (collection === 'fees' && method === 'GET' && staff.allowed.includes('finance')) return
  if (!staff.routes.includes(collection)) deny()
  if (staff.scope) return authorizeBranch(db, staff.scope, collection, method, input, id)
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
  if (staff.scope) projectBranch(view, staff.scope)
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
      `SELECT u.id,u.name,u.email,m.enabled,m.roleId,m.revision,s.branchId FROM office_members m JOIN users u ON u.id=m.userId LEFT JOIN office_scopes s ON s.userId=m.userId ORDER BY u.name`,
    )
    .all()
    .map((r) => ({ ...r, enabled: Boolean(r.enabled) }))
  return {
    accessControl: {
      roles,
      accounts,
      options: Object.entries(grants).map(([key, [label]]) => ({
        key,
        label,
        branchAllowed: branchGrants.has(key),
      })),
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
  if (
    id &&
    db
      .prepare('SELECT 1 FROM office_members m JOIN office_scopes s ON s.userId=m.userId WHERE m.roleId=?')
      .get(id)
  )
    validateBranchGrants(input.grants)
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
      .prepare(
        'SELECT u.*,m.revision,s.branchId FROM users u JOIN office_members m ON u.id=m.userId LEFT JOIN office_scopes s ON s.userId=m.userId WHERE u.id=?',
      )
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
  const branchId = input.branchId === undefined ? current?.branchId : input.branchId
  if (branchId !== null && branchId !== undefined && branchId !== '') {
    if (typeof branchId !== 'string' || !db.prepare('SELECT 1 FROM branches WHERE id=?').get(branchId))
      throw new RequestError('Choose an existing branch.')
    validateBranchGrants(
      JSON.parse(db.prepare('SELECT grants FROM access_roles WHERE id=?').get(input.roleId).grants),
    )
  }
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
    if (email !== current.email || password !== current.password)
      db.prepare('DELETE FROM auth_rescue WHERE userId=?').run(id)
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
  if (branchId)
    db.prepare('INSERT OR REPLACE INTO office_scopes(userId,branchId) VALUES (?,?)').run(id, branchId)
  else db.prepare('DELETE FROM office_scopes WHERE userId=?').run(id)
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
