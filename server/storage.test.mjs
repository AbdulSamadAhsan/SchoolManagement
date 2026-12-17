import { createHash as transcriptHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { accountFields } from './validation.mjs'
import { handler } from '../api/school.js'
import { BlobError, BlobPreconditionFailedError } from '@vercel/blob'

const roles = ['admin', 'teacher', 'student', 'parent']
const accounts = Object.fromEntries(
  roles.map((role, i) => [
    role,
    {
      email: role + '@classwell.example',
      password: 'TestX' + i,
    },
  ]),
)
const bootstrap = Object.fromEntries(
  roles.map((role) => [role, accountFields({ name: role, ...accounts[role] }).password]),
)

function snapshotStore() {
  const files = new Map()
  const storage = {
    demo: true,
    bootstrap,
    conflict: false,
    writes: 0,
    async load(key, opts) {
      assert.equal(opts.access, 'private')
      assert.equal(opts.useCache, false)
      const saved = files.get(key)
      return saved ? { stream: saved.data, blob: { etag: saved.etag } } : null
    },
    async remove(key) {
      assert.match(key, /^school\/seeded\/attachments\/[a-f0-9-]+$/)
      files.delete(key)
    },
    async save(key, data, opts) {
      assert.equal(opts.access, 'private')
      assert.equal(opts.ifMatch, files.get(key)?.etag)
      if (storage.conflict) throw new BlobPreconditionFailedError()
      const etag = String(++storage.writes)
      files.set(key, { data, etag })
      return { etag }
    },
  }
  function visitor(warmHandler) {
    const cookies = new Map()
    return async (
      path = 'state',
      body,
      expected = 200,
      method = body ? 'POST' : 'GET',
      extraHeaders = {},
    ) => {
      const req = {
        url: '/api/school?route=' + path,
        method,
        body,
        headers: {
          'content-type': 'application/json',
          'x-forwarded-proto': 'https',
          ...extraHeaders,
          cookie: Array.from(cookies)
            .map(([key, value]) => key + '=' + value)
            .join('; '),
        },
      }
      const headers = new Map()
      const res = {
        setHeader: (k, v) => headers.set(k, v),
        getHeader: (k) => headers.get(k),
        removeHeader: (k) => headers.delete(k),
        writeHead: (status) => {
          res.status = status
        },
        end: (value) => {
          if (res.status === 304) assert.equal(value, undefined)
          else res.data = JSON.parse(value)
        },
      }
      await (warmHandler ?? handler(storage))(req, res)
      assert.equal(res.status, expected)
      if (expected !== 200) assert.ok(!headers.has('Set-Cookie'))
      if (path === 'login' && expected === 200) {
        assert.match(headers.get('Set-Cookie'), /HttpOnly.*SameSite=Lax.*Secure/)
      }
      for (const cookie of [headers.get('Set-Cookie')].flat().filter(Boolean)) {
        const [k, v] = cookie.split(';')[0].split('=')
        cookies.set(k, v)
      }
      return res.data
    }
  }
  return { files, storage, visitor }
}

test('private coursework uploads follow enrollment and ownership and survive snapshot conflicts', async () => {
  const { visitor, files, storage } = snapshotStore()
  const admin = visitor()
  const student = visitor()
  const teacher = visitor()
  const colleague = visitor()
  const parent = visitor()
  await admin('login', accounts.admin)
  await parent('login', accounts.parent)
  const school = await student('login', accounts.student)
  const { teaching, user } = await teacher('login', accounts.teacher)
  const classId = school.students[0].classId
  const subjectId = teaching.subjects.find((s) => s.classIds.includes(classId)).id
  const other = { name: 'Another teacher', email: 'colleague@example.test', password: 'TestYz' }
  await admin('teachers', { ...other, subjectIds: [subjectId] })
  await colleague('login', other)
  const file = { name: 'Lesson.txt', data: Buffer.alloc(3 * 1024 * 1024, 65).toString('base64') }
  const input = {
    type: 'homework',
    title: 'Reading',
    classId,
    subjectId,
    sessionId: teaching.session.id,
    details: 'Read the attachment.',
    dueDate: teaching.session.endDate,
    file,
  }
  for (const caller of [admin, student, parent]) await caller('coursework', input, 403)
  await teacher('coursework', { ...input, teacherId: user.id }, 400)
  await teacher('coursework', { ...input, subjectId: 'SUB-999' }, 403)
  await teacher('coursework', { ...input, dueDate: '2012-01-01' }, 400)
  for (const bad of [
    { name: 'Sample.txt', data: '' },
    { name: 'Bad.txt', data: '!notvalid!' },
    { name: 'Lesson.pdf', data: 'QUJD' },
    { name: 'Page.html', data: 'QUJD' },
    { name: '../Lesson.txt', data: 'QUJD' },
    { name: 'Large.txt', data: file.data + 'QUJD' },
  ])
    await teacher('coursework', { ...input, file: bad }, 400)
  assert.equal(files.size, 1)
  const [post] = (await teacher('coursework', input)).coursework
  assert.equal(files.size, 2)
  assert.deepEqual(post.file, { name: file.name, size: 3 * 1024 * 1024 })
  assert.ok(!('fileKey' in post))
  assert.deepEqual((await student()).coursework, [post])
  assert.deepEqual((await colleague()).coursework, [])
  const path = 'coursework/' + post.id
  const fetch = 'files/' + post.id
  const revision = post.revision
  assert.deepEqual(await student(fetch), file)
  await visitor()(fetch, undefined, 401)
  for (const caller of [admin, parent]) await caller(fetch, undefined, 403)
  await colleague(fetch, undefined, 404)
  await colleague(path, { revision }, 404, 'DELETE')
  await student(path, { revision }, 403, 'DELETE')
  const updated = { revision, file: { name: 'New.txt', data: 'QUJD' } }
  const save = storage.save
  storage.save = async (key, ...args) => {
    if (key.endsWith('.sqlite.gz')) throw new BlobPreconditionFailedError()
    return save(key, ...args)
  }
  await teacher(path, updated, 409, 'PATCH')
  assert.equal(files.size, 2)
  assert.deepEqual(await teacher(fetch), file)
  storage.save = save
  const edited = (await teacher(path, updated, 200, 'PATCH')).coursework[0]
  assert.equal(files.size, 2)
  assert.deepEqual(await student(fetch), updated.file)
  await teacher(path, updated, 409, 'PATCH')
  await admin('students/' + school.user.id, { classId: null }, 200, 'PATCH')
  await student(fetch, undefined, 404)
  assert.deepEqual((await student()).coursework, [])
  await admin('teachers/' + user.id, { subjectIds: [] }, 200, 'PATCH')
  await teacher(fetch, undefined, 404)
  await teacher(path, { revision: edited.revision }, 404, 'DELETE')
  await admin('teachers/' + user.id, { subjectIds: [subjectId] }, 200, 'PATCH')
  await teacher(path, { revision: edited.revision }, 200, 'DELETE')
  assert.equal(files.size, 1)
  await teacher(fetch, undefined, 404)
})

test('Vercel sessions share one protected school, enforce roles and handle write conflicts', async () => {
  const { files, storage, visitor } = snapshotStore()
  const first = visitor()
  const second = visitor()
  assert.equal((await first()).user, null)
  await first('classes', { name: 'Grade 10' }, 401)
  await first('demo', { role: 'admin' }, 404)
  assert.equal(storage.writes, 0)
  const original = await first('login', accounts.admin)
  assert.equal(original.user.role, 'admin')
  await first('classes', { name: 'Grade 10' })
  assert.equal((await first()).classes.at(-1).name, 'Grade 10')
  assert.equal(storage.writes, 2)
  assert.equal((await second()).classes.length, 0)
  const other = await second('login', accounts.teacher)
  assert.equal(other.classes.at(-1).name, 'Grade 10')
  assert.equal(other.students.length, 0)
  assert.equal(files.size, 1)
  await second('classes', { name: 'Grade 11' }, 403)
  storage.conflict = true
  await first('logout', {}, 409)
  assert.equal((await first()).user.role, 'admin')
  storage.conflict = false
  await first('logout', {})
  assert.equal((await first()).user, null)
  assert.equal((await second()).user.role, 'teacher')
})

test('conditional dashboard reads require an unchanged, authorized view on every request', async () => {
  const { visitor, storage } = snapshotStore()
  const serve = handler(storage)
  let tag
  const admin = visitor(async (req, res) => {
    await serve(req, res)
    tag = res.getHeader('ETag')
  })
  await admin('login', accounts.admin)
  const original = await admin()
  assert.match(tag, /^W\/"[\w-]{43}"$/)
  const headers = { 'if-none-match': tag }
  const writes = storage.writes
  assert.equal(await admin('state', undefined, 304, 'GET', headers), undefined)
  assert.equal(storage.writes, writes)
  const teacher = visitor(serve)
  await teacher('login', accounts.teacher)
  const other = await teacher('state', undefined, 200, 'GET', headers)
  assert.equal(other.user.role, 'teacher')
  await admin('classes', { name: 'Updated dashboard' })
  const updated = await admin('state', undefined, 200, 'GET', headers)
  assert.equal(updated.classes.length, original.classes.length + 1)
  assert.notEqual(tag, headers['if-none-match'])
  const lastTag = tag
  await admin('logout', {})
  const guest = await admin('state', undefined, 200, 'GET', { 'if-none-match': lastTag })
  assert.equal(guest.user, null)
  assert.deepEqual(guest.students, [])
  assert.equal(tag, undefined)
})

test('warm functions revalidate private snapshots and fail closed during a Blob suspension', async () => {
  const { visitor, storage } = snapshotStore()
  const writer = visitor()
  await writer('login', accounts.admin)
  let suspended = false
  let hits = 0
  const warm = handler({
    ...storage,
    async load(key, options) {
      if (suspended) throw new BlobError('Failed to fetch blob: 403 Forbidden')
      const file = await storage.load(key, options)
      if (file && file.blob.etag === options.ifNoneMatch) {
        hits++
        return { statusCode: 304, stream: null, blob: file.blob }
      }
      return file && { ...file, statusCode: 200 }
    },
  })
  const admin = visitor(warm)
  const guest = visitor(warm)
  await admin('login', accounts.admin)
  const state = await admin()
  assert.equal(hits, 1, 'the first read after login revalidates the uploaded bytes without downloading them')
  assert.equal(state.user.role, 'admin')
  assert.ok(state.students.length > 0)
  const before = hits
  const anonymous = await guest()
  assert.equal(anonymous.user, null)
  assert.deepEqual(anonymous.students, [])
  assert.equal((await admin()).user.role, 'admin')
  assert.equal(hits, before + 2)

  const writes = storage.writes
  storage.conflict = true
  await admin('classes', { name: 'Rejected class' }, 409)
  storage.conflict = false
  assert.deepEqual((await admin()).classes, state.classes)
  assert.equal(hits, before + 4, 'a rejected save leaves the committed bytes and ETag paired')

  suspended = true
  for (const failed of [
    await admin('state', undefined, 503),
    await guest('state', undefined, 503),
    await guest('login', accounts.teacher, 503),
    await admin('classes', { name: 'Blocked class' }, 503),
  ]) {
    assert.ok(failed.error)
    assert.equal(failed.user, undefined)
    assert.equal(failed.students, undefined)
    assert.doesNotMatch(JSON.stringify(failed), /403 Forbidden|Failed to fetch blob/)
  }
  assert.equal(storage.writes, writes)

  // A different instance commits a change before this one regains access.
  await writer('classes', { name: 'Recovered class' })
  suspended = false
  const recovered = await admin()
  assert.equal(recovered.user.id, state.user.id)
  assert.equal(recovered.classes.at(-1).name, 'Recovered class')
  assert.equal(recovered.classes.length, state.classes.length + 1)
  assert.equal(storage.writes, writes + 1)
})

test('a save without an ETag forces a fresh snapshot download', async () => {
  const { visitor, storage } = snapshotStore()
  await visitor()('login', accounts.teacher)
  const conditions = []
  const warm = handler({
    ...storage,
    async load(key, options) {
      conditions.push(options.ifNoneMatch)
      return storage.load(key, options)
    },
    async save(...args) {
      await storage.save(...args)
    },
  })
  const admin = visitor(warm)
  await admin('login', accounts.admin)
  assert.equal((await admin()).user.role, 'admin')
  assert.deepEqual(conditions, [undefined, undefined])
})

test('the failed sign-in limit persists through separate function calls and browser sessions', async () => {
  const { visitor } = snapshotStore()
  for (let i = 0; i < 5; i++) {
    await visitor()('login', { ...accounts.student, password: 'Reject' }, 401)
  }
  await visitor()('login', accounts.student, 429)
  const other = await visitor()('login', accounts.parent)
  assert.equal(other.user.role, 'parent')
  assert.equal(other.students.length, 1)
})

test('new school credentials stay valid on other devices and are not reset on cold starts', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor()
  await admin('login', accounts.admin)
  const created = { email: 'test@example.test', name: 'Test Person', password: 'School' }
  await admin('teachers', created)
  const device = visitor()
  assert.equal((await device('login', created)).user.role, 'teacher')
  await device('account', { currentPassword: created.password, password: 'School2' }, 400)
  await device('account', { currentPassword: created.password, password: 'Learns' })
  await visitor()('login', created, 401)
  const other = await visitor()('login', { ...created, password: 'Learns' })
  assert.equal(other.user.email, created.email)
})

async function stageLegacySnapshot(t, snapshot, sql) {
  const folder = await mkdtemp(join(tmpdir(), 'classwell-legacy-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'school.sqlite')
  await writeFile(path, gunzipSync(snapshot.data))
  const legacy = new DatabaseSync(path)
  try {
    legacy.exec(sql)
  } finally {
    legacy.close()
  }
  snapshot.data = gzipSync(await readFile(path))
  return path
}

test('an authenticated GET migrates a legacy snapshot exactly once', async (t) => {
  const { files, storage, visitor } = snapshotStore()
  const visit = visitor()
  await visit('login', accounts.admin)
  const before = await visit('classes', { name: 'Grade 10' })
  const [key] = files.keys()
  const path = await stageLegacySnapshot(
    t,
    files.get(key),
    `
    CREATE TABLE teacher_classes (teacherId TEXT, classId TEXT, PRIMARY KEY (teacherId, classId));
    INSERT INTO teacher_classes VALUES ('TCH-001', 'CLS-001');
    INSERT INTO activity (kind, name, action, time)
      VALUES ('teacher', 'Sarah Johnson', 'was assigned to Grade 1A', datetime('now'));
  `,
  )
  const writes = storage.writes
  assert.deepEqual(await visit(), before)
  assert.equal(storage.writes, writes + 1)

  await writeFile(path, gunzipSync(files.get(key).data))
  const migrated = new DatabaseSync(path)
  try {
    const table = migrated.prepare("SELECT 1 FROM sqlite_schema WHERE name='teacher_classes'")
    const activity = migrated.prepare(
      "SELECT 1 FROM activity WHERE kind='teacher' AND action='was assigned to Grade 1A'",
    )
    assert.equal(table.get(), undefined)
    assert.equal(activity.get(), undefined)
  } finally {
    migrated.close()
  }
  assert.deepEqual(await visit(), before)
  assert.equal(storage.writes, writes + 1)
  await visit('classes', { name: 'Grade 11' })
  assert.equal(storage.writes, writes + 2)
})

test('GET adds missing teacher subject links once without requiring a legacy class table', async (t) => {
  const { files, storage, visitor } = snapshotStore()
  const visit = visitor()
  await visit('login', accounts.admin)
  const before = await visit('teachers', { name: 'Existing Teacher' })
  const [snapshot] = files.values()
  await stageLegacySnapshot(t, snapshot, 'DROP TABLE teacher_subjects')
  const expected = {
    ...before,
    teachers: before.teachers.map((teacher) => ({ ...teacher, subjectIds: [] })),
    extras: {
      ...before.extras,
      departments: {
        ...before.extras.departments,
        teachers: before.extras.departments.teachers.map((teacher) => ({ ...teacher, subjectIds: [] })),
      },
      learningplans: { ...before.extras.learningplans, teachers: [] },
    },
  }
  const writes = storage.writes
  assert.deepEqual(await visit(), expected)
  assert.equal(storage.writes, writes + 1)
  assert.deepEqual(await visit(), expected)
  assert.equal(storage.writes, writes + 1)

  const teacher = { name: 'New Teacher', subjectIds: [before.subjects[0].id] }
  await visit('teachers', teacher)
  const restored = await visit()
  assert.deepEqual(restored.teachers.find((p) => p.name === teacher.name)?.subjectIds, teacher.subjectIds)
  assert.equal(storage.writes, writes + 2)
})

test('an existing snapshot gains empty transport tables once without losing school records', async (t) => {
  const { files, storage, visitor } = snapshotStore()
  const admin = visitor()
  await admin('login', accounts.admin)
  const before = await admin('classes', { name: 'Grade 10' })
  assert.deepEqual([before.vehicles, before.routes, before.riders], [[], [], []])
  const [snapshot] = files.values()
  await stageLegacySnapshot(
    t,
    snapshot,
    'DROP TABLE riders; DROP TABLE stops; DROP TABLE routes; DROP TABLE vehicles;',
  )
  const writes = storage.writes
  assert.deepEqual(await admin(), before)
  assert.equal(storage.writes, writes + 1)
  assert.deepEqual(await admin(), before)
  assert.equal(storage.writes, writes + 1)
})

test('transport changes persist across Vercel calls and remain private to administrators', async () => {
  const { storage, visitor } = snapshotStore()
  const admin = visitor()
  const { students } = await admin('login', accounts.admin)
  const vehicle = { name: 'School Bus', plate: 'BUS-101', capacity: 1 }
  const [bus] = (await admin('vehicles', vehicle)).vehicles
  const routeInput = {
    name: 'North',
    vehicleId: bus.id,
    stops: [{ name: 'Library', pickup: '08:25', dropoff: '15:30' }],
  }
  const [route] = (await admin('routes', routeInput)).routes
  const rider = { studentId: students[0].id, routeId: route.id, stopId: route.stops[0].id }
  const assigned = await admin('riders', rider)
  assert.equal(assigned.riders[0].studentId, rider.studentId)
  assert.equal(assigned.riders[0].stopId, rider.stopId)
  assert.deepEqual(await admin(), assigned)

  const other = visitor()
  for (const state of [await other(), await other('login', accounts.teacher)]) {
    for (const key of ['vehicles', 'routes', 'riders']) assert.ok(!Object.hasOwn(state, key))
  }
  const writes = storage.writes
  await admin('riders', { ...rider, studentId: students[1].id }, 409)
  await admin('routes/' + route.id, { stops: [] }, 409, 'PATCH')
  await other('vehicles/' + bus.id, { capacity: 30 }, 403, 'PATCH')
  await other('riders/' + rider.studentId, {}, 403, 'DELETE')
  assert.equal(storage.writes, writes)
  assert.deepEqual(await admin(), assigned)

  await admin('vehicles/' + bus.id, { capacity: 30 }, 200, 'PATCH')
  assert.equal((await admin()).vehicles[0].capacity, 30)
  const edited = await admin(
    'routes/' + route.id,
    { stops: [...route.stops, { name: 'Park' }] },
    200,
    'PATCH',
  )
  const stopId = edited.routes[0].stops[1].id
  await admin('riders/' + rider.studentId, { stopId }, 200, 'PATCH')
  assert.deepEqual((await admin()).riders, [{ ...rider, stopId }])
  await admin('riders/' + rider.studentId, {}, 200, 'DELETE')
  await admin('routes/' + route.id, {}, 200, 'DELETE')
  await admin('vehicles/' + bus.id, {}, 200, 'DELETE')
  const empty = await admin()
  assert.deepEqual([empty.vehicles, empty.routes, empty.riders], [[], [], []])
})

test('an authenticated GET adds the current academic session to older snapshots once', async (t) => {
  const { files, storage, visitor } = snapshotStore()
  const admin = visitor()
  const before = await admin('login', accounts.admin)
  const [snapshot] = files.values()
  await stageLegacySnapshot(
    t,
    snapshot,
    "DROP TABLE academic_sessions; DELETE FROM sequences WHERE kind='session';",
  )
  const writes = storage.writes
  const migrated = await admin()
  assert.equal(storage.writes, writes + 1)
  const now = new Date()
  const year = now.getUTCFullYear() - Number(now.getUTCMonth() < 7)
  assert.equal(migrated.academicSessions.length, 1)
  const [current] = migrated.academicSessions
  assert.equal(current.id, 'ACY-001')
  assert.equal(current.active, true)
  assert.equal(current.startDate, `${year}-08-01`)
  assert.equal(current.endDate, `${year + 1}-07-31`)
  assert.deepEqual(migrated, before)
  assert.deepEqual(await admin(), migrated)
  assert.equal(storage.writes, writes + 1)
})

test('academic session changes persist and nonadmins see only the active session name', async () => {
  const { storage, visitor } = snapshotStore()
  const admin = visitor()
  const [current] = (await admin('login', accounts.admin)).academicSessions
  const year = Number(current.endDate.slice(0, 4))
  const next = { name: 'Next year', startDate: `${year}-08-01`, endDate: `${year + 1}-07-31` }
  const created = await admin('academics', next)
  const added = created.academicSessions.find((s) => s.name === next.name)
  assert.equal(added.active, false)
  assert.deepEqual(await admin(), created)
  const path = 'academics/' + added.id
  const updated = await admin(path, { active: true }, 200, 'PATCH')
  assert.deepEqual(
    updated.academicSessions.filter((s) => s.active),
    [{ ...added, active: true }],
  )
  assert.deepEqual(await admin(), updated)
  await admin(path, {}, 409, 'DELETE')

  for (const role of ['teacher', 'student', 'parent']) {
    const other = visitor()
    const state = await other('login', accounts[role])
    assert.equal(state.activeSessionName, next.name)
    for (const field of ['academicSessions', 'attendance', 'fees', 'feeSessionId', 'periods', 'exams']) {
      assert.ok(!Object.hasOwn(state, field))
    }
    const writes = storage.writes
    await other('fees/' + current.id, undefined, 403)
    await other(path, { name: 'Changed' }, 403, 'PATCH')
    assert.equal(storage.writes, writes)
  }
  assert.deepEqual(await admin(), updated)
  await admin('academics/' + current.id, {}, 200, 'DELETE')
  assert.deepEqual((await admin()).academicSessions, [{ ...added, active: true }])
})

test('all academic modules share the school snapshot and keep their records private', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  const [session] = school.academicSessions
  const sessionId = session.id
  const student = school.students.find((s) => s.classId)
  const classId = student.classId
  const studentId = student.id
  const subjectId = school.subjects.find((s) => s.classIds.includes(classId)).id
  const date = session.startDate
  const register = { sessionId, classId, date, records: [{ studentId, status: 'present' }] }
  const charge = { sessionId, studentId, dueDate: date, name: 'Materials', amountMinor: 2300 }
  const period = { sessionId, classId, subjectId, day: 2, startTime: '08:00', endTime: '09:00' }
  const exam = {
    sessionId,
    classId,
    subjectId,
    name: 'Quiz',
    date,
    time: '08:30',
    totalMarks: 10,
    results: [{ studentId, marks: 7 }],
  }
  await admin('attendance', register)
  await admin('periods', period)
  await admin('exams', exam)
  const [fee] = (await admin('fees', charge)).fees
  const payment = { sessionId, feeId: fee.id, date, amountMinor: 1000 }
  const saved = await admin('payments', payment)
  assert.equal(saved.attendance[0].status, 'present')
  assert.equal(saved.periods[0].classId, classId)
  assert.equal(saved.exams[0].results[0].marks, 7)
  assert.equal(saved.fees[0].payments[0].amountMinor, 1000)

  const other = visitor()
  const state = await other('login', accounts.teacher)
  for (const [key, payload] of Object.entries({
    attendance: register,
    fees: charge,
    payments: payment,
    periods: period,
    exams: exam,
  })) {
    assert.ok(!Object.hasOwn(state, key))
    await other(key, payload, 403)
  }
  await admin('students/' + studentId, {}, 409, 'DELETE')
  await admin('classes/' + classId, { subjectIds: [] }, 409, 'PATCH')
  assert.deepEqual(await admin(), saved)
})

test('fee snapshots isolate charges and receipts without changing the active year', async () => {
  const { storage, visitor } = snapshotStore()
  const admin = visitor()
  const guest = await admin()
  assert.ok(!Object.hasOwn(guest, 'fees'))
  assert.ok(!Object.hasOwn(guest, 'feeSessionId'))
  const school = await admin('login', accounts.admin)
  const [active] = school.academicSessions
  const year = Number(active.startDate.slice(0, 4))
  const created = await admin('academics', {
    name: 'Previous year',
    startDate: `${year - 1}-08-01`,
    endDate: `${year}-07-31`,
  })
  const previous = created.academicSessions.find((s) => !s.active)
  const sessionId = previous.id
  const ledger = 'fees/' + sessionId
  const charge = { studentId: school.students[0].id, name: 'Materials', amountMinor: 2500 }
  const current = await admin('fees', { ...charge, sessionId: active.id, dueDate: active.startDate })
  assert.equal(current.feeSessionId, active.id)
  assert.equal(current.fees.length, 1)
  assert.equal(current.fees[0].sessionId, active.id)
  assert.deepEqual((await admin(ledger)).fees, [])
  const prior = await admin('fees', { ...charge, sessionId, dueDate: previous.endDate })
  assert.equal(prior.feeSessionId, sessionId)
  assert.equal(prior.fees.length, 1)
  assert.equal(prior.fees[0].sessionId, sessionId)
  const feeId = prior.fees[0].id
  const payment = { feeId, date: active.startDate, amountMinor: 1000 }
  const writes = storage.writes
  await admin('fees/ACY-999', undefined, 404)
  await admin('fees', { ...charge, dueDate: active.startDate }, 400)
  await admin('payments', { ...payment, sessionId: 'ACY-999' }, 404)
  for (const scope of [{}, { sessionId: active.id }]) {
    await admin('fees/' + feeId, { ...scope, amountMinor: 3000 }, 400, 'PATCH')
    await admin('fees/' + feeId, scope, 400, 'DELETE')
    await admin('payments', { ...scope, ...payment }, 400)
  }
  assert.equal(storage.writes, writes)
  assert.deepEqual(await admin(ledger), prior)

  const paid = await admin('payments', { ...payment, sessionId })
  assert.equal(paid.feeSessionId, sessionId)
  assert.equal(paid.fees.length, 1)
  assert.equal(paid.fees[0].id, feeId)
  const [receipt] = paid.fees[0].payments
  assert.equal(receipt.date, active.startDate)
  assert.deepEqual(await admin(ledger), paid)
  const ordinary = await admin('classes', { name: 'Grade 10' })
  assert.equal(ordinary.feeSessionId, active.id)
  assert.deepEqual(ordinary.fees, current.fees)
  assert.deepEqual(ordinary.academicSessions, created.academicSessions)
  const path = 'payments/' + receipt.id
  await admin(path, { voided: true }, 400, 'PATCH')
  await admin(path, { voided: true, sessionId: active.id }, 400, 'PATCH')
  assert.deepEqual((await admin(ledger)).fees, paid.fees)
  const voided = await admin(path, { sessionId, voided: true }, 200, 'PATCH')
  assert.equal(voided.fees[0].payments[0].voided, true)
  const cleared = await admin('fees/' + feeId, { sessionId }, 200, 'DELETE')
  assert.equal(cleared.feeSessionId, sessionId)
  assert.deepEqual(cleared.fees, [])
  assert.deepEqual(await admin(ledger), cleared)
  const restored = await admin()
  assert.equal(restored.feeSessionId, active.id)
  assert.deepEqual(restored.fees, current.fees)
  assert.deepEqual(restored.academicSessions, created.academicSessions)
})

test('fee status corrections persist receipts and reject stale or unauthorized edits', async () => {
  const { storage, visitor } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  const { id: sessionId, startDate: date, endDate } = school.academicSessions[0]
  const year = Number(endDate.slice(0, 4))
  const next = await admin('academics', {
    name: 'Next year',
    startDate: `${year}-08-01`,
    endDate: `${year + 1}-07-31`,
  })
  const otherId = next.academicSessions.find((s) => !s.active).id
  const studentId = school.students[0].id
  const charge = { sessionId, studentId, name: 'Supplies', dueDate: date, amountMinor: 2500 }
  const [fee] = (await admin('fees', charge)).fees
  const path = 'fees/' + fee.id
  const base = { sessionId, date, expectedAmountMinor: 2500, voidPaymentIds: [] }
  const partial = { ...base, status: 'Partial', expectedPaidMinor: 0, paidMinor: 800 }
  await admin(path, partial, 200, 'PATCH')
  const settle = { ...base, status: 'Paid', expectedPaidMinor: 800, paidMinor: 2500 }
  const paid = await admin(path, settle, 200, 'PATCH')
  const receipts = paid.fees[0].payments
  assert.deepEqual(
    receipts.map((p) => p.amountMinor),
    [1700, 800],
  )
  assert.equal(receipts[0].reference, 'Fee status · Paid')
  assert.deepEqual(await admin(), paid)

  const correction = {
    ...base,
    status: 'Unpaid',
    expectedPaidMinor: 2500,
    paidMinor: 0,
    voidPaymentIds: receipts.map((p) => p.id),
  }
  for (const role of ['student', 'teacher']) {
    const other = visitor()
    await other('login', accounts[role])
    await other(path, correction, 403, 'PATCH')
  }
  const writes = storage.writes
  await admin(path, settle, 409, 'PATCH')
  await admin(path, { ...correction, expectedPaidMinor: 800 }, 409, 'PATCH')
  await admin(path, { ...correction, sessionId: otherId }, 400, 'PATCH')
  assert.equal(storage.writes, writes)
  assert.deepEqual(await admin(), paid)

  const corrected = await admin(path, correction, 200, 'PATCH')
  assert.deepEqual(
    corrected.fees[0].payments,
    receipts.map((p) => ({ ...p, voided: true })),
  )
  assert.deepEqual(await admin(), corrected)
  assert.deepEqual((await admin('fees/' + otherId)).fees, [])
  assert.equal(storage.writes, writes + 1)
})

test('existing fee snapshots acquire adjustment support once without changing charges or receipts', async (t) => {
  const { files, storage, visitor } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  const { id: sessionId, startDate: date } = school.academicSessions[0]
  const studentId = school.students[0].id
  const charge = { sessionId, studentId, name: 'Lab fees', dueDate: date, amountMinor: 975 }
  const [fee] = (await admin('fees', charge)).fees
  const before = await admin('payments', { sessionId, feeId: fee.id, date, amountMinor: 375 })
  const [snapshot] = files.values()
  await stageLegacySnapshot(t, snapshot, 'DROP TABLE fee_adjustments')
  const writes = storage.writes
  assert.deepEqual(await admin(), before)
  assert.deepEqual(await admin(), before)
  assert.equal(storage.writes, writes + 1)
  const saved = await admin('adjustments', {
    sessionId,
    feeId: fee.id,
    date,
    amountMinor: 600,
    type: 'discount',
    reason: 'Sibling discount',
  })
  assert.equal(saved.fees[0].amountMinor, 375)
  assert.equal(saved.fees[0].baseMinor, 975)
  assert.deepEqual(saved.fees[0].payments, before.fees[0].payments)
  assert.equal(saved.fees[0].adjustments[0].id, 'ADJ-001')
  assert.deepEqual(await admin(), saved)
  assert.equal(storage.writes, writes + 2)
})

test('fee adjustments stay private, follow the charge session and preserve void history on reload', async () => {
  const { storage, visitor } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  const [active] = school.academicSessions
  const year = Number(active.startDate.slice(0, 4))
  const created = await admin('academics', {
    name: 'Previous school year',
    startDate: `${year - 1}-08-01`,
    endDate: `${year}-07-31`,
  })
  const previous = created.academicSessions.find((s) => !s.active)
  const sessionId = previous.id
  const ledger = 'fees/' + sessionId
  const charge = { studentId: school.students[0].id, amountMinor: 2000, name: 'School fees' }
  const current = await admin('fees', { ...charge, sessionId: active.id, dueDate: active.startDate })
  const [prior] = (await admin('fees', { ...charge, sessionId, dueDate: previous.endDate })).fees
  const adjustment = {
    sessionId,
    feeId: prior.id,
    date: active.startDate,
    type: 'scholarship',
    amountMinor: 500,
    reason: 'Academic award',
  }
  const awarded = await admin('adjustments', adjustment)
  assert.equal(awarded.feeSessionId, sessionId)
  assert.equal(awarded.fees.length, 1)
  assert.equal(awarded.fees[0].id, prior.id)
  assert.equal(awarded.fees[0].amountMinor, 1500)
  assert.equal(awarded.fees[0].baseMinor, 2000)
  assert.ok(awarded.activity[0].action.includes(previous.name))
  assert.deepEqual(await admin(ledger), awarded)
  assert.deepEqual((await admin()).fees, current.fees)
  const [award] = awarded.fees[0].adjustments
  const path = 'adjustments/' + award.id
  const cancel = { sessionId, voided: true }
  await visitor()('adjustments', adjustment, 401)
  for (const role of ['student', 'parent', 'teacher']) {
    const other = visitor()
    const personal = await other('login', accounts[role])
    assert.ok(!Object.hasOwn(personal, 'fees'))
    assert.ok(!Object.hasOwn(personal, 'adjustments'))
    await other('adjustments', adjustment, 403)
    await other(path, cancel, 403, 'PATCH')
  }
  const writes = storage.writes
  for (const wrong of [undefined, active.id]) {
    await admin('adjustments', { ...adjustment, sessionId: wrong }, 400)
    await admin(path, { ...cancel, sessionId: wrong }, 400, 'PATCH')
  }
  await admin('adjustments', { ...adjustment, feeId: current.fees[0].id }, 400)
  await admin(path, cancel, 400, 'DELETE')
  await admin('fees/' + prior.id, { sessionId }, 409, 'DELETE')
  assert.equal(storage.writes, writes)
  assert.deepEqual(await admin(ledger), awarded)
  const voided = await admin(path, cancel, 200, 'PATCH')
  assert.equal(voided.feeSessionId, sessionId)
  assert.deepEqual(voided.fees, [{ ...prior, baseMinor: 2000, adjustments: [{ ...award, voided: true }] }])
  assert.ok(voided.activity[0].action.includes(previous.name))
  await admin(path, cancel, 409, 'PATCH')
  await admin('fees/' + prior.id, { sessionId }, 409, 'DELETE')
  assert.deepEqual(await admin(ledger), voided)
  assert.deepEqual((await admin()).fees, current.fees)
  assert.equal(storage.writes, writes + 1)
})

test('staff, grading, calendar, library and stock persist in the administrator snapshot only', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  const { id: sessionId, startDate: date } = school.academicSessions[0]
  const teacherId = school.teachers[0].id
  const borrowerId = school.students[0].id
  const bands = [
    { grade: 'Pass', min: 60 },
    { grade: 'Fail', min: 0 },
  ]
  const posts = {
    staffattendance: { sessionId, date, records: [{ teacherId, status: 'present' }] },
    payroll: { sessionId, teacherId, month: date.slice(0, 7), baseMinor: 250000, deductionsMinor: 10000 },
    grading: { sessionId, bands },
    events: { sessionId, name: 'Open day', type: 'event', startDate: date },
    books: { name: 'Poetry collection', copies: 2 },
    inventory: { name: 'Exercise books', minimum: 5 },
  }
  for (const [path, body] of Object.entries(posts)) await admin(path, body)
  const { books, inventory } = await admin()
  posts.loans = { bookId: books[0].id, borrowerId, issuedDate: date, dueDate: date }
  posts.stock = { itemId: inventory[0].id, direction: 'in', quantity: 20, date }
  await admin('loans', posts.loans)
  const saved = await admin('stock', posts.stock)
  assert.deepEqual(saved.teacherAttendance, [{ sessionId, date, teacherId, status: 'present' }])
  assert.equal(saved.payroll[0].netMinor, 240000)
  assert.deepEqual(saved.gradingScales, [{ sessionId, bands }])
  assert.equal(saved.events[0].name, posts.events.name)
  assert.equal(saved.books[0].name, posts.books.name)
  assert.equal(saved.loans[0].bookId, saved.books[0].id)
  assert.equal(saved.loans[0].borrowerId, borrowerId)
  assert.equal(saved.inventory[0].quantity, 20)
  assert.equal(saved.inventory[0].movements[0].direction, 'in')

  const privateKeys = ['teacherAttendance', 'gradingScales', ...Object.keys(posts)]
  for (const role of [null, 'teacher', 'student', 'parent']) {
    const other = visitor()
    const personal = role ? await other('login', accounts[role]) : await other()
    for (const key of privateKeys) assert.ok(!Object.hasOwn(personal, key))
    const writes = storage.writes
    for (const [path, body] of Object.entries(posts)) await other(path, body, role ? 403 : 401)
    assert.equal(storage.writes, writes)
  }
  assert.deepEqual(await admin(), saved)
})

test('existing snapshots gain an empty manual ledger once without changing fee payments', async (t) => {
  const { files, storage, visitor } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  const { id: sessionId, startDate: date } = school.academicSessions[0]
  const charge = {
    sessionId,
    studentId: school.students[0].id,
    name: 'Tuition',
    dueDate: date,
    amountMinor: 5000,
  }
  const [fee] = (await admin('fees', charge)).fees
  const before = await admin('payments', { sessionId, feeId: fee.id, date, amountMinor: 3000 })
  assert.deepEqual(before.transactions, [])
  const [snapshot] = files.values()
  await stageLegacySnapshot(t, snapshot, 'DROP TABLE ledger_transactions')
  const writes = storage.writes
  assert.deepEqual(await admin(), before)
  assert.deepEqual(await admin(), before)
  assert.equal(storage.writes, writes + 1)
})

test('income and expenses persist per session and reject stale or unauthorized snapshot changes', async () => {
  const { storage, visitor } = snapshotStore()
  const admin = visitor()
  const [active] = (await admin('login', accounts.admin)).academicSessions
  const year = Number(active.startDate.slice(0, 4))
  const created = await admin('academics', {
    name: 'Earlier year',
    startDate: `${year - 1}-08-01`,
    endDate: `${year}-07-31`,
  })
  const previous = created.academicSessions.find((s) => !s.active)
  const sessionId = previous.id
  const ledger = 'fees/' + sessionId
  const income = {
    sessionId: active.id,
    type: 'income',
    name: 'Library grant',
    category: 'Grants',
    date: active.startDate,
    amountMinor: 12500,
  }
  const expense = {
    sessionId,
    type: 'expense',
    name: 'Atlas',
    category: 'Books',
    date: previous.endDate,
    amountMinor: 3500,
    reference: 'INV-15',
  }
  const current = await admin('transactions', income)
  assert.deepEqual(current.transactions, [
    { ...income, id: 'TXN-001', reference: '', revision: 1, voided: false },
  ])
  assert.deepEqual((await admin(ledger)).transactions, [])
  const prior = await admin('transactions', expense)
  assert.equal(prior.feeSessionId, sessionId)
  assert.deepEqual(prior.transactions, [{ ...expense, id: 'TXN-002', revision: 1, voided: false }])
  assert.deepEqual(await admin(ledger), prior)
  assert.deepEqual((await admin()).transactions, current.transactions)

  const path = 'transactions/' + prior.transactions[0].id
  const correction = { sessionId, revision: 1, amountMinor: 3550 }
  for (const role of [null, 'teacher', 'parent', 'student']) {
    const other = visitor()
    const profile = role ? await other('login', accounts[role]) : await other()
    const status = role ? 403 : 401
    assert.ok(!Object.hasOwn(profile, 'transactions'))
    assert.deepEqual(profile.activity, [])
    const writes = storage.writes
    await other(ledger, undefined, status)
    await other('transactions', income, status)
    await other(path, correction, status, 'PATCH')
    assert.equal(storage.writes, writes)
  }

  const writes = storage.writes
  storage.conflict = true
  await admin(path, correction, 409, 'PATCH')
  storage.conflict = false
  assert.deepEqual(await admin(ledger), prior)
  const edited = await admin(path, correction, 200, 'PATCH')
  assert.deepEqual(edited.transactions, [{ ...prior.transactions[0], amountMinor: 3550, revision: 2 }])
  await admin(path, { sessionId, revision: 1, voided: true }, 409, 'PATCH')
  assert.deepEqual(await admin(ledger), edited)
  const voided = await admin(path, { sessionId, revision: 2, voided: true }, 200, 'PATCH')
  assert.deepEqual(voided.transactions, [{ ...edited.transactions[0], revision: 3, voided: true }])
  assert.deepEqual(await admin(ledger), voided)
  assert.deepEqual((await admin()).transactions, current.transactions)
  assert.equal(storage.writes, writes + 2)
})

test('teacher registers and marks reach the admin, while subject changes revoke access immediately', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor()
  const teacher = visitor()
  const school = await admin('login', accounts.admin)
  const { teaching, user } = await teacher('login', accounts.teacher)
  const { id: sessionId, startDate: date } = teaching.session
  const { id: studentId, classId } = teaching.students[0]
  const subjectId = teaching.subjects.find((s) => s.classIds.includes(classId)).id
  const outside = school.subjects.find(
    (s) => s.classIds.includes(classId) && !teaching.subjects.some((own) => own.id === s.id),
  )
  const period = { sessionId, classId, subjectId, day: 1, startTime: '09:00', endTime: '10:00' }
  const exam = { sessionId, classId, subjectId, name: 'Quiz', totalMarks: 20, date, time: '09:00' }
  const [scheduled] = (await admin('periods', period)).periods
  await admin('periods', { ...period, day: 2, subjectId: outside.id })
  const [quiz] = (await admin('exams', exam)).exams
  const other = await admin('exams', { ...exam, subjectId: outside.id, time: '11:00' })
  const hidden = other.exams.find((item) => item.subjectId === outside.id)
  const scoped = (await teacher()).teaching
  assert.deepEqual(scoped.periods, [scheduled])
  assert.deepEqual(scoped.exams, [quiz])
  assert.ok(scoped.students.every((s) => !Object.hasOwn(s, 'email')))

  const register = { sessionId, classId, date, records: [{ studentId, status: 'late', previous: null }] }
  const marks = { results: [{ studentId, marks: 0, previous: null }] }
  const path = 'marks/' + quiz.id
  await teacher('register', register)
  await teacher(path, marks, 200, 'PATCH')
  const updated = await admin()
  assert.equal(updated.attendance[0].status, 'late')
  assert.deepEqual(updated.exams.find((item) => item.id === quiz.id).results, [{ studentId, marks: 0 }])
  const student = visitor()
  assert.ok(!Object.hasOwn(await student('login', accounts.student), 'teaching'))
  const writes = storage.writes
  await student('register', register, 403)
  await student(path, marks, 403, 'PATCH')
  await teacher('periods/' + scheduled.id, { day: 3 }, 403, 'PATCH')
  await teacher('marks/' + hidden.id, marks, 403, 'PATCH')
  await teacher(path, marks, 409, 'PATCH')
  assert.equal(storage.writes, writes)

  await admin('teachers/' + user.id, { subjectIds: [] }, 200, 'PATCH')
  const revoked = (await teacher()).teaching
  for (const key of ['classes', 'students', 'attendance', 'periods', 'exams']) {
    assert.deepEqual(revoked[key], [])
  }
  await teacher('register', register, 403)
  await teacher(path, marks, 403, 'PATCH')
  assert.deepEqual((await admin()).exams, updated.exams)
})

test('private messages survive cold starts and require a current family link', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor()
  const teacher = visitor()
  const parent = visitor()
  const student = visitor()
  await admin('login', accounts.admin)
  await student('login', accounts.student)
  const family = await parent('login', accounts.parent)
  const { user } = await teacher('login', accounts.teacher)
  const studentId = family.students[0].id
  const note = { studentId, contactId: family.user.id, body: 'Please bring a notebook.' }
  await teacher('messages', note)
  const conversation = (state, contactId) =>
    state.conversations.find((c) => c.studentId === studentId && c.contactId === contactId)
  const contact = conversation(await parent(), user.id)
  const path = 'messages/' + contact.latest.id
  assert.equal(contact.unread, 1)
  await parent(path, { read: true }, 200, 'PATCH')
  assert.equal(conversation(await parent(), user.id).unread, 0)
  const reply = { studentId, contactId: user.id, body: 'We have one ready.' }
  await parent('messages', reply)
  const latest = conversation(await teacher(), family.user.id).latest
  const thread = await teacher('messages/' + latest.id)
  assert.deepEqual(
    thread.messages.map(({ body }) => body),
    [note.body, reply.body],
  )
  for (const other of [student, admin]) {
    assert.equal((await other()).conversations, undefined)
    await other(path, undefined, 403)
    await other('messages', note, 403)
  }
  await admin('parents/' + family.user.id, { studentIds: [] }, 200, 'PATCH')
  assert.deepEqual((await parent()).conversations, [])
  await parent(path, undefined, 404)
  await teacher(path, undefined, 404)
  await teacher('messages', note, 403)
})

test('teacher leave decisions survive restarts, remain private and respect conflicting writes', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor()
  const teacher = visitor()
  const { academicSessions } = await admin('login', accounts.admin)
  const { user } = await teacher('login', accounts.teacher)
  const date = academicSessions[0].endDate
  const form = { type: 'personal', startDate: date, endDate: date, reason: 'Family appointment' }
  const [request] = (await teacher('leave', form)).leaveRequests
  const path = 'leave/' + request.id
  assert.equal(request.teacherId, user.id)
  assert.deepEqual((await admin()).leaveRequests, [request])
  const decision = { status: 'approved', response: 'Cover arranged' }
  await teacher(path, decision, 403, 'PATCH')
  const parent = visitor()
  assert.equal((await parent('login', accounts.parent)).leaveRequests, undefined)
  await parent('leave', form, 403)
  const other = visitor()
  const colleague = { name: 'Other Teacher', email: 'other@example.test', password: 'School' }
  await admin('teachers', colleague)
  assert.deepEqual((await other('login', colleague)).leaveRequests, [])
  await other(path, { status: 'cancelled' }, 404, 'PATCH')
  storage.conflict = true
  await admin(path, decision, 409, 'PATCH')
  storage.conflict = false
  assert.deepEqual((await teacher()).leaveRequests, [request])
  const approved = await admin(path, decision, 200, 'PATCH')
  const [resolved] = (await teacher()).leaveRequests
  assert.equal(resolved.status, decision.status)
  assert.equal(resolved.response, decision.response)
  assert.deepEqual(approved.leaveRequests, [resolved])
  assert.deepEqual(approved.teacherAttendance, [])
  assert.deepEqual(approved.payroll, [])
  await teacher(path, { status: 'cancelled' }, 409, 'PATCH')
})

test('students can submit and retrieve only their own work and billing records across restarts', async () => {
  const { visitor, files } = snapshotStore()
  const admin = visitor(),
    one = visitor(),
    two = visitor(),
    teacher = visitor(),
    other = visitor()
  const school = await admin('login', accounts.admin)
  const pupil = await one('login', accounts.student)
  const studentId = pupil.user.id,
    classId = pupil.students[0].classId
  const { teaching } = await teacher('login', accounts.teacher)
  const subjectId = teaching.subjects.find((s) => s.classIds.includes(classId)).id
  const second = { name: 'Classmate', email: 'classmate@example.test', password: 'TestXw' }
  await admin('students', { ...second, classId })
  await two('login', second)
  const colleague = { name: 'Colleague', email: 'colleague@example.test', password: 'TestXx' }
  await admin('teachers', { ...colleague, subjectIds: [subjectId] })
  await other('login', colleague)
  const input = {
    sessionId: teaching.session.id,
    subjectId,
    classId,
    type: 'assignment',
    title: 'An essay',
    details: 'Please submit a draft.',
    dueDate: teaching.session.startDate,
  }
  const [post] = (await teacher('coursework', input)).coursework
  const file = { name: 'Essay.txt', data: Buffer.from('Answer by first student.').toString('base64') }
  const work = { courseworkId: post.id, details: 'Draft', file }
  const [answer] = (await one('submissions', work)).submissions
  const path = 'submissions/' + answer.id
  const download = 'files/' + answer.id
  assert.equal(files.size, 2)
  assert.deepEqual(await teacher(download), file)
  assert.deepEqual(await one(download), file)
  assert.deepEqual((await teacher()).submissions, [answer])
  assert.deepEqual((await two()).submissions, [])
  await other(download, undefined, 404)
  await two(download, undefined, 404)
  await two(path, { revision: 1, details: 'Another answer' }, 404, 'PATCH')
  await one('submissions', work, 409)
  await one('submissions', { ...work, studentId: second.name }, 400)
  await one(path, {}, 405, 'DELETE')
  await teacher('coursework/' + post.id, { revision: post.revision }, 409, 'DELETE')
  await teacher('coursework/' + post.id, { revision: post.revision, type: 'material' }, 409, 'PATCH')
  const updated = await one(path, { revision: 1, details: 'Final', file: null }, 200, 'PATCH')
  assert.equal(updated.submissions[0].revision, 2)
  assert.equal(files.size, 2)
  const [originalVersion] = updated.submissions[0].history
  assert.equal(originalVersion.details, 'Draft')
  assert.equal(originalVersion.submittedAt, answer.submittedAt)
  assert.equal(originalVersion.fileKey, undefined)
  const historyFile = 'files/' + originalVersion.id
  assert.deepEqual(await teacher(historyFile), file)
  assert.deepEqual(await one(historyFile), file)
  await two(historyFile, undefined, 404)
  await other(historyFile, undefined, 404)
  await teacher(download, undefined, 404)
  await one(path, { revision: 1, details: 'Old' }, 409, 'PATCH')
  const materials = await teacher('coursework', {
    ...input,
    type: 'material',
    title: 'Slides',
    dueDate: null,
  })
  const material = materials.coursework.find((i) => i.type === 'material')
  await one('submissions', { ...work, courseworkId: material.id }, 400)
  const previous = (
    await admin('academics', { name: 'Past year', startDate: '2019-01-01', endDate: '2019-12-31' })
  ).academicSessions.find((s) => !s.active)
  const charge = {
    name: 'Tuition',
    studentId,
    sessionId: previous.id,
    dueDate: previous.startDate,
    amountMinor: 12500,
  }
  const fees = await admin('fees', charge)
  await admin('payments', {
    sessionId: previous.id,
    feeId: fees.fees[0].id,
    date: previous.endDate,
    amountMinor: 10000,
    reference: 'Received',
  })
  assert.deepEqual((await one()).learning.fees, [])
  const ledger = 'myfees/' + previous.id
  const original = await one(ledger)
  assert.equal(original.learning.fees[0].payments[0].reference, 'Received')
  assert.equal(original.fees, undefined)
  assert.deepEqual((await two(ledger)).learning.fees, [])
  await teacher(ledger, undefined, 403)
  await one('fees/' + previous.id, undefined, 403)
  await one('payments', { feeId: fees.fees[0].id }, 403)
  assert.equal((await one()).learning.feeSessionId, school.feeSessionId)
})

test('the school publishes only branding before login and limits updating it to administrators', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    guest = visitor()
  await admin('login', accounts.admin)
  const branding = { name: 'River School', tagline: 'Keep exploring', accent: 'ocean', logo: '', revision: 0 }
  await admin('branding', { ...branding, logo: 'data:image/svg+xml;base64,PHN2Zy8+' }, 400)
  await admin('branding', { ...branding, logo: 'data:image/png;base64,bm90IHBuZw==' }, 400)
  await admin('branding', { ...branding, accent: 'unsupported' }, 400)
  await admin('branding', branding)
  await admin('branding', branding, 409)
  const before = storage.writes
  const publicState = await guest()
  assert.equal(storage.writes, before)
  assert.deepEqual(publicState.branding, { ...branding, revision: 1 })
  assert.equal(publicState.user, null)
  assert.deepEqual(publicState.students, [])
  for (const role of ['student', 'parent', 'teacher']) {
    const user = visitor()
    const state = await user('login', accounts[role])
    assert.deepEqual(state.branding, publicState.branding)
    for (const key of [
      'admissions',
      'promotions',
      'campusRooms',
      'vacancies',
      'visitors',
      'reminderSettings',
      'applicants',
    ])
      assert.ok(!(key in state))
    for (const endpoint of [
      'branding',
      'reminders',
      'admissions',
      'promotions',
      'applicants',
      'visitors',
      'rooms',
      'workbooks',
      'certificates',
      'notices',
    ])
      await user(endpoint, branding, 403)
  }
})

test('family dashboards limit due reminders to linked outstanding fees and respect the configured audience', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor(),
    student = visitor(),
    parent = visitor()
  const school = await admin('login', accounts.admin)
  const child = (await student('login', accounts.student)).user.id
  await parent('login', accounts.parent)
  const session = school.academicSessions.find((s) => s.active)
  const settings = {
    ...school.reminderSettings,
    daysBefore: 7,
    parents: false,
    message: 'Contact the office.',
  }
  await admin('reminders', { ...settings, daysBefore: 61 }, 400)
  await admin('reminders', { ...settings, students: false }, 400)
  await admin('reminders', settings)
  await admin('reminders', settings, 409)
  const charge = { sessionId: session.id, dueDate: session.startDate, amountMinor: 12500, name: 'Bus pass' }
  await admin('fees', { ...charge, studentId: school.students.find((s) => s.id !== child).id })
  const feeId = (await admin('fees', { ...charge, studentId: child })).fees[0].id
  assert.equal((await parent()).feeReminders, undefined)
  assert.deepEqual((await student()).feeReminders.feeIds, [feeId])
  await admin('reminders', { ...settings, parents: true, revision: 1 })
  assert.deepEqual((await parent()).feeReminders.feeIds, [feeId])
  const payment = { sessionId: session.id, feeId, date: session.startDate }
  await admin('payments', { ...payment, amountMinor: 5000 })
  assert.equal((await parent()).online.balances[0].balanceMinor, 7500)
  await admin('adjustments', { ...payment, amountMinor: 7500, reason: 'Award', type: 'scholarship' })
  assert.equal((await student()).feeReminders, undefined)
  assert.equal((await parent()).feeReminders, undefined)
})

test('only the applying guardian may withdraw child leave, and removing links revokes family access', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor(),
    student = visitor(),
    parent = visitor()
  await admin('login', accounts.admin)
  const studentId = (await student('login', accounts.student)).user.id
  const parentId = (await parent('login', accounts.parent)).user.id
  const data = { studentId, type: 'sick', startDate: '2030-05-01', endDate: '2030-05-03', reason: 'Rest' }
  await parent('childleave', { ...data, studentId: 'STU-999' }, 403)
  const { id } = (await parent('childleave', data)).childLeave[0]
  assert.equal((await student()).leaveRequests[0].viaParent, true)
  await student('leave/' + id, { status: 'cancelled' }, 403, 'PATCH')
  await parent('childleave/' + id, { status: 'cancelled' }, 200, 'PATCH')
  await student('leave', {
    type: 'other',
    reason: 'Personal',
    startDate: data.startDate,
    endDate: data.endDate,
  })
  assert.equal((await parent()).childLeave.length, 1)
  const { sessions } = await parent('family/' + studentId)
  await parent('family/' + studentId + '/' + sessions[0].id)
  await admin('parents/' + parentId, { studentIds: [] }, 200, 'PATCH')
  assert.deepEqual((await parent()).childLeave, [])
  await parent('family/' + studentId, undefined, 403)
  await parent('family/' + studentId + '/' + sessions[0].id, undefined, 403)
})

test('grading locks a submission until reopened and family attachment access follows the current link', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor(),
    student = visitor(),
    parent = visitor(),
    teacher = visitor()
  await admin('login', accounts.admin)
  const {
    user: { id: studentId },
    students: [{ classId }],
  } = await student('login', accounts.student)
  const parentId = (await parent('login', accounts.parent)).user.id
  const { teaching } = await teacher('login', accounts.teacher)
  const subjectId = teaching.subjects.find((s) => s.classIds.includes(classId)).id
  const file = { name: 'math.txt', data: 'NDU=' }
  const {
    coursework: [task],
  } = await teacher('coursework', {
    title: 'Review',
    type: 'assignment',
    details: 'Answer',
    subjectId,
    classId,
    sessionId: teaching.session.id,
    dueDate: teaching.session.endDate,
    file,
  })
  const {
    submissions: [submission],
  } = await student('submissions', { courseworkId: task.id, details: '45', file })
  const route = 'feedback/' + submission.id
  const grade = { score: 95, comment: 'Show your work.', revision: submission.revision }
  await parent(route, grade, 403, 'PATCH')
  await student(route, grade, 403, 'PATCH')
  await teacher(route, { ...grade, score: 101 }, 400, 'PATCH')
  const graded = (await teacher(route, grade, 200, 'PATCH')).submissions[0]
  await teacher(route, grade, 409, 'PATCH')
  assert.equal((await student()).submissions[0].feedback.score, 95)
  assert.equal((await parent()).familyWork[0].submissions[0].feedback.comment, grade.comment)
  const path = 'childfiles/' + studentId + '/'
  assert.deepEqual(await parent(path + task.id), file)
  assert.deepEqual(await parent(path + submission.id), file)
  await student('submissions/' + submission.id, { revision: graded.revision, details: 'New' }, 409, 'PATCH')
  const open = (await teacher(route, { revision: graded.revision }, 200, 'DELETE')).submissions[0]
  const latest = await student(
    'submissions/' + submission.id,
    { revision: open.revision, details: 'New' },
    200,
    'PATCH',
  )
  const [original, reopened] = latest.submissions[0].history
  assert.equal(reopened.action, 'reopened')
  assert.deepEqual(reopened.feedback, graded.feedback)
  assert.deepEqual(await parent(path + original.id), file)
  await admin('parents/' + parentId, { studentIds: [] }, 200, 'PATCH')
  assert.deepEqual((await parent()).familyWork, [])
  await parent(path + task.id, undefined, 403)
  await parent(path + original.id, undefined, 403)
})

test('custom staff see only granted data and lose access immediately when permissions change', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor(),
    staff = visitor(),
    teacher = visitor()
  await admin('login', accounts.admin)
  await teacher('login', accounts.teacher)
  await teacher('accessroles', { name: 'Fake role', grants: ['people'] }, 403)
  await admin('accessroles', { name: 'Unrestricted', grants: ['unknown'] }, 400)
  const role = (await admin('accessroles', { name: 'Purchasing', grants: ['approve'] })).accessControl
    .roles[0]
  const officer = {
    roleId: role.id,
    name: 'Test purchaser',
    email: 'officer@example.org',
    password: 'purch1',
    enabled: true,
  }
  const member = (await admin('officers', officer)).accessControl.accounts[0]
  const before = await staff('login', officer)
  assert.equal(before.user.customTitle, role.name)
  assert.deepEqual(before.user.pages, ['approvals'])
  assert.equal(before.accessControl, undefined)
  assert.equal(before.fees, undefined)
  assert.equal(before.care, undefined)
  assert.equal(before.students.length, 0)
  assert.equal(before.spending.submit, false)
  for (const path of [
    'audit',
    'officers',
    'accessroles',
    'transactions',
    'expenses',
    'expensepolicy',
    'students',
    'fees',
    'workbooks',
  ])
    await staff(path, {}, 403)
  await admin('accessroles/' + role.id, { revision: role.revision }, 409, 'DELETE')
  await admin('accessroles/' + role.id, { ...role, grants: ['library', 'audit'] }, 200, 'PATCH')
  assert.equal((await staff()).user, null)
  await staff('audit', {}, 401)
  const after = await staff('login', officer)
  assert.ok(after.students.length > 0 && after.students.every((s) => !s.email))
  assert.ok(Array.isArray(after.studentlife.reservations))
  assert.equal(after.studentlife.applications, undefined)
  const audit = await staff('audit', { search: 'Purchasing' })
  assert.ok(audit.events.some((r) => r.role === 'Purchasing' && r.actorId === member.id))
  assert.ok(!JSON.stringify(audit).includes(officer.password))
  await admin('officers/' + member.id, { ...member, enabled: false }, 200, 'PATCH')
  assert.equal((await staff()).user, null)
  await staff('login', officer, 401)
})

test('expense approvals post exactly once, disallow self review, survive snapshot conflicts and lock the ledger', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    teacher = visitor(),
    student = visitor()
  const original = await admin('login', accounts.admin)
  const session = original.academicSessions.find((v) => v.active)
  await teacher('login', accounts.teacher)
  await student('login', accounts.student)
  const expense = {
    sessionId: session.id,
    name: 'Equipment',
    type: 'expense',
    category: 'Supplies',
    amountMinor: 2560,
    reference: 'A001',
    date: session.startDate,
  }
  await admin('expensepolicy', { required: true, previous: false })
  await admin('transactions', expense, 409)
  await student('expenses', expense, 403)
  const own = (await admin('expenses', expense)).spending.requests[0]
  await admin('expenses/' + own.id, { action: 'approve' }, 403, 'PATCH')
  const sent = await teacher('expenses', expense)
  assert.equal(sent.spending.requests.length, 1)
  const request = sent.spending.requests[0]
  await teacher('expenses/' + request.id, { action: 'approve' }, 403, 'PATCH')
  await admin('expenses/' + request.id, { action: 'withdraw' }, 403, 'PATCH')
  await admin('expenses/' + request.id, { action: 'decline' }, 400, 'PATCH')
  storage.conflict = true
  await admin('expenses/' + request.id, { action: 'approve' }, 409, 'PATCH')
  storage.conflict = false
  assert.equal((await admin()).transactions.length, original.transactions.length)
  const update = await admin('expenses/' + request.id, { action: 'approve', note: 'Cleared' }, 200, 'PATCH')
  const approved = update.spending.requests.find((r) => r.id === request.id)
  assert.equal(approved.status, 'Approved')
  const tx = update.transactions.find((r) => r.id === approved.transactionId)
  assert.equal(tx.amountMinor, expense.amountMinor)
  assert.ok(tx.approved)
  await admin('expenses/' + request.id, { action: 'approve' }, 409, 'PATCH')
  await admin('expensepolicy', { required: false, previous: true })
  await admin('transactions/' + tx.id, { ...expense, revision: tx.revision }, 409, 'PATCH')
  await admin(
    'transactions/' + tx.id,
    { sessionId: session.id, voided: true, revision: tx.revision },
    200,
    'PATCH',
  )
  assert.ok((await teacher()).spending.requests[0].voided)
  await admin('expenses/' + own.id, { action: 'withdraw' }, 200, 'PATCH')
  const logs = await admin('audit', { resource: 'expenses', search: request.id })
  assert.equal(logs.events.filter((e) => e.operation === 'approve').length, 1)
  assert.ok(logs.events.find((e) => e.operation === 'approve').target.includes(tx.id))
})

test('audit filters are admin-only, ordered, and omit secrets and request bodies', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    student = visitor()
  await student('login', { ...accounts.student, password: 'missed' }, 401)
  await student('login', accounts.student)
  await admin('login', accounts.admin)
  await student('audit', {}, 403)
  const writes = storage.writes
  const log = await admin('audit', { resource: 'login' })
  assert.equal(storage.writes, writes)
  assert.deepEqual(
    log.events.map((r) => r.outcome),
    ['Success', 'Success', 'Rejected'],
  )
  assert.ok(!JSON.stringify(log).includes('missed'))
  assert.ok(!JSON.stringify(log).includes(accounts.admin.password))
  const last = await admin('audit', { before: log.events[1].number, search: 'Rejected' })
  assert.deepEqual(last.events, [log.events[2]])
  await admin('audit', { from: '2028-10-01', to: '2027-10-01' }, 400)
})

test('two-step sign-in, code replay prevention and password recovery work across cold starts', async () => {
  const { visitor } = snapshotStore()
  const first = visitor(),
    second = visitor(),
    anonymous = visitor()
  const account = accounts.admin
  const post = (action, fields = {}, expected) => first('security', { action, ...fields }, expected)
  await anonymous('security', { action: 'status' }, 401)
  await first('login', account)
  await second('login', account)
  assert.deepEqual(await post('status'), { enabled: false, codes: 0 })
  await post('begin', { password: 'Wrong1' }, 403)
  const { uri, key } = await post('begin', account)
  assert.equal(new URL(uri).searchParams.get('secret'), key)
  const bits = [...key]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const { otp } = await import('./security.mjs')
  const code = otp(
    Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2))),
    Math.floor(Date.now() / 30000),
  )
  await second('security', { action: 'enable', code }, 409)
  const { issued } = await post('enable', { code })
  assert.equal(issued.length, 8)
  assert.equal((await second()).user, null)
  assert.deepEqual(await post('status'), { enabled: true, codes: 8 })
  await second('login', account, 428)
  await second('login', { ...account, code }, 403)
  assert.equal((await second('login', { ...account, code: issued[0] })).user.role, 'admin')
  await anonymous('login', { ...account, code: issued[0] }, 403)
  const reset = { action: 'reset', email: account.email, password: 'Edited', code: issued[1] }
  await anonymous('recovery', { ...reset, password: 'too-long' }, 400)
  await anonymous('recovery', { ...reset, email: accounts.student.email }, 403)
  assert.deepEqual(await anonymous('recovery', reset), { reset: true, enabled: true })
  await anonymous('recovery', reset, 403)
  assert.equal((await first()).user, null)
  assert.equal((await second()).user, null)
  await first('login', account, 401)
  const next = { email: reset.email, password: reset.password }
  await first('login', next, 428)
  await first('login', { ...next, code: issued[2] })
  assert.deepEqual(await post('disable', { ...next, code: issued[3] }), { enabled: false, codes: 0 })
  await second('login', next)
  const events = JSON.stringify(await first('audit', {}))
  for (const privateValue of [...issued, key, account.password, reset.password])
    assert.ok(!events.includes(privateValue))
})

test('recovery codes work independently for every role and are invalidated on admin credential changes', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor()
  await admin('login', accounts.admin)
  for (const role of ['teacher', 'parent', 'student']) {
    const person = visitor()
    const { user } = await person('login', accounts[role])
    const { issued } = await person('security', { action: 'codes', password: accounts[role].password })
    assert.equal(issued.length, 8)
    await admin(
      role + 's/' + user.id,
      { name: user.name, email: user.email, password: 'NewPwd' },
      200,
      'PATCH',
    )
    await visitor()(
      'recovery',
      { action: 'reset', email: user.email, code: issued[0], password: 'BadPwd' },
      403,
    )
  }
})

test('daily automation requires a configured job secret and can safely repeat on the same date', async () => {
  const old = process.env.CRON_SECRET
  const { visitor, storage } = snapshotStore()
  const admin = visitor()
  await admin('login', accounts.admin)
  try {
    delete process.env.CRON_SECRET
    await visitor()('daily', undefined, 403)
    process.env.CRON_SECRET = 'local-job'
    await admin('daily', undefined, 403)
    for (let i = 0; i < 2; i++) {
      let data, status
      const response = {
        setHeader() {},
        removeHeader() {},
        writeHead(n) {
          status = n
        },
        end(body) {
          data = JSON.parse(body)
        },
      }
      await handler(storage)(
        { url: '/api/school?route=daily', method: 'GET', headers: { authorization: 'Bearer local-job' } },
        response,
      )
      assert.equal(status, 200)
      assert.deepEqual(data, { completed: 3, failed: [] })
    }
  } finally {
    if (old === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = old
  }
})

test('school assistant uses the signed-in role and excludes delegated accounts', async (t) => {
  t.mock.property(process, 'env', {})
  const send = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected provider call'))
  const { visitor } = snapshotStore()
  const admin = visitor(),
    teacher = visitor(),
    student = visitor(),
    officer = visitor()
  const input = { mode: 'school', question: 'Show attendance.' }
  assert.equal((await visitor()()).assistant, undefined)
  await visitor()('assistant', input, 401)
  for (const [caller, role, page] of [
    [admin, 'admin', 'attendance'],
    [teacher, 'teacher', 'register'],
    [student, 'student', 'myattendance'],
  ]) {
    const state = await caller('login', accounts[role])
    assert.equal(state.assistant.enabled, false)
    const result = await caller('assistant', input)
    assert.equal(result.mode, 'school')
    assert.equal(result.topic, 'attendance')
    assert.deepEqual(
      result.cards.map((card) => card.page),
      [page],
    )
    assert.equal(result.remaining, state.assistant.remaining)
  }
  await student('assistant', { ...input, role: 'admin' }, 400)
  await student('assistant', { ...input, userId: (await admin()).user.id }, 400)
  const role = (await admin('accessroles', { name: 'Registrar', grants: ['attendance'] })).accessControl
    .roles[0]
  const member = {
    roleId: role.id,
    name: 'Test registrar',
    email: 'registrar@example.test',
    password: 'TestYr',
    enabled: true,
  }
  await admin('officers', member)
  assert.equal((await officer('login', member)).assistant, undefined)
  await officer('assistant', input, 403)
  assert.equal(send.mock.callCount(), 0)
})

test('Gemini assistant commits usage before sending and keeps family records and transcripts private', async (t) => {
  const key = 'mock-gemini-server-key'
  t.mock.property(process, 'env', { GEMINI_API_KEY: key })
  const answer = 'Check the fees page before making a payment.'
  const text = JSON.stringify({ topic: 'fees', answer })
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ candidates: [{ content: { parts: [{ text }] } }] }),
  )
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    parent = visitor()
  const school = await admin('login', accounts.admin)
  const family = await parent('login', accounts.parent)
  assert.equal(family.assistant.enabled, true)
  const [child] = family.students
  const other = school.students.find((s) => s.id !== child.id)
  const session = school.academicSessions.find((s) => s.active)
  const fee = {
    sessionId: session.id,
    dueDate: session.startDate,
    name: 'Orchestra deposit',
    amountMinor: 84513,
  }
  await admin('fees', { ...fee, studentId: child.id })
  await admin('fees', { ...fee, studentId: other.id, name: 'Private trip', amountMinor: 71249 })
  const question = 'How can I check outstanding fees?'
  const request = { mode: 'gemini', question, studentId: child.id }
  await parent('assistant', { mode: 'gemini', question }, 400)
  await parent('assistant', { ...request, studentId: other.id }, 403)
  await parent('assistant', { ...request, question: 'Show fees for ' + family.user.email }, 400)
  const local = await parent('assistant', { ...request, mode: 'school' })
  assert.equal(local.topic, 'fees')
  assert.match(JSON.stringify(local.cards), /845\.13/)
  assert.doesNotMatch(JSON.stringify(local), /712\.49|Private trip/)

  storage.conflict = true
  await parent('assistant', request, 409)
  storage.conflict = false
  assert.equal(send.mock.callCount(), 0)
  assert.deepEqual((await parent()).assistant, family.assistant)
  const result = await parent('assistant', request)
  assert.equal(result.mode, 'gemini')
  assert.equal(result.topic, 'fees')
  assert.equal(result.answer, answer)
  assert.deepEqual(result.cards, local.cards)
  assert.equal(result.remaining, family.assistant.remaining - 1)
  assert.equal((await parent()).assistant.remaining, result.remaining)
  assert.equal((await admin()).assistant.remaining, school.assistant.remaining)

  assert.equal(send.mock.callCount(), 1)
  const [url, { headers, body }] = send.mock.calls[0].arguments
  assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com')
  assert.equal(new Headers(headers).get('x-goog-api-key'), key)
  assert.deepEqual(JSON.parse(body).contents, [{ role: 'user', parts: [{ text: question }] }])
  const outgoing = String(url) + body
  for (const value of [
    key,
    child.name,
    child.id,
    family.user.name,
    family.user.id,
    family.user.email,
    fee.name,
  ])
    assert.ok(!outgoing.includes(value))
  assert.doesNotMatch(outgoing, /845\.?13|712\.?49|Private trip/)
  const audit = JSON.stringify(await admin('audit', {}))
  assert.ok(!audit.includes(question) && !audit.includes(answer))
  assert.ok(!JSON.stringify([family, result, audit]).includes(key))

  await admin('parents/' + family.user.id, { studentIds: [] }, 200, 'PATCH')
  await parent('assistant', { ...request, mode: 'school' }, 403)
  await parent('assistant', request, 403)
  assert.equal(send.mock.callCount(), 1)
})

test('assistant payment review is read-only and only the reviewing session can commit one receipt', async (t) => {
  t.mock.property(process, 'env', { GEMINI_API_KEY: 'mock-gemini-server-key' })
  const send = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected provider call'))
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    otherDevice = visitor()
  const school = await admin('login', accounts.admin)
  await otherDevice('login', accounts.admin)
  const { id: sessionId, startDate: date } = school.academicSessions.find((s) => s.active)
  const studentId = school.students[0].id
  const before = await admin('fees', { sessionId, studentId, dueDate: date, name: 'Books', amountMinor: 500 })
  const values = { studentId, feeId: before.fees[0].id, amount: '1.23', date, reference: 'test' }
  const question = 'Record a payment for the book club.'
  const input = { stage: 'review', kind: 'payment', question, values }
  const writes = storage.writes
  const { fields, review } = await admin('assistant', input)
  assert.ok(fields.length && review.rows.length)
  assert.ok(review.token)
  assert.equal(storage.writes, writes)
  assert.deepEqual(await admin(), before)

  const confirm = { ...input, stage: 'confirm', token: review.token }
  await otherDevice('assistant', confirm, 409)
  await admin('assistant', { ...confirm, token: 'invalid' }, 409)
  await admin('assistant', { ...confirm, values: { ...values, amount: '1.24' } }, 409)
  storage.conflict = true
  await admin('assistant', confirm, 409)
  storage.conflict = false
  assert.equal(storage.writes, writes)
  assert.deepEqual(await admin(), before)

  const paid = await admin('assistant', confirm)
  const [fee] = paid.fees
  assert.equal(fee.id, values.feeId)
  assert.equal(fee.amountMinor, 500)
  assert.deepEqual(fee.payments, [
    { id: 'PAY-001', date, amountMinor: 123, reference: 'test', voided: false },
  ])
  await admin('assistant', confirm, 409)
  assert.equal(storage.writes, writes + 1)
  assert.deepEqual((await otherDevice()).fees, paid.fees)
  const audit = await admin('audit', {})
  const payments = audit.events.filter((event) => event.resource === 'payments')
  assert.equal(payments.length, 1)
  assert.equal(payments[0].actorId, school.user.id)
  assert.equal(payments[0].outcome, 'Success')
  assert.ok(payments[0].target.includes(fee.payments[0].id))
  for (const value of [question, review.token]) assert.ok(!JSON.stringify(audit).includes(value))
  assert.equal(send.mock.callCount(), 0)
})

test('assistant payment requires admin access and a fresh review after a fee changes', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    teacher = visitor(),
    student = visitor()
  const school = await admin('login', accounts.admin)
  await teacher('login', accounts.teacher)
  const studentId = (await student('login', accounts.student)).user.id
  const { id: sessionId, startDate: date } = school.academicSessions.find((s) => s.active)
  const charge = { sessionId, studentId, dueDate: date, name: 'Books', amountMinor: 500 }
  const feeId = (await admin('fees', charge)).fees[0].id
  const values = { studentId, feeId, amount: '1.23', date, reference: 'test' }
  const input = { stage: 'review', kind: 'payment', question: '', values }
  const { review } = await admin('assistant', input)
  const confirm = { ...input, stage: 'confirm', token: review.token }
  const writes = storage.writes
  for (const caller of [student, teacher]) {
    await caller('assistant', { ...input, stage: 'form', values: {} }, 403)
    await caller('assistant', input, 403)
    await caller('assistant', confirm, 403)
  }
  assert.equal(storage.writes, writes)

  // The payment would still fit, but the balance shown during review is stale.
  const changed = await admin('fees/' + feeId, { sessionId, amountMinor: 600 }, 200, 'PATCH')
  await admin('assistant', confirm, 409)
  assert.equal(storage.writes, writes + 1)
  assert.deepEqual(await admin(), changed)
})

test('assistant attendance confirmation rechecks the teacher’s current roster', async () => {
  const { visitor, storage } = snapshotStore()
  const admin = visitor(),
    teacher = visitor()
  await admin('login', accounts.admin)
  const { teaching, user } = await teacher('login', accounts.teacher)
  const { id: studentId, classId } = teaching.students[0]
  const values = { classId, studentId, date: teaching.session.startDate, status: 'present' }
  const input = { stage: 'review', kind: 'attendance', question: '', values }
  const { review } = await teacher('assistant', input)
  const revoked = await admin('teachers/' + user.id, { subjectIds: [] }, 200, 'PATCH')
  const writes = storage.writes
  await teacher('assistant', { ...input, stage: 'confirm', token: review.token }, 403)
  assert.equal(storage.writes, writes)
  assert.deepEqual((await admin()).attendance, revoked.attendance)
})

async function transporterSchool() {
  const { visitor, storage } = snapshotStore()
  const admin = visitor()
  const school = await admin('login', accounts.admin)
  assert.deepEqual(school.transporters, [])
  async function addRoute(name, student) {
    const fleet = await admin('vehicles', { name: name + ' bus', plate: 'CW-' + name, capacity: 12 })
    const vehicle = fleet.vehicles.at(-1)
    const stops = [{ name: name + ' park', pickup: '07:45', dropoff: '15:20' }]
    const route = (await admin('routes', { name, vehicleId: vehicle.id, stops })).routes.at(-1)
    const rider = { studentId: student.id, routeId: route.id, stopId: route.stops[0].id }
    await admin('riders', rider)
    return { vehicle, route, rider, student }
  }
  const north = await addRoute('North', school.students[0])
  const south = await addRoute('South', school.students[1])
  const details = {
    name: 'Test driver',
    email: 'driver@example.test',
    phone: '555-0101',
    routeIds: [north.route.id],
    enabled: true,
  }
  const login = { email: details.email, password: 'TestD1', role: 'transporter' }
  const created = await admin('transporters', { ...details, password: login.password })
  const [driver] = created.transporters
  assert.match(driver.id, /^DRV-\d+$/)
  assert.deepEqual(created.transporters, [{ ...details, id: driver.id, revision: 1 }])
  return { visitor, storage, admin, north, south, driver, login, sessionId: created.feeSessionId }
}

function assignedRoute(route, driver) {
  return { ...route, transporter: { name: driver.name, phone: driver.phone, onShift: false } }
}

test('transporters see only their assigned bus and riders across cold starts', async () => {
  const { visitor, storage, north, south, driver, login, sessionId } = await transporterSchool()
  const device = visitor()
  await device('login', { ...login, role: 'admin' }, 401)
  await device('login', { ...accounts.admin, role: 'transporter' }, 401)
  const state = await device('login', login)
  assert.equal(state.user.id, driver.id)
  assert.equal(state.user.role, 'transporter')
  assert.deepEqual(state.routes, [assignedRoute(north.route, driver)])
  assert.deepEqual(state.vehicles, [north.vehicle])
  assert.deepEqual(state.riders, [north.rider])
  assert.deepEqual(state.students, [
    { id: north.student.id, name: north.student.name, email: '', classId: null },
  ])
  assert.deepEqual(
    state.connect.buses.map((bus) => bus.id),
    [north.route.id],
  )
  assert.deepEqual(state.dispatch, { events: [] })
  for (const key of ['parents', 'teachers', 'classes', 'subjects', 'activity'])
    assert.deepEqual(state[key], [])
  for (const key of [
    'transporters',
    'accessControl',
    'familyWork',
    'childLeave',
    'learning',
    'teaching',
    'attendance',
    'exams',
    'gradingScales',
    'fees',
    'transactions',
    'assistant',
  ])
    assert.equal(state[key], undefined, key)
  const view = JSON.stringify(state)
  for (const value of [
    north.student.email,
    south.student.name,
    south.route.id,
    south.vehicle.plate,
    login.password,
  ])
    assert.ok(!view.includes(value))

  const writes = storage.writes
  assert.deepEqual(await device(), state)
  assert.deepEqual((await device('tracking/' + north.route.id)).route, state.connect.buses[0])
  await device('tracking/' + south.route.id, undefined, 404)
  await device('tracking/' + south.route.id, { action: 'stop' }, 404, 'PATCH')
  await device('dispatch', { action: 'trip', ...south.rider, event: 'pickup' }, 404)
  await device('dispatch', { action: 'clear', ...north.rider }, 403)
  await device('family/' + north.student.id, undefined, 403)
  for (const path of ['fees/', 'myfees/']) await device(path + sessionId, undefined, 403)
  for (const path of ['audit', 'assistant', 'marks', 'grading', 'fees', 'students', 'register'])
    await device(path, {}, 403)
  await device('routes/' + north.route.id, { name: 'Changed' }, 403, 'PATCH')
  await device('vehicles/' + north.vehicle.id, { capacity: 20 }, 403, 'PATCH')
  await device('riders/' + north.student.id, {}, 403, 'DELETE')
  assert.equal(storage.writes, writes)
})

test('only administrators manage transporter accounts, even with delegated transport permissions', async () => {
  const { admin, visitor, driver, login, south } = await transporterSchool()
  const path = 'transporters/' + driver.id
  const change = { revision: driver.revision, routeIds: [south.route.id] }
  const other = {
    name: 'Second driver',
    email: 'second@example.test',
    password: 'TestD2',
    phone: '555-0102',
    routeIds: [south.route.id],
    enabled: true,
  }
  const guest = visitor()
  await guest('transporters', other, 401)
  await guest(path, change, 401, 'PATCH')
  const role = (await admin('accessroles', { name: 'Bus office', grants: ['transport'] })).accessControl
    .roles[0]
  const staff = { name: 'Bus manager', email: 'manager@example.test', password: 'TestM1' }
  await admin('officers', { ...staff, roleId: role.id, enabled: true })
  for (const account of [accounts.student, accounts.parent, accounts.teacher, staff, login]) {
    const caller = visitor()
    const state = await caller('login', account)
    assert.equal(state.transporters, undefined)
    await caller('transporters', other, 403)
    await caller(path, change, 403, 'PATCH')
  }
  await admin('transporters', { ...other, password: 'short' }, 400)
  await admin('transporters', { ...other, routeIds: driver.routeIds }, 409)
  assert.deepEqual((await admin()).transporters, [driver])
  const created = await admin('transporters', other)
  assert.equal(created.transporters.length, 2)
  await admin(path, change, 409, 'PATCH')
  assert.deepEqual((await admin()).transporters, created.transporters)
  const audit = JSON.stringify(await admin('audit', { resource: 'transporters' }))
  for (const secret of [login.password, other.password, driver.phone, other.phone])
    assert.ok(!audit.includes(secret))
})

test('transporter access follows committed route changes and disabling revokes every session', async () => {
  const { visitor, storage, admin, north, south, driver, login } = await transporterSchool()
  const first = visitor()
  const second = visitor()
  const before = await first('login', login)
  await second('login', login)
  const path = 'transporters/' + driver.id
  const both = { revision: driver.revision, routeIds: [north.route.id, south.route.id] }
  const writes = storage.writes
  storage.conflict = true
  await admin(path, both, 409, 'PATCH')
  storage.conflict = false
  assert.equal(storage.writes, writes)
  assert.deepEqual(await first(), before)
  assert.deepEqual((await admin()).transporters, [driver])

  const [updated] = (await admin(path, both, 200, 'PATCH')).transporters
  assert.deepEqual(updated, { ...driver, routeIds: both.routeIds, revision: driver.revision + 1 })
  assert.deepEqual((await second()).routes, [
    assignedRoute(north.route, updated),
    assignedRoute(south.route, updated),
  ])
  await admin(path, { revision: driver.revision, enabled: false }, 409, 'PATCH')
  const change = { revision: updated.revision, routeIds: [] }
  const [removed] = (await admin(path, change, 200, 'PATCH')).transporters
  assert.deepEqual(removed.routeIds, [])
  for (const device of [first, second]) {
    const state = await device()
    assert.equal(state.user.id, driver.id)
    for (const key of ['routes', 'riders', 'vehicles', 'students']) assert.deepEqual(state[key], [])
    assert.deepEqual(state.connect.buses, [])
    await device('tracking/' + north.route.id, undefined, 404)
    await device('dispatch', { action: 'trip', ...north.rider, event: 'pickup' }, 404)
  }
  const { id, ...details } = removed
  const edit = { ...details, phone: '555-0123', enabled: false }
  const disabled = await admin(path, edit, 200, 'PATCH')
  assert.deepEqual(disabled.transporters, [{ id, ...edit, revision: removed.revision + 1 }])
  for (const device of [first, second]) {
    assert.equal((await device()).user, null)
    await device('tracking/' + north.route.id, undefined, 401)
  }
  await visitor()('login', login, 401)
  await admin(path, { revision: disabled.transporters[0].revision, enabled: true }, 200, 'PATCH')
  for (const device of [first, second]) assert.equal((await device()).user, null)
  assert.equal((await first('login', login)).user.id, driver.id)
})

test('independent school snapshot, accounts, cookies and suspension survive cold starts', async () => {
  const { visitor } = snapshotStore()
  const owner = visitor()
  await owner('login', accounts.admin)
  const login = { email: 'owner@example.test', password: 'XZkAef' }
  const data = {
    ...login,
    name: 'North campus',
    code: 'north',
    action: 'create',
    adminName: 'Morgan West',
    currentPassword: accounts.admin.password,
  }
  const created = await owner('network', data)
  assert.equal(created.network.schools[0].code, 'north')
  const headers = { 'x-classwell-school': 'north' }
  const visit = (path, body, status = 200) => owner(path, body, status, body ? 'POST' : 'GET', headers)
  assert.equal((await visit('state')).user, null)
  await visit('login', accounts.admin, 401)
  const school = await visit('login', login)
  assert.equal(school.branding.name, data.name)
  assert.equal(school.students.length, 0)
  assert.equal(school.network, undefined)
  assert.equal(
    school.accessControl.presets.some((r) => r.grants.includes('network')),
    false,
  )
  await visit('network', data, 403)
  await visit('classes', { name: 'Only at North' })
  assert.deepEqual(
    (await visit('state')).classes.map((c) => c.name),
    ['Only at North'],
  )
  const root = await owner()
  assert.equal(root.user.email, accounts.admin.email)
  assert.ok(root.classes.length > 1)
  assert.ok(!root.classes.some((c) => c.name === 'Only at North'))
  const toggle = {
    action: 'toggle',
    code: 'north',
    currentPassword: accounts.admin.password,
    revision: root.network.schools[0].revision,
  }
  const paused = await owner('network', toggle)
  await visit('state', undefined, 404)
  await owner('network', { ...toggle, revision: paused.network.schools[0].revision })
  assert.equal((await visit('state')).user, null)
  assert.equal((await visit('login', login)).classes[0].name, 'Only at North')
})
test('alumni portal access needs a matching link and omits internal notes', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor(),
    member = visitor()
  await admin('login', accounts.admin)
  const credentials = { email: 'alumnus@example.test', password: 'XXbLyy' }
  const created = await admin('officers', {
    ...credentials,
    name: 'Jamie',
    roleId: 'preset:alumni-member',
    enabled: true,
  })
  const userId = created.graduates.accounts[0].id
  const roster = (
    await admin('alumni', { name: 'Jamie', year: 2025, className: 'A', notes: 'Private staff notes' })
  ).graduates.roster
  const alumnus = roster[0].id
  assert.equal((await member('login', credentials)).graduates.profile, undefined)
  const link = { action: 'link', userId, alumnus, previous: null }
  await admin('graduates', link)
  assert.equal((await member()).user, null)
  const own = await member('login', credentials)
  assert.equal(own.graduates.profile.notes, undefined)
  assert.equal(own.graduates.accounts, undefined)
  assert.equal(own.network, undefined)
  await member('graduates', { action: 'request', alumnus: 'ALM-9000', detail: 'bad' }, 403)
  await member('graduates', { action: 'request', alumnus, detail: 'Transcript for 2025' })
  const pending = (await admin()).graduates.requests[0]
  await admin('graduates', { action: 'respond', request: pending.id, response: 'Ready at the office' })
  assert.equal((await member()).graduates.requests[0].response, 'Ready at the office')
  await member('graduates', { action: 'respond', request: pending.id, response: 'Override' }, 403)
  const preview = { action: 'preview', request: pending.id }
  await member('graduates', preview, 403)
  const original = await admin('graduates', preview)
  assert.equal(original.values.name, 'Jamie')
  const issue = {
    action: 'issue',
    request: pending.id,
    confirm: true,
    fingerprint: original.fingerprint,
    statement: 'History 89 / 100',
  }
  await admin('graduates', { ...issue, fingerprint: 'stale' }, 409)
  await member('graduates', issue, 403)
  await admin('graduates', issue)
  await admin('graduates', issue, 409)
  const code = (await member()).graduates.requests[0].transcript.code
  const data = { action: 'document', request: pending.id, code }
  const signed = await member('graduates', data)
  assert.equal(JSON.parse(signed.document).statement, issue.statement)
  const publicResult = await visitor()('verifytranscript', { code })
  assert.equal(publicResult.digest, transcriptHash('sha256').update(signed.document).digest('hex'))
  assert.equal(publicResult.revoked, null)
  assert.doesNotMatch(JSON.stringify(publicResult), /Jamie|History|example.test|alumnus|notes|89 \/ 100/)
  await visitor()('verifytranscript', { code: 'invalid' }, 404)
  await visitor()('graduates', data, 401)
  await admin('graduates', { action: 'revoke', request: pending.id, code, reason: 'Correction needed' })
  await member('graduates', data, 404)
  assert.ok((await visitor()('verifytranscript', { code })).revoked)
  assert.notEqual((await admin('graduates', issue)).graduates.requests[0].transcript.code, code)
})
test('strong credentials are opt in and attendance terminal events are scoped and replay safe', async () => {
  const { visitor } = snapshotStore()
  const admin = visitor(),
    device = visitor()
  await admin('login', accounts.admin)
  const currentPassword = accounts.admin.password
  const update = {
    action: 'configure',
    currentPassword,
    minimum: 12,
    complex: true,
    mfa: 'none',
    revision: 0,
  }
  await admin('policy', { ...update, mfa: 'everyone' }, 409)
  await admin('policy', update)
  const person = { name: 'Teacher', email: 'new.teacher@example.test', password: 'XRkABC' }
  await admin('teachers', person, 400)
  await admin('teachers', { ...person, password: 'Stringofletters' }, 400)
  await admin('teachers', { ...person, password: 'NewTeacher1234' })
  await visitor()('login', accounts.admin)
  const secret = '1'.repeat(64)
  const policy = (await admin('policy', { action: 'register', secret, name: 'Test gate', currentPassword }))
    .policy
  assert.ok(!JSON.stringify(policy).includes(secret))
  const event = { event: 'checkin-1', timestamp: Date.now(), subject: 'STU-001' }
  const send = (payload, expected = 200) =>
    device('terminal', payload, expected, 'POST', { authorization: 'Bearer ' + secret })
  await device('terminal', event, 403)
  await send({ ...event, biometrics: 'forbidden' }, 400)
  assert.equal((await send(event)).accepted, true)
  assert.equal((await send(event)).duplicate, true)
  assert.equal((await send({ ...event, event: 'checkin-2' })).unchanged, true)
  await admin('policy', { action: 'revoke', terminal: policy.terminals[0].id, currentPassword })
  await send(event, 403)
})

test('assignment bundles and historical files retain ownership and private blob access', async () => {
  const { visitor, files } = snapshotStore()
  const student = visitor(),
    teacher = visitor(),
    admin = visitor(),
    parent = visitor(),
    peer = visitor()
  await admin('login', accounts.admin)
  const school = await student('login', accounts.student)
  const { teaching } = await teacher('login', accounts.teacher)
  await parent('login', accounts.parent)
  const classId = school.students[0].classId
  const subjectId = teaching.subjects.find((s) => s.classIds.includes(classId)).id
  const second = { name: 'Peer', email: 'peer@example.test', password: 'TestXw' }
  await admin('students', { ...second, classId })
  await peer('login', second)
  const docs = ['Instructions', 'Examples', 'Checklist'].map((name) => ({
    name: name + '.txt',
    data: Buffer.from(name).toString('base64'),
  }))
  const task = {
    type: 'assignment',
    title: 'Review',
    sessionId: teaching.session.id,
    classId,
    subjectId,
    dueDate: teaching.session.endDate,
  }
  await teacher('coursework', { ...task, files: [...docs, ...docs] }, 400)
  await teacher('coursework', { ...task, files: [docs[0], { name: 'invalid.jpg', data: 'YWJj' }] }, 400)
  assert.equal(files.size, 1)
  const [post] = (await teacher('coursework', { ...task, files: docs })).coursework
  assert.equal(files.size, 4)
  assert.equal(post.extraFiles.length, 2)
  assert.equal(post.extraFiles[0].fileKey, undefined)
  const extra = post.extraFiles[0].id
  assert.deepEqual(await student('files/' + extra), docs[1])
  const edited = (
    await teacher(
      'coursework/' + post.id,
      { revision: 1, files: [{ id: post.id }, { id: post.extraFiles[1].id }] },
      200,
      'PATCH',
    )
  ).coursework[0]
  assert.equal(files.size, 3)
  assert.equal(edited.extraFiles[0].name, docs[2].name)
  await student('files/' + extra, undefined, 404)
  const input = { courseworkId: post.id, files: docs }
  const [answer] = (await student('submissions', input)).submissions
  const [first, last] = answer.extraFiles
  await peer('submissions', { ...input, files: [{ id: first.id }] }, 400)
  await peer('files/' + last.id, undefined, 404)
  const previous = await student(
    'submissions/' + answer.id,
    { revision: 1, files: [{ id: last.id }] },
    200,
    'PATCH',
  )
  const now = previous.submissions[0]
  assert.equal(now.file, null)
  assert.deepEqual(now.extraFiles, [last])
  assert.deepEqual(now.history[0].extraFiles, [first, last])
  assert.deepEqual(await teacher('files/' + first.id), docs[1])
  assert.deepEqual(await parent('childfiles/' + school.user.id + '/' + last.id), docs[2])
  await peer('files/' + first.id, undefined, 404)
  await student('submissions/' + answer.id, { revision: 2, files: [{ id: first.id }] }, 400, 'PATCH')
  await admin('students/' + school.user.id, { classId: null }, 200, 'PATCH')
  await teacher('files/' + first.id, undefined, 404)
  await student('files/' + last.id, undefined, 404)
  await parent('childfiles/' + school.user.id + '/' + last.id, undefined, 404)
})

test('evidence uploads use private storage and re-evaluate exam request access', async () => {
  const { visitor, files } = snapshotStore()
  const admin = visitor(),
    student = visitor(),
    teacher = visitor(),
    parent = visitor()
  await admin('login', accounts.admin)
  const school = await student('login', accounts.student)
  const { teaching } = await teacher('login', accounts.teacher)
  await parent('login', accounts.parent)
  const classId = school.students[0].classId
  const studentId = school.user.id
  const { id: sessionId, startDate: date } = teaching.session
  const subjectId = teaching.subjects.find((s) => s.classIds.includes(classId)).id
  const exam = (
    await admin('exams', { sessionId, subjectId, classId, name: 'Test', totalMarks: 10, date, time: '10:00' })
  ).exams[0]
  await teacher('marks/' + exam.id, { results: [{ studentId, marks: 8, previous: null }] }, 200, 'PATCH')
  const evidence = { name: 'Request.txt', data: Buffer.alloc(130000, 65).toString('base64') }
  const request = {
    action: 'request',
    examId: exam.id,
    kind: 'appeal',
    reason: 'Check part two',
    studentId,
    previous: 8,
    evidence,
  }
  await student('assessment', { ...request, evidence: { ...evidence, name: 'fake.png' } }, 400)
  assert.equal(files.size, 1)
  const [accepted] = (await student('assessment', request)).assessment.requests
  assert.equal(files.size, 2)
  assert.equal(accepted.evidence.fileKey, undefined)
  const path = 'assessment/' + accepted.evidence.id
  for (const actor of [student, teacher, admin]) assert.deepEqual(await actor(path), evidence)
  await parent(path, undefined, 404)
  await visitor()(path, undefined, 401)
  await admin('students/' + studentId, { classId: null }, 200, 'PATCH')
  await teacher(path, undefined, 404)
})

test('delegated roles switch per session, enforce branch access, audit the acting role and revoke all assigned sessions', async (t) => {
  t.mock.property(process, 'env', {})
  const { visitor } = snapshotStore()
  const admin = visitor()
  const staff = visitor()
  const second = visitor()
  const initial = await admin('login', accounts.admin)
  const branchId = (
    await admin('branches', {
      name: 'North campus',
      classIds: [initial.classes[0].id],
      teacherIds: [],
    })
  ).registry.branches[0].id
  const { accessControl } = await admin('officers', {
    name: 'School manager',
    email: 'manager@role.example',
    password: 'TestMy',
    roleId: 'preset:fee-cashier',
    enabled: true,
    branchId,
    additionalRoleIds: ['preset:admissions-officer'],
  })
  const officeAccount = accessControl.accounts[0]
  const credentials = { email: officeAccount.email, password: 'TestMy' }
  const primary = officeAccount.roleId
  const [alternate] = officeAccount.additionalRoleIds
  const swap = { action: 'switch', previous: primary, roleId: alternate }
  const login = await staff('login', credentials)
  await second('login', credentials)
  assert.deepEqual(
    login.officeAccess.roles.map((r) => r.id),
    [primary, alternate],
  )
  assert.equal(login.officeAccess.roleId, primary)
  assert.equal(login.officeAccess.branch, 'North campus')
  assert.ok(login.fees)
  assert.equal(login.admissions, undefined)
  assert.deepEqual(login.assistant.actions, [])
  const query = { mode: 'school', question: 'How much is outstanding in fees?' }
  const reply = await staff('assistant', query)
  const balance = login.fees.reduce(
    (total, row) =>
      total + row.amountMinor - row.payments.reduce((sum, p) => sum + (p.voided ? 0 : p.amountMinor), 0),
    0,
  )
  assert.equal(reply.topic, 'fees')
  assert.equal(
    reply.cards[0].summary,
    (balance / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
      ' outstanding.',
  )
  await staff('assistant', { ...query, question: 'Collect 20 in fees' }, 403)
  await staff('assistant', { stage: 'form', kind: 'payment' }, 403)
  await staff('assistant', { ...query, classId: initial.classes[1].id }, 403)
  await staff('assistant', { ...query, staffRoleId: alternate }, 400)
  await staff('switchrole', { ...swap, roleId: 'ACL-500' }, 403)
  await admin('switchrole', swap, 403)
  await staff('admissions', {}, 403)
  const next = await staff('switchrole', swap)
  assert.equal(next.officeAccess.roleId, alternate)
  assert.equal(next.fees, undefined)
  assert.ok(next.admissions)
  assert.equal((await second()).officeAccess.roleId, primary)
  assert.equal((await staff()).officeAccess.roleId, alternate)
  assert.deepEqual((await staff('assistant', query)).cards, [])
  await staff('assistant', { ...query, previousTopic: 'fees' }, 400)
  await staff('fees', {}, 403)
  await staff('switchrole', swap, 409)
  await staff('admissions', {}, 409, 'POST', { 'x-classwell-role': primary })
  await staff('admissions', {
    classId: initial.classes[0].id,
    sessionId: initial.feeSessionId,
    name: 'New applicant',
    phone: '0123456',
  })
  await staff(
    'admissions',
    {
      classId: initial.classes[1].id,
      sessionId: initial.feeSessionId,
      name: 'Other student',
      phone: '0123456',
    },
    403,
  )
  const activity = await admin('audit', { search: officeAccount.id })
  assert.ok(
    activity.events.some(
      (e) => e.resource === 'switchrole' && e.role === 'Fee cashier' && e.target === alternate,
    ),
  )
  assert.ok(activity.events.some((e) => e.resource === 'admissions' && e.role === 'Admissions officer'))
  const assignedRole = accessControl.roles.find((r) => r.id === alternate)
  await admin('accessroles/' + alternate, { revision: assignedRole.revision }, 409, 'DELETE')
  await admin('accessroles/' + alternate, { ...assignedRole, grants: ['library'] }, 409, 'PATCH')
  await admin('accessroles/' + alternate, { ...assignedRole, grants: ['admissionView'] }, 200, 'PATCH')
  assert.equal((await staff()).user, null)
  assert.equal((await second()).user, null)
  await staff('login', credentials)
  assert.equal((await staff('switchrole', swap)).assistant, undefined)
  await staff('assistant', query, 403)
  assert.equal(
    (await staff('switchrole', { action: 'switch', roleId: primary, previous: alternate })).officeAccess
      .roleId,
    primary,
  )
  await staff('switchrole', swap)
  await admin('officers/' + officeAccount.id, { ...officeAccount, additionalRoleIds: [] }, 200, 'PATCH')
  assert.equal((await staff()).user, null)
  assert.equal((await staff('login', credentials)).officeAccess.roles.length, 1)
  await staff('switchrole', swap, 403)
})
