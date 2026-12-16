import { useState } from 'react'
import { request, type Actions } from './model'
import { displayAmount as amount } from './billing'
import { SubmitForm } from './forms'
import { ChartNoAxesCombined, Goal, MailCheck } from 'lucide-react'
import './extensions.css'

type Widget = Pick<Actions, 'school' | 'write'>
const pct = (value: number | null) => (value == null ? '—' : value + '%')
const ratio = (n: number, d: number) => (d ? Math.round((n * 1000) / d) / 10 : null)
type Summary = {
  name: string
  session?: string
  present: number | null
  marks: number
  mean: number | null
  income?: number
  expense?: number
  paid: number
}
export function Comparison() {
  const [rows, set] = useState<Summary[]>([])
  const [loading, busy] = useState(false)
  const [error, warn] = useState('')
  async function load() {
    busy(true)
    warn('')
    try {
      set((await request<{ rows: Summary[] }>('insights', { action: 'compare' }, 'POST')).rows)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      busy(false)
    }
  }
  return (
    <section className="panel op-card cw-growth">
      <div className="op-row">
        <h2>
          <ChartNoAxesCombined />
          Performance by school
        </h2>
        <button className="secondary" disabled={loading} onClick={load}>
          {loading ? 'Comparing…' : rows.length ? 'Refresh comparison' : 'Compare schools'}
        </button>
      </div>
      <p>
        Each active school’s current session. Income includes collected fees. Expenses include paid salaries.
      </p>
      {error && <p role="alert">{error}</p>}
      {!!rows.length && (
        <div className="gr-scroll">
          <table>
            <thead>
              <tr>
                {[
                  'School',
                  'Session',
                  'Attendance',
                  'Average mark',
                  'Fees received',
                  'Income',
                  'Expenses',
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.name}</td>
                  <td>{r.session || 'No active session'}</td>
                  <td>{pct(r.present)}</td>
                  <td>{pct(r.mean)}</td>
                  <td>{r.session ? amount(r.paid) : '—'}</td>
                  <td>{r.session ? amount(r.income || 0) : '—'}</td>
                  <td>{r.session ? amount(r.expense || 0) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
type Target = { metric: string; owner: string; target: number; revision: number }
export function Targets({ school, write }: Widget) {
  const data = school.extras?.goalsplus
  const o = school.oversight
  const [metric, set] = useState('Attendance')
  const [open, show] = useState(false)
  if (!o || !data || o.sessionId !== data.sessionId) return null
  const sum = (k: 'present' | 'marked' | 'paidMinor' | 'billedMinor') =>
    o.classes.reduce((s, x) => s + x[k], 0)
  const actual: Record<string, number | null> = {
    Attendance: ratio(sum('present'), sum('marked')),
    'Fee collection': ratio(sum('paidMinor'), sum('billedMinor')),
    'Exam average': ratio(
      o.classes.reduce((s, x) => s + (x.average || 0) * x.students, 0),
      o.classes.reduce((s, x) => s + (x.average == null ? 0 : x.students) * 100, 0),
    ),
    'Staff attendance': ratio(o.staffPresent, o.staffMarked),
  }
  const rows: Target[] = data.rows
  const current = rows.find((r) => r.metric === metric)
  return (
    <section className="panel op-card cw-growth">
      <div className="op-row">
        <h2>
          <Goal />
          Performance targets
        </h2>
        <button className="secondary" onClick={() => show(!open)}>
          {open ? 'Close editor' : 'Set target'}
        </button>
      </div>
      {!rows.length && <p>Set a measurable goal and assign someone to review it this session.</p>}
      <div className="gr-columns">
        {rows.map((x) => {
          const value = actual[x.metric]
          return (
            <div key={x.metric} className="gr-block">
              <strong>
                {x.metric} · {pct(value)}
              </strong>
              <progress value={value || 0} max={100} />
              <small>
                Target {x.target}% · {x.owner} ·{' '}
                {value == null
                  ? 'Awaiting data'
                  : value >= x.target
                    ? 'Reached'
                    : (x.target - value).toFixed(1) + ' points to go'}
              </small>
              {x.metric === 'Exam average' && <small>Class averages weighted by enrollment</small>}
            </div>
          )
        })}
      </div>
      {open && (
        <SubmitForm
          key={metric + ':' + data.sessionId}
          submit="Save target"
          onSave={async (f) => {
            await write(
              'extensions',
              {
                page: 'goalsplus',
                action: 'set',
                sessionId: data.sessionId,
                metric,
                revision: current?.revision || 0,
                target: Number(f.get('target')),
                owner: f.get('owner'),
              },
              'POST',
              'Target saved',
            )
            show(false)
          }}
        >
          <div className="gr-columns">
            <label>
              Measure
              <select value={metric} onChange={(e) => set(e.target.value)}>
                {Object.keys(actual).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Target percentage
              <input
                type="number"
                min="0.1"
                max="100"
                step="0.1"
                required
                name="target"
                defaultValue={current?.target}
              />
            </label>
            <label>
              Responsible person
              <input name="owner" required maxLength={100} defaultValue={current?.owner} />
            </label>
          </div>
        </SubmitForm>
      )}
    </section>
  )
}
type Dispatch = {
  id: number
  name: string
  recipient: string
  address: string
  tracking?: string
  sent?: string
  closed?: string
  requested: string
  outcome?: string
  revoked?: string
}
export function Deliveries({ school, write }: Widget) {
  const data = school.extras?.deliveries
  const [open, set] = useState(false)
  if (!data || (!data.records.length && !data.history.length)) return null
  const save = async (action: string, id?: number, form?: FormData) =>
    write(
      'extensions',
      { page: 'deliveries', action, id, ...(form ? Object.fromEntries(form) : {}) },
      'POST',
      'Delivery record updated',
    )
  return (
    <section className="panel op-card cw-growth">
      <div className="op-row">
        <h2>
          <MailCheck />
          University deliveries
        </h2>
        {!data.manager && !!data.records.length && (
          <button className="secondary" onClick={() => set(!open)}>
            {open ? 'Cancel' : 'Request delivery'}
          </button>
        )}
      </div>
      <p>The school sends the official transcript separately and records dispatch and delivery here.</p>
      {open && (
        <SubmitForm
          submit="Submit delivery request"
          onSave={async (f) => {
            await save('request', undefined, f)
            set(false)
          }}
        >
          <label>
            Issued transcript
            <select name="code" required>
              {data.records.map((r: { code: string; issued: string }) => (
                <option key={r.code} value={r.code}>
                  {r.issued.slice(0, 10)} · {r.code.slice(-8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            University
            <input name="recipient" maxLength={120} required />
          </label>
          <label>
            Delivery address
            <input name="address" maxLength={300} required />
          </label>
        </SubmitForm>
      )}
      {data.history.map((d: Dispatch) => (
        <div className="gr-block" key={d.id}>
          <strong>
            {d.recipient} · {d.name}
          </strong>
          <p>{d.address}</p>
          <small>
            Requested {d.requested.slice(0, 10)}{' '}
            {d.sent && ' · Sent ' + d.sent.slice(0, 10) + ' · ' + d.tracking}{' '}
            {d.closed && ' · ' + d.outcome + ' ' + d.closed.slice(0, 10)}{' '}
            {d.revoked && ' · Transcript revoked'}
          </small>
          {data.manager &&
            !d.revoked &&
            !d.closed &&
            (d.sent ? (
              <SubmitForm submit="Confirm outcome" onSave={(f) => save(String(f.get('status')), d.id)}>
                <label>
                  Delivery outcome
                  <select name="status">
                    <option>Delivered</option>
                    <option>Returned</option>
                  </select>
                </label>
              </SubmitForm>
            ) : (
              <SubmitForm submit="Mark as sent" onSave={(f) => save('send', d.id, f)}>
                <label>
                  Tracking reference
                  <input required name="tracking" maxLength={120} />
                </label>
              </SubmitForm>
            ))}
        </div>
      ))}
    </section>
  )
}
