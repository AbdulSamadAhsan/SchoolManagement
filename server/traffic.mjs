// Keep only short-lived durations and a stop-plan digest. No second GPS trail.
import { createHash } from 'node:crypto'
import { services } from './school-scope.mjs'
export const schema = `
CREATE TABLE IF NOT EXISTS traffic_times (
  tripId TEXT PRIMARY KEY REFERENCES bus_positions(id) ON DELETE CASCADE,
  requested INTEGER NOT NULL, plan TEXT NOT NULL, asOf INTEGER, seconds TEXT
);
`
export function trafficEnabled(db) {
  const env = services(db)
  return (
    env.TRAFFIC_ENABLED === 'true' &&
    Boolean(env.GOOGLE_ROUTES_API_KEY) &&
    db.prepare('SELECT mode FROM school').get().mode === 'live'
  )
}
const identity = (leg, ordered) =>
  createHash('sha256')
    .update(JSON.stringify([leg, ordered.map((p) => [p.id, p.lat, p.lon])]))
    .digest('hex')
const point = ({ lat, lon }) => ({ location: { latLng: { latitude: lat, longitude: lon } } })
export function applyTraffic(db, fix, leg, plan, stops) {
  if (!fix || !plan.pinned || !trafficEnabled(db)) return
  const cache = db
    .prepare('SELECT * FROM traffic_times WHERE tripId=? AND asOf>?')
    .get(fix.id, Date.now() - 75000)
  if (!cache) return
  const ordered = plan.visits.map((v) => stops.find((s) => s.id === v.id))
  if (identity(leg, ordered) !== cache.plan) return
  const legs = JSON.parse(cache.seconds)
  if (legs.length !== ordered.length) return
  let total = 0
  for (const [i, seconds] of legs.entries()) {
    total += seconds
    plan.visits[i].eta = Math.ceil(total / 60)
    plan.visits[i].asOf = cache.asOf
    total += 120
  }
  plan.trafficAt = cache.asOf
}
export async function refreshTraffic(db, routeId, leg, visits, send = fetch) {
  if (!trafficEnabled(db) || !leg) return
  const now = Date.now()
  const fix = db
    .prepare(
      `SELECT b.id,b.latitude lat,b.longitude lon,b.updatedAt FROM current_bus_positions b
    JOIN fleet_sessions f ON f.tripId=b.id WHERE b.routeId=? AND f.leg=? AND b.accuracy<=500 AND b.updatedAt>? AND b.startedAt>?`,
    )
    .get(routeId, leg, now - 75000, now - 7200000)
  if (!fix) return
  const active = visits.filter((v) => !v.done)
  if (!active.length || active.length > 26) return
  const stops = db.prepare('SELECT stopId id,lat,lon FROM dispatch_sites WHERE routeId=?').all(routeId)
  const ordered = active.map((v) => stops.find((s) => s.id === v.id))
  if (ordered.some((s) => !s || !Number.isFinite(s.lat) || !Number.isFinite(s.lon))) return
  const plan = identity(leg, ordered)
  const claimed = db
    .prepare(
      `INSERT INTO traffic_times(tripId,requested,plan) VALUES(?,?,?)
  ON CONFLICT(tripId) DO UPDATE SET requested=excluded.requested,plan=excluded.plan,asOf=NULL,seconds=NULL
  WHERE traffic_times.requested <= ?`,
    )
    .run(fix.id, now, plan, now - 60000)
  if (!claimed.changes) return
  try {
    const response = await send('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': services(db).GOOGLE_ROUTES_API_KEY,
        'X-Goog-FieldMask': 'routes.legs.duration,fallbackInfo',
      },
      body: JSON.stringify({
        origin: point(fix),
        destination: point(ordered.at(-1)),
        intermediates: ordered.slice(0, -1).map(point),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
      }),
    })
    if (!response.ok) return
    const data = await response.json()
    const legs = data?.routes?.[0]?.legs
    if (data.fallbackInfo || !Array.isArray(legs) || legs.length !== active.length) return
    const seconds = legs.map((l) =>
      /^\d+(\.\d+)?s$/.test(l?.duration) ? Number(l.duration.slice(0, -1)) : NaN,
    )
    if (seconds.some((s) => !Number.isFinite(s) || s > 86400)) return
    db.prepare('UPDATE traffic_times SET asOf=?,seconds=? WHERE tripId=? AND requested=?').run(
      fix.updatedAt,
      JSON.stringify(seconds),
      fix.id,
      now,
    )
  } catch {
    // A timeout or invalid response must not interrupt a trip.
  }
}
