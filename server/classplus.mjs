import { transaction } from './sqlite.mjs'
import { schoolDate } from './academics.mjs'
import { field, RequestError } from './validation.mjs'
import { privateDrafts } from './coursework.mjs'
import { trackCreated } from './audit.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS academic_departments(
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT COLLATE NOCASE NOT NULL UNIQUE,
    headId TEXT REFERENCES users(id) ON DELETE SET NULL, objective TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS department_subjects(
    departmentId INTEGER NOT NULL REFERENCES academic_departments(id),
    subjectId TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    PRIMARY KEY(departmentId,subjectId));
  CREATE TABLE IF NOT EXISTS department_members(
    departmentId INTEGER NOT NULL REFERENCES academic_departments(id),
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY(departmentId,teacherId));
  CREATE TABLE IF NOT EXISTS department_reviews(
    id INTEGER PRIMARY KEY AUTOINCREMENT, departmentId INTEGER NOT NULL REFERENCES academic_departments(id),
    teacherId TEXT NOT NULL REFERENCES users(id), reviewer TEXT NOT NULL, date TEXT NOT NULL,
    focus TEXT NOT NULL, observations TEXT NOT NULL, nextStep TEXT NOT NULL, due TEXT NOT NULL, closed TEXT);
  CREATE TABLE IF NOT EXISTS department_notes(
    id INTEGER PRIMARY KEY AUTOINCREMENT, departmentId INTEGER NOT NULL REFERENCES academic_departments(id),
    reviewId INTEGER REFERENCES department_reviews(id), author TEXT NOT NULL, note TEXT NOT NULL,
    createdAt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS individual_learning_plans(
    id INTEGER PRIMARY KEY AUTOINCREMENT, studentId TEXT NOT NULL REFERENCES users(id),
    title TEXT NOT NULL, accommodations TEXT NOT NULL, goals TEXT NOT NULL,
    reviewDate TEXT NOT NULL, weeklyMinutes INTEGER NOT NULL, status TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS learning_plan_staff(
    planId INTEGER NOT NULL REFERENCES individual_learning_plans(id) ON DELETE CASCADE,
    teacherId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(planId,teacherId));
  CREATE TABLE IF NOT EXISTS learning_plan_events(
    id INTEGER PRIMARY KEY AUTOINCREMENT, planId INTEGER NOT NULL REFERENCES individual_learning_plans(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, author TEXT NOT NULL, note TEXT NOT NULL, date TEXT NOT NULL,
    goal INTEGER, progress INTEGER, minutes INTEGER, recordedAt TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS learning_events_by_plan ON learning_plan_events(planId,id);
  CREATE INDEX IF NOT EXISTS reviews_by_department ON department_reviews(departmentId,teacherId);
  CREATE INDEX IF NOT EXISTS notes_by_review ON department_notes(departmentId,reviewId);
`

const deny = () => {
  throw new RequestError('This record is outside your access.', 403)
}
const invalid = (message) => {
  throw new RequestError(message)
}
const today = () => new Date().toISOString().slice(0, 10)
const now = () => new Date().toISOString()
const canManage = (ctx, page) => !ctx.scope && ctx.has(page)
function verify(record, input) {
  if (!record) deny()
  if (record.revision !== input.revision)
    throw new RequestError('This record changed. Refresh before saving.', 409)
}
function number(value, max, label) {
  if (!Number.isInteger(value) || value < 0 || value > max)
    invalid('Enter ' + label + ' between 0 and ' + max + '.')
  return value
}
function text(value, label, max = 2000) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)
  )
    invalid('Enter ' + label + ' up to ' + max + ' characters.')
  return value.trim()
}
function selection(list, available, label, required = true) {
  if (
    !Array.isArray(list) ||
    (required && !list.length) ||
    new Set(list).size !== list.length ||
    list.some((id) => !available.some((item) => item.id === id))
  )
    invalid('Choose ' + label + ' from the available list.')
  return list
}
const departmentHeads = (db) =>
  db
    .prepare(
      `SELECT DISTINCT u.id,u.name FROM users u
  JOIN office_members m ON u.id=m.userId AND m.enabled=1
  JOIN office_assignments a ON a.userId=u.id JOIN access_roles r ON r.id=a.roleId
  WHERE NOT EXISTS (SELECT 1 FROM office_scopes WHERE userId=u.id)
    AND EXISTS (SELECT 1 FROM json_each(r.grants) WHERE value='departments')
  ORDER BY u.name`,
    )
    .all()
const subjectList = (db) => db.prepare('SELECT id,name FROM subjects ORDER BY name').all()
function faculty(db) {
  const links = db.prepare('SELECT subjectId FROM teacher_subjects WHERE teacherId=?')
  return db
    .prepare("SELECT id,name FROM users WHERE role='teacher' ORDER BY name")
    .all()
    .map((teacher) => ({
      ...teacher,
      subjectIds: links.all(teacher.id).map((link) => link.subjectId),
    }))
}
const members = (db, id) =>
  db
    .prepare(
      `SELECT DISTINCT u.id,u.name FROM users u
  JOIN department_members m ON u.id=m.teacherId
  JOIN teacher_subjects ts ON ts.teacherId=u.id
  JOIN department_subjects ds ON ds.departmentId=m.departmentId AND ds.subjectId=ts.subjectId
  WHERE m.departmentId=? AND u.role='teacher' ORDER BY u.name`,
    )
    .all(id)

function supervision(db, departmentId, teacherId) {
  // Aggregate only assigned subjects. No student identities, individual marks
  // or unpublished questions are included in department supervision.
  return db
    .prepare(
      `SELECT s.name,
    (SELECT count(*) FROM coursework w WHERE w.subjectId=s.id AND w.teacherId=ts.teacherId
       AND w.sessionId=a.id AND w.createdAt<=strftime('%Y-%m-%dT%H:%M:%fZ','now')) AS posts,
    (SELECT count(*) FROM quizzes q WHERE q.subjectId=s.id AND q.teacherId=ts.teacherId
       AND q.sessionId=a.id AND q.status<>'draft') AS quizzes,
    coalesce(sum(f.planned),0) AS planned,coalesce(sum(f.taught),0) AS taught
    FROM department_subjects ds JOIN subjects s ON ds.subjectId=s.id
    JOIN teacher_subjects ts ON ts.subjectId=s.id
    JOIN academic_sessions a ON a.active=1
    LEFT JOIN faculty_topics f ON f.subjectId=s.id AND f.teacherId=ts.teacherId AND f.sessionId=a.id
    WHERE ds.departmentId=? AND ts.teacherId=? GROUP BY s.id ORDER BY s.name`,
    )
    .all(departmentId, teacherId)
}

function departments(db, user, ctx) {
  const manage = canManage(ctx, 'departments')
  if (!manage && user.role !== 'teacher') return
  const data = { manage, all: ctx.admin, departments: [] }
  if (manage) {
    data.subjects = subjectList(db)
    data.teachers = faculty(db)
    if (ctx.admin) data.heads = departmentHeads(db)
  }
  const rows = db
    .prepare(
      `SELECT d.*,u.name head FROM academic_departments d LEFT JOIN users u ON d.headId=u.id
    WHERE ? OR d.headId=? OR (d.archived=0 AND EXISTS(SELECT 1 FROM department_members WHERE departmentId=d.id AND teacherId=?))
    ORDER BY d.archived,d.name`,
    )
    .all(Number(ctx.admin), manage ? user.id : null, user.role === 'teacher' ? user.id : null)
  for (const department of rows) {
    const team = members(db, department.id)
    if (!manage && !team.some((t) => t.id === user.id)) continue
    const notes = db.prepare(
      'SELECT author,note,createdAt FROM department_notes WHERE departmentId=? AND reviewId IS ? ORDER BY id DESC',
    )
    department.notes = notes.all(department.id, null)
    department.subjects = db
      .prepare(
        'SELECT s.id,s.name FROM subjects s JOIN department_subjects ds ON ds.subjectId=s.id WHERE departmentId=?',
      )
      .all(department.id)
    department.teachers = team.map((t) => ({
      ...t,
      ...(manage || t.id === user.id ? { summary: supervision(db, department.id, t.id) } : {}),
    }))
    department.reviews = db
      .prepare(
        `SELECT r.*,u.name AS teacher FROM department_reviews r JOIN users u ON u.id=r.teacherId
      WHERE departmentId=? AND (? OR teacherId=?) ORDER BY closed IS NOT NULL,due,id DESC`,
      )
      .all(department.id, Number(manage), user.id)
      .map((r) => ({ ...r, notes: notes.all(department.id, r.id) }))
    data.departments.push(department)
  }
  return data
}

function editDepartment(db, user, input, ctx) {
  const { action } = input
  const manage = canManage(ctx, 'departments')
  if (!manage && user.role !== 'teacher') deny()
  const current =
    Number.isInteger(input.id) && db.prepare('SELECT * FROM academic_departments WHERE id=?').get(input.id)
  if (action !== 'create') {
    if (
      !current ||
      (manage
        ? !ctx.admin && current.headId !== user.id
        : current.archived || !members(db, current.id).some((t) => t.id === user.id))
    )
      deny()
    verify(current, input)
    if (current.archived && action !== 'restore') deny()
  }
  if (['create', 'update'].includes(action)) {
    if (!manage) deny()
    const name = field(input.name, 'Department', true)
    const objective = text(input.objective, 'a department objective', 1000)
    const headId = ctx.admin ? input.headId || null : user.id
    if (ctx.admin && headId && !departmentHeads(db).some((t) => t.id === headId))
      invalid('Choose a current department head.')
    if (
      db
        .prepare('SELECT 1 FROM academic_departments WHERE name=? AND id<>?')
        .get(name, action === 'create' ? 0 : current.id)
    )
      invalid('Choose a different department name.')
    const subjects = selection(input.subjectIds, subjectList(db), 'subjects')
    const team = selection(
      input.teacherIds,
      faculty(db).filter((t) => t.subjectIds.some((id) => subjects.includes(id))),
      'teachers assigned to these subjects',
      false,
    )
    let id
    if (action === 'create') {
      id = db
        .prepare('INSERT INTO academic_departments(name,objective,headId) VALUES(?,?,?)')
        .run(name, objective, headId).lastInsertRowid
      trackCreated('DEP-' + id)
    } else {
      id = current.id
      db.prepare(
        'UPDATE academic_departments SET name=?,objective=?, headId=?,revision=revision+1 WHERE id=?',
      ).run(name, objective, headId, id)
      db.prepare('DELETE FROM department_subjects WHERE departmentId=?').run(id)
      db.prepare('DELETE FROM department_members WHERE departmentId=?').run(id)
    }
    for (const subject of subjects) db.prepare('INSERT INTO department_subjects VALUES(?,?)').run(id, subject)
    for (const teacher of team) db.prepare('INSERT INTO department_members VALUES(?,?)').run(id, teacher)
    return
  }
  const id = current.id
  if (['archive', 'restore'].includes(action) && manage) {
    db.prepare('UPDATE academic_departments SET archived=? WHERE id=?').run(Number(action === 'archive'), id)
  } else if (action === 'review' && manage) {
    const teacher = members(db, id).find((t) => t.id === input.teacherId)
    if (!teacher) deny()
    const date = schoolDate(input.date, 'Review date')
    const due = schoolDate(input.due, 'Follow-up date')
    if (date > today() || due < date)
      invalid('Use a review date through today and a follow-up on or after the review.')
    db.prepare(
      `INSERT INTO department_reviews(departmentId,teacherId,reviewer,date,focus,observations,nextStep,due)
      VALUES(?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      teacher.id,
      user.name,
      date,
      field(input.focus, 'Focus', true),
      text(input.observations, 'observations'),
      text(input.nextStep, 'a next step'),
      due,
    )
  } else if (['note', 'close'].includes(action)) {
    const reviewId = input.reviewId ?? null
    if (reviewId !== null) {
      const review =
        Number.isInteger(reviewId) &&
        db.prepare('SELECT * FROM department_reviews WHERE id=? AND departmentId=?').get(reviewId, id)
      if (!review || review.closed || (!manage && review.teacherId !== user.id)) deny()
    }
    if (action === 'close') {
      if (!manage || !reviewId) deny()
      db.prepare('UPDATE department_reviews SET closed=? WHERE id=?').run(today(), reviewId)
    }
    db.prepare(
      'INSERT INTO department_notes(departmentId,reviewId,author,note,createdAt) VALUES(?,?,?,?,?)',
    ).run(id, reviewId, user.name, text(input.note, 'a note'), now())
  } else deny()
  db.prepare('UPDATE academic_departments SET revision=revision+1 WHERE id=?').run(id)
}

const students = (db) =>
  db
    .prepare(
      `SELECT u.id,u.name,u.classId,c.name className FROM users u
  JOIN classes c ON c.id=u.classId WHERE u.role='student' ORDER BY u.name`,
    )
    .all()
function teachersByClass(db) {
  return db
    .prepare(
      `SELECT DISTINCT u.id,u.name,sc.classId FROM users u JOIN teacher_subjects ts ON ts.teacherId=u.id
    JOIN subject_classes sc ON sc.subjectId=ts.subjectId WHERE u.role='teacher' ORDER BY u.name`,
    )
    .all()
}
// Both projections and mutations recheck class assignments and family links.
// A plan is confidential until the coordinator explicitly shares it.
function seesPlan(db, user, ctx, plan) {
  if (canManage(ctx, 'learningplans')) return true
  if (plan.status === 'Draft') return false
  if (user.role === 'student') return plan.studentId === user.id
  if (user.role === 'parent')
    return !!db
      .prepare('SELECT 1 FROM parent_students WHERE parentId=? AND studentId=?')
      .get(user.id, plan.studentId)
  return (
    user.role === 'teacher' &&
    !!db
      .prepare(
        `SELECT 1 FROM learning_plan_staff l
    JOIN teacher_subjects ts ON ts.teacherId=l.teacherId
    JOIN subject_classes sc ON sc.subjectId=ts.subjectId
    JOIN users s ON s.classId=sc.classId AND s.id=? AND s.role='student'
    WHERE l.planId=? AND l.teacherId=?`,
      )
      .get(plan.studentId, plan.id, user.id)
  )
}
function learningPlans(db, user, ctx) {
  const manage = canManage(ctx, 'learningplans')
  if (!manage && !['teacher', 'student', 'parent'].includes(user.role)) return
  const data = { manage, plans: [] }
  if (manage) {
    data.students = students(db)
    data.teachers = teachersByClass(db)
  }
  const staff =
    db.prepare(`SELECT DISTINCT t.name,t.id FROM users t JOIN learning_plan_staff l ON l.teacherId=t.id
     JOIN teacher_subjects ts ON ts.teacherId=t.id JOIN subject_classes sc ON sc.subjectId=ts.subjectId
     WHERE l.planId=? AND sc.classId=? ORDER BY t.name`)
  const events = db.prepare('SELECT * FROM learning_plan_events WHERE planId=? ORDER BY date DESC,id DESC')
  for (const plan of db
    .prepare(
      `SELECT p.*,s.name AS student,s.classId,c.name className FROM individual_learning_plans p
      JOIN users s ON s.id=p.studentId LEFT JOIN classes c ON c.id=s.classId
      ORDER BY CASE p.status WHEN 'Active' THEN 1 WHEN 'Draft' THEN 2 ELSE 3 END,p.reviewDate,p.id`,
    )
    .iterate()) {
    if (!seesPlan(db, user, ctx, plan)) continue
    data.plans.push({
      ...plan,
      teachers: staff.all(plan.id, plan.classId),
      goals: JSON.parse(plan.goals),
      events: events.all(plan.id),
    })
  }
  return data
}

function editPlan(db, user, input, ctx) {
  const { action } = input
  const manage = canManage(ctx, 'learningplans')
  const current =
    Number.isInteger(input.id) &&
    db.prepare('SELECT * FROM individual_learning_plans WHERE id=?').get(input.id)
  if (action !== 'create') {
    if (!current || !seesPlan(db, user, ctx, current)) deny()
    verify(current, input)
    if (current.status === 'Completed') deny()
  }
  if (['create', 'update'].includes(action)) {
    if (!manage) deny()
    const student = students(db).find(
      (s) => s.id === (action === 'create' ? input.studentId : current.studentId),
    )
    if (!student) invalid('Choose an enrolled student.')
    const participants = selection(
      input.teacherIds,
      teachersByClass(db).filter((t) => t.classId === student.classId),
      'teachers for this student',
      false,
    )
    const title = field(input.title, 'Plan title', true)
    const accommodations = text(input.accommodations, 'accommodations')
    const reviewDate = schoolDate(input.reviewDate, 'Review date')
    const weeklyMinutes = number(input.weeklyMinutes, 3000, 'weekly service minutes')
    if (!Array.isArray(input.goals) || !input.goals.length || input.goals.length > 10)
      invalid('Set 1 to 10 goals.')
    const goals = input.goals.map((goal) => field(goal, 'Goal', true, 400))
    if (new Set(goals).size !== goals.length) invalid('Use a different target for each goal.')
    let id
    if (action === 'create') {
      id = db
        .prepare(
          `INSERT INTO individual_learning_plans(studentId,title,accommodations,goals,reviewDate,weeklyMinutes,status)
        VALUES(?,?,?,?,?,?,'Draft')`,
        )
        .run(
          student.id,
          title,
          accommodations,
          JSON.stringify(goals),
          reviewDate,
          weeklyMinutes,
        ).lastInsertRowid
      trackCreated('ILP-' + id)
    } else {
      id = current.id
      if (current.status === 'Active') {
        if (JSON.parse(current.goals).some((goal, i) => goals[i] !== goal))
          invalid('Keep published goals in place to preserve progress history. You can append new goals.')
        addEvent(db, user, id, 'Plan revised', text(input.note, 'the reason for this change'))
      }
      db.prepare(
        `UPDATE individual_learning_plans SET title=?,accommodations=?,goals=?,reviewDate=?,weeklyMinutes=?,revision=revision+1 WHERE id=?`,
      ).run(title, accommodations, JSON.stringify(goals), reviewDate, weeklyMinutes, id)
      db.prepare('DELETE FROM learning_plan_staff WHERE planId=?').run(id)
    }
    for (const teacher of participants)
      db.prepare('INSERT INTO learning_plan_staff VALUES(?,?)').run(id, teacher)
    return
  }
  const id = current.id
  if (action === 'publish' && manage && current.status === 'Draft') {
    db.prepare("UPDATE individual_learning_plans SET status='Active' WHERE id=?").run(id)
    addEvent(db, user, id, 'Shared', 'Plan shared with the student, linked parents and selected teachers.')
  } else if (current.status !== 'Active') deny()
  else if (action === 'progress' && (manage || user.role === 'teacher')) {
    const goal = number(input.goal, JSON.parse(current.goals).length - 1, 'a goal index')
    const progress = number(input.progress, 100, 'progress')
    const minutes = number(input.minutes, 1440, 'service minutes')
    const date = schoolDate(input.date, 'Service date')
    if (date > today()) invalid('Choose a date through today.')
    addEvent(db, user, id, 'Progress', text(input.note, 'an observation'), date, goal, progress, minutes)
  } else if (action === 'review' && manage) {
    const next = schoolDate(input.reviewDate, 'Next review date')
    if (next <= today()) invalid('Schedule the next review after today.')
    db.prepare('UPDATE individual_learning_plans SET reviewDate=? WHERE id=?').run(next, id)
    addEvent(db, user, id, 'Review', text(input.note, 'a review summary') + '\nNext review · ' + next)
  } else if (action === 'complete' && manage) {
    db.prepare("UPDATE individual_learning_plans SET status='Completed' WHERE id=?").run(id)
    addEvent(db, user, id, 'Completed', text(input.note, 'a closing review'))
  } else if (action === 'note' && (manage || ['teacher', 'parent'].includes(user.role))) {
    addEvent(
      db,
      user,
      id,
      user.role === 'parent' ? 'Family feedback' : 'Team note',
      text(input.note, 'a note'),
    )
  } else deny()
  db.prepare('UPDATE individual_learning_plans SET revision=revision+1 WHERE id=?').run(id)
}
function addEvent(db, user, id, kind, note, date = today(), goal = null, progress = null, minutes = null) {
  db.prepare(
    `INSERT INTO learning_plan_events(planId,kind,author,note,date,goal,progress,minutes,recordedAt)
    VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(id, kind, user.name, note, date, goal, progress, minutes, now())
}

export function read(db, user, ctx) {
  if (ctx.scope) return {}
  const result = {}
  const team = departments(db, user, ctx)
  if (team) result.departments = team
  const plans = learningPlans(db, user, ctx)
  if (plans) result.learningplans = plans
  if (user.role === 'student') {
    const drafts = privateDrafts(db, user)
    if (drafts.length) result.classplus = { drafts }
  }
  return result
}
export async function edit(db, user, input, ctx) {
  if (ctx.scope) deny()
  return transaction(db, () => {
    if (input.page === 'departments') return editDepartment(db, user, input, ctx)
    if (input.page === 'learningplans') return editPlan(db, user, input, ctx)
    deny()
  })
}
