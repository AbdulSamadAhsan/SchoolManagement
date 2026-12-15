import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { readState } from './state.mjs'

const now = new Date().toISOString().slice(0, 10)
const future = '2999-01-01'
const book = { name: 'Cloud Atlas', author: 'David Mitchell', copies: 2, isbn: '978-0-375-50725-0' }
const item = { name: 'Pencil', location: 'Office', minimum: 4, quantity: 10 }
function school(t) {
  const db = openDatabase({
    dbPath: ':memory:',
    demo: false,
    admin: { email: 'admin@example.test', password: randomBytes(3).toString('hex') },
  })
  t.after(() => db.close())
  const { id } = db.prepare("SELECT id FROM users WHERE role='admin'").get()
  const state = () => readState(db, false, id)
  const add = (collection, body) => editRecord(db, 'POST', collection, null, body)
  const patch = (collection, id, body) => editRecord(db, 'PATCH', collection, id, body)
  const remove = (collection, id) => editRecord(db, 'DELETE', collection, id)
  add('students', { name: 'Avery' })
  add('students', { name: 'Sam' })
  add('teachers', { name: 'Lee' })
  const borrowerId = state().students[0].id
  add('parents', { name: 'Jordan', studentIds: [borrowerId] })
  return { db, state, add, patch, remove, borrowerId }
}

test('catalog validation, normalized ISBN, copy changes and unissued book removal', (t) => {
  const { state, add, patch, remove } = school(t)
  for (const bad of [
    { name: ' ' },
    { isbn: 'bad' },
    { author: 7 },
    { copies: 0 },
    { copies: 0.5 },
    { copies: '1' },
    { copies: -1 },
  ]) {
    assert.throws(() => add('books', { ...book, ...bad }), { status: 400 })
  }
  add('books', book)
  const [first] = state().books
  assert.deepEqual({ ...first }, { ...book, id: 'BOK-001', isbn: '9780375507250', archived: false })
  assert.equal(state().activity[0].kind, 'library')
  assert.throws(() => add('books', { ...book, isbn: '9780375507250' }), { status: 409 })
  add('books', { name: 'ABC', copies: 1 })
  assert.throws(() => add('books', { name: ' abc ', copies: 1 }), { status: 409 })
  const [second] = state().books
  assert.throws(() => patch('books', second.id, { isbn: first.isbn }), { status: 409 })
  patch('books', second.id, { copies: 4, author: 'Jay' })
  assert.equal(state().books[0].copies, 4)
  assert.equal(state().books[0].author, 'Jay')
  remove('books', first.id)
  remove('books', second.id)
  assert.deepEqual(state().books, [])
})

test('loans validate borrowers, dates, available copies and prevent duplicate returns', (t) => {
  const { db, state, add, patch, remove, borrowerId } = school(t)
  add('books', book)
  const { books, students, teachers, parents } = state()
  const loan = { bookId: books[0].id, borrowerId, issuedDate: now, dueDate: now }
  for (const bad of [
    { issuedDate: '2024-02-30' },
    { issuedDate: future, dueDate: future },
    { dueDate: '2000-10-02' },
    { borrowerId: parents[0].id },
  ]) {
    assert.throws(() => add('loans', { ...loan, ...bad }), { status: 400 })
  }
  assert.throws(() => add('loans', { ...loan, bookId: 'BOK-999' }), { status: 404 })
  assert.throws(() => add('loans', { ...loan, borrowerId: 'STU-999' }), { status: 404 })
  add('loans', loan)
  const [first] = state().loans
  assert.equal(first.id, 'LON-001')
  assert.throws(() => add('loans', loan), { status: 409 })
  add('loans', { ...loan, borrowerId: teachers[0].id })
  assert.throws(() => add('loans', { ...loan, borrowerId: students[1].id }), { status: 409 })
  assert.throws(() => patch('books', loan.bookId, { archived: true }), { status: 409 })
  assert.throws(() => patch('books', loan.bookId, { copies: 1 }), { status: 409 })
  assert.throws(() => remove('books', loan.bookId), { status: 409 })
  assert.throws(() => remove('teachers', teachers[0].id), { status: 409 })
  assert.throws(() => remove('loans', first.id), { status: 400 })
  for (const bad of [
    { returnedDate: '2022-03-02' },
    { returnedDate: future },
    { returnedDate: now, dueDate: now },
  ]) {
    assert.throws(() => patch('loans', first.id, bad), { status: 400 })
  }
  patch('loans', first.id, { returnedDate: now })
  assert.throws(() => patch('loans', first.id, { returnedDate: now }), { status: 409 })
  assert.throws(() => remove('students', borrowerId), { status: 409 })
  assert.throws(() => db.prepare('DELETE FROM users WHERE id=?').run(borrowerId), /FOREIGN KEY/)
  add('loans', { ...loan, borrowerId: students[1].id })
  for (const entry of state().loans.filter((l) => !l.returnedDate))
    patch('loans', entry.id, { returnedDate: now })
  assert.throws(() => remove('books', loan.bookId), { status: 409 })
  patch('books', loan.bookId, { archived: true })
  assert.equal(state().books[0].archived, true)
  assert.throws(() => add('loans', loan), { status: 409 })
  assert.throws(() => patch('books', loan.bookId, { name: 'Other' }), { status: 409 })
  patch('books', loan.bookId, { archived: false })
  add('loans', loan)
  assert.equal(state().loans.length, 4)
  assert.equal(state().loans.filter((l) => !l.returnedDate).length, 1)
})

test('overdue borrowers must first return outstanding titles, even for a backdated issue', (t) => {
  const { state, add, patch, borrowerId } = school(t)
  add('books', book)
  add('books', { name: 'Another title', copies: 1 })
  const [first, second] = state().books
  const loan = { bookId: first.id, borrowerId, issuedDate: '2020-01-01', dueDate: '2020-01-03' }
  add('loans', loan)
  const another = { ...loan, bookId: second.id }
  assert.throws(() => add('loans', another), /overdue/)
  assert.throws(() => add('loans', { ...another, issuedDate: now, dueDate: now }), /overdue/)
  patch('loans', state().loans[0].id, { returnedDate: now })
  add('loans', { ...another, issuedDate: now, dueDate: now })
  assert.equal(state().loans.length, 2)
})

test('stock balance, immutable movement history, archive and restoration', (t) => {
  const { state, add, patch, remove } = school(t)
  for (const bad of [{ name: '' }, { location: 7 }, { minimum: -1 }, { quantity: 1.5 }, { quantity: -1 }]) {
    assert.throws(() => add('inventory', { ...item, ...bad }), { status: 400 })
  }
  add('inventory', item)
  const [first] = state().inventory
  assert.equal(first.id, 'ITM-001')
  assert.equal(first.quantity, 10)
  assert.equal(first.movements[0].id, 'STK-001')
  assert.equal(first.movements[0].note, 'Opening stock')
  assert.equal(state().activity[0].kind, 'inventory')
  assert.throws(() => add('inventory', { ...item, location: 'office' }), { status: 409 })
  add('inventory', { name: 'Pencil', location: 'Study hall' })
  const [other] = state().inventory
  assert.throws(() => patch('inventory', other.id, { location: 'office' }), { status: 409 })
  remove('inventory', other.id)
  assert.throws(() => patch('inventory', first.id, { quantity: 0 }), { status: 400 })
  patch('inventory', first.id, { location: 'Reception', minimum: 2 })
  assert.equal(state().inventory[0].minimum, 2)
  assert.equal(state().inventory[0].location, 'Reception')
  const movement = { itemId: first.id, direction: 'out', quantity: 8, date: now, note: 'Class A' }
  for (const bad of [
    { direction: 'invalid' },
    { quantity: 0 },
    { quantity: 0.5 },
    { quantity: '1' },
    { date: future },
    { date: '2020-02-30' },
  ]) {
    assert.throws(() => add('stock', { ...movement, ...bad }), { status: 400 })
  }
  assert.throws(() => add('stock', { ...movement, itemId: 'ITM-999' }), { status: 404 })
  assert.throws(() => add('stock', { ...movement, quantity: 11 }), { status: 409 })
  assert.throws(() => add('stock', { ...movement, date: '2020-01-01' }), /past stock balance negative/)
  assert.throws(() => patch('inventory', first.id, { archived: true }), { status: 409 })
  assert.throws(() => remove('inventory', first.id), { status: 409 })
  assert.equal(state().inventory[0].movements.length, 1)
  add('stock', movement)
  assert.equal(state().inventory[0].quantity, 2)
  assert.throws(() => add('stock', movement), { status: 409 })
  assert.throws(() => patch('stock', first.movements[0].id, { quantity: 3 }), { status: 400 })
  assert.throws(() => remove('stock', first.movements[0].id), { status: 400 })
  add('stock', { ...movement, quantity: 2 })
  assert.equal(state().inventory[0].quantity, 0)
  assert.throws(() => remove('inventory', first.id), { status: 409 })
  patch('inventory', first.id, { archived: true })
  assert.equal(state().inventory[0].archived, true)
  assert.throws(() => add('stock', { ...movement, direction: 'in' }), { status: 409 })
  patch('inventory', first.id, { archived: false })
  add('stock', { ...movement, direction: 'in' })
  const [result] = state().inventory
  assert.equal(result.quantity, 8)
  assert.deepEqual(
    result.movements.map((m) => [m.direction, m.quantity]),
    [
      ['in', 8],
      ['out', 2],
      ['out', 8],
      ['in', 10],
    ],
  )
})

test('catalog, loans and stock history are visible only in the administrator state', (t) => {
  const { db, state, add, borrowerId } = school(t)
  add('books', book)
  add('loans', { bookId: state().books[0].id, borrowerId, issuedDate: now, dueDate: now })
  add('inventory', item)
  const { students, teachers, parents } = state()
  for (const person of [null, ...students, ...teachers, ...parents]) {
    const data = readState(db, false, person?.id)
    for (const key of ['books', 'loans', 'inventory', 'stock']) assert.equal(Object.hasOwn(data, key), false)
  }
})
