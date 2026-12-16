import { primarySchool } from './school-scope.mjs'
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
 CREATE TABLE IF NOT EXISTS branch_only_roles(
   roleId TEXT PRIMARY KEY REFERENCES access_roles(id) ON DELETE CASCADE
 );
`
// Delegated accounts have distinct IDs and only receive the data needed by
// each selected tool. An unlinked office account never inherits full access.
const grants = {
  oversight: ['View attendance, exam and fee summaries', 'oversight', '', ''],
  reports: [
    'View and print student reports',
    'reports',
    '',
    'students classes subjects exams attendance gradingScales',
  ],
  people: [
    'Manage directory and sign-ins',
    'students teachers parents classes subjects idcards',
    'students teachers parents classes subjects',
    'students teachers parents classes subjects',
  ],
  attendance: [
    'Manage student attendance',
    'attendance',
    'attendance',
    'students classes attendance approvedLeave',
  ],
  staff: ['Manage staff attendance', 'staffattendance', 'staffattendance', 'teachers teacherAttendance'],
  academic: [
    'Manage timetable and exams',
    'timetable exams reports',
    'periods exams grading',
    'students classes subjects periods exams attendance gradingScales',
  ],
  exam: [
    'Manage exams, results and grading scales',
    'exams reports',
    'exams grading',
    'students classes subjects exams attendance gradingScales',
  ],
  assessment: [
    'Review and release results and handle rechecks',
    'assessment',
    'assessment',
    'assessment exams subjects classes students gradingScales',
  ],
  admissionView: ['View applications', 'admissions', '', 'classes admissions'],
  admissions: ['Create, edit and remove applications', 'admissions', 'admissions', 'classes admissions'],
  documents: ['Download and review admission documents', 'admissions', 'intakefile', 'classes admissions'],
  enroll: ['Decide applications and enroll students', 'admissions', 'admissions', 'classes admissions'],
  personnel: ['Manage personnel records', 'personnel', 'personnel', 'personnel teachers'],
  recruitmentView: ['View vacancies and applicants', 'recruitment', '', 'vacancies applicants'],
  recruitment: [
    'Manage vacancies and hire applicants',
    'recruitment',
    'vacancies applicants',
    'vacancies applicants',
  ],
  payrollView: ['View payslips', 'payroll', '', 'teachers teacherAttendance payroll'],
  payroll: [
    'Prepare, edit and delete unpaid payslips',
    'payroll',
    'payroll',
    'teachers teacherAttendance payroll',
  ],
  salaryReview: [
    'Confirm manual salary payments',
    'payroll',
    'payroll',
    'teachers teacherAttendance payroll',
  ],
  hostelView: [
    'View hostel rooms and stay history',
    'hostel',
    '',
    'students classes campusRooms campusStays',
  ],
  beds: [
    'Manage hostel rooms, beds and stays',
    'hostel',
    'rooms stays',
    'students classes campusRooms campusStays',
  ],
  residence: [
    'Record hostel roll calls and incidents',
    'wellbeing',
    'wellbeing',
    'wellbeing students classes campusRooms campusStays',
  ],
  clinic: ['Manage confidential clinic records', 'wellbeing', 'wellbeing', 'wellbeing students classes'],
  counseling: [
    'Manage confidential counseling cases',
    'wellbeing',
    'wellbeing',
    'wellbeing students classes',
  ],
  discipline: ['Manage student discipline', 'wellbeing', 'wellbeing', 'wellbeing students classes'],
  calendar: ['Manage school calendar', 'calendar', 'events', 'events'],
  library: [
    'Manage library loans and books',
    'library',
    'books loans reservations',
    'students classes teachers books loans',
  ],
  stores: ['Manage inventory', 'inventory', 'inventory stock', 'inventory'],
  purchasing: ['Manage purchasing', 'purchasing', 'purchasing', 'purchasing inventory'],
  transport: [
    'Manage transport and student routes',
    'transport',
    'routes vehicles riders',
    'students classes routes vehicles riders',
  ],
  fleet: ['Manage fleet upkeep', 'fleet', 'fleet', 'fleet'],
  journeys: [
    'View live routes and review transport reports',
    'tracking transportReports',
    'tracking transportreports',
    'connect transportReports',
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
  graduates: ['Use the alumni portal only', 'graduates', 'graduates', 'graduates'],
  network: ['Manage schools', 'network', 'network', 'network'],
}
// These are templates. They never add staff or alter an existing school's roles.
// Saving a template creates an ordinary role whose changes revoke current sessions.
const presets = [
  ['Super Admin', 'network'],
  ['Principal', 'oversight reports approve'],
  ['Vice principal', 'oversight reports academic attendance discipline'],
  ['Branch manager', 'oversight reports attendance staff academic billing admissions documents enroll', true],
  ['HR manager', 'personnel staff recruitment payroll salaryReview'],
  ['Admissions officer', 'admissions documents enroll'],
  ['Exam controller', 'exam assessment'],
  ['Hostel warden', 'beds residence'],
  ['School nurse', 'clinic'],
  ['School counselor', 'counseling'],
  ['Transport coordinator', 'transport fleet journeys'],
  ['Librarian', 'library'],
  ['Accountant', 'finance billing'],
  ['Fee cashier', 'billing'],
  ['Receptionist', 'visitors'],
  ['Inventory officer', 'stores'],
  ['Purchasing officer', 'purchasing stores expenses'],
  ['Auditor', 'audit'],
  ['Alumni member', 'graduates'],
].map(([name, keys, branchRequired = false]) => ({
  id: 'preset:' + name.toLowerCase().replaceAll(' ', '-'),
  name,
  grants: keys.split(' '),
  branchRequired,
}))

const flatten = (permissions, index) => [
  ...new Set(permissions.flatMap((key) => grants[key][index].split(' ').filter(Boolean))),
]
// Membership follows the current roster. Recompute per request so a transfer,
// teacher reassignment or branch edit takes effect for existing sessions.
const branchGrants = new Set([
  'attendance',
  'staff',
  'academic',
  'billing',
  'reports',
  'oversight',
  'admissionView',
  'admissions',
  'documents',
  'enroll',
  'payrollView',
  'payroll',
  'salaryReview',
])
function validateBranchGrants(allowed) {
  if (!allowed.length || allowed.some((key) => !branchGrants.has(key))) {
    throw new RequestError('Only permissions marked for branch access can be used with a single branch.', 409)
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
    case 'payroll': {
      const teacherId = id
        ? db.prepare('SELECT teacherId FROM payroll WHERE id=?').get(id)?.teacherId
        : input.teacherId
      if (!teachers.has(teacherId) || (input.teacherId !== undefined && input.teacherId !== teacherId)) deny()
      return
    }
    case 'admissions':
    case 'intakefile': {
      const current =
        id &&
        db
          .prepare(
            collection === 'intakefile'
              ? 'SELECT a.classId,a.studentId FROM admissions a JOIN intake_documents d ON d.admissionId=a.id WHERE d.id=?'
              : 'SELECT classId,studentId FROM admissions WHERE id=?',
          )
          .get(id)
      if (id && (!classes.has(current?.classId) || (current.studentId && !students.has(current.studentId))))
        deny()
      // A branch cannot import an application from elsewhere, move it out of
      // scope or admit a student without an assigned class.
      if (!classes.has(input.classId === undefined ? current?.classId : input.classId)) deny()
      return
    }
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
  if (view.approvedLeave) view.approvedLeave = view.approvedLeave.filter((r) => students.has(r.studentId))
  if (view.teacherAttendance)
    view.teacherAttendance = view.teacherAttendance.filter((r) => teachers.has(r.teacherId))
  if (view.payroll) view.payroll = view.payroll.filter((p) => teachers.has(p.teacherId))
  if (view.admissions)
    view.admissions = view.admissions.filter(
      (a) => classes.has(a.classId) && (!a.studentId || students.has(a.studentId)),
    )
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
      `SELECT r.name,r.grants,s.branchId,b.roleId AS restricted FROM office_members m JOIN access_roles r ON r.id=m.roleId
       LEFT JOIN branch_only_roles b ON b.roleId=r.id
       LEFT JOIN office_scopes s ON m.userId=s.userId WHERE m.userId=? AND m.enabled=1`,
    )
    .get(user.id)
  if (!row || user.role !== 'admin') throw new RequestError('This account has been paused.', 403)
  const allowed = JSON.parse(row.grants)
  if (
    !Array.isArray(allowed) ||
    !allowed.length ||
    allowed.some((key) => typeof key !== 'string' || !Object.hasOwn(grants, key))
  )
    deny()
  if ((allowed.includes('graduates') || allowed.includes('network')) && allowed.length !== 1) deny()
  if (allowed.includes('network') && !primarySchool(db)) deny()
  const scope = row.branchId === null ? null : scopeFor(db, row.branchId)
  if (row.restricted && !scope) deny()
  if (scope) validateBranchGrants(allowed)
  return {
    name: scope ? row.name + ' · ' + scope.name : row.name,
    scope,
    allowed,
    pages: flatten(allowed, 1).filter((p) => !scope || p !== 'reports' || allowed.includes('reports')),
    routes: flatten(allowed, 2).filter((r) => !scope || r !== 'grading'),
    fields: flatten(allowed, 3).filter(
      (f) =>
        !scope ||
        allowed.includes('reports') ||
        (f !== 'gradingScales' && (f !== 'attendance' || allowed.includes('attendance'))),
    ),
  }
}
export function authorize(db, user, collection, method, input, id) {
  const staff = delegation(db, user)
  if (!staff) return
  if (collection === 'fees' && method === 'GET' && staff.allowed.includes('finance')) return
  if (!staff.routes.includes(collection)) deny()
  if (collection === 'tracking' && method !== 'GET') deny()
  if (collection === 'transportreports' && method !== 'PATCH') deny()
  if (collection === 'admissions') {
    const decision = method === 'PATCH' && ['enroll', 'decline', 'reopen'].includes(input.action)
    if (!staff.allowed.includes(decision ? 'enroll' : 'admissions')) deny()
  }
  if (collection === 'payroll') {
    const payment = method === 'PATCH' && input.status === 'paid'
    if (!staff.allowed.includes(payment ? 'salaryReview' : 'payroll')) deny()
  }
  if (staff.scope) return authorizeBranch(db, staff.scope, collection, method, input, id)
  if (
    collection === 'expenses' &&
    !((method === 'POST' || input.action === 'withdraw') && staff.allowed.includes('finance')) &&
    !staff.allowed.includes(method === 'POST' || input.action === 'withdraw' ? 'expenses' : 'approve')
  )
    deny()
}
// Only aggregate counts go to a summary reader. Reuse the same branch filter
// as the operational pages, including both sides of historical transfers.
function oversight(result, scope) {
  const data = { ...result }
  if (scope) projectBranch(data, scope)
  const sessionId = data.feeSessionId
  const scopedClasses = [...data.classes]
  if (!scope && data.students.some((student) => !student.classId))
    scopedClasses.push({ id: '', name: 'Unassigned' })
  const groups = new Map(
    scopedClasses.map(({ id, name }) => [
      id,
      {
        id,
        name,
        students: 0,
        present: 0,
        marked: 0,
        exams: 0,
        total: 0,
        scores: 0,
        billedMinor: 0,
        paidMinor: 0,
      },
    ]),
  )
  const studentGroups = new Map()
  for (const student of data.students) {
    const group = groups.get(student.classId || '')
    if (!group) continue
    group.students++
    studentGroups.set(student.id, group)
  }
  for (const { studentId, amountMinor, payments } of data.fees) {
    const group = studentGroups.get(studentId)
    if (!group) continue
    group.billedMinor += amountMinor
    for (const payment of payments) if (!payment.voided) group.paidMinor += payment.amountMinor
  }
  for (const row of data.attendance) {
    const group = groups.get(row.classId)
    if (!group || row.sessionId !== sessionId || row.status === 'excused') continue
    group.marked++
    if (row.status !== 'absent') group.present++
  }
  for (const exam of data.exams) {
    const group = groups.get(exam.classId)
    if (!group || exam.sessionId !== sessionId) continue
    group.exams++
    for (const score of exam.results) {
      group.total += (100 * score.marks) / exam.totalMarks
      group.scores++
    }
  }
  const staff = data.teacherAttendance.filter(
    (row) => row.sessionId === sessionId && row.status !== 'excused',
  )
  return {
    scope: scope?.name || 'All branches',
    sessionId,
    classes: [...groups.values()].map(({ total, scores, ...row }) => ({
      ...row,
      average: scores ? Math.round((100 * total) / scores) / 100 : null,
    })),
    teachers: data.teachers.length,
    staffPresent: staff.filter((row) => row.status !== 'absent').length,
    staffMarked: staff.length,
  }
}
export function project(result, staff) {
  if (!staff) {
    if (result.user?.role === 'admin') result.oversight = oversight(result, null)
    return result
  }
  const view = {
    demo: result.demo,
    branding: result.branding,
    user: { ...result.user, customTitle: staff.name, pages: staff.pages },
    officeAccess: { grants: staff.allowed, branch: staff.scope?.name || null },
    classes: [],
    subjects: [],
    students: [],
    teachers: [],
    parents: [],
    activity: [],
    academicSessions: result.academicSessions,
  }
  for (const key of staff.fields) view[key] = result[key]
  if (staff.allowed.includes('oversight')) view.oversight = oversight(result, staff.scope)
  if (staff.allowed.includes('network') || staff.allowed.includes('graduates')) delete view.academicSessions
  if (staff.allowed.includes('library'))
    view.studentlife = { reservations: result.studentlife.reservations, badges: [] }
  if (staff.allowed.includes('finance')) {
    if (!staff.pages.includes('payroll'))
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
    .prepare(
      'SELECT r.*,b.roleId IS NOT NULL AS branchRequired FROM access_roles r LEFT JOIN branch_only_roles b ON r.id=b.roleId ORDER BY name',
    )
    .all()
    .map((r) => ({ ...r, grants: JSON.parse(r.grants), branchRequired: Boolean(r.branchRequired) }))
  const accounts = db
    .prepare(
      `SELECT u.id,u.name,u.email,m.enabled,m.roleId,m.revision,s.branchId FROM office_members m JOIN users u ON u.id=m.userId LEFT JOIN office_scopes s ON s.userId=m.userId ORDER BY u.name`,
    )
    .all()
    .map((r) => ({ ...r, enabled: Boolean(r.enabled) }))
  const primary = primarySchool(db)
  return {
    accessControl: {
      roles,
      accounts,
      presets: presets.filter((preset) => primary || !preset.grants.includes('network')),
      options: Object.entries(grants)
        .filter(([key]) => primary || key !== 'network')
        .map(([key, [label]]) => ({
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
  if ((input.grants.includes('graduates') || input.grants.includes('network')) && input.grants.length !== 1)
    throw new RequestError('Use a dedicated role for Super Admin or alumni portal access.')
  if (input.grants.includes('network') && !primarySchool(db)) deny()
  const branchRequired =
    input.branchRequired === undefined
      ? Boolean(id && db.prepare('SELECT 1 FROM branch_only_roles WHERE roleId=?').get(id))
      : input.branchRequired
  if (typeof branchRequired !== 'boolean') throw new RequestError('Choose a branch policy.')
  if (
    branchRequired ||
    (id &&
      db
        .prepare('SELECT 1 FROM office_members m JOIN office_scopes s ON s.userId=m.userId WHERE m.roleId=?')
        .get(id))
  )
    validateBranchGrants(input.grants)
  if (
    id &&
    branchRequired &&
    db
      .prepare(
        'SELECT 1 FROM office_members m LEFT JOIN office_scopes s ON s.userId=m.userId WHERE m.roleId=? AND s.userId IS NULL',
      )
      .get(id)
  )
    throw new RequestError('Assign a single branch to each existing account first.', 409)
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
  } else {
    id = nextId(db, 'accessrole')
    db.prepare('INSERT INTO access_roles(id,name,grants) VALUES (?,?,?)').run(id, name, selected)
  }
  if (branchRequired) db.prepare('INSERT OR IGNORE INTO branch_only_roles(roleId) VALUES (?)').run(id)
  else db.prepare('DELETE FROM branch_only_roles WHERE roleId=?').run(id)
  return id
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
  if (typeof input.enabled !== 'boolean' || typeof input.roleId !== 'string')
    throw new RequestError('Choose a role and account status.')
  // Instantiate a preset atomically with its first account. A conflicting
  // role name must be reviewed instead of silently reusing different rights.
  const preset = presets.find((r) => r.id === input.roleId)
  const roleId = preset ? role(db, 'POST', null, preset) : input.roleId
  const assigned = db
    .prepare(
      'SELECT r.grants,r.revision,b.roleId IS NOT NULL AS branchRequired FROM access_roles r LEFT JOIN branch_only_roles b ON r.id=b.roleId WHERE r.id=?',
    )
    .get(roleId)
  if (!assigned) throw new RequestError('Choose an existing role.')
  if (input.roleRevision !== undefined && assigned.revision !== input.roleRevision)
    throw new RequestError('The selected role changed. Reload to review permissions.', 409)
  const permissions = JSON.parse(assigned.grants)
  if (permissions.includes('network') && !primarySchool(db)) deny()
  const branchId = input.branchId === undefined ? current?.branchId : input.branchId
  if (assigned.branchRequired && !branchId)
    throw new RequestError('Choose a single branch for this role.', 409)
  if (branchId !== null && branchId !== undefined && branchId !== '') {
    if (typeof branchId !== 'string' || !db.prepare('SELECT 1 FROM branches WHERE id=?').get(branchId))
      throw new RequestError('Choose an existing branch.')
    validateBranchGrants(permissions)
  }
  const { name, email, password } = accountFields(input, current || {}, db)
  if (!email || !password) throw new RequestError('Enter an email and password.')
  if (current) {
    db.prepare('UPDATE users SET name=?,email=?,password=? WHERE id=?').run(name, email, password, id)
    db.prepare('UPDATE office_members SET roleId=?,enabled=?,revision=revision+1 WHERE userId=?').run(
      roleId,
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
      roleId,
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
