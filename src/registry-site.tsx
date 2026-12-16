import { DocumentInput, readDocument, Tracker } from './intake'
import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { request, serverTime, type State, type Entry, type Actions } from './model'
import { defaultBranding } from './school-brand'
import { Selection, Modal } from './ui'
import { SubmitForm } from './forms'
import './registry.css'

interface Content {
  title: string
  intro: string
  sections: { heading: string; body: string }[]
  email: string
  phone: string
  address: string
  instructions: string
}
interface Draft extends Content {
  classIds: string[]
  sessionId: string
}
interface Published extends Content {
  classes: Entry[]
  publishedAt: string
}
interface PublicData {
  fee?: { amountMinor: number; currency: string }
  content: Published | null
  open: boolean
  revision: number
}
export interface SiteSettings {
  draft?: Draft
  publication?: Published & { sessionId: string }
  revision: number
  paused: boolean
}

function SchoolPage({
  content,
  open,
  preview = false,
  track,
}: {
  content: Content | null
  open: boolean
  preview?: boolean
  track?: () => void
}) {
  return (
    <>
      <section className="reg-hero">
        <div>
          <h1>{content?.title || 'Welcome to our school'}</h1>
          <p>
            {content?.intro ||
              'Start an admission application for your child or sign in to the school portal.'}
          </p>
          {open ? (
            preview ? (
              <span className="muted">Applications open</span>
            ) : (
              <a className="primary" href="#apply">
                Apply for admission <ArrowRight />
              </a>
            )
          ) : (
            <b>Applications are closed</b>
          )}
          {track && (
            <button className="text-btn intake-track" onClick={track}>
              Track application
            </button>
          )}
        </div>
        <img src="/campus.svg" alt="" />
      </section>
      {content?.sections.map((s, i) => (
        <section key={i} className="reg-box panel">
          <h2>{s.heading}</h2>
          <p>{s.body}</p>
        </section>
      ))}
      {!!(content?.email || content?.phone || content?.address) && (
        <section className="reg-box panel">
          <h2>Contact the school</h2>
          {content.address && <p>{content.address}</p>}
          {content.phone && <p>{content.phone}</p>}
          {content.email && <p>{content.email}</p>}
        </section>
      )}
    </>
  )
}

function Application({ data, demo }: { data: PublicData; demo: boolean }) {
  const [receipt, done] = useState('')
  const [tracking, track] = useState(false)
  if (tracking) return <Tracker receipt={receipt} demo={demo} back={() => track(false)} />
  const tracker = (
    <button className="text-btn intake-track" onClick={() => track(true)}>
      Track application
    </button>
  )
  return (
    <section className="panel reg-application">
      {receipt ? (
        <div className="reg-box" role="status">
          <CheckCircle2 size={34} />
          <h1>Application received</h1>
          <p>
            Keep this reference private. Use it with your contact number to check the decision or upload more
            documents.
          </p>
          <strong>{receipt}</strong>
          {data.fee && (
            <p>
              Open Track application to pay your application fee of {data.fee.currency}{' '}
              {(data.fee.amountMinor / 100).toFixed(2)} by card.
            </p>
          )}
          {tracker}
          <a href="#website" className="text-btn">
            Back to school website
          </a>
        </div>
      ) : !data.open ? (
        <div className="reg-box">
          <h1>Applications are closed</h1>
          <p>Please contact the school about the next intake.</p>
          {tracker}
          <a href="#website">School website</a>
        </div>
      ) : (
        <>
          <header>
            <h1>Apply for admission</h1>
            {demo && (
              <p className="hint">
                <b>Shared sample school.</b> Applications are saved here. Use only fictional names, dates,
                contact details and documents.
              </p>
            )}
            <p>
              {data.content?.instructions ||
                'Submit one application per student. A parent or guardian should complete this form.'}
            </p>
            {data.fee && (
              <p>
                <b>
                  Application fee · {data.fee.currency} {(data.fee.amountMinor / 100).toFixed(2)}
                </b>{' '}
                — Pay by card after submitting, before enrollment.
              </p>
            )}
            {tracker}
          </header>
          <SubmitForm
            submit="Submit application"
            onSave={async (form) => {
              const document = await readDocument(form)
              const response = await request<{ receipt: string }>(
                'apply',
                {
                  ...Object.fromEntries(form),
                  document,
                  consent: form.has('consent'),
                  revision: data.revision,
                },
                'POST',
              )
              done(response.receipt)
              window.scrollTo(0, 0)
            }}
          >
            <div className="reg-fields">
              <label>
                Student name
                <input required name="name" maxLength={120} placeholder="Full name" />
              </label>
              <label>
                Date of birth
                <input
                  required
                  name="birthDate"
                  type="date"
                  max={new Date(serverTime()).toISOString().slice(0, 10)}
                />
              </label>
              <label>
                Parent or guardian
                <input required name="guardian" maxLength={120} placeholder="Full name" />
              </label>
              <label>
                Contact number
                <input required type="tel" name="phone" maxLength={30} minLength={6} />
              </label>
              <label>
                Guardian email <span className="muted">(optional)</span>
                <input name="guardianEmail" type="email" maxLength={254} />
              </label>
              {!!data.content?.classes.length && (
                <label>
                  Requested class
                  <select name="classId">
                    <option value="">Decide with school</option>
                    {data.content.classes.map((c) => (
                      <option value={c.id} key={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <label>
              Additional details <span className="muted">(optional)</span>
              <input name="notes" maxLength={350} placeholder="Requested grade or previous school" />
            </label>
            <DocumentInput />
            <label hidden aria-hidden="true" className="reg-trap">
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
            <label className="reg-consent">
              <input type="checkbox" required name="consent" />I am authorized to apply for this student and
              agree to the school using these details for admissions.
            </label>
          </SubmitForm>
        </>
      )}
    </section>
  )
}

export function PublicSite({ page, school }: { page: 'website' | 'apply'; school: State }) {
  const [data, setData] = useState<PublicData>()
  const [tracking, track] = useState(false)
  const [error, setError] = useState('')
  const branding = school.branding || defaultBranding
  useEffect(() => {
    let current = true
    setError('')
    setData(undefined)
    track(false)
    request<PublicData>('website')
      .then((result) => {
        if (current) setData(result)
      })
      .catch((err) => {
        if (current) setError(err.message)
      })
    return () => {
      current = false
    }
  }, [page])
  return (
    <main className="reg-public">
      <div className="reg-mast">
        <a href="#website">
          <img width="48" height="48" src={branding.logo || '/classwell.svg'} alt="" />
          <div>
            <b>{branding.name}</b>
            <small>{branding.tagline}</small>
          </div>
        </a>
        <a className="secondary" href="#dashboard">
          {school.user ? 'Dashboard' : 'Sign in'}
        </a>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        page === 'website' ? (
          tracking ? (
            <Tracker receipt="" demo={school.demo} back={() => track(false)} />
          ) : (
            <SchoolPage {...data} track={() => track(true)} />
          )
        ) : (
          <Application data={data} demo={school.demo} />
        )
      ) : (
        <p role="status">Loading…</p>
      )}
    </main>
  )
}

export function SiteEditor({ school, write, navigate }: Actions) {
  const site = school.registry!.site
  const classes = school.classes
  const sessions = school.academicSessions || []
  const [draft, setDraft] = useState<Draft>(() =>
    site.draft
      ? { ...site.draft, classIds: site.draft.classIds.filter((id) => classes.some((c) => c.id === id)) }
      : {
          title: 'Welcome to our school',
          intro: 'Discover our school and apply for admission.',
          email: '',
          phone: '',
          address: '',
          instructions: '',
          sessionId: '',
          sections: [],
          classIds: [],
        },
  )
  const [action, setAction] = useState<'pause' | 'resume' | 'unpublish' | 'publish' | 'preview'>()
  const close = () => setAction(undefined)
  const update = (changes: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...changes }))
  const send = async (action: string) => {
    await write(
      'site',
      { ...draft, action, revision: site.revision },
      'POST',
      action === 'draft' ? 'Draft saved' : 'Website updated',
    )
    close()
  }
  const published = site.publication
  const unavailable = published?.sessionId && !sessions.some((s) => s.id === published.sessionId)
  const confirm = {
    pause: 'Pause applications',
    resume: 'Resume applications',
    unpublish: 'Unpublish website',
    publish: 'Publish website',
  }
  return (
    <>
      <div className="page-head reg-heading">
        <h1>School website</h1>
        <a className="secondary" target="_blank" rel="noopener" href="#website">
          Open website <ExternalLink />
        </a>
      </div>
      <section className="panel reg-box">
        <div className="reg-bar">
          <div>
            <h2>{published ? 'Website published' : 'Standard welcome page'}</h2>
            <small>
              {published
                ? 'Last published ' + new Date(published.publishedAt).toLocaleString()
                : 'Only the school branding and standard welcome are public.'}
            </small>
          </div>
          {published && (
            <button className="secondary" onClick={() => setAction('unpublish')}>
              Unpublish
            </button>
          )}
        </div>
        <div className="reg-bar">
          <div>
            <h3>Online applications · {site.paused || unavailable ? 'Closed' : 'Open'}</h3>
            <small>
              {unavailable
                ? 'The intake session was removed. Choose another session and publish again.'
                : 'Submissions appear in Admissions for review.'}
            </small>
            <a className="text-btn" target="_blank" rel="noopener" href="#apply">
              Open form <ExternalLink size={14} />
            </a>
          </div>
          <div className="reg-buttons">
            <button className="text-btn" onClick={() => navigate('admissions')}>
              View applications
            </button>
            <button className="secondary" onClick={() => setAction(site.paused ? 'resume' : 'pause')}>
              {site.paused ? 'Resume intake' : 'Pause intake'}
            </button>
          </div>
        </div>
      </section>
      <section className="panel reg-editor">
        <div className="panel-head">
          <h2>Website content</h2>
          <button className="text-btn" onClick={() => setAction('preview')}>
            Preview draft
          </button>
        </div>
        <SubmitForm submit="Save draft" onSave={() => send('draft')}>
          <label>
            Headline
            <input
              value={draft.title}
              onChange={(e) => update({ title: e.target.value })}
              required
              maxLength={100}
            />
          </label>
          <label>
            Introduction
            <textarea
              required
              rows={3}
              maxLength={1800}
              value={draft.intro}
              onChange={(e) => update({ intro: e.target.value })}
            />
          </label>
          <div className="reg-fields">
            <label>
              Public phone
              <input value={draft.phone} onChange={(e) => update({ phone: e.target.value })} maxLength={40} />
            </label>
            <label>
              Public email
              <input
                value={draft.email}
                type="email"
                onChange={(e) => update({ email: e.target.value })}
                maxLength={254}
              />
            </label>
          </div>
          <label>
            School address
            <input
              value={draft.address}
              onChange={(e) => update({ address: e.target.value })}
              maxLength={250}
            />
          </label>
          {draft.sections.map((s, i) => (
            <div className="reg-section" key={i}>
              <div className="reg-bar">
                <h3>Section {i + 1}</h3>
                <button
                  type="button"
                  className="text-btn danger"
                  onClick={() => update({ sections: draft.sections.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={15} />
                  Remove section
                </button>
              </div>
              <label>
                Section heading
                <input
                  maxLength={90}
                  required
                  placeholder="About our school"
                  value={s.heading}
                  onChange={(e) =>
                    update({
                      sections: draft.sections.map((x, j) =>
                        i === j ? { ...x, heading: e.target.value } : x,
                      ),
                    })
                  }
                />
              </label>
              <label>
                Section text
                <textarea
                  rows={3}
                  maxLength={1800}
                  required
                  value={s.body}
                  onChange={(e) =>
                    update({
                      sections: draft.sections.map((x, j) => (i === j ? { ...x, body: e.target.value } : x)),
                    })
                  }
                />
              </label>
            </div>
          ))}
          {draft.sections.length < 8 && (
            <button
              type="button"
              className="secondary"
              onClick={() => update({ sections: [...draft.sections, { heading: '', body: '' }] })}
            >
              <Plus />
              Add section
            </button>
          )}
          <hr />
          <h2>Admission form</h2>
          <label>
            Intake session
            <select value={draft.sessionId} onChange={(e) => update({ sessionId: e.target.value })}>
              <option value="">Always use the active session</option>
              {sessions.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Application instructions
            <textarea
              rows={3}
              maxLength={1800}
              value={draft.instructions}
              onChange={(e) => update({ instructions: e.target.value })}
            />
          </label>
          <Selection
            kind="classes"
            items={classes}
            selected={draft.classIds}
            setSelected={(classIds) => update({ classIds })}
            title="Classes to list publicly"
          />
          <small>
            Save privately or publish the form options and website together. Leaving the class list empty lets
            the office assign a class later.
          </small>
          <button type="button" className="primary" onClick={() => setAction('publish')}>
            Publish website
          </button>
        </SubmitForm>
      </section>
      {action === 'preview' ? (
        <Modal title="Draft preview" close={close} wide>
          <div className="form-body reg-preview">
            <SchoolPage content={draft} open={!site.paused} preview />
          </div>
        </Modal>
      ) : (
        action && (
          <Modal close={close} title={confirm[action]}>
            <SubmitForm submit={confirm[action]} close={close} onSave={() => send(action)}>
              <p>
                {action === 'publish'
                  ? 'This publishes all current edits, contact details and selected class names to the public website.'
                  : action === 'unpublish'
                    ? 'Restore the standard welcome page and hide custom content. Applications remain in their current open or closed state. Your draft will be kept.'
                    : action === 'pause'
                      ? 'Stop accepting new applications until you resume intake. Existing applications remain available.'
                      : 'Allow visitors to submit applications using the public form.'}
              </p>
            </SubmitForm>
          </Modal>
        )
      )}
    </>
  )
}
