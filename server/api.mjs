import { readChat, edit as editContact } from './contact.mjs'
import { edit as editUpdates } from './planner.mjs'
import { edit as editQuizzes } from './quizzes.mjs'
import { readFamily } from './family.mjs'
import { editFeedback, downloadChildFile } from './coursework.mjs'
import { editChildLeave } from './leave.mjs'
import { edit as editWorkbooks } from './workbooks.mjs'
import { edit as editSettings } from './settings.mjs'
import { edit as editOnline } from './online.mjs'
import { edit as editCampus } from './campus.mjs'
import { edit as editPublications } from './publications.mjs'
import { edit as editEnrollment } from './enrollment.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { editOwnAccount, editRecord } from './records.mjs'
import { readState } from './state.mjs'
import { editTeaching } from './teaching.mjs'
import { editMessage, readThread } from './messages.mjs'
import { editLeave } from './leave.mjs'
import { downloadFile, editCoursework, editSubmission } from './coursework.mjs'
import { RequestError, checkCredentials, field } from './validation.mjs'

const officeEditors = {
  chat: editContact,
  meetings: editContact,
  updates: editUpdates,
  quizzes: editQuizzes,
  attempts: editQuizzes,
  admissions: editEnrollment,
  promotions: editEnrollment,
  notices: editPublications,
  certificates: editPublications,
  rooms: editCampus,
  stays: editCampus,
  vacancies: editCampus,
  applicants: editCampus,
  visitors: editCampus,
  online: editOnline,
  branding: editSettings,
  reminders: editSettings,
  workbooks: editWorkbooks,
}

const lifetime = 12 * 60 * 60
const hash = (token) => createHash('sha256').update(token).digest('hex')

async function readBody(req, path) {
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    throw new RequestError('Cross-site requests are not allowed.', 403)
  }
  if (
    req.method === 'DELETE' &&
    !/^\/api\/(fees|payments|adjustments|payroll|events|coursework|admissions|notices|certificates|rooms|stays|visitors|applicants|vacancies|quizzes|updates|feedback)\//.test(
      path,
    )
  )
    return {}
  if (req.method === 'DELETE' && !req.headers['content-type']) return {}
  if (path === '/api/logout' && req.headers['content-length'] === '0') return {}
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError('Please send a JSON request.', 415)
  }
  // One 3 MiB file expands to 4 MiB in base64. Keep the normal limit for all other routes.
  const limit =
    path === '/api/workbooks'
      ? 1024 * 1024
      : 128 * 1024 + (/^\/api\/(?:coursework|submissions)(?:\/|$)/.test(path) ? 4 * 1024 * 1024 : 0)
  let text = ''
  if (req.body !== undefined) {
    text = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    if (text.length > limit) throw new RequestError('Request is too large.', 413)
  } else {
    req.setEncoding('utf8')
    for await (const chunk of req) {
      text += chunk
      if (text.length > limit) throw new RequestError('Request is too large.', 413)
    }
  }
  let obj
  try {
    obj = JSON.parse(text || '{}')
  } catch {
    throw new RequestError('Invalid JSON.')
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new RequestError('Expected a JSON object.')
  return obj
}

function session(db, req, res) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)classwell_auth=([0-9a-f]{64})(?:;|$)/)?.[1]
  const tokenHash = hash(token || '')
  const current = db
    .prepare(
      `
    SELECT u.id,u.role,s.expires FROM sessions s JOIN users u ON u.id=s.userId
    WHERE s.tokenHash=? AND s.expires>?
  `,
    )
    .get(tokenHash, Date.now())
  let expires = current?.expires
  return {
    current,
    state(demo, userId, feeSessionId) {
      const state = readState(db, demo, userId, feeSessionId)
      if (state.user) state.sessionExpiresAt = expires
      return state
    },
    tokenHash,
    change(userId) {
      db.prepare('DELETE FROM sessions WHERE tokenHash=? OR expires<=?').run(tokenHash, Date.now())
      const nextToken = userId ? randomBytes(32).toString('hex') : ''
      if (userId) {
        expires = Date.now() + lifetime * 1000
        db.prepare('INSERT INTO sessions (tokenHash,userId,expires) VALUES (?,?,?)').run(
          hash(nextToken),
          userId,
          expires,
        )
      }
      const secure = req.socket?.encrypted || req.headers['x-forwarded-proto']?.split(',')[0] === 'https'
      res.setHeader(
        'Set-Cookie',
        `classwell_auth=${nextToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${userId ? lifetime : 0}${secure ? '; Secure' : ''}`,
      )
      return userId
    },
  }
}

function login(db, failures, input) {
  const email = field(input.email, 'Email', true, 254).toLowerCase()
  const user = db.prepare('SELECT id,password,role FROM users WHERE email=?').get(email)
  if (!checkCredentials(db, user, input.password, { failures, email, role: input.role })) {
    throw new RequestError('The sign-in details are incorrect.', 401)
  }
  return user.id
}

export function createApi(db, demo, failures = new Map(), files) {
  return async function api(req, res, path) {
    const method = req.method
    if (path === '/api/demo') throw new RequestError('Demo access is disabled.', 403)
    const input = method === 'GET' ? {} : await readBody(req, path)
    const auth = session(db, req, res)
    let userId = auth.current?.id
    if (method === 'GET' && path === '/api/state') return auth.state(demo, userId)
    if (method === 'POST' && path === '/api/logout') {
      userId = auth.change(null)
    } else if (method === 'POST' && path === '/api/login') {
      userId = auth.change(login(db, failures, input))
    } else {
      if (!userId) throw new RequestError('Please sign in to continue.', 401)
      if (method === 'POST' && path === '/api/account') {
        editOwnAccount(db, userId, auth.tokenHash, input)
      } else {
        const family = path.match(/^\/api\/family\/(STU-\d+)(?:\/(ACY-\d+))?$/)
        if (family && method === 'GET') return readFamily(db, auth.current, family[1], family[2])
        const attachment = path.match(/^\/api\/childfiles\/(STU-\d+)\/((?:ANS|CWK)-\d+)$/)
        if (attachment && method === 'GET')
          return downloadChildFile(db, auth.current, attachment[1], attachment[2], files)
        const route = path.match(/^\/api\/([a-z]+)(?:\/([A-Z]+-\d+))?$/)
        if (!route) throw new RequestError('Unknown endpoint.', 404)
        const [, collection, id] = route
        const { role } = auth.current
        const portalRoles = {
          register: ['teacher'],
          marks: ['teacher'],
          coursework: ['teacher'],
          submissions: ['student'],
          files: ['teacher', 'student'],
          messages: ['teacher', 'parent'],
          leave: ['teacher', 'admin', 'student'],
          myfees: ['student'],
          online: ['admin', 'student', 'parent'],
          feedback: ['teacher'],
          childleave: ['parent'],
          updates: ['teacher'],
          quizzes: ['teacher'],
          attempts: ['student'],
          meetings: ['parent', 'teacher'],
          chat: ['teacher', 'student'],
        }
        if (Object.hasOwn(portalRoles, collection)) {
          if (!portalRoles[collection].includes(role)) throw new RequestError('Access denied.', 403)
        } else if (role !== 'admin') throw new RequestError('Administrator access required.', 403)
        if (method === 'GET' && id) {
          if (collection === 'chat') return readChat(db, auth.current, id)
          if (collection === 'files') return downloadFile(db, auth.current, id, files)
          if (collection === 'messages') return readThread(db, auth.current, id)
          if (collection === 'fees' || collection === 'myfees') return auth.state(demo, userId, id)
        }
        if (['files', 'myfees'].includes(collection)) throw new RequestError('Method not allowed.', 405)
        const allowed = id ? ['PATCH', 'DELETE'] : ['POST']
        if (!allowed.includes(method)) throw new RequestError('Method not allowed.', 405)
        if (collection === 'coursework') editCoursework(db, auth.current, method, id, input, files)
        else if (collection === 'submissions') editSubmission(db, auth.current, method, id, input, files)
        else if (collection === 'register' || collection === 'marks')
          editTeaching(db, userId, method, collection, id, input)
        else if (collection === 'messages') editMessage(db, auth.current, method, collection, id, input)
        else if (collection === 'childleave') editChildLeave(db, auth.current, method, id, input)
        else if (collection === 'feedback') editFeedback(db, auth.current, method, id, input)
        else if (collection === 'leave') editLeave(db, auth.current, method, collection, id, input)
        else if (Object.hasOwn(officeEditors, collection)) {
          await officeEditors[collection](db, auth.current, method, collection, id, input)
        } else editRecord(db, method, collection, id, input)
        if (['fees', 'payments', 'adjustments', 'transactions'].includes(collection)) {
          return auth.state(demo, userId, input.sessionId)
        }
      }
    }
    return auth.state(demo, userId)
  }
}
