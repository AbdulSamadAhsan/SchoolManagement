import { Targets, Comparison, Deliveries } from './growth-panels'
import { TranscriptActions, type TranscriptRecord } from './transcripts'
import { useState } from 'react'
import {
  Building2,
  ChevronRight,
  ExternalLink,
  GraduationCap,
  ShieldCheck,
  Fingerprint,
  Plus,
} from 'lucide-react'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import type { Actions } from './model'
import './operations.css'

type Site = {
  code: string
  name: string
  created: number
  enabled: number
  revision: number
  students: number
  teachers: number
  services?: {
    card: boolean
    webhook: boolean
    email: boolean
    sms: boolean
    push: boolean
    payroll: boolean
    traffic: boolean
    schedule: string
  }
}
type Member = { id: string; name: string; className: string; year: number }
type RequestRow = {
  transcript?: TranscriptRecord
  id: number
  name?: string
  detail: string
  created: string
  response: string | null
}
type AlumniLogin = { id: string; name: string; email: string; alumnus: string | null }
type Terminal = { id: number; name: string; active: number; lastSeen: number | null }
export interface OperationsState {
  enrollFactor?: boolean
  network?: { schools: Site[] }
  policy?: {
    minimum: number
    complex: boolean
    mfa: string
    revision: number
    enrolled: boolean
    terminals: Terminal[]
  }
  graduates?: {
    accounts?: AlumniLogin[]
    roster?: Member[]
    profile?: Member & { phone: string; email: string | null; occupation: string; revision: number }
    requests: RequestRow[]
  }
}
function ConfirmPassword() {
  return (
    <label>
      Your current password
      <input type="password" autoComplete="current-password" name="currentPassword" required />
    </label>
  )
}
const portal = (code: string) => location.origin + '/?school=' + code
export function Network({ school, write }: Actions) {
  const list = school.network?.schools
  const [editing, set] = useState<'new' | Site>()
  if (!list) return <p>School management is available from the main school only.</p>
  const close = () => set(undefined)
  return (
    <div className="op-desk">
      <div className="page-head">
        <h1>School network</h1>
        <button className="primary" onClick={() => set('new')}>
          <Plus size={17} />
          Add school
        </button>
      </div>
      <div className="panel op-brief">
        <Building2 />
        <div>
          <h2>Independent schools</h2>
          <p>
            Each school has its own sign-in link, administrator, academic records and settings. Share its link
            with that school’s users.
          </p>
        </div>
      </div>
      <Comparison />
      {!list.length && (
        <div className="panel op-blank">
          <h2>No additional schools</h2>
          <p>
            Add a school to start a separate directory. Use Branches for another campus within this school.
          </p>
        </div>
      )}
      <div className="op-grid">
        {list.map((s) => (
          <section key={s.code} className="panel op-card">
            <div className="op-row">
              <h2>{s.name}</h2>
              <span className="op-tag">{s.enabled ? 'Active' : 'Paused'}</span>
            </div>
            <p>
              {s.students} students · {s.teachers} teachers
            </p>
            <p>{portal(s.code)}</p>
            {s.services && (
              <details className="op-services">
                <summary>Independent services</summary>
                <p>Schedule · {s.enabled ? s.services.schedule : 'Paused'}</p>
                {(
                  [
                    ['card', 'Card payments'],
                    ['webhook', 'Payment updates'],
                    ['payroll', 'Salary transfers'],
                    ['email', 'Email'],
                    ['sms', 'Absence SMS'],
                    ['push', 'Browser push'],
                    ['traffic', 'Road traffic'],
                  ] as const
                ).map(([key, label]) => (
                  <div className="op-row" key={key}>
                    <span>{label}</span>
                    <strong>{s.services![key] ? 'Settings supplied' : 'No settings'}</strong>
                  </div>
                ))}
                <p>
                  Supply private provider settings for <b>{s.code}</b> on the server, then enable delivery and
                  payment methods in the school’s own portal. Verify each provider connection before use.
                </p>
                {school.demo && (
                  <p>Sample schools simulate delivery and payroll. Card checkout requires test mode.</p>
                )}
              </details>
            )}
            <div className="op-row">
              {!!s.enabled && (
                <a href={portal(s.code)} target="_blank" rel="noopener noreferrer">
                  Open school <ExternalLink size={14} />
                </a>
              )}
              <button className="secondary" onClick={() => set(s)}>
                {s.enabled ? 'Pause access' : 'Restore access'}
              </button>
            </div>
          </section>
        ))}
      </div>
      {editing && (
        <Modal title={editing === 'new' ? 'Add school' : editing.name} close={close}>
          <SubmitForm
            close={close}
            submit={editing === 'new' ? 'Create school' : editing.enabled ? 'Pause access' : 'Restore access'}
            onSave={async (f) => {
              await write(
                'network',
                editing === 'new'
                  ? { action: 'create', ...Object.fromEntries(f) }
                  : {
                      action: 'toggle',
                      code: editing.code,
                      revision: editing.revision,
                      ...Object.fromEntries(f),
                    },
                'POST',
                'School network updated',
              )
              close()
            }}
          >
            {editing === 'new' ? (
              <>
                <label>
                  School name
                  <input name="name" required maxLength={64} />
                </label>
                <label>
                  School code
                  <input name="code" required pattern="[a-z][a-z0-9\-]{2,31}" placeholder="e.g. hillside" />
                </label>
                <small>
                  The code is part of the public sign-in link. Choose 3–32 lowercase letters, numbers or
                  hyphens.
                </small>
                <label>
                  Administrator name
                  <input name="adminName" required maxLength={120} />
                </label>
                <label>
                  Administrator email
                  <input type="email" autoComplete="off" name="email" required />
                </label>
                <label>
                  Initial administrator password
                  <input
                    name="password"
                    required
                    type="password"
                    autoComplete="new-password"
                    pattern="[^\s]{6}"
                    title="Six characters without spaces"
                  />
                </label>
                <small>
                  Use six characters without spaces. A school can set stronger rules in Security policy.
                </small>
              </>
            ) : (
              <p>
                {editing.enabled
                  ? 'Current sessions will end and new sign-ins will be blocked. School records will be retained.'
                  : 'Allow this school to sign in again.'}
              </p>
            )}
            <ConfirmPassword />
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}

export function Policy({ school, write, navigate }: Actions) {
  const rule = school.policy
  const [mode, set] = useState<'edit' | 'connect' | Terminal>()
  const [secret, reveal] = useState('')
  const [minimum, change] = useState(rule?.minimum || 6)
  const close = () => set(undefined)
  if (!rule) return null
  const levels: Record<string, string> = {
    none: 'Optional for everyone',
    admins: 'Administrators and office accounts',
    staff: 'All staff and transporters',
    everyone: 'Everyone',
  }
  return (
    <div className="op-desk">
      <div className="page-head">
        <h1>Security policy</h1>
      </div>
      <section className="panel op-card">
        <div className="op-row">
          <h2>
            <ShieldCheck size={21} /> Sign-in rules
          </h2>
          <button
            className="secondary"
            onClick={() => {
              change(rule.minimum)
              set('edit')
            }}
          >
            Edit policy
          </button>
        </div>
        <p>
          New passwords ·{' '}
          {rule.minimum === 6 ? 'Exactly six characters' : rule.minimum + ' to 128 characters'}
          {rule.complex ? ' with uppercase, lowercase and a number' : ''}
        </p>
        <p>Two-step verification · {levels[rule.mfa]}</p>
        <small>Password changes apply to new credentials. Existing passwords continue to work.</small>
        {!rule.enrolled && (
          <button className="text-btn" onClick={() => navigate('security')}>
            Set up your authenticator first <ChevronRight size={14} />
          </button>
        )}
      </section>
      <section className="panel op-card">
        <div className="op-row">
          <h2>
            <Fingerprint size={21} /> Attendance terminals
          </h2>
          <button className="secondary" onClick={() => set('connect')}>
            Connect terminal
          </button>
        </div>
        <p>
          Connect a school clock or its gateway to send verified student and teacher check-ins. Keep
          fingerprints and face images on the device.
        </p>
        {rule.terminals.map((t) => (
          <div key={t.id} className="op-row op-line">
            <div>
              <b>{t.name}</b>
              <p>{t.lastSeen ? 'Last event ' + new Date(t.lastSeen).toLocaleString() : 'No events yet'}</p>
            </div>
            {t.active ? (
              <button className="text-btn" onClick={() => set(t)}>
                Revoke
              </button>
            ) : (
              <small>Revoked</small>
            )}
          </div>
        ))}
      </section>
      {secret && (
        <Modal title="Save the terminal key" close={() => reveal('')}>
          <div className="form-body">
            <p>Save this key on the trusted terminal gateway. It is shown only once.</p>
            <code style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{secret}</code>
            <p>
              Send JSON check-ins to {location.origin}/api/terminal with an Authorization Bearer token. See
              the server guide for the event format.
            </p>
          </div>
          <div className="modal-actions">
            <button className="primary" onClick={() => reveal('')}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {mode && (
        <Modal
          title={
            mode === 'edit'
              ? 'Sign-in rules'
              : mode === 'connect'
                ? 'Connect terminal'
                : 'Revoke ' + mode.name
          }
          close={close}
        >
          <SubmitForm
            close={close}
            submit={mode === 'edit' ? 'Save policy' : mode === 'connect' ? 'Generate key' : 'Revoke key'}
            onSave={async (f) => {
              const currentPassword = f.get('currentPassword')
              const key =
                mode === 'connect'
                  ? Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
                      b.toString(16).padStart(2, '0'),
                    ).join('')
                  : ''
              const payload =
                mode === 'edit'
                  ? {
                      action: 'configure',
                      minimum,
                      complex: minimum !== 6 && f.has('complex'),
                      mfa: f.get('mfa'),
                      revision: rule.revision,
                    }
                  : mode === 'connect'
                    ? { action: 'register', name: f.get('name'), secret: key }
                    : { action: 'revoke', terminal: mode.id }
              await write('policy', { ...payload, currentPassword }, 'POST', 'Security settings saved')
              close()
              if (key) reveal(key)
            }}
          >
            {mode === 'edit' ? (
              <>
                <label>
                  Password length
                  <select value={minimum} onChange={(e) => change(Number(e.target.value))}>
                    {[6, 10, 12, 14, 16, 20].map((n) => (
                      <option value={n} key={n}>
                        {n === 6 ? 'Exactly 6 · sample school default' : 'At least ' + n + ' characters'}
                      </option>
                    ))}
                  </select>
                </label>
                {minimum > 6 && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      style={{ width: 18 }}
                      type="checkbox"
                      name="complex"
                      defaultChecked={rule.complex}
                    />{' '}
                    Require uppercase, lowercase and a number
                  </label>
                )}
                <label>
                  Require two-step verification
                  <select name="mfa" defaultValue={rule.mfa}>
                    {Object.entries(levels).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  Affected users must set up an authenticator before accessing records. Use a personal
                  administrator account and save your recovery codes first.
                </small>
              </>
            ) : mode === 'connect' ? (
              <label>
                Terminal name
                <input name="name" required maxLength={70} />
              </label>
            ) : (
              <p>This key will stop accepting check-ins immediately.</p>
            )}
            <ConfirmPassword />
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}
export function Graduates({ school, write, navigate }: Actions) {
  const data = school.graduates
  const [mode, set] = useState<'profile' | 'request' | RequestRow | AlumniLogin>()
  if (!data) return null
  const { roster, accounts, profile, requests } = data
  const close = () => set(undefined)
  return (
    <div className="op-desk">
      <div className="page-head">
        <h1>Alumni portal</h1>
        {accounts ? (
          <button className="primary" onClick={() => navigate('access')}>
            Manage accounts
          </button>
        ) : profile ? (
          <button className="primary" onClick={() => set('request')}>
            Request a transcript
          </button>
        ) : null}
      </div>
      <Deliveries school={school} write={write} />
      {accounts ? (
        <section className="panel op-card">
          <h2>
            <GraduationCap />
            Member access
          </h2>
          <p>
            Create an Alumni member account in Roles &amp; permissions. Link it to a graduate below to allow
            profile updates and transcript requests.
          </p>
          {!roster?.length && (
            <button className="text-btn" onClick={() => navigate('alumni')}>
              Open alumni directory <ChevronRight size={14} />
            </button>
          )}
          {accounts.map((a) => (
            <div className="op-row op-line" key={a.id}>
              <div>
                <b>{a.name}</b>
                <p>
                  {a.email} · {roster?.find((r) => r.id === a.alumnus)?.name || 'No link'}
                </p>
              </div>
              <button className="secondary" onClick={() => set(a)}>
                {a.alumnus ? 'Edit link' : 'Link record'}
              </button>
            </div>
          ))}
        </section>
      ) : profile ? (
        <section className="panel op-card">
          <div className="op-row">
            <h2>{profile.name}</h2>
            <button className="secondary" onClick={() => set('profile')}>
              Edit profile
            </button>
          </div>
          <p>
            Class of {profile.year} · {profile.className || 'Graduate'}
          </p>
          <p>
            {[profile.email, profile.phone, profile.occupation].filter(Boolean).join(' · ') ||
              'Add your current contact details and occupation.'}
          </p>
        </section>
      ) : (
        <div className="panel op-blank">
          <h2>Waiting for your graduate record</h2>
          <p>Ask the school office to link your account to the alumni directory.</p>
        </div>
      )}
      <section className="panel op-card">
        <h2>Transcript requests</h2>
        {!requests.length && <p>No transcript requests yet.</p>}
        {requests.map((r) => (
          <div className="op-line" key={r.id}>
            <div className="op-row">
              <b>
                {r.name || 'Request ' + r.id} · {new Date(r.created).toLocaleDateString()}
              </b>
              <span className="op-tag">{r.response ? 'Answered' : 'Pending'}</span>
            </div>
            <p>{r.detail}</p>
            <TranscriptActions
              write={write}
              id={r.id}
              record={r.transcript}
              admin={!!accounts}
              demo={school.demo}
            />
            {r.response ? (
              <p>School response · {r.response}</p>
            ) : (
              accounts && (
                <button className="text-btn" onClick={() => set(r)}>
                  Respond
                </button>
              )
            )}
          </div>
        ))}
      </section>
      {mode && (
        <Modal
          close={close}
          title={
            mode === 'profile'
              ? 'Edit profile'
              : mode === 'request'
                ? 'Request a transcript'
                : 'detail' in mode
                  ? 'Respond to request'
                  : 'Link graduate record'
          }
        >
          <SubmitForm
            close={close}
            submit={mode === 'request' ? 'Send request' : 'Save'}
            onSave={async (f) => {
              const payload =
                typeof mode === 'string'
                  ? { action: mode, alumnus: profile?.id, revision: profile?.revision }
                  : 'detail' in mode
                    ? { action: 'respond', request: mode.id }
                    : { action: 'link', userId: mode.id, previous: mode.alumnus }
              await write(
                'graduates',
                { ...payload, ...Object.fromEntries(f) },
                'POST',
                'Alumni portal updated',
              )
              close()
            }}
          >
            {mode === 'profile' ? (
              <>
                <label>
                  Contact email
                  <input name="email" type="email" defaultValue={profile?.email || ''} />
                </label>
                <small>This leaves your sign-in email unchanged.</small>
                <label>
                  Phone
                  <input name="phone" type="tel" defaultValue={profile?.phone} maxLength={35} />
                </label>
                <label>
                  Occupation
                  <input name="occupation" defaultValue={profile?.occupation} maxLength={120} />
                </label>
              </>
            ) : mode === 'request' ? (
              <label>
                Transcript details
                <textarea
                  name="detail"
                  required
                  maxLength={1000}
                  placeholder="Include the years and subjects you need."
                />
              </label>
            ) : 'detail' in mode ? (
              <>
                <p>{mode.detail}</p>
                <label>
                  School response
                  <textarea name="response" required maxLength={1000} />
                </label>
              </>
            ) : (
              <>
                <p>
                  {mode.name} · {mode.email}
                </p>
                <label>
                  Alumni record
                  <select name="alumnus" defaultValue={mode.alumnus || ''}>
                    <option value="">No link</option>
                    {roster?.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.year} · {r.id}
                      </option>
                    ))}
                  </select>
                </label>
                <small>Verify the member’s identity before linking. Saving signs this account out.</small>
              </>
            )}
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}
function money(minor: number) {
  return (minor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function ratio(n: number, total: number) {
  return total ? Math.round((n / total) * 100) + '%' : '—'
}
export function Oversight({ school, write }: Actions) {
  const o = school.oversight
  const [search, set] = useState('')
  if (!o) return null
  const term = school.academicSessions?.find((s) => s.id === o.sessionId)
  const rows = o.classes.filter((c) => c.name.toLowerCase().includes(search.trim().toLowerCase()))
  const sum = (key: 'students' | 'marked' | 'present' | 'paidMinor' | 'billedMinor') =>
    o.classes.reduce((n, c) => n + c[key], 0)
  return (
    <div className="op-desk">
      <div className="page-head">
        <div>
          <h1>School overview</h1>
          <p className="date">
            {o.scope} · {term?.name || o.sessionId}
          </p>
        </div>
        <button className="secondary" onClick={() => window.print()}>
          Print overview
        </button>
      </div>
      <div className="op-grid">
        {[
          ['Students', sum('students'), 'Attendance · ' + ratio(sum('present'), sum('marked'))],
          ['Teachers', o.teachers, 'Attendance · ' + ratio(o.staffPresent, o.staffMarked)],
          [
            'Fees received',
            money(sum('paidMinor')),
            'Outstanding · ' + money(sum('billedMinor') - sum('paidMinor')),
          ],
        ].map(([k, v, s]) => (
          <section className="panel op-card" key={k}>
            <h2>{k}</h2>
            <strong className="op-stat">{v}</strong>
            <small>{s}</small>
          </section>
        ))}
      </div>
      <Targets school={school} write={write} />
      <section className="panel op-card">
        <div className="op-row">
          <h2>Class performance</h2>
          <input
            aria-label="Find class"
            type="search"
            placeholder="Find class…"
            value={search}
            onChange={(e) => set(e.target.value)}
          />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                {['Class', 'Students', 'Attendance', 'Exams', 'Mean mark', 'Fees due'].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{c.students}</td>
                  <td>{ratio(c.present, c.marked)}</td>
                  <td>{c.exams}</td>
                  <td>{c.average == null ? '—' : c.average + '%'}</td>
                  <td>{money(c.billedMinor - c.paidMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p>No matching classes.</p>}
        <small>
          Attendance includes late arrivals and excludes excused days. A dash means no recorded values.
        </small>
      </section>
    </div>
  )
}
