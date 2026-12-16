import { useState } from 'react'
import { MapPin } from 'lucide-react'
import { SubmitForm } from './forms'
import { type Actions, type School } from './model'
import { Modal } from './ui'
import './dispatch.css'

type Action = 'arrival' | 'pickup' | 'dropoff'
type Dialog = 'pin' | 'clear' | Action
type Fix = { id: string; latitude: number; longitude: number; leg?: 'pickup' | 'dropoff' | null }
type Props = Pick<Actions, 'school' | 'write'> & {
  routeId: string
  fix: Fix | null
  latest?: NonNullable<School['dispatch']>['events']
  fleet?: School['fleet']
}
const labels: Record<Action, string> = {
  arrival: 'Confirm arrival',
  pickup: 'Confirm pickup',
  dropoff: 'Confirm drop-off',
}

export function StopAlerts({ school, write, routeId, fix, latest, fleet = school.fleet }: Props) {
  const [selected, select] = useState('')
  const [rider, choose] = useState('')
  const [dialog, open] = useState<Dialog>()
  const [position, set] = useState({ lat: '', lon: '' })
  const [targetTrip, target] = useState('')
  const stops = school.routes?.find((r) => r.id === routeId)?.stops || []
  const stop = stops.find((s) => s.id === selected) || stops[0]
  const admin = school.user.role === 'admin'
  if ((!admin && school.user.role !== 'transporter') || !stop || !school.dispatch) return null
  const riders = school.riders?.filter((r) => r.stopId === stop.id) || []
  const studentId = riders.find((r) => r.studentId === rider)?.studentId || riders[0]?.studentId
  const name = (id: string) => school.students.find((s) => s.id === id)?.name || id
  const site = school.dispatch.sites?.find((s) => s.stopId === stop.id)
  const events = [...(school.dispatch.events || []), ...(latest || [])].filter(
    (e) => e.tripId === fix?.id && e.stopId === stop.id,
  )
  const close = () => open(undefined)
  const info = { routeId, stopId: stop.id }
  function button(type: Action) {
    if (type !== 'arrival' && fix?.leg && fix.leg !== type) return null
    const current = fleet?.routes.find((r) => r.id === routeId)
    const mark = current?.marks.find(
      (m) => m.day === fleet?.today && m.studentId === studentId && m.leg === type,
    )
    if (current?.runs.some((r) => r.day === fleet?.today && r.leg === type)) return <span>Trip closed</span>
    if (mark && mark.status !== 'confirmed')
      return (
        <span>
          {type === 'pickup' ? 'Pickup' : 'Drop-off'} · {mark.status}
        </span>
      )
    const recorded =
      events.some((e) => e.event === type && e.studentId === (type === 'arrival' ? '' : studentId)) ||
      mark?.status === 'confirmed'
    return recorded ? (
      <span>{type === 'arrival' ? 'Arrival' : type === 'pickup' ? 'Pickup' : 'Drop-off'} recorded</span>
    ) : (
      <button
        className="secondary"
        onClick={() => {
          target(fix!.id)
          open(type)
        }}
      >
        {labels[type]}
      </button>
    )
  }
  return (
    <section className="dispatch-stop dispatch-block">
      <h2>
        <MapPin size={17} /> Stop alerts
      </h2>
      {admin && (
        <p>
          Save a location to alert families once per trip when the bus enters a stop’s arrival zone. Readings
          with an accuracy wider than the zone are ignored.
        </p>
      )}
      <div className="dispatch-stops">
        <label>
          Route stop
          <select value={stop.id} onChange={(e) => select(e.target.value)}>
            {stops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {!!riders.length && (
          <label>
            Student on this route
            <select value={studentId} onChange={(e) => choose(e.target.value)}>
              {riders.map((r) => (
                <option key={r.studentId} value={r.studentId}>
                  {name(r.studentId)} · {r.studentId}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {admin && (
        <>
          {site && (
            <p>
              {site.lat}, {site.lon} · {site.radius} m radius
            </p>
          )}
          <div className="dispatch-actions">
            <button
              className="secondary"
              onClick={() => {
                set({ lat: site?.lat.toString() || '', lon: site?.lon.toString() || '' })
                open('pin')
              }}
            >
              {site ? 'Edit arrival zone' : 'Set arrival zone'}
            </button>
            {site && (
              <button className="secondary" onClick={() => open('clear')}>
                Remove zone
              </button>
            )}
          </div>
        </>
      )}
      {!riders.length ? (
        <p>No students are assigned to this stop.</p>
      ) : !fix ? (
        <p>Start a live trip to confirm arrivals, pickups and drop-offs.</p>
      ) : (
        <>
          <p>
            {fix.leg && <strong>{fix.leg === 'pickup' ? 'Pickup' : 'Drop-off'} trip. </strong>}
            Arrival alerts go to families at this stop. Pickup and drop-off updates go only to the selected
            student’s linked parents.
          </p>
          <div className="dispatch-actions">
            {button('arrival')}
            {button('pickup')}
            {button('dropoff')}
          </div>
        </>
      )}
      {dialog === 'pin' ? (
        <Modal title={'Arrival zone · ' + stop.name} close={close}>
          <SubmitForm
            submit="Save zone"
            close={close}
            onSave={async (f) => {
              await write(
                'dispatch',
                {
                  action: 'pin',
                  ...info,
                  lat: Number(f.get('lat')),
                  lon: Number(f.get('lon')),
                  radius: Number(f.get('radius')),
                },
                'POST',
                'Arrival zone saved',
              )
              close()
            }}
          >
            <p>
              This stop location remains saved until you remove it. Automatic alerts use the next live GPS
              reading.
            </p>
            {fix && (
              <button
                type="button"
                className="secondary"
                onClick={() => set({ lat: String(fix.latitude), lon: String(fix.longitude) })}
              >
                Use live position
              </button>
            )}
            <label>
              Latitude
              <input
                required
                type="number"
                min="-90"
                max="90"
                step="any"
                name="lat"
                value={position.lat}
                onChange={(e) => set({ ...position, lat: e.target.value })}
              />
            </label>
            <label>
              Longitude
              <input
                required
                type="number"
                min="-180"
                max="180"
                step="any"
                name="lon"
                value={position.lon}
                onChange={(e) => set({ ...position, lon: e.target.value })}
              />
            </label>
            <label>
              Radius in metres
              <input
                required
                type="number"
                min="50"
                max="1000"
                name="radius"
                defaultValue={site?.radius || 200}
              />
            </label>
          </SubmitForm>
        </Modal>
      ) : dialog === 'clear' ? (
        <Modal title="Remove arrival zone?" close={close}>
          <SubmitForm
            submit="Remove zone"
            danger
            close={close}
            onSave={async () => {
              await write('dispatch', { action: 'clear', ...info }, 'POST', 'Arrival zone removed')
              close()
            }}
          >
            <p>Automated arrival alerts will stop for {stop.name}.</p>
          </SubmitForm>
        </Modal>
      ) : (
        dialog && (
          <Modal title={labels[dialog]} close={close}>
            <SubmitForm
              submit="Record update"
              close={close}
              disabled={!fix || targetTrip !== fix.id}
              onSave={async () => {
                await write(
                  'dispatch',
                  { action: 'trip', event: dialog, ...info, tripId: targetTrip, studentId },
                  'POST',
                  'Trip update recorded',
                )
                close()
              }}
            >
              <p>
                This can notify linked parents immediately. Follow school safety procedures before confirming.
              </p>
              <fieldset className="dispatch-prefs">
                <label>
                  <input type="checkbox" required />
                  {dialog === 'arrival'
                    ? 'I verified the bus is at ' + stop.name + '.'
                    : 'I verified ' +
                      (dialog === 'pickup' ? 'pickup' : 'drop-off') +
                      ' for ' +
                      name(studentId) +
                      ' at ' +
                      stop.name +
                      '.'}
                </label>
              </fieldset>
              {targetTrip !== fix?.id && (
                <p role="alert">This trip is no longer active. Check the latest location.</p>
              )}
            </SubmitForm>
          </Modal>
        )
      )}
    </section>
  )
}
