import { RequestError } from './validation.mjs'

// Existing forms submit individual previous values. Offline work can outlive
// a session or an exam edit, so also verify its context inside the same write.
export function verifyOffline(db, teacherId, input, exam) {
  if (input.sync === undefined) return
  const s = input.sync
  const stale = () => {
    throw new RequestError(
      'The class, account or school records changed. Review the offline draft again.',
      409,
    )
  }
  if (!s || s.owner !== teacherId) stale()
  if (exam) {
    for (const key of ['sessionId', 'classId', 'subjectId', 'date', 'totalMarks', 'name'])
      if (exam[key] !== s[key]) stale()
    if (!Array.isArray(input.results) || input.results.some((r) => r?.previous === undefined)) stale()
  } else {
    const leave = db.prepare(`SELECT 1 FROM student_leave_requests
      WHERE studentId=? AND status='approved' AND ? BETWEEN startDate AND endDate`)
    const approved = new Set(Array.isArray(s.leave) ? s.leave : [])
    for (const r of input.records) {
      if (
        r.previous === undefined ||
        approved.has(r.studentId) !== Boolean(leave.get(r.studentId, input.date))
      )
        stale()
    }
  }
}
