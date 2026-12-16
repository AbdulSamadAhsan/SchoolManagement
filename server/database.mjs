import { modules as extensionModules } from './extension-list.mjs'
import * as fleet from './fleet.mjs'
import * as assessment from './assessment.mjs'
import * as wellbeing from './wellbeing.mjs'
import * as personnel from './personnel.mjs'
import * as purchasing from './purchasing.mjs'
import * as carry from './carry.mjs'
import * as graduates from './graduates.mjs'
import * as network from './network.mjs'
import * as policy from './policy.mjs'
import * as transporters from './transporters.mjs'
import * as transportReports from './transport-reports.mjs'
import * as showcase from './showcase.mjs'
import * as assistant from './assistant.mjs'
import * as mentor from './mentor.mjs'
import * as studio from './studio.mjs'
import * as dispatch from './dispatch.mjs'
import * as treasury from './treasury.mjs'
import * as security from './security.mjs'
import { transaction } from './sqlite.mjs'
export { transaction }
import * as care from './care.mjs'
import * as spending from './spending.mjs'
import * as control from './control.mjs'
import * as audit from './audit.mjs'
import * as checkin from './checkin.mjs'
import * as connect from './connect.mjs'
import * as faculty from './faculty.mjs'
import * as studentlife from './studentlife.mjs'
import * as registry from './registry.mjs'
import * as contact from './contact.mjs'
import * as quizzes from './quizzes.mjs'
import * as planner from './planner.mjs'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { seedSchool } from './seed.mjs'
import { accountFields } from './validation.mjs'
import * as academics from './academics.mjs'
import * as attendance from './attendance.mjs'
import * as fees from './fees.mjs'
import * as transactions from './transactions.mjs'
import * as timetable from './timetable.mjs'
import * as exams from './exams.mjs'
import * as grading from './grading.mjs'
import * as calendar from './calendar.mjs'
import * as resources from './resources.mjs'
import * as staff from './staff.mjs'
import * as coursework from './coursework.mjs'
import * as leave from './leave.mjs'
import * as messages from './messages.mjs'

import * as enrollment from './enrollment.mjs'
import * as publications from './publications.mjs'
import * as campus from './campus.mjs'
import * as online from './online.mjs'
import * as settings from './settings.mjs'
import * as directoryRevisions from './directory-revisions.mjs'
const usersTable = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin','teacher','student','parent','transporter')),
    name TEXT NOT NULL,
    email TEXT COLLATE NOCASE UNIQUE,
    password TEXT,
    avatar TEXT,
    classId TEXT REFERENCES classes(id) ON DELETE SET NULL,
    CHECK (role = 'student' OR classId IS NULL)
  );
`
const schema = `
  CREATE TABLE IF NOT EXISTS school (
    mode TEXT PRIMARY KEY
  );
  CREATE TABLE IF NOT EXISTS sequences (
    kind TEXT PRIMARY KEY,
    number INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS classes (
    id TEXT PRIMARY KEY,
    name TEXT COLLATE NOCASE UNIQUE NOT NULL,
    room TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS subjects (
    id TEXT PRIMARY KEY,
    name TEXT COLLATE NOCASE UNIQUE NOT NULL,
    code TEXT COLLATE NOCASE UNIQUE
  );
${usersTable}
  CREATE TABLE IF NOT EXISTS subject_classes (
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    classId TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    PRIMARY KEY (subjectId, classId)
  );
  CREATE TABLE IF NOT EXISTS teacher_subjects (
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    PRIMARY KEY (teacherId, subjectId)
  );
  CREATE INDEX IF NOT EXISTS teachers_by_subject ON teacher_subjects(subjectId);
  CREATE TABLE IF NOT EXISTS parent_students (
    parentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (parentId, studentId)
  );
  CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    plate TEXT COLLATE NOCASE UNIQUE NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 200),
    driver TEXT NOT NULL,
    phone TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS routes (
    id TEXT PRIMARY KEY,
    name TEXT COLLATE NOCASE UNIQUE NOT NULL,
    vehicleId TEXT UNIQUE REFERENCES vehicles(id)
  );
  CREATE TABLE IF NOT EXISTS stops (
    id TEXT PRIMARY KEY,
    routeId TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name TEXT COLLATE NOCASE NOT NULL,
    pickup TEXT NOT NULL,
    dropoff TEXT NOT NULL,
    UNIQUE (routeId, name),
    UNIQUE (routeId, position)
  );
  CREATE TABLE IF NOT EXISTS riders (
    studentId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    stopId TEXT NOT NULL REFERENCES stops(id) DEFERRABLE INITIALLY DEFERRED
  );
  CREATE INDEX IF NOT EXISTS riders_by_stop ON riders(stopId);
  CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    action TEXT NOT NULL,
    time TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_failures (
    userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    count INTEGER NOT NULL,
    until INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    tokenHash TEXT PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
`

const prefixes = {
  admin: 'ADM',
  class: 'CLS',
  subject: 'SUB',
  student: 'STU',
  teacher: 'TCH',
  parent: 'PAR',
  vehicle: 'VEH',
  route: 'RTE',
  transporter: 'DRV',
  transportreport: 'RPT',
  stop: 'STP',
  session: 'ACY',
  attendance: 'ATT',
  fee: 'FEE',
  payment: 'PAY',
  adjustment: 'ADJ',
  transaction: 'TXN',
  payroll: 'SAL',
  event: 'EVT',
  book: 'BOK',
  loan: 'LON',
  item: 'ITM',
  stock: 'STK',
  period: 'PRD',
  exam: 'EXM',
  coursework: 'CWK',
  submission: 'ANS',
  leave: 'LEV',
  message: 'MSG',
  admission: 'APP',
  promotion: 'PRM',
  room: 'ROM',
  stay: 'STY',
  vacancy: 'VAC',
  applicant: 'APL',
  visitor: 'VIS',
  notice: 'NTC',
  certificate: 'CRT',
  online: 'OPN',
  quiz: 'QIZ',
  attempt: 'QAT',
  update: 'UPD',
  chat: 'CHT',
  meeting: 'MTG',
  branch: 'BRN',
  movement: 'MOV',
  alumnus: 'ALM',
  studyplan: 'PLN',
  portfolio: 'PRT',
  scholarship: 'SHP',
  club: 'CLB',
  badge: 'BDG',
  reservation: 'RSV',
  lesson: 'VID',
  discussion: 'DSC',
  reply: 'RPL',
  trip: 'TRP',
  question: 'FBQ',
  paper: 'FPP',
  topic: 'FTP',
  recommendation: 'FRC',
  concern: 'CNC',
  consent: 'CNS',
  contactperson: 'ECT',
  substitute: 'COV',
  accessrole: 'ACL',
  officer: 'OFC',
  expense: 'EXP',
  goal: 'GOL',
  counseling: 'CGD',
  rubric: 'RUB',
  recording: 'REC',
  intakefile: 'ADF',
  budget: 'BGT',
  payout: 'PYO',
  wallet: 'WLT',
  walletCheckout: 'WCO',
  contract: 'CON',
  appraisal: 'APR',
  supplier: 'SUP',
  purchase: 'PUR',
  delivery: 'DLV',
  invoice: 'INV',
}

export function nextId(db, kind) {
  const { number } = db
    .prepare(
      `
    INSERT INTO sequences (kind,number) VALUES (?,1)
    ON CONFLICT (kind) DO UPDATE SET number = number + 1
    RETURNING number
  `,
    )
    .get(kind)
  const id = `${prefixes[kind]}-${String(number).padStart(3, '0')}`
  audit.trackCreated(id)
  return id
}

function initializeAccounts(db, bootstrap) {
  if (typeof bootstrap === 'function') bootstrap = bootstrap()
  if (!bootstrap && process.env.CLASSWELL_BOOTSTRAP) {
    bootstrap = JSON.parse(process.env.CLASSWELL_BOOTSTRAP)
  }
  const setLogin = db.prepare('UPDATE users SET email=?, password=? WHERE role=? AND id=?')
  for (const [role, id] of Object.entries({
    admin: 'ADM-001',
    teacher: 'TCH-001',
    student: 'STU-001',
    parent: 'PAR-001',
  })) {
    const hash = bootstrap?.[role]
    if (typeof hash !== 'string' || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash)) {
      throw new Error(
        'Set CLASSWELL_BOOTSTRAP with four valid password hashes to initialize sample accounts.',
      )
    }
    // Only provision original sample records. Never turn a later record into a starter account.
    setLogin.run(role + '@classwell.example', hash, role, id)
  }
  // Keep older four-account bootstrap files valid. Only new demo schools with
  // an explicit fifth hash get an initial transporter.
  if (bootstrap?.transporter && !db.prepare("SELECT 1 FROM users WHERE role='transporter'").get()) {
    if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(bootstrap.transporter))
      throw new Error('Invalid transporter bootstrap.')
    const id = nextId(db, 'transporter')
    db.prepare(
      "INSERT INTO users(id,role,name,email,password) VALUES (?,'transporter','Alex Rivera','transporter@classwell.example',?)",
    ).run(id, bootstrap.transporter)
    db.prepare('INSERT INTO transporter_accounts(userId) VALUES(?)').run(id)
  }
}

// SQLite cannot extend a CHECK constraint in place. Keep user IDs, row order,
// session rows and foreign keys intact while replacing the old four-role table.
function needsRoleUpgrade(db) {
  const table = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='users'").get()
  return table && !table.sql.includes("'transporter'")
}
function upgradeRoles(db) {
  const dependents = db
    .prepare(
      "SELECT sql FROM sqlite_schema WHERE tbl_name='users' AND type IN ('index','trigger') AND sql IS NOT NULL",
    )
    .all()
  db.exec(usersTable.replace('IF NOT EXISTS users (', 'users_with_transport ('))
  db.exec(`INSERT INTO users_with_transport(rowid,id,role,name,email,password,avatar,classId)
   SELECT rowid,id,role,name,email,password,avatar,classId FROM users;
   DROP TABLE users;
   ALTER TABLE users_with_transport RENAME TO users;`)
  for (const row of dependents) db.exec(row.sql)
  if (db.prepare('PRAGMA foreign_key_check').get())
    throw new Error('School records could not be linked after the role upgrade.')
}

export function openDatabase({ dbPath, demo, admin, onMigrate, bootstrap }) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(dbPath, { timeout: 5000 })
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;')
    const upgrade = needsRoleUpgrade(db)
    if (upgrade) db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON;')
    const migrated = transaction(db, () => {
      // DDL is invisible to total_changes(). Persist upgrades to existing snapshots
      // even when the first request after a release only reads school records.
      const version = db.prepare('PRAGMA schema_version')
      const before = version.get().schema_version
      const authUpgrade = !db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='login_failures'")
        .get()
      if (upgrade && needsRoleUpgrade(db)) upgradeRoles(db)
      db.exec(schema)
      for (const module of [
        directoryRevisions,
        academics,
        attendance,
        fees,
        transactions,
        timetable,
        exams,
        grading,
        calendar,
        resources,
        staff,
        coursework,
        leave,
        messages,
        contact,
        quizzes,
        planner,
        settings,
        online,
        campus,
        publications,
        enrollment,
        care,
        spending,
        control,
        audit,
        checkin,
        connect,
        transporters,
        transportReports,
        faculty,
        studentlife,
        registry,
        assistant,
        mentor,
        studio,
        dispatch,
        treasury,
        security,
        showcase,
        fleet,
        assessment,
        wellbeing,
        personnel,
        purchasing,
        carry,
        graduates,
        network,
        policy,
        ...extensionModules.map((entry) => entry.tools),
      ])
        db.exec(module.schema)
      for (const { tools } of extensionModules) tools.migrate?.(db)
      academics.initialize(db)
      const school = db.prepare('SELECT mode FROM school').get()
      const mode = demo ? 'demo' : 'live'
      if (school) {
        if (school.mode !== mode) throw new Error('Use separate DB_PATH files for demo and live data.')
        if (authUpgrade) {
          db.exec('DELETE FROM sessions')
          if (demo) initializeAccounts(db, bootstrap)
        }
        if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='teacher_classes'").get()) {
          db.exec(`
            DROP TABLE teacher_classes;
            DELETE FROM activity WHERE kind='teacher' AND action LIKE 'was assigned to %';
          `)
        }
        if (demo) online.activateSandbox(db)
        return version.get().schema_version !== before
      }
      db.prepare('INSERT INTO school VALUES (?)').run(mode)
      if (demo) {
        seedSchool(db, (kind) => nextId(db, kind))
        initializeAccounts(db, bootstrap)
        online.activateSandbox(db)
      } else {
        if (!admin?.email || !admin.password) {
          throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first administrator.')
        }
        const { name, email, password } = accountFields({ ...admin, name: admin.name || 'Administrator' })
        db.prepare("INSERT INTO users (id,role,name,email,password) VALUES (?,'admin',?,?,?)").run(
          nextId(db, 'admin'),
          name,
          email,
          password,
        )
      }
    })
    if (upgrade) db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON;')
    if (migrated) onMigrate?.()
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
