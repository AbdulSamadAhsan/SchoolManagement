import { nextId, transaction } from './database.mjs'
import { schoolDate } from './academics.mjs'
import { edit as editFee } from './fees.mjs'
import { balances } from './online.mjs'
import { edit as editResource } from './resources.mjs'
import { amount, field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS study_plans (
    id TEXT PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, subject TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
    duration INTEGER NOT NULL CHECK (duration BETWEEN 1 AND 1440),
    notes TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS study_plans_by_student ON study_plans(studentId,date);
  CREATE TABLE IF NOT EXISTS portfolio_projects (
    id TEXT PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, category TEXT NOT NULL, date TEXT NOT NULL, details TEXT NOT NULL,
    url TEXT NOT NULL, submissionId TEXT REFERENCES submissions(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS projects_by_student ON portfolio_projects(studentId,date);
  CREATE TABLE IF NOT EXISTS scholarship_requests (
    id TEXT PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    feeId TEXT REFERENCES fees(id) ON DELETE SET NULL, feeName TEXT NOT NULL, sessionName TEXT NOT NULL,
    requestedMinor INTEGER NOT NULL CHECK (requestedMinor > 0),
    basis TEXT NOT NULL, statement TEXT NOT NULL, applied TEXT NOT NULL, reviewed TEXT,
    status TEXT NOT NULL CHECK (status IN ('Pending','Withdrawn','Approved','Declined')),
    response TEXT NOT NULL DEFAULT '', adjustmentId TEXT UNIQUE REFERENCES fee_adjustments(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pending_scholarship ON scholarship_requests(feeId) WHERE status='Pending';
  CREATE INDEX IF NOT EXISTS scholarships_by_student ON scholarship_requests(studentId);
  CREATE TABLE IF NOT EXISTS scholarship_fee_terms (
    requestId TEXT PRIMARY KEY REFERENCES scholarship_requests(id) ON DELETE CASCADE,
    original TEXT, approved TEXT
  );
  CREATE TABLE IF NOT EXISTS school_clubs (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, details TEXT NOT NULL,
    schedule TEXT NOT NULL, location TEXT NOT NULL, capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 10000),
    open INTEGER NOT NULL DEFAULT 1 CHECK (open IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS club_members (
    clubId TEXT NOT NULL REFERENCES school_clubs(id) ON DELETE RESTRICT,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined TEXT NOT NULL, PRIMARY KEY(clubId,studentId)
  );
  CREATE TABLE IF NOT EXISTS student_badges (
    id TEXT PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    name TEXT NOT NULL, reason TEXT NOT NULL, points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 10000),
    category TEXT NOT NULL, awarded TEXT NOT NULL, revoked TEXT, issuer TEXT NOT NULL,
    issuerId TEXT REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS badges_by_student ON student_badges(studentId);
  CREATE TABLE IF NOT EXISTS book_reservations (
    id TEXT PRIMARY KEY, studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    bookId TEXT REFERENCES books(id) ON DELETE SET NULL, title TEXT NOT NULL, requested TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Waiting','Issued','Cancelled')),
    closed TEXT, loanId TEXT UNIQUE REFERENCES loans(id) ON DELETE RESTRICT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS open_student_hold ON book_reservations(bookId,studentId)
    WHERE status='Waiting';
  CREATE INDEX IF NOT EXISTS reservations_by_student ON book_reservations(studentId);
`

const teacherStudents = `
  SELECT u.id FROM users u JOIN subject_classes sc ON sc.classId=u.classId
  JOIN teacher_subjects ts ON ts.subjectId=sc.subjectId
  WHERE u.role='student' AND ts.teacherId=?
`

// Capture the charge including active adjustments. Payments change the remaining
// balance, checked separately at approval, without changing the charge itself.
const feeTerms = `
  SELECT json_object(
    'name', f.name, 'sessionId', f.sessionId, 'sessionName', s.name, 'dueDate', f.dueDate,
    'amountMinor', f.amountMinor + coalesce((
      SELECT sum(CASE type WHEN 'fine' THEN amountMinor ELSE -amountMinor END)
      FROM fee_adjustments WHERE feeId=f.id AND voided=0
    ),0)
  ) AS terms FROM fees f JOIN academic_sessions s ON s.id=f.sessionId
`

function charge(db, fee) {
  return db.prepare(feeTerms + ' WHERE f.id=? AND f.studentId=?').get(fee.feeId, fee.studentId).terms
}

function sameCharge(original, current) {
  return !!original && Object.entries(current).every(([key, value]) => original[key] === value)
}

function awards(db, user) {
  const query =
    user.role === 'admin'
      ? ['1']
      : user.role === 'student'
        ? ['studentId=? AND revoked IS NULL', user.id]
        : ['issuerId=? AND studentId IN (' + teacherStudents + ')', user.id, user.id]
  const [scope, ...args] = query
  return db
    .prepare(
      'SELECT id,studentId,name,reason,category,points,awarded,revoked,issuer FROM student_badges WHERE ' +
        scope +
        ' ORDER BY rowid DESC',
    )
    .all(...args)
}

export function read(db, user) {
  if (!['admin', 'teacher', 'student'].includes(user?.role)) return {}
  const studentlife = { badges: awards(db, user) }
  if (user.role === 'teacher') return { studentlife }
  const admin = user.role === 'admin'
  if (!admin) {
    studentlife.plans = db
      .prepare('SELECT * FROM study_plans WHERE studentId=? ORDER BY done,date,time,rowid DESC')
      .all(user.id)
      .map((row) => ({ ...row, done: Boolean(row.done) }))
    studentlife.portfolio = db
      .prepare('SELECT * FROM portfolio_projects WHERE studentId=? ORDER BY date DESC,rowid DESC')
      .all(user.id)
    studentlife.borrowed = db
      .prepare('SELECT bookId FROM loans WHERE borrowerId=? AND returnedDate IS NULL')
      .all(user.id)
      .map((r) => r.bookId)
  }
  studentlife.scholarships = db
    .prepare(
      `
    SELECT r.id,r.studentId,r.feeId,r.feeName,r.sessionName,r.requestedMinor,r.basis,r.statement,r.applied,r.reviewed,
      r.response,r.adjustmentId,a.amountMinor AS awardedMinor,
      t.original, CASE WHEN r.status='Pending' THEN
        (${feeTerms} WHERE f.id=r.feeId AND f.studentId=r.studentId) ELSE t.approved END AS charge,
      CASE WHEN a.voided=1 THEN 'Voided' WHEN r.feeId IS NULL AND r.status='Pending' THEN 'Fee removed' ELSE r.status END AS status
    FROM scholarship_requests r LEFT JOIN fee_adjustments a ON a.id=r.adjustmentId
    LEFT JOIN scholarship_fee_terms t ON t.requestId=r.id
    WHERE ? OR r.studentId=? ORDER BY r.status='Pending' DESC,r.rowid DESC
  `,
    )
    .all(Number(admin), user.id)
    .map(({ original, charge, ...request }) => {
      const originalFee = original && JSON.parse(original)
      const currentFee = charge && JSON.parse(charge)
      return {
        ...request,
        originalFee,
        currentFee,
        requiresReview: request.status === 'Pending' && !!currentFee && !sameCharge(originalFee, currentFee),
      }
    })
  studentlife.clubs = db
    .prepare(
      `
    SELECT c.*, count(m.studentId) AS enrolled, coalesce(max(m.studentId=?),0) AS registered
    FROM school_clubs c LEFT JOIN club_members m ON m.clubId=c.id
    GROUP BY c.id ORDER BY c.open DESC,c.name
  `,
    )
    .all(user.id)
    .map((c) => ({ ...c, open: Boolean(c.open), registered: Boolean(c.registered) }))
  if (admin) studentlife.members = db.prepare('SELECT * FROM club_members ORDER BY joined').all()
  // Rank all active requests before applying the visibility filter. A student sees only their own position.
  studentlife.reservations = db
    .prepare(
      `
    WITH queue AS (
      SELECT id, row_number() OVER (PARTITION BY bookId ORDER BY rowid) AS position
      FROM book_reservations WHERE status='Waiting'
    )
    SELECT r.*, q.position FROM book_reservations r LEFT JOIN queue q ON q.id=r.id
    WHERE ? OR r.studentId=? ORDER BY r.status='Waiting' DESC, CASE WHEN r.status='Waiting' THEN r.rowid END,r.rowid DESC
  `,
    )
    .all(Number(admin), user.id)
  return { studentlife }
}

function only(data, keys) {
  if (Object.keys(data).some((key) => !keys.includes(key))) throw new RequestError('Unexpected fields.')
}
function conflict(message) {
  throw new RequestError(message, 409)
}
function denied() {
  throw new RequestError('Access denied.', 403)
}
function found(row) {
  if (!row) throw new RequestError('Record not found.', 404)
  return row
}
function paragraph(value, label, required = true, limit = 2000) {
  if (typeof value !== 'string') return field(value, label, required, limit)
  const text = value.trim().replace(/\r\n?/g, '\n')
  field(text.replaceAll('\n', ' '), label, required, limit)
  if (text.length > limit) throw new RequestError(label + ' is too long.')
  return text
}
function quantity(value, label, max = 10000) {
  if (!Number.isInteger(value) || value < 1 || value > max)
    throw new RequestError(label + ' must be a whole number from 1 to ' + max + '.')
  return value
}
function allowed(value, options, label) {
  if (!options.includes(value)) throw new RequestError('Choose a valid ' + label + '.')
  return value
}

function personal(db, user, method, id, input, task) {
  if (user.role !== 'student') denied()
  const table = task ? 'study_plans' : 'portfolio_projects'
  const old =
    id && found(db.prepare('SELECT * FROM ' + table + ' WHERE studentId=? AND id=?').get(user.id, id))
  if (method === 'DELETE') {
    db.prepare('DELETE FROM ' + table + ' WHERE studentId=? AND id=?').run(user.id, id)
    return
  }
  if (old && task && input.done !== undefined) {
    only(input, ['done'])
    if (typeof input.done !== 'boolean') throw new RequestError('Choose a task status.')
    db.prepare('UPDATE study_plans SET done=? WHERE id=?').run(Number(input.done), id)
    return
  }
  const data = { ...old, ...input }
  const name = field(data.name, 'Title', true)
  const date = schoolDate(data.date)
  if (task) {
    only(input, ['name', 'date', 'subject', 'time', 'duration', 'notes'])
    const subject = field(data.subject, 'Subject')
    const time = field(data.time, 'Time')
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RequestError('Choose a valid time.')
    const duration = quantity(data.duration, 'Study minutes', 1440)
    const notes = paragraph(data.notes, 'Notes', false)
    if (old)
      db.prepare('UPDATE study_plans SET name=?,subject=?,date=?,time=?,duration=?,notes=? WHERE id=?').run(
        name,
        subject,
        date,
        time,
        duration,
        notes,
        id,
      )
    else
      db.prepare(
        'INSERT INTO study_plans(id,studentId,name,subject,date,time,duration,notes) VALUES(?,?,?,?,?,?,?,?)',
      ).run(nextId(db, 'studyplan'), user.id, name, subject, date, time, duration, notes)
  } else {
    only(input, ['name', 'date', 'category', 'details', 'url', 'submissionId'])
    const category = field(data.category, 'Category', true, 60)
    const details = paragraph(data.details, 'Description', true, 4000)
    const url = field(data.url, 'Project link', false, 1000)
    if (url) {
      let parsed
      try {
        parsed = new URL(url)
      } catch {}
      if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password)
        throw new RequestError('Use an HTTPS link without sign-in information.')
    }
    const submissionId = field(data.submissionId, 'Submission') || null
    if (submissionId)
      found(db.prepare('SELECT 1 FROM submissions WHERE id=? AND studentId=?').get(submissionId, user.id))
    if (old)
      db.prepare(
        'UPDATE portfolio_projects SET name=?,category=?,date=?,details=?,url=?,submissionId=? WHERE id=?',
      ).run(name, category, date, details, url, submissionId, id)
    else
      db.prepare(
        'INSERT INTO portfolio_projects(id,studentId,name,category,date,details,url,submissionId) VALUES(?,?,?,?,?,?,?,?)',
      ).run(nextId(db, 'portfolio'), user.id, name, category, date, details, url, submissionId)
  }
}

function scholarship(db, user, id, input, now) {
  if (!id) {
    if (user.role !== 'student') denied()
    only(input, ['feeId', 'requestedMinor', 'basis', 'statement', 'expectedFee'])
    const fee = found(balances(db, user, field(input.feeId, 'Fee', true))[0])
    // Compare the choice displayed to the student before recording the
    // application. A later payment changes that balance, even for the same fee.
    if (input.expectedFee !== undefined) {
      const { feeId, name, sessionId, sessionName, dueDate, balanceMinor } = fee
      if (!sameCharge(input.expectedFee, { feeId, name, sessionId, sessionName, dueDate, balanceMinor }))
        conflict('The selected fee changed. Reload and review the latest details before applying.')
    }
    const requested = amount(input.requestedMinor)
    if (requested > fee.balanceMinor) conflict('The request exceeds the outstanding balance.')
    if (db.prepare("SELECT 1 FROM scholarship_requests WHERE feeId=? AND status='Pending'").get(fee.feeId))
      conflict('An application for this fee is already pending.')
    const basis = allowed(
      input.basis,
      ['Financial need', 'Academic merit', 'Sports', 'Other'],
      'scholarship category',
    )
    const statement = paragraph(input.statement, 'Statement')
    const requestId = nextId(db, 'scholarship')
    db.prepare(
      `INSERT INTO scholarship_requests(id,studentId,feeId,feeName,sessionName,requestedMinor,basis,statement,applied,status)
      VALUES(?,?,?,?,?,?,?,?,?,'Pending')`,
    ).run(requestId, user.id, fee.feeId, fee.name, fee.sessionName, requested, basis, statement, now)
    db.prepare('INSERT INTO scholarship_fee_terms(requestId,original) VALUES(?,?)').run(
      requestId,
      charge(db, fee),
    )
    return
  }
  const request = found(
    db
      .prepare('SELECT * FROM scholarship_requests WHERE id=? AND (? OR studentId=?)')
      .get(id, Number(user.role === 'admin'), user.id),
  )
  if (request.status !== 'Pending') conflict('This application is already closed.')
  let adjustmentId = null
  if (user.role === 'student') {
    only(input, ['status'])
    if (input.status !== 'Withdrawn') denied()
  } else {
    only(input, ['status', 'response', 'amountMinor', 'reviewedFee'])
    allowed(input.status, ['Approved', 'Declined'], 'decision')
    if (input.status === 'Approved') {
      const award = amount(input.amountMinor)
      if (award > request.requestedMinor) conflict('The award cannot exceed the request.')
      const fee = request.feeId && balances(db, user, request.feeId)[0]
      if (!fee || fee.studentId !== request.studentId || award > fee.balanceMinor)
        conflict('This fee no longer has enough outstanding balance for this award.')
      if (fee.pending) conflict('Resolve the pending online payment before awarding this scholarship.')
      // A missing snapshot means the request predates fee snapshots. Never
      // assume today's amount was the one the student applied against.
      const original = db.prepare('SELECT original FROM scholarship_fee_terms WHERE requestId=?').get(id)
      const current = charge(db, fee)
      const reviewed = input.reviewedFee ?? (original?.original && JSON.parse(original.original))
      if (!sameCharge(reviewed, JSON.parse(current)))
        conflict('Fee terms changed or are incomplete. Reload and review the current fee before awarding.')
      db.prepare(
        `INSERT INTO scholarship_fee_terms(requestId,approved) VALUES(?,?)
         ON CONFLICT(requestId) DO UPDATE SET approved=excluded.approved`,
      ).run(id, current)
      const change = editFee(db, 'POST', 'adjustments', null, {
        feeId: fee.feeId,
        sessionId: fee.sessionId,
        type: 'scholarship',
        amountMinor: award,
        date: now.slice(0, 10),
        reason: 'Scholarship ' + id + ' · ' + request.basis,
      })
      adjustmentId = change.name
    }
  }
  const response = paragraph(input.response, 'Response', false, 1000)
  db.prepare('UPDATE scholarship_requests SET status=?,reviewed=?,response=?,adjustmentId=? WHERE id=?').run(
    input.status,
    now,
    response,
    adjustmentId,
    id,
  )
}

function activity(db, user, method, id, input, now) {
  const current = id && found(db.prepare('SELECT * FROM school_clubs WHERE id=?').get(id))
  if (user.role === 'student' || input.action === 'remove') {
    if (!current || method !== 'PATCH') denied()
    const admin = user.role === 'admin'
    only(input, admin ? ['action', 'studentId'] : ['action'])
    const studentId = admin ? field(input.studentId, 'Student', true) : user.id
    if (input.action === (admin ? 'remove' : 'leave')) {
      if (!db.prepare('DELETE FROM club_members WHERE clubId=? AND studentId=?').run(id, studentId).changes)
        conflict('This student is not registered.')
      return
    }
    if (admin || input.action !== 'join') denied()
    if (!current.open) conflict('Registration is closed.')
    if (db.prepare('SELECT 1 FROM club_members WHERE clubId=? AND studentId=?').get(id, user.id))
      conflict('You are already registered.')
    if (db.prepare('SELECT count(*) AS n FROM club_members WHERE clubId=?').get(id).n >= current.capacity)
      conflict('This activity is full.')
    db.prepare('INSERT INTO club_members(clubId,studentId,joined) VALUES(?,?,?)').run(id, user.id, now)
    return
  }
  const enrolled = current && db.prepare('SELECT count(*) AS n FROM club_members WHERE clubId=?').get(id).n
  if (method === 'DELETE') {
    if (enrolled) conflict('Close this activity to retain the roster.')
    db.prepare('DELETE FROM school_clubs WHERE id=?').run(id)
    return
  }
  only(input, ['name', 'details', 'schedule', 'location', 'capacity', 'open'])
  const data = { ...current, ...input }
  const name = field(data.name, 'Activity', true)
  const details = paragraph(data.details, 'Description', false)
  const schedule = field(data.schedule, 'Schedule', true)
  const location = field(data.location, 'Location', true)
  const capacity = quantity(data.capacity, 'Capacity')
  if (capacity < enrolled) conflict('Capacity cannot be below enrollment.')
  if (input.open !== undefined && typeof input.open !== 'boolean')
    throw new RequestError('Choose open or closed.')
  if (db.prepare('SELECT 1 FROM school_clubs WHERE name=? AND id<>?').get(name, id || ''))
    conflict('An activity with this name already exists.')
  const open = Number(data.open ?? true)
  if (current)
    db.prepare(
      'UPDATE school_clubs SET name=?,details=?,schedule=?,location=?,capacity=?,open=? WHERE id=?',
    ).run(name, details, schedule, location, capacity, open, id)
  else
    db.prepare(
      'INSERT INTO school_clubs(id,name,details,schedule,location,capacity,open) VALUES(?,?,?,?,?,?,?)',
    ).run(nextId(db, 'club'), name, details, schedule, location, capacity, open)
}

function badge(db, user, id, input, now) {
  if (!['admin', 'teacher'].includes(user.role)) denied()
  const old = id && found(db.prepare('SELECT * FROM student_badges WHERE id=?').get(id))
  const studentId = old?.studentId || field(input.studentId, 'Student', true)
  if (
    user.role === 'teacher' &&
    ((old && old.issuerId !== user.id) ||
      !db.prepare('SELECT 1 WHERE ? IN (' + teacherStudents + ')').get(studentId, user.id))
  )
    denied()
  if (old) {
    only(input, ['revoke'])
    if (input.revoke !== true) throw new RequestError('Confirm the revocation.')
    if (old.revoked) conflict('This badge was already revoked.')
    db.prepare('UPDATE student_badges SET revoked=? WHERE id=?').run(now, id)
    return
  }
  only(input, ['studentId', 'name', 'category', 'reason', 'points'])
  found(db.prepare("SELECT 1 FROM users WHERE role='student' AND id=?").get(studentId))
  const issuer = found(db.prepare('SELECT name FROM users WHERE id=?').get(user.id)).name
  const name = field(input.name, 'Badge', true)
  const reason = paragraph(input.reason, 'Reason', true, 500)
  const category = allowed(
    input.category,
    ['Academic', 'Kindness', 'Leadership', 'Sport', 'Creativity'],
    'category',
  )
  const points = quantity(input.points, 'Reward points')
  db.prepare(
    'INSERT INTO student_badges(id,studentId,name,category,reason,points,awarded,issuer,issuerId) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(nextId(db, 'badge'), studentId, name, category, reason, points, now, issuer, user.id)
}

function reservation(db, user, id, input, now) {
  if (!id) {
    if (user.role !== 'student') denied()
    only(input, ['bookId'])
    const book = found(
      db
        .prepare('SELECT id,name FROM books WHERE id=? AND archived=0')
        .get(field(input.bookId, 'Book', true)),
    )
    if (
      db
        .prepare('SELECT 1 FROM loans WHERE bookId=? AND borrowerId=? AND returnedDate IS NULL')
        .get(book.id, user.id)
    )
      conflict('You already have a copy on loan.')
    if (
      db
        .prepare("SELECT 1 FROM book_reservations WHERE bookId=? AND studentId=? AND status='Waiting'")
        .get(book.id, user.id)
    )
      conflict('You already have a reservation for this book.')
    db.prepare(
      "INSERT INTO book_reservations(id,studentId,bookId,title,requested,status) VALUES(?,?,?,?,?,'Waiting')",
    ).run(nextId(db, 'reservation'), user.id, book.id, book.name, now)
    return
  }
  const request = found(
    db
      .prepare('SELECT * FROM book_reservations WHERE id=? AND (? OR studentId=?)')
      .get(id, Number(user.role === 'admin'), user.id),
  )
  if (request.status !== 'Waiting') conflict('This reservation has already been closed.')
  if (input.action === 'cancel') {
    only(input, ['action'])
    db.prepare("UPDATE book_reservations SET status='Cancelled',closed=? WHERE id=?").run(now, id)
    return
  }
  if (user.role !== 'admin' || input.action !== 'issue') denied()
  only(input, ['action', 'dueDate'])
  // Regular checkout checks the queue and marks any matching reservation issued.
  editResource(db, 'POST', 'loans', null, {
    bookId: request.bookId,
    borrowerId: request.studentId,
    issuedDate: now.slice(0, 10),
    dueDate: input.dueDate,
  })
}

export function edit(db, user, method, collection, id, input = {}) {
  if (!['student', 'teacher', 'admin'].includes(user?.role)) denied()
  if (user.role === 'teacher' && collection !== 'badges') denied()
  if (
    !id
      ? method !== 'POST'
      : method !== 'PATCH' &&
        !(method === 'DELETE' && ['studyplans', 'portfolios', 'clubs'].includes(collection))
  )
    throw new RequestError('Method not allowed.', 405)
  const now = new Date().toISOString()
  transaction(db, () => {
    if (collection === 'studyplans' || collection === 'portfolios')
      personal(db, user, method, id, input, collection === 'studyplans')
    else if (collection === 'scholarships') scholarship(db, user, id, input, now)
    else if (collection === 'clubs') activity(db, user, method, id, input, now)
    else if (collection === 'badges') badge(db, user, id, input, now)
    else if (collection === 'reservations') reservation(db, user, id, input, now)
    else throw new RequestError('Unknown student life section.', 404)
  })
}
