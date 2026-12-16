import { schoolDate } from './academics.mjs'
import { dates, match, select, today } from './assistant-fields.mjs'
import { field, RequestError } from './validation.mjs'

const title = (row) => row.name + ' · ' + row.id
const choices = (rows) => rows.map((row) => ({ id: row.id, name: title(row) }))
const text = (name, label, value, optional = false, maxLength = 120) => ({
  name,
  label,
  type: 'text',
  value,
  maxLength,
  ...(optional ? { optional } : {}),
})

function review(fields, values, build) {
  if (Object.keys(values).some((key) => !fields.some((f) => f.name === key)))
    return { fields, hint: 'Choose a record and use the fields shown here.' }
  const missing = fields.find((f) => !f.optional && !f.value)
  if (missing) return { fields, hint: missing.label + ' is required.' }
  try {
    return { fields, change: build() }
  } catch (error) {
    if (!(error instanceof RequestError)) throw error
    return { fields, hint: error.message }
  }
}

// Send partial patches where possible. The confirmation shows the old and new
// values, and the guard also binds unchanged details to this review.
function differences(current, next, labels, display = {}) {
  const rows = []
  const data = {}
  for (const [key, value] of Object.entries(next)) {
    const before = current?.[key] ?? ''
    if (current && before === value) continue
    data[key] = value
    const format = display[key] ?? ((v) => String(v || 'Not set'))
    if (current || value) rows.push([labels[key], (current ? format(before) + ' → ' : '') + format(value)])
  }
  if (!rows.length) throw new RequestError('Change at least one field to review an update.')
  return { data, rows }
}

const types = [
  { id: 'students', name: 'Student' },
  { id: 'classes', name: 'Class' },
  { id: 'subjects', name: 'Subject' },
  { id: 'teachers', name: 'Teacher' },
  { id: 'parents', name: 'Parent' },
]

function recordType(question) {
  if (/\b(?:students?|pupil|enroll?)\b|\bSTU-\d+/i.test(question)) return 'students'
  if (/\bteachers?\b|\bTCH-\d+/i.test(question)) return 'teachers'
  if (/\bparents?\b|\bPAR-\d+/i.test(question)) return 'parents'
  if (/\b(?:subjects?|code)\b|\bSUB-\d+/i.test(question)) return 'subjects'
  if (/\b(?:move|transfer)\b|['’]s class\b|\bclass (?:for|of)\b/i.test(question)) return 'students'
  if (/\b(?:class(?:es)?|room)\b|\bCLS-\d+/i.test(question)) return 'classes'
}

function records({ db, values, question }) {
  if (/\b(?:e-?mail|password|credentials?|sign[ -]?in)\b/i.test(question))
    return { fields: [], hint: 'Open the account directly to edit sign-in details.' }
  if (
    /\bteacher\b/i.test(question) &&
    /\bclass\b/i.test(question) &&
    /\b(?:assign|move|link)\b/i.test(question)
  )
    return {
      fields: [],
      hint: 'Teachers can only be assigned to subjects. Open Teachers to manage assignments.',
    }
  const [target, replacement] = question.split(/\s+(?:to|as|into|=)\s+|:\s*/i, 2)
  const type = select('collection', 'Record type', types, values.collection ?? recordType(target), true)
  const fields = [type]
  const kind = types.find((item) => item.id === type.value)?.name
  if (!kind) return { fields, hint: 'Choose the type of record to edit.' }
  const all =
    type.value === 'classes'
      ? db.prepare('SELECT id,name,room FROM classes ORDER BY name').all()
      : type.value === 'subjects'
        ? db.prepare('SELECT id,name,code FROM subjects ORDER BY name').all()
        : db
            .prepare('SELECT id,name,classId FROM users WHERE role=? ORDER BY name,id')
            .all(kind.toLowerCase())
  if (!all.length) return { fields, hint: 'There are no ' + type.value + ' to edit.' }
  const matched = match(target, all)
  const identity = select('recordId', kind, choices(all), values.recordId ?? matched?.id, true)
  fields.push(identity)
  const record = all.find((row) => row.id === identity.value)
  if (!record) return { fields, hint: 'Choose the ' + kind.toLowerCase() + ' to update.' }

  const proposed = record === matched ? replacement?.trim().replace(/^["“]|["”]$/g, '') : undefined
  const newName = /\b(?:rename|name)\b/i.test(target) ? proposed : undefined
  const name = values.name ?? newName ?? record.name
  fields.push(text('name', kind + ' name', name))
  let extra, classes
  if (type.value === 'students') {
    classes = db.prepare('SELECT id,name FROM classes ORDER BY name').all()
    const destination =
      proposed && !newName && /\b(?:class|move|transfer|enroll?|assign|grade)\b/i.test(question)
        ? match(proposed, classes)
        : null
    extra = select(
      'classId',
      'Class',
      [{ id: 'none', name: 'No class' }, ...choices(classes)],
      values.classId ?? destination?.id ?? record.classId ?? 'none',
    )
  } else if (type.value === 'classes') {
    extra = text(
      'room',
      'Room',
      values.room ?? (!newName && /\broom\b/i.test(target) ? proposed : undefined) ?? record.room,
      true,
    )
  } else if (type.value === 'subjects') {
    extra = text(
      'code',
      'Subject code',
      values.code ?? (!newName && /\bcode\b/i.test(target) ? proposed : undefined) ?? record.code ?? '',
      true,
    )
  }
  if (extra) fields.push(extra)
  return review(fields, values, () => {
    const next = { name: field(name, 'Name', true) }
    if (extra)
      next[extra.name] =
        extra.name === 'classId' && extra.value === 'none' ? '' : field(extra.value, extra.label)
    if (
      next.classId &&
      next.classId !== record.classId &&
      db.prepare('SELECT 1 FROM inactive_students WHERE studentId=?').get(record.id)
    )
      throw new RequestError('Use Transfers & withdrawals to re-enroll this student first.')
    if (
      ['classes', 'subjects'].includes(type.value) &&
      db.prepare('SELECT 1 FROM ' + type.value + ' WHERE name=? AND id<>?').get(next.name, record.id)
    )
      throw new RequestError('This ' + kind.toLowerCase() + ' name is already in use.')
    if (next.code && db.prepare('SELECT 1 FROM subjects WHERE code=? AND id<>?').get(next.code, record.id))
      throw new RequestError('This subject code is already in use.')
    const { data, rows } = differences(
      record,
      next,
      { name: 'Name', classId: 'Class', room: 'Room', code: 'Subject code' },
      { classId: (id) => (id ? title(classes.find((c) => c.id === id)) : 'No class') },
    )
    return {
      path: type.value + '/' + record.id,
      method: 'PATCH',
      data,
      rows: [[kind, title(record)], ...rows],
      guard: record,
      ...(Object.hasOwn(data, 'classId')
        ? { warning: 'Changing the class also changes which class materials this student can see.' }
        : {}),
      success: kind + ' updated',
    }
  })
}

function chooseEntry(fields, values, question, key, label, entries, option) {
  const create = /\b(?:add|create|new|schedule)\b/i.test(question)
  const edit =
    /\b(?:edit|update|change|rename|reschedule|move|reopen|mark|complete|finish|modify|correct|(?:PLN|ECT)-\d+)\b/i.test(
      question,
    )
  const matched = match(question, entries)
  const initial = create && !edit ? 'new' : (matched?.id ?? (edit ? '' : 'new'))
  const choice = select(
    key,
    label,
    [
      { id: 'new', name: 'Add a new ' + label.toLowerCase() },
      ...entries.map((row) => ({
        id: row.id,
        name: option(row) + ' · ' + row.id,
      })),
    ],
    values[key] ?? initial,
    true,
  )
  fields.push(choice)
  return {
    selected: choice.value,
    current: entries.find((row) => row.id === choice.value),
    command: choice.value === initial ? question : '',
  }
}

function studyDefaults(question, current, now) {
  const days = dates(question, now)
  const date = days.length > 1 ? '' : (days[0] ?? current?.date ?? today(now))
  const clock = question.match(/\b(\d{1,2})(?::(\d{2})\s*(am|pm)?|\s*(am|pm))\b/i)
  let time = current?.time ?? ''
  if (clock) {
    const suffix = (clock[3] || clock[4])?.toLowerCase()
    const hour = Number(clock[1])
    const hours = suffix && hour >= 1 && hour <= 12 ? (hour % 12) + (suffix === 'pm' ? 12 : 0) : hour
    time = String(hours).padStart(2, '0') + ':' + (clock[2] || '00')
  }
  const hours = question.match(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/i)
  const minutes = question.match(/\b(\d+(?:\.\d+)?)\s*(?:minutes?|mins?)\b/i)
  const duration =
    hours || minutes ? 60 * Number(hours?.[1] || 0) + Number(minutes?.[1] || 0) : (current?.duration ?? 30)
  const quoted = question.match(/["“]([^"”]+)["”]/)?.[1]
  const renamed = current && question.match(/\brename\b.*\bto\s+(.+)$/i)?.[1].replace(/^["“]|["”]$/g, '')
  const added = question.match(/\badd\s+(.+?)\s+to (?:my |the )?study (?:plan|planner)\b/i)?.[1]
  const topic = question.match(
    /\b(?:study(?:\s+(?:task|session|planner|plan))?|task)\b\s*[:,-]?\s*(?:(?:called|named|for|to)\s+)?(.*)/i,
  )?.[1]
  const name =
    renamed ??
    current?.name ??
    quoted ??
    added ??
    topic
      ?.split(
        /\b(?:today|tomorrow|yesterday|\d{4}-\d\d-\d\d|at\b|on\b|(?:for\s+)?\d+(?:\.\d+)?\s*(?:min|hour|hr))/i,
      )[0]
      .trim()
      .replace(/[,.-]$/, '') ??
    ''
  return { name, date, time, duration: String(duration) }
}

function studyPlan({ db, user, values, question, now }) {
  const entries = db
    .prepare(
      'SELECT id,name,date,time,subject,duration,notes,done FROM study_plans WHERE studentId=? ORDER BY done,date,time,id',
    )
    .all(user.id)
  const fields = []
  const { selected, current, command } = chooseEntry(
    fields,
    values,
    question,
    'taskId',
    'Study task',
    entries,
    (task) => [task.name, task.date, task.time].filter(Boolean).join(' · '),
  )
  if (!selected) return { fields, hint: 'Choose a study task to edit or add a new one.' }
  const defaults = studyDefaults(command, current, now)
  const name = values.name ?? defaults.name
  const subject = values.subject ?? current?.subject ?? ''
  const date = values.date ?? defaults.date
  const time = values.time ?? defaults.time
  const duration = values.duration ?? defaults.duration
  const notes = values.notes ?? current?.notes ?? ''
  fields.push(
    text('name', 'Task title', name),
    text('subject', 'Subject', subject, true),
    { name: 'date', label: 'Date', type: 'date', value: date },
    { ...text('time', 'Time', time, true, 5), placeholder: 'HH:MM' },
    { name: 'duration', label: 'Study minutes', type: 'number', value: duration },
    { name: 'notes', label: 'Notes', type: 'textarea', value: notes, optional: true, maxLength: 2000 },
  )
  let status
  if (current) {
    const done = /\breopen\b/i.test(command)
      ? false
      : /\b(?:mark\b.*\b(?:complete|completed|done)|complete|finish)\b/i.test(command) || current.done
    status = select(
      'status',
      'Status',
      [
        { id: 'open', name: 'Planned' },
        { id: 'done', name: 'Completed' },
      ],
      values.status ?? (done ? 'done' : 'open'),
    )
    fields.push(status)
  }
  return review(fields, values, () => {
    if (!/^\d+$/.test(duration) || Number(duration) < 1 || Number(duration) > 1440)
      throw new RequestError('Enter a whole number from 1 to 1440 for study minutes.')
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      throw new RequestError('Use 24-hour time in HH:MM format.')
    const body = {
      name: field(name, 'Task title', true),
      subject: field(subject, 'Subject'),
      date: schoolDate(date),
      time,
      duration: Number(duration),
      notes: notes.trim().replace(/\r\n?/g, '\n'),
    }
    field(body.notes.replaceAll('\n', ' '), 'Notes', false, 2000)
    if (current) body.done = status.value === 'done'
    const { data, rows } = differences(
      current && { ...current, done: Boolean(current.done) },
      body,
      {
        name: 'Task title',
        subject: 'Subject',
        date: 'Date',
        time: 'Time',
        duration: 'Study minutes',
        notes: 'Notes',
        done: 'Status',
      },
      { done: (value) => (value ? 'Completed' : 'Planned') },
    )
    if ('done' in data && rows.length > 1)
      throw new RequestError('Save the task details and completion status separately.')
    return current
      ? {
          path: 'studyplans/' + current.id,
          method: 'PATCH',
          data,
          guard: current,
          rows: [['Study task', title(current)], ...rows],
          success: 'Study task updated',
        }
      : {
          path: 'studyplans',
          method: 'POST',
          data,
          rows,
          success: 'Study task added',
        }
  })
}

function contact({ db, user, values, question, studentId, now }) {
  const fields = []
  const admin = user.role === 'admin'
  let parentId = user.id
  if (admin) {
    const children = db
      .prepare(
        `
      SELECT id,name FROM users u WHERE role='student'
      AND EXISTS (SELECT 1 FROM parent_students WHERE studentId=u.id) ORDER BY name,id
    `,
      )
      .all()
    if (!children.length) return { fields, hint: 'Link a student to a parent before adding a contact.' }
    const child = select(
      'studentId',
      'Student',
      choices(children),
      values.studentId ?? match(question, children)?.id,
      true,
    )
    fields.push(child)
    studentId = child.value
    if (!studentId) return { fields, hint: 'Choose a student with a linked parent.' }
    const parents = db
      .prepare(
        `
      SELECT id,name FROM users JOIN parent_students ON id=parentId
      WHERE role='parent' AND studentId=? ORDER BY name,id
    `,
      )
      .all(studentId)
    const parent = select(
      'parentId',
      'Linked parent',
      choices(parents),
      values.parentId ??
        (parents.length === 1 && !/\bPAR-\d+/i.test(question) ? parents[0].id : match(question, parents)?.id),
      true,
    )
    fields.push(parent)
    parentId = parent.value
    if (!parentId) return { fields, hint: 'Choose the parent who manages this contact.' }
  }
  const family = db
    .prepare(
      `
    SELECT s.name student,p.name parent FROM parent_students ps
    JOIN users s ON s.id=ps.studentId AND s.role='student'
    JOIN users p ON p.id=ps.parentId AND p.role='parent'
    WHERE ps.studentId=? AND ps.parentId=?
  `,
    )
    .get(studentId || '', parentId)
  if (!family) throw new RequestError('Select a linked child first.', 403)
  const entries = db
    .prepare(
      `
    SELECT id,name,relationship,phone,status,untilDate,revision FROM family_contacts
    WHERE parentId=? AND studentId=? AND status<>'Removed' ORDER BY name,id
  `,
    )
    .all(parentId, studentId)
  const { selected, current, command } = chooseEntry(
    fields,
    values,
    question,
    'contactId',
    'Emergency contact',
    entries,
    (entry) => entry.name + ' · ' + entry.relationship,
  )
  if (!selected) return { fields, hint: 'Choose an emergency contact for ' + family.student + '.' }
  const phoneNumber = command
    .replace(/\b(?:\d{4}-\d\d-\d\d|(?:ECT|STU|PAR)-\d+)\b/gi, '')
    .match(/(?:\+|\()?\d[() \d-]{5,}\d/)?.[0]
  const added = command.match(/\bcontact\b\s*(?:(?:named|called)\s+|:\s*)?([^,]+)(?:,\s*([^,]+))?/i)
  const name = values.name ?? current?.name ?? added?.[1].replace(phoneNumber || '', '').trim() ?? ''
  const relationship =
    values.relationship ??
    current?.relationship ??
    (added && !/\d/.test(added[2]) ? added[2]?.trim() : '') ??
    ''
  const phone = values.phone ?? phoneNumber ?? current?.phone ?? ''
  fields.push(
    text('name', 'Full name', name),
    text('relationship', 'Relationship', relationship, false, 60),
    text('phone', 'Phone number', phone, false, 32),
  )

  // The safety endpoint invalidates every prior approval on edit. Only carry
  // forward an existing, unexpired request and never extend its deadline.
  const pickup = ['Pending', 'Verified'].includes(current?.status) && current.untilDate >= today(now)
  const warning = pickup
    ? (current.status === 'Verified' ? 'Saving ends the current pickup approval. ' : '') +
      'The school must review pickup again. The request expires on ' +
      current.untilDate +
      '.'
    : current && current.status !== 'Emergency only'
      ? 'Saving clears the previous pickup review. This contact will be for emergencies only.'
      : 'This contact is for emergencies only. Pickup requires a separate request and school approval.'
  const result = review(fields, values, () => {
    const details = {
      name: field(name, 'Full name', true),
      relationship: field(relationship, 'Relationship', true, 60),
      phone: field(phone, 'Phone number', true, 32).replace(/[() \-]/g, ''),
    }
    if (!/^\+?\d{7,15}$/.test(details.phone)) throw new RequestError('Enter a valid contact phone number.')
    const { rows } = differences(current, details, {
      name: 'Full name',
      relationship: 'Relationship',
      phone: 'Phone number',
    })
    if (current) rows.unshift(['Contact', title(current)])
    rows.unshift(
      ['Student', family.student + ' · ' + studentId],
      ['Parent', family.parent + ' · ' + parentId],
    )
    rows.push(['Pickup', pickup ? 'Pending school review through ' + current.untilDate : 'Emergency only'])
    return {
      path: current ? 'safety/' + current.id : 'safety',
      method: current ? 'PATCH' : 'POST',
      data: {
        ...details,
        pickup,
        ...(pickup ? { untilDate: current.untilDate } : {}),
        ...(current ? { revision: current.revision } : { studentId, ...(admin ? { parentId } : {}) }),
      },
      rows,
      guard: current,
      warning,
      success: current ? 'Contact updated' : 'Contact added',
    }
  })
  result.hint = ['For ' + family.student + '.', warning, result.hint].filter(Boolean).join(' ')
  return result
}

export function plan(input) {
  const { user, kind } = input
  if (user?.id && !user.id.startsWith('OFC-')) {
    const context = { values: {}, question: '', now: new Date(), ...input }
    if (kind === 'records' && user.role === 'admin') return records(context)
    if (kind === 'studyPlan' && user.role === 'student' && (!input.studentId || input.studentId === user.id))
      return studyPlan(context)
    if (kind === 'contact' && ['admin', 'parent'].includes(user.role)) return contact(context)
  }
  throw new RequestError('Access denied.', 403)
}
