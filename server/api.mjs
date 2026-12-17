import { tools as insightTools } from './growth.mjs'
import * as extensions from './extensions.mjs'
import * as fleet from './fleet.mjs'
import * as assessment from './assessment.mjs'
import * as wellbeing from './wellbeing.mjs'
import * as personnel from './personnel.mjs'
import * as purchasing from './purchasing.mjs'
import * as carry from './carry.mjs'
import * as transcripts from './transcripts.mjs'
import * as graduates from './graduates.mjs'
import * as network from './network.mjs'
import { sessionToken, services, schoolServices, siteId } from './school-scope.mjs'
import * as policy from './policy.mjs'
import * as transporters from './transporters.mjs'
import * as transportReports from './transport-reports.mjs'
import * as showcase from './showcase.mjs'
import * as assistant from './assistant.mjs'
import { prepare } from './assistant-actions.mjs'
import * as mentor from './mentor.mjs'
import * as studio from './studio.mjs'
import * as dispatch from './dispatch.mjs'
import * as treasury from './treasury.mjs'
import * as security from './security.mjs'
import * as intake from './intake.mjs'
import * as settlement from './settlement.mjs'
import * as registry from './registry.mjs'
import * as studentlife from './studentlife.mjs'
import * as connect from './connect.mjs'
import * as faculty from './faculty.mjs'
import * as checkin from './checkin.mjs'
import * as care from './care.mjs'
import * as control from './control.mjs'
import * as spending from './spending.mjs'
import { listAudit, trace } from './audit.mjs'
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
  fleet: fleet.edit,
  assessment: assessment.edit,
  wellbeing: wellbeing.edit,
  personnel: personnel.edit,
  purchasing: purchasing.edit,
  carry: carry.edit,
  graduates: graduates.edit,
  network: network.edit,
  policy: policy.edit,
  transporters: transporters.edit,
  transportreports: transportReports.edit,
  goals: mentor.edit,
  counseling: mentor.edit,
  rubrics: studio.edit,
  dispatch: dispatch.edit,
  budgets: treasury.edit,
  transferspay: treasury.edit,
  wallets: treasury.edit,
  site: registry.edit,
  transfers: registry.edit,
  alumni: registry.edit,
  branches: registry.edit,
  studyplans: studentlife.edit,
  portfolios: studentlife.edit,
  scholarships: studentlife.edit,
  clubs: studentlife.edit,
  reservations: studentlife.edit,
  badges: studentlife.edit,
  lessons: connect.edit,
  discussions: connect.edit,
  replies: connect.edit,
  tracking: connect.edit,
  questions: faculty.edit,
  papers: faculty.edit,
  syllabus: faculty.edit,
  recommendations: faculty.edit,
  checkin: checkin.edit,
  generate: checkin.edit,
  substitutes: checkin.edit,
  concerns: care.edit,
  consents: care.edit,
  safety: care.edit,
  alerts: care.edit,
  accessroles: control.edit,
  officers: control.edit,
  expenses: spending.edit,
  expensepolicy: spending.edit,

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
    !/^\/api\/(classes|subjects|students|teachers|parents|goals|counseling|rubrics|intakefile|budgets|transferspay|wallets|fees|payments|adjustments|payroll|events|coursework|admissions|site|transfers|alumni|branches|studyplans|portfolios|scholarships|clubs|reservations|badges|lessons|discussions|replies|tracking|questions|papers|syllabus|recommendations|checkin|generate|substitutes|concerns|consents|safety|alerts|accessroles|officers|expenses|expensepolicy|notices|certificates|rooms|stays|visitors|applicants|vacancies|quizzes|updates|feedback)\//.test(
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
    path === '/api/workbooks' || path === '/api/extensions'
      ? 1024 * 1024
      : 128 * 1024 +
        (/^\/api\/(?:coursework|submissions|lectures|apply|intake|assessment)(?:\/|$)/.test(path)
          ? 4 * 1024 * 1024
          : 0)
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

function session(db, req, res, code) {
  const cookie = network.cookieName(code)
  const token = sessionToken(req, code)
  const tokenHash = hash(token || '')
  const current = db
    .prepare(
      `
    SELECT u.id,u.role,u.name,s.expires,a.roleId AS staffRoleId FROM sessions s JOIN users u ON u.id=s.userId
    LEFT JOIN office_selections a ON s.tokenHash=a.tokenHash AND s.userId=a.userId
    WHERE s.tokenHash=? AND s.expires>? AND (u.role<>'transporter' OR EXISTS (SELECT 1 FROM transporter_accounts a WHERE a.userId=u.id AND a.enabled=1))
  `,
    )
    .get(tokenHash, Date.now())
  let expires = current?.expires
  return {
    current,
    state(demo, userId, feeSessionId) {
      const state = readState(db, demo, userId, feeSessionId, current?.staffRoleId)
      if (state.user) state.sessionExpiresAt = expires
      return state
    },
    tokenHash,
    change(userId) {
      if (current) current.staffRoleId = null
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
        `${cookie}=${nextToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${userId ? lifetime : 0}${secure ? '; Secure' : ''}`,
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
  if (
    db.prepare('SELECT 1 FROM inactive_students WHERE studentId=?').get(user.id) ||
    (user.role === 'transporter' && !transporters.enabled(db, user.id)) ||
    (user.id.startsWith('OFC-') &&
      !db.prepare('SELECT 1 FROM office_members WHERE userId=? AND enabled=1').get(user.id))
  )
    throw new RequestError('The sign-in details are incorrect.', 401)
  security.verifyLogin(db, user.id, input.code)
  return user.id
}

async function notify(db, files, user, onlySOS = false) {
  const jobs = dispatch.claim(db, user, onlySOS)
  if (!jobs.length) return
  if (files?.afterDispatch) files.afterDispatch(jobs, siteId(db))
  else await dispatch.deliver(db, jobs)
}

async function runSchoolJobs(db, hooks) {
  db.prepare('DELETE FROM portfolio_links WHERE expires<=?').run(Date.now())
  db.prepare('DELETE FROM auth_email WHERE expires<=?').run(Date.now())
  db.prepare('DELETE FROM auth_pending WHERE expires<=?').run(Date.now())
  const jobs = [
    ['payments', () => settlement.runDue(db)],
    ['payroll', () => treasury.runDue(db)],
    [
      'notifications',
      async () => {
        dispatch.schedule(db)
        await notify(db, hooks)
      },
    ],
  ]
  const failed = []
  for (const [label, execute] of jobs) {
    try {
      await execute()
    } catch {
      console.warn('Scheduled task failed', label)
      failed.push(label)
    }
  }
  const completed = jobs.length - failed.length
  try {
    await extensions.runScheduled(db)
  } catch {
    failed.push('school operations')
  }
  return { completed, failed }
}

export function createApi(db, demo, failures = new Map(), files, code = '', hooks = files) {
  return async function api(req, res, path) {
    // Stripe sets a target URL, not custom headers. Authenticate against
    // the selected school's own webhook secret after opening its database.
    const querySchool =
      !code && (path === '/api/stripehook' || path === '/api/daily')
        ? new URL(req.url || '/', 'https://classwell.invalid').searchParams.get('school')
        : null
    if (!code && (querySchool !== null || req.headers['x-classwell-school'])) {
      const header = network.schoolCode(req)
      const site =
        querySchool === null ? header : network.schoolCode({ headers: { 'x-classwell-school': querySchool } })
      if (!site || (header && header !== site)) throw new RequestError('Invalid school link.', 400)
      return network.withSchool(db, site, async (child) =>
        createApi(child, demo, failures, undefined, site, hooks)(req, res, path),
      )
    }
    let method = req.method
    if (path === '/api/demo') throw new RequestError('Sample account access is disabled.', 403)
    if (method === 'POST' && path === '/api/stripehook') return settlement.webhook(db, req)
    if (method === 'GET' && path === '/api/daily') {
      const token = services(db).CRON_SECRET
      if (!token || req.headers.authorization !== 'Bearer ' + token)
        throw new RequestError('Scheduled job authorization required.', 403)
      // An optional frequent check processes only transport escalations for
      // the selected school. It never starts payments, payroll or other jobs.
      const task = new URL(req.url || '/', 'https://classwell.invalid').searchParams.get('task')
      if (task === 'sos') {
        await notify(db, hooks, undefined, true)
        return { completed: 1, failed: [] }
      }
      if (task !== null) throw new RequestError('Unknown scheduled task.', 400)
      const report = await runSchoolJobs(db, hooks)
      if (!siteId(db)) {
        const schools = db.prepare('SELECT code FROM network_schools WHERE enabled=1 ORDER BY code').all()
        for (const { code: childCode } of schools) {
          if (schoolServices(childCode).RUN_DAILY !== 'true') continue
          const pending = []
          try {
            const summary = await network.withSchool(db, childCode, (child) =>
              runSchoolJobs(
                child,
                hooks?.afterDispatch ? { afterDispatch: (jobs) => pending.push(...jobs) } : undefined,
              ),
            )
            if (pending.length) hooks.afterDispatch(pending, childCode)
            report.completed += summary.completed
            if (summary.failed.length) report.failed.push(childCode)
          } catch {
            report.failed.push(childCode)
          }
        }
      }
      return report
    }
    let input = method === 'GET' ? {} : await readBody(req, path)
    if (method === 'POST' && path === '/api/terminal') return policy.terminal(db, req, input)
    if (method === 'POST' && path === '/api/verifytranscript') return transcripts.verify(db, input)
    const auth = session(db, req, res, code)
    if (
      auth.current &&
      policy.needsEnrollment(db, auth.current) &&
      !['/api/state', '/api/login', '/api/logout', '/api/security'].includes(path)
    )
      throw new RequestError('Set up two-step verification before continuing.', 403)
    if (method === 'POST' && path === '/api/assistant' && Object.hasOwn(input, 'stage')) {
      const plan = prepare(db, auth, input)
      if (input.stage !== 'confirm') return plan
      // The server rebuilt and verified this exact change from authorized records.
      // Run it through the original route, including checks, audit and notifications.
      method = plan.method
      path = '/api/' + plan.path
      input = plan.data
    }
    if (method === 'GET' && path === '/api/website') return registry.publicSite(db)
    if (method === 'POST' && path === '/api/exhibit') return showcase.exhibit(db, input)
    if (method === 'POST' && path === '/api/intake') return intake.track(db, input, req, files)
    if (method === 'POST' && path === '/api/recovery') return security.recover(db, input, demo, hooks)
    const actor =
      path === '/api/login'
        ? typeof input.email === 'string'
          ? db.prepare('SELECT id,name,role FROM users WHERE email=?').get(input.email.trim())
          : null
        : path === '/api/apply'
          ? null
          : auth.current
    if (actor?.id.startsWith('OFC-'))
      actor.roleName = db
        .prepare(
          'SELECT r.name FROM office_members m JOIN access_roles r ON r.id=coalesce(?,m.roleId) WHERE m.userId=?',
        )
        .get(actor.staffRoleId ?? null, actor.id)?.name
    return trace(
      db,
      actor,
      path === '/api/extensions' && extensions.registered(input.page) ? '/api/' + input.page : path,
      method,
      input,
      async () => {
        if (method === 'POST' && path === '/api/apply') return registry.applyPublic(db, input, req, files)
        let userId = auth.current?.id
        if (method === 'GET' && path === '/api/state') return auth.state(demo, userId)
        if (method === 'POST' && path === '/api/logout') {
          userId = auth.change(null)
        } else if (method === 'POST' && path === '/api/login') {
          userId = auth.change(login(db, failures, input))
        } else {
          if (!userId) throw new RequestError('Please sign in to continue.', 401)
          if (
            req.headers['x-classwell-role'] &&
            req.headers['x-classwell-role'] !== control.delegation(db, auth.current)?.roleId
          )
            throw new RequestError('Your active role changed. Reload this page and try again.', 409)
          if (method === 'POST' && path === '/api/insights')
            return insightTools(db, auth.current, input, extensions.context(db, auth.current), hooks)
          if (method === 'POST' && path === '/api/extensions') {
            await extensions.edit(db, auth.current, input)
            return auth.state(demo, userId)
          }
          if (method === 'POST' && path === '/api/switchrole') {
            auth.current.staffRoleId = control.switchRole(db, auth, input)
            return auth.state(demo, userId)
          }
          if (method === 'POST' && path === '/api/security') {
            if (input.action === 'disable' && policy.required(db, auth.current))
              throw new RequestError('The school requires two-step verification for your role.', 403)
            return security.manage(db, auth.current, auth.tokenHash, input)
          }
          if (method === 'POST' && path === '/api/account') {
            editOwnAccount(db, userId, auth.tokenHash, input)
          } else {
            const family = path.match(/^\/api\/family\/(STU-\d+)(?:\/(ACY-\d+))?$/)
            if (family && method === 'GET') return readFamily(db, auth.current, family[1], family[2])
            const attachment = path.match(/^\/api\/childfiles\/(STU-\d+)\/((?:ANS|CWK|HST|AUX)-\d+)$/)
            if (attachment && method === 'GET')
              return downloadChildFile(db, auth.current, attachment[1], attachment[2], files)
            const route = path.match(/^\/api\/([a-z]+)(?:\/([A-Z]+-\d+))?$/)
            if (!route) throw new RequestError('Unknown endpoint.', 404)
            const [, collection, id] = route
            const { role } = auth.current
            control.authorize(db, auth.current, collection, method, input, id)
            const portalRoles = {
              fleet: ['admin', 'transporter', 'parent'],
              assessment: ['admin', 'teacher', 'student', 'parent'],
              wellbeing: ['admin', 'student', 'parent'],
              goals: ['student'],
              counseling: ['student', 'teacher'],
              assistant: ['admin', 'teacher', 'student', 'parent'],
              coach: ['student', 'teacher'],
              webcheck: ['teacher'],
              rubrics: ['teacher'],
              lectures: ['student', 'teacher'],
              wallets: ['admin', 'student'],
              dispatch: ['admin', 'teacher', 'parent', 'student', 'transporter'],
              transportreports: ['admin', 'transporter'],
              studyplans: ['student'],
              portfolios: ['student'],
              showcase: ['student'],
              scholarships: ['admin', 'student'],
              clubs: ['admin', 'student'],
              reservations: ['admin', 'student'],
              badges: ['admin', 'teacher'],
              lessons: ['teacher'],
              discussions: ['teacher', 'student'],
              replies: ['teacher', 'student'],
              tracking: ['admin', 'parent', 'transporter'],
              questions: ['teacher'],
              papers: ['teacher'],
              syllabus: ['teacher'],
              recommendations: ['teacher'],
              checkin: ['admin', 'teacher', 'student'],
              substitutes: ['admin', 'teacher'],
              concerns: ['admin', 'student', 'parent'],
              consents: ['admin', 'parent'],
              safety: ['admin', 'parent'],
              alerts: ['admin', 'parent'],
              expenses: ['admin', 'teacher'],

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
            if (
              method === 'POST' &&
              collection === 'graduates' &&
              ['document', 'preview'].includes(input.action)
            )
              return transcripts.inspect(db, auth.current, input)
            if (collection === 'intakefile' && id) {
              const data = await intake.manage(db, auth.current, method, id, input, files)
              return method === 'GET' ? data : auth.state(demo, userId)
            }
            if (method === 'POST' && path === '/api/showcase') return showcase.manage(db, auth.current, input)
            if (method === 'POST' && path === '/api/assistant')
              return assistant.ask(db, auth.current, input, hooks, () => auth.state(demo, userId))
            if (method === 'POST' && path === '/api/coach') return mentor.coach(db, auth.current, input)
            if (method === 'POST' && path === '/api/lectures')
              return studio.lectures(db, auth.current, input, files)
            if (method === 'POST' && path === '/api/webcheck') return studio.webcheck(db, auth.current, input)
            if (method === 'POST' && path === '/api/audit') return listAudit(db, input)
            if (method === 'GET' && id) {
              if (['tracking', 'discussions', 'replies'].includes(collection))
                return connect.readDetail(db, auth.current, collection, id)
              if (collection === 'chat') return readChat(db, auth.current, id)
              if (collection === 'assessment' && id.startsWith('EVD-'))
                return assessment.downloadEvidence(db, auth.current, id, files)
              if (collection === 'files') return downloadFile(db, auth.current, id, files)
              if (collection === 'messages') return readThread(db, auth.current, id)
              if (collection === 'fees' || collection === 'myfees') return auth.state(demo, userId, id)
            }
            if (['files', 'myfees'].includes(collection)) throw new RequestError('Method not allowed.', 405)
            const allowed = id ? ['PATCH', 'DELETE'] : ['POST']
            if (!allowed.includes(method)) throw new RequestError('Method not allowed.', 405)
            if (collection === 'transactions') spending.checkLedger(db, id, input)
            if (collection === 'coursework') editCoursework(db, auth.current, method, id, input, files)
            else if (collection === 'submissions') editSubmission(db, auth.current, method, id, input, files)
            else if (collection === 'register' || collection === 'marks')
              editTeaching(db, userId, method, collection, id, input)
            else if (collection === 'messages') editMessage(db, auth.current, method, collection, id, input)
            else if (collection === 'childleave') editChildLeave(db, auth.current, method, id, input)
            else if (collection === 'feedback') editFeedback(db, auth.current, method, id, input)
            else if (collection === 'leave') editLeave(db, auth.current, method, collection, id, input)
            else if (Object.hasOwn(officeEditors, collection)) {
              await officeEditors[collection](db, auth.current, method, collection, id, input, req, files)
            } else editRecord(db, method, collection, id, input)
            if (
              [
                'tracking',
                'dispatch',
                'coursework',
                'notices',
                'meetings',
                'exams',
                'assessment',
                'quizzes',
                'studyplans',
                'marks',
                'fleet',
              ].includes(collection)
            ) {
              if (collection === 'tracking' && input.action !== 'stop') {
                dispatch.arrivals(db, id)
                await fleet.updateTraffic(db, id)
              }
              if (['coursework', 'notices'].includes(collection)) dispatch.schedule(db)
              if (collection === 'studyplans') dispatch.studyReminders(db, auth.current)
              await notify(db, hooks, auth.current, collection === 'fleet')
            }
            // The sharing client can use the same authorized, lease-free position as
            // GET without reopening the school database after every GPS update.
            if (collection === 'tracking' && input.action !== 'stop' && input.returnTracking === true) {
              const state = auth.state(demo, userId)
              return {
                tracking: connect.readDetail(db, auth.current, collection, id),
                dispatch: { events: state.dispatch?.events },
                fleet: state.fleet,
              }
            }
            if (['attendance', 'register'].includes(collection)) {
              const jobs = care.claimAlerts(db)
              if (jobs.length) {
                if (hooks?.afterAttendance) hooks.afterAttendance(jobs, siteId(db))
                else await care.deliverAlerts(db, jobs)
              }
            }
            if (
              ['fees', 'payments', 'adjustments', 'transactions'].includes(collection) ||
              (collection === 'expenses' && method === 'POST' && role === 'admin')
            ) {
              return auth.state(demo, userId, input.sessionId)
            }
          }
        }
        return auth.state(demo, userId)
      },
    )
  }
}
