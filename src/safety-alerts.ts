import { serverTime, type Page, type School } from './model'

export type Person = { id: string; name: string }
export type Receipt = { id: number; departed: string; name: string; contact: string; seen: string | null }
export type Booking = {
  id: number
  name: string
  phone?: string
  expected: string
  purpose: string
  hostId: string
  host: string
  author: string
  decision: string | null
  reviewed: string | null
  cancelled: string | null
  visitId: string | null
}
export type Referral = {
  id: number
  studentId: string
  name: string
  detail: string
  created: string
  author: string
  owner: string
  reviewer: string
  deadline: string
  closed: string | null
  escalated: string | null
  revision: number
  steps: { id: number; created: string; detail: string; author: string; kind: string }[]
}
type Appointment = {
  id: number
  studentId: string
  name: string
  startsAt: string
  place: string
  duration: number
}
type Medication = {
  id: number
  studentId: string
  name: string
  medication: string
  directions: string
  untilDate: string
  revision: number
}
export type Slot = Omit<Medication, 'directions'> & {
  medicationId: number
  due: string
  given: string | null
  skipped: string | null
  reason: string | null
  recordedBy: string | null
  detail: string | null
  author: string | null
  scheduledBy: string
  status: string
  closedAt: string | null
}
type Assignment = {
  id: number
  studentId: string
  name: string
  title: string
  date: string
  due: string | null
  owner: string | null
  ownerId: string | null
  assignedBy: string | null
  revision: number
}
type Pass = {
  id: number
  stayId: string
  name: string
  studentId: string
  place: string
  due: string
  issued: string
  author: string
  returned: string | null
  receivedBy: string | null
}
export type Care = {
  hosts?: Person[]
  bookings?: Booking[]
  residents?: (Person & { studentId: string })[]
  outings?: Pass[]
  owners?: Person[]
  cases?: Assignment[]
  students?: Person[]
  appointments?: Appointment[]
  medications?: Medication[]
  schedule?: Slot[]
}
export const today = () => new Date(serverTime()).toISOString().slice(0, 10)
export const stamp = (time: string) =>
  new Date(time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
export const due = (s: string) => Date.parse(s) <= serverTime()
export const pending = (d: Slot) => !d.given && !d.skipped && (!d.closedAt || d.closedAt >= d.due)
export const missed = (d: Slot) => pending(d) && Date.parse(d.due) + 15 * 60000 <= serverTime()
export const overdue = (o: Pass) => !o.returned && due(o.due)
export function safetyAlerts(school: School) {
  const items: { page: Page; key: string; label: string; detail: string }[] = []
  function add(page: Page, key: string, label: string, detail: string) {
    items.push({ page, key, label, detail })
  }
  const extras = school.extras
  const care: Care = extras?.followups || {}
  const receipts: Receipt[] = extras?.gate?.receipts || []
  for (const r of receipts)
    if (!r.seen)
      add('gate', 'receipt' + r.id, 'Pickup confirmed · ' + r.name, r.contact + ' · ' + stamp(r.departed))
  for (const o of care.outings || [])
    if (overdue(o)) add('followups', 'pass' + o.id, 'Late return · ' + o.name, 'Expected ' + stamp(o.due))
  for (const d of care.schedule || [])
    if (pending(d) && due(d.due))
      add(
        'followups',
        'dose' + d.id,
        missed(d) ? 'Missed dose follow-up' : 'Dose due',
        d.name + ' · ' + stamp(d.due),
      )
  for (const c of care.cases || [])
    if (c.due && c.due <= today())
      add(
        'followups',
        'case' + c.id + c.revision,
        c.due === today() ? 'Review due today' : 'Discipline review overdue',
        c.name + ' · ' + c.due,
      )
  for (const v of care.bookings || [])
    if (!v.decision && !v.cancelled && v.hostId === school.user.id && v.expected.slice(0, 10) >= today())
      add('followups', 'visit' + v.id, 'Visitor approval requested', v.name + ' · ' + stamp(v.expected))
  const cases: Referral[] = extras?.safeguarding?.cases || []
  for (const c of cases)
    if (!c.closed && (c.escalated || due(c.deadline)))
      add('safeguarding', 'referral' + c.id, 'Escalated referral', 'Review case #' + c.id)
  return items
}
