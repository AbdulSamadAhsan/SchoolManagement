import { BranchField, branchName } from './office-branch'
import { lazy, Suspense, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BookPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  History,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { compare, matches, type Actions, type Entry, type School } from './model'
import { Avatar, Empty, Modal, Popup } from './ui'
import { SubmitForm } from './forms'
import './resources.css'

const ReservationDesk = lazy(() => import('./studentlife').then((m) => ({ default: m.ReservationDesk })))

export interface LibraryBook extends Entry {
  author: string
  isbn: string
  copies: number
  archived: boolean
}
export interface BookLoan {
  id: string
  bookId: string
  borrowerId: string
  issuedDate: string
  dueDate: string
  returnedDate: string | null
}
interface Movement {
  id: string
  direction: 'in' | 'out'
  quantity: number
  date: string
  note: string
}
export interface InventoryItem extends Entry {
  branchId?: string | null
  location: string
  quantity: number
  minimum: number
  archived: boolean
  movements: Movement[]
}

type CatalogRow = LibraryBook | InventoryItem
type Screen =
  | { mode: 'book'; book?: LibraryBook }
  | { mode: 'item'; item?: InventoryItem }
  | { mode: 'history' | 'retire'; record: CatalogRow }
  | { mode: 'issue'; book?: LibraryBook }
  | { mode: 'return'; loan: BookLoan }
  | { mode: 'stock'; item: InventoryItem; direction: 'in' | 'out' }
type OpenScreen = (screen: Screen) => void

const dateAt = (days = 0) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
const dateLabel = (date: string) =>
  new Date(date + 'T12:00:00').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
const isBook = (row: CatalogRow): row is LibraryBook => 'copies' in row
const statusOf = (l: BookLoan) => (l.returnedDate ? 'Returned' : l.dueDate < dateAt() ? 'Overdue' : 'On loan')
const stockStatus = (item: InventoryItem) =>
  item.archived
    ? 'Archived'
    : item.quantity === 0
      ? 'Out of stock'
      : item.quantity <= item.minimum
        ? 'Low stock'
        : 'In stock'
const stockLabel = (direction: Movement['direction']) => (direction === 'in' ? 'Stock in' : 'Stock out')
const upper = 999999999

function bookLoans(school: School, book: LibraryBook) {
  return (school.loans || []).filter((l) => l.bookId === book.id)
}
function onShelf(school: School, book: LibraryBook) {
  return book.copies - bookLoans(school, book).filter((l) => !l.returnedDate).length
}
function circulation(school: School, book: LibraryBook) {
  const shelf = onShelf(school, book)
  const queue = (school.studentlife?.reservations || []).filter(
    (r) => r.bookId === book.id && r.status === 'Waiting',
  )
  const free = Math.max(0, shelf - queue.length)
  return { shelf, queue, free, label: free + ' free · ' + shelf + '/' + book.copies + ' on shelf' }
}
function borrower(school: School, loan: BookLoan) {
  return (
    school.students.find((s) => s.id === loan.borrowerId) ||
    school.teachers.find((t) => t.id === loan.borrowerId)!
  )
}
function retireLabel(school: School, row: CatalogRow) {
  const book = isBook(row)
  const used = book ? bookLoans(school, row).length : row.movements.length
  return (row.archived ? 'Restore ' : used ? 'Archive ' : 'Delete ') + (book ? 'book' : 'item')
}
function Badge({ label }: { label: string }) {
  const tone =
    label === 'Overdue' || label === 'Out of stock'
      ? 'pink'
      : label === 'Low stock' || label === 'Reserved'
        ? 'yellow'
        : ['Returned', 'Archived', 'On loan'].includes(label)
          ? 'lilac'
          : 'mint'
  return <span className={'res-badge tone ' + tone}>{label}</span>
}

type Save = (
  path: string,
  data: object,
  method: 'POST' | 'PATCH' | 'DELETE',
  message: string,
) => Promise<void>
type PanelProps = { school: School; close: () => void; save: Save }

function Editor({
  school,
  screen,
  close,
  save,
}: { screen: Extract<Screen, { mode: 'book' | 'item' }> } & PanelProps) {
  const isTitle = screen.mode === 'book'
  const row = isTitle ? screen.book : screen.item
  const noun = isTitle ? 'book' : 'item'
  const title = (row ? 'Edit ' : 'Add ') + noun
  return (
    <Modal title={title} close={close}>
      <SubmitForm
        submit={row ? 'Save changes' : title}
        close={close}
        onSave={(data) => {
          const values: Record<string, unknown> = Object.fromEntries(data)
          for (const key of ['copies', 'minimum', 'quantity'])
            if (data.has(key)) values[key] = Number(data.get(key))
          return save(
            (isTitle ? 'books' : 'inventory') + (row ? '/' + row.id : ''),
            values,
            row ? 'PATCH' : 'POST',
            (isTitle ? 'Book' : 'Item') + (row ? ' updated' : ' added'),
          )
        }}
      >
        <label>
          {isTitle ? 'Title' : 'Item name'}
          <input
            name="name"
            required
            maxLength={120}
            data-focus
            defaultValue={row?.name}
            placeholder={isTitle ? 'Book title' : 'e.g. Whiteboard markers'}
          />
        </label>
        {!row && !isTitle && <BranchField school={school} />}
        {isTitle ? (
          <>
            <label>
              Author <span className="muted">(optional)</span>
              <input
                name="author"
                maxLength={120}
                defaultValue={screen.book?.author}
                placeholder="Author name"
              />
            </label>
            <label>
              ISBN <span className="muted">(optional)</span>
              <input
                name="isbn"
                maxLength={32}
                defaultValue={screen.book?.isbn}
                placeholder="10 or 13 digits"
              />
            </label>
            <label>
              Copies
              <input
                type="number"
                required
                min={1}
                max={upper}
                name="copies"
                defaultValue={screen.book?.copies ?? 1}
              />
            </label>
          </>
        ) : (
          <>
            <label>
              Location <span className="muted">(optional)</span>
              <input
                name="location"
                maxLength={120}
                defaultValue={screen.item?.location}
                placeholder="Room or storage area"
              />
            </label>
            {!row && (
              <label>
                Opening quantity
                <input type="number" name="quantity" required min={0} max={upper} defaultValue={0} />
              </label>
            )}
            <label>
              Low stock level
              <input
                name="minimum"
                type="number"
                required
                min={0}
                max={upper}
                defaultValue={screen.item?.minimum ?? 0}
              />
              <small>Show a warning when the quantity reaches this level.</small>
            </label>
          </>
        )}
      </SubmitForm>
    </Modal>
  )
}

function Issue({ school, close, save, book }: PanelProps & { book?: LibraryBook }) {
  const [query, setQuery] = useState('')
  const [bookId, setBookId] = useState(book?.id || '')
  const [personId, choose] = useState('')
  const [issuedDate, setIssuedDate] = useState(dateAt())
  const persons = [...school.students, ...school.teachers]
  const person = persons.find((p) => p.id === personId)
  const hits = persons.filter((p) => matches(p, query)).sort(compare)
  const active = (school.loans || []).filter((l) => !l.returnedDate && l.borrowerId === personId)
  const overdue = active.some((l) => l.dueDate < dateAt() || l.dueDate < issuedDate)
  const duplicate = active.some((l) => l.bookId === bookId)
  const selected = school.books?.find((b) => b.id === bookId)
  const stock = selected && circulation(school, selected)
  const hold = stock?.queue.find((r) => r.studentId === personId)
  const blocked = overdue
    ? 'Return this borrower’s overdue books before issuing another.'
    : duplicate
      ? 'This borrower already has a copy on loan.'
      : person && stock && !stock.free && (hold?.position ?? Infinity) > stock.shelf
        ? 'All remaining copies are reserved for other students.'
        : ''
  return (
    <Modal title="Issue book" close={close}>
      <SubmitForm
        close={close}
        submit="Issue book"
        disabled={!person || !bookId || !!blocked}
        onSave={(data) =>
          save(
            'loans',
            { bookId, borrowerId: personId, issuedDate, dueDate: data.get('dueDate') },
            'POST',
            'Book issued',
          )
        }
      >
        <label>
          Book
          <select required value={bookId} aria-label="Book" onChange={(e) => setBookId(e.target.value)}>
            <option value="">Choose a book</option>
            {(school.books || [])
              .filter((b) => !b.archived)
              .map((b) => {
                const { shelf, label } = circulation(school, b)
                return (
                  <option key={b.id} value={b.id} disabled={!shelf}>
                    {b.name} · {b.isbn || b.id} · {label}
                  </option>
                )
              })}
          </select>
        </label>
        {person ? (
          <div className="identity res-person">
            <Avatar person={person} />
            <span>
              <b>{person.name}</b>
              <small>{person.id}</small>
            </span>
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                choose('')
                setQuery('')
              }}
            >
              Change
            </button>
          </div>
        ) : (
          <fieldset>
            <legend>Borrower</legend>
            <div className="selection">
              <div className="selection-tools">
                <Search size={16} />
                <input
                  type="search"
                  data-focus
                  aria-label="Find a borrower"
                  placeholder="Find a student or teacher"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="options">
                {hits.map((p) => (
                  <button type="button" className="class-link" key={p.id} onClick={() => choose(p.id)}>
                    <Avatar person={p} size={29} />
                    <span>{p.name}</span>
                    <small>
                      {'classId' in p ? 'Student' : 'Teacher'} · {p.id}
                    </small>
                  </button>
                ))}
                {!hits.length && <p className="no-match">No matching students or teachers.</p>}
              </div>
            </div>
          </fieldset>
        )}
        {blocked && (
          <p role="alert" className="error">
            {blocked}
          </p>
        )}
        <div className="res-pair">
          <label>
            Issue date
            <input
              required
              type="date"
              max={dateAt()}
              value={issuedDate}
              onChange={(e) => setIssuedDate(e.target.value)}
            />
          </label>
          <label>
            Due date
            <input type="date" name="dueDate" required min={issuedDate} defaultValue={dateAt(14)} />
          </label>
        </div>
      </SubmitForm>
    </Modal>
  )
}

function HistoryPanel({
  school,
  record,
  show,
  close,
}: Pick<PanelProps, 'school' | 'close'> & { record: CatalogRow; show: OpenScreen }) {
  const book = isBook(record)
  const history = book ? bookLoans(school, record) : record.movements
  return (
    <Modal title={book ? 'Book details' : 'Item details'} close={close}>
      <div className="form-body res-history">
        <div>
          <h2>{record.name}</h2>
          <small>
            {record.id} ·{' '}
            {book
              ? [record.author, record.isbn && 'ISBN ' + record.isbn].filter(Boolean).join(' · ') ||
                'No author listed'
              : record.location || 'No location listed'}
          </small>
        </div>
        <div className="hint">
          {book
            ? circulation(school, record).label
            : record.quantity + ' in stock · Low stock level ' + record.minimum}
        </div>
        <div>
          <h3>
            {book ? 'Loan history' : 'Stock history'} ({history.length})
          </h3>
          {history.map((entry) => {
            if ('borrowerId' in entry) {
              const person = borrower(school, entry)
              return (
                <div className="res-event" key={entry.id}>
                  <div>
                    <b>
                      {person.name} · {person.id}
                    </b>
                    <small>
                      Issued {dateLabel(entry.issuedDate)} ·{' '}
                      {entry.returnedDate
                        ? 'Returned ' + dateLabel(entry.returnedDate)
                        : 'Due ' + dateLabel(entry.dueDate)}
                    </small>
                  </div>
                  {entry.returnedDate ? (
                    <Badge label="Returned" />
                  ) : (
                    <button className="text-btn" onClick={() => show({ mode: 'return', loan: entry })}>
                      Return book
                    </button>
                  )}
                </div>
              )
            }
            return (
              <div className="res-event" key={entry.id}>
                <div>
                  <b>
                    {stockLabel(entry.direction)} · {dateLabel(entry.date)}
                  </b>
                  {entry.note && <small>{entry.note}</small>}
                </div>
                <strong className={'res-delta ' + entry.direction}>
                  {entry.direction === 'in' ? '+' : '−'}
                  {entry.quantity}
                </strong>
              </div>
            )
          })}
          {!history.length && <small>No history yet.</small>}
        </div>
      </div>
      <div className="modal-actions">
        {record.archived ? (
          <button className="secondary" onClick={() => show({ mode: 'retire', record })}>
            {retireLabel(school, record)}
          </button>
        ) : book ? (
          <>
            <button className="secondary" onClick={() => show({ mode: 'book', book: record })}>
              Edit book
            </button>
            <button
              className="primary"
              disabled={!onShelf(school, record)}
              onClick={() => show({ mode: 'issue', book: record })}
            >
              Issue book
            </button>
          </>
        ) : (
          <>
            <button
              className="secondary"
              disabled={!record.quantity}
              onClick={() => show({ mode: 'stock', direction: 'out', item: record })}
            >
              Stock out
            </button>
            <button
              className="primary"
              onClick={() => show({ mode: 'stock', direction: 'in', item: record })}
            >
              Stock in
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

function ResourceModal({
  screen,
  show,
  school,
  save,
  close,
}: PanelProps & { screen: Screen; show: OpenScreen }) {
  const common = { school, save, close }
  if (screen.mode === 'book' || screen.mode === 'item') return <Editor {...common} screen={screen} />
  if (screen.mode === 'issue') return <Issue {...common} book={screen.book} />
  if (screen.mode === 'return') {
    const loan = screen.loan
    const person = borrower(school, loan)
    return (
      <Modal title="Return book" close={close}>
        <SubmitForm
          close={close}
          submit="Return book"
          onSave={(data) =>
            save('loans/' + loan.id, { returnedDate: data.get('returnedDate') }, 'PATCH', 'Book returned')
          }
        >
          <p>
            Record the return of <strong>{school.books!.find((b) => b.id === loan.bookId)?.name}</strong> from{' '}
            {person.name} ({person.id}).
          </p>
          <label>
            Return date
            <input
              type="date"
              name="returnedDate"
              required
              min={loan.issuedDate}
              max={dateAt()}
              defaultValue={dateAt()}
            />
          </label>
        </SubmitForm>
      </Modal>
    )
  }
  if (screen.mode === 'stock') {
    const { direction, item } = screen
    const title = stockLabel(direction)
    return (
      <Modal title={title} close={close}>
        <SubmitForm
          close={close}
          submit={title}
          onSave={(data) =>
            save(
              'stock',
              {
                itemId: item.id,
                direction,
                quantity: Number(data.get('quantity')),
                date: data.get('date'),
                note: data.get('note'),
              },
              'POST',
              'Stock updated',
            )
          }
        >
          <div className="hint">
            <b>{item.name}</b>
            <small>
              {item.location && item.location + ' · '}
              {item.quantity} in stock
            </small>
          </div>
          <label>
            Quantity
            <input
              name="quantity"
              data-focus
              required
              type="number"
              min={1}
              max={direction === 'in' ? upper - item.quantity : item.quantity}
              placeholder="Number of units"
            />
          </label>
          <label>
            Movement date
            <input name="date" type="date" required defaultValue={dateAt()} max={dateAt()} />
          </label>
          <label>
            Note <span className="muted">(optional)</span>
            <input
              name="note"
              maxLength={120}
              placeholder={direction === 'in' ? 'Source or delivery reference' : 'Recipient or reason'}
            />
          </label>
        </SubmitForm>
      </Modal>
    )
  }
  const { record } = screen
  if (screen.mode === 'history')
    return <HistoryPanel record={record} show={show} close={close} school={school} />
  const label = retireLabel(school, record)
  const deleting = label.startsWith('Delete')
  const blocked = record.archived
    ? ''
    : isBook(record)
      ? onShelf(school, record) < record.copies
        ? 'Return outstanding copies before archiving this book.'
        : ''
      : record.quantity
        ? 'Move the remaining stock out before archiving this item.'
        : ''
  return (
    <Modal title={label + '?'} close={close}>
      <SubmitForm
        close={close}
        submit={label}
        disabled={!!blocked}
        danger={deleting}
        onSave={() =>
          save(
            (isBook(record) ? 'books/' : 'inventory/') + record.id,
            deleting ? {} : { archived: !record.archived },
            deleting ? 'DELETE' : 'PATCH',
            deleting ? 'Record deleted' : record.archived ? 'Restored' : 'Archived',
          )
        }
      >
        <p>
          <strong>{record.name}</strong>
        </p>
        <p>
          {blocked ||
            (deleting
              ? 'This record has no history. Deleting it cannot be undone.'
              : record.archived
                ? 'Restore this record to the active list?'
                : 'This will keep the history available in the archived list.')}
        </p>
      </SubmitForm>
    </Modal>
  )
}

function RowMenu({ record, school, show }: { record: CatalogRow; school: School; show: OpenScreen }) {
  return (
    <Popup label={'Actions for ' + record.name} trigger={<Ellipsis size={20} />}>
      <button onClick={() => show({ mode: 'history', record })}>
        <History />
        View details
      </button>
      {!record.archived &&
        (isBook(record) ? (
          <>
            <button
              disabled={!onShelf(school, record)}
              onClick={() => show({ mode: 'issue', book: record })}
            >
              <BookPlus />
              Issue book
            </button>
            <button onClick={() => show({ mode: 'book', book: record })}>
              <Pencil />
              Edit book
            </button>
          </>
        ) : (
          <>
            <button onClick={() => show({ mode: 'stock', direction: 'in', item: record })}>
              <ArrowDownLeft />
              Stock in
            </button>
            <button
              disabled={!record.quantity}
              onClick={() => show({ mode: 'stock', direction: 'out', item: record })}
            >
              <ArrowUpRight />
              Stock out
            </button>
            <button onClick={() => show({ mode: 'item', item: record })}>
              <Pencil />
              Edit item
            </button>
          </>
        ))}
      <button className={record.archived ? '' : 'danger'} onClick={() => show({ mode: 'retire', record })}>
        {record.archived ? (
          <ArchiveRestore />
        ) : retireLabel(school, record).startsWith('Delete') ? (
          <Trash2 />
        ) : (
          <Archive />
        )}
        {retireLabel(school, record)}
      </button>
    </Popup>
  )
}

interface ResourceRow {
  id: string
  item: CatalogRow
  title: string
  subtitle: string
  detail: string
  keyword: string
  status: string
  amount: string
  loan?: BookLoan
}
type View = 'books' | 'loans' | 'inventory'
function getRows(school: School, view: View): ResourceRow[] {
  if (view === 'inventory')
    return (school.inventory || []).map((item) => ({
      id: item.id,
      item,
      title: item.name,
      subtitle: [item.location || 'No location', branchName(school, item.branchId)]
        .filter(Boolean)
        .join(' · '),
      detail: 'Alert at ' + item.minimum,
      keyword: item.id,
      status: stockStatus(item),
      amount: String(item.quantity),
    }))
  const books = school.books || []
  if (view === 'loans')
    return (school.loans || []).map((loan) => {
      const book = books.find((b) => b.id === loan.bookId)!
      const person = borrower(school, loan)
      return {
        item: book,
        loan,
        id: loan.id,
        title: book.name,
        subtitle: person.name + ' · ' + person.id,
        detail: 'Issued ' + dateLabel(loan.issuedDate),
        keyword: book.isbn + ' ' + book.id + ' ' + loan.id,
        status: statusOf(loan),
        amount: loan.returnedDate
          ? 'Returned ' + dateLabel(loan.returnedDate)
          : 'Due ' + dateLabel(loan.dueDate),
      }
    })
  return books.map((book) => {
    const { free, shelf, label } = circulation(school, book)
    return {
      item: book,
      id: book.id,
      title: book.name,
      subtitle: book.author || book.id,
      detail: book.isbn || '—',
      keyword: book.id,
      status: book.archived ? 'Archived' : free ? 'Available' : shelf ? 'Reserved' : 'All on loan',
      amount: book.archived ? book.copies + ' copies' : label,
    }
  })
}

const pages = {
  books: {
    filters: ['Available', 'Reserved', 'All on loan', 'Archived'],
    headings: ['Title', 'ISBN', 'Copies'],
    label: 'books',
    empty: 'No books yet',
    tip: 'Add a title and its copy count to start lending books.',
  },
  loans: {
    filters: ['On loan', 'Overdue', 'Returned'],
    headings: ['Book & borrower', 'Issued', 'Due / returned'],
    label: 'loans',
    empty: 'No loans yet',
    tip: 'Issue a book to a student or teacher to track it here.',
  },
  inventory: {
    filters: ['In stock', 'Low stock', 'Out of stock', 'Archived'],
    headings: ['Item & location', 'Low stock level', 'Quantity'],
    label: 'items',
    empty: 'No inventory items yet',
    tip: 'Add an item with its location and opening quantity.',
  },
}
const pageSize = 10
function Resources({
  school,
  write,
  library,
}: {
  school: School
  write: Actions['write']
  library: boolean
}) {
  const [view, setView] = useState<View>(library ? 'books' : 'inventory')
  const [holds, setHolds] = useState(false)
  const [screen, show] = useState<Screen>()
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const data = pages[view]
  const all = getRows(school, view)
  const needle = query.toLowerCase().trim()
  const rows = all.filter(
    (r) =>
      (filter ? filter === r.status : r.status !== 'Archived') &&
      [r.title, r.subtitle, r.detail, r.keyword].join(' ').toLowerCase().includes(needle),
  )
  const pagesCount = Math.ceil(rows.length / pageSize)
  const current = Math.max(0, Math.min(page, pagesCount - 1))
  const from = current * pageSize
  const close = () => show(undefined)
  function select(section: View) {
    setHolds(false)
    setView(section)
    setFilter('')
    setQuery('')
    setPage(0)
  }
  const save: Save = async (path, body, method, message) => {
    await write(path, body, method, message)
    if (path === 'loans') select('loans')
    else if (path === 'books' || path === 'inventory' || screen?.mode === 'retire') select(view)
    close()
  }
  const canIssue = school.books?.some((book) => !book.archived && onShelf(school, book) > 0)
  const overdue = library ? school.loans?.filter((l) => statusOf(l) === 'Overdue').length || 0 : 0
  const flagged = all.filter((r) => r.status === 'Low stock' || r.status === 'Out of stock').length
  const Icon = library ? BookOpen : Package
  return (
    <>
      <div className="page-head">
        <h1>{library ? 'Library' : 'Inventory'}</h1>
        {holds ? null : view === 'loans' ? (
          <button className="primary" disabled={!canIssue} onClick={() => show({ mode: 'issue' })}>
            <BookPlus />
            Issue book
          </button>
        ) : (
          <button className="primary" onClick={() => show({ mode: library ? 'book' : 'item' })}>
            <Plus />
            {library ? 'Add book' : 'Add item'}
          </button>
        )}
      </div>
      <section className="panel resources">
        {library && (
          <div className="res-tabs" style={{ flexWrap: 'wrap', rowGap: 0 }}>
            <button aria-pressed={!holds && view === 'books'} onClick={() => select('books')}>
              Catalog
            </button>
            <button aria-pressed={!holds && view === 'loans'} onClick={() => select('loans')}>
              Loans
            </button>
            {school.studentlife && (
              <button aria-pressed={holds} onClick={() => setHolds(true)}>
                Reservations
              </button>
            )}
            {overdue > 0 && (
              <button
                className="res-flag"
                onClick={() => {
                  select('loans')
                  setFilter('Overdue')
                }}
              >
                {overdue} overdue
              </button>
            )}
          </div>
        )}
        {holds ? (
          <Suspense fallback={<div className="empty">Loading reservations…</div>}>
            <ReservationDesk school={school} write={write} />
          </Suspense>
        ) : (
          <>
            <div className="toolbar">
              <label className="filter-search">
                <Search size={18} />
                <input
                  value={query}
                  type="search"
                  aria-label={'Search ' + data.label}
                  placeholder={
                    view === 'books'
                      ? 'Search titles, authors or ISBNs…'
                      : view === 'loans'
                        ? 'Search books or borrowers…'
                        : 'Search items or locations…'
                  }
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPage(0)
                  }}
                />
              </label>
              {!library && flagged > 0 && (
                <small>
                  {flagged} {flagged === 1 ? 'item needs' : 'items need'} restocking
                </small>
              )}
              <select
                value={filter}
                aria-label={'Filter ' + data.label}
                onChange={(e) => {
                  setFilter(e.target.value)
                  setPage(0)
                }}
              >
                <option value="">{view === 'loans' ? 'All loans' : 'Active ' + data.label}</option>
                {data.filters.map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </div>
            {rows.length ? (
              <>
                <table className={'res-table ' + view}>
                  <thead>
                    <tr>
                      {data.headings.map((heading) => (
                        <th key={heading}>{heading}</th>
                      ))}
                      <th>Status</th>
                      <th className="res-actions">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(from, from + pageSize).map((row) => (
                      <tr key={row.id} onClick={() => show({ mode: 'history', record: row.item })}>
                        <td>
                          <button
                            className="item-link"
                            onClick={(e) => {
                              e.stopPropagation()
                              show({ mode: 'history', record: row.item })
                            }}
                          >
                            <span className={'entry-icon tone ' + (library ? 'lilac' : 'yellow')}>
                              <Icon size={18} />
                            </span>
                            <span>
                              {row.title}
                              <small>{row.subtitle}</small>
                            </span>
                          </button>
                          <small className="res-mobile">{row.amount}</small>
                        </td>
                        <td>{row.detail}</td>
                        <td>{row.amount}</td>
                        <td>
                          <Badge label={row.status} />
                        </td>
                        <td className="res-actions" onClick={(e) => e.stopPropagation()}>
                          {row.loan ? (
                            row.loan.returnedDate ? (
                              <Check size={18} aria-label="Returned" />
                            ) : (
                              <button
                                className="text-btn"
                                onClick={() => show({ mode: 'return', loan: row.loan! })}
                              >
                                Return book
                              </button>
                            )
                          ) : (
                            <RowMenu record={row.item} school={school} show={show} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pagesCount > 1 && (
                  <div className="pagination">
                    <span>
                      Showing {from + 1}–{from + rows.slice(from, from + pageSize).length} of {rows.length}
                    </span>
                    <button
                      className="icon-btn"
                      aria-label="Previous page"
                      disabled={!current}
                      onClick={() => setPage(current - 1)}
                    >
                      <ChevronLeft />
                    </button>
                    <span>
                      {current + 1} / {pagesCount}
                    </span>
                    <button
                      className="icon-btn"
                      aria-label="Next page"
                      disabled={current + 1 === pagesCount}
                      onClick={() => setPage(current + 1)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                )}
              </>
            ) : filter || query ? (
              <Empty title={'No matching ' + data.label}>
                <button className="text-btn" onClick={() => select(view)}>
                  Clear filters
                </button>
              </Empty>
            ) : (
              <div className="empty">
                <span className={'entry-icon tone ' + (library ? 'lilac' : 'yellow')}>
                  <Icon size={20} />
                </span>
                <b>{all.length ? 'No active ' + data.label : data.empty}</b>
                {all.length ? (
                  <button className="text-btn" onClick={() => setFilter('Archived')}>
                    View archived {data.label}
                    <ArrowRight />
                  </button>
                ) : (
                  <span>{data.tip}</span>
                )}
              </div>
            )}
          </>
        )}
      </section>
      {screen && (
        <ResourceModal
          key={screen.mode}
          school={school}
          show={show}
          screen={screen}
          save={save}
          close={close}
        />
      )}
    </>
  )
}
export function Library({ school, write }: Actions) {
  return <Resources key="library" school={school} write={write} library />
}
export function Inventory({ school, write }: Actions) {
  return <Resources key="inventory" school={school} write={write} library={false} />
}
