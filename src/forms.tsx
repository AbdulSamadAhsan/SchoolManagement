import { schoolCode } from './school-code'
import { RecoveryDialog } from './recovery'
import { useBranding } from './school-brand'
import { useState, useRef, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, CircleAlert, CircleHelp, Eye, EyeOff, LockKeyhole, Mail, Trash2 } from 'lucide-react'
import {
  assignmentLabels,
  classesOf,
  classMembers,
  compare,
  firstLetter,
  roles,
  subjectTeachers,
  types,
  type Actions,
  type Collection,
  type Entity,
  type Item,
  type Person,
  type Write,
} from './model'
import { Avatar, Brand, EntryIcon, Modal, Selection } from './ui'

export function SubmitForm({
  onSave,
  close,
  submit,
  children,
  danger = false,
  disabled = false,
}: {
  onSave: (data: FormData) => Promise<void>
  close?: () => void
  submit: string
  children: ReactNode
  danger?: boolean
  disabled?: boolean
}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const errorBox = useRef<HTMLDivElement>(null)
  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving || disabled) return
    setSaving(true)
    setError('')
    try {
      await onSave(new FormData(e.currentTarget))
    } catch (err) {
      setError((err as Error).message)
      requestAnimationFrame(() => errorBox.current?.scrollIntoView({ block: 'nearest' }))
    } finally {
      setSaving(false)
    }
  }
  return (
    <form onSubmit={handleSubmit}>
      <div className="form-body">
        {children}
        {error && (
          <div ref={errorBox} role="alert" className="error">
            <CircleAlert size={17} />
            {error}
          </div>
        )}
      </div>
      <div className="modal-actions">
        {close && (
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
        )}
        <button
          type="submit"
          className={'primary ' + (danger ? 'destructive' : '')}
          disabled={saving || disabled}
        >
          {saving ? (submit === 'Sign in' ? 'Signing in…' : 'Saving…') : submit}
          {submit === 'Sign in' && !saving && <ArrowRight aria-hidden="true" />}
        </button>
      </div>
    </form>
  )
}
function ProfileFields({ person, account = false }: { person?: Person; account?: boolean }) {
  return (
    <>
      <label>
        Full name
        <input
          name="name"
          defaultValue={person?.name}
          placeholder="Enter full name"
          autoComplete="off"
          required
          maxLength={120}
          data-focus
        />
      </label>
      <label>
        Email address{!account && <span className="muted"> (optional)</span>}
        <input
          name="email"
          type="email"
          defaultValue={person?.email}
          placeholder="name@example.com"
          autoComplete="off"
          maxLength={254}
          required={account}
        />
      </label>
    </>
  )
}
function PasswordField({ editing = false }: { editing?: boolean }) {
  return (
    <label>
      {editing ? 'New password' : 'Password'} <span className="muted">(optional)</span>
      <input
        name="password"
        type="password"
        placeholder={editing ? 'Leave blank to keep the current password' : 'Follow school policy'}
        autoComplete="new-password"
        pattern="[^\s]{6,128}"
        title="Follow the school password policy. The default is six characters."
      />
      <small>
        {editing
          ? 'Follow the school password policy. The default is six characters.'
          : 'To enable sign-in, enter an email address and a password that meets school policy.'}
      </small>
    </label>
  )
}

interface EditorProps extends Actions {
  kind: Collection
  item?: Item
  assign?: boolean
  target?: 'teachers'
  classId?: string
  draft?: Record<string, string | string[]>
}
export function Editor({ school, open, kind, item, write, assign, classId, target, draft }: EditorProps) {
  const { label, icon: Icon, color } = types[kind]
  const assigningTeachers = kind === 'subjects' && target === 'teachers'
  const assignmentLabel = assigningTeachers ? 'Assign teachers' : assignmentLabels[kind]
  const title = assign ? assignmentLabel : (item ? 'Edit ' : 'Add ') + label
  const close = () => open(null)
  const selectionKind = assigningTeachers
    ? 'teachers'
    : kind === 'classes' || kind === 'teachers'
      ? 'subjects'
      : kind === 'parents'
        ? 'students'
        : 'classes'
  const [selected, setSelected] = useState<string[]>(() => {
    if (!item) return classId ? [classId] : []
    const restored = draft?.[types[selectionKind].label + 'Ids']
    if (Array.isArray(restored)) return restored
    if (typeof draft?.classId === 'string') return [draft.classId]
    if (assigningTeachers) return subjectTeachers(school, item.id).map((t) => t.id)
    if ('subjectIds' in item) return item.subjectIds
    if ('studentIds' in item) return item.studentIds
    if ('room' in item) return classMembers(school, item).subjects.map((s) => s.id)
    return classesOf(school, item).map((c) => c.id)
  })
  const person = kind === 'students' || kind === 'teachers' || kind === 'parents'
  async function onSave(data: FormData) {
    const record = Object.fromEntries(data.entries()) as Record<string, unknown>
    if (kind !== 'students') record[types[selectionKind].label + 'Ids'] = selected
    const message = assign ? 'Assignments updated' : firstLetter(label) + (item ? ' updated' : ' added')
    await write(kind + (item ? '/' + item.id : ''), record, item ? 'PATCH' : 'POST', message)
  }
  return (
    <Modal
      title={title}
      close={close}
      icon={
        <span className={'round-icon tone ' + color}>
          <Icon size={20} />
        </span>
      }
    >
      <SubmitForm submit={item ? 'Save changes' : title} onSave={onSave} close={close}>
        {assign && item ? (
          <div className="identity">
            <EntryIcon kind={kind} item={item} />
            <div>
              <b>{item.name}</b>
              <small>{item.id}</small>
            </div>
          </div>
        ) : person ? (
          <ProfileFields person={item ? ({ ...item, ...draft } as Person) : undefined} />
        ) : (
          <>
            <label>
              {firstLetter(label)} name
              <input
                name="name"
                defaultValue={draft?.name ?? item?.name}
                placeholder={kind === 'classes' ? 'e.g. Grade 7A' : 'e.g. Biology'}
                required
                data-focus
                maxLength={120}
              />
            </label>
            {kind === 'classes' ? (
              <label>
                Room <span className="muted">(optional)</span>
                <input
                  name="room"
                  defaultValue={draft?.room ?? (item && 'room' in item ? item.room : '')}
                  placeholder="e.g. 101"
                  maxLength={120}
                />
              </label>
            ) : (
              <label>
                Subject code <span className="muted">(optional)</span>
                <input
                  name="code"
                  defaultValue={draft?.code ?? (item && 'code' in item ? item.code : '')}
                  placeholder="e.g. BIO"
                  maxLength={120}
                />
              </label>
            )}
          </>
        )}
        {kind === 'students' ? (
          <label>
            Class
            <select name="classId" defaultValue={selected[0] || ''}>
              <option value="">Unassigned</option>
              {[...school.classes].sort(compare).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {!school.classes.length && <small>Create a class to enroll this student.</small>}
          </label>
        ) : (
          <Selection
            selected={selected}
            setSelected={setSelected}
            title={assignmentLabel}
            items={[...school[selectionKind]].sort(compare)}
            kind={selectionKind}
          />
        )}
        {person && !assign && <PasswordField editing={!!item} />}
      </SubmitForm>
    </Modal>
  )
}

export function DeleteDialog({ open, write, kind, item }: Actions & Entity) {
  const close = () => open(null)
  const label = types[kind].label
  return (
    <Modal
      title={'Delete ' + label + '?'}
      icon={
        <span className="round-icon tone pink">
          <Trash2 size={20} />
        </span>
      }
      close={close}
    >
      <SubmitForm
        submit={'Delete ' + label}
        close={close}
        danger
        onSave={() => write(kind + '/' + item.id, {}, 'DELETE', firstLetter(label) + ' deleted')}
      >
        <p>
          Are you sure you want to delete <strong>{item.name}</strong>?{' '}
          {kind === 'teachers'
            ? 'This will remove their account and subject assignments. '
            : 'This will remove all associated assignments. '}
          {kind === 'classes' && 'Students will become unassigned. '}This action cannot be undone.
        </p>
      </SubmitForm>
    </Modal>
  )
}

export function AccountDialog({ school, open, write }: Actions) {
  const close = () => open(null)
  return (
    <Modal title="Account settings" close={close}>
      <SubmitForm
        submit="Save changes"
        close={close}
        onSave={(data) => write('account', Object.fromEntries(data), 'POST', 'Account updated')}
      >
        <div className="identity">
          <Avatar person={school.user} size={44} />
          <div>
            <b>{school.user.name}</b>
            <small>{school.user.customTitle || roles[school.user.role]}</small>
          </div>
        </div>
        <ProfileFields person={school.user} account />
        <div>
          <label htmlFor="current-password">Current password</label>
          <input
            id="current-password"
            aria-describedby="current-hint"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your current password"
          />
          <small id="current-hint">Required to change your email address or password.</small>
        </div>
        <PasswordField editing />
      </SubmitForm>
    </Modal>
  )
}
export function Login({ write, demo }: { write: Write; demo: boolean }) {
  const [recover, recovering] = useState(false)
  const [challenge, setChallenge] = useState(false)
  const [email, setEmail] = useState('')

  const { name: schoolName, tagline } = useBranding()
  const [visible, setVisible] = useState(false)
  return (
    <main className="login">
      <div className="login-card">
        <div className="welcome-art">
          <Brand />
          <div className="welcome-school">
            <h2>{schoolName}</h2>
            <p>{tagline || 'School management portal'}</p>
          </div>
          <img className="welcome-scene" src="/art/welcome.svg" alt="" />
        </div>
        <section className="login-details" aria-labelledby="login-title">
          <h1 id="login-title">Welcome back</h1>
          <p className="muted">
            {schoolCode ? 'Sign in to ' + schoolName + ' · ' + schoolCode : 'Sign in to your school account.'}
          </p>
          <SubmitForm
            submit="Sign in"
            onSave={async (data) => {
              try {
                await write('login', Object.fromEntries(data))
              } catch (e) {
                if ((e as Error).message === 'Two-step verification required.') {
                  setChallenge(true)
                  requestAnimationFrame(() => document.getElementById('login-otp')?.focus())
                }
                throw e
              }
            }}
          >
            <div>
              <label htmlFor="login-email">Email address</label>
              <div className="input-wrap">
                <Mail aria-hidden="true" size={19} />
                <input
                  id="login-email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    setChallenge(false)
                  }}
                  name="email"
                  type="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Enter your email address"
                  maxLength={254}
                  required
                />
              </div>
            </div>
            <div>
              <label htmlFor="login-password">Password</label>
              <div className="input-wrap">
                <LockKeyhole aria-hidden="true" size={19} />
                <input
                  id="login-password"
                  name="password"
                  type={visible ? 'text' : 'password'}
                  autoComplete="current-password"
                  spellCheck={false}
                  autoCapitalize="none"
                  placeholder="Enter your password"
                  required
                />
                <button
                  type="button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </div>
            {challenge && (
              <label>
                Verification code
                <input
                  name="code"
                  id="login-otp"
                  autoComplete="one-time-code"
                  placeholder="Authenticator or recovery code"
                  maxLength={50}
                  required
                />
              </label>
            )}
          </SubmitForm>
          <button type="button" className="text-btn forgot-link" onClick={() => recovering(true)}>
            Forgot password?
          </button>
          {recover && (
            <RecoveryDialog
              email={email}
              demo={demo}
              close={() => {
                recovering(false)
                setChallenge(false)
              }}
            />
          )}
          <div className="school-public-links">
            <a href="#website">School website</a>
            <span aria-hidden>·</span>
            <a href="#apply">Apply for admission</a>
          </div>
          <details className="login-help">
            <summary>
              <CircleHelp size={16} /> Need help signing in?
            </summary>
            <p>
              Use the email address and password your school provided. Passwords are case-sensitive. Contact
              your school administrator for a password reset.
            </p>
          </details>
        </section>
      </div>
    </main>
  )
}
