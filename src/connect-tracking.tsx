import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BusFront, MapPin, RefreshCw, Radio, Square } from 'lucide-react'
import { request, serverTime, type Actions } from './model'
import { StopAlerts } from './dispatch-stop'
import { OnBoard, type FleetState } from './fleet'
import { schoolHeaders } from './school-code'
import { Empty, Modal } from './ui'

export interface Bus {
  id: string
  name: string
  vehicle: string
  vehicleId: string
}
interface Fix {
  id: string
  leg?: 'pickup' | 'dropoff' | null
  updatedAt: number
  expiresAt: number
  latitude: number
  longitude: number
  accuracy: number
}
interface Snapshot {
  route: Bus
  position: Fix | null
}
interface LocationUpdate {
  tracking?: Snapshot
  dispatch?: Pick<NonNullable<Actions['school']['dispatch']>, 'events'>
  fleet?: FleetState['fleet']
}
interface Share {
  lease: string
  timer?: number
  sent: boolean
}

const interval = 15000
function release(url: string, lease: string) {
  // Closing a tab may interrupt a normal request. A server-side timeout
  // independently expires access if this final request cannot be delivered.
  return fetch('/api/' + url, {
    method: 'PATCH',
    headers: { ...schoolHeaders, 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ action: 'stop', lease }),
  })
}
function LiveBus({
  bus,
  canShare,
  lock,
  actions,
}: {
  actions: Actions
  bus: Bus
  canShare: boolean
  lock: (active: boolean) => void
}) {
  const url = 'tracking/' + bus.id
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [events, setEvents] = useState<NonNullable<Actions['school']['dispatch']>['events']>()
  const [fleet, setFleet] = useState<FleetState['fleet']>()
  useEffect(() => setFleet(undefined), [actions.school.fleet])
  const [leg, setLeg] = useState('pickup')
  const [error, setError] = useState('')
  const [fetchError, setFetchError] = useState('')
  const [confirmed, prompt] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [now, clock] = useState(serverTime)
  const [busy, setBusy] = useState(false)
  const share = useRef<Share | null>(null)
  const version = useRef(0)
  const mounted = useRef(false)

  async function refresh() {
    const requestId = ++version.current
    setBusy(true)
    try {
      const result = await request<Snapshot>(url)
      if (requestId !== version.current || !mounted.current) return
      setFetchError('')
      setSnapshot(result)
      clock(serverTime())
    } catch (e) {
      if (requestId === version.current && mounted.current) {
        setSnapshot(undefined)
        setFetchError((e as Error).message)
      }
    } finally {
      if (requestId === version.current && mounted.current) setBusy(false)
    }
  }

  function stop(reason = '') {
    const active = share.current
    share.current = null
    if (!active) return
    clearTimeout(active.timer)
    lock(false)
    if (mounted.current) {
      setSharing(false)
      setSnapshot(undefined)
      setError(reason)
      version.current++
    }
    if (active.sent) {
      void release(url, active.lease)
        .then((response) => {
          if (!response.ok) throw new Error()
        })
        .catch(() => {
          if (mounted.current)
            setError('Device sharing stopped. The last location will expire within 75 seconds.')
        })
        .finally(() => {
          if (mounted.current) void refresh()
        })
    } else if (mounted.current) void refresh()
  }

  function capture(active: Share) {
    if (share.current !== active) return
    if (document.hidden) {
      stop('Sharing stopped when the page was hidden.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        if (share.current !== active) return
        const { latitude, longitude, accuracy } = position.coords
        const capturedAt = Math.round(serverTime() - (Date.now() - position.timestamp))
        const action = active.sent ? 'update' : 'start'
        active.sent = true
        try {
          const response = await request<LocationUpdate>(
            url,
            {
              action,
              returnTracking: true,
              leg,
              lease: active.lease,
              vehicleId: bus.vehicleId,
              capturedAt,
              latitude,
              longitude,
              accuracy,
            },
            'PATCH',
          )
          if (share.current !== active) {
            // A start in flight may have committed after the tab was hidden.
            void release(url, active.lease).catch(() => {})
            return
          }
          setEvents(response.dispatch?.events)
          setFleet(response.fleet)
          if (response.tracking?.route.id === bus.id) {
            // A manual refresh started before this save must not replace the new fix.
            version.current++
            setBusy(false)
            setFetchError('')
            setSnapshot(response.tracking)
            clock(serverTime())
          } else {
            // Older servers return only the school state.
            void refresh()
          }
          active.timer = window.setTimeout(() => capture(active), interval)
        } catch (e) {
          if (share.current === active) stop((e as Error).message)
        }
      },
      (e) => {
        if (share.current === active)
          stop(
            e.code === 1
              ? 'Location permission was denied.'
              : 'No recent location is available. Check GPS and try again.',
          )
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 },
    )
  }

  function start() {
    prompt(false)
    if (share.current) return
    if (!window.isSecureContext || !navigator.geolocation || !crypto.randomUUID) {
      setError('Use a secure browser with device location enabled.')
      return
    }
    const active = { lease: crypto.randomUUID(), sent: false }
    share.current = active
    lock(true)
    setSharing(true)
    setError('')
    capture(active)
  }

  useEffect(() => {
    mounted.current = true
    const poll = () => {
      if (!document.hidden && !share.current) void refresh()
    }
    const hide = () => {
      version.current++
      setSnapshot(undefined)
      stop('Sharing stopped when the page was hidden.')
    }
    const visibility = () => (document.hidden ? hide() : poll())
    poll()
    const timer = window.setInterval(poll, interval)
    const ticker = window.setInterval(() => clock(serverTime()), 1000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    return () => {
      mounted.current = false
      version.current++
      stop()
      clearInterval(timer)
      clearInterval(ticker)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
    }
  }, [url])
  const pos = snapshot?.position
  const fix = pos && now < pos.expiresAt ? pos : null
  const shift = actions.school.fleet?.routes.find((r) => r.id === bus.id)?.shiftLeg
  const route = snapshot?.route || bus
  const coordinates = fix ? fix.latitude.toFixed(5) + ', ' + fix.longitude.toFixed(5) : ''
  const map = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(coordinates)
  return (
    <>
      <div className="connect-row">
        <span className="entry-icon tone mint">
          <BusFront size={19} />
        </span>
        <div className="connect-copy">
          <b>{route.name}</b>
          <small>
            {route.vehicle} · {route.id}
          </small>
          <small role="status">
            {fix
              ? 'Live location'
              : sharing
                ? 'Getting device location…'
                : !snapshot && busy
                  ? 'Checking location…'
                  : pos
                    ? 'Last update expired'
                    : 'No live trip'}
          </small>
        </div>
        <div className="connect-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label="Refresh location"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} />
          </button>
          {canShare &&
            (sharing ? (
              <button className="secondary" onClick={() => stop()}>
                <Square size={15} /> Stop sharing
              </button>
            ) : fix ? (
              <button
                className="secondary"
                onClick={async () => {
                  if (!window.confirm('Stop sharing this bus location for everyone?')) return
                  try {
                    await request(url, { action: 'stop', tripId: fix.id }, 'PATCH')
                    await refresh()
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }}
              >
                End trip
              </button>
            ) : (
              <button
                className="primary"
                disabled={!snapshot || route.vehicleId !== bus.vehicleId}
                onClick={() => {
                  if (shift) setLeg(shift)
                  prompt(true)
                }}
              >
                <Radio size={17} /> Start trip
              </button>
            ))}
        </div>
      </div>
      {fix && (
        <div className="connect-fix">
          <MapPin size={20} />
          <div>
            <b>{coordinates}</b>
            <small>
              Updated {new Date(fix.updatedAt).toLocaleString()} · Accuracy ±{Math.ceil(fix.accuracy)} m
            </small>
          </div>
          <a href={map} className="secondary" target="_blank" rel="noopener noreferrer">
            Open in Google Maps <ArrowUpRight size={16} />
          </a>
          <small>Opening the map shares these coordinates with Google.</small>
        </div>
      )}
      <div className="connect-tracking-note">
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {fetchError && (
          <div className="error" role="alert">
            {fetchError}
          </div>
        )}
        {canShare && (
          <p>
            Start only from an authorized device on board. Keep this tab visible for GPS updates. Leaving the
            page stops sharing. Use the controls only when safely stopped.
          </p>
        )}
        <small>
          Updates about every 15 seconds. Locations expire after 75 seconds without a new reading.
        </small>
      </div>
      {canShare && actions.school.dispatch && snapshot && route.vehicleId === bus.vehicleId && (
        <StopAlerts {...actions} routeId={bus.id} fix={fix} latest={events} fleet={fleet} />
      )}
      {snapshot && (
        <OnBoard
          actions={actions}
          routeId={bus.id}
          tripId={fix?.id || null}
          tripLeg={fix?.leg}
          latest={fleet}
        />
      )}
      {confirmed && (
        <Modal title="Share bus location" close={() => prompt(false)}>
          <div className="form-body">
            <label>
              Trip direction
              <select disabled={!!shift} value={leg} onChange={(e) => setLeg(e.target.value)}>
                <option value="pickup">Pickup</option>
                <option value="dropoff">Drop-off</option>
              </select>
            </label>
            <small>
              Arrival estimates and rider confirmations use this direction. End the trip to change it.
            </small>
            <p>
              This will share the current device’s precise location on {route.name} with administrators, the
              assigned transporter and parents of students on this route.
            </p>
            {actions.school.fleet?.traffic && (
              <p>
                For traffic estimates, this school sends the bus location and pinned stop coordinates to
                Google Maps. Names and school IDs stay private.
              </p>
            )}
            <p>
              Choose Share location only on an authorized device on the bus. Sharing ends when you stop it,
              leave the page, or reach two hours.
            </p>
          </div>
          <div className="modal-actions">
            <button className="secondary" onClick={() => prompt(false)}>
              Cancel
            </button>
            <button className="primary" onClick={start}>
              Share location
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

export function Tracking(actions: Actions) {
  const { school } = actions
  const { role } = school.user
  const canShare = (role === 'admin' && !school.user.pages) || role === 'transporter'
  const buses = school.connect?.buses || []
  const [selected, select] = useState(() => {
    try {
      const routeId = sessionStorage.getItem('classwell-bus-route')
      return buses.find((b) => b.id === routeId)?.id || ''
    } catch {}
    return ''
  })
  const [locked, lock] = useState(false)
  const bus = buses.find((b) => b.id === selected) || buses[0]
  function chooseRoute(id: string) {
    select(id)
    try {
      sessionStorage.setItem('classwell-bus-route', id)
    } catch {}
  }
  return (
    <>
      <div className="page-head">
        <h1>Bus tracking</h1>
        {role === 'parent' && school.dispatch && (
          <a href="#dispatch" className="secondary">
            Manage bus alerts
          </a>
        )}
      </div>
      <section className="panel connect-panel">
        <div className="connect-toolbar">
          <h2>{canShare ? 'Vehicle location' : 'School bus location'}</h2>
          {bus && (
            <select
              aria-label="Bus route"
              disabled={locked}
              value={bus.id}
              onChange={(e) => chooseRoute(e.target.value)}
            >
              {buses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.vehicle}
                </option>
              ))}
            </select>
          )}
        </div>
        {bus ? (
          <LiveBus actions={actions} key={bus.id} bus={bus} canShare={canShare} lock={lock} />
        ) : (
          <Empty
            title="No bus routes"
            hint={
              role === 'admin'
                ? 'Assign a vehicle to a route in Transport.'
                : role === 'transporter'
                  ? 'Ask the school to assign you a route with a vehicle.'
                  : 'A bus must be assigned to your child before you can see a trip.'
            }
          />
        )}
      </section>
    </>
  )
}
