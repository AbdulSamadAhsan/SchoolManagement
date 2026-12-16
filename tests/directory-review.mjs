import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createSchoolServer } from '../server/index.mjs'
const admin = { email: 'office@school.example', password: randomBytes(3).toString('hex') }
const api = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
await once(api.listen(0, '127.0.0.1'), 'listening')
let browser
try {
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:' + api.address().port })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  assert.equal((await page.request.post('/api/login', { data: admin })).status(), 200)
  const add = await page.request.post('/api/students', { data: { name: 'Alex' } })
  assert.equal(add.status(), 200)
  const {
    students: [{ id }],
  } = await add.json()
  await page.goto('/#students')
  await button('Actions for Alex').click()
  await button('Edit student').click()
  await dialog.locator('[name=name]').fill('My edit')
  await dialog.locator('[name=email]').fill('contact@school.example')
  assert.equal(
    (await page.request.patch('/api/students/' + id, { data: { name: 'Other edit' } })).status(),
    200,
  )
  await button('Save changes').click()
  await button('Review latest').waitFor()
  assert.match(await dialog.innerText(), /Other edit/)
  assert.match(await dialog.innerText(), /My edit/)
  await button('Review latest').click()
  assert.equal(await dialog.locator('[name=name]').inputValue(), 'Other edit')
  assert.equal(await dialog.locator('[name=email]').inputValue(), 'contact@school.example')
  await button('Save changes').click()
  await dialog.waitFor({ state: 'hidden' })
  await button('Actions for Other edit').click()
  await button('Delete student').click()
  assert.equal(
    (await page.request.patch('/api/students/' + id, { data: { name: 'Protected edit' } })).status(),
    200,
  )
  await button('Delete student', dialog).click()
  await button('Review deletion').waitFor()
  assert.match(await dialog.innerText(), /Protected edit/)
  await button('Review deletion').click()
  assert.match(await dialog.innerText(), /Protected edit/)
  await button('Cancel', dialog).click()
  const state = await (await page.request.get('/api/state')).json()
  assert.equal(state.students[0].name, 'Protected edit')
  assert.equal(state.students[0].email, 'contact@school.example')
  assert.deepEqual(errors, [])
  console.log('Passed stale edit, fresh review, non-overlapping merge, stale delete and cancellation.')
} finally {
  await browser?.close()
  api.close()
}
