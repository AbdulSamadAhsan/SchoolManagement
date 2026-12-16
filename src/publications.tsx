import { useLayoutEffect, useRef, useState } from 'react'
import { Award, Ban, Megaphone, Pencil, Plus, Printer, Search, Trash2 } from 'lucide-react'
import { compare, roles, schoolYear, serverTime, type Actions, type Role } from './model'
import { Empty, Modal } from './ui'
import { SubmitForm } from './forms'
import { useBranding } from './school-brand'
import './publications.css'

const audiences = { all: 'Everyone', student: 'Students', teacher: 'Teachers', parent: 'Parents' }
const statusColors = { Published: 'mint', Scheduled: 'blue', Expired: 'peach' }

interface Notice {
  id: string
  title: string
  message: string
  audience: keyof typeof audiences
  publishDate: string
  endDate: string | null
  status: keyof typeof statusColors
}

interface Certificate {
  completion?: { completedOn: string; qualification: string; schoolName: string }
  id: string
  title: string
  statement: string
  signatory: string
  recipientId: string
  recipient: string
  role: Extract<Role, 'student' | 'teacher'>
  className: string | null
  sessionName: string
  issuedOn: string
  revokedOn: string | null
  reason: string | null
}

export interface PublicationsState {
  notices?: Notice[]
  certificates?: Certificate[]
}

function dateLabel(iso: string) {
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

type NoticeDialog = { edit?: Notice } | { remove: Notice }

function NoticeEditor({
  notice,
  write,
  close,
  saved,
}: {
  notice?: Notice
  write: Actions['write']
  close: () => void
  saved: () => void
}) {
  const today = new Date(serverTime()).toISOString().slice(0, 10)
  const [start, setStart] = useState(notice?.publishDate || today)
  const scheduled = start > today
  async function save(data: FormData) {
    await write(
      notice ? 'notices/' + notice.id : 'notices',
      Object.fromEntries(data),
      notice ? 'PATCH' : 'POST',
      notice ? 'Notice updated' : scheduled ? 'Notice scheduled' : 'Notice published',
    )
    saved()
  }
  return (
    <Modal title={notice ? 'Edit notice' : 'Add notice'} close={close} icon={<Megaphone size={20} />}>
      <SubmitForm
        close={close}
        onSave={save}
        submit={notice ? 'Save changes' : scheduled ? 'Schedule notice' : 'Publish notice'}
      >
        <label>
          Title
          <input
            name="title"
            maxLength={120}
            required
            data-focus
            defaultValue={notice?.title}
            placeholder="e.g. Parent evening"
          />
        </label>
        <label>
          Message
          <textarea
            className="publication-message"
            name="message"
            required
            rows={5}
            maxLength={2400}
            defaultValue={notice?.message}
          />
        </label>
        <label>
          Audience
          <select name="audience" defaultValue={notice?.audience}>
            {Object.entries(audiences).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="publication-fields">
          <label>
            Publish date
            <input
              name="publishDate"
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              required
            />
          </label>
          <label>
            End date <span className="muted">(optional)</span>
            <input
              type="date"
              name="endDate"
              min={start}
              defaultValue={notice?.endDate || ''}
              aria-label="End date"
            />
          </label>
        </div>
        <small>
          Notices appear from midnight through the end of the last day in UTC. Leave the end date blank to
          keep the notice visible.
        </small>
      </SubmitForm>
    </Modal>
  )
}

export function Notices({ school, write }: Actions) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [dialog, setDialog] = useState<NoticeDialog | null>(null)
  const admin = school.user.role === 'admin'
  const notices = school.notices || []
  const results = notices.filter(
    (n) =>
      (!status || n.status === status) &&
      [n.title, n.message, audiences[n.audience]].some((text) =>
        text.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  function close() {
    setDialog(null)
  }
  function saved() {
    setQuery('')
    setStatus('')
    close()
  }
  return (
    <div className="publication-page">
      <div className="page-head">
        <h1>Notice board</h1>
        {admin && (
          <button className="primary" onClick={() => setDialog({})}>
            <Plus /> Add notice
          </button>
        )}
      </div>
      <section className="panel">
        <div className="toolbar">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search notices"
              placeholder="Search notices"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {admin && (
            <select aria-label="Notice status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All notices ({notices.length})</option>
              {Object.keys(statusColors).map((label) => (
                <option key={label} value={label}>
                  {label} ({notices.filter((n) => n.status === label).length})
                </option>
              ))}
            </select>
          )}
        </div>
        {results.map((notice) => (
          <article key={notice.id} className="publication-notice">
            <span className={'entry-icon tone ' + statusColors[notice.status]}>
              <Megaphone size={18} />
            </span>
            <div>
              <div className="publication-meta">
                <small>
                  {dateLabel(notice.publishDate)}
                  {notice.endDate && ' – ' + dateLabel(notice.endDate)}
                </small>
                <span>{audiences[notice.audience]}</span>
                {admin && <span className={'tone ' + statusColors[notice.status]}>{notice.status}</span>}
              </div>
              <h2>{notice.title}</h2>
              <p>{notice.message}</p>
            </div>
            {admin && (
              <div className="publication-controls">
                <button
                  className="icon-btn"
                  aria-label={'Edit notice ' + notice.title}
                  onClick={() => setDialog({ edit: notice })}
                >
                  <Pencil size={17} />
                </button>
                <button
                  className="icon-btn"
                  aria-label={'Delete notice ' + notice.title}
                  onClick={() => setDialog({ remove: notice })}
                >
                  <Trash2 size={17} />
                </button>
              </div>
            )}
          </article>
        ))}
        {!results.length && (
          <Empty
            title={notices.length ? 'No matching notices' : 'No notices yet'}
            hint={
              notices.length
                ? 'Try another search or filter.'
                : admin
                  ? 'Publish an announcement or schedule one for later.'
                  : 'School announcements will appear here.'
            }
          />
        )}
      </section>
      {dialog &&
        ('remove' in dialog ? (
          <Modal title="Delete notice?" close={close}>
            <SubmitForm
              close={close}
              submit="Delete notice"
              danger
              onSave={async () => {
                await write('notices/' + dialog.remove.id, {}, 'DELETE', 'Notice deleted')
                close()
              }}
            >
              <p>
                Remove <b>{dialog.remove.title}</b> from the notice board for everyone? This cannot be undone.
              </p>
            </SubmitForm>
          </Modal>
        ) : (
          <NoticeEditor notice={dialog.edit} close={close} saved={saved} write={write} />
        ))}
    </div>
  )
}

const templates = [
  {
    title: 'Certificate of Achievement',
    statement:
      'In recognition of outstanding achievement and dedication to learning throughout this academic session.',
  },
  {
    title: 'Certificate of Participation',
    statement:
      'In appreciation of active participation in our school activities and contributions to the school community.',
  },
  {
    title: 'Certificate of Appreciation',
    statement: 'In recognition of dedicated service and an exceptional contribution to our school community.',
  },
  {
    title: 'Character Certificate',
    statement:
      'The student named above has demonstrated good conduct, integrity and respect for others during their time at this school.',
  },
  {
    title: 'School Leaving Certificate',
    statement:
      'This certifies that the student named above attended this school in the class shown and has now left the school.',
  },
  {
    title: 'Certificate of Enrolment',
    statement:
      'This certifies that the student named above is enrolled at this school for the academic session shown.',
  },
  {
    title: 'Experience Certificate',
    statement:
      'This certifies that the teacher named above served on our teaching staff during the academic session shown.',
  },
  {
    title: 'School Completion Certificate',
    statement:
      'This certifies that the student named above has successfully completed the prescribed course of study and fulfilled the school’s academic requirements for graduation.',
  },
  { title: '', statement: '' },
]

function IssueCertificate({
  school,
  write,
  close,
  saved,
}: Pick<Actions, 'school' | 'write'> & {
  close: () => void
  saved: () => void
}) {
  const [templateIndex, setTemplateIndex] = useState(0)
  const template = templates[templateIndex]
  const completion = template.title === 'School Completion Certificate'
  const today = new Date(serverTime()).toISOString().slice(0, 10)
  const [sessionId, selectSession] = useState(school.academicSessions?.find((s) => s.active)?.id || '')
  const session = school.academicSessions?.find((s) => s.id === sessionId)
  const latest = session && session.endDate < today ? session.endDate : today
  const [group, setGroup] = useState(school.students.length ? 'students' : 'teachers')
  const people = group === 'students' ? school.students : school.teachers
  return (
    <Modal wide title="Issue certificate" close={close} icon={<Award size={21} />}>
      <SubmitForm
        close={close}
        submit="Issue certificate"
        onSave={async (data) => {
          const statement = String(data.get('statement')).replace(/[\r\n]+/g, ' ')
          await write(
            'certificates',
            { ...Object.fromEntries(data), statement },
            'POST',
            'Certificate issued',
          )
          saved()
        }}
      >
        <div className="publication-fields">
          <label>
            Recipient type
            <select disabled={completion} value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="students">Student</option>
              <option value="teachers">Teacher</option>
            </select>
          </label>
          <label>
            Recipient
            <select key={group} required name="recipientId" defaultValue="" aria-label="Recipient" data-focus>
              <option value="" disabled>
                {people.length ? 'Select a recipient' : 'No ' + group + ' yet'}
              </option>
              {[...people].sort(compare).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.id}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Template
          <select
            value={templateIndex}
            onChange={(e) => {
              const index = Number(e.target.value)
              if (templates[index].title === 'School Completion Certificate') setGroup('students')
              setTemplateIndex(index)
            }}
          >
            {templates.map((t, i) => (
              <option key={i} value={i}>
                {t.title || 'Custom certificate'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Certificate title
          <input
            key={templateIndex}
            name="title"
            readOnly={completion}
            required
            maxLength={80}
            defaultValue={template.title}
          />
        </label>
        {completion && (
          <>
            <input type="hidden" name="kind" value="completion" />
            <div className="publication-fields">
              <label>
                Completion session
                <select
                  name="sessionId"
                  required
                  value={sessionId}
                  onChange={(e) => selectSession(e.target.value)}
                >
                  {school.academicSessions?.map((s) => (
                    <option key={s.id} value={s.id} disabled={s.startDate > today}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Completion date
                <input
                  key={sessionId}
                  type="date"
                  name="completedOn"
                  min={session?.startDate}
                  max={latest}
                  defaultValue={latest}
                  required
                />
              </label>
              <label>
                Final class (optional)
                <input name="finalClass" placeholder="e.g. Grade 12" maxLength={120} />
              </label>
              <label>
                Qualification (optional)
                <input name="qualification" placeholder="e.g. High School Diploma" maxLength={120} />
              </label>
            </div>
            <small>
              Leave the final class blank to use the recorded graduation class or, for the active session, the
              current class. Issuing a certificate leaves the roster unchanged.
            </small>
          </>
        )}
        <label>
          Statement
          <textarea
            key={templateIndex}
            className="publication-message"
            name="statement"
            required
            rows={3}
            maxLength={400}
            defaultValue={template.statement}
          />
        </label>
        <label>
          Signatory
          <input name="signatory" required maxLength={120} defaultValue="Principal" />
        </label>
        <small>
          Issued today for {completion ? session?.name : schoolYear(school)}. Check the text carefully. To
          correct a certificate, revoke it and issue a new one.
        </small>
      </SubmitForm>
    </Modal>
  )
}

function Document({ certificate: c }: { certificate: Certificate }) {
  const { name: schoolName, logo } = useBranding()
  const sheet = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    // Scale long names or descriptions uniformly to keep the entire signed
    // certificate on one landscape A4 page. All document units track its width.
    const page = sheet.current!
    const measure = () => {
      const { width, height } = page.getBoundingClientRect()
      if (height)
        page.parentElement!.style.setProperty(
          '--document-width',
          Math.min(270, (182 * width) / height) + 'mm',
        )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(page)
    measure()
    return () => observer.disconnect()
  }, [])
  const size = c.recipient.length > 60 ? '3.5cqw' : c.recipient.length > 30 ? '4.8cqw' : '6cqw'
  return (
    <article ref={sheet} className="publication-document" aria-label={'Certificate ' + c.id}>
      <div className="publication-letterhead">
        <img src={logo || '/classwell.svg'} alt="" />
        <b>{c.completion?.schoolName || schoolName}</b>
      </div>
      <h2>{c.title}</h2>
      <span>Presented to</span>
      <strong style={{ fontSize: size }}>{c.recipient}</strong>
      <b>
        {roles[c.role]} · {c.recipientId}
        {c.className && ' · ' + c.className} · {c.sessionName}
      </b>
      <p>{c.statement}</p>
      {c.completion && (
        <b>
          {c.completion.qualification && c.completion.qualification + ' · '}Completed on{' '}
          {dateLabel(c.completion.completedOn)}
        </b>
      )}
      <footer>
        <div>
          {dateLabel(c.issuedOn)}
          <span>Issued on</span>
        </div>
        <div>
          <Award aria-hidden />
          <b>{c.id}</b>
        </div>
        <div>
          {c.signatory}
          <span>Signature</span>
        </div>
      </footer>
      {c.revokedOn && <strong className="publication-watermark">Revoked</strong>}
    </article>
  )
}

export function Certificates({ school, write }: Actions) {
  return <CertificateRegister school={school} write={write} />
}

export function IssuedCertificates({
  school,
  recipientId,
}: Pick<Actions, 'school'> & { recipientId?: string }) {
  return <CertificateRegister school={school} recipientId={recipientId} />
}

function CertificateRegister({
  school,
  write,
  recipientId,
}: Pick<Actions, 'school'> & {
  write?: Actions['write']
  recipientId?: string
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [dialog, setDialog] = useState<Certificate | 'issue' | null>(null)
  const preview = useRef<HTMLElement>(null)
  const certificates = (school.certificates || []).filter(
    (c) => !recipientId || c.recipientId === recipientId,
  )
  const results = certificates.filter((c) =>
    [c.recipient, c.title, c.id, c.recipientId, c.sessionName, c.completion?.qualification || ''].some(
      (text) => text.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  const current = results.find((c) => c.id === selected) || results[0]
  const canIssue = school.students.length + school.teachers.length > 0
  const close = () => setDialog(null)
  function focusPreview() {
    requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'nearest' }))
  }
  return (
    <div className="publication-page">
      {write && (
        <div className="page-head">
          <h1>Certificates</h1>
          <button className="primary" disabled={!canIssue} onClick={() => setDialog('issue')}>
            <Plus /> Issue certificate
          </button>
        </div>
      )}
      <div className="publication-layout">
        <section className="panel publication-history" aria-label="Certificate history">
          <div className="panel-head">
            <h2>{write ? 'Issue history' : 'Certificates'}</h2>
            <span className="tag">{results.length}</span>
          </div>
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search certificates"
              placeholder="Name, title or ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="publication-list">
            {results.map((c) => (
              <button
                key={c.id}
                aria-pressed={c.id === current?.id}
                onClick={() => {
                  setSelected(c.id)
                  focusPreview()
                }}
              >
                <b>{c.recipient}</b>
                <span>{c.title}</span>
                <small>
                  {c.id} · {dateLabel(c.issuedOn)}
                  {c.revokedOn && <b> · Revoked</b>}
                </small>
              </button>
            ))}
            {!results.length && (
              <Empty
                title={certificates.length ? 'No matching certificates' : 'No certificates issued'}
                hint={
                  certificates.length
                    ? 'Try a different search.'
                    : !write
                      ? 'Issued certificates will appear here.'
                      : canIssue
                        ? 'Issue a certificate to start the register.'
                        : 'Add a student or teacher to get started.'
                }
              />
            )}
          </div>
        </section>
        <section className="panel publication-preview" ref={preview} aria-label="Certificate preview">
          <div className="panel-head">
            <h2>Preview</h2>
            {current && !current.revokedOn && (
              <button className="secondary" onClick={() => window.print()}>
                <Printer /> Print / Save PDF
              </button>
            )}
          </div>
          {current ? (
            <>
              <div className={'publication-stage' + (current.revokedOn ? '' : ' publication-print')}>
                <Document certificate={current} />
              </div>
              {current.revokedOn ? (
                <p className="publication-revoked">
                  <b>Revoked {dateLabel(current.revokedOn)}</b> · {current.reason}
                </p>
              ) : (
                write && (
                  <button className="text-btn publication-revoke" onClick={() => setDialog(current)}>
                    <Ban size={16} /> Revoke certificate
                  </button>
                )
              )}
            </>
          ) : (
            <Empty title="No certificate selected" hint="Choose an issued certificate to preview or print." />
          )}
        </section>
      </div>
      {write &&
        (dialog === 'issue' ? (
          <IssueCertificate
            school={school}
            write={write}
            close={close}
            saved={() => {
              setQuery('')
              setSelected('')
              close()
              focusPreview()
            }}
          />
        ) : (
          dialog && (
            <Modal title="Revoke certificate?" close={close}>
              <SubmitForm
                close={close}
                submit="Revoke certificate"
                danger
                onSave={async (data) => {
                  await write(
                    'certificates/' + dialog.id,
                    Object.fromEntries(data),
                    'PATCH',
                    'Certificate revoked',
                  )
                  close()
                }}
              >
                <p>
                  Revoke <b>{dialog.id}</b> issued to <b>{dialog.recipient}</b>? It will remain in the
                  register as revoked and can no longer be printed. This cannot be undone.
                </p>
                <label>
                  Reason
                  <input data-focus required maxLength={240} name="reason" />
                </label>
              </SubmitForm>
            </Modal>
          )
        ))}
    </div>
  )
}
