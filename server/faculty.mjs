import { createHash, generateKeyPairSync, randomInt, sign, verify } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { field, RequestError } from './validation.mjs'
import { publicBranding } from './settings.mjs'

const owner = `
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1,
  teacherId TEXT NOT NULL REFERENCES users(id), subjectId TEXT NOT NULL REFERENCES subjects(id)
`
const lesson = `${owner}, sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
  classId TEXT NOT NULL REFERENCES classes(id)`
const pair = 'FOREIGN KEY(subjectId,classId) REFERENCES subject_classes(subjectId,classId)'

export const schema = `
  CREATE TABLE IF NOT EXISTS faculty_questions (
    ${owner}, topic TEXT NOT NULL, level TEXT NOT NULL, prompt TEXT NOT NULL COLLATE NOCASE,
    choices TEXT NOT NULL, answer TEXT NOT NULL, points INTEGER NOT NULL,
    UNIQUE(teacherId,subjectId,prompt)
  );
  CREATE TABLE IF NOT EXISTS faculty_topics (
    ${lesson}, title TEXT NOT NULL COLLATE NOCASE, planned INTEGER NOT NULL, taught INTEGER NOT NULL,
    UNIQUE(teacherId,sessionId,classId,subjectId,title),${pair}
  );
  CREATE TABLE IF NOT EXISTS faculty_recommendations (
    ${lesson}, studentId TEXT NOT NULL REFERENCES users(id),
    goal TEXT NOT NULL, advice TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
    updatedAt TEXT NOT NULL,${pair}
  );
  CREATE INDEX IF NOT EXISTS recommendations_by_student ON faculty_recommendations(studentId,sessionId);
  CREATE TABLE IF NOT EXISTS faculty_papers (
    ${lesson}, document TEXT NOT NULL, approval TEXT, signature TEXT, revokedAt TEXT, reason TEXT, ${pair}
  );
  CREATE TABLE IF NOT EXISTS faculty_keys (
    teacherId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    privateKey TEXT NOT NULL, publicKey TEXT NOT NULL
  );
`

const owns = `JOIN teacher_subjects ts ON ts.teacherId=f.teacherId AND ts.subjectId=f.subjectId`
const current = `${owns} JOIN academic_sessions a ON a.id=f.sessionId AND a.active=1`
const levels = ['Easy', 'Standard', 'Challenge']
const tables = {
  questions: 'faculty_questions',
  papers: 'faculty_papers',
  syllabus: 'faculty_topics',
  recommendations: 'faculty_recommendations',
}

function bank(db, teacherId, subjectId = null) {
  return db
    .prepare(
      `
    SELECT f.* FROM faculty_questions f ${owns}
    WHERE f.teacherId=? AND (? IS NULL OR f.subjectId=?) ORDER BY f.rowid DESC
  `,
    )
    .all(teacherId, subjectId, subjectId)
    .map((row) => ({ ...row, choices: JSON.parse(row.choices) }))
}

// A private per-teacher Ed25519 key stays on the server. The signature covers
// the frozen paper, answers, account identity, timestamp and optional ink.
function payload(row) {
  return Buffer.from(
    JSON.stringify([
      'Classwell paper v1',
      row.id,
      row.teacherId,
      row.subjectId,
      row.classId,
      row.sessionId,
      row.document,
      row.approval,
    ]),
  )
}

function paperView(row) {
  const { document, approval, signature, publicKey, ...record } = row
  const doc = JSON.parse(document)
  let status = 'Unsigned'
  if (signature) {
    let valid = false
    try {
      valid = verify(null, payload(row), publicKey, Buffer.from(signature, 'base64'))
    } catch {}
    status = !valid ? 'Invalid' : row.revokedAt ? 'Revoked' : 'Verified'
  }
  return {
    ...record,
    ...doc,
    status,
    approval: approval && JSON.parse(approval),
    digest: createHash('sha256').update(payload(row)).digest('hex'),
  }
}

export function read(db, user) {
  if (!['teacher', 'student', 'parent'].includes(user.role)) return {}
  const scope =
    user.role === 'teacher'
      ? 'f.teacherId=?'
      : user.role === 'student'
        ? 'f.studentId=?'
        : 'f.studentId IN (SELECT studentId FROM parent_students WHERE parentId=?)'
  const recommendations = db
    .prepare(
      `
    SELECT f.*, s.name subjectName, c.name className, t.name teacherName, u.name studentName
    FROM faculty_recommendations f ${current}
    JOIN classes c ON c.id=f.classId JOIN subjects s ON s.id=f.subjectId
    JOIN users t ON t.id=f.teacherId
    JOIN users u ON u.id=f.studentId AND u.classId=f.classId AND u.role='student'
    WHERE ${scope} ORDER BY f.done, f.updatedAt DESC
  `,
    )
    .all(user.id)
    .map((row) => ({ ...row, done: Boolean(row.done) }))
  if (user.role !== 'teacher') return { faculty: { recommendations } }
  const topics = db
    .prepare(`SELECT f.* FROM faculty_topics f ${current} WHERE f.teacherId=? ORDER BY f.rowid`)
    .all(user.id)
  const papers = db
    .prepare(
      `
    SELECT f.*, k.publicKey FROM faculty_papers f ${current}
    LEFT JOIN faculty_keys k ON k.teacherId=f.teacherId
    WHERE f.teacherId=? ORDER BY f.rowid DESC
  `,
    )
    .all(user.id)
    .map(paperView)
  return { faculty: { recommendations, topics, papers, questions: bank(db, user.id) } }
}

function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new RequestError(`${label} must be an integer from ${min} to ${max}.`)
  return value
}

function text(value, label, max = 1500) {
  const lines = typeof value === 'string' ? value.trim().replace(/\r\n?/g, '\n') : ''
  if (!lines || lines.length > max || /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(lines))
    throw new RequestError(`Enter ${label} of 1 to ${max} characters.`)
  return lines
}

function fields(input, allowed) {
  if (Object.keys(input).some((key) => !allowed.includes(key) && key !== 'revision'))
    throw new RequestError('Unexpected fields in this update.')
}

function saveQuestion(db, teacherId, subjectId, id, input) {
  fields(input, ['subjectId', 'topic', 'level', 'points', 'prompt', 'choices', 'answer'])
  const { level, choices = [] } = input
  if (!levels.includes(level)) throw new RequestError('Choose a difficulty.')
  if (!Array.isArray(choices) || choices.length === 1 || choices.length > 6)
    throw new RequestError('Enter 2 to 6 choices or leave the choices blank.')
  const options = choices.map((choice) => field(choice, 'Option', true, 160))
  if (new Set(options.map((choice) => choice.toLowerCase())).size !== options.length)
    throw new RequestError('Enter distinct options.')
  const answer = text(input.answer, 'a model answer', 1000)
  if (options.length && !options.includes(answer))
    throw new RequestError('Choose a correct answer from the options.')
  const prompt = text(input.prompt, 'a question', 700)
  if (
    db
      .prepare('SELECT 1 FROM faculty_questions WHERE teacherId=? AND subjectId=? AND prompt=? AND id<>?')
      .get(teacherId, subjectId, prompt, id || '')
  )
    throw new RequestError('This question already exists for the selected subject.', 409)
  const values = [
    field(input.topic, 'Topic', true),
    level,
    prompt,
    JSON.stringify(options),
    answer,
    integer(input.points, 1, 100, 'Marks'),
  ]
  if (id)
    db.prepare(
      'UPDATE faculty_questions SET topic=?,level=?,prompt=?,choices=?,answer=?,points=?,revision=revision+1 WHERE id=?',
    ).run(...values, id)
  else
    db.prepare(
      'INSERT INTO faculty_questions (topic,level,prompt,choices,answer,points,id,teacherId,subjectId) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(...values, nextId(db, 'question'), teacherId, subjectId)
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

// Respect exact difficulty quotas. Draw from the least-represented topics
// first, breaking ties randomly and never repeating a question.
function selectQuestions(questions, counts, topic) {
  if (!Array.isArray(counts) || counts.length !== 3)
    throw new RequestError('Set the number of questions for each difficulty.')
  const used = new Map()
  const result = []
  for (const [index, level] of levels.entries()) {
    const count = integer(counts[index], 0, 40, level + ' question count')
    const pool = shuffle(questions.filter((q) => q.level === level && (!topic || q.topic === topic)))
    if (count > pool.length)
      throw new RequestError(
        `Only ${pool.length} questions available at ${level} difficulty. Adjust the mix or add questions.`,
      )
    for (let n = 0; n < count; n++) {
      const frequency = (q) => used.get(q.topic) || 0
      const pick = pool.reduce((best, q) => (frequency(q) < frequency(best) ? q : best))
      used.set(pick.topic, frequency(pick) + 1)
      result.push(pick)
      pool.splice(pool.indexOf(pick), 1)
    }
  }
  if (!result.length || result.length > 40)
    throw new RequestError('Select between 1 and 40 questions in total.')
  return result
}

function generate(db, teacherId, subjectId, lesson, input) {
  fields(input, ['sessionId', 'subjectId', 'classId', 'topic', 'title', 'duration', 'instructions', 'counts'])
  const questions = selectQuestions(bank(db, teacherId, subjectId), input.counts, field(input.topic, 'Topic'))
  const document = {
    schoolName: publicBranding(db).branding?.name || process.env.VITE_SCHOOL_NAME || 'Greenfield Academy',
    title: field(input.title, 'Title', true),
    duration: integer(input.duration, 1, 600, 'Duration'),
    instructions: input.instructions ? text(input.instructions, 'instructions', 700) : '',
    createdAt: new Date().toISOString(),
    subjectName: lesson.subjectName,
    className: lesson.className,
    sessionName: lesson.sessionName,
    questions,
    total: questions.reduce((sum, q) => sum + q.points, 0),
  }
  db.prepare(
    'INSERT INTO faculty_papers (id,teacherId,subjectId,sessionId,classId,document) VALUES (?,?,?,?,?,?)',
  ).run(nextId(db, 'paper'), teacherId, subjectId, input.sessionId, input.classId, JSON.stringify(document))
}

function ink(input) {
  if (!Array.isArray(input) || input.length > 30) throw new RequestError('Invalid signature. Draw again.')
  let points = 0
  for (const line of input) {
    if (!Array.isArray(line) || line.length < 2 || (points += line.length) > 3000)
      throw new RequestError('Clear the signature and draw it again.')
    for (const point of line) {
      if (!Array.isArray(point) || point.length !== 2) throw new RequestError('Invalid signature.')
      integer(point[0], 0, 400, 'Horizontal coordinate')
      integer(point[1], 0, 120, 'Vertical coordinate')
    }
  }
  return input
}

function approve(db, row, input) {
  const { teacherId, id } = row
  if (input.action === 'revoke') {
    fields(input, ['action', 'reason'])
    if (!row.signature || row.revokedAt) throw new RequestError('A current signature is required.', 409)
    db.prepare('UPDATE faculty_papers SET revokedAt=?,reason=?,revision=revision+1 WHERE id=?').run(
      new Date().toISOString(),
      field(input.reason, 'Reason', true, 250),
      id,
    )
    return
  }
  fields(input, ['action', 'name', 'ink', 'digest'])
  if (row.signature || input.action !== 'sign')
    throw new RequestError('Only unsigned papers can be signed.', 409)
  if (input.digest !== paperView(row).digest)
    throw new RequestError('The paper has changed. Review it before signing.', 409)
  const { name } = db.prepare("SELECT name FROM users WHERE id=? AND role='teacher'").get(teacherId)
  if (field(input.name, 'Signature', true) !== name)
    throw new RequestError('Type your full account name to sign.')
  const approval = JSON.stringify({ name, signedAt: new Date().toISOString(), ink: ink(input.ink ?? []) })
  let key = db.prepare('SELECT privateKey FROM faculty_keys WHERE teacherId=?').get(teacherId)
  if (!key) {
    key = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    db.prepare('INSERT INTO faculty_keys (teacherId,privateKey,publicKey) VALUES (?,?,?)').run(
      teacherId,
      key.privateKey,
      key.publicKey,
    )
  }
  const signature = sign(null, payload({ ...row, approval }), key.privateKey).toString('base64')
  db.prepare('UPDATE faculty_papers SET approval=?,signature=?,revision=revision+1 WHERE id=?').run(
    approval,
    signature,
    id,
  )
}

function saveTopic(db, teacherId, subjectId, id, input) {
  fields(input, ['sessionId', 'subjectId', 'classId', 'title', 'planned', 'taught'])
  const title = field(input.title, 'Topic', true)
  const planned = integer(input.planned, 1, 500, 'Planned lessons')
  const taught = integer(input.taught, 0, planned, 'Completed lessons')
  const scope = [teacherId, subjectId, input.sessionId, input.classId]
  if (
    db
      .prepare(
        'SELECT 1 FROM faculty_topics WHERE teacherId=? AND subjectId=? AND sessionId=? AND classId=? AND title=? AND id<>?',
      )
      .get(...scope, title, id || '')
  )
    throw new RequestError('This syllabus already includes that topic.', 409)
  if (id)
    db.prepare('UPDATE faculty_topics SET title=?,planned=?,taught=?,revision=revision+1 WHERE id=?').run(
      title,
      planned,
      taught,
      id,
    )
  else
    db.prepare(
      'INSERT INTO faculty_topics (id,teacherId,subjectId,sessionId,classId,title,planned,taught) VALUES (?,?,?,?,?,?,?,?)',
    ).run(nextId(db, 'topic'), ...scope, title, planned, taught)
}

function advise(db, teacherId, subjectId, id, input) {
  fields(input, ['sessionId', 'subjectId', 'classId', 'studentId', 'goal', 'advice', 'done'])
  if (typeof input.done !== 'boolean') throw new RequestError('Choose a recommendation status.')
  const values = [
    field(input.goal, 'Goal', true),
    text(input.advice, 'advice'),
    Number(input.done),
    new Date().toISOString(),
  ]
  if (id)
    db.prepare(
      'UPDATE faculty_recommendations SET goal=?,advice=?,done=?,updatedAt=?,revision=revision+1 WHERE id=?',
    ).run(...values, id)
  else
    db.prepare(
      'INSERT INTO faculty_recommendations (id,teacherId,subjectId,sessionId,classId,studentId,goal,advice,done,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ).run(
      nextId(db, 'recommendation'),
      teacherId,
      subjectId,
      input.sessionId,
      input.classId,
      input.studentId,
      ...values,
    )
}

export function edit(db, user, method, collection, id, input) {
  if (user.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  if (!Object.hasOwn(tables, collection) || !(id ? ['DELETE', 'PATCH'].includes(method) : method === 'POST'))
    throw new RequestError('Method not allowed.', 405)
  return transaction(db, () => {
    const table = tables[collection]
    const bankOnly = collection === 'questions'
    const row =
      id &&
      db
        .prepare(`SELECT f.* FROM ${table} f ${bankOnly ? owns : current} WHERE f.id=? AND f.teacherId=?`)
        .get(id, user.id)
    if (id && !row) throw new RequestError('This record is unavailable.', 404)
    if (row && row.revision !== input.revision)
      throw new RequestError('This record changed. Refresh and try again.', 409)
    const subjectId = field(row?.subjectId ?? input.subjectId, 'Subject', true)
    const access = db
      .prepare(
        "SELECT 1 FROM teacher_subjects ts JOIN users u ON u.id=ts.teacherId AND u.role='teacher' WHERE ts.teacherId=? AND ts.subjectId=?",
      )
      .get(user.id, subjectId)
    if (!access) throw new RequestError('Choose a subject you teach.', 403)
    for (const key of ['subjectId', 'sessionId', 'classId', 'studentId']) {
      if (row && Object.hasOwn(input, key) && input[key] !== row[key])
        throw new RequestError('Assignments cannot be changed on an existing record.')
    }
    let lesson
    if (!bankOnly) {
      const classId = field(row?.classId ?? input.classId, 'Class', true)
      const sessionId = field(row?.sessionId ?? input.sessionId, 'Session', true)
      // Save the same normalized IDs that passed the scope checks.
      if (!row) input = { ...input, classId, sessionId }
      lesson = db
        .prepare(
          `SELECT s.name subjectName,c.name className,a.name sessionName
        FROM subject_classes sc JOIN subjects s ON s.id=sc.subjectId JOIN classes c ON c.id=sc.classId
        JOIN academic_sessions a ON a.id=? AND a.active=1 WHERE sc.subjectId=? AND sc.classId=?`,
        )
        .get(sessionId, subjectId, classId)
      if (!lesson) throw new RequestError('Choose a linked subject and class in the active session.', 403)
      if (collection === 'recommendations') {
        const studentId = field(row?.studentId ?? input.studentId, 'Student', true)
        if (!row) input.studentId = studentId
        if (
          !db
            .prepare("SELECT 1 FROM users WHERE id=? AND role='student' AND classId=?")
            .get(studentId, classId)
        )
          throw new RequestError('Only a currently enrolled student can receive a recommendation.', 403)
      }
    }
    if (method === 'DELETE') {
      if (row.signature)
        throw new RequestError('Retain signed papers. Revoke the signature if necessary.', 409)
      db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id)
    } else if (bankOnly) saveQuestion(db, user.id, subjectId, id, input)
    else if (collection === 'syllabus') saveTopic(db, user.id, subjectId, id, input)
    else if (collection === 'recommendations') advise(db, user.id, subjectId, id, input)
    else if (row) approve(db, row, input)
    else generate(db, user.id, subjectId, lesson, input)
  })
}
