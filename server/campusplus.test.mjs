import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { edit } from './extensions.mjs'
import { readState } from './state.mjs'
import { editRecord } from './records.mjs'
import { edit as treasury } from './treasury.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const student = { id: 'STU-001', role: 'student' }
const other = { id: 'STU-002', role: 'student' }
const teacher = { id: 'TCH-001', role: 'teacher' }
const parent = { id: 'PAR-001', role: 'parent' }
const date = new Date().toISOString().slice(0, 10)
function fixture(t, page) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  db.exec(`
 INSERT INTO classes VALUES('CLS-001','Class A','A1'),('CLS-002','Class B','B1');
 INSERT INTO subjects VALUES('SUB-001','Science','SCI');
 INSERT INTO subject_classes VALUES('SUB-001','CLS-001');
 INSERT INTO users(id,role,name,classId) VALUES('STU-001','student','Sam','CLS-001'),('STU-002','student','Sarah','CLS-002'),
 ('TCH-001','teacher','Tara',null),('PAR-001','parent','Paul',null),('OFC-001','admin','Operator',null);
 INSERT INTO parent_students VALUES('PAR-001','STU-001');
 INSERT INTO teacher_subjects VALUES('TCH-001','SUB-001');
 `)
  db.prepare("INSERT INTO access_roles(id,name,grants) VALUES('ACL-001','Specialist',?)").run(
    JSON.stringify([page]),
  )
  db.exec("INSERT INTO office_members(userId,roleId,enabled) VALUES('OFC-001','ACL-001',1)")
  const staff = { id: 'OFC-001', role: 'admin' }
  const view = (user = staff) => readState(db, false, user.id).extras[page]
  const post = (action, data = {}, user = staff) => edit(db, user, { page, action, ...data })
  return { db, post, view, staff }
}
const forbidden = { status: 403 }
const conflict = { status: 409 }

test('IT desk isolates reports and returns each tagged device to inventory once', async (t) => {
  const { db, view, post, staff } = fixture(t, 'helpdesk')
  assert.deepEqual(Object.keys(readState(db, false, staff.id).extras), ['helpdesk'])
  await assert.rejects(post('menu', { page: 'canteen' }), forbidden)
  await post(
    'report',
    { name: 'Login issue', location: 'Library', details: 'Sign-in unavailable', priority: 'Routine' },
    student,
  )
  const [ticket] = view().cases
  assert.equal(view(other).cases.length, 0)
  await assert.rejects(post('update', { id: ticket.id }, student), forbidden)
  await post('update', { id: ticket.id, revision: 1, status: 'In progress', note: 'Assigned' })
  assert.equal(view(student).updates[0].note, 'Assigned')
  assert.equal(view(other).updates.length, 0)
  await assert.rejects(
    post('update', { id: ticket.id, revision: 1, status: 'Resolved', note: 'Fixed' }),
    conflict,
  )
  editRecord(db, 'POST', 'inventory', null, { name: 'Chromebook', quantity: 1, location: 'Office' })
  const issue = { itemId: view().inventory[0].id, borrower: student.id, tag: 'BOOK-7', due: date }
  await post('issue', issue)
  await assert.rejects(post('issue', { ...issue, tag: 'book-7' }), conflict)
  await assert.rejects(post('issue', { ...issue, tag: 'BOOK-8' }), conflict)
  assert.equal(view().inventory[0].quantity, 0)
  const [device] = view(student).devices
  assert.equal(view(other).devices.length, 0)
  await post('device', { id: device.id, revision: 1, status: 'Repair', note: 'Loose hinge' })
  await assert.rejects(
    post('device', { id: device.id, revision: 2, status: 'Returned', note: 'Bypass repair' }),
    { status: 400 },
  )
  await post('device', { id: device.id, revision: 2, status: 'Issued', note: 'Repaired' })
  const returned = { id: device.id, revision: 3, status: 'Returned', note: 'Good condition' }
  await post('device', returned)
  await assert.rejects(post('device', returned), conflict)
  assert.equal(view().inventory[0].quantity, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM stock').get().n, 3)
})

test('failed inspections generate urgent requests and contractor contact stays restricted', async (t) => {
  const { view, post } = fixture(t, 'facilities')
  await post('inspection', { name: 'Roof', location: 'Gym', due: date })
  const [inspection] = view().inspections
  await post('inspect', { id: inspection.id, status: 'Repair needed', report: 'Leak' })
  const [repair] = view().cases
  assert.equal(repair.id, view().inspections[0].caseId)
  assert.equal(repair.priority, 'Urgent')
  await post('contractor', { name: 'Sam', trade: 'Roofing', contact: 'Office number' })
  const [contractor] = view().contractors
  await post(
    'report',
    { name: 'Broken window', location: 'Gym', priority: 'Routine', details: 'Glass' },
    teacher,
  )
  const [ticket] = view(teacher).cases
  await post('update', {
    id: ticket.id,
    revision: 1,
    contractorId: contractor.id,
    note: 'Booked',
    status: 'In progress',
  })
  await assert.rejects(post('availability', { id: contractor.id, active: 1 }), conflict)
  assert.equal(view(teacher).cases[0].contractorId, undefined)
  assert.equal(view(teacher).contractors, undefined)
  assert.equal(view(teacher).updates[0].note, 'Booked')
})

const program = {
  name: 'Relay',
  type: 'Tournament',
  location: 'Track',
  details: '400 m',
  date,
  time: '09:00',
  capacity: 1,
}
test('sports registration enforces capacity, family links and private performance history', async (t) => {
  const { post, view } = fixture(t, 'sports')
  await post('create', program)
  const [p] = view().programs
  const register = { programId: p.id, personId: student.id }
  await assert.rejects(post('register', { ...register, personId: other.id }, parent), forbidden)
  await post('register', register, parent)
  await assert.rejects(post('register', register, student), conflict)
  await assert.rejects(post('register', { ...register, personId: other.id }, other), conflict)
  const [r] = view(student).registrations
  await assert.rejects(post('withdraw', { id: r.id, programId: p.id }, other), forbidden)
  await post('result', { id: r.id, programId: p.id, name: 'Sprint', date, result: '14.2 seconds' })
  assert.equal(view(parent).results[0].result, '14.2 seconds')
  assert.equal(view(other).results.length, 0)
  assert.equal(view(other).registrations.length, 0)
  await post('withdraw', { id: r.id, programId: p.id }, student)
  await post('register', { ...register, personId: other.id }, other)
  assert.equal(view().programs[0].occupied, 1)
  await post('create', { ...program, type: 'Team' })
  assert.equal(view().programs.length, 2)
})

test('event volunteers can check in, financial details stay internal and costs cannot exceed budget', async (t) => {
  const { post, view } = fixture(t, 'eventsplus')
  await post('create', { ...program, budget: 750 })
  const [p] = view().programs
  await post('register', { personId: teacher.id, programId: p.id, duty: 'Timekeeper' }, teacher)
  const [reg] = view().registrations
  assert.equal(reg.duty, 'Timekeeper')
  await post('attend', { id: reg.id, programId: p.id })
  assert.equal(view(teacher).registrations[0].status, 'Attended')
  const cost = { programId: p.id, amountMinor: 500, name: 'Ribbons' }
  await post('cost', cost)
  await assert.rejects(post('cost', cost), conflict)
  await assert.rejects(post('budget', { programId: p.id, budget: 450, previous: 750 }), conflict)
  await post('budget', { programId: p.id, budget: 1000, previous: 750 })
  await post('cost', cost)
  assert.equal(view().costs.length, 2)
  assert.equal(view(teacher).programs[0].budget, undefined)
  assert.deepEqual(view(student).costs, [])
})

test('lab approval rechecks equipment and schedule, then publishes to the scheduled class only', async (t) => {
  const { post, view } = fixture(t, 'labs')
  await post('equipment', { room: 'East', name: 'Meter', quantity: 3 })
  const [e] = view().equipment
  await post('experiment', {
    equipmentId: e.id,
    name: 'Circuits',
    details: 'Measure resistance',
    quantity: 3,
  })
  const [experiment] = view().experiments
  const session = { experimentId: experiment.id, classId: 'CLS-001', date, start: '10:00', end: '11:00' }
  await assert.rejects(post('schedule', { ...session, classId: 'CLS-002' }, teacher), forbidden)
  await post('schedule', session, teacher)
  const [request] = view().practicals
  assert.equal(request.status, 'Requested')
  assert.equal(view(student).practicals.length, 0)
  await post('condition', { id: e.id, status: 'Maintenance' })
  await assert.rejects(post('practical', { id: request.id, status: 'Scheduled' }), conflict)
  await post('condition', { id: e.id, status: 'Available' })
  await post('practical', { id: request.id, status: 'Scheduled' })
  await assert.rejects(
    post('schedule', { ...session, teacherId: teacher.id, start: '10:45', end: '11:30' }),
    conflict,
  )
  await assert.rejects(post('condition', { id: e.id, status: 'Maintenance' }), conflict)
  assert.equal(view(other).practicals.length, 0)
  assert.equal(view(student).practicals[0].teacher, 'Tara')
  await post('practical', { id: request.id, status: 'Completed', report: 'Worksheet due Friday' })
  assert.equal(view(student).practicals[0].report, 'Worksheet due Friday')
})

test('legacy lab rooms migrate once, retaining case-insensitive assignments and closed practicals', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'classwell-labs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'legacy.db')
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const bootstrap = { admin: hash, teacher: hash, student: hash, parent: hash }
  const old = openDatabase({ dbPath, demo: true, bootstrap })
  try {
    old.exec(`
      DROP TABLE campus_practical_history;
      ALTER TABLE campus_equipment DROP COLUMN labId;
      ALTER TABLE campus_equipment DROP COLUMN revision;
      ALTER TABLE campus_experiments DROP COLUMN revision;
      ALTER TABLE campus_practicals DROP COLUMN revision;
      DROP TABLE campus_labs;
      INSERT INTO campus_equipment VALUES('XEQ-101','East','Meter',3,'Maintenance'),
        ('XEQ-102','EAST','Wire',4,'Available'),('XEQ-103','West','Meter',5,'Available');
      INSERT INTO campus_experiments VALUES('XEX-101','Circuits','Connect wires','XEQ-102',2);
      INSERT INTO campus_practicals VALUES('XLB-101','XEX-101','CLS-001','TCH-001',
        '2021-05-15','10:00','11:00','Completed','Finish worksheet');
    `)
  } finally {
    old.close()
  }
  let upgrades = 0
  for (let i = 0; i < 2; i++) {
    const db = openDatabase({ dbPath, demo: true, onMigrate: () => upgrades++ })
    try {
      const { labs, equipment, practicals } = readState(db, true, admin.id).extras.labs
      assert.deepEqual(
        labs.map((r) => r.name),
        ['East', 'West'],
      )
      assert.deepEqual(
        equipment.map((r) => r.labId),
        [labs[0].id, labs[0].id, labs[1].id],
      )
      assert.equal(equipment[0].status, 'Maintenance')
      assert.equal(practicals[0].room, 'EAST')
      assert.equal(practicals[0].report, 'Finish worksheet')
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
      assert.equal(upgrades, 1)
    } finally {
      db.close()
    }
  }
})

test('only managers edit laboratory records and closed sessions retain their original materials', async (t) => {
  const { view, post } = fixture(t, 'labs')
  await post('lab', { name: 'East' }, admin)
  const [lab] = view().labs
  assert.deepEqual(view().equipment, [])
  assert.deepEqual(view(student).labs, [])
  assert.deepEqual(view(teacher).labs, [lab])
  await assert.rejects(post('lab', { name: 'east' }), conflict)
  await assert.rejects(post('lab', { name: '   ' }), { status: 400 })
  await post('equipment', { labId: lab.id, name: 'Meter', quantity: 3 })
  await assert.rejects(post('equipment', { room: 'EAST', name: 'meter', quantity: 3 }), conflict)
  const [item] = view().equipment
  await post('experiment', { equipmentId: item.id, name: 'Circuits', details: 'Check voltage', quantity: 2 })
  const [exp] = view().experiments
  const session = { experimentId: exp.id, classId: 'CLS-001', date, start: '10:00', end: '11:00' }
  await post('schedule', session, teacher)
  const [request] = view().practicals
  for (const [action, row] of [
    ['lab', lab],
    ['equipment', item],
    ['experiment', exp],
    ['schedule', request],
  ]) {
    for (const user of [teacher, student]) await assert.rejects(post(action, row, user), forbidden)
  }
  await post('schedule', { ...request, start: '10:30' })
  const [revised] = view().practicals
  assert.equal(revised.status, 'Requested')
  assert.equal(revised.start, '10:30')
  await assert.rejects(post('schedule', request), conflict)
  await assert.rejects(post('practical', { ...request, status: 'Scheduled' }), conflict)
  await post('practical', { ...revised, status: 'Scheduled' })
  await post('practical', { id: request.id, status: 'Completed', report: 'All done' })
  await post('schedule', { ...session, teacherId: teacher.id })
  const open = () => view().practicals.find((p) => p.status === 'Scheduled')
  await post('practical', { id: open().id, status: 'Cancelled', report: 'Class trip' })
  const history = view(student).practicals
  assert.equal(history.length, 2)
  for (const row of history) await assert.rejects(post('schedule', row), conflict)
  await post('schedule', { ...session, teacherId: teacher.id, start: '12:00', end: '13:00' })
  await post('lab', { ...lab, name: 'Physics' })
  await assert.rejects(post('lab', lab), conflict)
  await assert.rejects(post('equipment', item), conflict)
  await assert.rejects(post('equipment', { ...view().equipment[0], quantity: 1 }), conflict)
  await post('equipment', { ...view().equipment[0], name: 'Voltmeter', quantity: 5 })
  await post('experiment', { ...exp, name: 'Voltage', details: 'Use probes', quantity: 4 })
  await assert.rejects(post('experiment', exp), conflict)
  assert.equal(view().labs[0].id, lab.id)
  assert.equal(open().room, 'Physics')
  assert.equal(open().equipment, 'Voltmeter')
  assert.equal(open().experiment, 'Voltage')
  assert.equal(open().quantity, 4)
  assert.deepEqual(
    view(student).practicals.filter((p) => p.status !== 'Scheduled'),
    history,
  )
})

test('changing an experiment, equipment or a practical rechecks the whole booking before committing', async (t) => {
  const { db, view, post } = fixture(t, 'labs')
  db.exec("INSERT INTO users(id,role,name) VALUES('TCH-002','teacher','Amal')")
  await post('equipment', { room: 'East', name: 'Lamp', quantity: 2 })
  await post('equipment', { room: 'West', name: 'Mirror', quantity: 2 })
  const [lamp, mirror] = view().equipment
  for (const item of [lamp, mirror])
    await post('experiment', { name: item.name, equipmentId: item.id, details: 'Observe', quantity: 2 })
  const [a, b] = view().experiments
  await post('schedule', {
    experimentId: a.id,
    classId: 'CLS-001',
    teacherId: teacher.id,
    date,
    start: '10:00',
    end: '11:00',
  })
  await post('schedule', {
    experimentId: b.id,
    classId: 'CLS-002',
    teacherId: 'TCH-002',
    date,
    start: '10:30',
    end: '11:30',
  })
  const before = view()
  const [first, second] = before.practicals
  const booked = { status: 409, message: /already booked/ }
  await assert.rejects(post('equipment', { ...lamp, labId: mirror.labId }), booked)
  await assert.rejects(post('experiment', { ...a, equipmentId: mirror.id }), booked)
  await assert.rejects(post('schedule', { ...first, experimentId: b.id }), booked)
  await assert.rejects(post('schedule', { ...first, classId: second.classId }), booked)
  await assert.rejects(post('schedule', { ...first, teacherId: second.teacherId }), booked)
  assert.deepEqual(view(), before)
  await post('schedule', { ...first, end: second.start })
  await post('equipment', { ...lamp, labId: mirror.labId })
  assert.equal(view().practicals[0].room, 'West')
  await post('experiment', { ...a, equipmentId: mirror.id })
  assert.equal(view().practicals[0].equipment, 'Mirror')
  await post('condition', { id: lamp.id, status: 'Maintenance' })
  await assert.rejects(post('experiment', { ...view().experiments[0], equipmentId: lamp.id }), conflict)
  assert.equal(view().practicals[0].equipment, 'Mirror')
})

test('lost property moderation keeps ownership clues and claims private until staff confirm a return', async (t) => {
  const { post, view } = fixture(t, 'lostfound')
  await post(
    'report',
    { type: 'Found', name: 'Notebook', details: 'Red cover', location: 'Gym', date },
    student,
  )
  const [item] = view().items
  assert.equal(view(other).items.length, 0)
  await post('publish', { id: item.id })
  assert.equal(view(other).items[0].details, undefined)
  assert.equal(view(other).items[0].author, undefined)
  await assert.rejects(post('claim', { id: item.id, note: 'My notebook' }, student), forbidden)
  await post('claim', { id: item.id, note: 'Red cover' }, other)
  assert.equal(view(student).claims.length, 0)
  const [claim] = view().claims
  await post('return', { id: item.id, claimId: claim.id })
  assert.equal(view(other).claims[0].status, 'Returned')
  await assert.rejects(post('return', { id: item.id, claimId: claim.id }), conflict)
})

test('meal orders atomically enforce parent controls, stock, wallet confirmation, single debit and refund', async (t) => {
  const { db, post, view } = fixture(t, 'canteen')
  const studentId = student.id
  await treasury(db, admin, 'POST', 'wallets', null, {
    action: 'deposit',
    amountMinor: 1500,
    latest: null,
    studentId,
    confirmed: true,
    reference: 'Receipt 42',
  })
  await post('menu', { name: 'Pasta', date, stock: 4, allergens: 'Wheat', price: 400 })
  const [meal] = view(student).menu
  const [account] = view(parent).accounts
  assert.equal(account.balance, 1500)
  assert.deepEqual(view().accounts, [])
  const limit = { studentId, revision: 0, limitMinor: 800 }
  await assert.rejects(post('limit', limit, student), forbidden)
  await assert.rejects(post('limit', { ...limit, studentId: other.id }, parent), forbidden)
  await post('limit', limit, parent)
  const order = {
    menuId: meal.id,
    studentId,
    quantity: 2,
    total: 800,
    confirmed: true,
    revision: 1,
    latest: account.latest,
  }
  await assert.rejects(post('order', { ...order, revision: 0 }, student), conflict)
  await assert.rejects(post('order', { ...order, total: 1 }, student), { status: 400 })
  await assert.rejects(post('order', { ...order, confirmed: false }, student), { status: 400 })
  await assert.rejects(post('order', { ...order, quantity: 3, total: 1200 }, student), conflict)
  await assert.rejects(post('order', order, other), forbidden)
  await assert.rejects(post('order', order), forbidden)
  // Abort the final write after both the wallet debit and stock movement.
  db.exec(`CREATE TEMP TRIGGER fail_order BEFORE INSERT ON campus_orders
    BEGIN SELECT RAISE(ABORT, 'Order unavailable'); END`)
  await assert.rejects(post('order', order, parent), /Order unavailable/)
  assert.equal(view(student).accounts[0].balance, 1500)
  assert.equal(view(student).accounts[0].latest, account.latest)
  assert.equal(view().menu[0].stock, 4)
  assert.deepEqual(view().orders, [])
  db.exec('DROP TRIGGER fail_order')
  await post('order', order, parent)
  await assert.rejects(post('order', order, parent), conflict)
  const [after] = view(student).accounts
  assert.equal(after.spent, 800)
  assert.equal(after.balance, 700)
  assert.equal(view().menu[0].stock, 2)
  assert.equal(view(other).orders.length, 0)
  await assert.rejects(
    post('order', { ...order, quantity: 1, total: 400, latest: after.latest }, student),
    conflict,
  )
  const [paid] = view().orders
  await assert.rejects(post('refund', { id: paid.id }, other), forbidden)
  await post('refund', { id: paid.id })
  await assert.rejects(post('refund', { id: paid.id }), conflict)
  assert.equal(view(student).accounts[0].balance, 1500)
  assert.equal(view(parent).accounts[0].spent, 0)
  assert.equal(view().menu[0].stock, 4)
  const latest = view(student).accounts[0].latest
  await post('order', { ...order, latest }, student)
  const [next] = view().orders
  await post('serve', { id: next.id })
  await assert.rejects(post('refund', { id: next.id }, parent), conflict)
  assert.equal(view(parent).orders[0].status, 'Served')
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.deepEqual(view(parent).accounts, [])
  assert.deepEqual(view(parent).orders, [])
  await assert.rejects(post('order', order, parent), forbidden)
})
