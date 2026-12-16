import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from './database.mjs'
import { readState } from './state.mjs'
import { edit, read } from './transport-reports.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const driver = { id: 'DRV-001', role: 'transporter' }
const other = { id: 'DRV-002', role: 'transporter' }
const report = {
  routeId: 'RTE-001',
  vehicleId: 'VEH-001',
  category: 'Delay',
  details: '  Road closed.\r\nTen minutes late.  ',
}
const response = { status: 'In review', note: 'Checking the detour.', revision: 1 }

function setup(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec(`
    INSERT INTO users(id,role,name) VALUES ('DRV-001','transporter','Sam'), ('DRV-002','transporter','Lee');
    INSERT INTO transporter_accounts(userId) VALUES ('DRV-001'), ('DRV-002');
    INSERT INTO vehicles VALUES ('VEH-001','Bus A','ABC-01',20,'','');
    INSERT INTO routes VALUES ('RTE-001','North','VEH-001'),('RTE-002','South',NULL);
    INSERT INTO transporter_routes(userId,routeId) VALUES ('DRV-001','RTE-001'), ('DRV-002','RTE-002');
  `)
  const view = (user) => read(db, user).transportReports
  const submit = (user, changes) =>
    edit(db, user, 'POST', 'transportreports', null, { ...report, ...changes })
  const review = (user, changes) =>
    edit(db, user, 'PATCH', 'transportreports', 'RPT-001', { ...response, ...changes })
  return { db, view, submit, review }
}

test('only the assigned reporter and full admins see reports, and admin history survives route deletion', (t) => {
  const { db, view, submit, review } = setup(t)
  submit(driver)
  const [entry] = readState(db, false, admin.id).transportReports
  assert.equal(entry.id, 'RPT-001')
  assert.equal(entry.status, 'Open')
  assert.equal(entry.routeName, 'North')
  assert.equal(entry.reporterName, 'Sam')
  assert.equal(entry.plate, 'ABC-01')
  assert.equal(entry.details, 'Road closed.\nTen minutes late.')
  assert.deepEqual(readState(db, false, driver.id).transportReports, [entry])
  for (const user of [
    null,
    { role: 'admin', id: 'OFC-001' },
    { role: 'teacher' },
    { role: 'student' },
    { role: 'parent' },
  ]) {
    assert.equal(view(user), undefined)
    assert.throws(() => submit(user), { status: 403 })
    assert.throws(() => review(user), { status: 403 })
  }
  assert.deepEqual(view(other), [])
  assert.throws(() => submit(admin), { status: 403 })
  assert.throws(() => submit(other), { status: 403 })
  assert.throws(() => review(driver), { status: 403 })
  assert.throws(() => edit(db, admin, 'DELETE', 'transportreports', entry.id, {}), { status: 405 })
  db.exec("UPDATE transporter_accounts SET enabled=0 WHERE userId='DRV-001'")
  assert.deepEqual(view(driver), [])
  assert.throws(() => submit(driver), { status: 403 })
  db.exec(`
    UPDATE transporter_accounts SET enabled=1 WHERE userId='DRV-001';
    UPDATE transporter_routes SET userId='DRV-002' WHERE routeId='RTE-001';
  `)
  assert.deepEqual(view(driver), [])
  assert.deepEqual(view(other), [])
  assert.throws(() => submit(driver), { status: 403 })
  submit(other, { category: 'Vehicle issue' })
  assert.equal(view(other).length, 1)
  db.exec("DELETE FROM routes WHERE id='RTE-001'")
  assert.deepEqual(view(other), [])
  assert.deepEqual(view(admin)[1], entry)
  review(admin)
  assert.equal(view(admin)[1].note, response.note)
})

test('report validation, stale reviews and final resolutions preserve the original details', (t) => {
  const { view, submit, review } = setup(t)
  for (const invalid of [
    { category: 'Test' },
    { details: 123 },
    { details: '  ' },
    { details: 'a'.repeat(1001) },
    { details: 'a\0b' },
    { reporterId: other.id },
    { status: 'Resolved' },
  ])
    assert.throws(() => submit(driver, invalid), { status: 400 })
  assert.throws(() => submit(driver, { vehicleId: null }), { status: 409 })
  assert.deepEqual(view(admin), [])
  submit(driver)
  const [entry] = view(admin)
  for (const invalid of [{ note: ' ' }, { status: 'Open' }, { details: 'Rewritten' }])
    assert.throws(() => review(admin, invalid), { status: 400 })
  assert.deepEqual(view(admin), [entry])
  review(admin)
  const [pending] = view(driver)
  assert.equal(pending.revision, 2)
  assert.equal(pending.status, 'In review')
  assert.equal(pending.note, response.note)
  assert.throws(() => review(admin, { status: 'Resolved' }), { status: 409 })
  review(admin, { revision: pending.revision, status: 'Resolved', note: 'Road reopened.' })
  const [resolved] = view(driver)
  assert.equal(resolved.status, 'Resolved')
  assert.equal(resolved.note, 'Road reopened.')
  assert.equal(resolved.details, entry.details)
  assert.throws(() => review(admin, { revision: resolved.revision }), { status: 409 })
  assert.deepEqual(view(admin), [resolved])
})
