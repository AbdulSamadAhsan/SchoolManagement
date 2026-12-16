import { nextId, transaction } from './database.mjs'
import { trackCreated } from './audit.mjs'
import { schoolDate } from './academics.mjs'
import { field, amount, maxAmount, RequestError } from './validation.mjs'
import { edit as stock } from './resources.mjs'
import { displayName } from './office-scope.mjs'
import { reservedCredit } from './stripe-wallet.mjs'

export const schema = `
 CREATE TABLE IF NOT EXISTS campus_contractors(
 id TEXT PRIMARY KEY,name TEXT NOT NULL,trade TEXT NOT NULL,contact TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS campus_cases(
 id TEXT PRIMARY KEY,page TEXT NOT NULL,author TEXT NOT NULL REFERENCES users(id),
 name TEXT NOT NULL,location TEXT NOT NULL,details TEXT NOT NULL,priority TEXT NOT NULL,
 contractorId TEXT REFERENCES campus_contractors(id),status TEXT NOT NULL DEFAULT 'Open',
 created TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS campus_inspections(
 id TEXT PRIMARY KEY,location TEXT NOT NULL,name TEXT NOT NULL,due TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'Scheduled',report TEXT,completed TEXT,caseId TEXT REFERENCES campus_cases(id));
 CREATE TABLE IF NOT EXISTS campus_devices(
 id TEXT PRIMARY KEY,itemId TEXT NOT NULL REFERENCES inventory(id),tag TEXT NOT NULL COLLATE NOCASE,
 borrower TEXT NOT NULL REFERENCES users(id),issued TEXT NOT NULL,due TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'Issued',revision INTEGER NOT NULL DEFAULT 1,returned TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS current_device ON campus_devices(tag) WHERE returned IS NULL;
 CREATE TABLE IF NOT EXISTS campus_updates(
 id TEXT PRIMARY KEY,target TEXT NOT NULL,note TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,actor TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS campus_updates_target ON campus_updates(target);
 CREATE TABLE IF NOT EXISTS campus_programs(
 id TEXT PRIMARY KEY,page TEXT NOT NULL,type TEXT NOT NULL,name TEXT NOT NULL,location TEXT NOT NULL,
 details TEXT NOT NULL,date TEXT NOT NULL,time TEXT NOT NULL,capacity INTEGER NOT NULL,
 budget INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'Open');
 CREATE TABLE IF NOT EXISTS campus_registrations(
 id TEXT PRIMARY KEY,programId TEXT NOT NULL REFERENCES campus_programs(id),
 personId TEXT NOT NULL REFERENCES users(id),duty TEXT NOT NULL,created TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'Registered');
 CREATE UNIQUE INDEX IF NOT EXISTS campus_unique_seat ON campus_registrations(programId,personId) WHERE status!='Withdrawn';
 CREATE TABLE IF NOT EXISTS campus_costs(
 id TEXT PRIMARY KEY,programId TEXT NOT NULL REFERENCES campus_programs(id),name TEXT NOT NULL,amountMinor INTEGER NOT NULL,created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campus_results(
 id TEXT PRIMARY KEY,registrationId TEXT NOT NULL REFERENCES campus_registrations(id),
 date TEXT NOT NULL,name TEXT NOT NULL,result TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campus_labs(
 id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,revision INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS campus_equipment(
 id TEXT PRIMARY KEY,room TEXT NOT NULL COLLATE NOCASE,name TEXT NOT NULL COLLATE NOCASE,quantity INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'Available',labId TEXT NOT NULL REFERENCES campus_labs(id),
 revision INTEGER NOT NULL DEFAULT 1,UNIQUE(room,name));
 CREATE TABLE IF NOT EXISTS campus_experiments(
 id TEXT PRIMARY KEY,name TEXT NOT NULL,details TEXT NOT NULL,equipmentId TEXT NOT NULL REFERENCES campus_equipment(id),
 quantity INTEGER NOT NULL,revision INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS campus_practicals(
 id TEXT PRIMARY KEY,experimentId TEXT NOT NULL REFERENCES campus_experiments(id),
 classId TEXT NOT NULL REFERENCES classes(id),teacherId TEXT NOT NULL REFERENCES users(id),
 date TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,status TEXT NOT NULL,report TEXT,
 revision INTEGER NOT NULL DEFAULT 1);
 CREATE INDEX IF NOT EXISTS campus_lab_date ON campus_practicals(date,status);
 CREATE TABLE IF NOT EXISTS campus_practical_history(
 practicalId TEXT PRIMARY KEY REFERENCES campus_practicals(id),experiment TEXT NOT NULL,details TEXT NOT NULL,
 room TEXT NOT NULL,equipment TEXT NOT NULL,quantity INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS campus_property(
 id TEXT PRIMARY KEY,author TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,type TEXT NOT NULL,
 location TEXT NOT NULL,date TEXT NOT NULL,status TEXT NOT NULL,details TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS campus_claims(
 id TEXT PRIMARY KEY,propertyId TEXT NOT NULL REFERENCES campus_property(id),author TEXT NOT NULL REFERENCES users(id),
 note TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Pending', UNIQUE(propertyId,author));
 CREATE TABLE IF NOT EXISTS campus_menu(
 id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE,date TEXT NOT NULL,allergens TEXT NOT NULL,price INTEGER NOT NULL CHECK(price>0),
 stock INTEGER NOT NULL CHECK(stock>=0),active INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1, UNIQUE(date,name));
 CREATE TABLE IF NOT EXISTS campus_limits(
 studentId TEXT PRIMARY KEY REFERENCES users(id),limitMinor INTEGER,revision INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS campus_orders(
 id TEXT PRIMARY KEY,menuId TEXT NOT NULL REFERENCES campus_menu(id),studentId TEXT NOT NULL REFERENCES users(id),
 quantity INTEGER NOT NULL,total INTEGER NOT NULL,created TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Paid',
 debit TEXT NOT NULL UNIQUE REFERENCES wallet_entries(id),refund TEXT UNIQUE REFERENCES wallet_entries(id));
 CREATE INDEX IF NOT EXISTS campus_spending ON campus_orders(studentId,created,status);
`

const builtins = {
  helpdesk: ['student', 'teacher', 'parent'],
  facilities: ['student', 'teacher', 'parent'],
  sports: ['student', 'parent'],
  eventsplus: ['student', 'teacher', 'parent'],
  labs: ['teacher', 'student'],
  lostfound: ['student'],
  canteen: ['student', 'parent'],
}
const query = (db, sql, ...args) => db.prepare(sql).all(...args)
const one = (db, sql, ...args) => db.prepare(sql).get(...args)
const run = (db, sql, ...args) => db.prepare(sql).run(...args)
function key(db, prefix) {
  const { number } = one(
    db,
    'INSERT INTO sequences(kind,number) VALUES(?,1) ON CONFLICT(kind) DO UPDATE SET number=number+1 RETURNING number',
    'campus:' + prefix,
  )
  const id = prefix + '-' + String(number).padStart(3, '0')
  trackCreated(id)
  return id
}
function check(condition, message, status = 409) {
  if (!condition) throw new RequestError(message, status)
}
function permit(value) {
  check(value, 'You do not have access to this action.', 403)
}
function choice(value, options) {
  check(options.includes(value), 'Choose a valid option.', 400)
  return value
}
function integer(value, min = 1, max = 100000) {
  check(
    Number.isSafeInteger(value) && value >= min && value <= max,
    `Enter a whole number between ${min} and ${max}.`,
    400,
  )
  return value
}
function time(value) {
  check(typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value), 'Choose a valid time.', 400)
  return value
}
function find(db, table, id) {
  const row = one(db, 'SELECT * FROM ' + table + ' WHERE id=?', field(id, 'Record', true))
  check(row, 'Record not found.', 404)
  return row
}
function sameVersion(row, input) {
  check(row.revision === input.revision, 'This record changed. Reload before trying again.')
}
function people(db, role) {
  return query(
    db,
    'SELECT id,name FROM users WHERE role=? AND id NOT IN (SELECT studentId FROM inactive_students) ORDER BY name',
    role,
  )
}
function children(db, user) {
  if (!['student', 'parent'].includes(user.role)) return []
  return query(
    db,
    `SELECT id,name FROM users WHERE role='student' AND id NOT IN (SELECT studentId FROM inactive_students) AND
 (id=? OR id IN (SELECT studentId FROM parent_students WHERE parentId=?)) ORDER BY name`,
    user.role === 'student' ? user.id : '',
    user.role === 'parent' ? user.id : '',
  )
}
function area(db, user, ctx, page) {
  if (!Object.hasOwn(builtins, page) || ctx.scope) return null
  const manage = ctx.has(page)
  if (!manage && !builtins[page].includes(user.role)) return null
  const now = new Date().toISOString()
  return { db, user, manage, page, now, today: now.slice(0, 10) }
}

function history(db, target, status, note, now, actor) {
  run(
    db,
    'INSERT INTO campus_updates VALUES(?,?,?,?,?,?)',
    key(db, 'XUP'),
    target,
    field(note, 'Update', true, 450),
    status,
    now,
    actor,
  )
}
function serviceRead({ db, user, manage, page }) {
  const cases = query(
    db,
    `SELECT c.*,u.name AS reporter FROM campus_cases c JOIN users u ON u.id=c.author WHERE c.page=? AND (? OR c.author=?) ORDER BY c.rowid DESC`,
    page,
    +manage,
    user.id,
  )
  const devices =
    page === 'helpdesk'
      ? query(
          db,
          `SELECT d.*,u.name AS person,i.name FROM campus_devices d JOIN users u ON u.id=d.borrower JOIN inventory i ON i.id=d.itemId WHERE ? OR d.borrower=? ORDER BY d.rowid DESC`,
          +manage,
          user.id,
        ).map((d) => ({ ...d, name: displayName(d.name) }))
      : []
  const updates = query(
    db,
    `SELECT target,note,status,created FROM campus_updates WHERE target IN (
 SELECT id FROM campus_cases WHERE page=? AND (? OR author=?) UNION ALL
 SELECT id FROM campus_devices WHERE ?='helpdesk' AND (? OR borrower=?)) ORDER BY rowid DESC`,
    page,
    +manage,
    user.id,
    page,
    +manage,
    user.id,
  )
  if (!manage) cases.forEach((c) => delete c.contractorId)
  const data = { cases, devices, updates }
  if (!manage) return data
  if (page === 'facilities')
    return {
      ...data,
      contractors: query(db, 'SELECT * FROM campus_contractors ORDER BY name'),
      inspections: query(db, 'SELECT * FROM campus_inspections ORDER BY completed IS NOT NULL,due'),
    }
  return {
    ...data,
    inventory: query(
      db,
      'SELECT id,name,location,quantity FROM inventory WHERE archived=0 ORDER BY name',
    ).map((i) => ({ ...i, name: displayName(i.name) })),
    borrowers: [...people(db, 'student'), ...people(db, 'teacher')],
  }
}
function serviceEdit({ db, user, manage, page, now, today }, input) {
  const { action } = input
  const facilities = page === 'facilities'
  function open(name, location, details, priority) {
    const id = key(db, 'XTK')
    run(
      db,
      `INSERT INTO campus_cases(id,page,author,name,location,details,priority,created) VALUES(?,?,?,?,?,?,?,?)`,
      id,
      page,
      user.id,
      field(name, 'Summary', true),
      field(location, 'Location', true),
      field(details, 'Details', true, 450),
      choice(priority, ['Routine', 'Urgent']),
      now,
    )
    return id
  }
  if (action === 'report') return open(input.name, input.location, input.details, input.priority)
  permit(manage)
  if (action === 'update') {
    const row = find(db, 'campus_cases', input.id)
    permit(row.page === page)
    sameVersion(row, input)
    const status = choice(input.status, ['Open', 'In progress', 'Resolved'])
    const contractorId = facilities ? field(input.contractorId, 'Contractor') || null : null
    if (contractorId && contractorId !== row.contractorId)
      check(find(db, 'campus_contractors', contractorId).active, 'This contractor is inactive.')
    run(
      db,
      'UPDATE campus_cases SET status=?,contractorId=?,revision=revision+1 WHERE id=?',
      status,
      contractorId,
      row.id,
    )
    history(db, row.id, status, input.note, now, user.id)
    return
  }
  if (facilities) {
    if (action === 'contractor') {
      run(
        db,
        'INSERT INTO campus_contractors(id,name,trade,contact) VALUES(?,?,?,?)',
        key(db, 'XCT'),
        field(input.name, 'Contractor', true),
        field(input.trade, 'Trade', true),
        field(input.contact, 'Contact', true),
      )
      return
    }
    if (action === 'availability') {
      const row = find(db, 'campus_contractors', input.id)
      if (row.active)
        check(
          !one(db, "SELECT 1 FROM campus_cases WHERE contractorId=? AND status!='Resolved'", row.id),
          'Reassign or resolve open work first.',
        )
      check(row.active === input.active, 'Availability has changed.')
      run(db, 'UPDATE campus_contractors SET active=1-active WHERE id=?', row.id)
      return
    }
    if (action === 'inspection') {
      run(
        db,
        'INSERT INTO campus_inspections(id,location,name,due) VALUES(?,?,?,?)',
        key(db, 'XIN'),
        field(input.location, 'Location', true),
        field(input.name, 'Inspection', true),
        schoolDate(input.due),
      )
      return
    }
    if (action === 'inspect') {
      const row = find(db, 'campus_inspections', input.id)
      check(!row.completed, 'Inspection already recorded.')
      const status = choice(input.status, ['Passed', 'Repair needed'])
      const report = field(input.report, 'Findings', true, 450)
      const ticket = status === 'Passed' ? null : open(row.name, row.location, report, 'Urgent')
      run(
        db,
        'UPDATE campus_inspections SET report=?,completed=?,status=?,caseId=? WHERE id=?',
        report,
        now,
        status,
        ticket,
        row.id,
      )
      return
    }
  } else {
    const move = (itemId, direction, id) =>
      stock(db, 'POST', 'stock', null, {
        direction,
        itemId,
        date: today,
        quantity: 1,
        note: 'Device assignment · ' + id,
      })
    if (action === 'issue') {
      const borrower = field(input.borrower, 'Borrower', true)
      check(
        one(
          db,
          "SELECT 1 FROM users WHERE id=? AND role IN ('teacher','student') AND id NOT IN (SELECT studentId FROM inactive_students)",
          borrower,
        ),
        'Choose an active student or teacher.',
        400,
      )
      const itemId = field(input.itemId, 'Inventory item', true)
      const tag = field(input.tag, 'Asset tag', true, 60)
      const due = schoolDate(input.due)
      check(due >= today, 'Choose a return date today or later.', 400)
      check(
        !one(db, 'SELECT 1 FROM campus_devices WHERE tag=? AND returned IS NULL', tag),
        'This device is already checked out.',
      )
      const id = key(db, 'XDV')
      move(itemId, 'out', id)
      run(
        db,
        'INSERT INTO campus_devices(id,itemId,tag,borrower,issued,due) VALUES(?,?,?,?,?,?)',
        id,
        itemId,
        tag,
        borrower,
        now,
        due,
      )
      return
    }
    if (action === 'device') {
      const row = find(db, 'campus_devices', input.id)
      sameVersion(row, input)
      check(!row.returned, 'Device already returned.')
      const status = choice(input.status, row.status === 'Repair' ? ['Issued'] : ['Repair', 'Returned'])
      if (status === 'Returned') move(row.itemId, 'in', row.id)
      run(
        db,
        'UPDATE campus_devices SET status=?,returned=?,revision=revision+1 WHERE id=?',
        status,
        status === 'Returned' ? now : null,
        row.id,
      )
      history(db, row.id, status, input.note, now, user.id)
      return
    }
  }
  throw new RequestError('Choose a valid service action.')
}

// Sports and events have the same seat allocation rules. Roster and performance
// detail are private to the coordinator and each participant's family.
function participants(db, user, page, manage) {
  const members = manage ? people(db, 'student') : children(db, user)
  if (page === 'eventsplus') {
    if (manage) members.push(...people(db, 'teacher'), ...people(db, 'parent'))
    else if (['teacher', 'parent'].includes(user.role))
      members.unshift(one(db, 'SELECT id,name FROM users WHERE id=?', user.id))
  }
  return members
}
function programRead({ db, user, page, manage }) {
  const programs = query(
    db,
    `SELECT p.*,(SELECT count(*) FROM campus_registrations r WHERE r.programId=p.id AND status!='Withdrawn') occupied
 FROM campus_programs p WHERE p.page=? ORDER BY p.status='Closed',p.date,p.time`,
    page,
  )
  if (!manage) programs.forEach((row) => delete row.budget)
  const members = participants(db, user, page, manage)
  const registrations = query(
    db,
    `SELECT r.*,u.name FROM campus_registrations r JOIN campus_programs p ON p.id=r.programId
 JOIN users u ON u.id=r.personId WHERE p.page=? AND (? OR r.personId=? OR r.personId IN (SELECT studentId FROM parent_students WHERE parentId=?))
 ORDER BY r.rowid DESC`,
    page,
    +manage,
    user.id,
    user.role === 'parent' ? user.id : '',
  )
  const results =
    page === 'sports'
      ? query(
          db,
          `SELECT s.* FROM campus_results s JOIN campus_registrations r ON r.id=s.registrationId
 WHERE ? OR r.personId=? OR r.personId IN (SELECT studentId FROM parent_students WHERE parentId=?) ORDER BY s.date DESC,s.rowid DESC`,
          +manage,
          user.id,
          user.role === 'parent' ? user.id : '',
        )
      : []
  const costs =
    page === 'eventsplus' && manage ? query(db, 'SELECT * FROM campus_costs ORDER BY rowid DESC') : []
  return { programs, members, registrations, results, costs }
}
function programEdit({ db, user, page, manage, now, today }, input) {
  const { action } = input
  const sports = page === 'sports'
  if (action === 'create') {
    permit(manage)
    const type = sports ? choice(input.type, ['Team', 'Tournament']) : 'Event'
    const budget = sports || input.budget === 0 ? 0 : amount(input.budget)
    const date = schoolDate(input.date)
    check(date >= today, 'Choose today or a future date.', 400)
    run(
      db,
      `INSERT INTO campus_programs(id,page,type,name,location,details,date,time,capacity,budget) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      key(db, 'XPG'),
      page,
      type,
      field(input.name, 'Title', true),
      field(input.location, 'Location', true),
      field(input.details, 'Details', true, 450),
      date,
      time(input.time),
      integer(input.capacity),
      budget,
    )
    return
  }
  const program = find(db, 'campus_programs', input.programId)
  permit(program.page === page)
  if (action === 'register') {
    const personId = field(input.personId, 'Participant', true)
    permit(participants(db, user, page, manage).some((m) => m.id === personId))
    check(
      program.status === 'Open' && (program.type === 'Team' || program.date >= today),
      'Registration is closed.',
    )
    const duty = sports ? '' : field(input.duty, 'Volunteer duty')
    check(
      !one(
        db,
        "SELECT 1 FROM campus_registrations WHERE programId=? AND personId=? AND status!='Withdrawn'",
        program.id,
        personId,
      ),
      'This participant is already registered.',
    )
    check(
      one(
        db,
        "SELECT count(*) n FROM campus_registrations WHERE programId=? AND status!='Withdrawn'",
        program.id,
      ).n < program.capacity,
      'No spaces left.',
    )
    run(
      db,
      'INSERT INTO campus_registrations(id,programId,personId,duty,created) VALUES(?,?,?,?,?)',
      key(db, 'XRG'),
      program.id,
      personId,
      duty,
      now,
    )
    return
  }
  if (action === 'withdraw' || action === 'attend' || action === 'result') {
    const reg = find(db, 'campus_registrations', input.id)
    permit(reg.programId === program.id)
    if (action === 'withdraw') {
      permit(manage || participants(db, user, page, false).some((m) => m.id === reg.personId))
      check(reg.status === 'Registered', 'Only an active registration can be withdrawn.')
      run(db, "UPDATE campus_registrations SET status='Withdrawn' WHERE id=?", reg.id)
      return
    }
    permit(manage)
    if (action === 'attend') {
      check(
        reg.status === 'Registered' && program.type !== 'Team' && program.date <= today,
        'Check in an active participant on the event day.',
      )
      run(db, "UPDATE campus_registrations SET status='Attended' WHERE id=?", reg.id)
      return
    }
    permit(sports)
    const date = schoolDate(input.date)
    check(
      reg.status !== 'Withdrawn' && date >= program.date && date <= today,
      'Select an active participant and a date from the start of the activity through today.',
    )
    run(
      db,
      'INSERT INTO campus_results VALUES(?,?,?,?,?)',
      key(db, 'XRS'),
      reg.id,
      date,
      field(input.name, 'Discipline', true),
      field(input.result, 'Performance', true, 250),
    )
    return
  }
  permit(manage)
  if (action === 'status') {
    const status = choice(input.status, ['Open', 'Closed'])
    check(status !== program.status, 'Registration status already changed.')
    run(db, 'UPDATE campus_programs SET status=? WHERE id=?', status, program.id)
    return
  }
  if (!sports && action === 'cost') {
    const value = amount(input.amountMinor)
    const spent = one(
      db,
      'SELECT coalesce(sum(amountMinor),0) total FROM campus_costs WHERE programId=?',
      program.id,
    ).total
    check(value + spent <= program.budget, 'This cost would exceed the event budget.')
    run(
      db,
      'INSERT INTO campus_costs VALUES(?,?,?,?,?)',
      key(db, 'XCO'),
      program.id,
      field(input.name, 'Expense', true),
      value,
      now,
    )
    return
  }
  if (!sports && action === 'budget') {
    const value = input.budget === 0 ? 0 : amount(input.budget)
    check(input.previous === program.budget, 'The event budget changed. Reload to try again.')
    check(
      value >=
        one(db, 'SELECT coalesce(sum(amountMinor),0) total FROM campus_costs WHERE programId=?', program.id)
          .total,
      'The budget must cover recorded expenses.',
    )
    run(db, 'UPDATE campus_programs SET budget=? WHERE id=?', value, program.id)
    return
  }
  throw new RequestError('Choose a valid activity action.')
}

function savePracticalHistory(db, id = null) {
  run(
    db,
    `INSERT INTO campus_practical_history(practicalId,experiment,details,room,equipment,quantity)
     SELECT p.id,e.name,e.details,g.room,g.name,e.quantity
     FROM campus_practicals p JOIN campus_experiments e ON e.id=p.experimentId
     JOIN campus_equipment g ON g.id=e.equipmentId
     WHERE p.status IN ('Completed','Cancelled') AND (? IS NULL OR p.id=?)`,
    id,
    id,
  )
}

// Database startup wraps the schema and this one-time upgrade in a transaction.
// Legacy room names were case-insensitive. Preserve the first spelling for each lab.
export function migrate(db) {
  if (one(db, "SELECT 1 FROM pragma_table_info('campus_equipment') WHERE name='labId'")) return
  db.exec(`
    ALTER TABLE campus_equipment ADD COLUMN labId TEXT REFERENCES campus_labs(id);
    ALTER TABLE campus_equipment ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE campus_experiments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE campus_practicals ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
  `)
  savePracticalHistory(db)
  for (const { room } of query(
    db,
    'SELECT room,min(rowid) first FROM campus_equipment GROUP BY room ORDER BY first',
  )) {
    const { id } = createLab(db, room)
    run(db, 'UPDATE campus_equipment SET labId=?,room=? WHERE room=?', id, room, room)
  }
}

function labClasses(db, user, manage) {
  if (manage) return query(db, 'SELECT id,name FROM classes ORDER BY name')
  if (user.role === 'student')
    return query(db, 'SELECT id,name FROM classes WHERE id=(SELECT classId FROM users WHERE id=?)', user.id)
  return query(
    db,
    `SELECT DISTINCT c.id,c.name FROM classes c JOIN subject_classes s ON c.id=s.classId
 JOIN teacher_subjects t ON t.subjectId=s.subjectId WHERE t.teacherId=? ORDER BY c.name`,
    user.id,
  )
}
function labRead({ db, user, manage }) {
  const classes = labClasses(db, user, manage)
  const student = user.role === 'student'
  const practicals = query(
    db,
    `SELECT p.*,u.name teacher,c.name classroom,coalesce(h.experiment,e.name) experiment,
 coalesce(h.details,e.details) details,coalesce(h.room,g.room) room,
 coalesce(h.equipment,g.name) equipment,coalesce(h.quantity,e.quantity) quantity
 FROM campus_practicals p JOIN users u ON u.id=p.teacherId JOIN classes c ON c.id=p.classId
 JOIN campus_experiments e ON e.id=p.experimentId JOIN campus_equipment g ON e.equipmentId=g.id
 LEFT JOIN campus_practical_history h ON h.practicalId=p.id
 WHERE ? OR (? AND p.teacherId=?) OR (p.classId=? AND p.status!='Requested')
 ORDER BY p.date DESC,p.start`,
    +manage,
    +(user.role === 'teacher'),
    user.id,
    student ? classes[0]?.id || '' : '',
  )
  const labs = student ? [] : query(db, 'SELECT * FROM campus_labs ORDER BY name')
  const equipment = student ? [] : query(db, 'SELECT * FROM campus_equipment ORDER BY room,name')
  const experiments = student
    ? []
    : query(
        db,
        'SELECT e.*,g.room,g.name equipment,g.status FROM campus_experiments e JOIN campus_equipment g ON g.id=e.equipmentId ORDER BY e.name',
      )
  return { classes, teachers: manage ? people(db, 'teacher') : [], labs, practicals, equipment, experiments }
}
function createLab(db, name) {
  const id = key(db, 'XLA')
  run(db, 'INSERT INTO campus_labs(id,name) VALUES(?,?)', id, name)
  return { id, name }
}
function labEdit({ db, user, manage, today }, input) {
  const { action } = input
  function editing(table) {
    if (input.id === undefined) return null
    permit(manage)
    const row = find(db, table, input.id)
    sameVersion(row, input)
    return row
  }
  function validate(row, booking = true) {
    const exp = find(db, 'campus_experiments', row.experimentId)
    const item = find(db, 'campus_equipment', exp.equipmentId)
    check(item.status === 'Available' && item.quantity >= exp.quantity, 'Required equipment is unavailable.')
    if (booking)
      check(row.date >= today && row.start < row.end, 'Choose an upcoming date and a valid time range.', 400)
    const overlap = one(
      db,
      `SELECT p.start,p.end FROM campus_practicals p JOIN campus_experiments e ON e.id=p.experimentId
       JOIN campus_equipment g ON g.id=e.equipmentId
       WHERE p.status='Scheduled' AND p.id<>? AND p.date=? AND p.start<? AND p.end>?
       AND (g.labId=? OR p.classId=? OR p.teacherId=?) ORDER BY p.start LIMIT 1`,
      row.id || '',
      row.date,
      row.end,
      row.start,
      item.labId,
      row.classId,
      row.teacherId,
    )
    if (overlap)
      throw new RequestError(
        `The lab, class or teacher is already booked on ${row.date} from ${overlap.start} to ${overlap.end}.`,
        409,
      )
  }
  // Recheck the resulting calendar inside this transaction. A conflicting move
  // rolls back the entire edit. Pending requests are checked again on approval.
  function revisePracticals(filter, id) {
    const rows = query(
      db,
      `SELECT p.* FROM campus_practicals p JOIN campus_experiments e ON e.id=p.experimentId
       JOIN campus_equipment g ON g.id=e.equipmentId
       WHERE p.status IN ('Requested','Scheduled') AND ${filter}=?`,
      id,
    )
    for (const row of rows) {
      if (row.status === 'Scheduled') validate(row, false)
      run(db, 'UPDATE campus_practicals SET revision=revision+1 WHERE id=?', row.id)
    }
  }
  if (action === 'schedule') {
    permit(manage || user.role === 'teacher')
    const current = editing('campus_practicals')
    if (current)
      check(['Requested', 'Scheduled'].includes(current.status), 'This practical is already closed.')
    const classId = field(input.classId, 'Class', true)
    const teacherId = manage ? field(input.teacherId, 'Teacher', true) : user.id
    permit(labClasses(db, user, manage).some((c) => c.id === classId))
    check(one(db, "SELECT 1 FROM users WHERE role='teacher' AND id=?", teacherId), 'Choose a teacher.', 400)
    const experimentId = field(input.experimentId, 'Experiment', true)
    const date = schoolDate(input.date)
    const start = time(input.start)
    const end = time(input.end)
    validate({ id: current?.id, experimentId, classId, teacherId, date, start, end })
    const values = [experimentId, classId, teacherId, date, start, end]
    if (current)
      run(
        db,
        `UPDATE campus_practicals SET experimentId=?,classId=?,teacherId=?,date=?,start=?,end=?,
         revision=revision+1 WHERE id=?`,
        ...values,
        current.id,
      )
    else
      run(
        db,
        'INSERT INTO campus_practicals(id,experimentId,classId,teacherId,date,start,end,status) VALUES(?,?,?,?,?,?,?,?)',
        key(db, 'XLB'),
        ...values,
        manage ? 'Scheduled' : 'Requested',
      )
    return
  }
  permit(manage)
  if (action === 'lab') {
    const current = editing('campus_labs')
    const name = field(input.name, 'Laboratory', true)
    check(
      !one(db, 'SELECT 1 FROM campus_labs WHERE name=? AND id<>?', name, current?.id || ''),
      'A laboratory with this name already exists.',
    )
    if (!current) {
      createLab(db, name)
      return
    }
    run(db, 'UPDATE campus_labs SET name=?,revision=revision+1 WHERE id=?', name, current.id)
    run(db, 'UPDATE campus_equipment SET room=?,revision=revision+1 WHERE labId=?', name, current.id)
    revisePracticals('g.labId', current.id)
    return
  }
  if (action === 'equipment') {
    const current = editing('campus_equipment')
    const name = field(input.name, 'Equipment', true)
    const quantity = integer(input.quantity)
    let lab
    if (input.labId !== undefined) lab = find(db, 'campus_labs', input.labId)
    else {
      // Older clients provide a room name when registering equipment.
      const room = field(input.room, 'Laboratory', true)
      lab = one(db, 'SELECT * FROM campus_labs WHERE name=?', room) || createLab(db, room)
    }
    check(
      !one(
        db,
        'SELECT 1 FROM campus_equipment WHERE labId=? AND name=? AND id<>?',
        lab.id,
        name,
        current?.id || '',
      ),
      'This equipment is already listed in this laboratory.',
    )
    if (!current) {
      run(
        db,
        'INSERT INTO campus_equipment(id,labId,room,name,quantity) VALUES (?,?,?,?,?)',
        key(db, 'XEQ'),
        lab.id,
        lab.name,
        name,
        quantity,
      )
      return
    }
    const required = one(
      db,
      'SELECT coalesce(max(quantity),0) units FROM campus_experiments WHERE equipmentId=?',
      current.id,
    ).units
    check(quantity >= required, `An experiment requires ${required} units. Update the experiment first.`)
    run(
      db,
      'UPDATE campus_equipment SET labId=?,room=?,name=?,quantity=?,revision=revision+1 WHERE id=?',
      lab.id,
      lab.name,
      name,
      quantity,
      current.id,
    )
    revisePracticals('g.id', current.id)
    return
  }
  if (action === 'condition') {
    const item = find(db, 'campus_equipment', input.id)
    if (input.revision !== undefined) sameVersion(item, input)
    const status = choice(input.status, ['Available', 'Maintenance'])
    if (status === 'Maintenance')
      check(
        !one(
          db,
          `SELECT 1 FROM campus_practicals p JOIN campus_experiments e ON e.id=p.experimentId
   WHERE e.equipmentId=? AND p.status='Scheduled'`,
          item.id,
        ),
        'Cancel or complete the scheduled practicals first.',
      )
    run(db, 'UPDATE campus_equipment SET status=?,revision=revision+1 WHERE id=?', status, item.id)
    revisePracticals('g.id', item.id)
    return
  }
  if (action === 'experiment') {
    const current = editing('campus_experiments')
    const item = find(db, 'campus_equipment', input.equipmentId)
    const values = [
      field(input.name, 'Experiment', true),
      field(input.details, 'Instructions', true, 450),
      item.id,
      integer(input.quantity, 1, item.quantity),
    ]
    if (!current) {
      run(
        db,
        'INSERT INTO campus_experiments(id,name,details,equipmentId,quantity) VALUES (?,?,?,?,?)',
        key(db, 'XEX'),
        ...values,
      )
      return
    }
    run(
      db,
      'UPDATE campus_experiments SET name=?,details=?,equipmentId=?,quantity=?,revision=revision+1 WHERE id=?',
      ...values,
      current.id,
    )
    revisePracticals('e.id', current.id)
    return
  }
  if (action === 'practical') {
    const row = find(db, 'campus_practicals', input.id)
    if (input.revision !== undefined) sameVersion(row, input)
    check(['Requested', 'Scheduled'].includes(row.status), 'This practical is already closed.')
    const status = choice(
      input.status,
      row.status === 'Requested' ? ['Scheduled', 'Cancelled'] : ['Completed', 'Cancelled'],
    )
    if (status === 'Scheduled') validate(row)
    if (status === 'Completed') check(row.date <= today, 'This practical has not started yet.')
    run(
      db,
      'UPDATE campus_practicals SET status=?,report=?,revision=revision+1 WHERE id=?',
      status,
      field(input.report, 'Class note', status === 'Completed', 450),
      row.id,
    )
    if (status !== 'Scheduled') savePracticalHistory(db, row.id)
    return
  }
  throw new RequestError('Choose a valid laboratory action.')
}

function propertyRead({ db, user, manage }) {
  const items = query(
    db,
    `SELECT p.*,u.name reporter FROM campus_property p JOIN users u ON u.id=p.author
 WHERE ? OR p.author=? OR p.status='Published' OR p.id IN(SELECT propertyId FROM campus_claims WHERE author=?) ORDER BY p.rowid DESC`,
    +manage,
    user.id,
    user.id,
  )
  for (const item of items)
    if (!manage && item.author !== user.id) {
      delete item.author
      delete item.reporter
      delete item.details
    }
  const claims = query(
    db,
    `SELECT c.*,u.name FROM campus_claims c JOIN users u ON u.id=c.author WHERE ? OR c.author=? ORDER BY c.rowid DESC`,
    +manage,
    user.id,
  )
  return { items, claims }
}
function propertyEdit({ db, user, manage, today }, input) {
  const { action } = input
  if (action === 'report') {
    const date = schoolDate(input.date)
    check(date <= today, 'Choose today or an earlier date.', 400)
    run(
      db,
      'INSERT INTO campus_property VALUES(?,?,?,?,?,?,?,?)',
      key(db, 'XLF'),
      user.id,
      field(input.name, 'Item', true),
      choice(input.type, ['Lost', 'Found']),
      field(input.location, 'Location', true),
      date,
      manage ? 'Published' : 'Review',
      field(input.details, 'Private details', true, 450),
    )
    return
  }
  const item = find(db, 'campus_property', input.id)
  if (action === 'claim') {
    permit(!manage && item.author !== user.id && item.status === 'Published')
    check(
      !one(db, 'SELECT 1 FROM campus_claims WHERE propertyId=? AND author=?', item.id, user.id),
      'You have already responded to this listing.',
    )
    run(
      db,
      'INSERT INTO campus_claims(id,propertyId,author,note) VALUES(?,?,?,?)',
      key(db, 'XCL'),
      item.id,
      user.id,
      field(input.note, 'Private message', true, 450),
    )
    return
  }
  permit(manage)
  if (action === 'publish' || action === 'decline') {
    check(item.status === 'Review', 'This report was already reviewed.')
    run(
      db,
      'UPDATE campus_property SET status=? WHERE id=?',
      action === 'publish' ? 'Published' : 'Declined',
      item.id,
    )
    return
  }
  check(item.status === 'Published', 'This listing is closed.')
  if (action === 'return' || action === 'reject') {
    const claim = find(db, 'campus_claims', input.claimId)
    check(
      claim.propertyId === item.id && claim.status === 'Pending',
      'Choose a pending response for this item.',
    )
    run(
      db,
      'UPDATE campus_claims SET status=? WHERE id=?',
      action === 'return' ? 'Returned' : 'Declined',
      claim.id,
    )
    if (action === 'reject') return
  } else choice(action, ['close'])
  run(
    db,
    'UPDATE campus_property SET status=? WHERE id=?',
    action === 'return' ? 'Returned' : 'Closed',
    item.id,
  )
  run(db, "UPDATE campus_claims SET status='Closed' WHERE propertyId=? AND status='Pending'", item.id)
}

// Managers see pickup names and paid amounts, never wallet balances, limits or
// payment history outside the canteen. A zero limit explicitly blocks spending.
function wallet(db, studentId, today) {
  const balance = one(
    db,
    'SELECT coalesce(sum(amountMinor),0) n FROM wallet_entries WHERE studentId=?',
    studentId,
  ).n
  const latest =
    one(db, 'SELECT id FROM wallet_entries WHERE studentId=? ORDER BY rowid DESC LIMIT 1', studentId)?.id ||
    null
  const spent = one(
    db,
    "SELECT coalesce(sum(total),0) n FROM campus_orders WHERE studentId=? AND created>=? AND status!='Refunded'",
    studentId,
    today,
  ).n
  const limit = one(db, 'SELECT limitMinor,revision FROM campus_limits WHERE studentId=?', studentId)
  return { balance, latest, spent, ...(limit || { limitMinor: null, revision: 0 }) }
}
function canteenRead({ db, user, manage, today }) {
  const menu = query(
    db,
    'SELECT * FROM campus_menu WHERE ? OR (active=1 AND date>=?) ORDER BY date,name',
    +manage,
    today,
  )
  const accounts = manage ? [] : children(db, user).map((c) => ({ ...c, ...wallet(db, c.id, today) }))
  const orders = query(
    db,
    `SELECT o.id,o.studentId,o.quantity,o.total,o.created,o.status,m.date,m.name,u.name AS student FROM campus_orders o
 JOIN users u ON u.id=o.studentId JOIN campus_menu m ON m.id=o.menuId WHERE ? OR o.studentId=? OR
 o.studentId IN (SELECT studentId FROM parent_students WHERE parentId=?) ORDER BY o.rowid DESC`,
    +manage,
    user.id,
    user.role === 'parent' ? user.id : '',
  )
  return { menu, accounts, orders }
}
function canteenEdit({ db, user, manage, today, now }, input) {
  const { action } = input
  const post = (studentId, kind, delta, orderId) => {
    const id = nextId(db, 'wallet')
    // A meal has no fee receipt. The stored debit/refund pair is unique per order.
    const ref = 'Canteen · ' + orderId + ' · ' + id
    check(
      !one(
        db,
        'SELECT 1 FROM wallet_entries WHERE studentId=? AND reference=? AND paymentId IS NULL',
        studentId,
        ref,
      ),
      'The wallet reference is already in use.',
    )
    run(
      db,
      'INSERT INTO wallet_entries(id,studentId,kind,amountMinor,reference,created,actorId) VALUES (?,?,?,?,?,?,?)',
      id,
      studentId,
      kind,
      delta,
      ref,
      now,
      user.id,
    )
    return id
  }
  const linked = (id) => children(db, user).some((c) => c.id === id)
  if (action === 'limit') {
    permit(user.role === 'parent' && linked(input.studentId))
    sameVersion(wallet(db, input.studentId, today), input)
    const limit =
      input.limitMinor === null || input.limitMinor === 0 ? input.limitMinor : amount(input.limitMinor)
    run(
      db,
      `INSERT INTO campus_limits VALUES(?,?,1) ON CONFLICT(studentId) DO UPDATE SET limitMinor=excluded.limitMinor,revision=revision+1`,
      input.studentId,
      limit,
    )
    return
  }
  if (action === 'order') {
    const { studentId } = input
    permit(!manage && linked(studentId))
    const menu = find(db, 'campus_menu', input.menuId)
    const quantity = integer(input.quantity, 1, 20)
    check(
      menu.active && menu.date >= today && quantity <= menu.stock,
      'The selected meal or quantity is unavailable.',
    )
    const total = amount(menu.price * quantity)
    check(
      input.confirmed === true && input.total === total,
      'Check the total and confirm the wallet payment.',
      400,
    )
    const account = wallet(db, studentId, today)
    check(
      account.latest === input.latest && account.revision === input.revision,
      'This wallet or spending limit changed. Reload and review the order.',
    )
    check(account.balance >= total, 'Insufficient wallet balance.')
    check(
      account.limitMinor === null || account.spent + total <= account.limitMinor,
      'This order exceeds the daily spending limit.',
    )
    const id = key(db, 'XOR')
    const debit = post(studentId, 'payment', -total, id)
    run(db, 'UPDATE campus_menu SET stock=stock-?,revision=revision+1 WHERE id=?', quantity, menu.id)
    run(
      db,
      'INSERT INTO campus_orders(id,menuId,studentId,quantity,total,created,debit) VALUES (?,?,?,?,?,?,?)',
      id,
      menu.id,
      studentId,
      quantity,
      total,
      now,
      debit,
    )
    return
  }
  if (action === 'refund' || action === 'serve') {
    const order = find(db, 'campus_orders', input.id)
    permit(manage || (action === 'refund' && linked(order.studentId)))
    check(order.status === 'Paid', 'This order was already completed or refunded.')
    const menu = find(db, 'campus_menu', order.menuId)
    if (action === 'serve') {
      check(menu.date <= today, 'This meal is scheduled for a later day.')
      run(db, "UPDATE campus_orders SET status='Served' WHERE id=?", order.id)
    } else {
      check(
        wallet(db, order.studentId, today).balance + reservedCredit(db, order.studentId) + order.total <=
          maxAmount,
        'Refund would exceed the wallet limit.',
      )
      const refund = post(order.studentId, 'reversal', order.total, order.id)
      run(db, "UPDATE campus_orders SET status='Refunded',refund=? WHERE id=?", refund, order.id)
      run(
        db,
        'UPDATE campus_menu SET stock=stock+?,revision=revision+1 WHERE id=?',
        order.quantity,
        order.menuId,
      )
    }
    return
  }
  permit(manage)
  if (action === 'menu') {
    const name = field(input.name, 'Meal', true)
    const date = schoolDate(input.date)
    check(date >= today, 'Choose today or a future date.', 400)
    check(
      !one(db, 'SELECT 1 FROM campus_menu WHERE date=? AND name=?', date, name),
      'This meal already appears on that date.',
    )
    run(
      db,
      'INSERT INTO campus_menu(id,name,date,allergens,price,stock) VALUES (?,?,?,?,?,?)',
      key(db, 'XMN'),
      name,
      date,
      field(input.allergens, 'Ingredients and allergens', true, 450),
      amount(input.price),
      integer(input.stock, 0),
    )
    return
  }
  if (action === 'stock') {
    const menu = find(db, 'campus_menu', input.id)
    sameVersion(menu, input)
    run(
      db,
      'UPDATE campus_menu SET stock=?,active=?,revision=revision+1 WHERE id=?',
      integer(input.stock, 0),
      choice(input.active, [0, 1]),
      menu.id,
    )
    return
  }
  throw new RequestError('Choose a valid canteen action.')
}

const adapters = {
  helpdesk: [serviceRead, serviceEdit],
  facilities: [serviceRead, serviceEdit],
  sports: [programRead, programEdit],
  eventsplus: [programRead, programEdit],
  labs: [labRead, labEdit],
  lostfound: [propertyRead, propertyEdit],
  canteen: [canteenRead, canteenEdit],
}
export function read(db, user, ctx) {
  const out = {}
  for (const [page, [reader]] of Object.entries(adapters)) {
    const context = area(db, user, ctx, page)
    if (context) {
      const { manage, today } = context
      const currency = ['eventsplus', 'canteen'].includes(page)
        ? one(db, 'SELECT currency FROM online_settings WHERE id=1')?.currency || ''
        : ''
      out[page] = { manage, today, currency, ...reader(context) }
    }
  }
  return out
}
export async function edit(db, user, input, ctx) {
  const context = area(db, user, ctx, input.page)
  permit(context)
  return transaction(db, () => adapters[input.page][1](context, input))
}
