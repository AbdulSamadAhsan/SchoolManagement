import { readLearning } from './learning.mjs'
import { RequestError } from './validation.mjs'

export function readFamily(db, user, studentId, sessionId) {
  if (user?.role !== 'parent' || typeof user.id !== 'string')
    throw new RequestError('Parent access required.', 403)
  // Check the live relationship on every request, including changes of fee session.
  // Unknown and unrelated children return the same response.
  const student =
    typeof studentId === 'string' &&
    db
      .prepare(
        `
    SELECT u.id,u.name,u.classId FROM parent_students p
    JOIN users u ON u.id=p.studentId AND u.role='student'
    WHERE p.parentId=? AND p.studentId=?
  `,
      )
      .get(user.id, studentId)
  if (!student) throw new RequestError('This child is not linked to your account.', 403)
  return { student, ...readLearning(db, studentId, sessionId, user.id) }
}
