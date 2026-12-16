import { useEffect, useRef, useState } from 'react'
import { LockKeyhole, CloudOff } from 'lucide-react'
import {
  changed,
  compareDraft,
  seal,
  sheetId,
  storage,
  syncDraft,
  unlock,
  type Sheet,
  type Review,
} from './teacher-vault'
import type { Write } from './model'
import './teacher-drafts.css'

type Vault = Awaited<ReturnType<typeof unlock>>
const label = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : 'Unmarked')
const changedRows = (s: Sheet) => s.rows.filter((r) => r.original !== r.value).length
const canStore = () => !!window.indexedDB && !!window.crypto?.subtle

// This can be embedded in the exam form. Password fields never submit to
// that form, and the passphrase and key stay on this device.
function Passphrase({
  create = false,
  busy,
  submit,
  confirm,
  cancel,
}: {
  create?: boolean
  busy: boolean
  submit: string
  confirm: (pass: string) => void
  cancel: () => void
}) {
  const pass = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  const [message, error] = useState('')
  function save() {
    const value = pass.current?.value || ''
    if (value.length < 10 || value.length > 200) return error('Use 10 to 200 characters.')
    if (create && value !== repeat.current?.value) return error('The passphrases do not match.')
    error('')
    confirm(value)
    if (pass.current) pass.current.value = ''
    if (repeat.current) repeat.current.value = ''
  }
  return (
    <div
      className="td-pass"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          if (!busy) save()
        }
      }}
    >
      {create && (
        <small>
          Use a private device and a new passphrase of 10 or more characters. Copies stay encrypted after
          sign-out. Lost passphrases cannot be recovered. Clearing browser data deletes drafts.
        </small>
      )}
      <label>
        Teacher offline passphrase
        <input type="password" autoComplete="new-password" ref={pass} disabled={busy} maxLength={200} />
      </label>
      {create && (
        <label>
          Repeat offline passphrase
          <input type="password" autoComplete="new-password" ref={repeat} disabled={busy} maxLength={200} />
        </label>
      )}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
      <div className="td-actions">
        <button type="button" className="secondary" disabled={busy} onClick={save}>
          {busy ? 'Please wait…' : submit}
        </button>
        <button type="button" className="text-btn" disabled={busy} onClick={cancel}>
          Close
        </button>
      </div>
    </div>
  )
}

export function CopyForOffline({
  owner,
  sheet,
  done,
  disabled,
}: {
  owner: string
  sheet: Sheet
  done: () => void
  disabled?: boolean
}) {
  const [create, setCreate] = useState<boolean>()
  const latest = useRef(sheet)
  latest.current = sheet
  const [busy, working] = useState(false)
  const [message, error] = useState('')
  async function perform(fn: () => Promise<void>) {
    working(true)
    error('')
    try {
      await fn()
    } catch (e) {
      error((e as Error).message)
    } finally {
      working(false)
    }
  }
  async function copy(pass: string) {
    if (disabled || !sheet.rows.length) throw new Error('Check the roster before saving.')
    const vault = await unlock(pass, owner, create)
    const prior = vault.contents.sheets.filter((d) => sheetId(d) !== sheetId(sheet))
    if (
      prior.length !== vault.contents.sheets.length &&
      !window.confirm('Replace the device copy and its unsynced changes for this sheet?')
    )
      return
    await seal(vault, [sheet, ...prior])
    setCreate(undefined)
    if (JSON.stringify(latest.current) !== JSON.stringify(sheet))
      throw new Error('Saved the earlier values on this device. Check and save your newer edits separately.')
    done()
  }
  return (
    <div className="td-copy">
      {create === undefined ? (
        <button
          type="button"
          className="text-btn"
          disabled={busy || disabled || !sheet.rows.length}
          onClick={() =>
            perform(async () => {
              if (!canStore()) throw new Error('Use a browser with secure storage to work offline.')
              setCreate(!(await storage()))
            })
          }
        >
          <CloudOff size={16} />
          Keep offline
        </button>
      ) : (
        <>
          <strong>{sheet.title}</strong>
          <small>
            Keep this roster and any edits on this device. Sync later from Teacher offline drafts. The school
            receives no changes until you confirm.
          </small>
          <Passphrase
            create={create}
            busy={busy || !!disabled}
            submit="Save encrypted copy"
            confirm={(p) => perform(() => copy(p))}
            cancel={() => {
              setCreate(undefined)
              error('')
            }}
          />
        </>
      )}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </div>
  )
}

function DraftEditor({
  vault,
  sheet,
  update,
  remove,
  write,
}: {
  vault: Vault
  sheet: Sheet
  update: (updated: Vault) => void
  remove: (id: string) => void
  write?: Write
}) {
  const [rows, setRows] = useState(sheet.rows)
  const [busy, working] = useState(false)
  const [message, error] = useState('')
  const [notice, tell] = useState('')
  const [review, setReview] = useState<Review>()
  const [choices, choose] = useState<Record<string, string>>({})
  const exam = sheet.exam
  const dirty = sheet.rows.some((row, i) => row.value !== rows[i].value)
  const valid =
    !exam ||
    rows.every(
      (row) =>
        row.value === '' ||
        (Number(row.value) >= 0 &&
          Number(row.value) <= exam.totalMarks &&
          Number(Number(row.value).toFixed(2)) === Number(row.value)),
    )
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function edit(i: number, value: string) {
    tell('')
    error('')
    setRows(rows.map((r, j) => (j === i ? { ...r, value } : r)))
  }
  async function run(fn: () => Promise<void>) {
    working(true)
    error('')
    tell('')
    try {
      await fn()
    } catch (e) {
      setReview(undefined)
      error((e as Error).message)
    } finally {
      working(false)
    }
  }
  async function save() {
    const sheets = vault.contents.sheets.map((s) => (s === sheet ? { ...sheet, rows } : s))
    update(await seal(vault, sheets))
    tell('Saved on this device. Review and sync after reconnecting.')
  }
  async function preview() {
    choose({})
    setReview(await compareDraft(vault, sheet))
  }
  async function sync() {
    if (!review || !write) return
    await syncDraft(vault, sheet, review, choices, write)
    await seal(
      vault,
      vault.contents.sheets.filter((d) => d !== sheet),
    )
    remove(sheetId(sheet))
  }
  const unresolved = review?.changes.some((r) => r.conflict && !choices[r.id])
  const local = review?.changes.filter(
    (r) => !r.blocked && r.value !== r.current && (!r.conflict || choices[r.id] === 'local'),
  ).length
  return (
    <div className="td-sheet">
      <b>{sheet.title}</b>
      {exam && (
        <small>
          Maximum {exam.totalMarks} marks · {exam.draft ? 'For draft review' : 'Direct entry'}
        </small>
      )}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
      {notice && <span role="status">{notice}</span>}
      {review ? (
        <>
          <p>
            Review {review.changes.length} edited {review.changes.length === 1 ? 'row' : 'rows'}.{' '}
            {review.draft
              ? 'Marks will go to Exam review.'
              : exam
                ? 'These marks will be published.'
                : sheet.periodId
                  ? 'Only this lesson will change.'
                  : 'New absences may trigger family alerts.'}{' '}
            Finishing removes this device copy.
          </p>
          {review.changes.map((row) => (
            <div className="td-entry" key={row.id}>
              <div>
                <b>{row.name}</b>
                <small>{row.id}</small>
                <small>
                  Device · {label(row.value)} ·{' '}
                  {row.blocked ? 'Unavailable on current roster' : 'School · ' + label(row.current)}
                  {row.nowOnLeave ? ' · Approved leave' : ''}
                </small>
              </div>
              {row.conflict && (
                <label>
                  Resolve change
                  <select
                    aria-label={'Resolve change for ' + row.name}
                    disabled={busy}
                    value={choices[row.id] ?? ''}
                    onChange={(e) => choose({ ...choices, [row.id]: e.target.value })}
                  >
                    <option value="">Choose…</option>
                    <option value="online">Keep school record</option>
                    {!row.blocked && row.value !== row.current && (
                      <option value="local">Use device value</option>
                    )}
                  </select>
                </label>
              )}
            </div>
          ))}
          <div className="td-actions">
            <button className="primary" disabled={busy || unresolved || !write} onClick={() => run(sync)}>
              {local ? 'Confirm sync (' + local + ')' : 'Finish without changes'}
            </button>
            <button className="text-btn" disabled={busy} onClick={() => setReview(undefined)}>
              Back to draft
            </button>
          </div>
        </>
      ) : (
        <>
          {rows.map((r, i) => (
            <label key={r.id} className="td-entry">
              <span>
                <b>{r.name}</b>
                <small>
                  {r.id}
                  {r.leave && ' · Approved leave'}
                  {r.original !== r.value ? ' · Edited' : ''}
                </small>
              </span>
              {exam ? (
                <input
                  type="number"
                  aria-label={'Offline marks for ' + r.name}
                  step="0.01"
                  min="0"
                  max={exam.totalMarks}
                  disabled={busy}
                  placeholder="—"
                  value={r.value}
                  onChange={(e) => edit(i, e.target.value)}
                />
              ) : (
                <select
                  aria-label={'Offline attendance for ' + r.name}
                  value={r.value}
                  disabled={busy}
                  onChange={(e) => edit(i, e.target.value)}
                >
                  {['', 'present', 'absent', 'late', 'excused'].map((v) => (
                    <option value={v} key={v}>
                      {label(v)}
                    </option>
                  ))}
                </select>
              )}
            </label>
          ))}
          {!valid && (
            <p role="alert" className="error">
              Check the maximum score and use up to two decimal places.
            </p>
          )}
          <div className="td-actions">
            <button className="secondary" disabled={busy || !dirty || !valid} onClick={() => run(save)}>
              Save on device
            </button>
            {write && (
              <button
                className="primary"
                disabled={busy || dirty || !changedRows(sheet)}
                onClick={() => run(preview)}
              >
                Review sync
              </button>
            )}
            <button
              className="text-btn"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Delete this encrypted sheet and all its unsynced changes?'))
                  void run(async () => {
                    await seal(
                      vault,
                      vault.contents.sheets.filter((d) => d !== sheet),
                    )
                    remove(sheetId(sheet))
                  })
              }}
            >
              Delete copy
            </button>
          </div>
          {dirty && <small>Save edits on this device before leaving or syncing.</small>}
        </>
      )}
    </div>
  )
}

export function TeacherDrafts({
  owner,
  write,
  disabled,
}: {
  owner?: string
  write?: Write
  disabled?: boolean
}) {
  const area = useRef<HTMLElement>(null)
  const [exists, show] = useState(false)
  const [vault, setVault] = useState<Vault>()
  const [opened, open] = useState(false)
  const [busy, working] = useState(false)
  const [message, error] = useState('')
  const [notice, tell] = useState('')
  const [id, select] = useState('')
  const sheet = vault?.contents.sheets.find((s) => sheetId(s) === id)
  function lock() {
    setVault(undefined)
    select('')
    open(false)
    error('')
  }
  useEffect(() => {
    if (!canStore()) return
    const refresh = () => {
      storage()
        .then((x) => show(!!x))
        .catch(() => show(false))
    }
    function changedHere() {
      if (!vault) tell('Device copy saved. Unlock drafts to continue.')
      refresh()
    }
    refresh()
    window.addEventListener(changed, changedHere)
    return () => window.removeEventListener(changed, changedHere)
  }, [vault])
  useEffect(() => {
    if (!vault) return
    const box = area.current
    let timer: number
    const delay = () => {
      clearTimeout(timer)
      timer = window.setTimeout(lock, 15 * 60 * 1000)
    }
    delay()
    box?.addEventListener('pointerdown', delay)
    box?.addEventListener('keydown', delay)
    window.addEventListener('pagehide', lock)
    return () => {
      clearTimeout(timer)
      box?.removeEventListener('pointerdown', delay)
      box?.removeEventListener('keydown', delay)
      window.removeEventListener('pagehide', lock)
    }
  }, [vault])
  async function read(pass: string) {
    error('')
    working(true)
    tell('')
    try {
      setVault(await unlock(pass, owner))
    } catch (e) {
      error((e as Error).message)
    } finally {
      working(false)
    }
  }
  if (!exists) return null
  return (
    <section ref={area} className="panel td-box">
      <div className="td-actions">
        <LockKeyhole size={17} />
        <b>Teacher offline drafts</b>
        <button className="text-btn" disabled={busy} onClick={() => (opened ? lock() : open(true))}>
          {opened ? (vault ? 'Lock drafts' : 'Close drafts') : 'Open drafts'}
        </button>
      </div>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {notice && <small role="status">{notice}</small>}
      {opened &&
        (!vault ? (
          <Passphrase busy={busy} submit="Unlock drafts" confirm={read} cancel={lock} />
        ) : (
          <>
            <small>
              Save edits before locking. Drafts lock after 15 minutes of inactivity or when you leave.{' '}
              {!owner
                ? 'Reconnect and sign in to Student attendance or Exam marks to sync.'
                : disabled
                  ? 'Save or discard the open register before syncing.'
                  : ''}
            </small>
            {!sheet ? (
              <>
                {!vault.contents.sheets.length && <p>No saved drafts.</p>}
                {vault.contents.sheets.map((s) => (
                  <button className="td-entry text-btn" key={sheetId(s)} onClick={() => select(sheetId(s))}>
                    {s.title} · {changedRows(s)} edited
                  </button>
                ))}
                {!vault.contents.sheets.length && (
                  <button
                    className="text-btn"
                    onClick={async () => {
                      try {
                        await storage({ expected: vault.version })
                        lock()
                      } catch (e) {
                        error((e as Error).message)
                      }
                    }}
                  >
                    Remove empty vault
                  </button>
                )}
              </>
            ) : (
              <DraftEditor
                vault={vault}
                sheet={sheet}
                update={setVault}
                remove={() => {
                  lock()
                  tell('Device copy removed.')
                }}
                write={disabled ? undefined : write}
              />
            )}
          </>
        ))}
    </section>
  )
}
