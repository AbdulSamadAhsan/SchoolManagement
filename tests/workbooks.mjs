// Run after npm run build. Uses a disposable school, never live records.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import readExcel from 'read-excel-file/universal-single-thread'
import writeExcel from 'write-excel-file/universal-single-thread'
import { createSchoolServer } from '../server/index.mjs'

assert.ok(existsSync('dist/index.html'), 'Run npm run build first.')
const admin = { email: 'admin@example.test', password: randomBytes(3).toString('hex') }
const server = createSchoolServer({ demo: false, dbPath: ':memory:', admin })
let browser
try {
  await once(server.listen(0, '127.0.0.1'), 'listening')
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    viewport: { width: 1440, height: 960 },
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  for (const [path, data] of [
    ['login', admin],
    ['classes', { name: 'Maple' }],
  ]) {
    const res = await page.request.post('/api/' + path, { data })
    assert.ok(res.ok())
  }
  const main = page.getByRole('main')
  const button = (name) => main.getByRole('button', { name, exact: true })
  async function download(name) {
    const [file] = await Promise.all([page.waitForEvent('download'), button(name).click()])
    assert.match(file.suggestedFilename(), /\.xlsx$/)
    return readFile(await file.path())
  }
  async function upload(rows) {
    const buffer = Buffer.from(await writeExcel(rows, { sheet: 'Students' }).toArrayBuffer())
    await page
      .getByLabel('Excel workbook')
      .setInputFiles({
        name: 'students.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer,
      })
  }
  async function checkWidth() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.goto('/#excel')
  const template = await readExcel(await download('Download template'))
  assert.deepEqual(template[0].data[0], ['Name', 'Email', 'Class ID'])
  assert.deepEqual(template[1].data[1], ['CLS-001', 'Maple'])
  const headings = template[0].data[0]
  await upload([headings, ['Sam', 'invalid', 'CLS-001'], ['Lee', '', 'CLS-902']])
  await main.getByText('Invalid email').waitFor()
  assert.ok(await button('Import students').isDisabled())
  assert.equal((await (await page.request.get('/api/state')).json()).students.length, 0)
  await page.setViewportSize({ width: 360, height: 780 })
  await checkWidth()
  await upload([headings, ['Sam', 'sam@example.test', 'CLS-001'], ['=5+2', '', '']])
  await button('Import students').click()
  await main.getByText('2 records added').waitFor()
  await checkWidth()
  const students = await readExcel(await download('Export students'))
  assert.deepEqual(students[0].data[1], ['STU-001', 'Sam', 'sam@example.test', 'CLS-001', 'Maple'])
  assert.equal(students[0].data[2][1], '=5+2')
  const all = await readExcel(await download('Export all directories'))
  assert.equal(all.length, 5)
  assert.doesNotMatch(JSON.stringify(all), /password|admin@example.test/i)
  await button('Teachers').click()
  const teacher = await readExcel(await download('Download template'))
  assert.deepEqual(teacher[0].data[0], ['Name', 'Email', 'Subject IDs'])
  await button('Students').click()
  await upload([headings, [{ type: 'Formula', value: '1+1' }, '', '']])
  await main.getByText(/Replace formulas/).waitFor()
  const [editable] = await readExcel(await download('Download edit workbook'))
  assert.deepEqual(editable.data[0], ['ID', ...headings, 'Version'])
  editable.data[1][1] = 'Sam Green'
  await button('Review edits').click()
  await upload(editable.data)
  await main.getByText('Name · Sam → Sam Green').waitFor()
  await button('Update students').click()
  await main.getByText('1 record updated').waitFor()
  await checkWidth()
  const latest = await (await page.request.get('/api/state')).json()
  assert.equal(latest.students.find((s) => s.id === 'STU-001').name, 'Sam Green')
  assert.equal(latest.students.length, 2)
  assert.deepEqual(errors, [])
  console.log('Excel template, row validation, import, safe exports and mobile layout passed.')
} finally {
  await browser?.close()
  server.close()
}
