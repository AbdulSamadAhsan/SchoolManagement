import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { edit } from './campus.mjs'
import { editRecord } from './records.mjs'
import { read } from './services.mjs'

test('school services reveal current rooms and borrowing history only to assigned users and linked parents', (t) => {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'school@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const add = (type, data) => editRecord(db, 'POST', type, null, data)
  const user = (id) => db.prepare('SELECT id,role FROM users WHERE id=?').get(id)
  const services = (id) => read(db, user(id)).services
  const admin = user('ADM-001')
  assert.deepEqual(read(db, admin), {})
  assert.deepEqual(read(db, null), {})
  add('students', { name: 'First' })
  add('students', { name: 'Second' })
  add('teachers', { name: 'Teacher' })
  add('parents', { name: 'Parent', studentIds: ['STU-001'] })
  add('books', { name: 'Poems', author: 'A. Person', copies: 4 })
  for (const borrowerId of ['STU-001', 'STU-002', 'TCH-001']) {
    add('loans', { bookId: 'BOK-001', borrowerId, issuedDate: '2020-01-01', dueDate: '2020-01-05' })
  }
  edit(db, admin, 'POST', 'rooms', null, { name: 'South', building: 'River', capacity: 2 })
  for (const bed of [1, 2])
    edit(db, admin, 'POST', 'stays', null, { roomId: 'ROM-001', studentId: 'STU-00' + bed, bed })
  const [session] = services('PAR-001').sessions
  add('events', {
    type: 'holiday',
    sessionId: session.id,
    name: 'School break',
    startDate: session.endDate,
  })
  for (const id of ['STU-001', 'STU-002', 'TCH-001', 'PAR-001']) {
    const { events, catalog, loans, hostel } = services(id)
    assert.equal(events[0].name, 'School break')
    assert.equal(catalog.length, 1)
    assert.equal(catalog[0].available, 1)
    assert.equal(Object.hasOwn(catalog[0], 'borrowerId'), false)
    assert.equal(loans.length, 1)
    assert.equal(loans[0].borrowerId, id === 'PAR-001' ? 'STU-001' : id)
    assert.equal(hostel.length, id === 'TCH-001' ? 0 : 1)
    assert.equal(hostel[0]?.studentId, id === 'TCH-001' ? undefined : loans[0].borrowerId)
  }
  edit(db, admin, 'PATCH', 'stays', 'STY-001', { release: true })
  assert.deepEqual(services('PAR-001').hostel, [])
  editRecord(db, 'PATCH', 'parents', 'PAR-001', { studentIds: ['STU-002'] })
  assert.equal(services('PAR-001').hostel[0].bed, 2)
  assert.equal(services('PAR-001').loans[0].borrowerId, 'STU-002')
  editRecord(db, 'PATCH', 'parents', 'PAR-001', { studentIds: [] })
  assert.deepEqual(services('PAR-001').hostel, [])
  assert.deepEqual(services('PAR-001').loans, [])
  for (const id of ['LON-001', 'LON-002', 'LON-003'])
    editRecord(db, 'PATCH', 'loans', id, { returnedDate: '2020-01-03' })
  editRecord(db, 'PATCH', 'books', 'BOK-001', { archived: true })
  assert.deepEqual(services('STU-001').catalog, [])
  assert.equal(services('STU-001').loans[0].name, 'Poems')
  assert.equal(services('STU-001').loans[0].returnedDate, '2020-01-03')
})
