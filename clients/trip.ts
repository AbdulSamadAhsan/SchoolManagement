import { requireNativeModule } from 'expo'
import { randomUUID } from 'expo-crypto'
import * as Location from 'expo-location'
import * as SecureStore from 'expo-secure-store'
import * as TaskManager from 'expo-task-manager'
import { AppState, PermissionsAndroid, Platform } from 'react-native'
import {
  createTrip,
  expired,
  interval,
  latest,
  release,
  sendFix,
  type Route,
  type Session,
  type Transport,
  type Trip,
} from './protocol'

export const transport = requireNativeModule<Transport>('ClasswellTransport')
const task = 'classwell-active-bus'
const key = 'classwell.trip.v1'
const lastKey = 'classwell.last.v1'
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
let pending = Promise.resolve()

// Serialize foreground stop, status checks, and batches of background readings.
// A late callback cannot recreate a deleted session or start a new trip.
function enqueue<T>(fn: () => Promise<T>) {
  const result = pending.then(fn)
  pending = result.then(
    () => {},
    () => {},
  )
  return result
}

async function current() {
  const data = await SecureStore.getItemAsync(key)
  if (!data) return null
  const trip: Trip = JSON.parse(data)
  const last = Number(await SecureStore.getItemAsync(lastKey))
  return { trip, last }
}
async function stopLocation() {
  if (await Location.hasStartedLocationUpdatesAsync(task)) await Location.stopLocationUpdatesAsync(task)
}
async function end(trip?: Trip) {
  // Erase local authorization first, so a disconnected device stops collecting
  // and never replays a backlog. A missed stop expires on the server in 75 s.
  try {
    await SecureStore.deleteItemAsync(key)
    await SecureStore.deleteItemAsync(lastKey)
  } finally {
    try {
      await stopLocation()
    } finally {
      if (trip) await release(transport, trip)
    }
  }
}

export function stop() {
  return enqueue(async () => {
    let active: Awaited<ReturnType<typeof current>> = null
    try {
      active = await current()
    } finally {
      await end(active?.trip)
    }
  })
}

export function status() {
  return enqueue(async () => {
    const active = await current()
    if (!active) {
      await stopLocation()
      return null
    }
    if (expired(active.trip, active.last) || !(await Location.hasStartedLocationUpdatesAsync(task))) {
      await end(active.trip)
      return null
    }
    const { route, endAt, leg } = active.trip
    return { route, endAt, leg, last: active.last }
  })
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(task, async ({ data, error }) => {
  return enqueue(async () => {
    let active: Awaited<ReturnType<typeof current>> = null
    try {
      active = await current()
      if (!active) {
        await stopLocation()
        return
      }
      const { trip, last } = active
      if (error || expired(trip, last)) throw new Error('Trip expired')
      const fix = latest(data.locations, last)
      if (!fix) return
      await sendFix(transport, trip, 'update', fix)
      await SecureStore.setItemAsync(lastKey, String(fix.timestamp), options)
    } catch {
      // Fail closed on a revoked assignment, permission, stale trip or network
      // error. Recovery requires the driver to consent to a fresh trip.
      await end(active?.trip).catch(() => {})
    }
  })
})

export async function authorize() {
  if (!(await Location.hasServicesEnabledAsync())) throw new Error('Turn on device location first.')
  if (!(await Location.requestForegroundPermissionsAsync()).granted)
    throw new Error('Location access is needed to share this trip.')
  if (!(await Location.requestBackgroundPermissionsAsync()).granted)
    throw new Error('Allow background location in Settings to start a background trip.')
  if (Platform.OS === 'android' && Platform.Version >= 33) {
    // Android always shows foreground services in Task Manager. Request the
    // notification permission so the trip is also visible in the drawer.
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
  }
  if (!(await TaskManager.isAvailableAsync()))
    throw new Error('Background location is unavailable on this device.')
}

async function firstFix() {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('GPS timed out. Check reception.')), 25000)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

export async function start(session: Session, route: Route, leg: Trip['leg']) {
  const fix = await firstFix()
  return enqueue(async () => {
    if (AppState.currentState !== 'active') throw new Error('Open Classwell before starting a trip.')
    if (await current()) throw new Error('A trip is already active on this device.')
    const trip = createTrip(session, route, leg, randomUUID())
    try {
      await sendFix(transport, trip, 'start', fix)
      await SecureStore.setItemAsync(lastKey, String(fix.timestamp), options)
      await SecureStore.setItemAsync(key, JSON.stringify(trip), options)
      await Location.startLocationUpdatesAsync(task, {
        accuracy: Location.Accuracy.High,
        timeInterval: interval,
        distanceInterval: 0,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        activityType: Location.ActivityType.AutomotiveNavigation,
        ...(Platform.OS === 'android' && {
          foregroundService: {
            notificationTitle: 'Classwell bus location is live',
            notificationBody: 'Open Classwell to stop sharing this trip.',
            killServiceOnDestroy: true,
          },
        }),
      })
    } catch (error) {
      await end(trip).catch(() => {})
      throw error
    }
  })
}
