import { assignBranch, owner } from './office-scope.mjs'
import { nextId, transaction } from './database.mjs'
import { accountFields, field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS hostel_rooms (
    id TEXT PRIMARY KEY,
    building TEXT NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL COLLATE NOCASE,
    capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 500),
    open INTEGER NOT NULL DEFAULT 1 CHECK (open IN (0,1)),
    UNIQUE(building,name)
  );
  CREATE TABLE IF NOT EXISTS hostel_stays (
    id TEXT PRIMARY KEY,
    roomId TEXT NOT NULL REFERENCES hostel_rooms(id) ON DELETE RESTRICT,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    bed INTEGER NOT NULL CHECK (bed > 0),
    arrival TEXT NOT NULL,
    departure TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS occupied_bed ON hostel_stays(roomId,bed) WHERE departure IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS resident ON hostel_stays(studentId) WHERE departure IS NULL;
  CREATE INDEX IF NOT EXISTS stays_by_student ON hostel_stays(studentId);
  CREATE INDEX IF NOT EXISTS stays_by_room ON hostel_stays(roomId);

  CREATE TABLE IF NOT EXISTS job_vacancies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('Teaching','Support')),
    openings INTEGER NOT NULL CHECK (openings BETWEEN 1 AND 500),
    open INTEGER NOT NULL DEFAULT 1 CHECK (open IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS job_applicants (
    id TEXT PRIMARY KEY,
    vacancyId TEXT NOT NULL REFERENCES job_vacancies(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    phone TEXT NOT NULL,
    notes TEXT NOT NULL,
    stage TEXT NOT NULL CHECK (stage IN ('Applied','Shortlisted','Interview','Offered','Hired','Declined')),
    applied TEXT NOT NULL,
    updated TEXT NOT NULL,
    teacherId TEXT UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
    UNIQUE(vacancyId,email)
  );

  CREATE TABLE IF NOT EXISTS campus_visits (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    host TEXT NOT NULL,
    purpose TEXT NOT NULL,
    badge TEXT NOT NULL COLLATE NOCASE,
    arrival TEXT NOT NULL,
    departure TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS issued_badge ON campus_visits(badge)
    WHERE departure IS NULL AND badge <> '';
`

export function read(db, user) {
  if (user?.role !== 'admin') return {}
  const list = (table) => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid DESC').all()
  const status = (item) => ({ ...item, open: Boolean(item.open) })
  return {
    campusRooms: list('hostel_rooms').map(status),
    campusStays: list('hostel_stays'),
    vacancies: db
      .prepare(
        'SELECT j.*,b.branchId FROM job_vacancies j LEFT JOIN branch_records b ON b.recordId=j.id ORDER BY j.rowid DESC',
      )
      .all()
      .map(status),
    applicants: list('job_applicants'),
    visitors: list('campus_visits'),
  }
}

function lookup(db, table, id, label) {
  const row = db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(field(id, label + ' ID', true))
  if (!row) throw new RequestError(label + ' not found.', 404)
  return row
}

function conflict(message) {
  throw new RequestError(message, 409)
}

function count(value, label) {
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    throw new RequestError(label + ' must be a whole number from 1 to 500.')
  }
  return value
}

function only(input, keys) {
  if (Object.keys(input).some((key) => !keys.includes(key))) throw new RequestError('Unexpected field.')
}

// Rooms and vacancies may be closed and reopened. Only unused records can be deleted.
function statusChange(db, method, table, item, input, label, used) {
  if (method === 'DELETE') {
    if (used) conflict('Close this ' + label + ' to preserve its history.')
    db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(item.id)
    return [item.name, 'was removed from the ' + label + ' list']
  }
  if (item && input.open !== undefined) {
    only(input, ['open'])
    if (typeof input.open !== 'boolean') throw new RequestError('Choose open or closed.')
    if (
      table === 'hostel_rooms' &&
      !input.open &&
      db.prepare('SELECT 1 FROM hostel_stays WHERE roomId=? AND departure IS NULL').get(item.id)
    ) {
      conflict('Release the occupied beds before closing this room.')
    }
    db.prepare('UPDATE ' + table + ' SET open=? WHERE id=?').run(Number(input.open), item.id)
    return [item.name, 'was ' + (input.open ? 'reopened' : 'closed')]
  }
}

function room(db, method, id, input) {
  const old = id && lookup(db, 'hostel_rooms', id, 'Room')
  const change = statusChange(
    db,
    method,
    'hostel_rooms',
    old,
    input,
    'room',
    id && db.prepare('SELECT 1 FROM hostel_stays WHERE roomId=?').get(id),
  )
  if (change) return change
  only(input, ['name', 'building', 'capacity'])
  const values = { ...old, ...input }
  const name = field(values.name, 'Room name', true)
  const building = field(values.building, 'Hostel', true)
  const capacity = count(values.capacity, 'Capacity')
  if (
    db
      .prepare('SELECT 1 FROM hostel_rooms WHERE building=? AND name=? AND id<>?')
      .get(building, name, id || '')
  ) {
    conflict('A room with this name already exists in this hostel.')
  }
  if (old) {
    if (
      db
        .prepare('SELECT 1 FROM hostel_stays WHERE roomId=? AND departure IS NULL AND bed>?')
        .get(id, capacity)
    ) {
      conflict('The new capacity must include all occupied bed numbers.')
    }
    db.prepare('UPDATE hostel_rooms SET name=?,building=?,capacity=? WHERE id=?').run(
      name,
      building,
      capacity,
      id,
    )
  } else {
    db.prepare('INSERT INTO hostel_rooms(id,name,building,capacity) VALUES(?,?,?,?)').run(
      nextId(db, 'room'),
      name,
      building,
      capacity,
    )
  }
  return [building + ' · ' + name, old ? 'was updated' : 'was added to the hostel']
}

function stay(db, method, id, input, now) {
  if (method === 'DELETE') throw new RequestError('Hostel stays are kept for history.')
  if (id) {
    only(input, ['release'])
    if (input.release !== true) throw new RequestError('Confirm the bed release.')
    const current = lookup(db, 'hostel_stays', id, 'Stay')
    if (current.departure) conflict('This bed was already released.')
    if (db.prepare('SELECT 1 FROM outing_passes WHERE stayId=? AND returned IS NULL').get(id))
      conflict('Record the resident’s return before releasing this bed.')
    db.prepare('UPDATE hostel_stays SET departure=? WHERE id=?').run(now, id)
    return [
      db.prepare('SELECT name FROM users WHERE id=?').get(current.studentId).name,
      'checked out of the hostel',
    ]
  }

  only(input, ['roomId', 'studentId', 'bed'])
  const room = lookup(db, 'hostel_rooms', input.roomId, 'Room')
  if (!room.open) conflict('This room is closed.')
  const student = db
    .prepare("SELECT id,name FROM users WHERE id=? AND role='student'")
    .get(field(input.studentId, 'Student', true))
  if (!student) throw new RequestError('Student not found.', 404)
  if (db.prepare('SELECT 1 FROM inactive_students WHERE studentId=?').get(student.id))
    conflict('Only active students can be assigned a bed.')
  if (db.prepare('SELECT 1 FROM hostel_stays WHERE studentId=? AND departure IS NULL').get(student.id)) {
    conflict('This student already has a bed. Release it before moving them.')
  }
  const bed = count(input.bed, 'Bed number')
  if (bed > room.capacity) throw new RequestError('Choose a bed in this room.')
  if (
    db.prepare('SELECT 1 FROM hostel_stays WHERE roomId=? AND bed=? AND departure IS NULL').get(room.id, bed)
  ) {
    conflict('This bed is already occupied.')
  }
  db.prepare('INSERT INTO hostel_stays(id,roomId,studentId,bed,arrival) VALUES(?,?,?,?,?)').run(
    nextId(db, 'stay'),
    room.id,
    student.id,
    bed,
    now,
  )
  return [student.name, 'was assigned bed ' + bed + ' in ' + room.building + ' · ' + room.name]
}

function filled(db, vacancyId) {
  return db
    .prepare("SELECT count(*) AS total FROM job_applicants WHERE vacancyId=? AND stage='Hired'")
    .get(vacancyId).total
}

function vacancy(db, method, id, input) {
  const old = id && lookup(db, 'job_vacancies', id, 'Vacancy')
  const used = id && db.prepare('SELECT 1 FROM job_applicants WHERE vacancyId=?').get(id)
  const change = statusChange(db, method, 'job_vacancies', old, input, 'vacancy', used)
  if (change) return change
  only(input, ['name', 'department', 'type', 'openings', ...(old ? [] : ['branchId'])])
  const values = { ...old, ...input }
  const name = field(values.name, 'Job title', true)
  const department = field(values.department, 'Department')
  const openings = count(values.openings, 'Openings')
  const type = values.type
  if (!['Teaching', 'Support'].includes(type)) throw new RequestError('Choose a staff type.')
  if (old) {
    if (used && type !== old.type) conflict('This vacancy already has applications. Keep its staff type.')
    if (filled(db, id) > openings) conflict('The number of openings must cover all existing hires.')
    db.prepare('UPDATE job_vacancies SET name=?,department=?,type=?,openings=? WHERE id=?').run(
      name,
      department,
      type,
      openings,
      id,
    )
  } else {
    const vacancyId = nextId(db, 'vacancy')
    assignBranch(db, vacancyId, input.branchId)
    db.prepare('INSERT INTO job_vacancies(id,name,department,type,openings) VALUES(?,?,?,?,?)').run(
      vacancyId,
      name,
      department,
      type,
      openings,
    )
  }
  return [name, old ? 'vacancy was updated' : 'vacancy was opened']
}

function applicant(db, method, id, input, now) {
  const old = id && lookup(db, 'job_applicants', id, 'Applicant')
  if (old?.stage === 'Hired') conflict('This applicant has already been hired.')
  if (method === 'DELETE') {
    db.prepare('DELETE FROM job_applicants WHERE id=?').run(id)
    return [id, 'application was deleted']
  }
  only(input, ['name', 'email', 'phone', 'notes', old ? 'stage' : 'vacancyId'])
  const values = { ...old, ...input }
  const job = lookup(db, 'job_vacancies', values.vacancyId, 'Vacancy')
  const stage = old ? values.stage : 'Applied'
  if (!['Applied', 'Shortlisted', 'Interview', 'Offered', 'Hired', 'Declined'].includes(stage)) {
    throw new RequestError('Choose an application stage.')
  }
  if (!old || stage === 'Hired') {
    if (!job.open) conflict('Reopen this vacancy first.')
    if (filled(db, job.id) >= job.openings) conflict('All positions in this vacancy have been filled.')
  }
  const { name, email } = accountFields({ name: values.name, email: values.email })
  if (!email) throw new RequestError('Email is required.')
  if (
    db
      .prepare('SELECT 1 FROM job_applicants WHERE vacancyId=? AND email=? AND id<>?')
      .get(job.id, email, id || '')
  ) {
    conflict('This applicant has already applied for this vacancy.')
  }
  const phone = field(values.phone, 'Phone', false, 40)
  const notes = field(values.notes, 'Notes', false, 500)
  if (!old) {
    db.prepare(
      'INSERT INTO job_applicants(id,vacancyId,name,email,phone,notes,stage,applied,updated) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(nextId(db, 'applicant'), job.id, name, email, phone, notes, stage, now, now)
    return [name, 'applied for ' + job.name]
  }
  let teacherId = null
  if (stage === 'Hired' && job.type === 'Teaching') {
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email))
      conflict('A school account already uses this email.')
    // A hire creates a directory profile only. Admins enable sign-in and assign subjects in Teachers.
    teacherId = nextId(db, 'teacher')
    db.prepare("INSERT INTO users(id,role,name,email) VALUES(?,'teacher',?,?)").run(teacherId, name, email)
    const branchId = owner(db, job.id)
    if (branchId)
      db.prepare('INSERT INTO branch_teachers(branchId,teacherId) VALUES(?,?)').run(branchId, teacherId)
  }
  db.prepare(
    'UPDATE job_applicants SET name=?,email=?,phone=?,notes=?,stage=?,teacherId=?,updated=? WHERE id=?',
  ).run(name, email, phone, notes, stage, teacherId, now, id)
  return [name, stage === 'Hired' ? 'was hired for ' + job.name : 'application was updated · ' + stage]
}

function visitor(db, method, id, input, now) {
  if (method === 'DELETE') throw new RequestError('Visits are kept for history.')
  const old = id && lookup(db, 'campus_visits', id, 'Visit')
  if (old?.departure) conflict('This visitor has already checked out.')
  if (old && input.checkOut === true) {
    only(input, ['checkOut'])
    db.prepare('UPDATE campus_visits SET departure=? WHERE id=?').run(now, id)
    return [old.name, 'checked out of campus']
  }
  only(input, ['name', 'phone', 'host', 'purpose', 'badge'])
  const values = { ...old, ...input }
  const name = field(values.name, 'Visitor name', true)
  const phone = field(values.phone, 'Phone', false, 40)
  const host = field(values.host, 'Host', true)
  const purpose = field(values.purpose, 'Purpose', true, 250)
  const badge = field(values.badge, 'Badge number', false, 32)
  if (
    badge &&
    db
      .prepare('SELECT 1 FROM campus_visits WHERE badge=? AND departure IS NULL AND id<>?')
      .get(badge, id || '')
  )
    conflict('This badge is already in use.')
  if (old) {
    db.prepare('UPDATE campus_visits SET name=?,phone=?,host=?,purpose=?,badge=? WHERE id=?').run(
      name,
      phone,
      host,
      purpose,
      badge,
      id,
    )
    return [name, 'had their visit details updated']
  }
  const visitId = nextId(db, 'visitor')
  db.prepare('INSERT INTO campus_visits(id,name,phone,host,purpose,badge,arrival) VALUES(?,?,?,?,?,?,?)').run(
    visitId,
    name,
    phone,
    host,
    purpose,
    badge,
    now,
  )
  return [name, 'checked in as a visitor', visitId]
}

export function receiveVisitor(db, input, now) {
  return visitor(db, 'POST', null, input, now)[2]
}

const handlers = {
  rooms: room,
  stays: stay,
  vacancies: vacancy,
  applicants: applicant,
  visitors: visitor,
}

export function edit(db, user, method, collection, id, input = {}) {
  if (user?.role !== 'admin') throw new RequestError('Administrator access required.', 403)
  if (!Object.hasOwn(handlers, collection)) throw new RequestError('Unknown collection.', 404)
  if (!(id ? ['PATCH', 'DELETE'] : ['POST']).includes(method))
    throw new RequestError('Method not allowed.', 405)
  transaction(db, () => {
    const now = new Date().toISOString()
    const [name, action] = handlers[collection](db, method, id, input, now)
    db.prepare("INSERT INTO activity(kind,name,action,time) VALUES('campus',?,?,?)").run(name, action, now)
  })
}
