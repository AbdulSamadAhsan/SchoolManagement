import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileCheck2, Download, Printer, ShieldCheck } from 'lucide-react'
import { request, type Write } from './model'
import { schoolCode } from './school-code'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import './transcripts.css'

export type TranscriptRecord = { code: string; issued: string; revoked?: string; reason?: string }
type PageData = {
  name: string
  school: string
  year: number
  className: string
  exams: { session: string; date: string; subject: string; exam: string; marks: number; total: number }[]
  statement?: string
}
type Ready = { values: PageData; fingerprint: string }
type Receipt = { issued: string; school: string; digest: string; revoked: string | null; demo: boolean }
const home = '/' + (schoolCode ? '?school=' + schoolCode : '')
const verification = (code: string) => location.origin + home + '#verify/' + code
const day = (stamp: string) => stamp.slice(0, 10)
function Document({ data, issued, demo }: { data: PageData; issued?: TranscriptRecord; demo: boolean }) {
  return (
    <article className="alumni-certificate">
      <small>
        {demo ? 'SAMPLE SCHOOL · DEMONSTRATION ONLY' : issued ? 'CERTIFIED COPY' : 'SCHOOL REVIEW'}
      </small>
      <h2>{data.school}</h2>
      <h3>Academic transcript</h3>
      <p>
        <strong>{data.name}</strong> · {data.className || 'Graduate'} · Class of {data.year}
      </p>
      {data.exams.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Session</th>
              <th>Subject &amp; exam</th>
              <th>Marks</th>
            </tr>
          </thead>
          <tbody>
            {data.exams.map((r, i) => (
              <tr key={i}>
                <td>{r.session}</td>
                <td>
                  {r.subject} · {r.exam}
                  <br />
                  <small>{r.date}</small>
                </td>
                <td>
                  {r.marks} / {r.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.statement && <p>{data.statement}</p>}
      {issued && (
        <footer>
          <b>Issued {day(issued.issued)}</b>
          <br />
          Verify this record at{' '}
          <a href={verification(issued.code)} target="_blank" rel="noopener noreferrer">
            {verification(issued.code)}
          </a>
        </footer>
      )}
    </article>
  )
}
function download(raw: string, id: number) {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'Classwell-transcript-' + id + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}
export function TranscriptActions({
  id,
  record,
  admin,
  demo,
  write,
}: {
  id: number
  record?: TranscriptRecord
  admin: boolean
  demo: boolean
  write: Write
}) {
  const [preview, setPreview] = useState<Ready>()
  const [value, setValue] = useState<string>()
  const [revoke, setRevoke] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = record && !record.revoked ? record : undefined
  async function open() {
    setBusy(true)
    setError('')
    try {
      if (active)
        setValue(
          (
            await request<{ document: string }>(
              'graduates',
              { request: id, action: 'document', code: active.code },
              'POST',
            )
          ).document,
        )
      else setPreview(await request<Ready>('graduates', { request: id, action: 'preview' }, 'POST'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const close = () => {
    setValue(undefined)
    setPreview(undefined)
    setRevoke(false)
  }
  return (
    <>
      {record?.revoked && (
        <p>
          Revoked on {day(record.revoked)} · {record.reason}
        </p>
      )}
      <div className="op-row">
        {(active || admin) && (
          <button className="secondary" disabled={busy} onClick={open}>
            <FileCheck2 size={16} />
            {active ? 'Open transcript' : 'Review & issue'}
          </button>
        )}
        {admin && active && (
          <button className="text-btn" onClick={() => setRevoke(true)}>
            Revoke transcript
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <Modal title="Review transcript" wide close={close}>
          <SubmitForm
            close={close}
            submit="Issue transcript"
            onSave={async (f) => {
              await write(
                'graduates',
                {
                  action: 'issue',
                  request: id,
                  fingerprint: preview.fingerprint,
                  statement: f.get('statement'),
                  confirm: f.has('confirm'),
                },
                'POST',
                'Transcript issued',
              )
              close()
            }}
          >
            <Document data={preview.values} demo={demo} />
            <label>
              {preview.values.exams.length ? 'School statement (optional)' : 'Certified academic record'}
              <input
                name="statement"
                maxLength={1500}
                required={!preview.values.exams.length}
                placeholder={
                  preview.values.exams.length
                    ? 'Additional information'
                    : 'Enter verified results from the school archive'
                }
              />
            </label>
            <label className="alumni-check">
              <input type="checkbox" name="confirm" required />I checked the graduate, results and requested
              scope. Share this copy with the linked alumni account.
            </label>
          </SubmitForm>
        </Modal>
      )}
      {active && value && (
        <>
          <Modal title="Issued transcript" wide close={close}>
            <div className="form-body">
              <Document data={JSON.parse(value)} issued={active} demo={demo} />
              <p>
                Use Print to save a PDF. The original data file lets a recipient check the exact contents on
                the verification page. Both copies contain private academic records.
              </p>
              <div className="op-row">
                <button className="secondary" onClick={() => download(value, id)}>
                  <Download size={16} />
                  Download original
                </button>
                <button className="primary" onClick={() => window.print()}>
                  <Printer size={16} />
                  Print / PDF
                </button>
              </div>
            </div>
          </Modal>
          {createPortal(
            <div className="alumni-print">
              <Document data={JSON.parse(value)} issued={active} demo={demo} />
            </div>,
            document.body,
          )}
        </>
      )}
      {active && revoke && (
        <Modal title="Revoke transcript" close={close}>
          <SubmitForm
            danger
            submit="Revoke"
            close={close}
            onSave={async (f) => {
              await write(
                'graduates',
                { action: 'revoke', request: id, code: active.code, reason: f.get('reason') },
                'POST',
                'Transcript revoked',
              )
              close()
            }}
          >
            <label>
              Reason for the graduate
              <input name="reason" maxLength={250} required />
            </label>
            <p>
              The verification code will show that the record was revoked. A replacement requires a new
              review.
            </p>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}
export function VerifyTranscript() {
  const initial = location.hash.split('/')[1] || ''
  const [code, setCode] = useState(initial)
  const [receipt, setReceipt] = useState<Receipt>()
  const [error, setError] = useState('')
  const [comparison, compare] = useState('')
  const [lookup, setLookup] = useState(initial)
  const [check, setCheck] = useState(0)
  useEffect(() => {
    let current = true
    setReceipt(undefined)
    setError('')
    compare('')
    if (lookup)
      request<Receipt>('verifytranscript', { code: lookup }, 'POST')
        .then((r) => {
          if (current) setReceipt(r)
        })
        .catch((e) => {
          if (current) setError(e.message)
        })
    return () => {
      current = false
    }
  }, [lookup, check])
  return (
    <main className="alumni-verify">
      <div className="panel op-card">
        <ShieldCheck size={32} />
        <h1>Verify a transcript</h1>
        <p>Enter the verification code from the school’s copy. Names and grades stay private.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setLookup(code.trim().toLowerCase())
            setCheck((n) => n + 1)
          }}
        >
          <label>
            Verification code
            <input
              required
              value={code}
              maxLength={32}
              onChange={(e) => {
                setCode(e.target.value)
                setLookup('')
                setReceipt(undefined)
                compare('')
              }}
            />
          </label>
          <button className="primary">Check code</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {receipt && (
          <section key={lookup}>
            <h2>{receipt.revoked ? 'Revoked on ' + day(receipt.revoked) : 'Valid issuance code'}</h2>
            <p>
              {receipt.school} · Issued {day(receipt.issued)}
            </p>
            {receipt.demo && <b>Sample school · Demonstration only</b>}
            {!receipt.revoked && (
              <>
                <p>
                  This code confirms issuance. To verify the contents, choose the original JSON file supplied
                  by the graduate. Your device compares it locally.
                </p>
                <label>
                  Original transcript file
                  <input
                    type="file"
                    accept=".json"
                    onChange={async (e) => {
                      const input = e.currentTarget
                      const file = input.files?.[0]
                      compare('')
                      if (!file) return
                      if (file.size > 8 * 1024 * 1024) return compare('Choose an original file under 8 MB.')
                      try {
                        const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
                        if (!input.isConnected || input.files?.[0] !== file) return
                        const match =
                          Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join(
                            '',
                          ) === receipt.digest
                        compare(
                          match
                            ? 'Verified. The file matches the issued copy.'
                            : 'Mismatch. This file differs from the issued copy.',
                        )
                      } catch {
                        compare('The browser could not check this file.')
                      }
                    }}
                  />
                </label>
                <strong role="status">{comparison}</strong>
              </>
            )}
          </section>
        )}
        <a href={home}>Return to school</a>
      </div>
    </main>
  )
}
