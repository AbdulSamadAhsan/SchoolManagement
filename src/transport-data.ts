import { BusFront, Route, UsersRound } from 'lucide-react'
import type { BusRoute, Rider, School, Stop, Student, TransportKind, Vehicle } from './model'

export const sections = {
  routes: {
    label: 'Routes',
    icon: Route,
    tone: 'mint',
    add: 'Add route',
    edit: 'Edit route',
    remove: 'Delete route',
  },
  vehicles: {
    label: 'Vehicles',
    icon: BusFront,
    tone: 'yellow',
    add: 'Add vehicle',
    edit: 'Edit vehicle',
    remove: 'Delete vehicle',
  },
  riders: {
    label: 'Riders',
    icon: UsersRound,
    tone: 'lilac',
    add: 'Assign student',
    edit: 'Edit assignment',
    remove: 'Remove rider',
  },
}

export function timeLabel(time?: string) {
  if (!time) return '—'
  const hour = Number(time.slice(0, 2))
  return (hour % 12 || 12) + time.slice(2) + (hour < 12 ? ' AM' : ' PM')
}

export function routeReadiness(vehicle: Vehicle | undefined, stops: Stop[], count: number) {
  if (!vehicle) return 'Needs vehicle'
  if (!stops.length) return 'Needs stops'
  if (count >= vehicle.capacity) return 'Full'
  return 'Ready'
}

export interface TransportRow {
  id: string
  name: string
  route?: BusRoute
  vehicle?: Vehicle
  stop?: Stop
  student?: Student
  className?: string
  riders: Rider[]
}

export function transportRows(school: School, kind: TransportKind): TransportRow[] {
  const { vehicles = [], routes = [], riders = [] } = school
  const linkedRiders = new Map<string, Rider[]>()
  for (const rider of riders) {
    if (!linkedRiders.has(rider.routeId)) linkedRiders.set(rider.routeId, [])
    linkedRiders.get(rider.routeId)!.push(rider)
  }
  const buses = new Map(vehicles.map((v) => [v.id, v]))
  if (kind === 'routes')
    return routes.map((route) => ({
      id: route.id,
      name: route.name,
      route,
      vehicle: buses.get(route.vehicleId || ''),
      riders: linkedRiders.get(route.id) || [],
    }))
  if (kind === 'vehicles')
    return vehicles.map((vehicle) => {
      const route = routes.find((r) => r.vehicleId === vehicle.id)
      return {
        id: vehicle.id,
        name: vehicle.name,
        vehicle,
        route,
        riders: linkedRiders.get(route?.id || '') || [],
      }
    })
  const students = new Map(school.students.map((s) => [s.id, s]))
  const lines = new Map(routes.map((r) => [r.id, r]))
  return riders.map((rider) => {
    const route = lines.get(rider.routeId)!
    const student = students.get(rider.studentId)!
    const stop = route.stops.find((s) => s.id === rider.stopId)
    return {
      id: student.id,
      name: student.name,
      student,
      route,
      stop,
      vehicle: buses.get(route.vehicleId || ''),
      className: school.classes.find((c) => c.id === student.classId)?.name,
      riders: linkedRiders.get(route.id) || [],
    }
  })
}

export function matchTransport(row: TransportRow, query: string) {
  const { id, name, vehicle, route, stop, className, student } = row
  return [
    id,
    name,
    vehicle?.plate,
    vehicle?.name,
    vehicle?.driver,
    vehicle?.phone,
    route?.name,
    route?.transporter?.name,
    route?.transporter?.phone,
    className,
    ...(student ? [stop?.name] : (route?.stops || []).map((s) => s.name)),
  ]
    .join(' ')
    .toLowerCase()
    .includes(query.toLowerCase().trim())
}
