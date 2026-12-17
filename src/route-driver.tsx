import { Phone } from 'lucide-react'
import type { BusRoute, Vehicle } from './model'

type Contacts = { vehicle?: Vehicle; route?: BusRoute }

export function DriverPhone({ phone }: { phone?: string }) {
  if (!phone) return <span className="muted">No phone listed</span>
  const digits = phone.replace(/[\s().-]/g, '')
  if (!/^\+?\d{3,15}$/.test(digits)) return <>{phone}</>
  return (
    <a className="driver-phone" href={'tel:' + digits} onClick={(e) => e.stopPropagation()}>
      <Phone size={13} aria-hidden="true" />
      {phone}
    </a>
  )
}

// Never pair a vehicle driver's name with a different account's phone number.
function contacts({ route, vehicle }: Contacts) {
  const operator = route?.transporter
  const driver =
    vehicle && (vehicle.driver || vehicle.phone)
      ? { label: 'Vehicle driver', name: vehicle.driver || 'Name not listed', phone: vehicle.phone }
      : null
  const assigned = operator && {
    label: operator.onShift ? 'Shift driver' : 'Transporter',
    name: operator.name,
    phone: operator.phone,
  }
  return (operator?.onShift ? [assigned, driver] : [driver, assigned]).filter(
    (c): c is NonNullable<typeof c> => !!c,
  )
}

export function DriverSummary(props: Contacts) {
  const [primary] = contacts(props)
  if (!primary) return <span className="muted">No driver listed</span>
  return (
    <>
      {primary.label !== 'Vehicle driver' && <small>{primary.label}</small>}
      {primary.name}
      <small>
        <DriverPhone phone={primary.phone} />
      </small>
    </>
  )
}

export function DriverDetails({ showHeading = true, ...props }: Contacts & { showHeading?: boolean }) {
  const people = contacts(props)
  return (
    <section className="tr-driver-details" aria-label="Driver details">
      {showHeading && <h3>Driver details</h3>}
      {people.length ? (
        <dl>
          {people.map((person) => (
            <div key={person.label}>
              <dt>{person.label}</dt>
              <dd>{person.name}</dd>
              <dd>
                <DriverPhone phone={person.phone} />
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted">No driver details on file.</p>
      )}
    </section>
  )
}
