import { read as academics } from './academics.mjs'
import { read as calendar } from './calendar.mjs'

// Public school events and the circulating catalog contain no borrower or resident data.
// Personal records are selected independently, for this account or its linked students.
export function read(db, user) {
  if (!['student', 'teacher', 'parent'].includes(user?.role)) return {}
  const ids =
    user.role === 'parent'
      ? db
          .prepare('SELECT studentId FROM parent_students WHERE parentId=?')
          .all(user.id)
          .map((row) => row.studentId)
      : [user.id]
  const catalog = db
    .prepare(
      `
    WITH shelf AS (
      SELECT b.id,b.name,b.author,b.isbn,b.copies-count(l.id) AS onShelf
      FROM books b LEFT JOIN loans l ON l.bookId=b.id AND l.returnedDate IS NULL
      WHERE b.archived=0 GROUP BY b.id
    )
    SELECT shelf.*, max(0, onShelf-(
      SELECT count(*) FROM book_reservations WHERE bookId=shelf.id AND status='Waiting'
    )) AS available
    FROM shelf ORDER BY name,author,id
  `,
    )
    .all()
  const loans = db.prepare(`
    SELECT l.id,l.borrowerId,l.issuedDate,l.dueDate,l.returnedDate,b.name,b.author,b.isbn
    FROM loans l JOIN books b ON b.id=l.bookId
    WHERE l.borrowerId=? ORDER BY l.returnedDate IS NOT NULL, l.dueDate, l.rowid DESC
  `)
  const hostel = db.prepare(`
    SELECT s.studentId,s.bed,s.arrival,r.name,r.building
    FROM hostel_stays s JOIN hostel_rooms r ON r.id=s.roomId
    WHERE s.studentId=? AND s.departure IS NULL
  `)
  return {
    services: {
      sessions: academics(db).academicSessions,
      events: calendar(db).events,
      catalog,
      loans: ids.flatMap((id) => loans.all(id)),
      hostel: user.role === 'teacher' ? [] : ids.flatMap((id) => hostel.all(id)),
    },
  }
}
