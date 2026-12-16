import { schoolCode } from './school-code'
import { request, type School, type Write } from './model'
import type { Exam } from './exams'

export interface DraftRow {
  id: string
  name: string
  original: string
  value: string
  leave?: boolean
}
type Slot = {
  periodId?: string
  slot?: string
}
type Assessment = Pick<Exam, 'id' | 'subjectId' | 'totalMarks' | 'name'> & { draft: boolean }
export type Sheet = Slot & {
  title: string
  sessionId: string
  classId: string
  date: string
  exam?: Assessment
  rows: DraftRow[]
}
type Contents = { owner: string; sheets: Sheet[] }
type Vault = {
  key: CryptoKey
  salt: Uint8Array<ArrayBuffer>
  version: string
  contents: Contents
}
type Locked = Pick<Vault, 'salt' | 'version'> & { iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer }
export const changed = 'classwell-teacher-drafts-changed'
export const sheetId = (s: Sheet) => [s.sessionId, s.classId, s.date, s.periodId, s.exam?.id].join('|')

// The owner, roster and draft data are inside the encrypted payload. A single
// vault per school/browser avoids saving searchable lists of users offline.
export function storage(update?: { expected: string; next?: Locked }) {
  return new Promise<Locked | undefined>((resolve, reject) => {
    const db = indexedDB.open('classwell-teacher-drafts-' + schoolCode, 1)
    db.onupgradeneeded = () => db.result.createObjectStore('sheets')
    db.onerror = () => reject(new Error('This browser could not open offline storage.'))
    db.onsuccess = () => {
      const tx = db.result.transaction('sheets', update ? 'readwrite' : 'readonly')
      const store = tx.objectStore('sheets')
      const read = store.get('locked')
      read.onsuccess = () => {
        if (!update) return
        if ((read.result?.version ?? '') !== update.expected) {
          reject(new Error('Another tab changed your offline drafts. Lock and reopen them first.'))
          tx.abort()
          return
        }
        if (update.next) store.put(update.next, 'locked')
        else store.delete('locked')
      }
      tx.oncomplete = () => {
        db.result.close()
        if (update) window.dispatchEvent(new Event(changed))
        resolve(update ? update.next : read.result)
      }
      tx.onabort = () => {
        db.result.close()
        reject(new Error('Cannot save drafts on this device. Check browser storage.'))
      }
    }
  })
}
const utf8 = new TextEncoder()
const context = utf8.encode('classwell-teacher-v1/' + schoolCode)
export async function unlock(pass: string, owner?: string, create = false): Promise<Vault> {
  const saved = await storage()
  if ((!saved && !create) || (saved && create))
    throw new Error('Draft storage has changed. Close and try again.')
  if (pass.length < 10 || pass.length > 200)
    throw new Error('Use a separate passphrase of 10 to 200 characters.')
  const salt = saved?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const raw = await crypto.subtle.importKey('raw', utf8.encode(pass), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  let contents: Contents
  if (saved) {
    try {
      const bytes = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: saved.iv, additionalData: context },
        key,
        saved.bytes,
      )
      contents = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new Error('Check the offline passphrase. It cannot be reset.')
    }
    if (owner && owner !== contents.owner) throw new Error('Sign in as the teacher who saved these drafts.')
  } else {
    if (!owner) throw new Error('Sign in to prepare offline drafts.')
    contents = { owner, sheets: [] }
  }
  return { key, salt, version: saved?.version ?? '', contents }
}

export async function seal(vault: Vault, sheets: Sheet[]): Promise<Vault> {
  const contents = { ...vault.contents, sheets }
  const version = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context },
    vault.key,
    utf8.encode(JSON.stringify(contents)),
  )
  await storage({ expected: vault.version, next: { iv, salt: vault.salt, version, bytes } })
  return { ...vault, contents, version }
}

export interface Diff extends DraftRow {
  current: string
  conflict: boolean
  nowOnLeave: boolean
  blocked: boolean
}
export type Review = { changes: Diff[]; revision: number; draft: boolean; version: string }
const needsLogin = 'Reconnect and sign in as the original teacher to review this draft.'
const unavailable =
  'The session, class, timetable or exam changed. Review the draft against the current school page.'
export async function compareDraft(vault: Vault, sheet: Sheet): Promise<Review> {
  if (!navigator.onLine) throw new Error(needsLogin)
  const school = await request<School>('state')
  if (school.user?.role !== 'teacher' || school.user.id !== vault.contents.owner || !school.teaching)
    throw new Error(needsLogin)
  const t = school.teaching
  const { classId, sessionId, date, exam, periodId } = sheet
  if (
    t.session.id !== sessionId ||
    date < t.session.startDate ||
    date > t.session.endDate ||
    !t.classes.some((c) => c.id === classId)
  )
    throw new Error(unavailable)
  const current = new Map<string, string>()
  const blocked = new Set<string>()
  const leave = new Set<string>()
  let draft = false
  let revision = 0
  if (exam) {
    const live = t.exams.find((e) => e.id === exam.id)
    if (
      !live ||
      live.classId !== classId ||
      live.subjectId !== exam.subjectId ||
      live.totalMarks !== exam.totalMarks ||
      live.date !== date ||
      live.name !== exam.name
    )
      throw new Error(unavailable)
    const release = school.assessment?.releases?.find((r) => r.examId === exam.id)
    if (release?.status === 'approved' || release?.status === 'submitted')
      throw new Error('This exam is locked for review.')
    draft = !!release || exam.draft
    revision = release?.revision ?? 0
    for (const r of live.results) current.set(r.studentId, String(r.marks))
    for (const r of release?.results ?? []) current.set(r.studentId, r.marks === null ? '' : String(r.marks))
  } else {
    if (periodId) {
      const p = t.periods.find((p) => p.id === periodId && p.classId === classId)
      if (
        !p ||
        p.day !== (new Date(date + 'T12:00Z').getUTCDay() || 7) ||
        [p.subjectId, p.startTime, p.endTime].join('/') !== sheet.slot
      )
        throw new Error(unavailable)
      for (const r of t.periodAttendance ?? [])
        if (r.date === date && r.periodId === periodId) current.set(r.studentId, r.status)
    } else {
      for (const r of t.attendance) if (r.date === date) current.set(r.studentId, r.status)
      for (const r of t.lockedDates) if (r.date === date) blocked.add(r.studentId)
    }
    for (const r of t.approvedLeave ?? [])
      if (r.startDate <= date && r.endDate >= date) leave.add(r.studentId)
  }
  const roster = new Set(t.students.filter((s) => s.classId === classId).map((s) => s.id))
  const changes = sheet.rows
    .filter((r) => r.value !== r.original)
    .map((r) => {
      const now = current.get(r.id) ?? ''
      const nowOnLeave = leave.has(r.id)
      const locked = blocked.has(r.id) || !roster.has(r.id)
      return {
        ...r,
        current: now,
        nowOnLeave,
        blocked: locked,
        conflict: locked || now !== r.original || nowOnLeave !== !!r.leave,
      }
    })
  return { changes, revision, draft, version: vault.version }
}

export async function syncDraft(
  vault: Vault,
  sheet: Sheet,
  review: Review,
  choices: Record<string, string>,
  write: Write,
) {
  if (review.version !== vault.version || (await storage())?.version !== vault.version)
    throw new Error('Your saved draft changed. Lock and review it again.')
  if (review.changes.some((r) => r.conflict && !choices[r.id]))
    throw new Error('Resolve each conflict first.')
  const rows = review.changes.filter(
    (r) => !r.blocked && r.value !== r.current && (!r.conflict || choices[r.id] === 'local'),
  )
  if (!rows.length) return
  const owner = vault.contents.owner
  const { classId, sessionId, date, periodId, slot, exam } = sheet
  if (exam) {
    const results = rows.map((r) => ({
      studentId: r.id,
      marks: r.value === '' ? null : Number(r.value),
      previous: r.current === '' ? null : Number(r.current),
    }))
    const sync = {
      owner,
      sessionId,
      classId,
      date,
      subjectId: exam.subjectId,
      totalMarks: exam.totalMarks,
      name: exam.name,
    }
    if (review.draft)
      await write(
        'assessment',
        { action: 'draft', examId: exam.id, revision: review.revision, results, sync },
        'POST',
        'Draft saved for review',
      )
    else await write('marks/' + exam.id, { results, sync }, 'PATCH', 'Marks saved')
  } else {
    const records = rows.map((r) => ({
      studentId: r.id,
      status: r.value || null,
      previous: r.current || null,
    }))
    const sync = { owner, leave: rows.filter((r) => r.nowOnLeave).map((r) => r.id) }
    await write(
      'register',
      { classId, sessionId, date, periodId, slot, records, sync },
      'POST',
      'Attendance saved',
    )
  }
}
