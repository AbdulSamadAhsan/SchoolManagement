import { assignBranch, owner, storageName, displayName } from './office-scope.mjs'
import { nextId } from './database.mjs'
import { schoolDate } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE,
    author TEXT NOT NULL COLLATE NOCASE,
    isbn TEXT NOT NULL,
    copies INTEGER NOT NULL CHECK (copies > 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS books_by_isbn ON books(isbn) WHERE isbn <> '';
  CREATE TABLE IF NOT EXISTS loans (
    id TEXT PRIMARY KEY,
    bookId TEXT NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
    borrowerId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    issuedDate TEXT NOT NULL,
    dueDate TEXT NOT NULL,
    returnedDate TEXT,
    CHECK (dueDate >= issuedDate),
    CHECK (returnedDate IS NULL OR returnedDate >= issuedDate)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS active_book_loan ON loans(bookId,borrowerId) WHERE returnedDate IS NULL;
  CREATE INDEX IF NOT EXISTS loans_by_borrower ON loans(borrowerId);
  CREATE TABLE IF NOT EXISTS inventory (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE,
    location TEXT NOT NULL COLLATE NOCASE,
    minimum INTEGER NOT NULL CHECK (minimum >= 0),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
    UNIQUE(name,location)
  );
  CREATE TABLE IF NOT EXISTS stock (
    id TEXT PRIMARY KEY,
    itemId TEXT NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
    direction TEXT NOT NULL CHECK (direction IN ('in','out')),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    date TEXT NOT NULL,
    note TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS stock_by_item ON stock(itemId);
`

export function read(db) {
  const books = db.prepare('SELECT * FROM books ORDER BY rowid DESC').all()
  for (const book of books) book.archived = Boolean(book.archived)
  const loans = db.prepare('SELECT * FROM loans ORDER BY rowid DESC').all()
  const inventory = db
    .prepare(
      'SELECT i.*,b.branchId FROM inventory i LEFT JOIN branch_records b ON b.recordId=i.id ORDER BY i.rowid DESC',
    )
    .all()
  const movements = new Map()
  for (const item of inventory) {
    item.name = displayName(item.name)
    item.archived = Boolean(item.archived)
    item.movements = []
    movements.set(item.id, item.movements)
  }
  for (const { itemId, ...movement } of db
    .prepare('SELECT * FROM stock ORDER BY date DESC, rowid DESC')
    .all()) {
    movements.get(itemId).push(movement)
  }
  return { books, loans, inventory }
}

function count(value, label, min = 0) {
  if (!Number.isSafeInteger(value) || value < min || value > 999999999) {
    throw new RequestError(label + ' must be a whole number between ' + min + ' and 999,999,999.')
  }
  return value
}
function getRecord(db, table, id, label) {
  const fields = table === 'users' ? 'id, name, role' : '*'
  const row = db
    .prepare('SELECT ' + fields + ' FROM ' + table + ' WHERE id=?')
    .get(field(id, label + ' ID', true))
  if (!row) throw new RequestError(label + ' not found.', 404)
  if (table === 'inventory') row.name = displayName(row.name)
  return row
}

function conflict(message) {
  throw new RequestError(message, 409)
}

function today() {
  return new Date().toISOString().slice(0, 10)
}

function completedDate(value, label) {
  const date = schoolDate(value, label)
  if (date > today()) throw new RequestError(label + ' cannot be in the future.')
  return date
}

// Preserve the transaction histories of retired resources. Only unused records
// can be permanently removed.
function retire(db, table, record, method, input, hasHistory, blocked) {
  if (method === 'DELETE') {
    if (blocked) conflict(blocked)
    if (hasHistory) conflict('This record has history. Archive it to keep that history.')
    db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(record.id)
    return { name: record.name, action: 'was deleted' }
  }
  if (input.archived !== undefined) {
    if (typeof input.archived !== 'boolean' || Object.keys(input).length !== 1)
      throw new RequestError('Invalid archive request.')
    if (input.archived && blocked) conflict(blocked)
    db.prepare('UPDATE ' + table + ' SET archived=? WHERE id=?').run(Number(input.archived), record.id)
    return { name: record.name, action: input.archived ? 'was archived' : 'was restored' }
  }
  if (record.archived) conflict('Restore this record before editing it.')
}

function editBook(db, method, id, input) {
  const previous = id && getRecord(db, 'books', id, 'Book')
  const usage =
    id &&
    db
      .prepare('SELECT count(*) AS total,count(*)-count(returnedDate) AS borrowed FROM loans WHERE bookId=?')
      .get(id)
  if (previous) {
    const reserved = db.prepare("SELECT 1 FROM book_reservations WHERE bookId=? AND status='Waiting'").get(id)
    const removed = retire(
      db,
      'books',
      previous,
      method,
      input,
      usage.total,
      (usage.borrowed && 'Return the outstanding copies first.') ||
        (reserved && 'Issue or cancel the outstanding reservations first.'),
    )
    if (removed) return removed
  }
  const data = { ...previous, ...input }
  const name = field(data.name, 'Title', true)
  const author = field(data.author, 'Author')
  const isbn = field(data.isbn, 'ISBN').replace(/[ -]/g, '').toUpperCase()
  if (isbn && !/^(?:\d{9}[\dX]|\d{13})$/.test(isbn))
    throw new RequestError('Enter a 10- or 13-character ISBN or leave the field blank.')
  const copies = count(data.copies, 'Copies', 1)
  if (usage && copies < usage.borrowed) conflict('The copy count cannot be lower than the number on loan.')
  const duplicate = isbn
    ? db.prepare('SELECT id FROM books WHERE isbn=?').get(isbn)
    : db.prepare("SELECT id FROM books WHERE name=? AND author=? AND isbn=''").get(name, author)
  if (duplicate && duplicate.id !== id)
    conflict('This title is already in the catalog. Edit its copy count or restore the archived record.')
  if (previous) {
    db.prepare('UPDATE books SET name=?, author=?, isbn=?, copies=? WHERE id=?').run(
      name,
      author,
      isbn,
      copies,
      id,
    )
  } else {
    db.prepare('INSERT INTO books (id,name,author,isbn,copies) VALUES (?,?,?,?,?)').run(
      nextId(db, 'book'),
      name,
      author,
      isbn,
      copies,
    )
  }
  return { name, action: previous ? 'was updated in the library' : 'was added to the library' }
}

function editLoan(db, method, id, input) {
  if (id) {
    if (method !== 'PATCH' || Object.keys(input).some((key) => key !== 'returnedDate'))
      throw new RequestError('Loans can only be updated by recording a return.')
    const current = getRecord(db, 'loans', id, 'Loan')
    if (current.returnedDate) conflict('This book has already been returned.')
    const returnedDate = completedDate(input.returnedDate, 'Return date')
    if (returnedDate < current.issuedDate)
      throw new RequestError('The return date cannot precede the issue date.')
    db.prepare('UPDATE loans SET returnedDate=? WHERE id=?').run(returnedDate, id)
    return {
      name: getRecord(db, 'books', current.bookId, 'Book').name,
      action: 'was returned to the library',
    }
  }
  const book = getRecord(db, 'books', input.bookId, 'Book')
  const person = getRecord(db, 'users', input.borrowerId, 'Borrower')
  if (!['student', 'teacher'].includes(person.role))
    throw new RequestError('Only students and teachers can borrow books.')
  const issuedDate = completedDate(input.issuedDate, 'Issue date')
  const dueDate = schoolDate(input.dueDate, 'Due date')
  if (dueDate < issuedDate) throw new RequestError('The due date cannot precede the issue date.')
  if (book.archived) conflict('Restore this book before lending it.')
  const borrowers = db
    .prepare('SELECT borrowerId FROM loans WHERE bookId=? AND returnedDate IS NULL')
    .all(book.id)
  if (borrowers.length >= book.copies) conflict('All copies are currently on loan.')
  if (borrowers.some((row) => row.borrowerId === person.id))
    conflict('This borrower already has a copy on loan.')
  // Hold one copy for each eligible position. If there are spare copies,
  // borrowers outside the queue can still check those out.
  const waiting = db
    .prepare(
      "SELECT id,studentId,requested FROM book_reservations WHERE bookId=? AND status='Waiting' ORDER BY rowid",
    )
    .all(book.id)
  const hold = waiting.find((r) => r.studentId === person.id)
  const free = book.copies - borrowers.length
  if (hold ? waiting.indexOf(hold) >= free : waiting.length >= free)
    conflict('These copies are reserved. Check the library reservation queue.')
  if (hold && issuedDate < hold.requested.slice(0, 10))
    conflict('The issue date cannot precede the reservation.')
  if (
    db
      .prepare('SELECT 1 FROM loans WHERE borrowerId=? AND returnedDate IS NULL AND dueDate<?')
      .get(person.id, today())
  ) {
    conflict('This borrower has an overdue book. Record its return before issuing another book.')
  }
  const loanId = nextId(db, 'loan')
  db.prepare('INSERT INTO loans (id,bookId,borrowerId,issuedDate,dueDate) VALUES (?,?,?,?,?)').run(
    loanId,
    book.id,
    person.id,
    issuedDate,
    dueDate,
  )
  if (hold)
    db.prepare("UPDATE book_reservations SET status='Issued', closed=?, loanId=? WHERE id=?").run(
      new Date().toISOString(),
      loanId,
      hold.id,
    )
  return { name: book.name, action: 'was issued to ' + person.name }
}

function moveStock(db, method, id, input) {
  if (id || method !== 'POST') throw new RequestError('Record a new stock movement to adjust inventory.')
  const item = getRecord(db, 'inventory', input.itemId, 'Item')
  if (item.archived) conflict('Restore this item before recording stock.')
  const direction = input.direction
  if (direction !== 'in' && direction !== 'out') throw new RequestError('Select stock in or stock out.')
  const quantity = count(input.quantity, 'Quantity', 1)
  const date = completedDate(input.date, 'Movement date')
  const note = field(input.note, 'Note')
  if (direction === 'out' && quantity > item.quantity)
    conflict('There is not enough stock for this withdrawal.')
  const balance = count(item.quantity + (direction === 'in' ? quantity : -quantity), 'Stock balance')
  const stockId = nextId(db, 'stock')
  db.prepare('INSERT INTO stock (id,itemId,direction,quantity,date,note) VALUES (?,?,?,?,?,?)').run(
    stockId,
    item.id,
    direction,
    quantity,
    date,
    note,
  )
  // A backdated withdrawal must leave every later balance nonnegative, even
  // if a more recent delivery covers the amount in today's stock.
  if (
    direction === 'out' &&
    date < today() &&
    db
      .prepare(
        `
      SELECT 1 FROM (
        SELECT SUM(CASE direction WHEN 'in' THEN quantity ELSE -quantity END)
          OVER (ORDER BY date, rowid) AS balance
        FROM stock WHERE itemId=?
      ) WHERE balance < 0 LIMIT 1
    `,
      )
      .get(item.id)
  )
    conflict('This withdrawal would make a past stock balance negative. Check the date and quantity.')
  db.prepare('UPDATE inventory SET quantity=? WHERE id=?').run(balance, item.id)
  return {
    stockId,
    name: item.name,
    action: 'stock ' + (direction === 'in' ? 'increased' : 'decreased') + ' by ' + quantity,
  }
}

function editItem(db, method, id, input) {
  const previous = id && getRecord(db, 'inventory', id, 'Item')
  if (previous) {
    if (method === 'DELETE' && db.prepare('SELECT 1 FROM purchase_lines WHERE itemId=?').get(id))
      conflict('This item has purchase history. Archive it to keep that history.')
    const history = db.prepare('SELECT 1 FROM stock WHERE itemId=?').get(id)
    const removed = retire(
      db,
      'inventory',
      previous,
      method,
      input,
      history,
      previous.quantity && 'Move the remaining stock out first.',
    )
    if (removed) return removed
    if (input.quantity !== undefined)
      throw new RequestError('Use stock in or stock out to change the quantity.')
  }
  const data = { ...previous, ...input }
  const name = field(data.name, 'Item name', true)
  const location = field(data.location, 'Location')
  const minimum = count(data.minimum === undefined ? 0 : data.minimum, 'Low stock level')
  const key = storageName(name, id ? owner(db, id) : input.branchId)
  const duplicate = db.prepare('SELECT id FROM inventory WHERE name=? AND location=?').get(key, location)
  if (duplicate && duplicate.id !== id)
    conflict('This item already exists at this location. Update or restore that record.')
  if (previous) {
    db.prepare('UPDATE inventory SET name=?, location=?, minimum=? WHERE id=?').run(
      key,
      location,
      minimum,
      id,
    )
  } else {
    const itemId = nextId(db, 'item')
    const quantity = count(data.quantity === undefined ? 0 : data.quantity, 'Opening quantity')
    db.prepare('INSERT INTO inventory (id,name,location,minimum,quantity) VALUES (?,?,?,?,0)').run(
      itemId,
      key,
      location,
      minimum,
    )
    assignBranch(db, itemId, input.branchId)
    if (quantity)
      moveStock(db, 'POST', null, {
        itemId,
        quantity,
        date: today(),
        direction: 'in',
        note: 'Opening stock',
      })
  }
  return { name, action: previous ? 'was updated in inventory' : 'was added to inventory' }
}

export function edit(db, method, collection, id, input) {
  if (collection === 'books') return editBook(db, method, id, input)
  if (collection === 'loans') return editLoan(db, method, id, input)
  if (collection === 'inventory') return editItem(db, method, id, input)
  if (collection === 'stock') return moveStock(db, method, id, input)
  throw new RequestError('Unknown resource.', 404)
}
