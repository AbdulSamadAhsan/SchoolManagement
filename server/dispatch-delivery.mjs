import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { BlobPreconditionFailedError } from '@vercel/blob'
import { transaction } from './sqlite.mjs'
import { siteId, schoolServices, schoolPath } from './school-scope.mjs'
import { RequestError, field } from './validation.mjs'

// Web Push subscriptions come from browsers. Never turn a user-supplied URL
// into an arbitrary outgoing request. Support only known public push hosts.
export function validateSubscription(value) {
  const endpoint = field(value?.endpoint, 'Push endpoint', true, 2048)
  let parsed
  try {
    parsed = new URL(endpoint)
  } catch {}
  const { auth, p256dh } = value?.keys || {}
  const host = parsed?.hostname
  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    parsed.pathname === '/' ||
    !(
      [
        'fcm.googleapis.com',
        'updates.push.services.mozilla.com',
        'web.push.apple.com',
        'push.services.mozilla.com',
      ].includes(host) || /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(host)
    ) ||
    typeof auth !== 'string' ||
    typeof p256dh !== 'string' ||
    !/^[a-zA-Z0-9_-]{22}$/.test(auth) ||
    !/^[a-zA-Z0-9_-]{87}$/.test(p256dh) ||
    Buffer.from(p256dh, 'base64url')[0] !== 4
  )
    throw new RequestError('This browser’s push subscription is unsupported.')
  return { endpoint: parsed.href, keys: { auth, p256dh } }
}

function provider(site) {
  const {
    RESEND_API_KEY: token,
    EMAIL_FROM: from,
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = schoolServices(site)
  let root
  try {
    const url = new URL(
      process.env.SCHOOL_URL || 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || ''),
    )
    if (url.protocol === 'https:' && !url.username && !url.password) root = url.origin + schoolPath(site)
  } catch {}
  return { token, from, root, vapid: { publicKey, privateKey, subject } }
}
export function channels(db) {
  const demo = db.prepare('SELECT mode FROM school').get()?.mode !== 'live'
  if (siteId(db) && !Object.keys(schoolServices(siteId(db))).length) {
    const status = demo ? 'Demo' : 'Unconfigured'
    return { demo, enabled: false, email: status, push: status, publicKey: null }
  }
  const { token, from, root, vapid } = provider(siteId(db))
  const enabled = !!db.prepare('SELECT enabled FROM dispatch_control WHERE id=1').get()?.enabled
  const mode = (ok) => (demo ? 'Demo' : !ok ? 'Unconfigured' : enabled ? 'Live' : 'Paused')
  const email = mode(root && token && from)
  const push = mode(
    root && /^mailto:[^@\s]+@[^@\s]+$/.test(vapid.subject || '') && vapid.publicKey && vapid.privateKey,
  )
  return { demo, enabled, email, push, publicKey: push === 'Live' ? vapid.publicKey : null }
}

const headings = {
  meetings: 'Parent meeting update',
  results: 'New results available',
  study: 'Personal study reminder',
  sos: 'Urgent transport SOS · Call the school office immediately',
  homework: 'Homework deadline reminder',
  notices: 'New school notice',
  fees: 'Fee reminder',
  weekly: 'Your weekly performance summary is ready',
  monthly: 'Your monthly performance summary is ready',
  arrival: 'Bus approaching the assigned stop',
  pickup: 'Student pickup confirmed',
  dropoff: 'Student drop-off confirmed',
  test: 'Notification settings confirmed',
}
// Protected details, including student names, locations and marks, stay in
// the authenticated inbox. No third-party links or untrusted text are sent.
export function preview(topic) {
  return {
    subject: headings[topic],
    body: 'Sign in to Classwell to view details or change your notification preferences.',
  }
}

async function send(job, fetcher, pusher, site) {
  const { token, from, root, vapid } = provider(site)
  if (site && (!root || (job.channel === 'email' ? !token || !from : !vapid.privateKey))) return 'Failed'
  const { subject, body } = preview(job.topic)
  const key = createHash('sha256')
    .update(JSON.stringify([root, job.userId, job.code, job.channel]))
    .digest('hex')
  try {
    if (job.channel === 'email') {
      const response = await fetcher('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'classwell-' + key,
        },
        body: JSON.stringify({ from, to: [job.email], subject, text: body + '\n\n' + root + '#dispatch' }),
      })
      if (!response.ok) return 'Failed'
      return (await response.json())?.id ? 'Accepted' : 'Unknown'
    }
    const sendPush = pusher || (await import('web-push')).default.sendNotification
    const result = await sendPush(
      validateSubscription(job.sub),
      JSON.stringify({ subject, body, tag: key.slice(0, 30), ...(site ? { school: site } : {}) }),
      {
        TTL: job.topic === 'arrival' ? 120 : 3600,
        vapidDetails: vapid,
        timeout: 5000,
        urgency: ['sos', 'arrival', 'pickup', 'dropoff'].includes(job.topic) ? 'high' : 'normal',
      },
    )
    return result?.statusCode >= 200 && result.statusCode < 300 ? 'Accepted' : 'Failed'
  } catch (error) {
    if (job.channel === 'push' && [404, 410].includes(error?.statusCode)) return 'Expired'
    return 'Unknown'
  }
}

async function sendJobs(jobs, { fetcher = fetch, pusher } = {}, site = '') {
  const results = []
  for (let i = 0; i < jobs.length; i += 8) {
    await Promise.all(
      jobs.slice(i, i + 8).map(async (job) =>
        results.push({
          id: job.id,
          userId: job.userId,
          channel: job.channel,
          endpoint: job.sub?.endpoint,
          status: await send(job, fetcher, pusher, site),
        }),
      ),
    )
  }
  return results
}
function record(db, results) {
  transaction(db, () => {
    for (const result of results) {
      const { id, userId, channel, status, endpoint } = result
      const column = channel === 'email' ? 'mailStatus' : 'pushStatus'
      db.prepare(
        `UPDATE dispatch_items SET ${column}=? WHERE id=? AND userId=? AND ${column}='Submitting'`,
      ).run(status, id, userId)
      if (status === 'Expired')
        db.prepare('DELETE FROM dispatch_devices WHERE userId=? AND endpoint=?').run(userId, endpoint)
    }
  })
}
export async function deliver(db, jobs, options) {
  if (!jobs.length || channels(db).demo) return
  record(db, await sendJobs(jobs, options, siteId(db)))
}

// Only the winning Vercel snapshot can dispatch. Retry persistence of
// receipts on conflict without repeating a network send.
export async function commitDispatch(jobs, { key, load, save, folder, demo, site = '' }, options) {
  if (demo !== false || !jobs?.length) return
  try {
    const results = await sendJobs(jobs, options, site)
    for (let i = 0; i < 3; i++) {
      const file = await load(key, { access: 'private', useCache: false })
      if (!file?.blob?.etag) return
      const path = join(folder, 'notifications-' + i + '.sqlite')
      await writeFile(path, gunzipSync(new Uint8Array(await new Response(file.stream).arrayBuffer())))
      const db = new DatabaseSync(path)
      try {
        if (site)
          await (await import('./network.mjs')).withSchool(db, site, (child) => record(child, results))
        else record(db, results)
      } finally {
        db.close()
      }
      try {
        await save(key, gzipSync(await readFile(path)), {
          access: 'private',
          addRandomSuffix: false,
          ifMatch: file.blob.etag,
        })
        return
      } catch (e) {
        if (!(e instanceof BlobPreconditionFailedError) || i === 2) throw e
      }
    }
  } catch {
    console.warn('Could not record notification receipts. Check the provider before resending.')
  }
}
