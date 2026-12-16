import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { edit, read } from './transporters.mjs'
import { accountFields } from './validation.mjs'

const password = () => randomBytes(3).toString('hex')
const admin = { id: 'ADM-001', role: 'admin' }

test('Transporter upgrade retains four-role records, sessions, indexes, triggers and user references', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'classwell-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'school.db')
  const old = new DatabaseSync(dbPath)
  old.exec(`
   CREATE TABLE users (
     id TEXT PRIMARY KEY,role TEXT NOT NULL CHECK(role IN ('admin','teacher','student','parent')),
     name TEXT NOT NULL,email TEXT COLLATE NOCASE UNIQUE,password TEXT,avatar TEXT,
     classId TEXT REFERENCES classes(id) ON DELETE SET NULL, CHECK(role='student' OR classId IS NULL)
   );
   CREATE INDEX user_names ON users(name);
   CREATE TABLE renamed(id TEXT);
   CREATE TRIGGER log_rename AFTER UPDATE OF name ON users BEGIN INSERT INTO renamed VALUES(NEW.id); END;
   CREATE TABLE school(mode TEXT PRIMARY KEY);
   INSERT INTO school VALUES('demo');
   CREATE TABLE classes(id TEXT PRIMARY KEY,name TEXT COLLATE NOCASE UNIQUE NOT NULL,room TEXT NOT NULL);
   INSERT INTO classes VALUES('CLS-001','Grade 6','101');
   CREATE TABLE sessions(tokenHash TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
   CREATE TABLE login_failures(userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,count INTEGER NOT NULL,until INTEGER NOT NULL);
   CREATE TABLE parent_students(parentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(parentId,studentId));
   INSERT INTO users(id,role,name,classId) VALUES('ADM-001','admin','Office',NULL),('TCH-001','teacher','Teacher',NULL),('STU-001','student','Student','CLS-001'),('PAR-001','parent','Parent',NULL);
   INSERT INTO parent_students VALUES('PAR-001','STU-001');
   INSERT INTO sessions VALUES('sample','PAR-001',2000000000000);
 `)
  const hash = accountFields({ name: 'Office', email: 'office@example.test', password: password() }).password
  old.prepare('UPDATE users SET password=? WHERE id=?').run(hash, admin.id)
  const original = old.prepare('SELECT rowid,* FROM users').all()
  old.close()
  let upgrades = 0
  const options = { dbPath, demo: true, onMigrate: () => upgrades++ }
  const db = openDatabase(options)
  try {
    assert.deepEqual(db.prepare('SELECT rowid,* FROM users').all(), original)
    assert.equal(db.prepare('SELECT userId FROM sessions').get().userId, 'PAR-001')
    assert.equal(db.prepare('SELECT studentId FROM parent_students').get().studentId, 'STU-001')
    assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='user_names'").get())
    db.exec("UPDATE users SET name='Renamed' WHERE id='TCH-001'")
    assert.equal(db.prepare('SELECT id FROM renamed').get().id, 'TCH-001')
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1)
    edit(db, admin, 'POST', 'transporters', undefined, {
      name: 'Alex',
      email: 'alex@example.test',
      password: password(),
    })
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
  const reopened = openDatabase(options)
  try {
    assert.equal(upgrades, 1)
    assert.equal(read(reopened, admin).transporters[0].id, 'DRV-001')
    assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    reopened.close()
  }
})

test('Optional fifth demo login starts with no route and no riders', (t) => {
  const bootstrap = Object.fromEntries(
    ['admin', 'student', 'parent', 'teacher', 'transporter'].map((role) => [
      role,
      accountFields({ name: role, email: role + '@classwell.example', password: password() }).password,
    ]),
  )
  const db = openDatabase({ dbPath: ':memory:', demo: true, bootstrap })
  t.after(() => db.close())
  const [account] = read(db, admin).transporters
  assert.equal(account.email, 'transporter@classwell.example')
  assert.equal(account.enabled, true)
  assert.deepEqual(account.routeIds, [])
  assert.deepEqual(read(db, { id: account.id, role: 'transporter' }), {
    routes: [],
    vehicles: [],
    riders: [],
    students: [],
  })
})
