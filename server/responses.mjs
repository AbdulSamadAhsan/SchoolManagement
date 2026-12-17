import { createHash } from 'node:crypto'
import { RequestError } from './validation.mjs'

export function sendJson(res, status, value, stateRequest) {
  const body = JSON.stringify(value)
  // Compare only the freshly authorized view. The storage ETag belongs to
  // the entire database and cannot validate an individual user's response.
  if (stateRequest && value.user) {
    const tag = 'W/"' + createHash('sha256').update(body).digest('base64url') + '"'
    res.setHeader('ETag', tag)
    if (stateRequest.headers['if-none-match'] === tag) {
      res.writeHead(304, { 'Cache-Control': 'no-store' })
      return res.end()
    }
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(body)
}

const duplicates = {
  'users.email': 'This email is already in use.',
  'classes.name': 'A class with that name already exists.',
  'subjects.name': 'A subject with that name already exists.',
  'subjects.code': 'This subject code is already in use.',
  'vehicles.plate': 'A vehicle with this plate already exists.',
  'routes.name': 'A route with this name already exists.',
  'routes.vehicleId': 'This vehicle is already assigned to another route.',
  'stops.routeId, stops.name': 'Stop names must be unique within a route.',
  'academic_sessions.name': 'An academic session with this name already exists.',
}

export function sendError(res, error) {
  if (error instanceof RequestError) return sendJson(res, error.status, { error: error.message })
  if (error instanceof URIError) return sendJson(res, 400, { error: 'Invalid URL.' })
  if (error.errcode === 787 || (error.errcode === 1811 && error.message.includes('FOREIGN KEY'))) {
    return sendJson(res, 409, { error: 'This record is still in use. Update its linked records first.' })
  }
  if (error.errcode === 2067) {
    const field = error.message.split(': ').at(-1)
    return sendJson(res, 409, { error: duplicates[field] || 'This record already exists.' })
  }
  console.error(error)
  sendJson(res, 500, { error: 'Unable to process this request.' })
}
