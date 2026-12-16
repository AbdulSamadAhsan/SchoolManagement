// Calculated on demand so large schools don't pay for a planning report on every state refresh.
import { RequestError } from './validation.mjs'
export const cashflow = `
 SELECT sessionId,type,date,amountMinor FROM ledger_transactions WHERE voided=0
 UNION ALL SELECT f.sessionId,'income',p.date,p.amountMinor FROM payments p JOIN fees f ON f.id=p.feeId WHERE p.voided=0
 UNION ALL SELECT sessionId,'expense',paidOn,baseMinor+allowancesMinor-deductionsMinor FROM payroll WHERE paidOn IS NOT NULL
 UNION ALL SELECT sessionId,'expense',paidOn,baseMinor+allowancesMinor-deductionsMinor FROM support_payroll WHERE paidOn IS NOT NULL`

function forecast(db) {
  const months = db
    .prepare(
      `WITH RECURSIVE window(start) AS (
 SELECT date('now','start of month','-6 months') UNION ALL SELECT date(start,'+1 month') FROM window WHERE start < date('now','start of month','-1 month'))
 SELECT substr(start,1,7) month,coalesce(sum(iif(type='income',amountMinor,0)),0) income,coalesce(sum(iif(type='expense',amountMinor,0)),0) expense
 FROM window LEFT JOIN (${cashflow}) entries ON entries.date>=start AND entries.date<date(start,'+1 month') GROUP BY start ORDER BY start`,
    )
    .all()
  while (months.length && !months[0].income && !months[0].expense) months.shift()
  if (months.length < 2) return { months, estimates: [] }
  // Least squares trend, damped toward the historical mean for sparse school data.
  const project = (metric) => {
    const middle = (months.length - 1) / 2
    const mean = months.reduce((n, m) => n + m[metric], 0) / months.length
    const slope =
      months.reduce((n, m, i) => n + (i - middle) * (m[metric] - mean), 0) /
      months.reduce((n, m, i) => n + (i - middle) ** 2, 0)
    return (ahead) => Math.max(0, Math.round(mean + (middle + ahead) * slope * 0.5))
  }
  const income = project('income'),
    expense = project('expense')
  const estimates = [1, 2, 3].map((n) => ({
    month: db
      .prepare("SELECT strftime('%Y-%m','now','start of month',?) month")
      .get('+' + (n - 1) + ' months').month,
    income: income(n),
    expense: expense(n),
  }))
  return { months, estimates }
}
function learning(db, user, sessionId) {
  const teacher = user.role === 'teacher'
  const family = ['student', 'parent'].includes(user.role)
  const where = teacher
    ? `EXISTS(SELECT 1 FROM teacher_subjects t JOIN subject_classes c ON c.subjectId=t.subjectId WHERE t.teacherId=? AND c.classId=u.classId)`
    : user.role === 'parent'
      ? 'u.id IN (SELECT studentId FROM parent_students WHERE parentId=?)'
      : user.role === 'student'
        ? 'u.id=?'
        : '1'
  const args = user.role === 'admin' ? [] : [user.id]
  const students = db
    .prepare(
      `SELECT u.id,u.name,c.name className FROM users u LEFT JOIN classes c ON u.classId=c.id WHERE u.role='student' AND ${where} ORDER BY u.name`,
    )
    .all(...args)
  const rows = new Map(students.map((s) => [s.id, { ...s, marks: [], recent: [], prior: [] }]))
  const exams = db
    .prepare(
      `SELECT x.studentId,s.name subject,e.name exam,round(100.0*x.marks/e.totalMarks) score
 FROM exam_results x JOIN exams e ON e.id=x.examId JOIN subjects s ON s.id=e.subjectId JOIN users u ON u.id=x.studentId AND u.classId=e.classId
 WHERE e.sessionId=? AND ${where}${teacher ? ' AND e.subjectId IN (SELECT subjectId FROM teacher_subjects WHERE teacherId=?)' : ''} ORDER BY e.date DESC`,
    )
    .all(sessionId, ...args, ...(teacher ? args : []))
  for (const m of exams) rows.get(m.studentId)?.marks.push(m)
  for (const r of db
    .prepare(
      `SELECT a.studentId,a.status,a.date FROM attendance a JOIN users u ON u.id=a.studentId AND u.classId=a.classId WHERE a.sessionId=? AND a.date<=date('now') AND a.status<>'excused' AND ${where} ORDER BY a.date DESC`,
    )
    .iterate(sessionId, ...args)) {
    const rec = rows.get(r.studentId)
    if (rec && rec.prior.length < 10) (rec.recent.length < 10 ? rec.recent : rec.prior).push(r.status)
  }
  const result = []
  for (const { id, name, className, marks, recent, prior } of rows.values()) {
    const absent = recent.filter((x) => x === 'absent').length
    const baseline = prior.filter((x) => x === 'absent').length
    const reasons = []
    if (recent.length >= 3 && recent.slice(0, 3).every((x) => x === 'absent'))
      reasons.push('Three consecutive absences')
    if (prior.length >= 5 && absent / recent.length - baseline / prior.length >= 0.2)
      reasons.push('Absences rising compared with the previous ' + prior.length + ' days')
    else if (absent >= 2 && absent / recent.length >= 0.2) reasons.push('Repeated absence')
    const topics = marks
      .toSorted((a, b) => a.score - b.score)
      .filter((m, i, a) => a.findIndex((x) => x.subject === m.subject) === i)
      .slice(0, 3)
    const average = marks.length ? Math.round(marks.reduce((a, b) => a + b.score, 0) / marks.length) : null
    if (marks.length >= 2 && average < 50) reasons.push('Average below 50%')
    if (!family && !reasons.length) continue
    result.push({ id, name, className, average, reasons, topics, absent, marked: recent.length })
  }
  return {
    family,
    count: students.length,
    rows: result.sort((a, b) => b.reasons.length - a.reasons.length || b.absent - a.absent),
  }
}
function schedule(db, session) {
  const slots = db
    .prepare(
      `SELECT p.*,c.name className,s.name subject FROM periods p JOIN classes c ON c.id=p.classId JOIN subjects s ON s.id=p.subjectId WHERE sessionId=? ORDER BY day,startTime`,
    )
    .all(session)
  const teachers = new Map()
  for (const r of db.prepare('SELECT * FROM teacher_subjects').all()) {
    if (!teachers.has(r.subjectId)) teachers.set(r.subjectId, new Set())
    teachers.get(r.subjectId).add(r.teacherId)
  }
  const groups = new Map()
  for (const s of slots) {
    const linked = teachers.get(s.subjectId) || new Set()
    s.resources = [
      'class:' + s.classId,
      ...(s.room.trim() ? ['room:' + s.room.toLowerCase().trim()] : []),
      ...linked,
    ]
    for (const key of s.resources) {
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(s)
    }
  }
  const proposals = []
  const days = Array.from(new Set(slots.map((s) => s.day)))
  for (const item of slots) {
    const loads = (day) =>
      item.resources.map((key) => groups.get(key).filter((x) => x !== item && x.day === day))
    const score = (day) =>
      loads(day).reduce(
        (n, list) =>
          n +
          list.length +
          list.filter((x) => x.startTime < item.endTime && x.endTime > item.startTime).length * 1000,
        0,
      )
    const before = score(item.day)
    const choice = days
      .map((day) => ({ day, score: score(day) }))
      .filter((x) => x.score < 1000 && x.score < before)
      .sort((a, b) => a.score - b.score)[0]
    if (!choice) continue
    proposals.push({
      id: item.id,
      from: item.day,
      to: choice.day,
      time: item.startTime + '–' + item.endTime,
      subject: item.subject,
      group: item.className,
      room: item.room,
      reason: before >= 1000 ? 'Avoid a possible overlap' : 'Spread daily workload',
    })
    item.day = choice.day
    if (proposals.length >= 25) break
  }
  return { count: slots.length, proposals }
}
// Great-circle distance. Leave first and last stops fixed and remove detours with bounded 2-opt passes.
const radians = Math.PI / 180
function km(a, b) {
  const h =
    Math.sin(((a.lat - b.lat) * radians) / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(((a.lon - b.lon) * radians) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
export function shorten(stops) {
  const plan = stops.slice()
  const distance = (list) => list.slice(1).reduce((n, p, i) => n + km(p, list[i]), 0)
  const before = distance(plan)
  for (let pass = 0; pass < 8; pass++) {
    let changed = false
    for (let i = 1; i < plan.length - 2; i++)
      for (let j = i + 1; j < plan.length - 1; j++) {
        const a = plan[i - 1],
          b = plan[i],
          c = plan[j],
          d = plan[j + 1]
        if (km(a, b) + km(c, d) > km(a, c) + km(b, d) + 0.01) {
          plan.splice(i, j - i + 1, ...plan.slice(i, j + 1).reverse())
          changed = true
        }
      }
    if (!changed) break
  }
  return { before, after: distance(plan), plan: plan.map((x) => x.name) }
}
function routes(db, user) {
  const driver = user.role === 'transporter'
  const rows = db
    .prepare(
      'SELECT id,name FROM routes ' +
        (driver ? 'WHERE id IN (SELECT routeId FROM active_transporters WHERE userId=?)' : '') +
        ' ORDER BY name',
    )
    .all(...(driver ? [user.id] : []))
  const get = db.prepare(
    'SELECT s.name,d.lat,d.lon FROM stops s LEFT JOIN dispatch_sites d ON d.stopId=s.id AND d.routeId=s.routeId WHERE s.routeId=? ORDER BY s.position',
  )
  return rows.map((route) => {
    const stops = get.all(route.id)
    const pinned = stops.filter((x) => x.lat != null && x.lon != null).length
    return {
      ...route,
      count: stops.length,
      pinned,
      ...(pinned === stops.length && pinned >= 4 && pinned <= 150 ? shorten(stops) : {}),
    }
  })
}
export function insights(db, user, ctx, session) {
  if (ctx.scope) return
  const reports = []
  if (!ctx.staff && user.role !== 'transporter') reports.push('learning')
  if (ctx.has('finance')) reports.push('forecast')
  if (ctx.has('academic')) reports.push('schedule')
  if (ctx.has('fleet') || user.role === 'transporter') reports.push('routes')
  if (reports.length) return { reports, session: session.name, teacher: user.role === 'teacher' }
}
export function report(db, user, ctx, type, session) {
  if (!session || !insights(db, user, ctx, session)?.reports.includes(type))
    throw new RequestError('Access denied.', 403)
  switch (type) {
    case 'forecast':
      return forecast(db)
    case 'schedule':
      return schedule(db, session.id)
    case 'routes':
      return routes(db, user)
    case 'learning':
      return learning(db, user, session.id)
  }
}
