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
    SELECT p.id, p.sessionId, p.month, p.baseMinor, p.allowancesMinor, p.deductionsMinor, p.paidOn, p.reference,
           p.paidName, p.attendanceSnapshot, m.paymentMethod,
           CASE t.mode WHEN 'Live' THEN 'transfer' WHEN 'Demo' THEN 'simulated' END AS paymentSource
    FROM payroll p LEFT JOIN payroll_payment_methods m ON m.slipId=p.id
    LEFT JOIN payroll_payouts t ON t.slipId=p.id AND t.teacherId=p.teacherId AND t.status='Paid'
    WHERE p.teacherId=? ORDER BY p.month DESC
  `,
    )
    .all(user.id)
    .map(({ attendanceSnapshot, paymentMethod, paymentSource, ...row }) => ({
      ...row,
      ...(paymentMethod && { paymentMethod }),
      ...(paymentSource && { paymentSource }),
      teacherId: user.id,
      status: row.paidOn ? 'paid' : 'pending',
      netMinor: row.baseMinor + row.allowancesMinor - row.deductionsMinor,
      attendanceSnapshot: attendanceSnapshot ? JSON.parse(attendanceSnapshot) : null,
    }))
  return { myStaff: { sessions, bands, attendance, slips } }
}
