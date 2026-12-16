import { useState } from 'react'
import { BusFront, Clock3, MapPin, MessageSquareText, Plus, Search, Wrench } from 'lucide-react'
import { SubmitForm } from './forms'
import type { Actions, BusRoute } from './model'
import { Empty, Modal } from './ui'
import './transport-reports.css'

const categories = { Delay: Clock3, 'Vehicle issue': Wrench, 'Route issue': MapPin, Other: MessageSquareText }
const tones = { Open: 'yellow', 'In review': 'blue', Resolved: 'mint' }
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface TransportReport {
  id: string
  routeId: string
  routeName: string
  vehicleName: string | null
  plate: string | null
  reporterName: string
  reporterId: string
  category: keyof typeof categories
  details: string
  status: keyof typeof tones
  note: string
  createdAt: string
  updatedAt: string | null
  revision: number
}

export interface TransportReportsState {
  transportReports?: TransportReport[]
}

function selectedRoute(routes: BusRoute[]) {
  try {
    const selected = sessionStorage.getItem('classwell-bus-route')
    if (selected && routes.some((route) => route.id === selected)) return selected
  } catch {
    // Session storage can be unavailable in private browsing.
  }
  return routes.length === 1 ? routes[0].id : ''
}

function ReportSummary({ report, admin }: { report: TransportReport; admin: boolean }) {
  return (
    <div className="route-report-summary">
      <h3>
        {report.category} · {report.routeName}
      </h3>
      <small>
        {[
          report.id,
          admin && report.reporterName,
          report.vehicleName,
          report.plate,
          date.format(new Date(report.createdAt)),
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
      <p>{report.details}</p>
    </div>
  )
}

export function TransportReports({ school, write }: Actions) {
  const [dialog, setDialog] = useState<TransportReport | 'new' | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const { transportReports: reports, routes = [], vehicles = [] } = school
  const admin = school.user.role === 'admin'
  if (!reports || (!admin && school.user.role !== 'transporter')) return null
  const unassigned = !admin && !routes.length
  const search = query.trim().toLowerCase()
  const visible = reports.filter(
    (r) =>
      (!status || r.status === status) &&
      [r.id, r.category, r.routeName, r.vehicleName, r.plate, r.reporterName, r.details, r.note]
        .join(' ')
        .toLowerCase()
        .includes(search),
  )
  const close = () => setDialog(null)
  function clearFilters() {
    setQuery('')
    setStatus('')
  }
  return (
    <>
      <div className="page-head">
        <h1>Transport reports</h1>
        {!admin && !unassigned && (
          <button className="primary" onClick={() => setDialog('new')}>
            <Plus />
            New report
          </button>
        )}
      </div>
      <section className="panel route-reports" aria-label="Report history">
        {!reports.length ? (
          <div className="empty">
            <span className="round-icon tone mint">
              <BusFront size={19} />
            </span>
            <b>{unassigned ? 'No assigned routes' : 'No reports yet'}</b>
            <span>
              {unassigned
                ? 'Contact the school office to get a route assignment.'
                : admin
                  ? 'Reports from your transporters will appear here for review.'
                  : 'Report a delay, vehicle problem or route issue and check the school’s response here.'}
            </span>
          </div>
        ) : (
          <div className="toolbar">
            <label className="filter-search">
              <Search size={18} />
              <input
                type="search"
                value={query}
                aria-label="Search reports"
                placeholder="Search reports…"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <select value={status} aria-label="Filter by status" onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses ({reports.length})</option>
              {Object.keys(tones).map((label) => (
                <option key={label} value={label}>
                  {label} ({reports.filter((r) => r.status === label).length})
                </option>
              ))}
            </select>
          </div>
        )}
        {!!reports.length && !visible.length && (
          <Empty title="No matching reports">
            <button className="text-btn" onClick={clearFilters}>
              Clear filters
            </button>
          </Empty>
        )}
        {visible.map((report) => {
          const Icon = categories[report.category]
          return (
            <article key={report.id}>
              <span className="entry-icon tone mint">
                <Icon size={19} />
              </span>
              <div>
                <ReportSummary report={report} admin={admin} />
                {report.updatedAt && (
                  <div className="route-report-response">
                    <small>School response · {date.format(new Date(report.updatedAt))}</small>
                    <p>{report.note}</p>
                  </div>
                )}
              </div>
              <span className={'route-report-status tone ' + tones[report.status]}>{report.status}</span>
              {admin && report.status !== 'Resolved' && (
                <button className="text-btn" onClick={() => setDialog(report)}>
                  Review
                </button>
              )}
            </article>
          )
        })}
      </section>
      {dialog === 'new' && (
        <Modal title="New route report" close={close}>
          <SubmitForm
            close={close}
            submit="Submit report"
            onSave={async (data) => {
              const route = routes.find((r) => r.id === data.get('routeId'))
              await write(
                'transportreports',
                { ...Object.fromEntries(data), vehicleId: route?.vehicleId },
                'POST',
                'Report sent to the school',
              )
              clearFilters()
              close()
            }}
          >
            <label>
              Route
              <select name="routeId" aria-label="Route" required defaultValue={selectedRoute(routes)}>
                <option value="">Choose a route</option>
                {routes.map((route) => {
                  const bus = vehicles.find((v) => v.id === route.vehicleId)
                  return (
                    <option key={route.id} value={route.id}>
                      {[route.name, bus?.name, bus?.plate].filter(Boolean).join(' · ')}
                    </option>
                  )
                })}
              </select>
            </label>
            <label>
              Category
              <select name="category" aria-label="Category" required data-focus>
                {Object.keys(categories).map((category) => (
                  <option key={category}>{category}</option>
                ))}
              </select>
            </label>
            <label>
              Details
              <textarea
                className="route-report-text"
                name="details"
                maxLength={1000}
                rows={4}
                required
                placeholder="What happened? Include the stop and expected delay if known."
              />
            </label>
            <small>Send reports only when safely parked. For urgent help, call the school directly.</small>
          </SubmitForm>
        </Modal>
      )}
      {dialog && dialog !== 'new' && (
        <Modal title="Review report" close={close}>
          <SubmitForm
            close={close}
            submit="Save response"
            onSave={async (data) => {
              await write(
                'transportreports/' + dialog.id,
                { ...Object.fromEntries(data), revision: dialog.revision },
                'PATCH',
                'Response saved',
              )
              close()
            }}
          >
            <ReportSummary report={dialog} admin />
            <label>
              Status
              <select name="status" aria-label="Status" required data-focus>
                <option>In review</option>
                <option>Resolved</option>
              </select>
            </label>
            <label>
              Response
              <textarea
                className="route-report-text"
                name="note"
                maxLength={1000}
                rows={4}
                required
                defaultValue={dialog.note}
                placeholder="Describe the next step or how the issue was resolved."
              />
            </label>
            <small>
              The transporter can see your latest response while assigned to this route. Resolving a report
              closes it.
            </small>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}
