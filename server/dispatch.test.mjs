import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createECDH, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { BlobPreconditionFailedError } from '@vercel/blob'
import { openDatabase } from './database.mjs'
import { editRecord } from './records.mjs'
import { edit as tracking } from './connect.mjs'
import { edit, read, schedule, arrivals, claim, deliver } from './dispatch.mjs'
import { validateSubscription, commitDispatch } from './dispatch-delivery.mjs'

const admin = { id: 'ADM-001', role: 'admin' }
const parent = { id: 'PAR-001', role: 'parent' }
const teacher = { id: 'TCH-001', role: 'teacher' }
const student = { id: 'STU-001', role: 'student' }
const other = { id: 'PAR-002', role: 'parent' }
const date = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
function setup(t) {
  const hash = '0'.repeat(32) + ':' + '0'.repeat(128)
  const db = openDatabase({
    demo: true,
    dbPath: ':memory:',
    bootstrap: { admin: hash, parent: hash, teacher: hash, student: hash },
  })
  t.after(() => db.close())
  const view = (user) => read(db, user).dispatch
  const post = (user, action, input = {}) => edit(db, user, 'POST', 'dispatch', null, { action, ...input })
  const entries = (user, topic) => view(user).items.filter((s) => s.topic === topic)
  const session = db.prepare('SELECT id FROM academic_sessions WHERE active=1').get().id
  const homework = (days) =>
    db
      .prepare(
        `INSERT INTO coursework(id,teacherId,sessionId,classId,subjectId,type,title,details,dueDate,createdAt)
 VALUES('HW-1','TCH-001',?,'CLS-001','SUB-001','homework','Algebra','Practice',?,?)`,
      )
      .run(session, date(days), new Date().toISOString())
  return { db, view, post, entries, session, homework }
}

test('recipient preferences and simulated delivery are private, rate limited and revocable', async (t) => {
  const { db, view, post, entries } = setup(t)
  const staff = { role: 'admin', id: 'OFC-001' }
  assert.equal(view(staff), undefined)
  assert.throws(() => post(staff, 'run'), { status: 403 })
  assert.throws(() => post(parent, 'run'), { status: 403 })
  assert.throws(() => post(admin, 'school', { enabled: true, previous: false }), { status: 409 })
  assert.throws(() => post(student, 'settings', { lead: 30, revision: 0 }), { status: 400 })
  post(student, 'settings', { revision: 0, email: true, push: true, monthly: true })
  assert.equal(view(student).preferences.monthly, undefined)
  assert.throws(() => post(student, 'settings', { revision: 0 }), { status: 409 })
  post(student, 'test')
  assert.throws(() => post(student, 'test'), { status: 429 })
  assert.deepEqual(claim(db), [])
  const [item] = entries(student, 'test')
  assert.equal(item.mailStatus, 'Demo')
  assert.equal(item.pushStatus, 'Demo')
  assert.equal(item.seen, false)
  assert.equal(view(teacher).items.length, 0)
  assert.equal(view(teacher).outbox, undefined)
  assert.equal(view(admin).outbox[0].total, 1)
  let sent = false
  await deliver(db, [{ topic: 'test', channel: 'email' }], {
    fetcher: () => {
      sent = true
    },
  })
  assert.equal(sent, false)
  post(student, 'seen')
  assert.equal(entries(student, 'test')[0].seen, true)
  db.prepare('UPDATE users SET email=? WHERE id=?').run('new@example.invalid', student.id)
  assert.equal(view(student).preferences.email, false)
  assert.equal(view(student).preferences.push, false)
})

test('deadlines respect class, subject, active session, submission, early and due-day boundaries', (t) => {
  const { db, post, view, entries, homework } = setup(t)
  homework(1)
  schedule(db)
  post(admin, 'run')
  assert.equal(entries(student, 'homework').length, 1)
  assert.equal(entries(parent, 'homework').length, 1)
  assert.equal(entries(other, 'homework').length, 0)
  assert.match(view(teacher).deadlines[0].detail, /28 outstanding/)
  post(parent, 'settings', { revision: 0, homework: false })
  assert.deepEqual(view(parent).deadlines, [])
  db.prepare(
    "INSERT INTO submissions(id,courseworkId,studentId,details,submittedAt) VALUES('S-1','HW-1','STU-001','Done',?)",
  ).run(new Date().toISOString())
  assert.deepEqual(view(student).deadlines, [])
  assert.match(view(teacher).deadlines[0].detail, /27 outstanding/)
  schedule(db, Date.now() + 86400000)
  assert.equal(entries(student, 'homework').length, 1)
  assert.equal(entries(parent, 'homework').length, 1)
  assert.equal(entries(teacher, 'homework').length, 2)
  db.exec("DELETE FROM teacher_subjects WHERE teacherId='TCH-001'")
  assert.equal(entries(teacher, 'homework').length, 0)
  assert.equal(entries(student, 'homework').length, 0)
})

test('opt-in parent reports use complete UTC periods, count only graded exams and revoke on unlink', (t) => {
  const { db, post, view, entries, session } = setup(t)
  const period = view(parent).periods.find((p) => p.kind === 'weekly')
  assert.equal(new Date(period.from).getUTCDay(), 1)
  assert.equal(new Date(period.until).getUTCDay(), 0)
  const attendance = db.prepare("INSERT INTO attendance VALUES(?,?,'CLS-001','STU-001',?)")
  attendance.run(session, period.from, 'late')
  attendance.run(session, period.until, 'excused')
  const exam = db.prepare("INSERT INTO exams VALUES(?,?,'CLS-001','SUB-001','Math',?,'13:30',50)")
  exam.run('EX-1', session, period.from)
  exam.run('EX-2', session, period.until)
  db.prepare("INSERT INTO exam_results VALUES('EX-1','STU-001',45)").run()
  schedule(db)
  assert.equal(entries(parent, 'weekly').length, 0)
  post(parent, 'settings', { revision: 0, weekly: true, monthly: true })
  schedule(db)
  const [item] = entries(parent, 'weekly')
  assert.match(item.detail, /Attendance 1\/1 days/)
  assert.match(item.detail, /90% \(1 graded\)/)
  assert.equal(entries(parent, 'weekly').length, 1)
  assert.equal(entries(parent, 'monthly').length, 1)
  assert.equal(entries(other, 'weekly').length, 0)
  assert.equal(view(student).periods, undefined)
  db.prepare('DELETE FROM parent_students WHERE parentId=?').run(parent.id)
  assert.deepEqual(view(parent).periods, [])
  assert.deepEqual(view(parent).items, [])
})

test('current publication audiences and reminder policies apply to notification delivery', (t) => {
  const { db, post, entries, session } = setup(t)
  db.prepare("INSERT INTO notices VALUES('N1','Training','Staff','teacher',?,NULL)").run(date(0))
  db.prepare("INSERT INTO fees VALUES('F1',?,'STU-001','Class trip',?,2500)").run(session, date(1))
  post(student, 'settings', { revision: 0, email: true })
  post(parent, 'settings', { revision: 0, fees: false })
  schedule(db)
  assert.equal(entries(teacher, 'notices').length, 1)
  assert.equal(entries(student, 'notices').length, 0)
  assert.equal(entries(parent, 'fees').length, 0)
  assert.equal(entries(student, 'fees').length, 1)
  db.exec("UPDATE notices SET audience='parent'")
  assert.equal(entries(teacher, 'notices').length, 0)
  db.prepare("INSERT INTO payments VALUES('PAY-1','F1',?,2500,'cash',0)").run(date(0))
  claim(db)
  assert.equal(entries(student, 'fees')[0].mailStatus, 'Skipped')
  schedule(db, Date.now() + 86400000)
  assert.equal(entries(student, 'fees').length, 1)
})

test('stop alerts require active trips, precise GPS or staff confirmation and current family links', (t) => {
  const { db, view, post, entries } = setup(t)
  const add = (collection, input) => editRecord(db, 'POST', collection, null, input)
  add('vehicles', { name: 'Yellow', plate: 'TEST-123', capacity: 30 })
  add('routes', { name: 'Park', vehicleId: 'VEH-001', stops: [{ name: 'North' }] })
  const place = { routeId: 'RTE-001', stopId: 'STP-001' }
  add('riders', { studentId: student.id, ...place })
  const zone = { ...place, lat: 30.1234, lon: 50.9876, radius: 100 }
  assert.throws(() => post(parent, 'pin', zone), { status: 403 })
  assert.throws(() => post(admin, 'pin', { ...zone, radius: 49 }), { status: 400 })
  post(admin, 'pin', zone)
  assert.equal(view(admin).sites[0].radius, 100)
  assert.equal(view(parent).sites, undefined)
  const fix = {
    action: 'start',
    lease: randomUUID(),
    vehicleId: 'VEH-001',
    latitude: 32,
    longitude: zone.lon,
    accuracy: 10,
    capturedAt: Date.now() - 1000,
  }
  tracking(db, admin, 'PATCH', 'tracking', place.routeId, fix)
  const check = () => arrivals(db, place.routeId)
  check()
  assert.equal(entries(parent, 'arrival').length, 0)
  db.prepare('UPDATE bus_positions SET latitude=?,accuracy=350').run(zone.lat)
  check()
  assert.equal(entries(parent, 'arrival').length, 0)
  db.exec('UPDATE bus_positions SET accuracy=10')
  check()
  check()
  assert.equal(entries(parent, 'arrival').length, 1)
  assert.equal(entries(other, 'arrival').length, 0)
  const record = { ...place, event: 'pickup', studentId: student.id, tripId: view(admin).events[0].tripId }
  assert.throws(() => post(admin, 'trip', { ...record, event: 'arrival' }), { status: 409 })
  assert.throws(() => post(parent, 'trip', record), { status: 403 })
  assert.throws(() => post(admin, 'trip', { ...record, studentId: 'STU-002' }), { status: 409 })
  post(admin, 'trip', record)
  assert.equal(entries(parent, 'pickup').length, 1)
  assert.throws(() => post(admin, 'trip', record), { status: 409 })
  post(parent, 'settings', { revision: 0, dropoff: false })
  post(admin, 'trip', { ...record, event: 'dropoff' })
  assert.equal(entries(parent, 'dropoff').length, 0)
  db.prepare('UPDATE bus_positions SET updatedAt=?').run(Date.now() - 76000)
  assert.throws(() => post(admin, 'trip', record), { status: 409 })
  db.exec('DELETE FROM riders')
  assert.equal(entries(parent, 'pickup').length, 0)
  post(admin, 'clear', place)
  assert.deepEqual(view(admin).sites, [])
})

test('live channels require school activation and opt-in, use safe endpoints and mock provider receipts', async (t) => {
  const { db, post, view, entries } = setup(t)
  const pair = createECDH('prime256v1')
  const publicKey = pair.generateKeys().toString('base64url')
  const env = {
    SCHOOL_URL: 'https://school.example',
    VAPID_SUBJECT: 'mailto:test@school.example',
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: pair.getPrivateKey().toString('base64url'),
    EMAIL_FROM: 'Classwell <test@school.example>',
    RESEND_API_KEY: 'mock',
  }
  const old = { ...process.env }
  Object.assign(process.env, env)
  t.after(() => {
    for (const key in env) {
      if (old[key] === undefined) delete process.env[key]
      else process.env[key] = old[key]
    }
  })
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/mock',
    keys: { p256dh: publicKey, auth: randomBytes(16).toString('base64url') },
  }
  assert.throws(() => validateSubscription({ ...sub, endpoint: 'https://invalid.example/test' }), {
    status: 400,
  })
  db.exec("UPDATE school SET mode='live'")
  assert.equal(view(student).email, 'Paused')
  assert.throws(() => post(student, 'settings', { revision: 0, email: true }), { status: 400 })
  post(admin, 'school', { previous: false, enabled: true })
  assert.equal(view(student).push, 'Live')
  post(student, 'settings', { revision: 0, email: true, push: true, subscription: sub })
  post(student, 'test')
  const jobs = claim(db)
  assert.equal(jobs.length, 2)
  assert.equal(claim(db).length, 0)
  let email, push
  await deliver(db, jobs, {
    fetcher: async (_, args) => {
      email = args
      return { ok: true, json: async () => ({ id: 'mock' }) }
    },
    pusher: async (_, body) => {
      push = body
      throw Object.assign(new Error('Gone'), { statusCode: 410 })
    },
  })
  assert.match(email.headers['Idempotency-Key'], /^classwell-[a-f0-9]{64}$/)
  assert.match(email.body, /https:\/\/school.example\/#dispatch/)
  assert.ok(!push.includes('STU-001'))
  assert.equal(view(student).device, false)
  assert.equal(entries(student, 'test')[0].mailStatus, 'Accepted')
  assert.equal(entries(student, 'test')[0].pushStatus, 'Expired')
  assert.ok(!JSON.stringify(view(student)).includes(sub.keys.auth))
  assert.ok(!JSON.stringify(view(student)).includes(env.VAPID_PRIVATE_KEY))
})

test('Vercel receipt persistence retries conflicting snapshots without repeating delivery', async (t) => {
  const { db, post } = setup(t)
  // Build a fake saved claim with no provider credentials or external traffic.
  post(parent, 'settings', { revision: 0, email: true })
  post(parent, 'test')
  db.exec("UPDATE dispatch_items SET mailStatus='Submitting'")
  const dir = await mkdtemp(join(tmpdir(), 'dispatch-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'school.sqlite')
  db.prepare('VACUUM INTO ?').run(path)
  let saved = gzipSync(await readFile(path)),
    saves = 0,
    sends = 0
  const job = {
    ...db.prepare('SELECT id,userId,code,topic FROM dispatch_items').get(),
    channel: 'email',
    email: 'test@example.invalid',
  }
  const config = {
    key: 'test',
    folder: dir,
    demo: false,
    load: async () => ({ stream: saved, blob: { etag: String(saves) } }),
    save: async (_key, data, opts) => {
      assert.equal(opts.ifMatch, String(saves))
      if (saves++ === 0) throw new BlobPreconditionFailedError()
      saved = data
    },
  }
  const mock = {
    fetcher: async () => {
      sends++
      return { ok: true, json: async () => ({ id: 'mock' }) }
    },
  }
  await commitDispatch([job], { ...config, demo: true }, mock)
  assert.equal(sends, 0)
  await commitDispatch([job], config, mock)
  assert.equal(sends, 1)
  assert.equal(saves, 2)
  await writeFile(path, gunzipSync(saved))
  const final = new DatabaseSync(path)
  try {
    assert.equal(final.prepare('SELECT mailStatus FROM dispatch_items').get().mailStatus, 'Accepted')
  } finally {
    final.close()
  }
})

test('published exam changes and released quizzes honor independent family channels without sending grades', (t) => {
  const { db, session, entries, post } = setup(t)
  assert.throws(
    () => post(parent, 'settings', { revision: 0, routing: { study: { email: true, push: true } } }),
    { status: 400 },
  )
  post(parent, 'settings', {
    revision: 0,
    push: true,
    email: true,
    routing: { results: { email: true, push: false } },
  })
  post(student, 'settings', { revision: 0, push: true, email: true })
  db.prepare("INSERT INTO exams VALUES('EX-1',?,'CLS-001','SUB-001','Math',?,'13:30',50)").run(
    session,
    date(0),
  )
  db.prepare("INSERT INTO exam_results VALUES('EX-1','STU-001',45)").run()
  claim(db)
  const first = entries(parent, 'results')[0]
  assert.equal(first.target, 'assessment')
  assert.equal(first.mailStatus, 'Demo')
  assert.equal(first.pushStatus, 'Off')
  assert.doesNotMatch(first.detail, /45/)
  assert.equal(entries(student, 'results')[0].pushStatus, 'Off')
  assert.equal(entries(other, 'results').length, 0)
  db.exec('UPDATE exam_results SET marks=marks')
  claim(db)
  assert.equal(entries(parent, 'results').length, 1)
  db.exec('UPDATE exam_results SET marks=44')
  post(parent, 'settings', { revision: 1, routing: { results: { email: false, push: true } } })
  claim(db)
  assert.equal(entries(parent, 'results').length, 2)
  assert.equal(entries(parent, 'results')[0].pushStatus, 'Demo')
  db.prepare(
    "INSERT INTO quizzes VALUES('Q-1','TCH-001','CLS-001','SUB-001',?,'Test',NULL,'closed',2,'[]')",
  ).run(session)
  db.prepare("INSERT INTO quiz_attempts VALUES('A-1','Q-1','STU-001','[]',1,?)").run(new Date().toISOString())
  schedule(db)
  assert.equal(entries(student, 'results').length, 2)
  db.exec("UPDATE quizzes SET status='released'")
  claim(db)
  assert.equal(entries(parent, 'results')[0].target, 'quizzes')
  assert.equal(entries(student, 'results').length, 3)
  db.exec("DELETE FROM parent_students WHERE parentId='PAR-001'")
  assert.deepEqual(entries(parent, 'results'), [])
})

test('study reminders are optional, student-only and stop for completed or deleted tasks', (t) => {
  const { db, entries, post } = setup(t)
  db.prepare(
    "INSERT INTO study_plans VALUES('TASK-1','STU-001','Read chapter 1','Math',?,'12:00',30,'',0)",
  ).run(date(1))
  schedule(db)
  assert.deepEqual(entries(student, 'study'), [])
  post(student, 'settings', {
    revision: 0,
    study: true,
    studyLead: 1,
    email: true,
    push: true,
    routing: { study: { email: true, push: false } },
  })
  schedule(db)
  claim(db)
  assert.equal(entries(student, 'study').length, 1)
  assert.equal(entries(student, 'study')[0].mailStatus, 'Demo')
  assert.equal(entries(student, 'study')[0].pushStatus, 'Off')
  assert.deepEqual(entries(parent, 'study'), [])
  schedule(db, Date.now() + 86400000)
  assert.equal(entries(student, 'study').length, 2)
  db.exec('UPDATE study_plans SET done=1')
  claim(db)
  assert.deepEqual(entries(student, 'study'), [])
  assert.equal(
    db.prepare("SELECT mailStatus FROM dispatch_items WHERE topic='study' ORDER BY id DESC").get().mailStatus,
    'Skipped',
  )
  db.exec('DELETE FROM study_plans')
  schedule(db)
  assert.deepEqual(entries(student, 'study'), [])
})
