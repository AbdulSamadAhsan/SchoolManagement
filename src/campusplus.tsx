import { useState, type ReactNode } from 'react'
import {
  Activity,
  CalendarDays,
  ClipboardCheck,
  FlaskConical,
  Headset,
  Laptop,
  MapPin,
  PackageSearch,
  Plus,
  Search,
  Trophy,
  Users,
  Utensils,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import type { Actions } from './model'
import { displayAmount, displayDate, parseAmount } from './billing'
import { Empty, Modal } from './ui'
import { SubmitForm } from './forms'
import './campusplus.css'

type Identity = { id: string; name: string }
type Base = { manage: boolean; today: string; currency: string }
type Props<T> = Pick<Actions, 'school' | 'write'> & { page: string; data: T & Base }
type Field = {
  name: string
  label: string
  type?: 'text' | 'time' | 'date' | 'number' | 'money' | 'long'
  options?: (Identity | string)[]
  value?: string | number
  optional?: boolean
  min?: number | string
  max?: number | string
  hint?: string
}
type Prompt = {
  title: string
  action: string
  message?: string
  fields?: Field[]
  context?: ReactNode
  payload?: object
  submit?: string
  warning?: boolean
}
type Row = {
  id: string
  title: string
  sub?: string
  body?: ReactNode
  badge?: string
  actions?: ReactNode
  foot?: ReactNode
}
type Tab = { name: string; rows: Row[]; hint: string; icon: LucideIcon; create?: ReactNode }
type Action = (label: string, dialog: Prompt, primary?: boolean) => ReactNode
const text = (name: string, label: string, extra: Partial<Field> = {}): Field => ({ name, label, ...extra })
const long = (name: string, label: string, hint?: string) => text(name, label, { type: 'long', hint })
const day = (name: string, label: string, value: string, limits: Partial<Field> = {}) =>
  text(name, label, { type: 'date', value, ...limits })
const number = (name: string, label: string, value = 1, min = 1, max = 100000) =>
  text(name, label, { type: 'number', value, min, max })
const money = (name: string, label: string, value?: number, optional = false) =>
  text(name, label, { type: 'money', value: value == null ? '' : (value / 100).toFixed(2), optional })
const options = (name: string, label: string, items: (Identity | string)[], extra: Partial<Field> = {}) =>
  text(name, label, { options: items, ...extra })
const people = (rows: Identity[]) => rows.map((r) => ({ ...r, name: r.name + ' · ' + r.id }))
const item = (rows: Identity[], id: string) => rows.find((r) => r.id === id)?.name
const date = (iso: string) => displayDate(iso.slice(0, 10))
const join = (...parts: (string | undefined | false | number)[]) => parts.filter(Boolean).join(' · ')
const price = (currency: string, value: number) => (currency ? currency + ' ' : '') + displayAmount(value)
function FormField({ field: f }: { field: Field }) {
  const props = { name: f.name, defaultValue: f.value, required: !f.optional }
  return (
    <label>
      {f.label}
      {f.optional && <span className="muted"> (optional)</span>}
      {f.options ? (
        <select {...props}>
          {(f.optional || f.options.length !== 1) && (
            <option value="">{f.optional ? 'None' : 'Choose…'}</option>
          )}
          {f.options.map((o) =>
            typeof o === 'string' ? (
              <option key={o}>{o}</option>
            ) : (
              <option value={o.id} key={o.id}>
                {o.name}
              </option>
            ),
          )}
        </select>
      ) : (
        <input
          {...props}
          type={f.type === 'money' ? 'number' : f.type === 'long' ? 'text' : f.type}
          min={f.type === 'money' ? 0 : f.min}
          max={f.max}
          step={f.type === 'money' ? '0.01' : undefined}
          maxLength={f.type === 'long' ? 450 : !f.type && typeof f.max === 'number' ? f.max : 120}
        />
      )}
      {f.hint && <small>{f.hint}</small>}
    </label>
  )
}
function useDialog({ write, page }: Pick<Props<unknown>, 'write' | 'page'>) {
  const [dialog, open] = useState<Prompt>()
  const close = () => open(undefined)
  const action: Action = (label, prompt, primary = false) => (
    <button className={primary ? 'primary' : 'secondary'} onClick={() => open(prompt)}>
      {primary && <Plus size={16} />}
      {label}
    </button>
  )
  const modal = dialog && (
    <Modal title={dialog.title} close={close}>
      <SubmitForm
        submit={dialog.submit || 'Save'}
        danger={dialog.warning}
        close={close}
        onSave={async (values) => {
          const input: Record<string, unknown> = { page, action: dialog.action, ...dialog.payload }
          for (const field of dialog.fields || []) {
            const value = values.get(field.name)
            if (field.type === 'money')
              input[field.name] = value === '' && field.optional ? null : parseAmount(value)
            else if (field.type === 'number' || field.name === 'active') input[field.name] = Number(value)
            else input[field.name] = value
          }
          await write('extensions', input, 'POST', dialog.message || 'Changes saved')
          close()
        }}
      >
        {dialog.context && <div className="cp-context">{dialog.context}</div>}
        {dialog.fields?.map((field) => (
          <FormField field={field} key={field.name} />
        ))}
      </SubmitForm>
    </Modal>
  )
  return { action, modal }
}
function Desk({
  title,
  intro,
  tabs,
  children,
  modal,
}: {
  title: string
  intro: string
  tabs: Tab[]
  children?: ReactNode
  modal: ReactNode
}) {
  const [selected, set] = useState('')
  const [search, filter] = useState('')
  const [shown, show] = useState(25)
  const tab = tabs.find((t) => t.name === selected) || tabs[0]
  const rows = tab.rows.filter((r) =>
    join(r.id, r.title, r.sub, r.badge, typeof r.body === 'string' && r.body)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  const Icon = tab.icon
  return (
    <div className="cp-desk">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p className="date">{intro}</p>
        </div>
        {tab.create}
      </div>
      {children}
      <section className="panel">
        <div className="cp-toolbar">
          <div className="cp-tabs">
            {tabs.map((t) => (
              <button
                key={t.name}
                aria-pressed={t === tab}
                onClick={() => {
                  set(t.name)
                  filter('')
                  show(25)
                }}
              >
                <t.icon size={16} />
                {t.name}
                <span>{t.rows.length}</span>
              </button>
            ))}
          </div>
          <label className="filter-search">
            <Search size={16} />
            <input
              type="search"
              aria-label={'Search ' + tab.name}
              placeholder="Search"
              value={search}
              onChange={(e) => {
                filter(e.target.value)
                show(25)
              }}
            />
          </label>
        </div>
        {!rows.length && (
          <Empty
            title={search ? 'No matching records' : 'No ' + tab.name.toLowerCase() + ' yet'}
            hint={search ? 'Try a different name or status.' : tab.hint}
          />
        )}
        {rows.slice(0, shown).map((row) => (
          <article className="cp-entry" key={row.id}>
            <div className="cp-main">
              <span className="tone mint entry-icon" aria-hidden>
                <Icon size={18} />
              </span>
              <div className="cp-copy">
                <b>{row.title}</b>
                {row.sub && <small>{row.sub}</small>}
                {row.body && <div className="cp-body">{row.body}</div>}
              </div>
              {row.badge && (
                <span
                  className={
                    'tone cp-badge ' +
                    (/Urgent|Repair|Declined|Overdue|Refunded|Sold out|Cancelled/.test(row.badge)
                      ? 'pink'
                      : /Open|Scheduled|Requested|Pending|Review|Paid|Issued/.test(row.badge)
                        ? 'blue'
                        : 'mint')
                  }
                >
                  {row.badge}
                </span>
              )}
              {row.actions && <div className="cp-buttons">{row.actions}</div>}
            </div>
            {row.foot}
          </article>
        ))}
        {rows.length > shown && (
          <div className="cp-toolbar">
            <small>
              Showing {shown} of {rows.length}
            </small>
            <button className="secondary" onClick={() => show(shown + 25)}>
              Show more
            </button>
          </div>
        )}
      </section>
      {modal}
    </div>
  )
}

type Service = {
  cases: (Identity & {
    location: string
    details: string
    priority: string
    reporter: string
    status: string
    contractorId: string
    created: string
    revision: number
  })[]
  devices: (Identity & {
    tag: string
    person: string
    due: string
    issued: string
    returned?: string
    status: string
    revision: number
  })[]
  updates: { target: string; created: string; status: string; note: string }[]
  inspections: (Identity & {
    location: string
    due: string
    status: string
    report: string
    completed: string
    caseId: string
  })[]
  contractors: (Identity & { trade: string; contact: string; active: number })[]
  inventory: (Identity & { location: string; quantity: number })[]
  borrowers: Identity[]
}
function Services(props: Props<Service>) {
  const { page, data } = props
  const {
    manage,
    cases,
    devices,
    updates,
    inspections = [],
    contractors = [],
    inventory = [],
    borrowers = [],
    today,
  } = data
  const facilities = page === 'facilities'
  const { modal, action } = useDialog(props)
  const byTarget = new Map<string, Service['updates']>()
  for (const update of updates) {
    if (!byTarget.has(update.target)) byTarget.set(update.target, [])
    byTarget.get(update.target)!.push(update)
  }
  function history(id: string) {
    const list = byTarget.get(id) || []
    return list.length ? (
      <details className="cp-history">
        <summary>
          {list.length === 1 ? '1 update' : list.length + ' updates'} · {list[0].note}
        </summary>
        {list.map((u, i) => (
          <p key={i}>
            {date(u.created)} · {u.status} · {u.note}
          </p>
        ))}
      </details>
    ) : null
  }
  const report = facilities ? 'Request maintenance' : 'Open ticket'
  const tabs: Tab[] = [
    {
      name: facilities ? 'Requests' : 'Tickets',
      icon: facilities ? Wrench : Headset,
      hint: facilities
        ? 'Report a repair with its location and urgency.'
        : 'Open a ticket to get help with a device, app or account.',
      create: action(
        report,
        {
          title: report,
          action: 'report',
          submit: 'Submit request',
          fields: [
            text('name', 'Summary'),
            text('location', 'Location'),
            options('priority', 'Priority', ['Routine', 'Urgent'], { value: 'Routine' }),
            long(
              'details',
              'Details',
              facilities
                ? 'Include room numbers and access instructions.'
                : 'Leave passwords and verification codes out of your report.',
            ),
          ],
        },
        true,
      ),
      rows: cases.map((r) => ({
        id: r.id,
        title: r.name,
        sub: join(r.id, r.location, r.reporter, date(r.created), item(contractors, r.contractorId)),
        body: r.details,
        badge: join(r.priority === 'Urgent' && r.priority, r.status),
        foot: history(r.id),
        actions:
          manage &&
          action('Update', {
            title: 'Update ' + r.id,
            action: 'update',
            payload: { id: r.id, revision: r.revision },
            fields: [
              options('status', 'Status', ['Open', 'In progress', 'Resolved'], { value: r.status }),
              ...(facilities
                ? [
                    options(
                      'contractorId',
                      'Assigned contractor',
                      contractors.filter((c) => c.active || c.id === r.contractorId),
                      { value: r.contractorId || '', optional: true },
                    ),
                  ]
                : []),
              long('note', 'Update for requester'),
            ],
          }),
      })),
    },
  ]
  if (!facilities) {
    const stock = inventory
      .filter((i) => i.quantity > 0)
      .map((i) => ({ ...i, name: join(i.name, i.location, i.quantity + ' available') }))
    tabs.push({
      name: 'Devices',
      icon: Laptop,
      hint: manage
        ? !stock.length
          ? 'Add stock in Inventory before issuing a device.'
          : !borrowers.length
            ? 'Add students or teachers to the school directory first.'
            : 'Issue a tagged device from inventory.'
        : 'Your device assignments and repair status will appear here.',
      create:
        manage &&
        !!stock.length &&
        !!borrowers.length &&
        action(
          'Issue device',
          {
            title: 'Issue device',
            action: 'issue',
            submit: 'Issue device',
            fields: [
              options('itemId', 'Inventory item', stock),
              text('tag', 'Asset tag or serial number', { max: 60 }),
              options('borrower', 'Borrower', people(borrowers)),
              day('due', 'Return by', today, { min: today }),
            ],
          },
          true,
        ),
      rows: devices.map((r) => ({
        id: r.id,
        title: join(r.name, r.tag),
        sub: join(
          r.person,
          'Issued ' + date(r.issued),
          r.returned ? 'Returned ' + date(r.returned) : 'Due ' + date(r.due),
        ),
        badge: !r.returned && r.due < today ? 'Overdue · ' + r.status : r.status,
        foot: history(r.id),
        actions:
          manage &&
          !r.returned &&
          action(r.status === 'Repair' ? 'Finish repair' : 'Repair or return', {
            title: r.tag,
            action: 'device',
            payload: { id: r.id, revision: r.revision },
            fields: [
              options('status', 'Next status', r.status === 'Repair' ? ['Issued'] : ['Repair', 'Returned']),
              long('note', 'Condition and service note'),
            ],
          }),
      })),
    })
  }
  if (manage && facilities) {
    tabs.push(
      {
        name: 'Inspections',
        icon: ClipboardCheck,
        hint: 'Schedule a safety or maintenance inspection for a location.',
        create: action(
          'Schedule inspection',
          {
            title: 'Schedule inspection',
            action: 'inspection',
            fields: [text('name', 'Inspection'), text('location', 'Location'), day('due', 'Due date', today)],
          },
          true,
        ),
        rows: inspections.map((r) => ({
          id: r.id,
          title: r.name,
          sub: join(
            r.location,
            'Due ' + date(r.due),
            r.completed && 'Checked ' + date(r.completed),
            r.caseId,
          ),
          body: r.report,
          badge: !r.completed && r.due < today ? 'Overdue' : r.status,
          actions:
            !r.completed &&
            action('Record findings', {
              title: r.name,
              action: 'inspect',
              payload: { id: r.id },
              fields: [
                options('status', 'Result', ['Passed', 'Repair needed'], {
                  hint: 'A repair request opens automatically if work is needed.',
                }),
                long('report', 'Findings'),
              ],
            }),
        })),
      },
      {
        name: 'Contractors',
        icon: Users,
        hint: 'Add a contractor to assign them to maintenance requests.',
        create: action(
          'Add contractor',
          {
            title: 'Add contractor',
            action: 'contractor',
            fields: [
              text('name', 'Business or contractor'),
              text('trade', 'Trade'),
              text('contact', 'Phone or email'),
            ],
          },
          true,
        ),
        rows: contractors.map((r) => ({
          id: r.id,
          title: r.name,
          sub: join(r.trade, r.contact),
          badge: r.active ? 'Active' : 'Inactive',
          actions: action(r.active ? 'Deactivate' : 'Activate', {
            title: r.active ? 'Deactivate contractor' : 'Activate contractor',
            context: r.name,
            action: 'availability',
            payload: { id: r.id, active: r.active },
            submit: 'Confirm',
          }),
        })),
      },
    )
  }
  return (
    <Desk
      title={facilities ? 'Facilities' : 'IT support'}
      intro={
        facilities
          ? manage
            ? 'Assign repairs and follow up on inspections.'
            : 'Request a repair and check progress.'
          : manage
            ? 'Resolve support tickets and track devices on loan.'
            : 'Check your requests and borrowed devices.'
      }
      tabs={tabs}
      modal={modal}
    />
  )
}

type ProgramData = {
  programs: (Identity & {
    type: string
    status: string
    location: string
    time: string
    date: string
    capacity: number
    occupied: number
    budget: number
    details: string
  })[]
  members: Identity[]
  registrations: (Identity & {
    programId: string
    personId: string
    status: string
    duty: string
    created: string
  })[]
  results: (Identity & { registrationId: string; date: string; result: string })[]
  costs: (Identity & { programId: string; created: string; amountMinor: number })[]
}
function Programs(props: Props<ProgramData>) {
  const { data, page } = props
  const { programs, registrations, members, manage, today, currency, results, costs } = data
  const sports = page === 'sports'
  const { modal, action } = useDialog(props)
  const byProgram = new Map(programs.map((p) => [p.id, p]))
  const byRegistration = new Map(registrations.map((r) => [r.id, r]))
  const activeSeats = new Set(
    registrations.filter((r) => r.status !== 'Withdrawn').map((r) => r.programId + '/' + r.personId),
  )
  const participants = people(members)
  const expenses = new Map<string, number>()
  for (const c of costs) expenses.set(c.programId, (expenses.get(c.programId) || 0) + c.amountMinor)
  const programRows = (type: string) =>
    programs
      .filter((p) => p.type === type)
      .map((p) => {
        const payload = { programId: p.id }
        const open = p.status === 'Open'
        const passed = type !== 'Team' && p.date < today
        const full = p.occupied >= p.capacity
        const available =
          open && !passed && !full ? participants.filter((m) => !activeSeats.has(p.id + '/' + m.id)) : []
        const spent = expenses.get(p.id) || 0
        return {
          id: p.id,
          title: p.name,
          sub: join(p.location, date(p.date), p.time, p.occupied + ' / ' + p.capacity + ' registered'),
          body: p.details,
          badge: passed ? 'Ended' : !open ? 'Closed' : full ? 'Full' : 'Open',
          actions: (
            <>
              {open &&
                !full &&
                !passed &&
                !!available.length &&
                action('Register', {
                  title: 'Register for ' + p.name,
                  action: 'register',
                  message: 'Registration saved',
                  payload,
                  submit: 'Register',
                  fields: [
                    options('personId', 'Participant', available),
                    ...(!sports
                      ? [
                          text('duty', 'Volunteer duty', {
                            optional: true,
                            hint: 'Leave blank if attending without volunteering.',
                          }),
                        ]
                      : []),
                  ],
                })}
              {manage &&
                !passed &&
                action(open ? 'Close registration' : 'Reopen', {
                  title: (open ? 'Close registration for ' : 'Reopen registration for ') + p.name,
                  action: 'status',
                  payload: { ...payload, status: open ? 'Closed' : 'Open' },
                  submit: 'Confirm',
                })}
            </>
          ),
          foot: manage && !sports && (
            <div className="cp-budget">
              <div>
                <b>{price(currency, spent)} spent</b> of {price(currency, p.budget)}
                <progress max={p.budget || 1} value={spent} />
              </div>
              <div className="cp-buttons">
                {action('Edit budget', {
                  title: p.name,
                  action: 'budget',
                  payload: { ...payload, previous: p.budget },
                  fields: [money('budget', 'Budget', p.budget)],
                })}
                {spent < p.budget &&
                  action('Record cost', {
                    title: 'Record event cost',
                    context: p.name + ' · ' + price(currency, p.budget - spent) + ' remaining',
                    action: 'cost',
                    payload,
                    fields: [text('name', 'Expense'), money('amountMinor', 'Amount')],
                  })}
              </div>
            </div>
          ),
        }
      })
  const activities = (sports ? ['Team', 'Tournament'] : ['Event']).map((type) => ({
    name: type + 's',
    icon: type === 'Team' ? Users : sports ? Trophy : CalendarDays,
    rows: programRows(type),
    hint: manage
      ? (sports ? 'Add a ' + type.toLowerCase() : 'Create an event') + ' to open registration.'
      : 'The coordinator has not published any ' + type.toLowerCase() + 's.',
    create:
      manage &&
      action(
        sports ? 'Add ' + type.toLowerCase() : 'Create event',
        {
          title: sports ? 'New ' + type.toLowerCase() : 'Create event',
          action: 'create',
          payload: { type },
          fields: [
            text('name', type + ' name'),
            text('location', 'Location'),
            day('date', type === 'Team' ? 'First session' : 'Date', today, { min: today }),
            text('time', 'Start time', { type: 'time' }),
            number('capacity', 'Capacity', 20),
            ...(!sports ? [money('budget', 'Budget', 0)] : []),
            long('details', type === 'Team' ? 'Sport, coach and practice schedule' : 'Details'),
          ],
        },
        true,
      ),
  }))
  const roster = registrations.map((r) => {
    const p = byProgram.get(r.programId)!
    const payload = { programId: p.id, id: r.id }
    const active = r.status === 'Registered'
    return {
      id: r.id,
      title: r.name,
      sub: join(p.name, r.personId, r.duty && 'Volunteer · ' + r.duty, date(p.date)),
      badge: r.status,
      actions: (
        <>
          {active &&
            manage &&
            p.type !== 'Team' &&
            p.date <= today &&
            action('Check in', {
              title: 'Check in participant',
              context: r.name + ' · ' + p.name,
              action: 'attend',
              payload,
              submit: 'Check in',
            })}
          {manage &&
            sports &&
            r.status !== 'Withdrawn' &&
            p.date <= today &&
            action('Add result', {
              title: 'Record performance',
              context: r.name + ' · ' + p.name,
              action: 'result',
              payload,
              fields: [
                day('date', 'Date', today, { min: p.date, max: today }),
                text('name', 'Discipline or skill'),
                text('result', 'Performance or score'),
              ],
            })}
          {active &&
            action('Withdraw', {
              title: 'Withdraw registration',
              context: r.name + ' · ' + p.name,
              action: 'withdraw',
              warning: true,
              payload,
              submit: 'Withdraw',
            })}
        </>
      ),
    }
  })
  const tabs: Tab[] = [
    ...activities,
    {
      name: 'Registrations',
      rows: roster,
      icon: ClipboardCheck,
      hint: 'Register for ' + (sports ? 'a team or tournament' : 'an event') + ' to see participants here.',
    },
  ]
  if (sports)
    tabs.push({
      name: 'Performance',
      icon: Activity,
      hint: manage
        ? 'Add a result from Registrations.'
        : 'Your results will appear here after the coordinator records them.',
      rows: results.map((r) => {
        const reg = byRegistration.get(r.registrationId)!
        return {
          id: r.id,
          title: join(reg.name, r.name),
          sub: join(byProgram.get(reg.programId)?.name, date(r.date)),
          body: r.result,
        }
      }),
    })
  else {
    const volunteers = new Set(
      registrations.filter((r) => r.duty && r.status !== 'Withdrawn').map((r) => r.id),
    )
    tabs.push({
      name: 'Volunteers',
      icon: Users,
      rows: roster.filter((r) => volunteers.has(r.id)),
      hint: 'Add a volunteer duty during registration.',
    })
    if (manage)
      tabs.push({
        name: 'Costs',
        icon: Wallet,
        hint: 'Record costs against an event budget in Events.',
        rows: costs.map((c) => ({
          id: c.id,
          title: c.name,
          sub: join(byProgram.get(c.programId)?.name, date(c.created)),
          badge: price(currency, c.amountMinor),
        })),
      })
  }
  return (
    <Desk
      title={sports ? 'School sports' : 'School events'}
      intro={
        sports
          ? manage
            ? 'Manage rosters and record individual results.'
            : 'Join a team, enter a tournament and track your results.'
          : manage
            ? 'Coordinate registrations, volunteers and event spending.'
            : 'Register to attend or volunteer for an upcoming event.'
      }
      tabs={tabs}
      modal={modal}
    />
  )
}

type LabRecord = { id: string; revision: number }
type Laboratory = LabRecord & Identity
type LabEquipment = LabRecord & Identity & { labId: string; room: string; quantity: number; status: string }
type Experiment = LabRecord &
  Identity & {
    equipmentId: string
    equipment: string
    room: string
    quantity: number
    details: string
    status: string
  }
type Practical = LabRecord & {
  experimentId: string
  classId: string
  teacherId: string
  room: string
  date: string
  start: string
  end: string
  teacher: string
  classroom: string
  experiment: string
  equipment: string
  quantity: number
  details: string
  status: string
  report: string
}
type LabData = {
  classes: Identity[]
  teachers: Identity[]
  labs: Laboratory[]
  equipment: LabEquipment[]
  experiments: Experiment[]
  practicals: Practical[]
}

const labVersion = ({ id, revision }: LabRecord) => ({ id, revision })

function Labs(props: Props<LabData>) {
  const { data, school } = props
  const { classes, teachers, labs = [], experiments, equipment, practicals, manage, today } = data
  const student = school.user.role === 'student'
  const { modal, action } = useDialog(props)
  const teacherChoices = people(teachers)
  const equipmentChoices = equipment.map((e) => ({
    id: e.id,
    name: join(e.name, e.room, e.quantity + ' units', e.status),
  }))
  const available = experiments
    .filter((e) => e.status === 'Available')
    .map((e) => ({ id: e.id, name: join(e.name, e.room, e.equipment) }))
  const canBook = classes.length > 0 && available.length > 0 && (!manage || teachers.length > 0)
  const book = manage ? 'Schedule practical' : 'Request practical'
  const changes =
    'Changes apply to requests and scheduled practicals. Completed and cancelled records keep their original details.'
  function labForm(lab?: Laboratory): Prompt {
    return {
      title: lab ? 'Edit laboratory' : 'Add laboratory',
      action: 'lab',
      payload: lab && labVersion(lab),
      context: lab ? changes : 'After saving, add equipment to this laboratory to set up experiments.',
      fields: [text('name', 'Laboratory name', { value: lab?.name })],
      message: lab ? 'Laboratory updated' : 'Laboratory added',
    }
  }
  function equipmentForm(entry?: LabEquipment, labId?: string): Prompt {
    return {
      title: entry ? 'Edit equipment' : 'Add equipment',
      action: 'equipment',
      payload: entry && labVersion(entry),
      context: entry && changes,
      fields: [
        labs.length
          ? options('labId', 'Laboratory', labs, { value: entry?.labId ?? labId })
          : text('room', 'Laboratory', { hint: 'This name will create your first laboratory.' }),
        text('name', 'Equipment', { value: entry?.name }),
        number('quantity', 'Units', entry?.quantity),
      ],
      message: entry ? 'Equipment updated' : 'Equipment added',
    }
  }
  function experimentForm(entry?: Experiment): Prompt {
    return {
      title: entry ? 'Edit experiment' : 'Add experiment',
      action: 'experiment',
      payload: entry && labVersion(entry),
      context: entry && changes,
      fields: [
        text('name', 'Experiment', { value: entry?.name }),
        options('equipmentId', 'Equipment', equipmentChoices, { value: entry?.equipmentId }),
        number('quantity', 'Units required', entry?.quantity),
        text('details', 'Instructions for the class', { type: 'long', value: entry?.details }),
      ],
      message: entry ? 'Experiment updated' : 'Experiment added',
    }
  }
  function practicalForm(entry?: Practical): Prompt {
    // Keep the original selection if equipment went into maintenance after a request.
    const choices =
      entry && !available.some((e) => e.id === entry.experimentId)
        ? [{ id: entry.experimentId, name: join(entry.experiment, entry.room, 'Unavailable') }, ...available]
        : available
    return {
      title: entry ? 'Edit practical' : book,
      action: 'schedule',
      payload: entry && labVersion(entry),
      submit: entry ? 'Save changes' : book,
      context:
        entry &&
        (entry.status === 'Requested'
          ? 'This request will still need approval after editing.'
          : 'The class and teacher will see the updated schedule.'),
      fields: [
        options('experimentId', 'Experiment', choices, { value: entry?.experimentId }),
        options('classId', 'Class', classes, { value: entry?.classId }),
        ...(manage ? [options('teacherId', 'Teacher', teacherChoices, { value: entry?.teacherId })] : []),
        day('date', 'Date', entry?.date ?? today, { min: today }),
        text('start', 'Start', { type: 'time', value: entry?.start }),
        text('end', 'End', { type: 'time', value: entry?.end }),
      ],
    }
  }
  function setup() {
    if (!labs.length)
      return { hint: 'Add a laboratory, then register equipment and create an experiment.', form: labForm() }
    if (!equipment.length)
      return { hint: 'Add equipment to a laboratory before creating an experiment.', form: equipmentForm() }
    if (!experiments.length)
      return { hint: 'Add an experiment using the registered equipment.', form: experimentForm() }
    if (!available.length)
      return { hint: 'Return the equipment to service or choose different equipment for an experiment.' }
    return { hint: 'Scheduling requires a class and a teacher.' }
  }
  const next = setup()
  const tabs: Tab[] = [
    {
      name: 'Practicals',
      icon: CalendarDays,
      hint: student
        ? 'Your class schedule will appear here.'
        : canBook
          ? 'Choose an experiment, date and class.'
          : manage
            ? next.hint
            : 'Ask the lab manager about available experiments and check your assigned classes.',
      create:
        !student &&
        (canBook
          ? action(book, practicalForm(), true)
          : manage && next.form && action(next.form.title, next.form, true)),
      rows: practicals.map((p) => ({
        id: p.id,
        title: join(p.experiment, p.classroom),
        sub: join(date(p.date), p.start + ' – ' + p.end, p.room, p.teacher),
        body: join(p.quantity + ' × ' + p.equipment, p.details, p.report),
        badge: p.status,
        actions: manage && ['Requested', 'Scheduled'].includes(p.status) && (
          <>
            {action('Edit practical', practicalForm(p))}
            {p.status === 'Requested' &&
              action('Approve', {
                title: 'Approve practical',
                context: join(p.classroom, p.experiment, date(p.date), p.start),
                action: 'practical',
                payload: { ...labVersion(p), status: 'Scheduled' },
                submit: 'Approve',
              })}
            {p.status === 'Scheduled' &&
              p.date <= today &&
              action('Complete', {
                title: 'Complete practical',
                action: 'practical',
                payload: { ...labVersion(p), status: 'Completed' },
                fields: [long('report', 'Class note', 'Visible to this class and teacher.')],
              })}
            {action('Cancel', {
              title: 'Cancel practical',
              action: 'practical',
              payload: { ...labVersion(p), status: 'Cancelled' },
              fields: [text('report', 'Reason for cancellation')],
              submit: 'Cancel practical',
              warning: true,
            })}
          </>
        ),
      })),
    },
  ]
  if (!student)
    tabs.push(
      {
        name: 'Experiments',
        icon: FlaskConical,
        hint: manage ? next.hint : 'The lab manager has not added experiments yet.',
        create: manage && !!equipment.length && action('Add experiment', experimentForm(), true),
        rows: experiments.map((e) => ({
          id: e.id,
          title: e.name,
          sub: join(e.room, e.quantity + ' × ' + e.equipment),
          body: e.details,
          badge: e.status,
          actions: manage && action('Edit experiment', experimentForm(e)),
        })),
      },
      {
        name: 'Equipment',
        icon: Wrench,
        hint: manage
          ? 'Register the equipment available in each laboratory.'
          : 'Registered lab equipment will appear here.',
        create: manage && action('Add equipment', equipmentForm(), true),
        rows: equipment.map((e) => ({
          id: e.id,
          title: e.name,
          sub: join(e.room, e.quantity + ' units'),
          badge: e.status,
          actions: manage && (
            <>
              {action('Edit equipment', equipmentForm(e))}
              {action(e.status === 'Available' ? 'Send for maintenance' : 'Return to service', {
                title: 'Update equipment',
                context: join(e.room, e.name),
                action: 'condition',
                payload: { ...labVersion(e), status: e.status === 'Available' ? 'Maintenance' : 'Available' },
                submit: 'Confirm',
              })}
            </>
          ),
        })),
      },
      {
        name: 'Laboratories',
        icon: MapPin,
        hint: manage
          ? 'Add a laboratory to start registering its equipment.'
          : 'Your school’s laboratories will appear here.',
        create: manage && action('Add laboratory', labForm(), true),
        rows: labs.map((lab) => {
          const items = equipment.filter((e) => e.labId === lab.id)
          return {
            id: lab.id,
            title: lab.name,
            sub: items.length
              ? items.map((e) => e.quantity + ' × ' + e.name).join(' · ')
              : 'No equipment registered',
            actions: manage && (
              <>
                {action('Edit laboratory', labForm(lab))}
                {action('Add equipment', equipmentForm(undefined, lab.id))}
              </>
            ),
          }
        }),
      },
    )
  return (
    <Desk
      title="Laboratory"
      intro={
        student
          ? 'View practicals for your class.'
          : manage
            ? 'Plan practicals and manage equipment availability.'
            : 'Request a laboratory session for your class.'
      }
      tabs={tabs}
      modal={modal}
    />
  )
}

type PropertyData = {
  items: (Identity & {
    author?: string
    reporter?: string
    type: string
    location: string
    date: string
    status: string
    details?: string
  })[]
  claims: (Identity & { propertyId: string; note: string; status: string })[]
}
function Property(props: Props<PropertyData>) {
  const { data, school } = props
  const { manage, today, items, claims } = data
  const { action, modal } = useDialog(props)
  const report = action(
    'Report item',
    {
      title: 'Report item',
      action: 'report',
      message: manage ? 'Listing published' : 'Report sent for review. Check My reports for updates.',
      submit: manage ? 'Publish' : 'Send for review',
      fields: [
        options('type', 'Report type', ['Lost', 'Found']),
        text('name', 'Public item description', {
          hint: 'Leave names, contact details and identifying marks out of the listing.',
        }),
        text('location', 'Location'),
        day('date', 'Date', today, { max: today }),
        long('details', 'Private details', 'Only you and authorized staff can see this information.'),
      ],
    },
    true,
  )
  const rows = items.map((r) => {
    const own = r.author === school.user.id
    const pending = r.status === 'Review'
    const open = r.status === 'Published'
    const payload = { id: r.id }
    const reply = r.type === 'Found' ? 'Claim item' : 'Report a match'
    return {
      id: r.id,
      title: join(r.type, r.name),
      sub: join(r.location, date(r.date), r.reporter),
      body: r.details && 'Private · ' + r.details,
      badge: r.status,
      actions: manage ? (
        <>
          {pending && (
            <>
              {action('Publish', {
                title: 'Publish listing',
                context: join(r.name, r.location, date(r.date)),
                action: 'publish',
                payload,
                submit: 'Publish',
              })}
              {action('Decline', {
                title: 'Decline listing',
                context: r.name,
                action: 'decline',
                payload,
                submit: 'Decline',
                warning: true,
              })}
            </>
          )}
          {open &&
            action('Close', {
              title: 'Close listing',
              context: 'Close this listing and all pending responses for ' + r.name + '?',
              action: 'close',
              payload,
              submit: 'Close listing',
            })}
        </>
      ) : (
        open &&
        !own &&
        !claims.some((c) => c.propertyId === r.id) &&
        action(reply, {
          title: reply,
          context: r.name,
          action: 'claim',
          message: 'Response sent to school staff',
          payload,
          submit: 'Send to staff',
          fields: [
            long('note', 'Private message', 'Describe identifying features so staff can check the match.'),
          ],
        })
      ),
    }
  })
  const tabs: Tab[] = [
    {
      name: 'Listings',
      icon: PackageSearch,
      create: report,
      hint: 'Published reports will appear here after staff review.',
      rows: rows.filter((r) => r.badge === 'Published'),
    },
    {
      name: manage ? 'Reports' : 'My reports',
      icon: ClipboardCheck,
      create: report,
      hint: 'Submit a report with a description and location.',
      rows: rows.filter((_, i) => manage || items[i].author === school.user.id),
    },
    {
      name: 'Responses',
      icon: MapPin,
      hint: 'Claims and matches will appear here.',
      rows: claims.map((c) => {
        const title = join(item(items, c.propertyId), c.name)
        const payload = { id: c.propertyId, claimId: c.id }
        return {
          id: c.id,
          title,
          body: c.note,
          badge: c.status,
          actions: manage && c.status === 'Pending' && (
            <>
              {action('Confirm return', {
                title: 'Confirm return',
                context: 'Confirm that staff verified the match and returned the item. ' + title,
                action: 'return',
                payload,
                submit: 'Mark returned',
              })}
              {action('Decline', {
                title: 'Decline response',
                context: title,
                action: 'reject',
                payload,
                submit: 'Decline',
                warning: true,
              })}
            </>
          ),
        }
      }),
    },
  ]
  return (
    <Desk
      title="Lost and found"
      intro={
        manage
          ? 'Review reports before publication and verify each return.'
          : 'Report lost items or send a private response to school staff.'
      }
      tabs={tabs}
      modal={modal}
    />
  )
}

type Account = Identity & {
  balance: number
  latest: string | null
  spent: number
  limitMinor: number | null
  revision: number
}
type Meal = Identity & {
  date: string
  stock: number
  allergens: string
  price: number
  active: number
  revision: number
}
type CanteenData = {
  menu: Meal[]
  accounts: Account[]
  orders: (Identity & {
    created: string
    status: string
    studentId: string
    student: string
    quantity: number
    total: number
    date: string
  })[]
}
function Canteen(props: Props<CanteenData>) {
  const { data, school, write, page } = props
  const { menu, accounts, orders, manage, today, currency } = data
  const [child, choose] = useState('')
  const [checkout, buy] = useState<{ meal: Meal; person: Account }>()
  const [quantity, setQuantity] = useState(1)
  const { action, modal } = useDialog(props)
  const fmt = (value: number) => price(currency, value)
  const person = accounts.find((a) => a.id === child) || accounts[0]
  const limit = person && person.limitMinor
  const close = () => buy(undefined)
  const total = checkout ? checkout.meal.price * quantity : 0
  const over =
    checkout &&
    checkout.person.limitMinor != null &&
    checkout.person.spent + total > checkout.person.limitMinor
  const orderDialog = checkout && (
    <Modal title="Review order" close={close}>
      <SubmitForm
        close={close}
        disabled={!!over || checkout.person.balance < total || !Number.isInteger(quantity) || quantity < 1}
        submit={'Pay ' + fmt(total)}
        onSave={async (values) => {
          await write(
            'extensions',
            {
              page,
              action: 'order',
              menuId: checkout.meal.id,
              quantity,
              studentId: checkout.person.id,
              confirmed: values.has('confirmed'),
              total,
              latest: checkout.person.latest,
              revision: checkout.person.revision,
            },
            'POST',
            'Meal ordered',
          )
          close()
        }}
      >
        <div className="cp-context">
          <b>
            {checkout.meal.name} · {fmt(checkout.meal.price)} each
          </b>
          <p>Pickup on {date(checkout.meal.date)}</p>
          <p>{checkout.meal.allergens}</p>
        </div>
        <label>
          Quantity
          <input
            name="quantity"
            type="number"
            min={1}
            max={Math.min(20, checkout.meal.stock)}
            required
            value={quantity || ''}
            onChange={(e) => setQuantity(Number(e.target.value))}
          />
        </label>
        <div className="cp-context">
          <b>
            {checkout.person.name} · {checkout.person.id}
          </b>
          <p>Wallet balance · {fmt(checkout.person.balance)}</p>
          {over ? (
            <p role="alert">This exceeds the daily canteen limit.</p>
          ) : total > checkout.person.balance ? (
            <p role="alert">Insufficient wallet balance.</p>
          ) : (
            <p>Balance after payment · {fmt(checkout.person.balance - total)}</p>
          )}
        </div>
        <label className="cp-confirm">
          <input type="checkbox" required name="confirmed" />I authorize this payment from the student wallet.
        </label>
      </SubmitForm>
    </Modal>
  )
  const visible = orders.filter((o) => manage || o.studentId === person?.id)
  const due = orders.filter((o) => o.status === 'Paid' && o.date === today)
  const counter = manage ? (
    <div className="cp-strip panel">
      <div>
        <small>Portions for pickup today</small>
        <b>{due.reduce((sum, o) => sum + o.quantity, 0)}</b>
      </div>
      <div>
        <small>Portions served today</small>
        <b>
          {orders
            .filter((o) => o.date === today && o.status === 'Served')
            .reduce((sum, o) => sum + o.quantity, 0)}
        </b>
      </div>
      <div>
        <small>Paid orders for today</small>
        <b>
          {fmt(
            orders
              .filter((o) => o.date === today && o.status !== 'Refunded')
              .reduce((sum, o) => sum + o.total, 0),
          )}
        </b>
      </div>
    </div>
  ) : person ? (
    <div className="cp-strip panel">
      {accounts.length > 1 && (
        <select aria-label="Student" value={person.id} onChange={(e) => choose(e.target.value)}>
          {people(accounts).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      )}
      <div>
        <small>{accounts.length === 1 ? person.name + ' · ' : ''}Wallet</small>
        <b>{fmt(person.balance)}</b>
      </div>
      <div>
        <small>Spent today · UTC</small>
        <b>{fmt(person.spent)}</b>
      </div>
      <div>
        <small>Daily limit</small>
        <b>{limit == null ? 'Unlimited' : fmt(limit)}</b>
      </div>
      {school.user.role === 'parent' &&
        action('Set limit', {
          title: 'Daily spending limit',
          context: person.name + ' · ' + person.id,
          action: 'limit',
          message: 'Daily spending limit updated',
          payload: { studentId: person.id, revision: person.revision },
          fields: [
            {
              ...money('limitMinor', 'Daily canteen limit', limit ?? undefined, true),
              hint: 'Enter zero to block orders or leave blank to remove the limit. Includes parent orders and resets at midnight UTC.',
            },
          ],
        })}
    </div>
  ) : (
    <Empty title="No linked student" hint="Contact the office to link an active student to this account." />
  )
  const tabs: Tab[] = [
    {
      name: 'Menu',
      icon: Utensils,
      hint: manage
        ? 'Add a dated menu item with stock, price and allergen information.'
        : 'Check back after the canteen publishes its menu.',
      create:
        manage &&
        action(
          'Add meal',
          {
            title: 'Add meal',
            action: 'menu',
            submit: 'Publish meal',
            fields: [
              text('name', 'Meal name'),
              day('date', 'Pickup date', today, { min: today }),
              long('allergens', 'Ingredients and allergens'),
              money('price', currency ? 'Price (' + currency + ')' : 'Price'),
              number('stock', 'Available portions', 20, 0),
            ],
          },
          true,
        ),
      rows: menu.map((m) => ({
        id: m.id,
        title: m.name,
        sub: join(date(m.date), fmt(m.price), m.stock + ' left'),
        body: m.allergens,
        badge: m.date < today ? 'Ended' : !m.active ? 'Hidden' : !m.stock ? 'Sold out' : 'Available',
        actions: manage
          ? m.date >= today &&
            action('Manage stock', {
              title: m.name,
              context: 'Enter the number of portions still available after paid orders.',
              action: 'stock',
              payload: { id: m.id, revision: m.revision },
              fields: [
                number('stock', 'Remaining portions', m.stock, 0),
                options(
                  'active',
                  'Availability',
                  [
                    { id: '1', name: 'Published' },
                    { id: '0', name: 'Hidden' },
                  ],
                  { value: m.active },
                ),
              ],
            })
          : !!person &&
            m.stock > 0 && (
              <button
                className="primary"
                onClick={() => {
                  setQuantity(1)
                  buy({ meal: m, person })
                }}
              >
                Order
              </button>
            ),
      })),
    },
    {
      name: 'Orders',
      icon: ClipboardCheck,
      hint: manage
        ? 'Paid orders will appear here for pickup.'
        : 'Choose a meal to review its price and order with your wallet.',
      rows: visible.map((o) => {
        const context = join(o.student, o.id, o.quantity + ' × ' + o.name, fmt(o.total))
        return {
          id: o.id,
          title: o.quantity + ' × ' + o.name,
          sub: join(o.id, o.student, o.studentId, 'Pickup ' + date(o.date)),
          body: join(fmt(o.total), 'Ordered ' + date(o.created)),
          badge: o.status,
          actions: o.status === 'Paid' && (
            <>
              {manage &&
                o.date <= today &&
                action('Serve', {
                  title: 'Confirm pickup',
                  action: 'serve',
                  message: 'Order marked as served',
                  context,
                  payload: { id: o.id },
                  submit: 'Mark served',
                })}
              {action('Cancel and refund', {
                title: 'Cancel order',
                context: (
                  <>
                    {context}
                    <p>Return {fmt(o.total)} to the student wallet and release the reserved portions?</p>
                  </>
                ),
                warning: true,
                action: 'refund',
                message: 'Order refunded to the student wallet',
                payload: { id: o.id },
                submit: 'Refund order',
              })}
            </>
          ),
        }
      }),
    },
  ]
  return (
    <Desk
      title="Canteen"
      intro={
        manage
          ? 'Publish meals and manage paid orders through pickup.'
          : 'Review ingredients and pay from the student wallet.'
      }
      tabs={tabs}
      modal={modal || orderDialog}
    >
      {counter}
    </Desk>
  )
}

export default function View(props: Actions & { page: string; data: any }) {
  switch (props.page) {
    case 'helpdesk':
    case 'facilities':
      return <Services key={props.page} {...props} />
    case 'sports':
    case 'eventsplus':
      return <Programs key={props.page} {...props} />
    case 'labs':
      return <Labs {...props} />
    case 'lostfound':
      return <Property {...props} />
    case 'canteen':
      return <Canteen {...props} />
    default:
      return <Empty title="Page unavailable" />
  }
}
