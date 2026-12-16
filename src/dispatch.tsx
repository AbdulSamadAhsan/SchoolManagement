import { Bell, CalendarDays, ChevronRight, Clock, Mail, Settings2, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { deliveryLabel, type Actions, type Write } from './model'
import { SubmitForm } from './forms'
import { Empty, Modal } from './ui'
import './dispatch.css'

type Topic =
  | 'homework'
  | 'notices'
  | 'fees'
  | 'pickup'
  | 'dropoff'
  | 'arrival'
  | 'weekly'
  | 'monthly'
  | 'meetings'
  | 'results'
  | 'study'
  | 'sos'
type Prefs = {
  revision: number
  inApp: boolean
  email: boolean
  push: boolean
  lead?: number
  studyLead?: number
  routing: Partial<Record<Topic, { email: boolean; push: boolean }>>
} & Partial<Record<Topic, boolean>>
type Provider = 'Demo' | 'Live' | 'Paused' | 'Unconfigured'
type DispatchItem = {
  id: number
  detail: string
  created: string
  mailStatus: string
  pushStatus: string
  seen: boolean
  inApp: boolean
  subject: string
  body: string
  topic: Topic | 'test'
  target?: 'quizzes' | 'assessment'
}
interface Period {
  studentId: string
  kind: 'weekly' | 'monthly'
  detail: string
  from: string
  until: string
}
interface Settings {
  demo: boolean
  enabled: boolean
  email: Provider
  push: Provider
  publicKey: string | null
  device: boolean
  preferences: Prefs
  items: DispatchItem[]
  deadlines: { workId: string; studentId: string | null; dueDate: string; detail: string }[]
  periods?: Period[]
  outbox?: { mailStatus: string; pushStatus: string; total: number }[]
  sites?: { stopId: string; routeId: string; lat: number; lon: number; radius: number }[]
  events?: { tripId: string; stopId: string; studentId: string; event: string; created: string }[]
  automatized?: boolean
  backup?: { alertId: number; escalated: string }[]
}
export interface DispatchState {
  dispatch?: Settings
}
const labels: Record<Topic, string> = {
  notices: 'School notices',
  fees: 'Fee reminders',
  homework: 'Homework deadlines',
  arrival: 'Bus arrival',
  pickup: 'Child picked up',
  dropoff: 'Child dropped off',
  weekly: 'Weekly performance',
  monthly: 'Monthly performance',
  meetings: 'Meeting changes',
  results: 'Exam and quiz results',
  study: 'Personal study tasks',
  sos: 'Transport SOS backup',
}
const topics = Object.keys(labels) as Topic[]
async function subscription(publicKey: string) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    throw new Error('This browser does not support web push. You can still read alerts in Notification center.')
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error('Allow notifications in your browser to enable web push.')
  await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Push is unavailable. Check the connection and try again.')), 15000),
    ),
  ])
  const pad = '='.repeat((4 - (publicKey.length % 4)) % 4)
  const key = Uint8Array.from(atob((publicKey + pad).replace(/-/g, '+').replace(/_/g, '/')), (c) =>
    c.charCodeAt(0),
  )
  const current = await reg.pushManager.getSubscription()
  if (
    current?.options.applicationServerKey &&
    new Uint8Array(current.options.applicationServerKey).join(',') !== key.join(',')
  )
    await current.unsubscribe()
  const sub = await reg.pushManager.subscribe({ applicationServerKey: key, userVisibleOnly: true })
  return sub.toJSON()
}
function Preferences({ data, close, write }: { data: Settings; close: () => void; write: Write }) {
  const p = data.preferences
  return (
    <Modal title="Notification preferences" close={close}>
      <SubmitForm
        submit="Save preferences"
        close={close}
        onSave={async (f) => {
          const input: Record<string, unknown> = {
            action: 'settings',
            revision: p.revision,
            inApp: f.has('inApp'),
            email: f.has('email'),
            push: f.has('push'),
          }
          if (input.push && data.publicKey && (!p.push || !data.device || f.has('connect')))
            input.subscription = await subscription(data.publicKey)
          if (p.lead !== undefined) input.lead = Number(f.get('lead'))
          if (p.studyLead !== undefined) input.studyLead = Number(f.get('studyLead'))
          const routing: Prefs['routing'] = {}
          for (const topic of topics)
            if (p[topic] !== undefined) {
              input[topic] = f.has(topic)
              routing[topic] = { email: f.has(topic + '-email'), push: f.has(topic + '-push') }
            }
          input.routing = routing
          await write('dispatch', input, 'POST', 'Preferences updated')
          close()
        }}
      >
        <fieldset className="dispatch-prefs">
          <legend>Delivery channels</legend>
          <label>
            <input type="checkbox" name="inApp" defaultChecked={p.inApp} />
            In-app bell
          </label>
          <label>
            <input
              type="checkbox"
              name="email"
              disabled={!p.email && !['Demo', 'Live'].includes(data.email)}
              defaultChecked={p.email}
            />
            Email to my account · {deliveryLabel(data.email)}
          </label>
          <label>
            <input
              type="checkbox"
              name="push"
              disabled={!p.push && !['Demo', 'Live'].includes(data.push)}
              defaultChecked={p.push}
            />
            Browser push · {deliveryLabel(data.push)}
          </label>
          {data.publicKey && p.push && data.device && (
            <label>
              <input type="checkbox" name="connect" />
              Use this browser for push instead
            </label>
          )}
        </fieldset>
        <small>
          {data.demo
            ? 'Email and push previews stay in your Classwell inbox. No external messages are sent.'
            : 'Email and push direct you to this private inbox. Only the most recently connected browser receives push. Disable delivery before sharing a device.'}
        </small>
        <fieldset className="dispatch-prefs dispatch-routing">
          <legend>Notify me about</legend>
          <small>
            Choose a topic and its delivery methods. Email and push also need to be on in Delivery channels.
          </small>
          <div className="dispatch-route" aria-hidden="true">
            <b>Topic</b>
            <b>Email</b>
            <b>Push</b>
          </div>
          {topics.map(
            (t) =>
              p[t] !== undefined && (
                <div className="dispatch-route" key={t}>
                  <label>
                    <input type="checkbox" name={t} defaultChecked={p[t]} />
                    {labels[t]}
                  </label>
                  {(['email', 'push'] as const).map((channel) => (
                    <input
                      key={channel}
                      type="checkbox"
                      name={t + '-' + channel}
                      aria-label={labels[t] + ' by ' + channel}
                      defaultChecked={
                        p.routing?.[t]?.[channel] ?? !['meetings', 'results', 'study', 'sos'].includes(t)
                      }
                    />
                  ))}
                </div>
              ),
          )}
        </fieldset>
        {p.studyLead !== undefined && (
          <label>
            Study task reminders
            <select name="studyLead" defaultValue={p.studyLead}>
              <option value="0">On the task date</option>
              {[1, 3, 7].map((n) => (
                <option key={n} value={n}>
                  {n} day{n === 1 ? '' : 's'} ahead and on the task date
                </option>
              ))}
            </select>
            <small>
              Enable Personal study tasks above. Checks run on task changes and the daily schedule in UTC.
              Completed tasks stop reminders.
            </small>
          </label>
        )}
        {p.lead !== undefined && (
          <label>
            Homework reminders
            <select name="lead" defaultValue={p.lead}>
              <option value="0">On the due date</option>
              {[1, 3, 7].map((n) => (
                <option value={n} key={n}>
                  {n} day{n > 1 ? 's' : ''} ahead and on the due date
                </option>
              ))}
            </select>
          </label>
        )}
        {p.weekly !== undefined && (
          <small>
            Summaries cover completed weeks and months. The first check includes the most recent period.
            Subsequent reports are due on Mondays or the first of the month in UTC. Absence SMS has separate
            consent under Absence alerts.
          </small>
        )}
        <small>
          These choices apply to the topics listed above. Direct messages and other existing alerts remain
          available. Changes to your account email or password reset these choices.
        </small>
      </SubmitForm>
    </Modal>
  )
}
function Periods({ rows }: { rows: Period[] }) {
  const [mode, set] = useState('weekly')
  const current = rows.filter((r) => r.kind === mode)
  if (!rows.length)
    return (
      <section className="panel dispatch-block">
        <Empty
          title="No linked students"
          hint="Ask your school to link a student for performance summaries."
        />
      </section>
    )
  return (
    <section className="panel dispatch-block">
      <div className="dispatch-head">
        <h2>
          <CalendarDays size={18} /> Performance preview
        </h2>
        <select aria-label="Performance period" value={mode} onChange={(e) => set(e.target.value)}>
          <option value="weekly">Last week</option>
          <option value="monthly">Last month</option>
        </select>
      </div>
      {current.map((r) => (
        <div key={r.studentId} className="dispatch-line">
          {r.detail}
        </div>
      ))}
      <p>
        Based on recorded days, exam dates and submission dates in UTC. Late arrivals count as present.
        Excused days and ungraded exams are excluded.
      </p>
    </section>
  )
}

function Receipt({ entry, parent, close }: { entry: DispatchItem; parent: boolean; close: () => void }) {
  const target =
    entry.target ||
    (entry.topic === 'meetings'
      ? 'meetings'
      : entry.topic === 'study'
        ? 'studentlife'
        : entry.topic === 'homework'
          ? parent
            ? 'diary'
            : 'homework'
          : entry.topic === 'notices'
            ? 'notices'
            : entry.topic === 'fees'
              ? 'online'
              : ['pickup', 'arrival', 'dropoff'].includes(entry.topic)
                ? 'tracking'
                : '')
  return (
    <Modal title={entry.subject} close={close}>
      <div className="form-body">
        <small>{new Date(entry.created).toLocaleString()}</small>
        <p>{entry.detail}</p>
        {target && (
          <a className="text-btn" href={'#' + target}>
            View current information <ChevronRight size={16} />
          </a>
        )}
        <div className="dispatch-receipt">
          <b>Email · {deliveryLabel(entry.mailStatus)}</b>
          <b>Push · {deliveryLabel(entry.pushStatus)}</b>
          {(entry.pushStatus !== 'Off' || entry.mailStatus !== 'Off') && (
            <>
              <h3>External message preview</h3>
              <b>{entry.subject}</b>
              <p>{entry.body}</p>
              <small>
                Simulated messages stay in Classwell. “Accepted” means a provider took the request. An
                “Unknown” or “Submitting” status does not confirm delivery.
              </small>
            </>
          )}
        </div>
      </div>
      <div className="modal-actions">
        <button className="primary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  )
}

function Administration({
  data,
  write,
  run,
  busy,
}: {
  data: Settings
  write: Write
  run: (action: string) => Promise<void>
  busy: boolean
}) {
  const [confirm, show] = useState(false)
  const close = () => show(false)
  return (
    <section className="panel dispatch-block">
      <div className="dispatch-head">
        <h2>
          <ShieldCheck size={19} /> School delivery
        </h2>
        {!data.demo && (
          <button className="secondary" onClick={() => show(true)}>
            {data.enabled ? 'Pause delivery' : 'Enable delivery'}
          </button>
        )}
      </div>
      <p>
        Publish a school notice for all or a selected audience. Scheduled checks also process deadlines, fees
        and parent reports. Bus alerts follow active trips.
      </p>
      <p>
        {data.automatized
          ? 'Daily scheduler credentials configured.'
          : 'Daily scheduler credentials are missing. Run checks here until they are configured.'}{' '}
        {data.demo
          ? 'Delivery is simulated for this sample school.'
          : 'Email uses Resend. Browser notifications require Web Push keys and permission.'}
      </p>
      <div className="dispatch-actions">
        <a href="#notices" className="secondary">
          Notice board
        </a>
        <button className="primary" disabled={busy} onClick={() => run('run')}>
          Run scheduled checks
        </button>
      </div>
      <h3>School outbox · last 24 hours</h3>
      {data.outbox?.length ? (
        data.outbox.map((r) => (
          <div className="dispatch-line" key={r.mailStatus + r.pushStatus}>
            {r.total} {r.total === 1 ? 'message' : 'messages'} · Email {deliveryLabel(r.mailStatus)} · Push{' '}
            {deliveryLabel(r.pushStatus)}
          </div>
        ))
      ) : (
        <p>No email or push requests.</p>
      )}
      {confirm && (
        <Modal title={data.enabled ? 'Pause email and push?' : 'Enable email and push?'} close={close}>
          <SubmitForm
            close={close}
            submit={data.enabled ? 'Pause delivery' : 'Enable delivery'}
            onSave={async () => {
              await write(
                'dispatch',
                { action: 'school', previous: data.enabled, enabled: !data.enabled },
                'POST',
                'Delivery settings saved',
              )
              close()
            }}
          >
            <p>
              {data.enabled
                ? 'Future alerts will stay in Classwell. Already submitted messages cannot be recalled.'
                : 'Configured providers can send real notifications to users who opt in. Check the school’s privacy policy and provider costs before enabling.'}
            </p>
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}
export function Dispatch({ school, write }: Actions) {
  const data = school.dispatch!
  const [settings, show] = useState(false)
  const [detail, open] = useState<DispatchItem>()
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const [topic, filter] = useState('')
  const [respond, setRespond] = useState<number>()
  const p = data.preferences
  const entries = data.items.filter((r) => !topic || r.topic === topic)
  const unread = data.items.filter((r) => !r.seen && r.inApp).length
  async function run(action: string) {
    if (busy) return
    lock(true)
    report('')
    try {
      await write(
        'dispatch',
        { action },
        'POST',
        action === 'run'
          ? 'Scheduled checks complete'
          : action === 'test'
            ? 'Test requested'
            : 'Inbox marked as read',
      )
    } catch (e) {
      report((e as Error).message)
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Notification center</h1>
          <p className="date">Your reminders and delivery preferences</p>
        </div>
        <button className="primary" onClick={() => show(true)}>
          <Settings2 />
          Preferences
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {data.backup?.map((item) => (
        <section className="panel dispatch-block" key={item.alertId}>
          <h2>Unanswered transport SOS #{item.alertId}</h2>
          <p>
            Escalated {new Date(item.escalated).toLocaleString()}. Contact the school office immediately. Call
            local emergency services for immediate help.
          </p>
          <button className="secondary" onClick={() => setRespond(item.alertId)}>
            Acknowledge SOS
          </button>
        </section>
      ))}
      {respond && (
        <Modal title="Acknowledge SOS" close={() => setRespond(undefined)}>
          <SubmitForm
            submit="Confirm response"
            close={() => setRespond(undefined)}
            onSave={async () => {
              await write('dispatch', { action: 'respondSOS', alertId: respond }, 'POST', 'Response recorded')
              setRespond(undefined)
            }}
          >
            <p>
              Confirm that you contacted the school office and someone is responding to SOS #{respond}. This
              marks the alert as acknowledged for the driver.
            </p>
          </SubmitForm>
        </Modal>
      )}
      <div className="dispatch-grid">
        <div>
          <section className="panel dispatch-block">
            <div className="dispatch-head">
              <h2>
                <Bell size={18} /> Inbox
              </h2>
              <select
                aria-label="Filter notifications"
                value={topic}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">All topics</option>
                {topics.map(
                  (t) =>
                    p[t] !== undefined && (
                      <option key={t} value={t}>
                        {labels[t]}
                      </option>
                    ),
                )}
                <option value="test">Test messages</option>
              </select>
            </div>
            {unread > 0 && (
              <button className="text-btn" disabled={busy} onClick={() => run('seen')}>
                Mark all as read ({unread})
              </button>
            )}
            {entries.length ? (
              entries.map((item) => (
                <button key={item.id} className="dispatch-entry" onClick={() => open(item)}>
                  <span>
                    {!item.seen && item.inApp && <i aria-label="Unread" />}
                    <b>{item.subject}</b>
                    <small>{item.detail}</small>
                    <small>
                      {new Date(item.created).toLocaleString()} · Email {deliveryLabel(item.mailStatus)} ·
                      Push {deliveryLabel(item.pushStatus)}
                    </small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              ))
            ) : (
              <Empty
                title="No notifications here"
                hint="Updates will appear when your selected topics are checked."
              />
            )}
          </section>
          {data.periods && <Periods rows={data.periods} />}
        </div>
        <div>
          <section className="panel dispatch-block">
            <h2>
              <Mail size={18} /> My channels
            </h2>
            <p>
              In-app bell · {p.inApp ? 'On' : 'Off'}
              <br />
              Email · {p.email ? deliveryLabel(data.email) : 'Off'}
              <br />
              Browser push ·{' '}
              {p.push
                ? data.push === 'Live' && !data.device
                  ? 'Reconnect browser'
                  : deliveryLabel(data.push)
                : 'Off'}
            </p>
            {data.demo && (
              <p>Email and browser push are simulated here. Select a message to see its preview.</p>
            )}
            {p.push || p.email ? (
              <button className="secondary" disabled={busy} onClick={() => run('test')}>
                {data.demo ? 'Simulate test' : 'Send test'}
              </button>
            ) : (
              <small>Enable email or browser push in Preferences to test delivery.</small>
            )}
            {school.user.role === 'parent' && (
              <a href="#alerts" className="text-btn">
                Manage absence SMS
              </a>
            )}
          </section>
          {p.homework && (
            <section className="panel dispatch-block">
              <h2>
                <Clock size={18} /> Upcoming deadlines
              </h2>
              {data.deadlines.length ? (
                data.deadlines.map((r) => (
                  <div className="dispatch-line" key={r.workId + '-' + r.studentId + '-' + r.dueDate}>
                    {r.detail}
                  </div>
                ))
              ) : (
                <p>No outstanding work in your reminder window.</p>
              )}
              <a className="text-btn" href={school.user.role === 'parent' ? '#diary' : '#homework'}>
                Open schoolwork
              </a>
            </section>
          )}
          {data.outbox && <Administration data={data} write={write} run={run} busy={busy} />}
        </div>
      </div>
      {settings && <Preferences data={data} write={write} close={() => show(false)} />}
      {detail && (
        <Receipt entry={detail} parent={school.user.role === 'parent'} close={() => open(undefined)} />
      )}
    </>
  )
}
