import { createHmac, randomBytes } from 'node:crypto'
import { nextId, transaction } from './database.mjs'
import { schoolDate, schoolSession } from './academics.mjs'
import { field, RequestError } from './validation.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS quizzes (
    id TEXT PRIMARY KEY,
    teacherId TEXT NOT NULL REFERENCES users(id),
    classId TEXT NOT NULL REFERENCES classes(id),
    subjectId TEXT NOT NULL REFERENCES subjects(id),
    sessionId TEXT NOT NULL REFERENCES academic_sessions(id),
    title TEXT NOT NULL,
    dueDate TEXT,
    status TEXT NOT NULL CHECK(status IN ('draft','open','closed','released')),
    revision INTEGER NOT NULL DEFAULT 1,
    questions TEXT NOT NULL,
    FOREIGN KEY(subjectId,classId) REFERENCES subject_classes(subjectId,classId)
  );
  CREATE INDEX IF NOT EXISTS quizzes_by_class ON quizzes(sessionId,classId);
  CREATE INDEX IF NOT EXISTS quizzes_by_teacher ON quizzes(sessionId,teacherId);
  CREATE TABLE IF NOT EXISTS quiz_shuffle (
    quizId TEXT PRIMARY KEY REFERENCES quizzes(id) ON DELETE CASCADE,
    seed TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quiz_attempts (
    id TEXT PRIMARY KEY,
    quizId TEXT NOT NULL REFERENCES quizzes(id),
    studentId TEXT NOT NULL REFERENCES users(id),
    answers TEXT NOT NULL,
    score INTEGER NOT NULL CHECK(score >= 0),
    submittedAt TEXT NOT NULL,
    UNIQUE(quizId,studentId)
  );
  CREATE INDEX IF NOT EXISTS attempts_by_student ON quiz_attempts(studentId);
  CREATE TABLE IF NOT EXISTS quiz_attempt_limits (
    quizId TEXT PRIMARY KEY REFERENCES quizzes(id) ON DELETE CASCADE,
    maxAttempts INTEGER NOT NULL CHECK(maxAttempts BETWEEN 1 AND 5)
  );
  CREATE TABLE IF NOT EXISTS quiz_retakes (
    attemptId TEXT NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
    number INTEGER NOT NULL CHECK(number BETWEEN 2 AND 5),
    answers TEXT NOT NULL,
    score INTEGER NOT NULL CHECK(score >= 0),
    submittedAt TEXT NOT NULL,
    PRIMARY KEY(attemptId,number)
  );
  CREATE TABLE IF NOT EXISTS quiz_answer_drafts (
    quizId TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    studentId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    answers TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    savedAt TEXT NOT NULL,
    PRIMARY KEY(quizId,studentId)
  );
`

const assigned = `a.active=1 AND EXISTS (
  SELECT 1 FROM teacher_subjects ts
  WHERE ts.teacherId=q.teacherId AND ts.subjectId=q.subjectId
)`

function visible(db, user, id = null) {
  const scope = {
    teacher: `q.teacherId=$user AND ${assigned}`,
    student: `(
      q.classId=(SELECT classId FROM users WHERE id=$user AND role='student')
      AND q.status IN ('open','closed') AND ${assigned}
    ) OR (
      q.status='released' AND EXISTS (
        SELECT 1 FROM quiz_attempts qa WHERE qa.quizId=q.id AND qa.studentId=$user
      )
    )`,
    parent: `q.status='released' AND EXISTS (
      SELECT 1 FROM quiz_attempts qa JOIN parent_students ps ON ps.studentId=qa.studentId
      WHERE qa.quizId=q.id AND ps.parentId=$user
    )`,
  }
  // Results stay with the student after a transfer. Opening a quiz or
  // collecting attempts always requires a current assignment and enrolment.
  return db
    .prepare(
      `
    SELECT q.*, c.name AS className, s.name AS subjectName, a.name AS sessionName, t.name AS teacherName,
           coalesce(l.maxAttempts,1) AS maxAttempts
    FROM quizzes q JOIN classes c ON c.id=q.classId JOIN subjects s ON s.id=q.subjectId
    JOIN academic_sessions a ON a.id=q.sessionId JOIN users t ON t.id=q.teacherId
    LEFT JOIN quiz_attempt_limits l ON l.quizId=q.id
    WHERE ($id IS NULL OR q.id=$id) AND (${scope[user.role]})
    ORDER BY q.rowid DESC
  `,
    )
    .all({ $id: id, $user: user.id })
}

const expired = (quiz) => Boolean(quiz.dueDate && quiz.dueDate < new Date().toISOString().slice(0, 10))

// Each student receives a stable random permutation across devices and refreshes.
// Keep the key private and store graded responses in the teacher's original order.
function presentation(seed, studentId, count) {
  const order = Array.from({ length: count }, (_, i) => i)
  if (!seed) return order
  return order
    .map((index) => ({
      index,
      rank: createHmac('sha256', seed)
        .update(studentId + ':' + index)
        .digest('hex'),
    }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .map((x) => x.index)
}

export function read(db, user) {
  if (!['teacher', 'student', 'parent'].includes(user.role)) return {}
  const teacher = user.role === 'teacher'
  const parent = user.role === 'parent'
  const attemptScope = teacher
    ? 'u.classId=?'
    : parent
      ? 'u.id IN (SELECT studentId FROM parent_students WHERE parentId=?)'
      : 'u.id=?'
  // Keep existing submissions as first attempts. Retakes inherit the same
  // roster and family restrictions through the original attempt.
  const responses = db.prepare(`
    WITH first AS (
      SELECT qa.*, u.name AS studentName FROM quiz_attempts qa JOIN users u ON u.id=qa.studentId
      WHERE qa.quizId=? AND ${attemptScope}
    )
    SELECT studentId, studentName, submittedAt, score, answers, 1 AS number FROM first
    UNION ALL
    SELECT f.studentId, f.studentName, r.submittedAt, r.score, r.answers, r.number
    FROM first f JOIN quiz_retakes r ON r.attemptId=f.id
    ORDER BY studentName, studentId, number
  `)
  const saved = db.prepare(
    'SELECT answers, revision, savedAt FROM quiz_answer_drafts WHERE quizId=? AND studentId=?',
  )
  const quizzes = []
  for (const { questions: encoded, ...quiz } of visible(db, user)) {
    const released = quiz.status === 'released'
    const graded = teacher || released
    const rows = responses.all(quiz.id, teacher ? quiz.classId : user.id)
    const best = new Map()
    for (const { studentId, score, number } of rows) {
      if (score > (best.get(studentId)?.score ?? -1)) best.set(studentId, { score, number })
    }
    const attempts = rows
      .filter((row) => !parent || row.number === best.get(row.studentId).number)
      .map(({ score, answers, ...attempt }) => ({
        ...attempt,
        ...(graded ? { score, counts: attempt.number === best.get(attempt.studentId).number } : {}),
        ...(graded && !parent ? { answers: JSON.parse(answers) } : {}),
      }))
    const closed = quiz.status === 'closed' || (quiz.status === 'open' && expired(quiz))
    if (!teacher && closed && !attempts.length) continue
    const source = JSON.parse(encoded)
    const shuffle = db.prepare('SELECT seed FROM quiz_shuffle WHERE quizId=?').get(quiz.id)
    const order = presentation(user.role === 'student' && shuffle?.seed, user.id, source.length)
    const questions = order.map((i) => source[i])
    if (user.role === 'student' && !closed && !released) {
      const draft = saved.get(quiz.id, user.id)
      if (draft) {
        const answers = JSON.parse(draft.answers)
        quiz.draft = { ...draft, answers: order.map((i) => answers[i]) }
      }
    }
    if (graded && !parent)
      for (const attempt of attempts) {
        attempt.answers = order.map((i) => attempt.answers[i])
        attempt.earned = questions.map((question, i) => grade(question, attempt.answers[i]))
      }
    quizzes.push({
      ...(shuffle ? { shuffle: true } : {}),
      ...quiz,
      closed,
      attempts,
      count: questions.length,
      total: questions.reduce((sum, question) => sum + question.points, 0),
      questions: parent
        ? []
        : graded
          ? questions
          : questions.map(({ prompt, choices, points, type }) => ({
              prompt,
              choices,
              points,
              ...(type && { type }),
            })),
    })
  }
  return { quizzes }
}

function onlyFields(input, keys) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !keys.includes(key))
  )
    throw new RequestError('Unexpected quiz fields.')
}

function selections(values, count, minimum) {
  return (
    Array.isArray(values) &&
    values.length >= minimum &&
    values.length <= count &&
    new Set(values).size === values.length &&
    values.every((value) => Number.isInteger(value) && value >= 0 && value < count)
  )
}

function grade({ type, correct, points }, answer) {
  if (type === 'multiple')
    return answer.length === correct.length && correct.every((index) => answer.includes(index)) ? points : 0
  if (type === 'short') {
    const normalize = (text) => text.normalize().trim().replace(/\s+/gu, ' ').toLowerCase()
    return normalize(answer) === normalize(correct) ? points : 0
  }
  return answer === correct ? points : 0
}

function questionsFor(value) {
  if (!Array.isArray(value) || !value.length || value.length > 30)
    throw new RequestError('Add 1 to 30 questions.')
  return value.map((question, index) => {
    onlyFields(question, ['prompt', 'choices', 'correct', 'points', 'type'])
    const label = 'Question ' + (index + 1)
    const prompt = field(question.prompt, label, true, 400)
    const { choices, correct, points, type = 'single' } = question
    if (!Number.isInteger(points) || points < 1 || points > 100)
      throw new RequestError(label + ' needs 1 to 100 points.')
    if (type === 'short') {
      if (choices !== undefined && (!Array.isArray(choices) || choices.length))
        throw new RequestError(label + ' cannot have choices.')
      return { prompt, type, choices: [], correct: field(correct, label + ' answer', true, 300), points }
    }
    if (!['single', 'multiple'].includes(type)) throw new RequestError('Choose a question type.')
    if (!Array.isArray(choices) || choices.length < 2 || choices.length > 6) {
      throw new RequestError(label + ' needs 2 to 6 choices.')
    }
    const options = choices.map((choice) => field(choice, label + ' option', true, 180))
    if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
      throw new RequestError(label + ' needs distinct choices.')
    }
    if (type === 'multiple') {
      if (!selections(correct, options.length, 2))
        throw new RequestError(label + ' needs at least two correct choices.')
      return { prompt, type, choices: options, correct, points }
    }
    if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) {
      throw new RequestError(label + ' needs a correct answer.')
    }
    return { prompt, choices: options, correct, points }
  })
}

function submit(db, user, input) {
  onlyFields(input, ['quizId', 'answers', 'action', 'attemptNumber', 'draftRevision'])
  const { action = 'submit', attemptNumber = 1, draftRevision = 0 } = input
  if (action !== 'save' && action !== 'submit') throw new RequestError('Save answers or submit the quiz.')
  const [quiz] = visible(db, user, field(input.quizId, 'Quiz', true))
  if (!quiz || quiz.status !== 'open' || expired(quiz))
    throw new RequestError('This quiz is no longer available.', 409)
  const first = db
    .prepare(
      `
    SELECT qa.id, 1 + (SELECT count(*) FROM quiz_retakes r WHERE r.attemptId=qa.id) AS submitted
    FROM quiz_attempts qa WHERE qa.quizId=? AND qa.studentId=?
  `,
    )
    .get(quiz.id, user.id)
  const submitted = first?.submitted ?? 0
  if (submitted >= quiz.maxAttempts) throw new RequestError('No quiz attempts remain.', 409)
  const draft = db
    .prepare('SELECT revision FROM quiz_answer_drafts WHERE quizId=? AND studentId=?')
    .get(quiz.id, user.id)
  // A retry or stale tab must not consume a retake or replace a newer draft.
  if (attemptNumber !== submitted + 1 || draftRevision !== (draft?.revision ?? 0))
    throw new RequestError('This attempt has changed. Refresh to continue.', 409)
  const { answers: supplied } = input
  const questions = JSON.parse(quiz.questions)
  if (!Array.isArray(supplied) || supplied.length !== questions.length)
    throw new RequestError('Answer every question.')
  const seed = db.prepare('SELECT seed FROM quiz_shuffle WHERE quizId=?').get(quiz.id)?.seed
  const answers = []
  presentation(seed, user.id, questions.length).forEach((original, i) => {
    answers[original] = supplied[i]
  })
  let score = 0
  questions.forEach((question, index) => {
    const { type, choices } = question
    const answer = answers[index]
    if (action === 'save' && answer === null) return
    if (type === 'short') {
      if (typeof answer !== 'string' || answer.length > 300)
        throw new RequestError('Use a short text answer.')
      field(answer, 'Short answer', action === 'submit', 300)
    } else if (type === 'multiple') {
      if (!selections(answer, choices.length, action === 'save' ? 0 : 1))
        throw new RequestError('Select valid choices for every question.')
    } else if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)
      throw new RequestError('Choose a valid answer for every question.')
    score += grade(question, answer)
  })
  const encoded = JSON.stringify(answers)
  const now = new Date().toISOString()
  if (action === 'save') {
    db.prepare(
      `
      INSERT INTO quiz_answer_drafts(quizId,studentId,answers,savedAt) VALUES (?,?,?,?)
      ON CONFLICT(quizId,studentId) DO UPDATE SET answers=excluded.answers,
        savedAt=excluded.savedAt,revision=revision+1
    `,
    ).run(quiz.id, user.id, encoded, now)
    return
  }
  if (first) {
    db.prepare('INSERT INTO quiz_retakes(attemptId,number,answers,score,submittedAt) VALUES (?,?,?,?,?)').run(
      first.id,
      attemptNumber,
      encoded,
      score,
      now,
    )
  } else {
    db.prepare(
      'INSERT INTO quiz_attempts(id,quizId,studentId,answers,score,submittedAt) VALUES (?,?,?,?,?,?)',
    ).run(nextId(db, 'attempt'), quiz.id, user.id, encoded, score, now)
  }
  db.prepare('DELETE FROM quiz_answer_drafts WHERE quizId=? AND studentId=?').run(quiz.id, user.id)
}

function update(db, user, method, id, input) {
  const current = id && visible(db, user, id)[0]
  if (id && !current) throw new RequestError('Quiz unavailable.', 404)
  if (current && current.revision !== input.revision)
    throw new RequestError('The quiz changed. Refresh to review it.', 409)
  if (method === 'DELETE') {
    if (current?.status !== 'draft') throw new RequestError('Only drafts can be deleted.', 409)
    db.prepare('DELETE FROM quizzes WHERE id=?').run(id)
    return
  }
  if (current && current.status !== 'draft') {
    // A published quiz is immutable. Releasing scores permanently ends attempts.
    onlyFields(input, ['revision', 'status'])
    if (!(
      (current.status === 'open' && ['closed', 'released'].includes(input.status)) ||
      (current.status === 'closed' && input.status === 'released')
    )) {
      throw new RequestError('A published quiz can only be closed or have its results released.', 409)
    }
    db.prepare('UPDATE quizzes SET status=?,revision=revision+1 WHERE id=?').run(input.status, id)
    db.prepare('DELETE FROM quiz_answer_drafts WHERE quizId=?').run(id)
    return
  }
  onlyFields(input, [
    'sessionId',
    'subjectId',
    'classId',
    'title',
    'questions',
    'maxAttempts',
    'shuffle',
    'dueDate',
    'status',
    'revision',
  ])
  if (input.shuffle !== undefined && typeof input.shuffle !== 'boolean')
    throw new RequestError('Choose a valid quiz order.')
  const data = { ...current, ...input }
  const { maxAttempts = 1 } = data
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5)
    throw new RequestError('Allow 1 to 5 attempts per student.')
  const session = schoolSession(db, data.sessionId)
  if (!session.active) throw new RequestError('Only the active academic session is available.', 409)
  const subjectId = field(data.subjectId, 'Subject', true)
  const classId = field(data.classId, 'Class', true)
  if (
    !db
      .prepare(
        `
    SELECT 1 FROM teacher_subjects ts JOIN subject_classes sc ON sc.subjectId=ts.subjectId
    WHERE ts.teacherId=? AND ts.subjectId=? AND sc.classId=?
  `,
      )
      .get(user.id, subjectId, classId)
  )
    throw new RequestError('Choose one of your subjects and a class that offers it.', 403)
  const title = field(data.title, 'Title', true)
  const status = data.status ?? 'draft'
  if (!['draft', 'open'].includes(status)) throw new RequestError('Save a draft or publish this quiz.')
  const dueDate = data.dueDate ? schoolDate(data.dueDate, 'Due date') : null
  if (
    dueDate &&
    (dueDate < session.startDate || dueDate > session.endDate || (status === 'open' && expired({ dueDate })))
  ) {
    throw new RequestError('Choose a date in the active session. A published quiz cannot already be due.')
  }
  const questions = questionsFor(
    current && input.questions === undefined ? JSON.parse(current.questions) : input.questions,
  )
  const values = [session.id, subjectId, classId, title, dueDate, status, JSON.stringify(questions)]
  if (current) {
    db.prepare(
      `UPDATE quizzes SET sessionId=?,subjectId=?,classId=?,title=?,dueDate=?,status=?,questions=?,
      revision=revision+1 WHERE id=?`,
    ).run(...values, id)
  } else {
    id = nextId(db, 'quiz')
    db.prepare(
      `INSERT INTO quizzes (sessionId,subjectId,classId,title,dueDate,status,questions,id,teacherId)
      VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(...values, id, user.id)
  }
  if (input.shuffle === true)
    db.prepare('INSERT OR IGNORE INTO quiz_shuffle VALUES (?,?)').run(id, randomBytes(32).toString('hex'))
  if (input.shuffle === false) db.prepare('DELETE FROM quiz_shuffle WHERE quizId=?').run(id)
  db.prepare(
    `
    INSERT INTO quiz_attempt_limits(quizId,maxAttempts) VALUES (?,?)
    ON CONFLICT(quizId) DO UPDATE SET maxAttempts=excluded.maxAttempts
  `,
  ).run(id, maxAttempts)
}

export function edit(db, user, method, collection, id, input) {
  if (collection === 'attempts') {
    if (user.role !== 'student') throw new RequestError('Student access required.', 403)
    if (method !== 'POST' || id) throw new RequestError('Method not allowed.', 405)
    return transaction(db, () => submit(db, user, input))
  }
  if (user.role !== 'teacher') throw new RequestError('Teacher access required.', 403)
  if (collection !== 'quizzes' || !(id ? ['PATCH', 'DELETE'].includes(method) : method === 'POST')) {
    throw new RequestError('Method not allowed.', 405)
  }
  return transaction(db, () => update(db, user, method, id, input))
}
