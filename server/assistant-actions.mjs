import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { RequestError, field } from './validation.mjs'
import { plan as register } from './assistant-register.mjs'
import { plan as billing } from './assistant-billing.mjs'
import { plan as records } from './assistant-records.mjs'
import { plan as leave } from './assistant-leave.mjs'

// Both the action menu and the signing service use this list. The ordinary
// resource endpoints independently authorize every change again at execution.
const tools = {
  attendance: ['Mark attendance', register, ['admin', 'teacher']],
  payment: ['Collect fees', billing, ['admin']],
  decideLeave: ['Review leave', leave, ['admin']],
  records: ['Edit records', records, ['admin']],
  marks: ['Enter exam marks', register, ['teacher', 'admin']],
  staffAttendance: ['Mark staff attendance', register, ['admin']],
  applyLeave: ['Request leave', leave, ['student', 'teacher', 'parent']],
  cancelLeave: ['Withdraw leave', leave, ['student', 'teacher', 'parent']],
  studyPlan: ['Edit study planner', records, ['student']],
  contact: ['Manage contacts', records, ['admin', 'parent']],
  transfer: ['Submit bank transfer', billing, ['student', 'parent']],
}
export function menu(user) {
  if (!user || user.id.startsWith('OFC-')) return []
  return Object.entries(tools)
    .filter(([, t]) => t[2].includes(user.role))
    .map(([kind, [title]]) => ({ kind, title }))
}

// Match common commands before any provider call so names, amounts and reasons
// can be resolved locally. A match offers navigation or an editable form, never a write.
export function command(question, user) {
  const q = question.toLowerCase().trim()
  // A card payment starts in Online payments, including for "How do I pay?" questions.
  if (
    ['student', 'parent'].includes(user.role) &&
    /\b(stripe|cards?)\b/.test(q) &&
    /\b(pay|paying|payments?|checkout|check out|fees?|tuition|dues)\b/.test(q) &&
    !/\b((?:report|id|identity) cards?|(?:bank|mobile) transfer|not|never|don['’]t|without)\b/.test(q)
  )
    return 'online'
  if (
    /^(?:what|why|where|when|who|which|how|show|list|explain|summari[sz]e|tell me|can i|could i|is|are|has|have|did|was|were|do i|does)\b|\b(do not|don't|never|not|can't|won't)\b/.test(
      q,
    )
  )
    return
  if (/\bcollect\b/.test(q) && /\b(?:stu-\d+|balance|dues?|cash|money|[0-9]+)\b/.test(q)) return 'payment'
  if (/\b(leave|lev-\d+)\b/.test(q)) {
    if (/\b(approve|accept|grant|review|decline|reject|deny|decide)\b/.test(q)) return 'decideLeave'
    if (/\b(cancel|withdraw|retract)\b/.test(q)) return 'cancelLeave'
    if (/\b(take|apply|need|submit|file|request|create|add|book|want)\b/.test(q)) return 'applyLeave'
  }
  if (
    /\b(fees?|payments?|bank transfer|tuition|receipt|fee-\d+)\b/.test(q) &&
    /\b(collect|record|receive|received|submit|log|accept|add|pay|paid|post|deposit|register|enter|mark|make)\b/.test(
      q,
    )
  ) {
    return ['student', 'parent'].includes(user.role) && !/\b(collect|receive|received|mark|accept)\b/.test(q)
      ? 'transfer'
      : 'payment'
  }
  if (
    /\b(attendance|present|absent|late|excused|register)\b/.test(q) &&
    /\b(mark|save|take|set|record|change|update|edit|enter|log|correct|add|register|submit)\b/.test(q)
  ) {
    return /\b(teacher|staff|tch-\d+)\b/.test(q) ? 'staffAttendance' : 'attendance'
  }
  if (
    /\b(marks|grades|score|scores|exam|exm-\d+)\b/.test(q) &&
    /\b(set|give|save|correct|change|update|edit|enter|record|add|post|grade|score|assign)\b/.test(q)
  )
    return 'marks'
  if (
    /\b(add|create|edit|rename|change|modify|update|correct|set|move|assign|enroll|reschedule|complete|finish|mark|manage|save)\b/.test(
      q,
    )
  ) {
    if (/\b(contacts?|emergency|pickup|ect-\d+)\b/.test(q)) return 'contact'
    if (
      /\b(study (?:plans?|planner|task|session)|tasks?|pln-\d+)\b/.test(q) &&
      !/\b(give|ideas|suggest|tips|generate|week|days|strategy)\b/.test(q)
    )
      return 'studyPlan'
    if (
      /\b(students?|teachers?|class(?:es)?|subjects?|parents?|records?|room|(?:stu|cls|tch|sub|par)-\d+)\b/.test(
        q,
      )
    )
      return 'records'
  }
}
const fieldsAllowed = new Set([
  'stage',
  'kind',
  'values',
  'question',
  'studentId',
  'subjectId',
  'classId',
  'token',
])
function checkScope(db, user, studentId, subjectId, classId) {
  if (user.role === 'parent') {
    if (
      !studentId ||
      !db.prepare('SELECT 1 FROM parent_students WHERE parentId=? AND studentId=?').get(user.id, studentId)
    )
      throw new RequestError('Select a linked child first.', 403)
  } else if (studentId) throw new RequestError('Child selection is only available to parents.', 403)
  if (
    (subjectId || classId) &&
    (user.role !== 'teacher' ||
      !db
        .prepare(
          `SELECT 1 FROM teacher_subjects t JOIN subject_classes c ON t.subjectId=c.subjectId
 WHERE t.teacherId=? AND (?='' OR t.subjectId=?) AND (?='' OR c.classId=?)`,
        )
        .get(user.id, subjectId, subjectId, classId, classId))
  )
    throw new RequestError('Select a subject and class that you teach.', 403)
}
const stale = () =>
  new RequestError(
    'The review expired or the record changed. Check the current details and review again.',
    409,
  )
const validity = 5 * 60 * 1000
function signature(db, auth, payload, change, stamp) {
  const secret = db.prepare('SELECT secret FROM assistant_signing WHERE id=1').get().secret
  return createHmac('sha256', secret)
    .update(JSON.stringify([auth.tokenHash, auth.current.id, auth.current.role, payload, change, stamp]))
    .digest('hex')
}

// Only a digest of a used review and its expiry are retained. Neither prompts
// nor draft values are written into the transcript, audit log or token.
export function prepare(db, auth, input) {
  const user = auth.current
  if (!user) throw new RequestError('Please sign in to continue.', 401)
  const { kind, stage, token } = input
  const tool = menu(user).find((item) => item.kind === kind)
  if (!tool) throw new RequestError('Your role cannot perform this action.', 403)
  if (
    !['form', 'review', 'confirm'].includes(stage) ||
    Object.keys(input).some((k) => !fieldsAllowed.has(k)) ||
    (token !== undefined && stage !== 'confirm')
  )
    throw new RequestError('Invalid assistant action.')
  const { values: raw = {} } = input
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 24)
    throw new RequestError('Invalid action values.')
  const values = Object.create(null)
  for (const name of Object.keys(raw).sort()) {
    const v = raw[name]
    if (
      !/^[a-zA-Z][a-zA-Z0-9]{0,38}$/.test(name) ||
      typeof v !== 'string' ||
      v.length > 2400 ||
      /[\x00-\x09\x0b-\x0c\x0e-\x1f\x7f]/.test(v)
    )
      throw new RequestError('Invalid action field.')
    values[name] = v.replace(/\r\n?/g, '\n').trim()
  }
  const question = field(
    typeof input.question === 'string' ? input.question.replace(/[\r\n]+/g, ' ') : input.question,
    'Question',
    false,
    600,
  )
  const studentId = field(input.studentId, 'Student', false, 32)
  const subjectId = field(input.subjectId, 'Subject', false, 32)
  const classId = field(input.classId, 'Class', false, 32)
  checkScope(db, user, studentId, subjectId, classId)
  if (user.role === 'teacher' && values.classId) checkScope(db, user, '', subjectId, values.classId)
  const payload = { kind, question, studentId, subjectId, classId, values }
  const now = new Date()
  const { fields, hint, change } = tools[kind][1]({ db, user, ...payload, now })
  const form = { ...tool, fields, hint }
  if (stage === 'form') return form
  if (
    !change ||
    fields.some((f) => !f.optional && !f.value) ||
    Object.keys(values).some((k) => !fields.some((f) => f.name === k))
  ) {
    if (stage === 'confirm') throw stale()
    throw new RequestError(hint || 'Complete the required details and check your changes.')
  }
  if (stage === 'review') {
    const expires = now.getTime() + validity
    const stamp = expires + '.' + randomBytes(16).toString('hex')
    const token = stamp + '.' + signature(db, auth, payload, change, stamp)
    return {
      ...form,
      review: { token, rows: change.rows, warning: change.warning, success: change.success, expires },
    }
  }
  if (typeof token !== 'string' || !/^\d{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token)) throw stale()
  const [expiry, nonce, proof] = token.split('.')
  if (
    Number(expiry) <= now.getTime() ||
    !timingSafeEqual(
      Buffer.from(proof),
      Buffer.from(signature(db, auth, payload, change, expiry + '.' + nonce)),
    )
  )
    throw stale()
  db.prepare('DELETE FROM assistant_used WHERE expires<=?').run(now.getTime())
  if (
    !db.prepare('INSERT OR IGNORE INTO assistant_used(proof,expires) VALUES(?,?)').run(proof, Number(expiry))
      .changes
  )
    throw stale()
  return change
}
