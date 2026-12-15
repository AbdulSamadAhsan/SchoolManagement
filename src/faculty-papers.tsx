import { useRef, useState, type PointerEvent } from 'react'
import { ArrowRight, PenLine, Plus, Printer, ShieldCheck, Trash2 } from 'lucide-react'
import { SubmitForm } from './forms'
import { type Actions } from './model'
import { Empty, Modal } from './ui'
import { levels, Remove, Scope, type Controls, type Paper } from './faculty'

function Generate({ school, write, close }: Controls) {
  const { session, subjects } = school.teaching!
  const bank = school.faculty!.questions!
  const first = subjects.find((s) => s.classIds.length && bank.some((q) => q.subjectId === s.id))!
  const [scope, select] = useState({ subjectId: first.id, classId: first.classIds[0] })
  const [topic, choose] = useState('')
  const questions = bank.filter((q) => q.subjectId === scope.subjectId)
  const topics = [...new Set(questions.map((q) => q.topic))]
  const available = levels.map(
    (level) => questions.filter((q) => q.level === level && (!topic || topic === q.topic)).length,
  )
  const [counts, update] = useState(available.map((n) => Math.min(n, 1)))
  const total = counts.reduce((sum, n) => sum + n, 0)
  function reset(subjectId: string, topic: string) {
    choose(topic)
    update(
      levels.map((level) =>
        Number(
          bank.some((q) => q.level === level && q.subjectId === subjectId && (!topic || q.topic === topic)),
        ),
      ),
    )
  }
  async function generate(data: FormData) {
    await write(
      'papers',
      {
        ...scope,
        sessionId: session.id,
        topic,
        counts,
        title: data.get('title'),
        instructions: data.get('instructions'),
        duration: Number(data.get('duration')),
      },
      'POST',
      'Question paper generated',
    )
    close()
  }
  return (
    <Modal wide title="Generate paper" close={close}>
      <SubmitForm submit="Generate paper" close={close} onSave={generate} disabled={!total || total > 40}>
        <label>
          Paper title
          <input data-focus name="title" placeholder="e.g. Midterm assessment" maxLength={120} required />
        </label>
        <div className="fac-pair">
          <Scope
            school={school}
            selected={scope}
            change={(next) => {
              if (next.subjectId !== scope.subjectId) reset(next.subjectId, '')
              select(next)
            }}
          />
          <label>
            Topic
            <select value={topic} onChange={(e) => reset(scope.subjectId, e.target.value)}>
              <option value="">All topics</option>
              {topics.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            Minutes
            <input type="number" name="duration" min={1} max={600} defaultValue={45} required />
          </label>
        </div>
        <fieldset className="fac-mix">
          <legend>Question mix</legend>
          {levels.map((level, i) => (
            <label key={level}>
              {level}
              <input
                aria-label={level + ' questions'}
                type="number"
                value={counts[i]}
                min={0}
                max={Math.min(40, available[i])}
                required
                onChange={(event) => update(counts.map((n, j) => (i === j ? Number(event.target.value) : n)))}
              />
              <small>of {available[i]}</small>
            </label>
          ))}
          <small>
            {total} of 40 questions. Each level draws distinct questions and balances topics where possible.
          </small>
        </fieldset>
        {!questions.length && <p className="error">Add questions for this subject in the question bank.</p>}
        <label>
          Instructions <span className="muted">(optional)</span>
          <textarea className="fac-text" rows={2} name="instructions" maxLength={700} />
        </label>
      </SubmitForm>
    </Modal>
  )
}

type DocumentProps = { paper: Paper }
function Stroke({ lines }: { lines: number[][][] }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
      {lines.map((line, i) => (
        <polyline key={i} points={line.map((point) => point.join(',')).join(' ')} />
      ))}
    </g>
  )
}
function Sign({ school, paper, write, close }: DocumentProps & Controls) {
  const [ink, draw] = useState<number[][][]>([])
  const drawing = useRef<number | null>(null)
  function point(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return [
      Math.round(400 * Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))),
      Math.round(120 * Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))),
    ]
  }
  async function approve(data: FormData) {
    await write(
      'papers/' + paper.id,
      {
        action: 'sign',
        revision: paper.revision,
        name: data.get('name'),
        digest: paper.digest,
        ink: ink.filter((line) => line.length > 1),
      },
      'PATCH',
      'Paper signed',
    )
    close()
  }
  return (
    <Modal title="Sign paper" close={close}>
      <SubmitForm submit="Sign paper" close={close} onSave={approve}>
        <p>
          Approve <strong>{paper.title}</strong> and its answer key. Your school account signs this saved
          version using a server-held Ed25519 key.
        </p>
        <label>
          Type your full name
          <input
            data-focus
            name="name"
            autoComplete="off"
            placeholder={school.user.name}
            required
            maxLength={120}
          />
        </label>
        <div>
          <div className="fac-ink-head">
            <b>Draw a signature (optional)</b>
            <button type="button" disabled={!ink.length} onClick={() => draw([])}>
              Clear
            </button>
          </div>
          <svg
            viewBox="0 0 400 120"
            className="fac-ink"
            role="img"
            aria-label="Signature drawing area"
            onPointerDown={(e) => {
              if (drawing.current !== null) return
              drawing.current = e.pointerId
              e.currentTarget.setPointerCapture(e.pointerId)
              draw([...ink, [point(e)]])
            }}
            onPointerMove={(e) => {
              if (drawing.current !== e.pointerId) return
              const next = point(e)
              draw((lines) =>
                lines.length ? [...lines.slice(0, -1), [...lines[lines.length - 1], next]] : lines,
              )
            }}
            onLostPointerCapture={() => (drawing.current = null)}
          >
            <Stroke lines={ink} />
          </svg>
        </div>
        <small>Signed papers are retained. You can revoke a signature later and keep the record.</small>
      </SubmitForm>
    </Modal>
  )
}
function Revoke({ paper, write, close }: DocumentProps & Controls) {
  return (
    <Modal title="Revoke signature" close={close}>
      <SubmitForm
        close={close}
        danger
        submit="Revoke signature"
        onSave={async (form) => {
          await write(
            'papers/' + paper.id,
            { action: 'revoke', revision: paper.revision, reason: form.get('reason') },
            'PATCH',
            'Signature revoked',
          )
          close()
        }}
      >
        <p>
          Withdraw approval of <b>{paper.title}</b>. This permanently marks the stored version as revoked.
        </p>
        <label>
          Reason
          <input name="reason" required maxLength={250} data-focus />
        </label>
      </SubmitForm>
    </Modal>
  )
}

function Printable({ paper, answerKey }: DocumentProps & { answerKey: boolean }) {
  const { approval, status } = paper
  return (
    <article className="fac-paper">
      <header>
        <div>{paper.schoolName}</div>
        <h2>{paper.title}</h2>
        <p>
          {paper.className} · {paper.subjectName} · {paper.sessionName}
        </p>
        <p>
          {paper.duration} minutes · {paper.total} {paper.total === 1 ? 'mark' : 'marks'} · {paper.id}
        </p>
      </header>
      {answerKey ? (
        <div className="fac-warning">
          <b>Answer key · Teacher copy</b>
        </div>
      ) : (
        <div className="fac-student">
          <span>Name</span>
          <span>Date</span>
        </div>
      )}
      {paper.instructions && <p>{paper.instructions}</p>}
      <ol className="fac-items">
        {paper.questions.map((question) => (
          <li key={question.id}>
            <b>[{question.points}]</b>
            <p>{question.prompt}</p>
            {!!question.choices.length && (
              <ol type="A">
                {question.choices.map((choice) => (
                  <li key={choice}>{choice}</li>
                ))}
              </ol>
            )}
            {answerKey && (
              <p className="fac-answer">
                <strong>Answer</strong> · {question.answer}
              </p>
            )}
          </li>
        ))}
      </ol>
      {approval && (
        <footer>
          {status === 'Verified' ? (
            <>
              {approval.ink.length > 0 && (
                <svg viewBox="0 0 400 120" width="150" height="45" aria-label="Signature">
                  <Stroke lines={approval.ink} />
                </svg>
              )}
              <b>Signed by {approval.name}</b>
              <small>
                {new Date(approval.signedAt).toLocaleString()} · {paper.id} · SHA-256{' '}
                {paper.digest.slice(0, 20)}
              </small>
            </>
          ) : (
            <b>Signature {status.toLowerCase()}</b>
          )}
        </footer>
      )}
    </article>
  )
}

type Dialog = 'generate' | 'remove' | 'sign' | 'revoke' | 'verify'
export function PaperManager({
  school,
  write,
  navigate,
  refresh,
}: Actions & { refresh?: () => Promise<void> }) {
  const papers = school.faculty?.papers || []
  const [selected, select] = useState('')
  const [key, showKey] = useState(false)
  const [dialog, open] = useState<Dialog | null>(null)
  const paper = papers.find((p) => p.id === selected) || papers[0]
  const controls = { school, write, close: () => open(null) }
  const [busy, check] = useState(false)
  const [error, warn] = useState('')
  const canCreate = school.teaching!.subjects.some(
    (s) => s.classIds.length && school.faculty?.questions?.some((q) => q.subjectId === s.id),
  )
  async function validate() {
    check(true)
    warn('')
    try {
      await refresh?.()
      open('verify')
    } catch (error) {
      warn((error as Error).message)
    } finally {
      check(false)
    }
  }
  return (
    <div className="faculty fac-print">
      <div className="page-head fac-head">
        <h1>Question papers</h1>
        <div className="fac-actions">
          <button className="secondary" onClick={() => navigate('questions')}>
            Question bank
            <ArrowRight size={16} />
          </button>
          <button className="primary" disabled={!canCreate} onClick={() => open('generate')}>
            <Plus size={17} />
            Generate paper
          </button>
        </div>
      </div>
      {!paper ? (
        <div className="panel">
          <Empty
            title="No papers yet"
            hint={
              canCreate
                ? 'Choose a class and difficulty mix to generate a printable paper.'
                : 'Save questions for a subject linked to a class before generating a paper.'
            }
          />
        </div>
      ) : (
        <>
          <section className="panel fac-paper-controls">
            <div className="fac-filters">
              <label className="fac-query">
                Saved paper
                <select
                  value={paper.id}
                  onChange={(e) => {
                    select(e.target.value)
                    showKey(false)
                    warn('')
                  }}
                >
                  {papers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} · {p.className} · {p.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Print version
                <select value={key ? 'key' : 'paper'} onChange={(e) => showKey(e.target.value === 'key')}>
                  <option value="paper">Student copy</option>
                  <option value="key">Answer key</option>
                </select>
              </label>
              <button
                className="secondary"
                disabled={['Revoked', 'Invalid'].includes(paper.status)}
                onClick={() => window.print()}
              >
                <Printer size={16} />
                Print or save PDF
              </button>
            </div>
            <div className="fac-actions">
              <span className="fac-line">
                Signature{' '}
                <span
                  className={
                    'tone ' +
                    (paper.status === 'Verified' ? 'mint' : paper.status === 'Unsigned' ? 'yellow' : 'pink')
                  }
                >
                  {paper.status}
                </span>
              </span>
              {paper.status === 'Unsigned' ? (
                <>
                  <button className="secondary" onClick={() => open('sign')}>
                    <PenLine size={16} />
                    Sign paper
                  </button>
                  <button
                    className="icon-btn danger"
                    aria-label="Delete paper"
                    onClick={() => open('remove')}
                  >
                    <Trash2 size={16} />
                  </button>
                </>
              ) : (
                <>
                  <button className="secondary" disabled={busy} onClick={validate}>
                    <ShieldCheck size={16} />
                    Verify signature
                  </button>
                  {paper.status === 'Verified' && (
                    <button className="danger" onClick={() => open('revoke')}>
                      Revoke signature
                    </button>
                  )}
                </>
              )}
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
            </div>
          </section>
          <Printable paper={paper} answerKey={key} />
        </>
      )}
      {dialog === 'generate' && (
        <Generate
          {...controls}
          close={() => {
            select('')
            showKey(false)
            controls.close()
          }}
        />
      )}
      {paper && dialog === 'sign' && <Sign {...controls} paper={paper} />}
      {paper && dialog === 'revoke' && <Revoke {...controls} paper={paper} />}
      {paper && dialog === 'verify' && (
        <Modal close={controls.close} title="Signature verification">
          <div className="form-body">
            <p>
              <b>
                {paper.status} · {paper.title}
              </b>
            </p>
            {paper.status === 'Verified' && (
              <p>
                The account signature matches the saved paper and answer key. Printed or edited copies are
                outside this check.
              </p>
            )}
            {paper.status === 'Revoked' && (
              <p>
                Revoked on {new Date(paper.revokedAt!).toLocaleString()}. {paper.reason}
              </p>
            )}
            {paper.status === 'Invalid' && (
              <p className="error">
                This signature does not match the stored document. Do not use this version.
              </p>
            )}
            {paper.approval && (
              <p>
                {paper.approval.name} · {new Date(paper.approval.signedAt).toLocaleString()}
              </p>
            )}
            <p>SHA-256 · {paper.digest}</p>
          </div>
        </Modal>
      )}
      {paper && dialog === 'remove' && (
        <Remove {...controls} title="Delete paper" label={paper.title} path="papers" row={paper} />
      )}
    </div>
  )
}
