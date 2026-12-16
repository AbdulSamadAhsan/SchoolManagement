import { useState } from 'react'
import { Award, BedSingle, BookOpen, CalendarDays, IdCard, Search } from 'lucide-react'
import { serverTime, type AcademicSession, type Actions } from './model'
import type { BookLoan, LibraryBook } from './resources'
import { CalendarPage, type SchoolEvent } from './calendar'
import { PersonalCard } from './id-cards'
import { IssuedCertificates } from './publications'
import { ReservationDesk } from './studentlife'
import { Empty } from './ui'
import './services.css'

type Title = Pick<LibraryBook, 'name' | 'author' | 'isbn'>
interface ServicesData {
  sessions: AcademicSession[]
  events: SchoolEvent[]
  catalog: (Title & { id: string; onShelf: number; available: number })[]
  loans: (Title & Omit<BookLoan, 'bookId'>)[]
  hostel: { studentId: string; bed: number; arrival: string; name: string; building: string }[]
}
export interface ServicesState {
  services?: ServicesData
}

const tabs = {
  Calendar: CalendarDays,
  Library: BookOpen,
  Hostel: BedSingle,
  'ID card': IdCard,
  Certificates: Award,
}
type Tab = keyof typeof tabs

const displayDate = (s: string) =>
  new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { dateStyle: 'medium' })

function Reading({
  services,
  personId,
  school,
  write,
}: { services: ServicesData; personId: string } & Pick<Actions, 'school' | 'write'>) {
  const [query, search] = useState('')
  const [view, choose] = useState('Loans')
  const today = new Date(serverTime()).toISOString().slice(0, 10)
  const loans = services.loans.filter((loan) => loan.borrowerId === personId)
  const matches = (book: Title) =>
    [book.name, book.author, book.isbn].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const positions = new Map(
    school.studentlife?.reservations?.filter((r) => r.status === 'Waiting').map((r) => [r.bookId, r.position]),
  )
  const available = services.catalog
    .map((book) => ({
      ...book,
      ready: (positions.get(book.id) ?? Infinity) <= book.onShelf,
      borrowed: school.studentlife?.borrowed?.includes(book.id),
    }))
    .filter((b) => matches(b) && (view !== 'Available' || b.ready || (!b.borrowed && b.available > 0)))
  const results = view === 'Loans' ? loans.filter(matches) : available
  return (
    <section className={view === 'Reservations' ? 'panel' : 'panel service-library'}>
      <div className="toolbar">
        {view !== 'Reservations' ? (
          <label className="filter-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search books"
              placeholder="Title, author or ISBN"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        ) : (
          <b>Library</b>
        )}
        <select aria-label="Library view" value={view} onChange={(e) => choose(e.target.value)}>
          <option value="Loans">Loans ({loans.length})</option>
          <option value="Catalog">Library catalog</option>
          <option value="Available">Available books</option>
          {school.user.role === 'student' && <option value="Reservations">Reservations</option>}
        </select>
      </div>
      {view === 'Reservations' ? (
        <ReservationDesk school={school} write={write} />
      ) : (
        <>
          {!results.length && (
            <Empty
              title={
                query
                  ? 'No matching books'
                  : view === 'Loans'
                    ? 'No borrowing history'
                    : 'No books available'
              }
              hint={
                query
                  ? 'Try another title or author.'
                  : view === 'Loans'
                    ? 'Choose Library catalog to browse school books.'
                    : view === 'Available' && school.user.role === 'student'
                      ? 'Choose Reservations to join the queue for a book.'
                      : 'Check back later for new titles.'
              }
            />
          )}
          {results.map((record) => {
            const loan = 'dueDate' in record
            const overdue = loan && !record.returnedDate && record.dueDate < today
            return (
              <article key={record.id}>
                <span className="entry-icon tone blue">
                  <BookOpen size={18} />
                </span>
                <div>
                  <b>{record.name}</b>
                  <small>{[record.author, record.isbn].filter(Boolean).join(' · ')}</small>
                  {loan && <small>Borrowed {displayDate(record.issuedDate)}</small>}
                  {!loan && <small>{record.onShelf} on shelf · {record.available} unreserved</small>}
                </div>
                <span
                  className={
                    'tone service-badge ' +
                    (overdue
                      ? 'pink'
                      : (loan ? record.returnedDate : record.borrowed || (!record.ready && !record.available))
                        ? 'lilac'
                        : 'mint')
                  }
                >
                  {loan
                    ? record.returnedDate
                      ? 'Returned ' + displayDate(record.returnedDate)
                      : (overdue ? 'Overdue · ' : 'Due ') + displayDate(record.dueDate)
                    : record.ready
                      ? 'Ready for pickup'
                      : record.borrowed || !record.onShelf
                        ? 'On loan'
                        : record.available + ' available now'}
                </span>
              </article>
            )
          })}
        </>
      )}
    </section>
  )
}

export function Services(actions: Actions) {
  const { school } = actions
  const { services, user } = school
  const [tab, choose] = useState<Tab>('Calendar')
  const [child, selectChild] = useState('')
  const [year, selectYear] = useState('')
  if (!services) return <Empty title="School services unavailable" />
  const session =
    services.sessions.find((s) => s.id === year) || services.sessions.find((s) => s.active)!
  const personId =
    user.role === 'parent'
      ? (school.students.find((s) => s.id === child) || school.students[0])?.id
      : user.id
  const residence = services.hostel.find((s) => s.studentId === personId)
  return (
    <div className="service-page">
      <div className="page-head">
        <h1>School services</h1>
        {tab === 'Calendar' ? (
          <select
            aria-label="Academic session"
            value={session.id}
            onChange={(e) => selectYear(e.target.value)}
          >
            {services.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          user.role === 'parent' &&
          !!personId && (
            <select aria-label="Child" value={personId} onChange={(e) => selectChild(e.target.value)}>
              {school.students.map((student) => (
                <option value={student.id} key={student.id}>
                  {student.name} · {student.id}
                </option>
              ))}
            </select>
          )
        )}
      </div>
      <div className="panel service-tabs">
        {(Object.keys(tabs) as Tab[]).map((name) => {
          if (name === 'Hostel' && user.role === 'teacher') return null
          const Icon = tabs[name]
          return (
            <button key={name} aria-pressed={tab === name} onClick={() => choose(name)}>
              <Icon size={17} />
              {name}
            </button>
          )
        })}
      </div>
      {tab === 'Calendar' ? (
        <CalendarPage
          {...actions}
          key={session.id}
          session={session}
          school={{ ...school, events: services.events }}
        />
      ) : !personId ? (
        <Empty title="No linked student" hint="Ask your school to link a student to your account." />
      ) : tab === 'Library' ? (
        <Reading
          key={personId}
          personId={personId}
          services={services}
          school={school}
          write={actions.write}
        />
      ) : tab === 'ID card' ? (
        <PersonalCard school={school} personId={personId} />
      ) : tab === 'Certificates' ? (
        <IssuedCertificates key={personId} school={school} recipientId={personId} />
      ) : (
        <section className="panel service-residence">
          {residence ? (
            <>
              <span className="entry-icon tone mint">
                <BedSingle size={20} />
              </span>
              <div>
                <small>Current hostel</small>
                <h2>{residence.building}</h2>
                <p>
                  {residence.name} · Bed {residence.bed}
                </p>
                <small>
                  Checked in{' '}
                  {new Date(residence.arrival).toLocaleString('en-GB', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </small>
              </div>
            </>
          ) : (
            <Empty title="No hostel room assigned" hint="Contact the school office for accommodation." />
          )}
        </section>
      )}
    </div>
  )
}
