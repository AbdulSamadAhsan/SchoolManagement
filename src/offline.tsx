import { Brand } from './ui'
import { TeacherDrafts } from './teacher-drafts'
import { schoolCode } from './school-code'
import { useEffect, useState } from 'react'
import { BookOpen, Download, LockKeyhole, RefreshCw, Trash2 } from 'lucide-react'
import { SubmitForm } from './forms'
import { request, type Actions, type School } from './model'
import type { Coursework } from './coursework'
type Copy = Pick<Coursework, 'id' | 'title' | 'details' | 'teacherName' | 'revision'> & {
  attachment?: { name: string; data: string }
}
type Contents = { owner: string; books: Copy[] }
type Encrypted = {
  salt: Uint8Array<ArrayBuffer>
  iv: Uint8Array<ArrayBuffer>
  body: ArrayBuffer
  version: number
}
type Open = { key: CryptoKey; contents: Contents }

const encoding = new TextEncoder()
async function keyFor(pass: string, salt: Uint8Array<ArrayBuffer>) {
  const raw = await crypto.subtle.importKey('raw', encoding.encode(pass), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
// One locked library per browser profile. Only salt, nonce and version are readable before unlock.
function storage(change?: { expected: number; next?: Encrypted }) {
  return new Promise<Encrypted | undefined>((resolve, reject) => {
    const db = indexedDB.open('classwell-offline-library' + schoolCode, 1)
    db.onupgradeneeded = () => db.result.createObjectStore('library')
    db.onerror = () => reject(new Error('Offline storage is unavailable on this device.'))
    db.onsuccess = () => {
      const tx = db.result.transaction('library', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('library')
      const read = store.get('private')
      read.onsuccess = () => {
        if (!change) return
        if ((read.result?.version || 0) !== change.expected) {
          reject(new Error('Your library changed in another tab. Reload to continue.'))
          tx.abort()
          return
        }
        if (change.next) store.put(change.next, 'private')
        else store.delete('private')
      }
      tx.oncomplete = () => {
        db.result.close()
        resolve(change ? change.next : read.result)
      }
      tx.onabort = () => {
        db.result.close()
        reject(new Error('Could not save the library. Check your available device storage.'))
      }
    }
  })
}
async function seal(key: CryptoKey, contents: Contents, salt: Encrypted['salt'], expected = 0) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoding.encode(JSON.stringify(contents)),
  )
  const next = { iv, body, salt, version: expected + 1 }
  await storage({ expected, next })
  return next
}
function download(file: NonNullable<Copy['attachment']>) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(file.data), (x) => x.charCodeAt(0))], {
      type: 'application/octet-stream',
    }),
  )
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
async function material({ id, title, details, teacherName, revision, file }: Coursework): Promise<Copy> {
  const attachment = file ? await request<Copy['attachment']>('files/' + id) : undefined
  return { id, title, details, teacherName, revision, attachment }
}

function Library({ school }: { school?: School }) {
  const [saved, remember] = useState<Encrypted | null>()
  const [current, unlock] = useState<Open>()
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, say] = useState('')
  const available = school?.coursework?.filter((c) => c.type === 'material') || []
  useEffect(() => {
    if (!window.indexedDB || !window.crypto?.subtle) {
      warn('Offline learning needs a secure connection and browser storage.')
      return
    }
    storage()
      .then((x) => remember(x || null))
      .catch((e) => warn(e.message))
  }, [])
  useEffect(() => {
    if (!current) return
    const hide = () => {
      unlock(undefined)
      say('')
      warn('')
    }
    window.addEventListener('pagehide', hide)
    const timer = window.setTimeout(hide, 15 * 60 * 1000)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.clearTimeout(timer)
    }
  }, [current])
  async function change(update: (books: Copy[]) => Promise<Copy[]>, message: string) {
    if (!current || !saved || busy) return
    setBusy(true)
    warn('')
    say('')
    try {
      const contents = { owner: current.contents.owner, books: await update(current.contents.books) }
      remember(await seal(current.key, contents, saved.salt, saved.version))
      unlock({ ...current, contents })
      say(message)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function refresh() {
    await change(async (books) => {
      const latest = await request<School>('state')
      if (latest.user?.id !== current?.contents.owner || latest.user?.role !== 'student')
        throw new Error('Sign in again to update your library.')
      const updated: Copy[] = []
      for (const b of books) {
        const item = latest.coursework?.find((c) => c.type === 'material' && c.id === b.id)
        if (item) updated.push(item.revision === b.revision ? b : await material(item))
      }
      return updated
    }, 'Saved materials are up to date.')
  }
  useEffect(() => {
    if (!school || !current) return
    const sync = () => void refresh()
    window.addEventListener('online', sync)
    return () => window.removeEventListener('online', sync)
  })
  async function forget() {
    if (
      !saved ||
      !window.confirm(
        'Permanently delete all saved lessons from this browser? Your school materials will stay online.',
      )
    )
      return
    try {
      await storage({ expected: saved.version })
      unlock(undefined)
      remember(null)
      warn('')
      say('Offline copies removed.')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <div className="device-stack">
      <section className="panel device-card">
        <div className="device-row">
          <LockKeyhole />
          <h2>{current ? 'Saved lessons' : saved ? 'Unlock offline library' : 'Private offline library'}</h2>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {saved === undefined && !error && <p>Checking this device…</p>}
        {saved === null && !school && (
          <p>No study materials have been saved in this browser. Sign in online to start a library.</p>
        )}
        {saved !== undefined && !current && (school || saved) && (
          <>
            <p>
              {saved
                ? 'Unlock this browser’s encrypted study materials. Your library locks after 15 minutes or when you leave the page.'
                : 'Use a private device and a separate passphrase of at least 8 characters. This library stays on this browser after sign-out. Lost passphrases cannot be recovered. Clearing site data deletes saved lessons.'}
            </p>
            <SubmitForm
              key={saved ? 'unlock' : 'create'}
              submit={saved ? 'Unlock library' : 'Create library'}
              onSave={async (form) => {
                const pass = String(form.get('pass'))
                if (!saved && pass !== form.get('repeat')) throw new Error('Passphrases do not match.')
                const salt = saved?.salt || crypto.getRandomValues(new Uint8Array(16))
                const key = await keyFor(pass, salt)
                let contents: Contents
                if (saved) {
                  try {
                    contents = JSON.parse(
                      new TextDecoder().decode(
                        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, key, saved.body),
                      ),
                    )
                  } catch {
                    throw new Error('Incorrect offline passphrase or damaged library.')
                  }
                  if (school && contents.owner !== school.user.id)
                    throw new Error('Sign in as the student who saved this library.')
                } else {
                  contents = { owner: school!.user.id, books: [] }
                  remember(await seal(key, contents, salt))
                }
                unlock({ key, contents })
                say('')
                warn('')
              }}
            >
              <label>
                Offline passphrase
                <input
                  type="password"
                  autoComplete="off"
                  name="pass"
                  required
                  minLength={8}
                  maxLength={200}
                />
              </label>
              {!saved && (
                <label>
                  Repeat passphrase
                  <input
                    type="password"
                    autoComplete="off"
                    name="repeat"
                    required
                    minLength={8}
                    maxLength={200}
                  />
                </label>
              )}
            </SubmitForm>
          </>
        )}
        {current && (
          <>
            <p>
              Open Classwell in this browser without a connection to read saved materials. Updates remove
              lessons no longer available to you and run on reconnect while this page is unlocked.
            </p>
            <div className="device-row">
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  unlock(undefined)
                  warn('')
                  say('')
                }}
              >
                <LockKeyhole /> Lock library
              </button>
              {school && (
                <button disabled={busy} className="secondary" onClick={refresh}>
                  <RefreshCw /> Refresh saved lessons
                </button>
              )}
            </div>
            {!current.contents.books.length && <p>No saved lessons yet.</p>}
            {current.contents.books.map((b) => (
              <article key={b.id} className="device-entry">
                <small>{b.teacherName}</small>
                <h3>{b.title}</h3>
                <p>{b.details}</p>
                <div className="device-row">
                  {b.attachment && (
                    <button className="secondary" onClick={() => download(b.attachment!)}>
                      <Download />
                      {b.attachment.name}
                    </button>
                  )}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      change(async (books) => books.filter((x) => x.id !== b.id), 'Removed from this device.')
                    }
                  >
                    <Trash2 />
                    Remove copy
                  </button>
                </div>
              </article>
            ))}
          </>
        )}
        {saved && (
          <button className="text-btn" disabled={busy} onClick={forget}>
            Delete device library
          </button>
        )}
      </section>
      {school && current && (
        <section className="panel device-card">
          <div className="device-row">
            <BookOpen />
            <h2>Study materials</h2>
          </div>
          {!available.length && <p>Lessons shared by your teachers will appear here.</p>}
          {available.map((w) => (
            <article className="device-entry" key={w.id}>
              <h3>{w.title}</h3>
              <small>
                {w.teacherName} {w.file && ' · ' + w.file.name}
              </small>
              <div>
                {current.contents.books.some((x) => x.id === w.id) ? (
                  <span className="device-tag">Saved</span>
                ) : (
                  <button
                    disabled={busy}
                    className="secondary"
                    onClick={() =>
                      change(async (books) => [await material(w), ...books], 'Lesson saved on this device.')
                    }
                  >
                    <Download />
                    Save offline
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  )
}
export function Offline({ school }: Actions) {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Offline library</h1>
          <p className="date">Choose study materials to read without an internet connection.</p>
        </div>
      </div>
      <Library key={school.user.id} school={school} />
    </>
  )
}
export function OfflineReader({ failure, unavailable }: { failure: string; unavailable?: boolean }) {
  if (unavailable)
    return (
      <main className="device-wrap device-stack service-notice">
        <Brand />
        <section className="panel" aria-labelledby="service-title">
          <img src="/art/classes.svg" alt="" width="106" height="94" />
          <h1 id="service-title">School portal temporarily unavailable</h1>
          <p role="alert">
            Classwell can’t reach your school’s database. Try again later or contact your school administrator.
          </p>
          <button className="primary" onClick={() => location.reload()}>
            <RefreshCw size={17} /> Retry
          </button>
        </section>
        <details>
          <summary>Access work saved on this device</summary>
          <div className="device-stack">
            <TeacherDrafts />
            <Library />
          </div>
        </details>
      </main>
    )

  return (
    <main className="device-wrap device-stack">
      <div className="device-row">
        <h1>Classwell</h1>
        <button className="secondary" onClick={() => location.reload()}>
          Retry
        </button>
      </div>
      <p className="device-note">{failure}</p>
      <TeacherDrafts />
      <Library />
    </main>
  )
}
