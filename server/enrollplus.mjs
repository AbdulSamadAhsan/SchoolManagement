import { delegation } from './control.mjs'
import { transaction } from './sqlite.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { promote } from './enrollment.mjs'
import { schedulerEnabled } from './school-scope.mjs'
import {
  seatCount,
  roster,
  saveCapacity,
  saveRolls,
  placement,
  changePlacement,
} from './enrollment-rules.mjs'
import { feeSettings, feeSummary, saveFee, waiveFee, verifyFee } from './application-fees.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS scheduled_promotions(
    id INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT NOT NULL, roleId TEXT, branchId TEXT,
    sessionId TEXT NOT NULL, fromClassId TEXT NOT NULL,toClassId TEXT NOT NULL,
    due TEXT NOT NULL, studentIds TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Scheduled', detail TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS promotions_due ON scheduled_promotions(status,due);
  CREATE TABLE IF NOT EXISTS exam_plans(
    examId TEXT PRIMARY KEY REFERENCES exams(id) ON DELETE RESTRICT,
    endTime TEXT NOT NULL, rooms TEXT NOT NULL, revision INTEGER NOT NULL
  );
`
const today = () => new Date().toISOString().slice(0, 10)
const deny = () => {
  throw new RequestError('This action is outside your assigned permissions.', 403)
}
const conflict = (message) => {
  throw new RequestError(message, 409)
}
const manager = (ctx) => ctx.admin || !!(ctx.scope && ctx.has('academic') && ctx.has('enroll'))
const inScope = (ctx, id) => !ctx.scope || ctx.scope.classes.has(id)
const log = (db, name, action, time = new Date().toISOString()) =>
  db.prepare("INSERT INTO activity(kind,name,action,time) VALUES ('student',?,?,?)").run(name, action, time)
const programs = (db) => db.prepare('SELECT * FROM scheduled_promotions ORDER BY due,id').all()
const visible = (ctx, plan) =>
  !ctx.scope ||
  (plan.branchId === ctx.scope.id && inScope(ctx, plan.fromClassId) && inScope(ctx, plan.toClassId))

function enrollment(db, ctx) {
  const manage = manager(ctx)
  const classes = db
    .prepare('SELECT id,name FROM classes ORDER BY name')
    .all()
    .filter((c) => inScope(ctx, c.id))
    .map((c) => ({
      ...c,
      ...seatCount(db, c.id),
      ...(manage && {
        students: roster(db, c.id),
        rule: db.prepare('SELECT * FROM roll_settings WHERE classId=?').get(c.id),
      }),
    }))
  const applications = db
    .prepare(
      `SELECT id,classId,sessionId,status,name,studentId,revision FROM admissions ORDER BY appliedAt,id`,
    )
    .all()
    .filter(
      (a) => inScope(ctx, a.classId) && (!ctx.scope || !a.studentId || ctx.scope.students.has(a.studentId)),
    )
    .map((a) => ({ ...a, offer: placement(db, a.id), fee: feeSummary(db, a.id) }))
    .filter((a) => a.status === 'pending' || a.fee)
  const plans = manage
    ? programs(db)
        .filter((p) => visible(ctx, p))
        .map(({ id, due, status, detail, studentIds, sessionId, fromClassId, toClassId }) => ({
          id,
          due,
          status,
          detail,
          count: JSON.parse(studentIds).length,
          sessionId,
          fromClassId,
          toClassId,
        }))
    : []
  return {
    manage,
    decide: ctx.has('enroll'),
    classes,
    applications,
    plans,
    today: today(),
    scheduled: manage && schedulerEnabled(db),
    ...(ctx.admin && { fee: feeSettings(db) }),
  }
}

function seating(db) {
  const plans = db
    .prepare('SELECT * FROM exam_plans')
    .all()
    .map((p) => ({ ...p, rooms: JSON.parse(p.rooms) }))
  const teachers = db.prepare("SELECT id,name FROM users WHERE role='teacher' ORDER BY name").all()
  const students = db
    .prepare('SELECT DISTINCT classId FROM exams')
    .all()
    .flatMap((c) => roster(db, c.classId).map((s) => ({ ...s, classId: c.classId })))
  return { plans, teachers, students }
}

export function read(db, user, ctx) {
  if (user.role !== 'admin') return {}
  return {
    ...((ctx.has('admissions') || ctx.has('enroll')) && { enrollplus: enrollment(db, ctx) }),
    ...(ctx.has('exam') && !ctx.scope && { seating: seating(db) }),
  }
}

function classKey(db, ctx, id) {
  const key = field(id, 'Class', true)
  if (!inScope(ctx, key)) deny()
  if (!db.prepare('SELECT 1 FROM classes WHERE id=?').get(key))
    throw new RequestError('Class not found.', 404)
  return key
}

function schedule(db, user, input, ctx) {
  const from = classKey(db, ctx, input.fromClassId)
  const to = classKey(db, ctx, input.toClassId)
  const session = schoolSession(db, input.sessionId)
  const due = schoolDate(input.due, 'Promotion date')
  if (from === to || due < today() || due > session.endDate)
    throw new RequestError('Choose a different class and a date from today through the end of the session.')
  const { studentIds } = input
  if (!Array.isArray(studentIds) || !studentIds.length || new Set(studentIds).size !== studentIds.length)
    throw new RequestError('Select students once each.')
  const candidates = new Set(roster(db, from).map((s) => s.id))
  const prior = new Set(
    db
      .prepare("SELECT studentIds FROM scheduled_promotions WHERE sessionId=? AND status='Scheduled'")
      .all(session.id)
      .flatMap((p) => JSON.parse(p.studentIds)),
  )
  const moved = db.prepare('SELECT 1 FROM promotions WHERE sessionId=? AND studentId=?')
  for (const id of studentIds) {
    if (!candidates.has(id)) conflict('The class roster changed. Review the students.')
    if (prior.has(id) || moved.get(session.id, id))
      conflict('A student already has a promotion for this session.')
  }
  db.prepare(
    `INSERT INTO scheduled_promotions(author,roleId,branchId,sessionId,fromClassId,toClassId,due,studentIds)
    VALUES(?,?,?,?,?,?,?,?)`,
  ).run(
    user.id,
    ctx.staff?.roleId ?? null,
    ctx.scope?.id ?? null,
    session.id,
    from,
    to,
    due,
    JSON.stringify(studentIds),
  )
  log(db, from, 'scheduled ' + studentIds.length + ' promotions for ' + due)
}

// Recheck the original office role and live branch membership at execution.
// A failed batch rolls back as a unit and stays visible for review.
function run(db, p) {
  try {
    transaction(db, () => {
      const row = db
        .prepare("SELECT * FROM scheduled_promotions WHERE id=? AND status='Scheduled' AND due<=?")
        .get(p.id, today())
      if (!row) return
      const author = db.prepare("SELECT id,role FROM users WHERE id=? AND role='admin'").get(row.author)
      if (!author) deny()
      const staff = delegation(db, { ...author, staffRoleId: row.roleId })
      if (
        staff &&
        (!staff.scope ||
          !staff.allowed.includes('academic') ||
          !staff.allowed.includes('enroll') ||
          !visible(staff, row))
      )
        deny()
      if (schoolSession(db, row.sessionId).endDate < row.due) conflict('The session dates changed.')
      const now = new Date().toISOString()
      const result = promote(db, { ...row, studentIds: JSON.parse(row.studentIds) }, now)
      log(db, result.name, result.action, now)
      db.prepare("UPDATE scheduled_promotions SET status='Completed' WHERE id=?").run(row.id)
    })
  } catch (error) {
    if (!(error instanceof RequestError)) throw error
    db.prepare(
      "UPDATE scheduled_promotions SET status='Blocked',detail=? WHERE id=? AND status='Scheduled'",
    ).run(error.message, p.id)
  }
}
export function daily(db) {
  for (const p of db
    .prepare("SELECT id FROM scheduled_promotions WHERE status='Scheduled' AND due<=? ORDER BY due,id")
    .all(today()))
    run(db, p)
}

function planExam(db, input) {
  const examId = field(input.examId, 'Exam', true)
  const exam = db.prepare('SELECT * FROM exams WHERE id=?').get(examId)
  const current = db.prepare('SELECT revision FROM exam_plans WHERE examId=?').get(examId)
  if (
    !exam ||
    exam.date !== input.date ||
    exam.time !== input.time ||
    exam.classId !== input.classId ||
    (current?.revision ?? 0) !== input.revision
  )
    conflict('The exam or plan changed. Reload and review the plan.')
  if (input.action === 'remove' && current) {
    db.prepare('DELETE FROM exam_plans WHERE examId=?').run(examId)
    return
  }
  const { rooms, endTime } = input
  if (input.action !== 'plan' || !Array.isArray(rooms) || !rooms.length || rooms.length > 100)
    throw new RequestError('Add 1 to 100 rooms.')
  if (typeof endTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) || endTime <= exam.time)
    throw new RequestError('Choose a finish time after the exam starts.')
  const occupied = new Set(),
    busy = new Set()
  const roomKey = (name) => name.replace(/\s+/g, ' ').toLowerCase()
  for (const other of db
    .prepare(
      `SELECT p.rooms,e.classId FROM exam_plans p JOIN exams e ON e.id=p.examId
    WHERE e.date=? AND e.time<? AND p.endTime>? AND p.examId<>?`,
    )
    .all(exam.date, endTime, exam.time, examId)) {
    if (other.classId === exam.classId) conflict('This class has another exam during that time.')
    for (const r of JSON.parse(other.rooms)) {
      occupied.add(roomKey(r.name))
      busy.add(r.teacherId)
    }
  }
  const remaining = new Set(roster(db, exam.classId).map((s) => s.id))
  const verified = rooms.map((room) => {
    const name = field(room?.name, 'Room', true, 80)
    const teacherId = field(room.teacherId, 'Invigilator', true)
    const teacher = db.prepare("SELECT name FROM users WHERE role='teacher' AND id=?").get(teacherId)
    if (!teacher) throw new RequestError('Choose a current teacher as invigilator.')
    if (occupied.has(roomKey(name)) || busy.has(teacherId))
      conflict('A room or invigilator is already assigned at this time.')
    if (
      db
        .prepare(
          "SELECT 1 FROM leave_requests WHERE teacherId=? AND status='approved' AND ? BETWEEN startDate AND endDate",
        )
        .get(teacherId, exam.date)
    )
      conflict('The selected invigilator is on leave.')
    occupied.add(roomKey(name))
    busy.add(teacherId)
    const { capacity, studentIds } = room
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 10000 ||
      !Array.isArray(studentIds) ||
      !studentIds.length ||
      studentIds.length > capacity
    )
      throw new RequestError('Each room needs students and enough seats.')
    if (studentIds.some((id) => !remaining.delete(id)))
      conflict('Check for duplicate seats or a changed class roster.')
    return { name, capacity, teacherId, studentIds }
  })
  if (remaining.size) conflict('Provide a seat for every student in this class.')
  db.prepare('INSERT OR REPLACE INTO exam_plans VALUES (?,?,?,?)').run(
    examId,
    endTime,
    JSON.stringify(verified),
    input.revision + 1,
  )
}

export async function edit(db, user, input, ctx) {
  if (user.role !== 'admin') deny()
  const { page, action } = input
  if (page === 'seating') {
    if (!ctx.has('exam') || ctx.scope) deny()
    return transaction(db, () => planExam(db, input))
  }
  if (page !== 'enrollplus' || !ctx.has('enroll')) deny()
  if (action === 'fee') {
    if (!ctx.admin) deny()
    return transaction(db, () => saveFee(db, input))
  }
  if (['wait', 'offer', 'release', 'waive', 'verify', 'expire'].includes(action)) {
    const id = field(input.admissionId, 'Application', true)
    const row = db.prepare('SELECT * FROM admissions WHERE id=?').get(id)
    if (!row || !inScope(ctx, row.classId)) deny()
    const mayWaive = row.status === 'declined' && action === 'waive' && ctx.admin
    if ((row.status !== 'pending' && !mayWaive) || input.revision !== row.revision)
      conflict('Application changed. Reload before continuing.')
    if (['verify', 'expire', 'waive'].includes(action)) {
      if (!ctx.admin) deny()
      if (action !== 'waive') return verifyFee(db, id, action)
    }
    return transaction(db, () => {
      if (action === 'waive') waiveFee(db, id)
      else changePlacement(db, row, input)
      log(
        db,
        id,
        {
          waive: 'application fee waived',
          wait: 'added to the waiting list',
          offer: 'offered a place through ' + input.expires,
          release: 'released from the waiting list',
        }[action],
      )
    })
  }
  if (!manager(ctx)) deny()
  if (['run', 'cancel'].includes(action)) {
    const plan = programs(db).find((p) => p.id === input.id)
    if (!plan || !visible(ctx, plan)) deny()
    if (plan.status !== 'Scheduled') conflict('This schedule has already closed.')
    if (action === 'cancel') {
      db.prepare("UPDATE scheduled_promotions SET status='Cancelled' WHERE id=?").run(plan.id)
      return
    }
    if (plan.due > today()) conflict('The promotion date has not arrived.')
    return run(db, plan)
  }
  return transaction(db, () => {
    if (action === 'schedule') return schedule(db, user, input, ctx)
    const id = classKey(db, ctx, input.classId)
    if (action === 'capacity') saveCapacity(db, id, input)
    else if (action === 'roll') saveRolls(db, id, input)
    else throw new RequestError('Choose an enrollment action.')
  })
}
