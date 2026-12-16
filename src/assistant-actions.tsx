import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  BookOpenCheck,
  CalendarCheck,
  CalendarMinus,
  Check,
  ClipboardCheck,
  ContactRound,
  FilePenLine,
  GraduationCap,
  Landmark,
  LockKeyhole,
  ShieldCheck,
  UserCheck,
  type LucideIcon,
} from 'lucide-react'
import { request, type Write } from './model'
import './assistant-actions.css'

const icons: Record<string, LucideIcon> = {
  attendance: ClipboardCheck,
  staffAttendance: UserCheck,
  payment: Banknote,
  transfer: Landmark,
  decideLeave: CalendarCheck,
  records: FilePenLine,
  marks: GraduationCap,
  applyLeave: CalendarCheck,
  cancelLeave: CalendarMinus,
  studyPlan: BookOpenCheck,
  contact: ContactRound,
}
export type Tool = { kind: string; title: string }
type Field = {
  name: string
  label: string
  type: 'select' | 'date' | 'text' | 'textarea' | 'number'
  value: string
  options?: { value: string; label: string }[]
  refresh?: boolean
  optional?: boolean
  maxLength?: number
  placeholder?: string
}
type Review = { token: string; rows: [string, string][]; warning?: string; success: string }
export type Form = Tool & { fields: Field[]; hint?: string; review?: Review }
export type Scope = { studentId?: string; classId?: string; subjectId?: string }
export type Draft = { form: Form; question: string; scope: Scope }
type Values = Record<string, string>
export function actionForm(kind: string, question: string, scope: Scope, values: Values = {}) {
  return request<Form>('assistant', { kind, stage: 'form', question, ...scope, values }, 'POST')
}
export function Shortcuts({
  items,
  disabled,
  choose,
}: {
  items: Tool[]
  disabled: boolean
  choose: (kind: string) => void
}) {
  return (
    <div className="cw-ai-shortcuts" role="group" aria-label="School actions">
      {items.map(({ kind, title }) => {
        const Icon = icons[kind] || FilePenLine
        return (
          <button key={kind} disabled={disabled} onClick={() => choose(kind)}>
            <Icon size={16} />
            {title}
          </button>
        )
      })}
    </div>
  )
}
function defaults(fields: Field[]): Values {
  return Object.fromEntries(fields.map((f) => [f.name, f.value]))
}

export function ActionEditor({
  draft,
  write,
  cancel,
  saved,
}: {
  draft: Draft
  write: Write
  cancel: () => void
  saved: (form: Form, review: Review) => void
}) {
  const { question, scope } = draft
  const [form, setForm] = useState(draft.form)
  const [values, setValues] = useState(() => defaults(form.fields))
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const lock = useRef(false)
  const top = useRef<HTMLHeadingElement>(null)
  const { kind, title, fields, hint, review } = form
  const Icon = icons[kind] || FilePenLine
  const payload = { kind, question, ...scope, values }
  useEffect(() => {
    top.current?.focus({ preventScroll: true })
    top.current?.scrollIntoView({ block: 'nearest' })
  }, [review])
  async function run(task: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    warn('')
    try {
      await task()
    } catch (err) {
      warn((err as Error).message)
      if (review) setForm({ ...form, review: undefined })
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function update(f: Field, index: number, value: string) {
    warn('')
    const next = { ...values, [f.name]: value }
    if (!f.refresh) {
      setValues(next)
      if (!['payment', 'transfer', 'decideLeave', 'cancelLeave'].includes(kind))
        setForm({ ...form, hint: undefined })
      return
    }
    for (const later of fields.slice(index + 1)) delete next[later.name]
    void run(async () => {
      const updated = await actionForm(kind, question, scope, next)
      setForm(updated)
      setValues(defaults(updated.fields))
    })
  }
  function submit() {
    void run(async () => {
      const result = await request<Form>('assistant', { ...payload, stage: 'review' }, 'POST')
      setForm(result)
    })
  }
  function confirm() {
    if (!review) return
    void run(async () => {
      await write('assistant', { ...payload, stage: 'confirm', token: review.token }, 'POST')
      saved(form, review)
    })
  }
  const canReview = fields.length > 0 && fields.every((f) => f.optional || values[f.name]?.trim())
  return (
    <section className="cw-ai-edit" aria-label={title}>
      <div className="cw-ai-edit-head">
        <span>{review ? <ShieldCheck /> : <Icon />}</span>
        <div>
          <small>{review ? 'Step 2 of 2 · Review' : 'Step 1 of 2 · Details'}</small>
          <h2 tabIndex={-1} ref={top}>
            {title}
          </h2>
        </div>
        <button className="text-btn" disabled={busy} onClick={cancel}>
          Cancel
        </button>
      </div>
      {question && !review && (
        <p className="cw-ai-command" dir="auto">
          {question}
        </p>
      )}
      {review ? (
        <div className="cw-ai-check">
          <dl>
            {review.rows.map(([label, value], index) => (
              <div key={index}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {review.warning && <p className="cw-ai-warning">{review.warning}</p>}
          <p className="cw-ai-local">
            <ShieldCheck size={16} />
            Check the details before saving. This review is valid for five minutes.
          </p>
          <div className="cw-ai-step">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => setForm({ ...form, review: undefined })}
            >
              <ArrowLeft />
              Edit details
            </button>
            <button type="button" className="primary" disabled={busy} onClick={confirm}>
              <Check />
              {busy ? 'Saving…' : 'Confirm and save'}
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (canReview) submit()
          }}
        >
          {hint && <p className="cw-ai-hint">{hint}</p>}
          <div className="cw-ai-fields">
            {fields.map((f, index) => {
              const common = {
                name: f.name,
                value: values[f.name] ?? '',
                required: !f.optional,
                disabled: busy,
                'aria-label': f.label,
              }
              return (
                <label
                  key={f.name}
                  className={
                    f.type === 'select' ||
                    f.type === 'textarea' ||
                    (fields.length % 2 === 1 && index === fields.length - 1)
                      ? 'wide'
                      : ''
                  }
                >
                  <span>
                    {f.label}
                    {f.optional && <small> (optional)</small>}
                  </span>
                  {f.type === 'select' ? (
                    <select {...common} onChange={(e) => update(f, index, e.target.value)}>
                      {!f.options?.some((o) => !o.value) && <option value="">Choose an option</option>}
                      {f.options?.map((o) => (
                        <option value={o.value} key={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : f.type === 'textarea' ? (
                    <textarea
                      {...common}
                      rows={3}
                      placeholder={f.placeholder}
                      maxLength={f.maxLength}
                      onChange={(e) => update(f, index, e.target.value)}
                    />
                  ) : (
                    <input
                      {...common}
                      type={f.type}
                      step={f.type === 'number' ? 'any' : undefined}
                      maxLength={f.maxLength}
                      placeholder={f.placeholder}
                      autoComplete="off"
                      onChange={(e) => update(f, index, e.target.value)}
                    />
                  )}
                </label>
              )
            })}
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="cw-ai-step">
            <p className="cw-ai-local">
              <LockKeyhole size={16} />
              These details stay in Classwell.
            </p>
            {fields.length > 0 ? (
              <button type="submit" className="primary" disabled={busy || !canReview}>
                {busy ? 'Checking…' : 'Review changes'}
                <ArrowRight />
              </button>
            ) : (
              <button type="button" className="secondary" onClick={cancel}>
                Back to chat
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  )
}
