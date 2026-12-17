import { useState } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRoundPlus,
} from 'lucide-react'
import type { Actions, TransportKind } from './model'
import { DriverSummary } from './route-driver'
import { Avatar, Empty, Popup } from './ui'
import {
  matchTransport,
  routeReadiness,
  sections,
  timeLabel,
  transportRows,
  type TransportRow,
} from './transport-data'

function Seats({ row }: { row: TransportRow }) {
  const { vehicle, riders } = row
  if (!vehicle) return <span className="muted">—</span>
  return (
    <div className="seat-count">
      <span>
        {riders.length} / {vehicle.capacity}
      </span>
      <progress max={vehicle.capacity} value={riders.length} aria-label="Seats taken" />
    </div>
  )
}

function ListRow({
  row,
  kind,
  open,
  readOnly,
}: {
  row: TransportRow
  kind: TransportKind
  open: Actions['open']
  readOnly: boolean
}) {
  const { id, name, vehicle, route, student, riders, stop } = row
  const { icon: Icon, tone, edit, remove } = sections[kind]
  const show = () => open({ type: 'transport', kind, mode: 'details', id })
  const state = route && routeReadiness(vehicle, route.stops, riders.length)
  const status = kind === 'routes' && (
    <span className={'route-status ' + (state === 'Ready' ? 'mint' : state === 'Full' ? 'lilac' : 'yellow')}>
      {state}
    </span>
  )
  const secondary = student
    ? [id, row.className].filter(Boolean).join(' · ')
    : kind === 'routes'
      ? route!.stops.length + (route!.stops.length === 1 ? ' stop' : ' stops')
      : vehicle!.plate
  return (
    <tr onClick={show}>
      <td>
        <button
          className="item-link"
          onClick={(e) => {
            e.stopPropagation()
            show()
          }}
        >
          {student ? (
            <Avatar person={student} />
          ) : (
            <span className={'entry-icon tone ' + tone}>
              <Icon size={19} />
            </span>
          )}
          <span>
            {name}
            <small>{secondary}</small>
          </span>
        </button>
        {status && <div className="tr-mobile-status">{status}</div>}
      </td>
      {kind === 'routes' ? (
        <>
          <td className="tr-extra">
            {vehicle?.name || 'Unassigned'}
            {vehicle && <small>{vehicle.plate}</small>}
          </td>
          <td className="tr-driver">
            <DriverSummary route={route} vehicle={vehicle} />
            <button
              className="text-btn tr-driver-shortcut"
              aria-label={'Driver details for ' + name}
              aria-haspopup="dialog"
              onClick={(event) => {
                event.stopPropagation()
                open({ type: 'transport', kind, mode: 'details', id, driverOnly: true })
              }}
            >
              Driver details
            </button>
          </td>
          <td className="tr-extra">
            <Seats row={row} />
          </td>
          <td className="tr-extra">{status}</td>
        </>
      ) : kind === 'vehicles' ? (
        <>
          <td className="tr-extra">
            <DriverSummary vehicle={vehicle} route={route} />
          </td>
          <td className="tr-extra">{route?.name || 'Unassigned'}</td>
          <td>
            <Seats row={row} />
          </td>
        </>
      ) : (
        <>
          <td>
            {route!.name}
            <small>{stop?.name}</small>
          </td>
          <td className="tr-extra">
            {vehicle?.name}
            <small>{vehicle?.plate}</small>
          </td>
          <td className="tr-extra">
            {timeLabel(stop?.pickup)}
            <small>{timeLabel(stop?.dropoff)}</small>
          </td>
        </>
      )}
      <td
        className={readOnly && kind === 'vehicles' ? 'tr-view' : 'actions-cell'}
        onClick={(e) => e.stopPropagation()}
      >
        {readOnly ? (
          <button
            className={kind === 'vehicles' ? 'text-btn' : 'icon-btn'}
            aria-label={'View details for ' + name}
            onClick={show}
          >
            {kind === 'vehicles' ? 'View details' : <ChevronRight size={19} />}
          </button>
        ) : (
          <Popup label={'Actions for ' + name} trigger={<Ellipsis size={20} />}>
            <button onClick={show}>
              <ArrowRight />
              View details
            </button>
            <button onClick={() => open({ type: 'transport', kind, id, mode: 'edit' })}>
              <Pencil />
              {edit}
            </button>
            {kind === 'routes' && state === 'Ready' && (
              <button onClick={() => open({ type: 'transport', kind: 'riders', mode: 'edit', routeId: id })}>
                <UserRoundPlus />
                Assign student
              </button>
            )}
            <button className="danger" onClick={() => open({ type: 'transport', kind, id, mode: 'remove' })}>
              <Trash2 />
              {remove}
            </button>
          </Popup>
        )}
      </td>
    </tr>
  )
}

const columns = {
  routes: ['Route', 'Vehicle', 'Driver', 'Seats taken', 'Status'],
  vehicles: ['Vehicle', 'Driver', 'Route', 'Seats taken'],
  riders: ['Student', 'Route & stop', 'Vehicle', 'Pickup / drop-off'],
}
const pageSize = 10
export function Transport({ school, open, navigate }: Actions) {
  const readOnly = school.user.role === 'transporter'
  const tabs: TransportKind[] = readOnly ? ['routes', 'vehicles'] : ['routes', 'vehicles', 'riders']
  const [kind, setKind] = useState<TransportKind>('routes')
  const [query, setQuery] = useState('')
  const [route, setRoute] = useState('')
  const [page, setPage] = useState(0)
  function clear() {
    setPage(0)
    setRoute('')
    setQuery('')
  }
  function visit(tab: TransportKind) {
    clear()
    setKind(tab)
  }
  const all = transportRows(school, kind).reverse()
  const filtered = all.filter((row) => (!route || row.route?.id === route) && matchTransport(row, query))
  const pages = Math.ceil(filtered.length / pageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const start = current * pageSize
  const vehicles = school.vehicles || []
  const routes = school.routes || []
  function add(tab: TransportKind) {
    visit(tab)
    open({ type: 'transport', kind: tab, mode: 'edit' })
  }
  const captions = {
    routes: vehicles.length
      ? 'Choose a vehicle and add stops with pickup and drop-off times.'
      : 'Start with a vehicle, then add a route and its stops.',
    vehicles: 'Register a school vehicle with its license plate, seat count and driver details.',
    riders: 'Assign students to a route and stop to see their travel schedule here.',
  }
  return (
    <>
      <div className="page-head transport-heading">
        {readOnly ? (
          <div>
            <h1>Routes &amp; vehicles</h1>
            <p className="date">View driver details and stops for your assigned routes.</p>
          </div>
        ) : (
          <>
            <h1>Transport</h1>
            <button className="primary" onClick={() => add(kind)}>
              <Plus size={18} />
              {sections[kind].add}
            </button>
          </>
        )}
      </div>
      {!readOnly && school.transporters && (
        <div className="transport-team-links">
          <button className="text-btn" onClick={() => navigate('transporters')}>
            Transporters <ArrowRight size={15} />
          </button>
          <button className="text-btn" onClick={() => navigate('transportReports')}>
            Transport reports <ArrowRight size={15} />
          </button>
        </div>
      )}
      <div className="transport-tabs" role="group" aria-label="Transport sections">
        {tabs.map((tab) => {
          const { label, tone, icon: Icon } = sections[tab]
          return (
            <button key={tab} aria-label={label} aria-pressed={kind === tab} onClick={() => visit(tab)}>
              <span className={'entry-icon tone ' + tone}>
                <Icon size={22} />
              </span>
              <span>
                {label}
                <strong>{school[tab]?.length || 0}</strong>
              </span>
              <ChevronRight size={17} />
            </button>
          )
        })}
      </div>
      <section className="panel transport-list" aria-label={sections[kind].label}>
        {all.length > 0 ? (
          <>
            <div className="toolbar">
              <label className="filter-search">
                <Search size={18} />
                <input
                  type="search"
                  value={query}
                  aria-label={'Search ' + kind}
                  placeholder={kind === 'riders' ? 'Search riders…' : 'Search ' + kind + ' or drivers…'}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPage(0)
                  }}
                />
              </label>
              {kind === 'riders' && (
                <select
                  value={route}
                  onChange={(e) => {
                    setRoute(e.target.value)
                    setPage(0)
                  }}
                  aria-label="Filter by route"
                >
                  <option value="">All routes</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
              {kind === 'vehicles' && (
                <span className="fleet-total">
                  {vehicles.reduce((sum, v) => sum + v.capacity, 0)} total seats
                </span>
              )}
            </div>
            {filtered.length ? (
              <>
                <table className={'transport-table ' + kind}>
                  <thead>
                    <tr>
                      {columns[kind].map((column, i) => (
                        <th
                          key={column}
                          className={
                            i === 0 ||
                            column === 'Route & stop' ||
                            (kind === 'vehicles' && column === 'Seats taken')
                              ? ''
                              : kind === 'routes' && column === 'Driver'
                                ? 'tr-driver'
                                : 'tr-extra'
                          }
                        >
                          {column}
                        </th>
                      ))}
                      <th className={readOnly && kind === 'vehicles' ? 'tr-view' : 'actions-cell'}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(start, start + pageSize).map((row) => (
                      <ListRow key={row.id} row={row} kind={kind} open={open} readOnly={readOnly} />
                    ))}
                  </tbody>
                </table>
                {pages > 1 && (
                  <div className="pagination">
                    <span>
                      Showing {start + 1}–{Math.min(start + pageSize, filtered.length)} of {filtered.length}
                    </span>
                    <button
                      aria-label="Previous page"
                      className="icon-btn"
                      disabled={current === 0}
                      onClick={() => setPage(current - 1)}
                    >
                      <ChevronLeft />
                    </button>
                    <span>
                      {current + 1} / {pages}
                    </span>
                    <button
                      aria-label="Next page"
                      className="icon-btn"
                      disabled={current + 1 === pages}
                      onClick={() => setPage(current + 1)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                )}
              </>
            ) : (
              <Empty title="No matching records">
                <button className="text-btn" onClick={clear}>
                  Clear filters
                </button>
              </Empty>
            )}
          </>
        ) : readOnly ? (
          kind === 'vehicles' ? (
            <Empty
              title="No vehicles assigned"
              hint="Vehicles will appear here when the school links them to your routes."
            />
          ) : (
            <Empty
              title="No route assigned"
              hint="Your routes and driver details will appear here when the school assigns a route to you."
            />
          )
        ) : (
          <div className="transport-empty">
            <img src="/art/transport.svg" alt="" width="240" height="128" />
            <h2>
              {kind === 'routes'
                ? 'Plan your first route'
                : kind === 'vehicles'
                  ? 'Add your first vehicle'
                  : 'No riders yet'}
            </h2>
            <p>{captions[kind]}</p>
            {kind === 'routes' && vehicles.length === 0 ? (
              <button className="secondary" onClick={() => add('vehicles')}>
                Add vehicle <ArrowRight />
              </button>
            ) : kind === 'riders' && !routes.length ? (
              <button className="secondary" onClick={() => visit('routes')}>
                Set up routes <ArrowRight />
              </button>
            ) : (
              <button className="secondary" onClick={() => add(kind)}>
                {kind === 'riders'
                  ? 'Choose a student'
                  : kind === 'routes'
                    ? 'Create first route'
                    : 'Register vehicle'}{' '}
                <ArrowRight />
              </button>
            )}
          </div>
        )}
      </section>
    </>
  )
}
