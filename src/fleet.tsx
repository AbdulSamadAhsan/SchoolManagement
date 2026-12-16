import { useEffect, useState } from 'react'
import {
  AlarmClock,
  BusFront,
  ClipboardCheck,
  Clock3,
  History,
  MapPinned,
  Phone,
  Plus,
  Radio,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { displayAmount, displayDate, parseAmount } from './billing'
import { SubmitForm } from './forms'
import { accessible, deliveryLabel, serverTime, type Actions, type Write } from './model'
import { timeLabel } from './transport-data'
import { Empty, Modal } from './ui'
import './fleet.css'

type Leg = 'pickup' | 'dropoff'
type Mark = {
  day: string
  leg: Leg
  studentId: string
  stopId: string | null
  place: string
  moved: boolean
  locked: boolean
  status: 'cancelled' | 'no-show' | 'confirmed'
  created: string
}
type Visit = { id: string; name: string; time: string; eta: number | null; asOf?: number; done?: boolean }
type Plan = { trafficAt?: number; visits: Visit[]; pinned: boolean; saved?: number }
type Rider = { studentId: string; stopId: string; name: string }
type TripRoute = {
  id: string
  name: string
  vehicleId: string | null
  vehicle: string | null
  riders: Rider[]
  marks: Mark[]
  plans: Record<Leg, Plan>
  updated?: number
  expires: number
  signal: string
  liveLeg?: Leg
  tripExpires: number
  shiftLeg?: Leg
  runs: {
    day: string
    leg: Leg
    vehicle?: string
    closed?: string
    confirmed?: number
    cancelled?: number
    missing?: number
  }[]
  sessions?: {
    tripId: string
    leg: Leg | null
    started: number
    lastFix: number
    arrivals: number
    pickups: number
    dropoffs: number
  }[]
}
type Log = {
  id: number
  day: string
  kind: string
  km: number
  costMinor: number
  litres: number
  note: string
  nextKm?: number
  nextDay?: string
}
type Vehicle = {
  id: string
  name: string
  plate: string
  driver: string
  licence: string
  insurance: string
  revision: number
  km: number
  logs: Log[]
  reminders: string[]
}
type SOS = {
  id: number
  routeId: string
  routeName: string
  created: string
  note: string
  acknowledged: string | null
  escalated?: string
  resolved?: string
  summary?: string
  respondedBy?: string
  closedBy?: string
  backupId?: string
  backupDue?: number
  mailStatus?: string
  pushStatus?: string
}
type Snapshot = {
  traffic?: boolean
  today: string
  routes: TripRoute[]
  vehicles?: Vehicle[]
  phone?: string
  sos?: SOS[]
  backup?: {
    userId: string | null
    minutes: number
    revision: number
    choices: { name: string; role: string; id: string }[]
  }
  alerts: { key: string; label: string; detail: string }[]
}
export interface FleetState {
  fleet?: Snapshot
}
const titles: Record<Leg, string> = { pickup: 'Pickup', dropoff: 'Drop-off' }
const timestamp = (v: string | number) =>
  new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const clock = (v: number) => new Date(v).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const when = (v: string) => (v ? displayDate(v) : 'Not set')

function preferred() {
  try {
    return sessionStorage.getItem('classwell-bus-route') || ''
  } catch {
    return ''
  }
}
function remember(id: string) {
  try {
    sessionStorage.setItem('classwell-bus-route', id)
  } catch {
    /* Route selector remains available. */
  }
}

function Escalation({ item }: { item: SOS }) {
  if (item.escalated)
    return (
      <small>
        Escalated {timestamp(item.escalated)}
        {item.backupId && (
          <>
            {' '}
            · Backup {item.backupId} · In app · Email {deliveryLabel(item.mailStatus || 'Off')} · Push{' '}
            {deliveryLabel(item.pushStatus || 'Off')}
          </>
        )}
      </small>
    )
  if (item.backupDue)
    return (
      <small>Backup check due {timestamp(item.backupDue)}. Call directly for immediate assistance.</small>
    )
  return null
}

function Safety({
  fleet,
  route,
  admin,
  write,
}: {
  fleet: Snapshot
  route?: TripRoute
  admin: boolean
  write: Write
}) {
  const [dialog, open] = useState<'phone' | 'sos' | 'backup' | SOS>()
  const backup = fleet.backup
  const selected = backup?.choices.find((c) => c.id === backup.userId)
  const close = () => open(undefined)
  const active = fleet.sos?.filter((a) => !a.acknowledged && (admin || a.routeId === route?.id)) || []
  const contact = fleet.phone && (
    <a className="secondary" href={'tel:' + fleet.phone}>
      <Phone />
      Call school · {fleet.phone}
    </a>
  )
  return (
    <div className="fleet-safety">
      {active.map((a) => (
        <div key={a.id} className="fleet-warning fleet-row" role="alert">
          <ShieldAlert size={20} />
          <div className="fleet-grow">
            <b>SOS · {a.routeName}</b>
            <small>{timestamp(a.created)} · Awaiting school acknowledgement</small>
            <Escalation item={a} />
            {a.note && <p>{a.note}</p>}
          </div>
          {admin && (
            <button className="secondary" onClick={() => open(a)}>
              Acknowledge
            </button>
          )}
        </div>
      ))}
      {admin &&
        fleet.sos
          ?.filter((a) => a.acknowledged && !a.resolved)
          .map((a) => (
            <div className="panel fleet-row fleet-bar" key={a.id}>
              <div className="fleet-grow">
                <b>
                  SOS #{a.id} · {a.routeName}
                </b>
                <small>
                  Acknowledged {timestamp(a.acknowledged!)} by {a.respondedBy}
                </small>
                <Escalation item={a} />
                {a.note && <p>{a.note}</p>}
              </div>
              <button className="secondary" onClick={() => open(a)}>
                Resolve SOS
              </button>
            </div>
          ))}
      <div className="fleet-row">
        {backup && (
          <>
            <button className="secondary" onClick={() => open('backup')}>
              <ShieldAlert />
              SOS escalation
            </button>
            <small>
              {selected
                ? selected.name + ' · ' + backup.minutes + ' min'
                : backup.userId
                  ? 'Backup unavailable. Choose an active account.'
                  : 'Backup off'}
            </small>
          </>
        )}
        {admin ? (
          <button className="secondary" onClick={() => open('phone')}>
            <Phone />
            {fleet.phone ? 'Edit SOS number' : 'Set school SOS number'}
          </button>
        ) : (
          route && (
            <>
              <button className="primary destructive" disabled={!!active.length} onClick={() => open('sos')}>
                <ShieldAlert />
                {active.length ? 'SOS pending' : 'SOS'}
              </button>
              {contact || (
                <small>School phone not set. Call local emergency services for immediate help.</small>
              )}
            </>
          )
        )}
      </div>
      {dialog === 'backup' && backup ? (
        <Modal title="SOS escalation" close={close}>
          <SubmitForm
            close={close}
            submit="Save escalation"
            onSave={async (f) => {
              await write(
                'fleet',
                {
                  action: 'backup',
                  userId: f.get('userId') || null,
                  minutes: Number(f.get('minutes')),
                  revision: backup.revision,
                },
                'POST',
                'SOS escalation updated',
              )
              close()
            }}
          >
            <label>
              Backup staff member
              <select name="userId" defaultValue={selected?.id || ''}>
                <option value="">Off</option>
                {backup.choices.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name} · {c.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Wait for acknowledgement
              <select name="minutes" defaultValue={backup.minutes}>
                {[1, 2, 3, 5, 10, 15].map((n) => (
                  <option value={n} key={n}>
                    {n} minute{n !== 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Unanswered alerts go to the backup on the next check after this delay. Teachers see a request to
              call the office, with no rider details. Coordinators receive the alert in Fleet.
            </p>
            <small>
              Teachers and full admins can opt in to email and push in Notification center. Sample schools
              simulate delivery. Configure a frequent SOS job for checks when no one is online. For
              emergencies, call directly.
            </small>
          </SubmitForm>
        </Modal>
      ) : dialog === 'phone' ? (
        <Modal title="School SOS number" close={close}>
          <SubmitForm
            close={close}
            submit="Save number"
            onSave={async (f) => {
              await write(
                'fleet',
                { action: 'contact', phone: f.get('phone') },
                'POST',
                'School number saved',
              )
              close()
            }}
          >
            <p>Assigned transporters can call this number directly from the SOS panel.</p>
            <label>
              School phone
              <input type="tel" name="phone" required maxLength={32} defaultValue={fleet.phone} />
            </label>
          </SubmitForm>
        </Modal>
      ) : dialog === 'sos' && route ? (
        <Modal title={'SOS · ' + route.name} close={close}>
          <SubmitForm
            close={close}
            submit="Send SOS to school"
            danger
            onSave={async (f) => {
              await write(
                'fleet',
                { action: 'sos', routeId: route.id, note: f.get('note') },
                'POST',
                'SOS posted in Classwell',
              )
              close()
            }}
          >
            <p>
              For immediate danger, call local emergency services. This alert appears in Classwell and can
              escalate to designated staff. It does not call anyone or send your location.
            </p>
            {contact}
            <label>
              Details or location (optional)
              <input name="note" maxLength={250} />
            </label>
          </SubmitForm>
        </Modal>
      ) : typeof dialog === 'object' && dialog.acknowledged ? (
        <Modal title="Resolve SOS" close={close}>
          <SubmitForm
            close={close}
            submit="Mark resolved"
            onSave={async (f) => {
              await write(
                'fleet',
                { action: 'resolve', alertId: dialog.id, summary: f.get('summary') },
                'POST',
                'SOS resolved',
              )
              close()
            }}
          >
            <p>
              {dialog.routeName} · {timestamp(dialog.created)}
            </p>
            <label>
              Resolution for the office
              <textarea name="summary" required maxLength={400} />
            </label>
            <small>The driver will see the resolution time only.</small>
          </SubmitForm>
        </Modal>
      ) : (
        typeof dialog === 'object' && (
          <Modal title="Acknowledge SOS" close={close}>
            <SubmitForm
              close={close}
              submit="Acknowledge SOS"
              onSave={async () => {
                await write(
                  'fleet',
                  { action: 'acknowledge', alertId: dialog.id },
                  'POST',
                  'SOS acknowledged',
                )
                close()
              }}
            >
              <p>
                Confirm the school is responding to the request from {dialog.routeName}. The transporter will
                see your acknowledgement in trip history.
              </p>
            </SubmitForm>
          </Modal>
        )
      )}
    </div>
  )
}

function arrival(stop: Visit, route: TripRoute, live: boolean) {
  if (!live || stop.eta === null || !route.updated || (stop.asOf && serverTime() >= stop.asOf + 75000))
    return stop.time ? 'Scheduled ' + timeLabel(stop.time) : 'Time unavailable'
  return (
    'Est. ' +
    clock((stop.asOf || route.updated) + stop.eta * 60000) +
    (stop.time ? ' · Scheduled ' + timeLabel(stop.time) : '')
  )
}
type Decision = {
  action: 'cancel' | 'restore' | 'confirm' | 'no-show' | 'close'
  rider?: Rider
  label: string
}
type TripProps = {
  fleet: Snapshot
  route: TripRoute
  parent: boolean
  write: Write
  tracking?: string | null
  tripLeg?: Leg | null
}
function Trips({ fleet, route, parent, write, tracking, tripLeg }: TripProps) {
  const [chosen, choose] = useState<Leg>()
  const [selected, select] = useState('')
  const [decision, setDecision] = useState<Decision & { leg: Leg }>()
  const [now, setNow] = useState(serverTime)
  const currentLeg = tracking === undefined ? (now < route.tripExpires ? route.liveLeg : undefined) : tripLeg
  const fixedLeg = parent ? undefined : currentLeg || route.shiftLeg
  const leg = decision?.leg || fixedLeg || chosen || currentLeg || 'pickup'
  const open = (value?: Decision) => setDecision(value && { ...value, leg })
  useEffect(() => {
    const timer = setInterval(() => setNow(serverTime()), 5000)
    return () => clearInterval(timer)
  }, [])
  const day = selected || fleet.today
  const today = day === fleet.today
  const plan = route.plans[leg]
  const closed = route.runs.find((r) => r.leg === leg && r.day === day)
  const marks = new Map(
    route.marks.filter((m) => m.leg === leg && m.day === day).map((m) => [m.studentId, m]),
  )
  const pending = route.riders.length - marks.size
  const live = today && tracking !== null && now < route.expires && (!route.liveLeg || route.liveLeg === leg)
  const liveLabel = live
    ? 'GPS at ' + clock(route.updated!)
    : route.expires
      ? tracking === null
        ? 'No live trip'
        : now >= route.expires
          ? 'Location expired'
          : 'No live ' + titles[leg].toLowerCase()
      : route.signal
  const close = () => open(undefined)
  const current = { routeId: route.id, vehicleId: route.vehicleId, leg, day }
  const useDispatch = !!tracking && decision?.action === 'confirm'
  const count = (status: Mark['status']) =>
    closed?.[status === 'no-show' ? 'missing' : status] ??
    [...marks.values()].filter((m) => m.status === status && !m.locked).length
  const summary =
    count('confirmed') +
    ' confirmed · ' +
    count('no-show') +
    ' no-show · ' +
    count('cancelled') +
    ' cancelled'
  const noVehicle = !parent && !route.vehicleId
  return (
    <section className="fleet-trips">
      <div className="fleet-row fleet-between">
        <h2>
          <ClipboardCheck size={19} />
          {parent ? 'My rides' : 'Daily rider list'}
        </h2>
        <div className="fleet-row">
          {parent && tracking === undefined ? (
            <label>
              Trip date{' '}
              <input
                aria-label="Trip date"
                type="date"
                min={fleet.today}
                value={day}
                onChange={(e) => select(e.target.value)}
              />
            </label>
          ) : (
            <small>{displayDate(day)} · UTC</small>
          )}
          <div className="fleet-switch">
            {(['pickup', 'dropoff'] as const)
              .filter((l) => !fixedLeg || l === fixedLeg)
              .map((l) => (
                <button key={l} aria-pressed={leg === l} onClick={() => choose(l)}>
                  {titles[l]}
                </button>
              ))}
          </div>
        </div>
      </div>
      {!parent && (
        <div className="fleet-summary">
          <div className="fleet-row fleet-between">
            <b>{closed ? 'Trip closed' : pending + ' unaccounted for'}</b>
            <small>{summary}</small>
          </div>
          <progress aria-label="Riders accounted for" max={route.riders.length || 1} value={marks.size} />
          {noVehicle && <p>Assign a vehicle in Transport to start recording rides.</p>}
        </div>
      )}
      {today && (
        <div className="fleet-guidance">
          <p>
            <Clock3 size={16} /> {liveLabel}
            {live
              ? plan.trafficAt
                ? now < plan.trafficAt + 75000
                  ? ' · Road traffic at ' + clock(plan.trafficAt) + ' · 2 minutes per stop · Google Maps'
                  : ' · Traffic estimate expired. Showing scheduled times.'
                : ' · Straight-line estimate at 25 km/h' +
                  (plan.pinned ? ', with 2 minutes per stop.' : ', direct to pinned stops.')
              : ' · Showing the school timetable.'}
          </p>
          {!parent && (
            <p>
              <MapPinned size={16} />
              {!plan.pinned
                ? 'Timetable order. Set all arrival zones in Bus tracking to optimize automatically.'
                : plan.saved
                  ? 'Optimized stop order · ' + plan.saved + ' km shorter by straight-line distance.'
                  : 'The planned order is as short as the nearest-stop suggestion.'}{' '}
              Follow approved roads and school times.
            </p>
          )}
        </div>
      )}
      {!route.riders.length && (
        <Empty title="No assigned riders" hint="Assign students to this route in Transport." />
      )}
      {plan.visits.map((stop, index) => {
        const riders = route.riders.filter((r) => r.stopId === stop.id)
        return (
          <div className="fleet-stop" key={stop.id}>
            <div className="fleet-row fleet-between">
              <h3>
                {!parent && <span className="round-icon tone mint">{index + 1}</span>}
                {stop.name}
              </h3>
              <small>{arrival(stop, route, live)}</small>
            </div>
            {!riders.length && <small>No assigned riders at this stop</small>}
            {riders.map((rider) => {
              const mark = marks.get(rider.studentId)
              const undo = !mark?.locked && mark?.status === (parent ? 'cancelled' : 'no-show')
              return (
                <div className="fleet-rider fleet-row" key={rider.studentId}>
                  <div className="fleet-grow">
                    <b>{rider.name}</b>
                    <small>{rider.studentId}</small>
                    {mark?.moved && <small>Recorded at {mark.place}</small>}
                    {mark?.locked && !closed && <small>Locked in trip history</small>}
                  </div>
                  {mark ? (
                    <span
                      className={'fleet-status tone ' + (mark.status === 'confirmed' ? 'mint' : 'yellow')}
                    >
                      {mark.status}
                    </span>
                  ) : (
                    closed && <small>Closed</small>
                  )}
                  {!closed &&
                    !noVehicle &&
                    (undo ? (
                      <button
                        className="secondary"
                        onClick={() =>
                          open({ rider, action: 'restore', label: parent ? 'Restore ride' : 'Undo no-show' })
                        }
                      >
                        {parent ? 'Restore ride' : 'Undo no-show'}
                      </button>
                    ) : (
                      !mark &&
                      (parent ? (
                        <button
                          className="secondary"
                          onClick={() => open({ rider, action: 'cancel', label: 'Cancel ride' })}
                        >
                          Cancel ride
                        </button>
                      ) : (
                        <div className="fleet-row">
                          <button
                            className="secondary"
                            onClick={() => open({ rider, action: 'no-show', label: 'Mark no-show' })}
                          >
                            No-show
                          </button>
                          <button
                            className="primary"
                            onClick={() =>
                              open({ rider, action: 'confirm', label: 'Record ' + titles[leg].toLowerCase() })
                            }
                          >
                            Record {titles[leg].toLowerCase()}
                          </button>
                        </div>
                      ))
                    ))}
                </div>
              )
            })}
          </div>
        )
      })}
      {parent && <small>Changes apply to this date and direction only. Trip dates follow UTC.</small>}
      {!parent && !!route.riders.length && !closed && (
        <div className="fleet-row fleet-between fleet-footer">
          <small>
            {pending ? 'Account for every rider before closing.' : 'Review the counts before closing.'} GPS
            sharing is managed separately.
          </small>
          <button
            className="primary"
            disabled={!!pending || noVehicle}
            onClick={() => open({ action: 'close', label: 'Close trip' })}
          >
            Close trip
          </button>
        </div>
      )}
      {decision && (
        <Modal title={decision.label} close={close}>
          <SubmitForm
            close={close}
            submit={decision.label}
            danger={['cancel', 'no-show'].includes(decision.action)}
            onSave={async () => {
              const rider = decision.rider
              const payload = { ...current, studentId: rider?.studentId, stopId: rider?.stopId }
              if (useDispatch)
                await write(
                  'dispatch',
                  { ...payload, action: 'trip', tripId: tracking, event: leg },
                  'POST',
                  'Trip update recorded',
                )
              else
                await write(
                  'fleet',
                  { ...payload, action: decision.action },
                  'POST',
                  decision.action === 'close' ? 'Trip closed' : 'Ride updated',
                )
              close()
            }}
          >
            <p>
              {route.name} · {displayDate(day)} · {titles[leg]}
            </p>
            {decision.rider && (
              <b>
                {decision.rider.name} · {plan.visits.find((s) => s.id === decision.rider?.stopId)?.name}
              </b>
            )}
            {decision.action === 'close' && <p>{summary}. Closing locks these records.</p>}
            {parent ? (
              <p>Only this ride changes. The transporter can see the updated list.</p>
            ) : (
              <>
                <p>
                  {useDispatch
                    ? 'This may notify linked parents immediately.'
                    : 'The update will appear in Classwell.'}
                </p>
                <label className="fleet-check">
                  <input type="checkbox" required />
                  I’m safely parked and have verified this update.
                </label>
              </>
            )}
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}

export function OnBoard({
  actions,
  routeId,
  tripId,
  tripLeg,
  latest,
}: {
  actions: Actions
  routeId: string
  tripId: string | null
  tripLeg?: Leg | null
  latest?: Snapshot
}) {
  const { school, write } = actions
  const fleet = school.fleet && (latest || school.fleet)
  const route = fleet?.routes.find((r) => r.id === routeId)
  if (!route || !fleet) return null
  return (
    <div className="fleet-view fleet-embedded">
      {school.user.role === 'transporter' && (
        <Safety fleet={fleet} route={route} admin={false} write={write} />
      )}
      <Trips
        key={route.id + ':' + (tripId || '') + ':' + fleet.today}
        fleet={fleet}
        route={route}
        parent={school.user.role === 'parent'}
        write={write}
        tracking={tripId}
        tripLeg={tripLeg}
      />
    </div>
  )
}

function Upkeep({ vehicle, today, write }: { vehicle: Vehicle; today: string; write: Write }) {
  const [dialog, open] = useState<'log' | 'documents'>()
  const [kind, choose] = useState('Fuel')
  const close = () => open(undefined)
  const service = ['Inspection', 'Service'].includes(kind)
  const logs = vehicle.logs
  const fuel = logs.filter((l) => l.kind === 'Fuel')
  const expense = fuel.reduce((sum, l) => sum + l.costMinor, 0)
  const distance = vehicle.km - (logs.at(-1)?.km || 0)
  const litres = fuel.reduce((sum, l) => sum + l.litres, 0)
  return (
    <section>
      <div className="fleet-row fleet-between">
        <h2>
          <Wrench size={20} />
          Vehicle log
        </h2>
        <button className="primary" onClick={() => open('log')}>
          <Plus />
          Add entry
        </button>
      </div>
      <div className="fleet-metrics">
        {[
          ['Odometer', vehicle.km.toLocaleString() + ' km'],
          ['Distance logged', distance.toLocaleString() + ' km'],
          ['Fuel purchased', litres.toLocaleString() + ' L'],
          ['Fuel expenses', displayAmount(expense)],
          [
            'Upkeep costs',
            displayAmount(logs.filter((l) => l.kind !== 'Fuel').reduce((sum, l) => sum + l.costMinor, 0)),
          ],
        ].map(([key, value]) => (
          <div key={key}>
            <small>{key}</small>
            <b>{value}</b>
          </div>
        ))}
      </div>
      {vehicle.reminders.map((text) => (
        <p key={text} className="fleet-row fleet-warning">
          <AlarmClock size={18} />
          {text}
        </p>
      ))}
      <div className="fleet-row fleet-between">
        <div>
          <h3>Expiry reminders</h3>
          <small>Insurance · {when(vehicle.insurance)}</small>
          <small>
            Driver licence · {vehicle.driver || 'No driver assigned'} · {when(vehicle.licence)}
          </small>
          <small>Reminders appear within 30 days or 500 km of the due date or reading.</small>
        </div>
        <button className="secondary" onClick={() => open('documents')}>
          Edit expiry dates
        </button>
      </div>
      {!logs.length ? (
        <Empty
          title="No entries yet"
          hint="Start by adding a fuel purchase, odometer reading, inspection or service."
        />
      ) : (
        <div className="fleet-log">
          {logs.map((log) => (
            <div key={log.id} className="fleet-row">
              <div className="fleet-grow">
                <b>
                  {log.kind} · {displayDate(log.day)}
                </b>
                <small>
                  {log.km.toLocaleString()} km {log.litres > 0 && ' · ' + log.litres + ' L'}
                </small>
                {log.note && <p>{log.note}</p>}
                {!!(log.nextDay || log.nextKm) && (
                  <small>
                    Next due ·{' '}
                    {[log.nextDay && when(log.nextDay), log.nextKm && log.nextKm.toLocaleString() + ' km']
                      .filter(Boolean)
                      .join(' or ')}
                  </small>
                )}
              </div>
              {log.kind !== 'Mileage' && <b>{displayAmount(log.costMinor)}</b>}
            </div>
          ))}
        </div>
      )}
      {dialog === 'documents' && (
        <Modal title="Edit expiry dates" close={close}>
          <SubmitForm
            close={close}
            submit="Save dates"
            onSave={async (f) => {
              await write(
                'fleet',
                {
                  action: 'documents',
                  vehicleId: vehicle.id,
                  revision: vehicle.revision,
                  driver: vehicle.driver,
                  insurance: f.get('insurance'),
                  licence: f.get('licence') || '',
                },
                'POST',
                'Expiry dates saved',
              )
              close()
            }}
          >
            <p>
              {vehicle.name} · {vehicle.plate}
            </p>
            <label>
              Insurance expires
              <input type="date" name="insurance" defaultValue={vehicle.insurance || ''} />
            </label>
            {vehicle.driver ? (
              <label>
                Driver licence expires · {vehicle.driver}
                <input type="date" name="licence" defaultValue={vehicle.licence || ''} />
              </label>
            ) : (
              <small>Assign a driver in Transport to record licence expiry.</small>
            )}
          </SubmitForm>
        </Modal>
      )}
      {dialog === 'log' && (
        <Modal title="New vehicle entry" close={close}>
          <SubmitForm
            close={close}
            submit="Save entry"
            onSave={async (f) => {
              await write(
                'fleet',
                {
                  action: 'log',
                  vehicleId: vehicle.id,
                  day: f.get('day'),
                  kind,
                  note: f.get('note'),
                  km: Number(f.get('km')),
                  litres: Number(f.get('litres')),
                  costMinor: f.get('cost') ? parseAmount(f.get('cost')) : 0,
                  nextDay: f.get('nextDay'),
                  nextKm: f.get('nextKm') ? Number(f.get('nextKm')) : null,
                },
                'POST',
                'Vehicle entry saved',
              )
              close()
            }}
          >
            <p>
              {vehicle.name} · {vehicle.plate} · Current reading {vehicle.km.toLocaleString()} km
            </p>
            <label>
              Entry type
              <select value={kind} onChange={(e) => choose(e.target.value)}>
                {['Fuel', 'Mileage', 'Service', 'Inspection', 'Repair'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input type="date" name="day" max={today} defaultValue={today} required />
            </label>
            <label>
              Odometer (km)
              <input name="km" type="number" min="0" max="9999999" required />
            </label>
            {kind === 'Fuel' && (
              <label>
                Fuel (litres)
                <input name="litres" type="number" step=".01" min=".01" max="2000" required />
              </label>
            )}
            {kind !== 'Mileage' && (
              <label>
                Cost (school currency)
                <input
                  name="cost"
                  type="number"
                  step=".01"
                  min={kind === 'Fuel' ? '.01' : '0'}
                  max="999999999.99"
                  required
                />
              </label>
            )}
            <label>
              Details
              <input maxLength={400} name="note" required={service || kind === 'Repair'} />
            </label>
            {service && (
              <>
                <label>
                  Next due date (optional)
                  <input type="date" name="nextDay" />
                </label>
                <label>
                  Next due at (km, optional)
                  <input type="number" name="nextKm" min="1" max="9999999" />
                </label>
              </>
            )}
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}

function TripHistory({ route, fleet, parent }: { route: TripRoute; fleet: Snapshot; parent: boolean }) {
  const [day, filter] = useState('')
  const marks = route.marks.filter((m) => !day || day === m.day)
  const runs = route.runs.filter((r) => !day || r.day === day)
  const sessions = route.sessions?.filter(
    (s) => !day || new Date(s.started).toISOString().slice(0, 10) === day,
  )
  const alarms = fleet.sos?.filter((a) => a.routeId === route.id && (!day || a.created.slice(0, 10) === day))
  return (
    <section>
      <div className="fleet-row fleet-between">
        <div>
          <h2>
            <History size={19} />
            Trip history
          </h2>
          <small>Last 90 days and upcoming cancellations · Dates in UTC</small>
        </div>
        <label>
          Filter by date <input type="date" value={day} onChange={(e) => filter(e.target.value)} />
        </label>
      </div>
      {!!alarms?.length && (
        <div className="fleet-log">
          <h3>SOS alerts</h3>
          {alarms.map((a) => (
            <div key={a.id}>
              <b>
                {timestamp(a.created)} ·{' '}
                {a.acknowledged ? 'Acknowledged ' + timestamp(a.acknowledged) : 'Awaiting acknowledgement'}
              </b>
              <p>{a.note}</p>
              <Escalation item={a} />
              {a.resolved && (
                <small>
                  Resolved {timestamp(a.resolved)}
                  {a.closedBy && ' · ' + a.closedBy}
                  {a.summary && ' · ' + a.summary}
                </small>
              )}
            </div>
          ))}
        </div>
      )}
      {!parent && !!runs.length && (
        <div className="fleet-log">
          <h3>Closed trips</h3>
          {runs.map((r) => (
            <div key={r.day + r.leg}>
              <b>
                {displayDate(r.day)} · {titles[r.leg]} · {r.vehicle}
              </b>
              <small>
                {r.confirmed} confirmed · {r.cancelled} cancelled · {r.missing} no-show
              </small>
            </div>
          ))}
        </div>
      )}
      {!!sessions?.length && (
        <div className="fleet-log">
          <h3>GPS sessions</h3>
          {sessions.map((s) => (
            <div key={s.tripId}>
              <b>
                {timestamp(s.started)} · {s.leg ? titles[s.leg] + ' · ' : ''}
                {s.tripId}
              </b>
              <small>
                Last signal {timestamp(s.lastFix)} · {s.arrivals} arrivals · {s.pickups} pickups ·{' '}
                {s.dropoffs} drop-offs
              </small>
            </div>
          ))}
        </div>
      )}
      {!!marks.length && (
        <div className="fleet-log">
          <h3>Rider updates</h3>
          {marks.map((m) => (
            <div key={m.day + m.leg + m.studentId} className="fleet-row fleet-between">
              <div>
                <b>
                  {route.riders.find((r) => r.studentId === m.studentId)?.name} · {titles[m.leg]}
                </b>
                <small>
                  {displayDate(m.day)} · {m.place} · Recorded {timestamp(m.created)}
                </small>
              </div>
              <span className="fleet-status tone mint">{m.status}</span>
            </div>
          ))}
        </div>
      )}
      {!marks.length && !sessions?.length && !alarms?.length && (parent || !runs.length) && (
        <Empty title="No trips to display" hint="Rider updates and cancellations will appear here." />
      )}
    </section>
  )
}

// Answers use only the selected route's projection. No prompt, student name
// or GPS fix leaves this screen. Only an explicitly reviewed report is sent.
function answer(route: TripRoute, query: string, today: string) {
  const q = query.toLowerCase()
  const leg = /drop.?off|afternoon|home/.test(q)
    ? 'dropoff'
    : /pick.?up|morning/.test(q)
      ? 'pickup'
      : route.liveLeg || 'pickup'
  const visits = route.plans[leg].visits
  const marks = new Map(
    route.marks.filter((m) => m.day === today && m.leg === leg).map((m) => [m.studentId, m.status]),
  )
  const pending = route.riders.filter((r) => !marks.has(r.studentId))
  const live = serverTime() < route.expires && (!route.liveLeg || route.liveLeg === leg)
  const eta = (v: Visit) => v.name + ' · ' + arrival(v, route, live)
  const names = (riders: Rider[]) => riders.map((r) => r.name).join(', ') || 'None'
  const stop = visits.find((s) => q.includes(s.name.toLowerCase()))
  const child = route.riders.find(
    (r) => q.includes(r.name.toLowerCase()) || q.includes(r.studentId.toLowerCase()),
  )
  if (/emergency|sos|urgent/.test(q))
    return 'For immediate help, call local emergency services. Use SOS to alert the school in Classwell.'
  if (/delay|late|traffic|breakdown|draft|report|issue|problem/.test(q))
    return 'Review the details below and send the report only while safely parked.'
  if (child) {
    const at = visits.find((s) => s.id === child.stopId)
    return [child.name, marks.get(child.studentId) || 'Awaiting ' + titles[leg].toLowerCase(), at && eta(at)]
      .filter(Boolean)
      .join(' · ')
  }
  if (stop) return eta(stop) + ' · Expected riders: ' + names(pending.filter((r) => r.stopId === stop.id))
  if (/no.?show|cancel|skip|absent/.test(q))
    return (
      'Cancelled: ' +
      names(route.riders.filter((r) => marks.get(r.studentId) === 'cancelled')) +
      '. No-show: ' +
      names(route.riders.filter((r) => marks.get(r.studentId) === 'no-show')) +
      '.'
    )
  if (/next|eta|arrival|arrive/.test(q)) {
    const next = visits.find((s) => pending.some((r) => r.stopId === s.id))
    return next ? eta(next) : 'No remaining riders for this leg.'
  }
  if (/stop|schedule|time|order|pick.?up|drop.?off/.test(q))
    return visits.map(eta).join(' → ') || 'No stops are assigned.'
  if (/bus|vehicle|route|driver/.test(q))
    return route.name + ' · ' + (route.vehicle || 'No vehicle assigned') + ' · ' + visits.length + ' stops.'
  if (/rider|student|children|count|left|who|missing|unaccounted|pending|remain/.test(q))
    return (
      titles[leg] +
      ' · ' +
      pending.length +
      ' of ' +
      route.riders.length +
      ' riders unaccounted for. ' +
      names(pending)
    )
  return 'Ask about a stop, an assigned rider by full name or ID, remaining riders or the next arrival. You can also draft a delay report.'
}
function Assistant({ route, fleet, write }: { route: TripRoute; fleet: Snapshot; write: Write }) {
  const [question, set] = useState('')
  const [query, ask] = useState('')
  const [draft, compose] = useState('')
  const issue =
    /delay|late|traffic|breakdown|draft|report|issue|problem/i.test(query) &&
    !/emergency|sos|urgent/i.test(query)
  const close = () => compose('')
  function submit(value: string) {
    set(value)
    ask(value)
  }
  return (
    <section className="fleet-assistant">
      <h2>
        <Sparkles size={18} />
        Route assistant
      </h2>
      <small>Uses only {route.name} on this device. Ask while safely parked.</small>
      <div className="fleet-row">
        {['Next stop', 'Who is unaccounted for?', 'Any cancellations?', 'Draft a delay report'].map(
          (text) => (
            <button key={text} className="secondary" onClick={() => submit(text)}>
              {text}
            </button>
          ),
        )}
      </div>
      <form
        className="fleet-row"
        onSubmit={(e) => {
          e.preventDefault()
          submit(question.trim())
        }}
      >
        <input
          required
          className="fleet-grow"
          value={question}
          maxLength={400}
          onChange={(e) => set(e.target.value)}
          aria-label="Ask about this route"
          placeholder="Ask about this route…"
        />
        <button className="primary">Ask</button>
      </form>
      {query && (
        <div className="fleet-answer" role="status">
          <p>{answer(route, query, fleet.today)}</p>
          {issue && (
            <button
              className="text-btn"
              onClick={() => {
                const minutes = query.match(/\b\d{1,3}\s*(?:min|minute)s?\b/i)?.[0]
                const details = query.replace(
                  /^(draft|write|create|send|report)\s+(?:a\s+)?(?:delay\s+)?(?:report)?[: ]*/i,
                  '',
                )
                const message = minutes
                  ? 'Expected delay of ' + minutes + '. '
                  : /delay|traffic|late/i.test(query)
                    ? 'We are running behind schedule. '
                    : ''
                compose(route.name + ' · ' + message + details)
              }}
            >
              Review draft
            </button>
          )}
        </div>
      )}
      {draft && (
        <Modal title="Review route report" close={close}>
          <SubmitForm
            close={close}
            submit="Submit report"
            onSave={async (f) => {
              await write(
                'transportreports',
                {
                  routeId: route.id,
                  vehicleId: route.vehicleId,
                  category: f.get('category'),
                  details: f.get('details'),
                },
                'POST',
                'Report sent to the school',
              )
              submit('')
              close()
            }}
          >
            <p>
              {route.name} · {route.vehicle}
            </p>
            <label>
              Category
              <select
                name="category"
                defaultValue={
                  /breakdown|engine|vehicle/i.test(query)
                    ? 'Vehicle issue'
                    : /delay|traffic|late/i.test(query)
                      ? 'Delay'
                      : 'Route issue'
                }
              >
                <option>Delay</option>
                <option>Vehicle issue</option>
                <option>Route issue</option>
                <option>Other</option>
              </select>
            </label>
            <label>
              Details
              <textarea
                className="route-report-text"
                name="details"
                required
                rows={4}
                maxLength={1000}
                defaultValue={draft}
              />
            </label>
            <label className="fleet-check">
              <input type="checkbox" required />I am safely parked and have checked the report.
            </label>
          </SubmitForm>
        </Modal>
      )}
    </section>
  )
}

export function Fleet({ school, write, navigate }: Actions) {
  const { fleet, user } = school
  const [view, show] = useState<'rides' | 'vehicle' | 'history'>('rides')
  const [id, select] = useState(preferred)
  const [vehicleId, selectBus] = useState('')
  if (!fleet) return null
  const parent = user.role === 'parent',
    admin = user.role === 'admin'
  const route = fleet.routes.find((r) => r.id === id) || fleet.routes[0]
  const vehicle = fleet.vehicles?.find((v) => v.id === (vehicleId || route?.vehicleId)) || fleet.vehicles?.[0]
  const canManage = accessible(user, 'transport')
  const onBoard = view !== 'vehicle'
  return (
    <>
      <div className="page-head fleet-heading">
        <h1>{parent ? 'My bus trips' : 'Fleet & trips'}</h1>
        {school.extras?.shifts && (
          <button className="secondary" onClick={() => navigate('shifts')}>
            <ClipboardCheck />
            Shifts &amp; inspections
          </button>
        )}
        {route && accessible(user, 'tracking') && route.vehicleId && (
          <button
            className="secondary"
            onClick={() => {
              remember(route.id)
              navigate('tracking')
            }}
          >
            <Radio />
            Bus tracking
          </button>
        )}
      </div>
      <div className="fleet-view">
        {!parent && <Safety fleet={fleet} route={route} admin={admin} write={write} />}
        {!parent && fleet.vehicles?.some((v) => v.reminders.length > 0) && view !== 'vehicle' && (
          <div className="fleet-row">
            {fleet.vehicles
              .filter((v) => v.reminders.length > 0)
              .map((v) => (
                <button
                  className="fleet-warning fleet-row"
                  key={v.id}
                  onClick={() => {
                    selectBus(v.id)
                    show('vehicle')
                  }}
                >
                  <AlarmClock size={18} />
                  {v.name} · {v.reminders.length} due
                </button>
              ))}
          </div>
        )}
        <div className="panel fleet-panel">
          <div className="fleet-bar fleet-row fleet-between">
            <div className="fleet-switch">
              <button aria-pressed={view === 'rides'} onClick={() => show('rides')}>
                <ClipboardCheck size={16} />
                Trips
              </button>
              {!parent && (
                <button aria-pressed={view === 'vehicle'} onClick={() => show('vehicle')}>
                  <BusFront size={16} />
                  Vehicles
                </button>
              )}
              <button aria-pressed={view === 'history'} onClick={() => show('history')}>
                <History size={16} />
                History
              </button>
            </div>
            {onBoard && route ? (
              <select
                aria-label="Bus route"
                value={route.id}
                onChange={(e) => {
                  select(e.target.value)
                  selectBus('')
                  remember(e.target.value)
                }}
              >
                {fleet.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.vehicle || 'Unassigned'}
                  </option>
                ))}
              </select>
            ) : (
              !onBoard &&
              vehicle && (
                <select
                  aria-label="Fleet vehicle"
                  value={vehicle.id}
                  onChange={(e) => selectBus(e.target.value)}
                >
                  {fleet.vehicles?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.plate}
                    </option>
                  ))}
                </select>
              )
            )}
          </div>
          {onBoard && route ? (
            view === 'history' ? (
              <TripHistory key={route.id} route={route} fleet={fleet} parent={parent} />
            ) : (
              <>
                <Trips key={route.id} route={route} fleet={fleet} parent={parent} write={write} />
                {user.role === 'transporter' && (
                  <Assistant key={'assistant' + route.id} route={route} fleet={fleet} write={write} />
                )}
              </>
            )
          ) : !onBoard && vehicle ? (
            <Upkeep key={vehicle.id} vehicle={vehicle} today={fleet.today} write={write} />
          ) : (
            <Empty
              title={onBoard ? 'No routes assigned' : 'No vehicles assigned'}
              hint={
                parent
                  ? 'Ask the school office to assign your child a stop.'
                  : canManage
                    ? 'Assign vehicles, routes and riders in Transport.'
                    : 'Contact the school office to request an assignment.'
              }
            >
              {canManage && (
                <button className="secondary" onClick={() => navigate('transport')}>
                  Open Transport
                </button>
              )}
            </Empty>
          )}
        </div>
      </div>
    </>
  )
}
