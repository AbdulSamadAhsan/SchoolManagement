// Share a selected project in a disposable school. No external links are followed.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { chromium, request } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const login = Object.fromEntries(
  ['admin', 'teacher', 'student', 'parent', 'peer'].map((role) => [
    role,
    { email: role + '@example.test', password: randomBytes(3).toString('hex') },
  ]),
)
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin: login.admin })
const clients = []
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const baseURL = 'http://127.0.0.1:' + server.address().port
  async function post(client, path, data, status = 200) {
    const res = await client.post('/api/' + path, { data })
    assert.equal(res.status(), status, path + ' returned ' + res.status())
    return res.json()
  }
  async function account(role) {
    const client = await request.newContext({ baseURL })
    clients.push(client)
    await post(client, 'login', login[role])
    return client
  }
  const admin = await account('admin')
  await post(admin, 'classes', { name: 'Spruce' })
  await post(admin, 'subjects', { name: 'Art', classIds: ['CLS-001'] })
  await post(admin, 'students', { name: 'Mel Student', classId: 'CLS-001', ...login.student })
  await post(admin, 'students', { name: 'Peer Student', classId: 'CLS-001', ...login.peer })
  await post(admin, 'parents', { name: 'Sam Parent', studentIds: ['STU-001'], ...login.parent })
  const school = await post(admin, 'teachers', {
    name: 'Alex Teacher',
    subjectIds: ['SUB-001'],
    ...login.teacher,
  })
  const year = school.academicSessions.find((s) => s.active)
  const teacher = await account('teacher')
  const parent = await account('parent')
  const peer = await account('peer')
  const { coursework } = await post(teacher, 'coursework', {
    title: 'Private assignment',
    details: 'Describe the project.',
    sessionId: year.id,
    classId: 'CLS-001',
    subjectId: 'SUB-001',
    type: 'assignment',
    dueDate: year.endDate,
  })
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const errors = []
  async function page() {
    const p = await browser.newPage({ baseURL, viewport: { width: 360, height: 830 } })
    p.setDefaultTimeout(15000)
    p.on('pageerror', (e) => errors.push(e.message))
    return p
  }
  const owner = await page()
  const publicPage = await page()
  const api = owner.request
  await post(api, 'login', login.student)
  const {
    submissions: [submission],
  } = await post(api, 'submissions', {
    courseworkId: coursework[0].id,
    details: 'My confidential reflection.',
    file: { name: 'private-notes.txt', data: Buffer.from('Private homework').toString('base64') },
  })
  const project = {
    name: 'Illustrated journal',
    category: 'Drawing',
    date: '2026-03-04',
    details: 'My sketches of local trees.',
    url: 'https://example.test/journal',
  }
  await post(api, 'portfolios', { ...project, name: 'Hidden project' })
  const {
    studentlife: { portfolio },
  } = await post(api, 'portfolios', { ...project, submissionId: submission.id })
  const selected = portfolio.find((p) => p.name === project.name)
  assert.equal(selected.submissionId, submission.id)
  const create = { action: 'create', ids: [selected.id], days: 7, consent: true }
  await post(publicPage.request, 'showcase', create, 401)
  for (const who of [parent, admin, teacher]) await post(who, 'showcase', create, 403)
  await post(peer, 'showcase', create, 404)
  for (const invalid of [{ consent: false }, { ids: [] }, { ids: [selected.id, selected.id] }, { days: 2 }]) {
    await post(api, 'showcase', { ...create, ...invalid }, 400)
  }
  const button = (where, name) => where.getByRole('button', { name, exact: true }).click()
  const dialog = owner.getByRole('dialog')
  const width = async (p) =>
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const alias = 'Sketch club'
  await owner.goto('/#studentlife')
  await button(owner, 'Portfolio')
  await button(owner, 'Share portfolio')
  await dialog.getByLabel('Display name (optional)').fill(alias)
  await dialog.getByLabel(project.name).check()
  await dialog.getByLabel('Link expires after').selectOption('1')
  await dialog.getByRole('checkbox', { name: /Anyone with the link/ }).check()
  const before = Date.now()
  await button(dialog, 'Create link')
  const url = await dialog.getByLabel('Portfolio link').inputValue()
  const shared = new URL(url)
  assert.equal(shared.origin, baseURL)
  assert.equal(shared.search, '')
  assert.match(shared.hash, /^#showcase\/[0-9a-f]{64}$/)
  const token = shared.hash.split('/')[1]
  await width(owner)
  await button(dialog, 'Done')
  const { links, token: listed } = await post(api, 'showcase', { action: 'list' })
  assert.equal(listed, undefined)
  assert.equal(links.length, 1)
  assert.deepEqual(links[0].titles, [project.name])
  const { id, expires } = links[0]
  assert.ok(expires >= before + 86400000 && expires <= Date.now() + 86400000)
  assert.deepEqual((await post(peer, 'showcase', { action: 'list' })).links, [])
  await post(peer, 'showcase', { action: 'revoke', id }, 404)
  await post(publicPage.request, 'exhibit', { token: 'bad' }, 404)
  await post(publicPage.request, 'exhibit', { token: randomBytes(32).toString('hex') }, 404)
  const exhibit = () => post(publicPage.request, 'exhibit', { token })
  // The complete public payload excludes names, account and record IDs, submissions, attachments and unselected projects.
  const snapshot = { name: alias, projects: [project], expires }
  assert.deepEqual(await exhibit(), snapshot)
  assert.equal((await publicPage.request.get('/api/files/' + submission.id)).status(), 401)
  const show = async () => {
    await publicPage.getByRole('heading', { name: alias, exact: true }).waitFor()
    await publicPage.getByRole('heading', { name: project.name, exact: true }).waitFor()
    await publicPage.getByText(project.details, { exact: true }).waitFor()
    const link = publicPage.getByRole('link', { name: project.url })
    assert.equal(await link.getAttribute('href'), project.url)
    assert.match(await link.getAttribute('rel'), /noreferrer/)
    assert.doesNotMatch(
      await publicPage.getByRole('main').innerText(),
      /Mel Student|Hidden project|Private assignment|confidential|private-notes|Future project/,
    )
    await width(publicPage)
  }
  await publicPage.goto(url)
  await show()
  const updated = await api.patch('/api/portfolios/' + selected.id, {
    data: { name: 'Future project', details: 'New description' },
  })
  assert.ok(updated.ok())
  assert.deepEqual(await exhibit(), snapshot)
  assert.ok((await api.delete('/api/portfolios/' + selected.id, { data: {} })).ok())
  assert.deepEqual(await exhibit(), snapshot)
  await publicPage.reload()
  await show()
  await owner.reload()
  await button(owner, 'Portfolio')
  await button(owner, 'Share portfolio')
  await button(dialog, 'Revoke link')
  await dialog.getByText('Active links', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual((await post(api, 'showcase', { action: 'list' })).links, [])
  await post(publicPage.request, 'exhibit', { token }, 404)
  await publicPage.reload()
  await publicPage.getByText(/expired or is no longer available/).waitFor()
  assert.equal(await publicPage.getByRole('heading', { name: alias }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('Selected portfolio sharing, access controls, public snapshot privacy and revocation passed.')
} finally {
  await browser?.close()
  for (const client of clients) await client.dispose()
  server.close()
}
