import { useState } from 'react'
import { ArrowRight, BusFront, Check, ClipboardList, LocateFixed, Pencil, Plus, Search } from 'lucide-react'
import { SubmitForm } from './forms'
import { compare, type Actions } from './model'
import { transportRows, type TransportRow } from './transport-data'
import { Avatar, Empty, Modal } from './ui'
import './transporters.css'

type Transporter = NonNullable<Actions['school']['transporters']>[number]

function matchesRoute({ name, vehicle }: TransportRow, query: string) {
  return [name, vehicle?.name, vehicle?.plate].join(' ').toLowerCase().includes(query)
}

function accountData(school: Actions['school']) {
  return {
    accounts: school.transporters ?? [],
    routes: transportRows(school, 'routes').sort(compare),
  }
}

export function AddTransporter({ school, open, write }: Actions) {
  return <AccountEditor {...accountData(school)} write={write} close={() => open(null)} />
}

function AccountEditor({
  account,
  routes,
  accounts,
  write,
  close,
  saved,
}: {
  account?: Transporter
  routes: TransportRow[]
  accounts: Transporter[]
  write: Actions['write']
  close: () => void
  saved?: () => void
}) {
  const [enabled, setEnabled] = useState(account?.enabled ?? true)
  const [selected, setSelected] = useState(account?.routeIds || [])
  const [query, setQuery] = useState('')
  const owners = new Map<string, string>()
  for (const other of accounts) {
    if (other.enabled && other.id !== account?.id) {
      for (const id of other.routeIds) owners.set(id, other.name)
    }
  }
  const options = routes.filter((route) => matchesRoute(route, query.trim().toLowerCase()))

  async function save(data: FormData) {
    const password = data.get('password')
    await write(
      account ? 'transporters/' + account.id : 'transporters',
      {
        name: data.get('name'),
        email: data.get('email'),
        phone: data.get('phone'),
        enabled,
        routeIds: enabled ? selected : [],
        ...(password && { password }),
        ...(account && { revision: account.revision }),
      },
      account ? 'PATCH' : 'POST',
      account ? 'Transporter updated' : 'Transporter account created',
    )
    saved?.()
  }

  return (
    <Modal
      wide
      title={account ? 'Edit transporter' : 'Add transporter'}
      close={close}
      icon={
        <span className="round-icon mint tone">
          <BusFront size={20} />
        </span>
      }
    >
      <SubmitForm close={close} submit={account ? 'Save changes' : 'Create account'} onSave={save}>
        <div className="transporter-fields">
          <label>
            Full name
            <input
              name="name"
              defaultValue={account?.name}
              required
              maxLength={120}
              autoComplete="off"
              data-focus
            />
          </label>
          <label>
            Phone <span className="muted">(optional)</span>
            <input type="tel" name="phone" defaultValue={account?.phone} maxLength={32} autoComplete="off" />
          </label>
        </div>
        <label>
          Email address
          <input
            type="email"
            name="email"
            defaultValue={account?.email}
            required
            maxLength={254}
            autoComplete="off"
          />
        </label>
        <div className="transporter-fields">
          <label>
            {account ? 'New password (optional)' : 'Password'}
            <input
              type="password"
              name="password"
              required={!account}
              autoComplete="new-password"
              pattern="[^\s]{6,128}"
              title="Follow the school password policy. The default is six characters."
              placeholder={account ? 'Leave blank to keep current' : 'Follow school policy'}
            />
          </label>
          <label>
            Sign-in
            <select
              name="enabled"
              value={enabled ? 'yes' : 'no'}
              onChange={(e) => setEnabled(e.target.value === 'yes')}
            >
              <option value="yes">Enabled</option>
              <option value="no">Disabled</option>
            </select>
          </label>
        </div>
        {enabled ? (
          <fieldset className="transporter-routes">
            <legend>
              Assigned routes <span className="muted">({selected.length} selected)</span>
            </legend>
            {routes.length ? (
              <>
                <small>Each route can have one transporter. You can assign routes later.</small>
                <div className="selection">
                  {routes.length > 4 && (
                    <div className="selection-tools">
                      <Search size={16} />
                      <input
                        type="search"
                        aria-label="Find routes"
                        placeholder="Find a route or vehicle…"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </div>
                  )}
                  <div className="options">
                    {options.map(({ id, name, vehicle, riders }) => {
                      const owner = owners.get(id)
                      const checked = selected.includes(id)
                      return (
                        <label key={id} className={owner ? 'occupied' : ''}>
                          <input
                            type="checkbox"
                            name="routeIds"
                            value={id}
                            disabled={!!owner}
                            checked={checked}
                            onChange={() =>
                              setSelected(checked ? selected.filter((key) => key !== id) : [...selected, id])
                            }
                          />
                          <span className="check">{checked && <Check size={14} />}</span>
                          <span>{name}</span>
                          <small>
                            {owner
                              ? 'Assigned to ' + owner
                              : (vehicle?.name || 'No vehicle') +
                                ' · ' +
                                riders.length +
                                (riders.length === 1 ? ' rider' : ' riders')}
                          </small>
                        </label>
                      )
                    })}
                    {!options.length && <p className="no-match">No matching routes</p>}
                  </div>
                </div>
              </>
            ) : (
              <p className="hint">Create routes in Transport, then edit this account to assign them.</p>
            )}
          </fieldset>
        ) : (
          <p className="hint" role="status">
            {account?.enabled
              ? 'Saving will sign this transporter out and release all assigned routes.'
              : 'Enable sign-in to assign routes to this transporter.'}
          </p>
        )}
        {account && enabled && (
          <small>
            Changing the email or password signs this transporter out. The default password length is six
            characters.
          </small>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Transporters({ school, write, navigate }: Actions) {
  const { accounts, routes } = accountData(school)
  const [editor, edit] = useState<Transporter | 'new'>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const search = query.trim().toLowerCase()
  const rows = accounts
    .map((account) => ({
      account,
      assigned: routes.filter((route) => account.routeIds.includes(route.id)),
    }))
    .filter(({ account, assigned }) => {
      if (filter && filter !== (account.enabled ? 'enabled' : 'disabled')) return false
      return (
        [account.name, account.email, account.phone].join(' ').toLowerCase().includes(search) ||
        assigned.some((route) => matchesRoute(route, search))
      )
    })
    .reverse()
  function clear() {
    setQuery('')
    setFilter('')
  }

  return (
    <>
      <div className="page-head transporter-heading">
        <h1>
          Transporters<span className="counter">{accounts.length}</span>
        </h1>
        <button className="primary" onClick={() => edit('new')}>
          <Plus /> Add transporter
        </button>
      </div>
      <nav className="transporter-links" aria-label="Related transport pages">
        <button className="text-btn" onClick={() => navigate('transport')}>
          <BusFront /> Transport
        </button>
        <button className="text-btn" onClick={() => navigate('tracking')}>
          <LocateFixed /> Bus tracking
        </button>
        <button className="text-btn" onClick={() => navigate('transportReports')}>
          <ClipboardList /> Transport reports
        </button>
      </nav>
      <section className="panel transport-list" aria-label="Transporter accounts">
        {!accounts.length ? (
          <div className="transport-empty">
            <img src="/art/transport.svg" alt="" width="240" height="128" />
            <h2>Add your first transporter</h2>
            <p>
              Create an account so a transporter can sign in and share the bus location on their assigned
              routes.
            </p>
            <button className="secondary" onClick={() => edit('new')}>
              Create first account <ArrowRight />
            </button>
          </div>
        ) : (
          <>
            <div className="toolbar">
              <label className="filter-search">
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Search transporters"
                  placeholder="Search transporters or routes…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <select
                aria-label="Filter by sign-in status"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              >
                <option value="">All accounts</option>
                <option value="enabled">Enabled</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>
            {rows.length ? (
              <table className="transport-table transporter-accounts">
                <thead>
                  <tr>
                    <th>Transporter</th>
                    <th className="tr-extra">Phone</th>
                    <th className="tr-extra">Assigned routes</th>
                    <th>Sign-in</th>
                    <th className="actions-cell">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ account, assigned }) => (
                    <tr key={account.id} onClick={() => edit(account)}>
                      <td>
                        <div className="identity">
                          <Avatar person={account} />
                          <div>
                            <b>{account.name}</b>
                            <small>{account.email}</small>
                            <small className="transporter-summary">
                              {assigned.length
                                ? assigned.map((route) => route.name).join(' · ')
                                : 'No routes'}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td className="tr-extra">{account.phone || '—'}</td>
                      <td className="tr-extra">
                        {assigned.length ? (
                          <div className="tags">
                            {assigned.map((route) => (
                              <span key={route.id} className="tag" title={route.name}>
                                {route.name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="muted">No routes</span>
                        )}
                      </td>
                      <td>
                        <span className={'route-status ' + (account.enabled ? 'mint' : 'pink')}>
                          {account.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </td>
                      <td className="actions-cell">
                        <button className="icon-btn" aria-label={'Edit ' + account.name}>
                          <Pencil />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty title="No matching transporters">
                <button className="text-btn" onClick={clear}>
                  Clear filters
                </button>
              </Empty>
            )}
          </>
        )}
      </section>
      {editor && (
        <AccountEditor
          account={editor === 'new' ? undefined : editor}
          routes={routes}
          accounts={accounts}
          write={write}
          close={() => edit(undefined)}
          saved={() => {
            if (editor === 'new') clear()
            edit(undefined)
          }}
        />
      )}
    </>
  )
}
