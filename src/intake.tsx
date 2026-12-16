import { useState } from 'react'
import { ArrowLeft, CheckCircle2, Download, FileText, Search, Upload } from 'lucide-react'
import { SubmitForm } from './forms'
import { request, type Write } from './model'
import './intake.css'

const categories = ['Proof of age', 'School report', 'Other document']
const statuses = { pending: 'Awaiting review', verified: 'Verified', rejected: 'Replacement requested' }
const decisions = { pending: 'Pending review', declined: 'Declined', enrolled: 'Enrolled' }
type Summary = { category: string; status: keyof typeof statuses }
export interface AdmissionDocument extends Summary {
  id: string
  fileName: string
  fileSize: number
  uploadedAt: string
  revision: number
}
type Lookup = { receipt: string; phone: string }
type Result = {
  status: keyof typeof decisions
  appliedAt: string
  decidedAt: string | null
  documents: Summary[]
  fee?: { amountMinor: number; currency: string; status: string; paidAt: string | null }
  offer?: { stage: string; expires: string; position?: number; revision: number }
}
function date(value: string) {
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function DocumentInput({
  options = categories,
  required = false,
}: {
  options?: string[]
  required?: boolean
}) {
  return (
    <div className="intake-upload">
      <label>
        Document type
        <select name="category">
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </label>
      <label>
        Supporting document {!required && <span className="muted">(optional)</span>}
        <input name="document" type="file" accept=".pdf,.jpg,.jpeg,.png" required={required} />
      </label>
      <small>PDF, PNG or JPEG up to 3 MB. {!required && 'You can add more documents after applying.'}</small>
    </div>
  )
}

export async function readDocument(form: FormData) {
  const file = form.get('document')
  const category = form.get('category')
  form.delete('document')
  form.delete('category')
  if (!(file instanceof File) || !file.name) return undefined
  if (!file.size || file.size > 3 * 1024 * 1024) throw new Error('Choose a nonempty file up to 3 MB.')
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('The file could not be read. Choose another file.'))
    reader.readAsDataURL(file)
  })
  return { name: file.name, category, data }
}

export function Tracker({ receipt, demo, back }: { receipt: string; demo: boolean; back: () => void }) {
  const [lookup, setLookup] = useState<Lookup>()
  const [result, setResult] = useState<Result>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [uploaded, setUploaded] = useState('')
  async function act(action: string) {
    if (pending || !lookup) return
    setPending(true)
    setError('')
    try {
      if (action === 'pay') {
        const next = await request<{ checkoutUrl: string }>('intake', { ...lookup, action }, 'POST')
        window.location.assign(next.checkoutUrl)
      } else {
        const next = await request<Result>(
          'intake',
          { ...lookup, action, revision: result?.offer?.revision, expires: result?.offer?.expires },
          'POST',
        )
        setResult(next)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  const options = categories.filter(
    (category) => !result?.documents.some((doc) => doc.category === category && doc.status !== 'rejected'),
  )
  return (
    <section className="panel reg-application">
      <header>
        <button className="text-btn intake-return" onClick={back}>
          <ArrowLeft size={16} /> Back
        </button>
        <h1>Track application</h1>
        {demo && <p>Use only fictional details and documents in this shared sample school.</p>}
        {!result && <p>Use the reference and contact number from your application.</p>}
      </header>
      {!result || !lookup ? (
        <SubmitForm
          key="lookup"
          submit="Check status"
          onSave={async (data) => {
            const values = {
              receipt: String(data.get('receipt')).trim().toUpperCase(),
              phone: String(data.get('phone')),
            }
            const status = await request<Result>('intake', values, 'POST')
            setLookup(values)
            setResult(status)
            setUploaded('')
          }}
        >
          <div className="reg-fields">
            <label>
              Application reference
              <input
                required
                name="receipt"
                autoComplete="off"
                defaultValue={receipt}
                placeholder="WEB-…"
                maxLength={35}
              />
            </label>
            <label>
              Contact number
              <input name="phone" type="tel" required minLength={6} maxLength={30} />
            </label>
          </div>
        </SubmitForm>
      ) : (
        <>
          <div className="form-body">
            <div className="intake-status" role="status">
              <small>{lookup.receipt}</small>
              <strong>{decisions[result.status]}</strong>
              <small>
                Applied {date(result.appliedAt)}
                {result.decidedAt && ' · Decision ' + date(result.decidedAt)}
              </small>
              {!!uploaded && (
                <span>
                  <CheckCircle2 size={16} /> {uploaded} uploaded
                </span>
              )}
            </div>
            {result.offer && (
              <section className="intake-status">
                <strong>
                  {result.offer.stage === 'Waiting'
                    ? 'Waiting list · Position ' + result.offer.position
                    : 'Offer · ' + result.offer.stage}
                </strong>
                {result.offer.stage === 'Offered' && (
                  <>
                    <small>
                      Respond by the end of {result.offer.expires} UTC. Acceptance reserves a seat until the
                      school confirms enrollment.
                    </small>
                    <div className="intake-row">
                      <button className="primary" disabled={pending} onClick={() => act('accept')}>
                        Accept offer
                      </button>
                      <button
                        className="secondary"
                        disabled={pending}
                        onClick={() => {
                          if (window.confirm('Decline this offer and release the seat?')) act('refuse')
                        }}
                      >
                        Decline offer
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}
            {result.fee && (
              <section className="intake-status">
                <strong>
                  Application fee · {result.fee.currency} {(result.fee.amountMinor / 100).toFixed(2)}
                </strong>
                <span>
                  {result.fee.status === 'Approved' ? 'Paid' : result.fee.status}
                  {result.fee.paidAt && ' · ' + date(result.fee.paidAt)}
                </span>
                {result.status === 'pending' && !['Approved', 'Waived'].includes(result.fee.status) && (
                  <>
                    <small>
                      Keep your reference before opening Stripe. Return to Track application to verify your
                      payment.
                    </small>
                    <div className="intake-row">
                      {result.fee.status === 'Pending' && (
                        <button className="primary" disabled={pending} onClick={() => act('verify')}>
                          Verify payment
                        </button>
                      )}
                      <button className="secondary" disabled={pending} onClick={() => act('pay')}>
                        {result.fee.status === 'Pending' ? 'Resume checkout' : 'Pay by card'}
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            {!!result.documents.length && (
              <div className="intake-list">
                <h3>Documents</h3>
                {result.documents.map((doc) => (
                  <div className="intake-row" key={doc.category}>
                    <b>{doc.category}</b>
                    <span>{statuses[doc.status]}</span>
                  </div>
                ))}
              </div>
            )}
            {result.status !== 'pending' && <p>Contact the school for further details.</p>}
            <button
              className="text-btn"
              onClick={() => {
                setError('')
                setResult(undefined)
                setLookup(undefined)
              }}
            >
              <Search size={16} /> Check another application
            </button>
          </div>
          {result.status === 'pending' && !!options.length && (
            <SubmitForm
              key={JSON.stringify(result.documents)}
              submit="Upload document"
              onSave={async (form) => {
                const document = await readDocument(form)
                if (!document) throw new Error('Choose a document.')
                const next = await request<Result>('intake', { ...lookup, document }, 'POST')
                setResult(next)
                setUploaded(String(document.category))
              }}
            >
              <h3 className="intake-row">
                <Upload size={16} /> Add or replace a document
              </h3>
              <DocumentInput required options={options} />
            </SubmitForm>
          )}
        </>
      )}
    </section>
  )
}

async function download(id: string) {
  const { name, data } = await request<{ name: string; data: string }>('intakefile/' + id)
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.download = name
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function DocumentReview({
  documents,
  pending,
  write,
}: {
  documents: AdmissionDocument[]
  pending: boolean
  write: Write
}) {
  const [error, report] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  async function act(doc: AdmissionDocument, action: 'verified' | 'rejected' | 'remove' | 'download') {
    setBusy(true)
    report('')
    try {
      if (action === 'download') await download(doc.id)
      else if (action === 'remove')
        await write('intakefile/' + doc.id, { revision: doc.revision }, 'DELETE', 'Document removed')
      else
        await write(
          'intakefile/' + doc.id,
          { revision: doc.revision, status: action },
          'PATCH',
          statuses[action],
        )
      setConfirm('')
    } catch (err) {
      report((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="intake-list">
      <h3>Documents</h3>
      {pending && documents.some((d) => d.status !== 'verified') && (
        <small>
          Verify or remove all documents before enrollment. A replacement request lets the applicant upload a
          new copy.
        </small>
      )}
      {documents.map((doc) => (
        <div key={doc.id} className="intake-review">
          <div className="intake-row">
            <FileText size={16} />
            <b>{doc.category}</b>
            <small>{statuses[doc.status]}</small>
          </div>
          <small>
            {doc.fileName} · {Math.ceil(doc.fileSize / 1024)} KB · {date(doc.uploadedAt)}
          </small>
          <div className="intake-row">
            {confirm === doc.id ? (
              <>
                <span>Permanently remove this document?</span>
                <button
                  type="button"
                  className="text-btn danger"
                  disabled={busy}
                  onClick={() => act(doc, 'remove')}
                >
                  Confirm removal
                </button>
                <button type="button" className="text-btn" disabled={busy} onClick={() => setConfirm('')}>
                  Keep
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="text-btn"
                  disabled={busy}
                  onClick={() => act(doc, 'download')}
                >
                  <Download size={14} /> Download
                </button>
                {pending && doc.status !== 'verified' && (
                  <button
                    type="button"
                    className="text-btn"
                    disabled={busy}
                    onClick={() => act(doc, 'verified')}
                  >
                    Verify
                  </button>
                )}
                {pending && doc.status !== 'rejected' && (
                  <button
                    type="button"
                    className="text-btn"
                    disabled={busy}
                    onClick={() => act(doc, 'rejected')}
                  >
                    Request replacement
                  </button>
                )}
                <button
                  type="button"
                  className="text-btn danger"
                  disabled={busy}
                  onClick={() => setConfirm(doc.id)}
                >
                  Remove
                </button>
              </>
            )}
          </div>
        </div>
      ))}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
    </div>
  )
}
