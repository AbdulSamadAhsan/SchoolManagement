import { useEffect, useState } from 'react'
import { Share2 } from 'lucide-react'
import { request } from './model'
import { SubmitForm } from './forms'
import { Modal } from './ui'

type Snapshot = {
  name: string
  expires: number
  projects: Array<{ name: string; category: string; details: string; url: string; date: string }>
}
type Shares = { token?: string; links: Array<{ id: string; expires: number; titles: string[] }> }
const manage = (action: string, params: object = {}) =>
  request<Shares>('showcase', { action, ...params }, 'POST')
export function ShareButton({ projects }: { projects: { name: string; id: string }[] }) {
  const [shown, open] = useState(false)
  const [info, show] = useState<Shares>()
  const [error, warn] = useState('')
  const [copied, copy] = useState(false)
  function close() {
    open(false)
    show(undefined)
    warn('')
    copy(false)
  }
  const url = location.origin + '/' + location.search + '#showcase/' + info?.token
  return (
    <>
      <button
        className="secondary"
        onClick={() => {
          open(true)
          manage('list')
            .then(show)
            .catch((e) => warn(e.message))
        }}
      >
        <Share2 /> Share portfolio
      </button>
      {shown && (
        <Modal title="Share portfolio" close={close}>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {info?.token ? (
            <div className="form-body">
              <p role="status">Your link is ready. Copy it now. You can revoke it at any time.</p>
              <label>
                Portfolio link
                <input value={url} readOnly onFocus={(e) => e.target.select()} />
              </label>
              <button
                className="primary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url)
                    copy(true)
                  } catch {
                    warn('Select and copy the link above.')
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <button className="secondary" onClick={close}>
                Done
              </button>
            </div>
          ) : (
            info && (
              <>
                {!!info.links.length && (
                  <div className="form-body">
                    <strong>Active links</strong>
                    {info.links.map((link) => (
                      <div className="device-entry" key={link.id}>
                        <p>{link.titles.join(' · ')}</p>
                        <small>Expires {new Date(link.expires).toLocaleString()}</small>
                        <button
                          className="secondary"
                          onClick={() =>
                            manage('revoke', { id: link.id })
                              .then(show)
                              .catch((e) => warn(e.message))
                          }
                        >
                          Revoke link
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {projects.length ? (
                  <SubmitForm
                    submit="Create link"
                    close={close}
                    onSave={async (f) => {
                      show(
                        await manage('create', {
                          ids: f.getAll('projects'),
                          name: f.get('name'),
                          days: Number(f.get('days')),
                          consent: !!f.get('consent'),
                        }),
                      )
                    }}
                  >
                    <label>
                      Display name (optional)
                      <input name="name" maxLength={60} placeholder="Student portfolio" />
                    </label>
                    <strong>Select projects</strong>
                    {projects.map((p) => (
                      <label key={p.id} className="device-select">
                        <input type="checkbox" name="projects" value={p.id} />
                        {p.name}
                      </label>
                    ))}
                    <label>
                      Link expires after
                      <select name="days" defaultValue="7">
                        {[1, 7, 30].map((n) => (
                          <option key={n} value={n}>
                            {n} day{n > 1 ? 's' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p>
                      Only the chosen titles, dates, categories, descriptions, secure links and display name
                      are shared. Attached submissions stay private. Editing or deleting a project will not
                      change an existing snapshot. Revoke its link to stop access.
                    </p>
                    <label className="device-select">
                      <input type="checkbox" required name="consent" />
                      Anyone with the link may view this snapshot.
                    </label>
                  </SubmitForm>
                ) : (
                  <div className="form-body">Add a project to create a link.</div>
                )}
              </>
            )
          )}
        </Modal>
      )}
    </>
  )
}

export function SharedPortfolio() {
  const [info, set] = useState<Snapshot>()
  const [message, say] = useState('Opening portfolio…')
  useEffect(() => {
    let active = true
    request<Snapshot>('exhibit', { token: location.hash.slice('#showcase/'.length) }, 'POST')
      .then((data) => {
        if (active) set(data)
      })
      .catch((e) => {
        if (active) say(e.message)
      })
    return () => {
      active = false
    }
  }, [])
  return (
    <main className="device-wrap">
      <section className="panel device-card">
        <span className="device-tag">Classwell · Shared portfolio</span>
        {info ? (
          <>
            <h1>{info.name}</h1>
            <small>Available until {new Date(info.expires).toLocaleString()}</small>
            {info.projects.map((p, i) => (
              <article key={i} className="device-entry">
                <small>
                  {p.category} · {p.date}
                </small>
                <h2>{p.name}</h2>
                <p>{p.details}</p>
                {p.url && (
                  <a href={p.url} target="_blank" rel="noopener noreferrer">
                    {p.url}
                  </a>
                )}
              </article>
            ))}
          </>
        ) : (
          <p>{message}</p>
        )}
        <a href="#dashboard">Go to Classwell</a>
      </section>
    </main>
  )
}
