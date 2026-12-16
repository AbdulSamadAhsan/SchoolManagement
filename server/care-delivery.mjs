import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync, gzipSync } from 'node:zlib'
import { BlobPreconditionFailedError } from '@vercel/blob'
import { recordAlerts, sendAlerts } from './care-sms.mjs'

// Only invoked for a batch whose Submitting markers have already committed.
// Reapply delivery results to the latest snapshot, never repeat the network send.
export async function commitAlerts(jobs, { key, load, save, folder, demo, site = '' }, send) {
  if (demo !== false || !jobs?.length) return
  try {
    const results = await sendAlerts(jobs, send, site)
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = await load(key, { access: 'private', useCache: false })
      if (!file?.blob?.etag) return
      const dbPath = join(folder, 'alert-results-' + attempt + '.sqlite')
      await writeFile(dbPath, gunzipSync(new Uint8Array(await new Response(file.stream).arrayBuffer())))
      const db = new DatabaseSync(dbPath)
      try {
        if (site)
          await (await import('./network.mjs')).withSchool(db, site, (child) => recordAlerts(child, results))
        else recordAlerts(db, results)
      } finally {
        db.close()
      }
      try {
        await save(key, gzipSync(await readFile(dbPath)), {
          access: 'private',
          addRandomSuffix: false,
          ifMatch: file.blob.etag,
        })
        return
      } catch (error) {
        if (!(error instanceof BlobPreconditionFailedError) || attempt === 2) throw error
      }
    }
  } catch {
    // Attendance itself is already durable. Surface ambiguous delivery in the
    // log using the original Submitting marker without exposing phone numbers.
    console.warn('Could not update the absence SMS delivery log.')
  }
}
