import { read as academicYears } from './academics.mjs'
import { read as scales } from './grading.mjs'

// Use only the signed-in teacher's own records. Academic analytics uses the
// existing subject-scoped teaching and personal learning projections.
export function read(db, user) {
  if (user?.role !== 'teacher') return {}
  const { academicSessions: sessions } = academicYears(db)
  const active = sessions.find((s) => s.active)
  const bands = scales(db).gradingScales.find((s) => s.sessionId === active.id).bands
  const attendance = db
    .prepare('SELECT sessionId,date,status FROM teacher_attendance WHERE teacherId=? ORDER BY date DESC')
    .all(user.id)
  const slips = db
    .prepare(
      `
    SELECT id, sessionId, month, baseMinor, allowancesMinor, deductionsMinor, paidOn, reference,
           paidName, attendanceSnapshot, m.paymentMethod
    FROM payroll p LEFT JOIN payroll_payment_methods m ON m.slipId=p.id
    WHERE p.teacherId=? ORDER BY month DESC
  `,
    )
    .all(user.id)
    .map(({ attendanceSnapshot, paymentMethod, ...row }) => ({
      ...row,
      ...(paymentMethod && { paymentMethod }),
      teacherId: user.id,
      status: row.paidOn ? 'paid' : 'pending',
      netMinor: row.baseMinor + row.allowancesMinor - row.deductionsMinor,
      attendanceSnapshot: attendanceSnapshot ? JSON.parse(attendanceSnapshot) : null,
    }))
  return { myStaff: { sessions, bands, attendance, slips } }
}
