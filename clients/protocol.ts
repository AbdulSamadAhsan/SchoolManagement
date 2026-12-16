// Shared by the interactive client and headless location worker.
// Never pass cookies, coordinates or the per-trip lease to the WebView.
export const origin = 'https://classwell-school-manager.vercel.app'
export const tripLimit = 2 * 60 * 60 * 1000
export const maxGap = 75000
export const interval = 15000

export type Route = { id: string; name: string; vehicle: string; vehicleId: string }
export type Login = { school: string; email: string; password: string; code: string }
export type Session = { school: string; cookie: string; offset: number; expiresAt: number }
export type Trip = Session & {
  route: Route
  lease: string
  leg: 'pickup' | 'dropoff'
  startedAt: number
  endAt: number
}
export type Fix = {
  timestamp: number
  coords: { latitude: number; longitude: number; accuracy: number | null }
}
type Reply = { status: number; date: string; cookie: string; text: string }
export type Transport = { send(path: string, school: string, cookie: string, body: string): Promise<Reply> }

export function schoolCode(value: string) {
  const code = value.trim().toLowerCase()
  if (code && !/^[a-z][a-z0-9-]{2,31}$/.test(code)) throw new Error('Check the school code.')
  return code
}

export function portalUrl(code: string) {
  const school = schoolCode(code)
  return origin + '/' + (school ? '?school=' + encodeURIComponent(school) : '')
}

export function inPortal(url: string) {
  // Never delegate arbitrary links, local file URLs or new windows to other apps.
  return url === origin || url.startsWith(origin + '/')
}

export function canOfferCheckout(source: string, url: string, isTopFrame: boolean) {
  // Match only a hosted Checkout session. Preserve Stripe's query and fragment verbatim.
  return (
    isTopFrame &&
    inPortal(source) &&
    /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_[A-Za-z0-9_-]+(?:[?#][^\s\\]*)?$/.test(url)
  )
}

function token(header: string, school: string) {
  const name = 'classwell_auth' + (school ? '_' + school : '')
  const value = header.match(new RegExp('(?:^|,\\s*)' + name + '=([a-f0-9]{64})(?=;|$)'))
  if (!value || !/;\s*HttpOnly(?:;|$)/i.test(header) || !/;\s*Secure(?:;|,|$)/i.test(header)) {
    throw new Error('A secure school session could not be established.')
  }
  return name + '=' + value[1]
}

function validRoute(route: Route) {
  return (
    route &&
    /^RTE-\d+$/.test(route.id) &&
    /^VEH-\d+$/.test(route.vehicleId) &&
    typeof route.name === 'string' &&
    typeof route.vehicle === 'string'
  )
}

async function call(transport: Transport, path: string, school: string, cookie: string, data: object) {
  let reply: Reply
  try {
    reply = await transport.send(path, school, cookie, JSON.stringify(data))
  } catch {
    throw new Error('Connection failed. Check your signal and try again.')
  }
  if (reply.status !== 200) {
    if (reply.status === 428) throw new Error('Enter your two-step verification code.')
    if (reply.status === 401) throw new Error('Sign-in failed. Check your details and verification code.')
    if (reply.status === 409) throw new Error('Trip unavailable or expired. Check the route in the portal.')
    if (reply.status === 429) throw new Error('Too many attempts. Wait before trying again.')
    if (reply.status === 403) throw new Error('Access denied. Check your school account.')
    throw new Error('The school could not process the request.')
  }
  return reply
}

export async function logout(transport: Transport, session: Session) {
  await call(transport, 'logout', session.school, session.cookie, {})
}

export async function login(transport: Transport, form: Login) {
  const school = schoolCode(form.school)
  const reply = await call(transport, 'login', school, '', {
    email: form.email.trim(),
    password: form.password,
    role: 'transporter',
    code: form.code.trim(),
  })
  const clock = Date.parse(reply.date)
  const offset = Number.isFinite(clock) ? clock - Date.now() : 0
  const session = { school, cookie: token(reply.cookie, school), offset, expiresAt: 0 }
  try {
    const state = JSON.parse(reply.text)
    if (state.enrollFactor) throw new Error('Set up two-step verification in the portal first.')
    if (state.user?.role !== 'transporter' || !Number.isSafeInteger(state.sessionExpiresAt))
      throw new Error('A transporter account is required.')
    session.expiresAt = state.sessionExpiresAt - offset
    const routes: Route[] = Array.isArray(state.connect?.buses) ? state.connect.buses.filter(validRoute) : []
    if (!routes.length) throw new Error('Your account has no assigned route with a vehicle.')
    return {
      session,
      routes: routes.map(({ id, name, vehicle, vehicleId }) => ({ id, name, vehicle, vehicleId })),
    }
  } catch (error) {
    await logout(transport, session).catch(() => {})
    if (error instanceof SyntaxError) throw new Error('Invalid school response.')
    throw error
  }
}

export function createTrip(
  session: Session,
  route: Route,
  leg: Trip['leg'],
  lease: string,
  now = Date.now(),
): Trip {
  if (!validRoute(route) || !['pickup', 'dropoff'].includes(leg) || !/^[a-f0-9-]{36}$/i.test(lease))
    throw new Error('Choose an assigned route and direction.')
  if (session.expiresAt <= now) throw new Error('Sign in again before starting a trip.')
  return {
    ...session,
    route,
    leg,
    lease,
    startedAt: now,
    endAt: Math.min(now + tripLimit, session.expiresAt),
  }
}

export function expired(trip: Trip, last: number, now = Date.now()) {
  return (
    !Number.isFinite(last) ||
    now >= trip.endAt ||
    now >= trip.startedAt + tripLimit ||
    now - last >= maxGap ||
    now < trip.startedAt - 10000
  )
}

export function latest(fixes: Fix[], previous: number | null, now = Date.now()) {
  let best: Fix | undefined
  for (const fix of fixes) {
    const { latitude, longitude, accuracy } = fix.coords
    if (
      !Number.isFinite(fix.timestamp) ||
      now - fix.timestamp > 40000 ||
      fix.timestamp > now + 5000 ||
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180 ||
      accuracy === null ||
      !Number.isFinite(accuracy) ||
      accuracy < 0
    )
      continue
    if (previous !== null && fix.timestamp - previous < interval) continue
    if (!best || fix.timestamp > best.timestamp) best = fix
  }
  return best
}

export async function sendFix(transport: Transport, trip: Trip, action: 'start' | 'update', fix: Fix) {
  if (!latest([fix], null) || Date.now() >= trip.endAt) throw new Error('A recent GPS reading is required.')
  const { latitude, longitude, accuracy } = fix.coords
  await call(transport, 'tracking/' + trip.route.id, trip.school, trip.cookie, {
    action,
    lease: trip.lease,
    leg: trip.leg,
    vehicleId: trip.route.vehicleId,
    capturedAt: Math.round(fix.timestamp + trip.offset),
    latitude,
    longitude,
    accuracy,
  })
}

export async function release(transport: Transport, trip: Trip) {
  try {
    await call(transport, 'tracking/' + trip.route.id, trip.school, trip.cookie, {
      action: 'stop',
      lease: trip.lease,
    })
  } finally {
    await logout(transport, trip)
  }
}
