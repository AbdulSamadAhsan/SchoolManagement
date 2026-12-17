import { sessionToken } from '../server/school-scope.mjs'
import { commitDispatch } from '../server/dispatch-delivery.mjs'
import { sendRecovery } from '../server/security.mjs'
import { commitAlerts } from '../server/care-delivery.mjs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync, gunzipSync } from 'node:zlib'
import { get, put, del, BlobError, BlobPreconditionFailedError } from '@vercel/blob'
import { createApi } from '../server/api.mjs'
import { openDatabase } from '../server/database.mjs'
import { readState } from '../server/state.mjs'
import { sendError, sendJson } from '../server/responses.mjs'
import { RequestError } from '../server/validation.mjs'

// Stripe validates its signature against the exact bytes in the incoming stream.
export const config = { api: { bodyParser: false } }
const failures = new Map()

// Only retire previous private objects once the metadata commits.
function attachments(demo, load, save, remove) {
  const path = (key) => 'school/' + (demo ? 'seeded' : 'live') + '/attachments/' + key
  const previous = new Set(),
    uploads = []
  async function cleanup(key) {
    if (!key) return
    try {
      await remove(path(key))
    } catch {
      console.warn('Unable to retire an unreferenced private attachment.')
    }
  }
  return {
    async read(key) {
      const item = await load(path(key), { access: 'private', useCache: false })
      return item && Buffer.from(await new Response(item.stream).arrayBuffer())
    },
    replace(oldKey, upload) {
      if (oldKey) previous.add(oldKey)
      if (upload) uploads.push(upload)
    },
    async commit(persist) {
      const written = []
      try {
        for (const next of uploads) {
          await save(path(next.fileKey), next.bytes, {
            access: 'private',
            addRandomSuffix: false,
            allowOverwrite: false,
            contentType: 'application/octet-stream',
          })
          written.push(next.fileKey)
        }
      } catch (error) {
        await Promise.all(written.map(cleanup))
        throw error
      }
      try {
        await persist()
      } catch (error) {
        // A rejected conditional write definitely did not publish the new key.
        if (error instanceof BlobPreconditionFailedError) await Promise.all(written.map(cleanup))
        throw error
      }
      await Promise.all([...previous].map(cleanup))
    },
  }
}

// All authenticated sessions in the same school share one snapshot. The
// legacy per-browser demo snapshots and their sessions are never imported.
export function handler({
  load = get,
  save = put,
  remove = del,
  demo = process.env.DEMO_MODE !== 'false',
  bootstrap,
} = {}) {
  const key = demo ? 'school/seeded.sqlite.gz' : 'school/live.sqlite.gz'
  // Revalidate with private storage before every use. Only compressed bytes
  // are shared. Each request opens its own database and checks its own session.
  let cached
  let guestRead
  function rememberSnapshot(bytes, etag) {
    const snapshot = { bytes, etag }
    cached = etag && bytes.length <= 8 * 1024 * 1024 ? snapshot : undefined
    return snapshot
  }
  async function fetchSnapshot() {
    const previous = cached
    const file = await load(key, {
      access: 'private',
      useCache: false,
      ...(previous && { ifNoneMatch: previous.etag }),
    })
    if (!file) {
      cached = undefined
      return null
    }
    if (file.statusCode === 304) {
      if (!previous) throw new BlobError('No matching school snapshot')
      return previous
    }
    const bytes = new Uint8Array(await new Response(file.stream).arrayBuffer())
    return rememberSnapshot(bytes, file.blob.etag)
  }
  function readForSignIn() {
    // Share overlapping sign-in page reads only. Authenticated requests
    // must always revalidate after any concurrent sign-out or access change.
    guestRead ??= fetchSnapshot().finally(() => {
      guestRead = undefined
    })
    return guestRead
  }
  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const url = new URL(req.url, 'https://app.local')
    const path = url.pathname === '/api/school' ? '/api/' + url.searchParams.get('route') : url.pathname
    let folder
    try {
      if (
        !/^\/api\/(family\/STU-\d+(?:\/ACY-\d+)?|childfiles\/STU-\d+\/(?:ANS|CWK|HST|AUX)-\d+|extensions|insights|verifytranscript|exhibit|showcase|daily|security|recovery|intake|stripehook|lectures|webcheck|assistant|coach|website|apply|audit|state|login|logout|account|switchrole|(?:transporters|transportreports|intakefile|goals|counseling|rubrics|dispatch|budgets|transferspay|wallets|students|teachers|parents|classes|subjects|vehicles|routes|riders|academics|attendance|fees|payments|periods|exams|adjustments|transactions|staffattendance|payroll|grading|events|books|loans|inventory|stock|register|marks|coursework|files|messages|leave|myfees|submissions|site|transfers|alumni|branches|studyplans|portfolios|scholarships|clubs|reservations|badges|lessons|discussions|replies|tracking|questions|papers|syllabus|recommendations|checkin|generate|substitutes|concerns|consents|safety|alerts|accessroles|officers|expenses|expensepolicy|feedback|childleave|updates|quizzes|attempts|chat|meetings|admissions|promotions|notices|certificates|rooms|stays|vacancies|applicants|visitors|online|branding|reminders|workbooks|fleet|assessment|wellbeing|personnel|purchasing|carry|graduates|network|policy|terminal)(?:\/[A-Z]+-\d+)?)$/.test(
          path,
        )
      ) {
        throw new RequestError('Unknown endpoint.', 404)
      }
      const publicSite =
        (req.method === 'GET' && (path === '/api/website' || path === '/api/daily')) ||
        (req.method === 'POST' &&
          [
            '/api/apply',
            '/api/exhibit',
            '/api/verifytranscript',
            '/api/intake',
            '/api/stripehook',
            '/api/recovery',
            '/api/terminal',
          ].includes(path))
      const viewLogin = req.method === 'GET' && path === '/api/state'
      const anonymous = !sessionToken(req)
      if (anonymous) {
        if (!viewLogin && !publicSite && path !== '/api/login' && path !== '/api/logout')
          throw new RequestError('Please sign in to continue.', 401)
      }
      const file = await (viewLogin && anonymous ? readForSignIn() : fetchSnapshot())
      if (!file && viewLogin) return sendJson(res, 200, readState(null, demo, null))
      folder = await mkdtemp(join(tmpdir(), 'classwell-'))
      const dbPath = join(folder, 'data.sqlite')
      if (file) await writeFile(dbPath, gunzipSync(file.bytes))
      let migrated = false
      const db = openDatabase({
        demo,
        dbPath,
        bootstrap,
        onMigrate: () => {
          migrated = true
        },
        admin: {
          name: process.env.ADMIN_NAME,
          email: process.env.ADMIN_EMAIL,
          password: process.env.ADMIN_PASSWORD,
        },
      })
      const files = attachments(demo, load, save, remove)
      // Only contact Google after the usage reservation survives the conditional write.
      let runAssistant
      files.afterAssistant = (run) => {
        runAssistant = run
      }
      const pending = []
      // Child databases close before committing. Route each provider and
      // delivery receipt by the trusted database identity captured at claim.
      files.afterDispatch = (jobs, site) =>
        pending.push(() => commitDispatch(jobs, { key, load, save, folder, demo, site }))
      files.afterRecovery = (job, site) => pending.push(() => sendRecovery(job, site))
      files.afterAttendance = (jobs, site) =>
        pending.push(() => commitAlerts(jobs, { key, load, save, folder, demo, site }))
      let state, changed, rejection
      try {
        const changes = db.prepare('SELECT total_changes() as n')
        const before = changes.get().n
        try {
          state = await createApi(db, demo, failures, files)(req, res, path)
        } catch (error) {
          // Failed password checks also update the school's sign-in limiter.
          if (
            !(error instanceof RequestError) ||
            ![
              '/api/login',
              '/api/account',
              '/api/security',
              '/api/recovery',
              '/api/policy',
              '/api/network',
            ].includes(path)
          )
            throw error
          rejection = error
        }
        changed = changes.get().n !== before
      } finally {
        db.close()
      }
      if (changed || (migrated && (!viewLogin || state?.user)) || (!file && !rejection)) {
        await files.commit(async () => {
          const bytes = gzipSync(await readFile(dbPath))
          const saved = await save(key, bytes, {
            access: 'private',
            addRandomSuffix: false,
            ...(file ? { ifMatch: file.etag } : { allowOverwrite: false }),
          })
          // Only a confirmed save can pair these bytes with a new ETag.
          rememberSnapshot(bytes, saved?.etag)
        })
      }
      if (runAssistant) state = await runAssistant()
      if (!rejection) for (const deliver of pending) await deliver()
      if (rejection) throw rejection
      sendJson(res, 200, state, viewLogin ? req : undefined)
    } catch (err) {
      res.removeHeader('Set-Cookie')
      if (err instanceof BlobPreconditionFailedError) {
        return sendJson(res, 409, { error: 'A record changed while you were saving. Reload and try again.' })
      }
      if (err instanceof BlobError) {
        console.error('School storage unavailable', err.name, err.message.match(/\b[45]\d\d\b/)?.[0] ?? '')
        res.setHeader('Retry-After', '120')
        return sendJson(res, 503, {
          error:
            'School storage is temporarily unavailable. Try again later or contact your school administrator.',
        })
      }
      sendError(res, err)
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true })
    }
  }
}
export default handler()
