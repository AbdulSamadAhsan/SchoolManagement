import { nextId } from './database.mjs'
import { field, RequestError } from './validation.mjs'

// Derive a rider's route from the assigned stop, so the two cannot disagree.
const riderQuery = `
  SELECT r.studentId, s.routeId, r.stopId
  FROM riders r JOIN stops s ON s.id = r.stopId
`

export function readTransport(db, user) {
  if (!user?.id || !['admin', 'transporter'].includes(user.role))
    throw new RequestError('Access denied.', 403)
  const transporterId = user.role === 'transporter' ? user.id : undefined
  // Scope routes, stops, vehicles and riders before returning any passenger data.
  const query = (sql, column, order) =>
    transporterId
      ? db
          .prepare(
            sql +
              ' WHERE ' +
              column +
              ' IN (SELECT routeId FROM active_transporters WHERE userId=?) ORDER BY ' +
              order,
          )
          .all(transporterId)
      : db.prepare(sql + ' ORDER BY ' + order).all()
  const routes = query('SELECT id,name,vehicleId FROM routes', 'id', 'rowid')
  // The person on duty can differ from the driver's name saved on the vehicle.
  // Use the live assignment, including temporary cover, without sharing account profiles.
  if (routes.length && !user.id.startsWith('OFC-')) {
    const contacts = db
      .prepare(
        `
      SELECT t.routeId,u.name,a.phone,s.id IS NOT NULL AS onShift
      FROM active_transporters t JOIN users u ON u.id=t.userId
      JOIN transporter_accounts a ON a.userId=t.userId
      LEFT JOIN active_shifts s ON s.routeId=t.routeId AND s.driverId=t.userId
      WHERE ? IS NULL OR t.userId=?`,
      )
      .all(transporterId ?? null, transporterId ?? null)
    const byRoute = new Map(routes.map((route) => [route.id, route]))
    for (const { routeId, name, phone, onShift } of contacts) {
      const route = byRoute.get(routeId)
      if (route) route.transporter = { name, phone, onShift: !!onShift }
    }
  }
  const vehicles = transporterId
    ? db
        .prepare(
          `SELECT v.id,v.name,v.plate,v.capacity,v.driver,v.phone FROM vehicles v
    JOIN routes r ON r.vehicleId=v.id JOIN active_transporters t ON t.routeId=r.id WHERE t.userId=? ORDER BY v.rowid`,
        )
        .all(transporterId)
    : db.prepare('SELECT id,name,plate,capacity,driver,phone FROM vehicles ORDER BY rowid').all()
  const stops = query('SELECT routeId,id,name,pickup,dropoff FROM stops', 'routeId', 'routeId,position')
  const grouped = new Map(routes.map((route) => [route.id, []]))
  for (const { routeId, ...stop } of stops) grouped.get(routeId).push(stop)
  for (const route of routes) route.stops = grouped.get(route.id)
  const riders = query(riderQuery, 's.routeId', 'r.rowid')
  return { vehicles, routes, riders }
}

function findVehicle(db, id) {
  const vehicle = db.prepare('SELECT * FROM vehicles WHERE id=?').get(id)
  if (!vehicle) throw new RequestError('Vehicle not found.', 404)
  return vehicle
}

function findRoute(db, id) {
  const route = db.prepare('SELECT * FROM routes WHERE id=?').get(id)
  if (!route) throw new RequestError('Route not found.', 404)
  return route
}

function occupancy(db, routeId) {
  return db
    .prepare(
      `
    SELECT count(*) AS seats FROM riders r
    JOIN stops s ON s.id=r.stopId WHERE s.routeId=?
  `,
    )
    .get(routeId).seats
}

function editVehicle(db, method, id, input) {
  const current = id && findVehicle(db, id)
  const route = current && db.prepare('SELECT id FROM routes WHERE vehicleId=?').get(id)
  if (method === 'DELETE') {
    if (route) throw new RequestError('Remove the vehicle from its route before deleting it.', 409)
    db.prepare('DELETE FROM vehicles WHERE id=?').run(id)
    return { name: current.name, action: 'was removed from the fleet' }
  }

  const data = { ...current, ...input }
  const name = field(data.name, 'Vehicle name', true)
  const plate = field(data.plate, 'License plate', true)
  const driver = field(data.driver, 'Driver')
  const phone = field(data.phone, 'Phone')
  const capacity = data.capacity
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
    throw new RequestError('Capacity must be a whole number from 1 to 200.')
  }
  if (route && occupancy(db, route.id) > capacity) {
    throw new RequestError('Capacity cannot be lower than the number of assigned riders.', 409)
  }
  if (current) {
    db.prepare('UPDATE vehicles SET name=?,plate=?,capacity=?,driver=?,phone=? WHERE id=?').run(
      name,
      plate,
      capacity,
      driver,
      phone,
      id,
    )
  } else {
    db.prepare('INSERT INTO vehicles (id,name,plate,capacity,driver,phone) VALUES (?,?,?,?,?,?)').run(
      nextId(db, 'vehicle'),
      name,
      plate,
      capacity,
      driver,
      phone,
    )
  }
  return { name, action: current ? 'was updated' : 'was added to the fleet' }
}

function stopTime(value) {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new RequestError('Use 24-hour HH:MM times for pickup and drop-off.')
  }
  return value
}

function replaceStops(db, routeId, stops) {
  if (!Array.isArray(stops)) throw new RequestError('Provide a list of stops.')
  const existing = new Map(
    db
      .prepare('SELECT id,pickup,dropoff FROM stops WHERE routeId=?')
      .all(routeId)
      .map((s) => [s.id, s]),
  )
  const occupied = new Set(
    db
      .prepare(
        `
    SELECT DISTINCT s.id FROM stops s JOIN riders r ON r.stopId=s.id WHERE s.routeId=?
  `,
      )
      .all(routeId)
      .map((s) => s.id),
  )
  // The rider FK is checked at commit. Replacing the complete ordered list lets
  // stops swap names or positions while keeping riders on their original IDs.
  db.prepare('DELETE FROM stops WHERE routeId=?').run(routeId)
  const add = db.prepare('INSERT INTO stops (id,routeId,position,name,pickup,dropoff) VALUES (?,?,?,?,?,?)')
  const names = new Set()
  for (const [position, stop] of stops.entries()) {
    if (!stop || typeof stop !== 'object' || Array.isArray(stop)) throw new RequestError('Invalid stop.')
    const current = existing.get(stop.id)
    if (stop.id !== undefined && !current)
      throw new RequestError('Invalid or duplicate stop ID for this route.')
    const name = field(stop.name, 'Stop name', true)
    const key = name.normalize().toLowerCase()
    if (names.has(key)) throw new RequestError('Stop names must be unique within a route.', 409)
    names.add(key)
    const pickup = stopTime(stop.pickup === undefined ? current?.pickup : stop.pickup)
    const dropoff = stopTime(stop.dropoff === undefined ? current?.dropoff : stop.dropoff)
    if (pickup && dropoff && pickup >= dropoff) {
      throw new RequestError('Pickup must be earlier than drop-off at ' + name + '.')
    }
    const id = current?.id ?? nextId(db, 'stop')
    existing.delete(id)
    occupied.delete(id)
    add.run(id, routeId, position, name, pickup, dropoff)
  }
  if (occupied.size) throw new RequestError('Move or remove riders before deleting their stop.', 409)
}

function editRoute(db, method, id, input) {
  const current = id && findRoute(db, id)
  const seats = current ? occupancy(db, id) : 0
  if (method === 'DELETE') {
    if (seats) throw new RequestError('Move or remove riders before deleting this route.', 409)
    db.prepare('DELETE FROM routes WHERE id=?').run(id)
    return { name: current.name, action: 'was removed from transport routes' }
  }

  const data = { ...current, ...input }
  const name = field(data.name, 'Route name', true)
  const vehicleId = field(data.vehicleId, 'Vehicle ID') || null
  if (!vehicleId && seats) throw new RequestError('A route with riders must have a vehicle.', 409)
  if (vehicleId && findVehicle(db, vehicleId).capacity < seats) {
    throw new RequestError('This vehicle does not have enough seats for the assigned riders.', 409)
  }
  if (current) {
    db.prepare('UPDATE routes SET name=?,vehicleId=? WHERE id=?').run(name, vehicleId, id)
  } else {
    id = nextId(db, 'route')
    db.prepare('INSERT INTO routes (id,name,vehicleId) VALUES (?,?,?)').run(id, name, vehicleId)
  }
  if (input.stops !== undefined) replaceStops(db, id, input.stops)
  return { name, action: current ? 'was updated' : 'was added as a transport route' }
}

function editRider(db, method, id, input) {
  const studentId = id || field(input.studentId, 'Student ID', true)
  if (id && input.studentId !== undefined && input.studentId !== id) {
    throw new RequestError('An assignment cannot be transferred to another student.')
  }
  const student = db.prepare("SELECT name FROM users WHERE id=? AND role='student'").get(studentId)
  if (!student) throw new RequestError('Student not found.', 404)
  const current = db.prepare(riderQuery + ' WHERE r.studentId=?').get(studentId)
  if (id && !current) throw new RequestError('Rider assignment not found.', 404)
  if (!id && current) throw new RequestError('This student is already assigned to a route.', 409)
  if (method === 'DELETE') {
    db.prepare('DELETE FROM riders WHERE studentId=?').run(studentId)
    return { name: student.name, action: 'was removed from ' + findRoute(db, current.routeId).name }
  }

  const data = { ...current, ...input }
  if (db.prepare('SELECT 1 FROM inactive_students WHERE studentId=?').get(studentId))
    throw new RequestError('Only active students can ride the bus.', 409)
  const route = findRoute(db, field(data.routeId, 'Route ID', true))
  const stopId = field(data.stopId, 'Stop ID', true)
  const stop = db.prepare('SELECT name FROM stops WHERE id=? AND routeId=?').get(stopId, route.id)
  if (!stop) throw new RequestError('Choose a stop on the selected route.')
  if (!route.vehicleId) throw new RequestError('Assign a vehicle to this route before adding riders.', 409)
  if (current?.routeId !== route.id && occupancy(db, route.id) >= findVehicle(db, route.vehicleId).capacity) {
    throw new RequestError('This route has no available seats.', 409)
  }
  if (current) db.prepare('UPDATE riders SET stopId=? WHERE studentId=?').run(stopId, studentId)
  else db.prepare('INSERT INTO riders (studentId,stopId) VALUES (?,?)').run(studentId, stopId)
  return { name: student.name, action: 'was assigned to ' + route.name + ' at ' + stop.name }
}

// Called inside the same write transaction as the admin activity entry.
export function editTransport(db, method, collection, id, input) {
  if (collection === 'vehicles') return editVehicle(db, method, id, input)
  if (collection === 'routes') return editRoute(db, method, id, input)
  if (collection === 'riders') return editRider(db, method, id, input)
  throw new RequestError('Unknown transport record.', 404)
}
