import { useRef, useState } from 'react'
import { BellRing, Check, Upload, X } from 'lucide-react'
import { displayAmount, displayDate } from './billing'
import { SubmitForm } from './forms'
import { type Actions, firstLetter, schoolYear } from './model'
import { defaultBranding, colors, useBranding, type Branding } from './school-brand'

type Config = {
  enabled: boolean
  overdue: boolean
  students: boolean
  parents: boolean
  allSessions: boolean
  daysBefore: number
  message: string
  revision: number
}
export interface SettingsState {
  reminderSettings?: Config
  feeReminders?: { today: string; feeIds: string[]; message: string }
}

async function resized(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024)
    throw new Error('Choose a PNG, JPEG or WebP file up to 3 MiB.')
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This image could not be opened.')
  })
  try {
    const canvas = document.createElement('canvas')
    for (const limit of [256, 192, 144, 112]) {
      const k = Math.min(1, limit / Math.max(image.width, image.height))
      canvas.width = Math.max(1, Math.round(image.width * k))
      canvas.height = Math.max(1, Math.round(image.height * k))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Image processing is unavailable in this browser.')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const src = canvas.toDataURL('image/png')
      if (src.length <= 100000) return src
    }
    throw new Error('Please choose a smaller image.')
  } finally {
    image.close()
  }
}

export function BrandSettings({ school, write }: Actions) {
  const brand = useBranding()
  const [draft, setDraft] = useState(brand)
  const file = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (values: Partial<Branding>) => setDraft((current) => ({ ...current, ...values }))
  return (
    <>
      <div className="page-head">
        <h1>School branding</h1>
      </div>
      <div className="office-settings">
        <section className="panel">
          <div className="panel-head">
            <h2>School identity</h2>
          </div>
          <SubmitForm
            disabled={busy}
            submit="Save branding"
            onSave={async () => {
              await write('branding', draft, 'POST', 'School branding saved')
              set({ revision: draft.revision + 1 })
            }}
          >
            <label>
              School name
              <input
                required
                maxLength={64}
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <label>
              School motto
              <input
                placeholder="Optional"
                maxLength={100}
                value={draft.tagline}
                onChange={(e) => set({ tagline: e.target.value })}
              />
            </label>
            <div className="logo-controls">
              <span>School logo</span>
              <div>
                <input
                  type="file"
                  hidden
                  ref={file}
                  aria-label="School logo file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const value = e.target.files?.[0]
                    if (!value) return
                    e.target.value = ''
                    setBusy(true)
                    setError('')
                    try {
                      set({ logo: await resized(value) })
                    } catch (err) {
                      setError((err as Error).message)
                    } finally {
                      setBusy(false)
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={busy}
                  className="secondary"
                  onClick={() => file.current?.click()}
                >
                  <Upload size={16} />
                  {draft.logo ? 'Replace logo' : 'Upload logo'}
                </button>
                {draft.logo && (
                  <button
                    type="button"
                    className="text-btn"
                    disabled={busy}
                    onClick={() => set({ logo: '' })}
                  >
                    <X size={15} />
                    Remove logo
                  </button>
                )}
              </div>
              <small>PNG, JPEG or WebP up to 3 MiB. Square logos work best.</small>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </div>
            <fieldset className="brand-colors">
              <legend>School color</legend>
              {(Object.keys(colors) as Branding['accent'][]).map((c) => (
                <button
                  type="button"
                  key={c}
                  title={firstLetter(c)}
                  aria-label={firstLetter(c)}
                  style={{ background: colors[c] }}
                  aria-pressed={draft.accent === c}
                  onClick={() => set({ accent: c })}
                >
                  {draft.accent === c && <Check size={19} />}
                </button>
              ))}
            </fieldset>
            <button
              type="button"
              className="text-btn"
              disabled={busy}
              onClick={() => {
                set({ ...defaultBranding, revision: draft.revision })
                setError('')
              }}
            >
              Use default branding
            </button>
          </SubmitForm>
        </section>
        <section className="panel brand-sample">
          <div className="panel-head">
            <h2>Preview</h2>
          </div>
          <div className="brand-proof" style={{ borderTopColor: colors[draft.accent] }}>
            <img src={draft.logo || '/classwell.svg'} alt="Logo preview" />
            <h2 style={{ color: colors[draft.accent] }}>{draft.name || 'School name'}</h2>
            <p>{draft.tagline || 'School management portal'}</p>
            <small>{schoolYear(school)}</small>
          </div>
          <p>
            The sign-in screen shows the school name, motto and logo publicly. Your school name and logo also
            appear on printable documents.
          </p>
        </section>
      </div>
    </>
  )
}

export function ReminderSettings({ school, write, navigate }: Actions) {
  const config = school.reminderSettings!
  const [draft, setDraft] = useState(config)
  const [session, choose] = useState('')
  const alerts = school.feeReminders!
  const dueIds = new Set(alerts.feeIds)
  const due =
    school.online?.balances.filter(
      (row) => dueIds.has(row.feeId) && (!session || row.sessionId === session),
    ) || []
  const students = new Map(school.students.map((s) => [s.id, s.name]))
  const toggle = (key: 'students' | 'parents' | 'enabled' | 'overdue' | 'allSessions', label: string) => (
    <label className="reminder-switch">
      <input
        type="checkbox"
        checked={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
      />
      {label}
    </label>
  )
  return (
    <>
      <div className="page-head">
        <h1>Fee reminders</h1>
      </div>
      <div className="office-settings">
        <section className="panel">
          <div className="panel-head">
            <h2>Automatic reminders</h2>
          </div>
          <SubmitForm
            submit="Save reminders"
            onSave={async () => {
              await write('reminders', draft, 'POST', 'Fee reminders saved')
              setDraft({ ...draft, revision: draft.revision + 1 })
            }}
          >
            {toggle('enabled', 'Show in-app fee reminders')}
            <small>
              Show a dashboard alert on the due date and during the days you choose. Dates use UTC. Reminders
              pause during payment review and stop when the balance is cleared.
            </small>
            <label>
              Days before each due date
              <input
                type="number"
                min="0"
                max="60"
                step="1"
                required
                value={Number.isNaN(draft.daysBefore) ? '' : draft.daysBefore}
                onChange={(e) => setDraft({ ...draft, daysBefore: e.currentTarget.valueAsNumber })}
              />
            </label>
            {toggle('overdue', 'Continue reminders for overdue fees')}
            {toggle('allSessions', 'Include all academic sessions')}
            {!draft.allSessions && <small>Only the active session is included.</small>}
            <div className="reminder-audience">
              <h3>Who will see reminders?</h3>
              {toggle('students', 'Students')}
              {toggle('parents', 'Linked parents')}
            </div>
            <label>
              Additional message
              <input
                maxLength={180}
                value={draft.message}
                placeholder="Optional"
                onChange={(e) => setDraft({ ...draft, message: e.target.value })}
              />
            </label>
          </SubmitForm>
        </section>
        <section className="panel reminder-preview">
          <div className="panel-head">
            <h2>{config.enabled ? 'Current reminders' : 'Reminders paused'}</h2>
            <BellRing size={20} />
          </div>
          <div className="reminder-filter">
            <select
              aria-label="Filter reminders by session"
              value={session}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">All sessions</option>
              {school.academicSessions?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button className="text-btn" onClick={() => navigate('fees')}>
              Open fees
            </button>
          </div>
          <p>
            {due.length} {due.length === 1 ? 'fee' : 'fees'} ·{' '}
            {displayAmount(due.reduce((n, b) => n + b.balanceMinor, 0))} outstanding
          </p>
          {!due.length && <div className="empty">No reminders match the saved settings.</div>}
          {due.map((b) => (
            <div key={b.feeId} className="reminder-line">
              <div>
                <b>{students.get(b.studentId)}</b>
                <small>
                  {b.name} · {b.sessionName}
                </small>
              </div>
              <div>
                <b>{displayAmount(b.balanceMinor)}</b>
                <small className={b.dueDate < alerts.today ? 'fee-overdue' : ''}>
                  Due {displayDate(b.dueDate)}
                </small>
              </div>
            </div>
          ))}
        </section>
      </div>
    </>
  )
}
