import { useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  BusFront,
  ChevronRight,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  UserRoundPlus,
} from 'lucide-react'
import { compare, matches, type Actions, type Stop, type TransportOverlay } from './model'
import { Avatar, Modal } from './ui'
import { DriverDetails } from './route-driver'
import { SubmitForm } from './forms'
import { routeReadiness, sections, timeLabel, transportRows, type TransportRow } from './transport-data'

type EditorProps = Actions & { overlay: TransportOverlay; row?: TransportRow }

function VehicleForm({ open, write, row }: EditorProps) {
  const bus = row?.vehicle
  const close = () => open(null)
  const minimum = row?.riders.length || 1
  return (
    <Modal title={bus ? 'Edit vehicle' : 'Add vehicle'} close={close}>
      <SubmitForm
        submit={bus ? 'Save changes' : 'Add vehicle'}
        close={close}
        onSave={(data) =>
          write(
            bus ? 'vehicles/' + bus.id : 'vehicles',
            { ...Object.fromEntries(data), capacity: Number(data.get('capacity')) },
            bus ? 'PATCH' : 'POST',
            bus ? 'Vehicle updated' : 'Vehicle added',
          )
        }
      >
        <label>
          Vehicle name
          <input
            name="name"
            placeholder="e.g. Bus 12"
            maxLength={120}
            required
            defaultValue={bus?.name}
            data-focus
          />
        </label>
        <div className="tr-pair">
          <label>
            License plate
            <input
              name="plate"
              placeholder="e.g. SCH 012"
              maxLength={120}
              required
              defaultValue={bus?.plate}
            />
          </label>
          <label>
            Seat capacity
            <input
              name="capacity"
              type="number"
              min={minimum}
              max={200}
              step={1}
              placeholder="e.g. 24"
              required
              defaultValue={bus?.capacity}
            />
          </label>
        </div>
        {row?.route && (
          <small>
            {row.route.name} has {row.riders.length} assigned {row.riders.length === 1 ? 'rider' : 'riders'}.
          </small>
        )}
        <label>
          Driver name <span className="muted">(optional)</span>
          <input name="driver" placeholder="Full name" maxLength={120} defaultValue={bus?.driver} />
        </label>
        <label>
          Driver phone <span className="muted">(optional)</span>
          <input
            name="phone"
            type="tel"
            placeholder="Contact number"
            maxLength={120}
            defaultValue={bus?.phone}
          />
        </label>
      </SubmitForm>
    </Modal>
  )
}

type DraftStop = Omit<Stop, 'id'> & { id?: string; key: string }

function RouteForm({ school, open, write, overlay, row }: EditorProps) {
  const route = row?.route
  const [vehicleId, selectVehicle] = useState(route?.vehicleId || overlay.vehicleId || '')
  const close = () => open(null)
  const [stops, setStops] = useState<DraftStop[]>(() =>
    (route?.stops || []).map((s) => ({ ...s, key: s.id })),
  )
  const nextKey = useRef(0)
  const vehicleOptions = (school.vehicles || []).filter(
    (v) => !school.routes?.some((r) => r.vehicleId === v.id && r.id !== route?.id),
  )
  const riderCount = row?.riders.length || 0
  function addStop() {
    const key = 'new-' + nextKey.current++
    setStops([...stops, { key, name: '', pickup: '', dropoff: '' }])
    requestAnimationFrame(() => document.getElementById('stop-' + key)?.focus())
  }
  function move(index: number, offset: number) {
    const ordered = stops.slice()
    const [moving] = ordered.splice(index, 1)
    ordered.splice(index + offset, 0, moving)
    setStops(ordered)
  }
  function update(index: number, values: Partial<DraftStop>) {
    setStops(stops.map((stop, i) => (i === index ? { ...stop, ...values } : stop)))
  }
  return (
    <Modal wide title={route ? 'Edit route' : 'Add route'} close={close}>
      <SubmitForm
        submit={route ? 'Save changes' : 'Add route'}
        close={close}
        onSave={(data) =>
          write(
            route ? 'routes/' + route.id : 'routes',
            {
              name: data.get('name'),
              vehicleId: data.get('vehicleId') || null,
              stops: stops.map(({ id, name, pickup, dropoff }) => ({ id, name, pickup, dropoff })),
            },
            route ? 'PATCH' : 'POST',
            route ? 'Route updated' : 'Route added',
          )
        }
      >
        <label>
          Route name
          <input
            name="name"
            defaultValue={route?.name}
            required
            maxLength={120}
            placeholder="e.g. West Park Loop"
            data-focus
          />
        </label>
        <label>
          Vehicle
          <select
            name="vehicleId"
            aria-label="Vehicle"
            value={vehicleId}
            onChange={(e) => selectVehicle(e.target.value)}
          >
            <option value="" disabled={riderCount > 0}>
              Unassigned
            </option>
            {vehicleOptions.map((v) => (
              <option key={v.id} value={v.id} disabled={v.capacity < riderCount}>
                {v.name} · {v.plate} · {v.capacity} {v.capacity === 1 ? 'seat' : 'seats'}
              </option>
            ))}
          </select>
          {!vehicleOptions.length && (
            <small>No available vehicles. Save the route and add a vehicle under Vehicles.</small>
          )}
        </label>
        {(vehicleId || route?.transporter) && (
          <DriverDetails vehicle={vehicleOptions.find((v) => v.id === vehicleId)} route={route} />
        )}
        <div className="tr-stops">
          <div className="tr-between">
            <h3>Stops ({stops.length})</h3>
            <button type="button" className="text-btn" onClick={addStop}>
              <Plus />
              Add stop
            </button>
          </div>
          <small>Add stops in pickup order. Times are optional.</small>
          {stops.map((stop, i) => {
            const taken = row?.riders.filter((r) => r.stopId === stop.id).length || 0
            return (
              <fieldset className="tr-stop" key={stop.key}>
                <legend className="sr-only">Stop {i + 1}</legend>
                <div className="tr-between">
                  <b>Stop {i + 1}</b>
                  <div className="tr-tools">
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label={'Move stop ' + (i + 1) + ' up'}
                      disabled={!i}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label={'Move stop ' + (i + 1) + ' down'}
                      disabled={i === stops.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label={'Remove stop ' + (i + 1)}
                      disabled={!!taken}
                      onClick={() => setStops(stops.filter((s) => s.key !== stop.key))}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                <input
                  id={'stop-' + stop.key}
                  aria-label={'Stop ' + (i + 1) + ' name'}
                  required
                  placeholder="Stop name"
                  maxLength={120}
                  value={stop.name}
                  onChange={(e) => update(i, { name: e.target.value })}
                />
                <div className="tr-pair">
                  <label>
                    Pickup
                    <input
                      type="time"
                      aria-label={'Pickup ' + (i + 1)}
                      value={stop.pickup}
                      onChange={(e) => update(i, { pickup: e.target.value })}
                    />
                  </label>
                  <label>
                    Drop-off
                    <input
                      type="time"
                      aria-label={'Drop-off ' + (i + 1)}
                      value={stop.dropoff}
                      onChange={(e) => update(i, { dropoff: e.target.value })}
                    />
                  </label>
                </div>
                {!!taken && (
                  <small>
                    Reassign the {taken === 1 ? 'rider' : taken + ' riders'} before removing this stop.
                  </small>
                )}
              </fieldset>
            )
          })}
          {!!stops.length && (
            <button className="text-btn tr-next" type="button" onClick={addStop}>
              <Plus />
              Add another stop
            </button>
          )}
        </div>
      </SubmitForm>
    </Modal>
  )
}

function AssignmentForm({ school, open, write, overlay, row }: EditorProps) {
  const { riders = [], routes = [] } = school
  const [query, setQuery] = useState('')
  const [studentId, setStudentId] = useState(row?.id || overlay.studentId || '')
  const [routeId, setRouteId] = useState(row?.route?.id || overlay.routeId || '')
  const [stopId, setStopId] = useState(row?.stop?.id || '')
  const close = () => open(null)
  const student = school.students.find((s) => s.id === studentId)
  const route = routes.find((r) => r.id === routeId)
  const assigned = new Set(riders.map((r) => r.studentId))
  const available = school.students.filter((s) => !assigned.has(s.id)).sort(compare)
  const options = available.filter((s) => matches(s, query))
  const lines = transportRows(school, 'routes').map((line) => {
    const ready = routeReadiness(line.vehicle, line.route!.stops, line.riders.length)
    const eligible = line.id === row?.route?.id || ready === 'Ready'
    const count = (line.vehicle?.capacity || 0) - line.riders.length
    return {
      id: line.id,
      name: line.name,
      eligible,
      hint: ready === 'Ready' ? count + ' ' + (count === 1 ? 'seat' : 'seats') + ' left' : ready,
    }
  })
  const hasSpace = lines.some((line) => line.eligible)
  const stop = route?.stops.find((s) => s.id === stopId)
  const affected = school.fleet?.routes
    .flatMap((r) => r.marks)
    .filter((m) => m.studentId === studentId && m.day >= school.fleet!.today)
  const title = row ? 'Edit assignment' : 'Assign student'
  return (
    <Modal title={title} close={close}>
      <SubmitForm
        close={close}
        submit={row ? 'Save changes' : 'Assign student'}
        disabled={!student || !stop || !hasSpace}
        onSave={() =>
          write(
            row ? 'riders/' + row.id : 'riders',
            { studentId, routeId, stopId },
            row ? 'PATCH' : 'POST',
            row ? 'Assignment updated' : 'Student assigned',
          )
        }
      >
        {student ? (
          <div className="identity">
            <Avatar person={student} size={40} />
            <div>
              <b>{student.name}</b>
              <small>{student.id}</small>
            </div>
            {!row && !overlay.studentId && (
              <button
                type="button"
                className="text-btn tr-change"
                onClick={() => {
                  setStudentId('')
                  setQuery('')
                }}
              >
                Change
              </button>
            )}
          </div>
        ) : available.length ? (
          <fieldset>
            <legend>Student</legend>
            <div className="tr-students">
              <input
                type="search"
                data-focus
                aria-label="Find a student"
                value={query}
                placeholder="Find a student by name or ID"
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="tr-choice-list">
                {options.map((s) => (
                  <button className="class-link" key={s.id} type="button" onClick={() => setStudentId(s.id)}>
                    <Avatar person={s} size={29} />
                    <span>{s.name}</span>
                    <small>{s.id}</small>
                    <ChevronRight size={15} />
                  </button>
                ))}
                {options.length === 0 && <p className="subtle">No matching unassigned students.</p>}
              </div>
            </div>
          </fieldset>
        ) : (
          <p className="hint">
            {school.students.length
              ? 'All students have transport assignments. Edit a rider to change their route.'
              : 'Add a student before assigning a route.'}
          </p>
        )}
        <label>
          Route
          <select
            required
            aria-label="Route"
            value={routeId}
            onChange={(e) => {
              setRouteId(e.target.value)
              setStopId('')
            }}
          >
            <option value="">Select a route</option>
            {lines.map((line) => (
              <option key={line.id} value={line.id} disabled={!line.eligible}>
                {line.name} · {line.hint}
              </option>
            ))}
          </select>
        </label>
        {!hasSpace && (
          <div className="hint">
            You need a route with a vehicle, a stop and an available seat.
            <button
              type="button"
              className="text-btn tr-next"
              onClick={() =>
                open({
                  type: 'transport',
                  kind: school.vehicles?.length ? 'routes' : 'vehicles',
                  mode: 'edit',
                })
              }
            >
              {school.vehicles?.length ? 'Add route' : 'Add vehicle'} <ChevronRight />
            </button>
          </div>
        )}
        <label>
          Stop
          <select
            required
            aria-label="Stop"
            disabled={!route}
            value={stopId}
            onChange={(e) => setStopId(e.target.value)}
          >
            <option value="">Select a stop</option>
            {route?.stops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {stop && (
            <small>
              Pickup {timeLabel(stop.pickup)} · Drop-off {timeLabel(stop.dropoff)}
            </small>
          )}
        </label>
        {row && stop && row.stop?.id !== stop.id && (
          <div className="hint" role="status">
            Existing ride updates stay with the student. The original stop stays in trip history.
            {!!affected?.length && (
              <ul>
                {affected.map((m) => (
                  <li key={m.day + m.leg}>
                    {m.day} · {m.leg === 'pickup' ? 'Pickup' : 'Drop-off'} · {m.status}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function StudentTransport({
  school,
  open,
  studentId,
}: Pick<Actions, 'school' | 'open'> & { studentId: string }) {
  const rider = school.riders?.find((r) => r.studentId === studentId)
  const route = school.routes?.find((r) => r.id === rider?.routeId)
  const stop = route?.stops.find((s) => s.id === rider?.stopId)
  return (
    <div className="detail-group">
      <h3>Transport</h3>
      <button
        className="class-link tr-link"
        onClick={() =>
          open({
            type: 'transport',
            kind: 'riders',
            mode: rider ? 'details' : 'edit',
            id: rider?.studentId,
            studentId,
          })
        }
      >
        <span className="entry-icon tone yellow">
          <BusFront size={18} />
        </span>
        <span>
          {route ? route.name : 'Assign transport'}
          {stop && <small>{stop.name}</small>}
        </span>
        <ChevronRight size={16} />
      </button>
    </div>
  )
}

function TransportDetails({
  school,
  overlay,
  open,
  row,
}: { row: TransportRow } & Pick<EditorProps, 'school' | 'overlay' | 'open'>) {
  const { kind } = overlay
  const readOnly = school.user.role === 'transporter'
  const { name, vehicle, route, student, stop, riders } = row
  const { icon: Icon, tone, edit } = sections[kind]
  const close = () => open(null)
  const available = route && routeReadiness(vehicle, route.stops, riders.length) === 'Ready'
  const recordTitle = student ? 'Rider details' : kind === 'vehicles' ? 'Vehicle details' : 'Route details'
  const roster = student ? [] : transportRows(school, 'riders').filter((r) => r.route?.id === route?.id)
  return (
    <Modal wide title={recordTitle} close={close}>
      <div className="form-body details">
        <div className="identity">
          {student ? (
            <Avatar person={student} size={44} />
          ) : (
            <span className={'entry-icon tone ' + tone}>
              <Icon size={21} />
            </span>
          )}
          <div>
            <h2>{name}</h2>
            <small>
              {row.id}
              {row.className && ' · ' + row.className}
            </small>
          </div>
        </div>
        {vehicle && (
          <div className="tr-box">
            <h3>
              {vehicle.name} · {vehicle.plate}
            </h3>
            {kind === 'riders' && (
              <small>
                {vehicle.driver || 'No driver listed'}
                {vehicle.phone && ' · ' + vehicle.phone}
              </small>
            )}
            <span>
              {riders.length} of {vehicle.capacity} seats taken
            </span>
          </div>
        )}
        {kind === 'routes' && !vehicle && (
          <div className="hint">
            {readOnly
              ? 'No vehicle assigned to this route.'
              : 'Edit this route to select a vehicle before assigning students.'}
          </div>
        )}
        {(kind === 'routes' || kind === 'vehicles') && <DriverDetails route={route} vehicle={vehicle} />}
        {kind !== 'routes' && route && (
          <button
            className="class-link tr-link"
            onClick={() => open({ type: 'transport', mode: 'details', kind: 'routes', id: route.id })}
          >
            <MapPin size={18} />
            {route.name}
            <ChevronRight size={17} />
          </button>
        )}
        {kind === 'vehicles' && !route && <small>This vehicle is available for a route.</small>}
        {route && (
          <div className="detail-group">
            <h3>{student ? 'Assigned stop' : 'Stops in pickup order'}</h3>
            {!route.stops.length && (
              <p className="muted">{readOnly ? 'No stops scheduled.' : 'Edit this route to add stops.'}</p>
            )}
            {route.stops.map((s, i) =>
              student && stop?.id !== s.id ? null : (
                <div className="tr-time" key={s.id}>
                  <span className="round-icon tone mint">{i + 1}</span>
                  <div>
                    <b>{s.name}</b>
                    <small>
                      Pickup {timeLabel(s.pickup)} · Drop-off {timeLabel(s.dropoff)}
                    </small>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
        {route && !student && (
          <div className="detail-group">
            <h3>Riders ({riders.length})</h3>
            {!roster.length && <p className="muted">No riders assigned.</p>}
            {roster.map((r) =>
              readOnly ? (
                <div key={r.id} className="tr-time">
                  <Avatar person={r.student!} size={31} />
                  <div>
                    {r.name}
                    <small>{r.stop?.name}</small>
                  </div>
                </div>
              ) : (
                <button
                  className="class-link"
                  key={r.id}
                  onClick={() => open({ type: 'transport', kind: 'riders', mode: 'details', id: r.id })}
                >
                  <Avatar person={r.student!} size={31} />
                  <span>
                    {r.name}
                    <small>{r.stop?.name}</small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              ),
            )}
          </div>
        )}
      </div>
      {!readOnly && (
        <div className="modal-actions">
          {student && (
            <button className="secondary" onClick={() => open({ ...overlay, mode: 'remove' })}>
              Remove rider
            </button>
          )}
          <button
            className={student ? 'primary' : 'secondary'}
            onClick={() => open({ ...overlay, mode: 'edit' })}
          >
            <Pencil />
            {edit}
          </button>
          {!student && available && (
            <button
              className="primary"
              onClick={() => open({ type: 'transport', kind: 'riders', mode: 'edit', routeId: route.id })}
            >
              <UserRoundPlus />
              Assign student
            </button>
          )}
          {!route && vehicle && (
            <button
              className="primary"
              onClick={() => open({ type: 'transport', kind: 'routes', mode: 'edit', vehicleId: vehicle.id })}
            >
              <Plus />
              Add route
            </button>
          )}
        </div>
      )}
    </Modal>
  )
}

export function TransportDialog(props: Actions & { overlay: TransportOverlay }) {
  const { school, open, write, overlay } = props
  const { id, kind, mode } = overlay
  const row = id ? transportRows(school, kind).find((r) => r.id === id) : undefined
  const close = () => open(null)
  if (id && !row)
    return (
      <Modal title="Record unavailable" close={close}>
        <p className="form-body">Close this window and refresh the page.</p>
      </Modal>
    )
  if (mode === 'details' && row) {
    if (kind === 'routes' && overlay.driverOnly) {
      const { route, vehicle } = row
      return (
        <Modal title="Driver details" close={close}>
          <div className="form-body">
            <div className="identity">
              <span className="entry-icon tone mint">
                <BusFront size={20} />
              </span>
              <div>
                <b>{row.name}</b>
                <small>{vehicle ? vehicle.name + ' · ' + vehicle.plate : 'No vehicle assigned'}</small>
              </div>
            </div>
            <DriverDetails vehicle={vehicle} route={route} showHeading={false} />
          </div>
        </Modal>
      )
    }
    return <TransportDetails {...props} row={row} />
  }
  if (mode === 'remove' && row) {
    const action = sections[kind].remove
    const blocked =
      kind === 'vehicles' && row.route
        ? 'Edit ' + row.route.name + ' to release this vehicle before deleting it.'
        : kind === 'routes' && row.riders.length
          ? 'Move or remove the riders before deleting this route.'
          : ''
    return (
      <Modal title={action + '?'} close={close}>
        {blocked ? (
          <>
            <p className="form-body">{blocked}</p>
            <div className="modal-actions">
              <button className="secondary" onClick={close}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={() =>
                  open({
                    type: 'transport',
                    kind: 'routes',
                    id: row.route!.id,
                    mode: kind === 'vehicles' ? 'edit' : 'details',
                  })
                }
              >
                {kind === 'vehicles' ? 'Edit route' : 'View riders'}
              </button>
            </div>
          </>
        ) : (
          <SubmitForm
            submit={action}
            danger
            close={close}
            onSave={() =>
              write(
                kind + '/' + row.id,
                {},
                'DELETE',
                kind === 'riders'
                  ? 'Rider removed'
                  : kind === 'vehicles'
                    ? 'Vehicle deleted'
                    : 'Route deleted',
              )
            }
          >
            {kind === 'riders' ? (
              <p>
                Remove <strong>{row.name}</strong> from {row.route?.name}? The student's school record will
                stay intact.
              </p>
            ) : (
              <p>
                Delete <strong>{row.name}</strong>
                {kind === 'routes' ? ' and its stops' : ''}? This cannot be undone.
              </p>
            )}
          </SubmitForm>
        )}
      </Modal>
    )
  }
  if (kind === 'vehicles') return <VehicleForm {...props} row={row} />
  if (kind === 'routes') return <RouteForm {...props} row={row} />
  return <AssignmentForm {...props} row={row} />
}
