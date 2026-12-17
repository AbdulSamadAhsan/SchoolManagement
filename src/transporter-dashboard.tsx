import { useState } from 'react'
import {
  BusFront,
  ClipboardCheck,
  CalendarDays,
  CircleHelp,
  MapPin,
  Radio,
  Route,
  Search,
  Sunrise,
  Sunset,
  TriangleAlert,
  UsersRound,
} from 'lucide-react'
import type { Actions, BusRoute, Rider, Student, Vehicle } from './model'
import { DriverSummary } from './route-driver'
import { timeLabel } from './transport-data'
import { Avatar, Empty } from './ui'
import './transporter-dashboard.css'

const routeKey = 'classwell-bus-route'

function preferredRoute() {
  try {
    return sessionStorage.getItem(routeKey)
  } catch {
    return null
  }
}

function rememberRoute(id: string) {
  try {
    sessionStorage.setItem(routeKey, id)
  } catch {
    // The destination also has a route selector when browser storage is unavailable.
  }
}

function VehicleDetails({
  route,
  vehicle,
  seats,
  open,
}: {
  route: BusRoute
  vehicle?: Vehicle
  seats: number
  open: Actions['open']
}) {
  return (
    <section className="panel transporter-vehicle">
      <h2>
        <span className="entry-icon tone yellow">
          <BusFront size={20} />
        </span>
        Vehicle &amp; driver
      </h2>
      {vehicle ? (
        <>
          <dl>
            <div>
              <dt>Vehicle</dt>
              <dd>
                {vehicle.name}
                <small>{vehicle.plate}</small>
              </dd>
            </div>
            <div>
              <dt>Driver</dt>
              <dd>
                <DriverSummary vehicle={vehicle} route={route} />
              </dd>
            </div>
          </dl>
          <div className="transporter-seats">
            Seats assigned{' '}
            <b>
              {seats} / {vehicle.capacity}
            </b>
          </div>
          <progress max={vehicle.capacity} value={seats} aria-label="Seats assigned" />
        </>
      ) : (
        <p>Ask your school office to assign a vehicle to this route before starting GPS tracking.</p>
      )}
      <button
        className="text-btn tr-view-driver"
        onClick={() => open({ type: 'transport', mode: 'details', kind: 'routes', id: route.id })}
      >
        Driver details
      </button>
    </section>
  )
}

function StopSchedule({
  route,
  riders,
  students,
}: {
  route: BusRoute
  riders: Rider[]
  students: Student[]
}) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const studentsById = new Map(students.map((s) => [s.id, s]))
  const byStop = new Map<string, string[]>()
  for (const { stopId, studentId } of riders) {
    if (!byStop.has(stopId)) byStop.set(stopId, [])
    byStop.get(stopId)!.push(studentId)
  }
  const stops = route.stops
    .map((stop, index) => ({ stop, number: index + 1, ids: byStop.get(stop.id) || [] }))
    .filter(
      ({ stop, ids }) =>
        !term ||
        stop.name.toLowerCase().includes(term) ||
        ids.some(
          (id) => id.toLowerCase().includes(term) || studentsById.get(id)?.name.toLowerCase().includes(term),
        ),
    )

  return (
    <section className="panel transporter-schedule">
      <div className="panel-head">
        <div>
          <h2>Stop schedule</h2>
          {!!route.stops.length && <small>In pickup order</small>}
        </div>
        {!!route.stops.length && (
          <label className="filter-search">
            <Search size={18} />
            <input
              type="search"
              value={query}
              aria-label="Find a stop or student"
              placeholder="Find a stop or student…"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
      </div>
      {!route.stops.length ? (
        <Empty title="No stops scheduled" hint="Your school office can add stops and times to this route." />
      ) : !stops.length ? (
        <Empty title="No matching stops or students">
          <button className="text-btn" onClick={() => setQuery('')}>
            Clear search
          </button>
        </Empty>
      ) : (
        <ol aria-label="Stops in pickup order">
          {stops.map(({ stop, number, ids }) => (
            <li key={stop.id}>
              <span className="round-icon tone mint">{number}</span>
              <div className="transporter-stop">
                <h3>{stop.name}</h3>
                {ids.length ? (
                  <div className="transporter-riders">
                    {ids.map((id) => {
                      const student = studentsById.get(id)
                      return (
                        <span key={id}>
                          {student && <Avatar size={24} person={student} />}
                          {student?.name || id}
                          {student && <small>{id}</small>}
                        </span>
                      )
                    })}
                  </div>
                ) : (
                  <small>No students assigned</small>
                )}
              </div>
              <div className="transporter-times">
                <div>
                  <small>
                    <Sunrise size={16} /> Pickup
                  </small>
                  <b>{stop.pickup ? timeLabel(stop.pickup) : 'Not set'}</b>
                </div>
                <div>
                  <small>
                    <Sunset size={16} /> Drop-off
                  </small>
                  <b>{stop.dropoff ? timeLabel(stop.dropoff) : 'Not set'}</b>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export function TransporterDashboard({ school, navigate, open }: Actions) {
  const [selected, select] = useState(preferredRoute)
  const { routes = [], vehicles = [], riders = [] } = school
  const route = routes.find((r) => r.id === selected) || routes[0]
  const vehicle = vehicles.find((v) => v.id === route?.vehicleId)
  const assigned = riders.filter((r) => r.routeId === route?.id)
  const illustration = <img src="/art/transport.svg" alt="" width="240" height="128" />

  function visit(page: 'tracking' | 'transportReports' | 'fleet') {
    rememberRoute(route.id)
    navigate(page)
  }

  return (
    <>
      <div className="page-head transporter-dashboard-head">
        <div>
          <h1>My routes</h1>
          <p className="date">
            <CalendarDays size={16} />
            {new Date().toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
        </div>
        {routes.length > 1 && (
          <select
            aria-label="Bus route"
            value={route.id}
            onChange={(e) => {
              select(e.target.value)
              rememberRoute(e.target.value)
            }}
          >
            {routes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.id}
              </option>
            ))}
          </select>
        )}
      </div>
      {!route ? (
        <section className="panel transport-empty">
          {illustration}
          <h2>No route assigned</h2>
          <p>
            Ask your school office to assign a route to your account. Your stops and students will appear
            here.
          </p>
          <button className="secondary" onClick={() => open({ type: 'help' })}>
            <CircleHelp /> Get help
          </button>
        </section>
      ) : (
        <div className="transporter-dashboard">
          <section className="panel transporter-route">
            <div>
              <small>
                <Route size={17} /> Assigned route · {route.id}
              </small>
              <h2>{route.name}</h2>
              <div className="transporter-counts">
                <span>
                  <MapPin size={16} /> {route.stops.length} {route.stops.length === 1 ? 'stop' : 'stops'}
                </span>
                <span>
                  <UsersRound size={16} /> {assigned.length} {assigned.length === 1 ? 'student' : 'students'}
                </span>
              </div>
            </div>
            {illustration}
            <div className="transporter-actions">
              <button className="primary" disabled={!vehicle} onClick={() => visit('tracking')}>
                <Radio /> GPS &amp; stop alerts
              </button>
              <button className="secondary" onClick={() => visit('transportReports')}>
                <TriangleAlert /> Report delay or issue
              </button>
              <button className="secondary" onClick={() => visit('fleet')}>
                <ClipboardCheck /> Fleet &amp; trips
              </button>
            </div>
          </section>
          <VehicleDetails route={route} vehicle={vehicle} seats={assigned.length} open={open} />
          <StopSchedule key={route.id} route={route} riders={assigned} students={school.students} />
        </div>
      )}
    </>
  )
}
