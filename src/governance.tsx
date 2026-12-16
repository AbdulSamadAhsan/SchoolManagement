import { BranchField, branchName } from './office-branch'
import { useState, useEffect } from 'react'
import { Download, KeyRound, Pencil, Plus, RefreshCw, Search, Trash2, UserPlus } from 'lucide-react'
import { request, type Actions } from './model'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import { displayAmount, displayDate, parseAmount } from './billing'
import { defaultDate } from './attendance'
import './governance.css'

interface Preset {
  id: string
  name: string
  grants: string[]
  branchRequired: boolean
}
interface Role extends Preset {
  revision: number
}
interface Officer {
  id: string
  name: string
  email: string
  enabled: boolean
  revision: number
  roleId: string
  additionalRoleIds: string[]
  branchId: string | null
}
interface Expense {
  branchId?: string | null
  id: string
  sessionName: string
  requesterId: string
  requester: string
  submitted: string
  name: string
  category: string
  date: string
  amountMinor: number
  reference: string
  status: string
  note: string
  reviewer: string | null
  reviewed: string | null
  transactionId: string | null
  voided: number
}
export interface GovernanceState {
  oversight?: {
    scope: string
    sessionId: string
    classes: {
      id: string
      name: string
      students: number
      present: number
      marked: number
      exams: number
      average: number | null
      billedMinor: number
      paidMinor: number
    }[]
    teachers: number
    staffPresent: number
    staffMarked: number
  }
  officeAccess?: {
    grants: string[]
    branch: string | null
    roleId: string
    roles: { id: string; name: string }[]
  }
  accessControl?: {
    presets: Preset[]
    roles: Role[]
    accounts: Officer[]
    options: { key: string; label: string; branchAllowed: boolean }[]
  }
  spending?: { submit: boolean; review: boolean; configure: boolean; required: boolean; requests: Expense[] }
}
type AccessDialog =
  { view: 'role'; role?: Role } | { view: 'officer'; officer?: Officer } | { view: 'remove'; role: Role }
export function Access({ school, write }: Actions) {
  const { roles, accounts, options, presets } = school.accessControl!
  const branches = school.registry?.branches || []
  const branchGrants = options.filter((o) => o.branchAllowed).map((o) => o.key)
  const isScoped = (role: Preset) => role.grants.every((key) => branchGrants.includes(key))
  const unused = presets.filter((p) => !roles.some((r) => r.name.toLowerCase() === p.name.toLowerCase()))
  const [selectedRole, selectRole] = useState('')
  const [additional, setAdditional] = useState<string[]>([])
  const [branch, selectBranch] = useState('')
  const [dialog, show] = useState<AccessDialog>()
  const [presetId, choosePreset] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [branchOnly, setBranchOnly] = useState(false)
  const [roleName, setRoleName] = useState('')
  const applyPreset = (preset?: Preset) => {
    choosePreset(preset?.id || '')
    setChosen(preset?.grants || [])
    setBranchOnly(preset?.branchRequired || false)
    setRoleName(preset?.name || '')
  }
  const editor = (role?: Role) => {
    applyPreset(role)
    show({ view: 'role', role })
  }
  const close = () => {
    show(undefined)
    selectRole('')
    setAdditional([])
    selectBranch('')
  }
  const who = dialog?.view === 'officer' ? dialog.officer : undefined
  const current = dialog?.view === 'role' ? dialog.role : undefined
  const choices = [...roles, ...unused]
  const assigned = choices.find((r) => r.id === (selectedRole || who?.roleId))
  const group = choices.filter((r) => r.id === assigned?.id || additional.includes(r.id))
  const scopedRole = assigned && group.every(isScoped)
  const needsBranch = group.some((r) => r.branchRequired)
  const members = current
    ? accounts.filter((a) => a.roleId === current.id || a.additionalRoleIds.includes(current.id))
    : []
  const restricted = members.some((a) => a.branchId)
  const schoolWide = members.some((a) => !a.branchId)
  const exclusive = (key: string) => ['graduates', 'network'].includes(key)
  const describe = (role: Preset) =>
    options
      .filter((o) => role.grants.includes(o.key))
      .map((o) => o.label)
      .join(' · ')
  const assign = (role?: Preset) => {
    selectRole(role?.id || '')
    show({ view: 'officer' })
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Roles &amp; permissions</h1>
          <p className="date">Assign a preset to a new account or tailor the permissions in a custom role.</p>
        </div>
        <button className="primary" onClick={() => editor()}>
          <Plus />
          New role
        </button>
      </div>
      <section className="panel gov-list">
        <div className="panel-head">
          <h2>School roles · {roles.length}</h2>
        </div>
        {roles.map((role) => (
          <div key={role.id} className="gov-row">
            <span className="entry-icon tone mint">
              <KeyRound size={19} />
            </span>
            <div>
              <b>{role.name}</b>
              <small>
                {role.branchRequired && 'Single branch only · '}
                {describe(role)}
              </small>
            </div>
            <div className="gov-buttons">
              <button className="text-btn" onClick={() => assign(role)} aria-label={'Assign ' + role.name}>
                Assign
              </button>
              <button className="secondary" onClick={() => editor(role)} aria-label={'Edit ' + role.name}>
                <Pencil />
                Edit
              </button>
              <button
                className="icon-btn danger"
                aria-label={'Delete ' + role.name}
                onClick={() => show({ view: 'remove', role })}
              >
                <Trash2 size={17} />
              </button>
            </div>
          </div>
        ))}
        {!roles.length && (
          <p>No saved roles yet. Choose a preset when adding staff to save it here for reuse.</p>
        )}
      </section>
      <section className="panel gov-list">
        <div className="panel-head">
          <h2>Staff accounts</h2>
          <button className="secondary" onClick={() => assign()}>
            <UserPlus />
            Add staff
          </button>
        </div>
        {accounts.map((a) => (
          <div key={a.id} className="gov-row">
            <div>
              <b>{a.name}</b>
              <small>
                {a.email} ·{' '}
                {[a.roleId, ...a.additionalRoleIds]
                  .map((id) => roles.find((r) => r.id === id)?.name)
                  .join(' / ')}{' '}
                · {a.branchId ? branches.find((b) => b.id === a.branchId)?.name : 'All branches'} ·{' '}
                {a.enabled ? 'Active' : 'Paused'}
              </small>
            </div>
            <button
              className="secondary"
              onClick={() => {
                setAdditional(a.additionalRoleIds)
                selectBranch(a.branchId || '')
                show({ view: 'officer', officer: a })
              }}
              aria-label={'Edit ' + a.name}
            >
              <Pencil />
              Edit
            </button>
          </div>
        ))}
        {!accounts.length && <p>Staff and alumni sign in with their own email and password.</p>}
      </section>
      {!!unused.length && (
        <section className="panel gov-list">
          <div className="panel-head">
            <h2>Role presets</h2>
          </div>
          <div className="gov-presets">
            {unused.map((preset) => (
              <button className="gov-preset" key={preset.id} onClick={() => assign(preset)}>
                <UserPlus size={17} />
                <span>
                  {preset.name}
                  <small>
                    {preset.branchRequired
                      ? 'Single branch only'
                      : isScoped(preset)
                        ? 'One or all branches'
                        : 'School-wide'}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {dialog?.view === 'role' && (
        <Modal close={close} title={current ? 'Edit role' : 'New role'} wide>
          <SubmitForm
            close={close}
            submit={current ? 'Save changes' : 'Create role'}
            disabled={!chosen.some((key) => key !== 'assistant')}
            onSave={async (d) => {
              await write(
                current ? 'accessroles/' + current.id : 'accessroles',
                {
                  name: d.get('name'),
                  grants: chosen,
                  branchRequired: branchOnly,
                  revision: current?.revision,
                },
                current ? 'PATCH' : 'POST',
                'Role saved',
              )
              close()
            }}
          >
            {!current && (
              <label>
                Start with a preset
                <select
                  aria-label="Start with a preset"
                  value={presetId}
                  onChange={(e) => applyPreset(presets.find((p) => p.id === e.target.value))}
                >
                  <option value="">Custom permissions</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Role name
              <input
                name="name"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                data-focus
                required
                maxLength={55}
                placeholder="e.g. Librarian"
              />
            </label>
            <label>
              Branch policy
              <select
                value={branchOnly ? 'one' : 'any'}
                onChange={(e) => setBranchOnly(e.target.value === 'one')}
              >
                <option value="any">Allow school-wide accounts</option>
                <option
                  value="one"
                  disabled={schoolWide || chosen.some((key) => !branchGrants.includes(key))}
                >
                  Require a single branch
                </option>
              </select>
            </label>
            <p className="muted">
              {chosen.length} selected.{' '}
              {restricted || branchOnly
                ? 'Only permissions for one branch are available.'
                : 'Choose only branch permissions to support individual campus assignments.'}
              {current && ' Saving signs affected staff out immediately.'}
            </p>
            {[true, false].map((local) => (
              <div key={String(local)}>
                <h3 className="gov-heading">{local ? 'One or all branches' : 'School-wide only'}</h3>
                <div className="gov-options">
                  {options
                    .filter((o) => o.branchAllowed === local)
                    .map((o) => (
                      <label key={o.key}>
                        <input
                          type="checkbox"
                          name="grant"
                          value={o.key}
                          checked={chosen.includes(o.key)}
                          onChange={(e) =>
                            setChosen(
                              e.target.checked ? [...chosen, o.key] : chosen.filter((key) => key !== o.key),
                            )
                          }
                          disabled={
                            ((restricted || branchOnly) && !o.branchAllowed) ||
                            (!chosen.includes(o.key) &&
                              (chosen.some(exclusive) || (exclusive(o.key) && !!chosen.length)))
                          }
                        />
                        {o.label}
                      </label>
                    ))}
                </div>
              </div>
            ))}
            <p className="muted">
              Directory access includes password resets. Alumni and network access each require a dedicated
              account. Classwell AI summarizes only the tools selected for this role.
            </p>
          </SubmitForm>
        </Modal>
      )}
      {dialog?.view === 'remove' && (
        <Modal close={close} title="Delete role?">
          <SubmitForm
            close={close}
            submit="Delete role"
            danger
            onSave={async () => {
              await write(
                'accessroles/' + dialog.role.id,
                { revision: dialog.role.revision },
                'DELETE',
                'Role deleted',
              )
              close()
            }}
          >
            <p>Remove {dialog.role.name} from this school? Reassign its staff to other roles first.</p>
          </SubmitForm>
        </Modal>
      )}
      {dialog?.view === 'officer' && (
        <Modal close={close} title={who ? 'Edit staff account' : 'Add staff account'}>
          <SubmitForm
            close={close}
            submit={who ? 'Save changes' : 'Create account'}
            disabled={!!branch && scopedRole === false}
            onSave={async (d) => {
              await write(
                who ? 'officers/' + who.id : 'officers',
                {
                  ...Object.fromEntries(d),
                  enabled: d.get('enabled') === 'yes',
                  revision: who?.revision,
                  roleRevision: roles.find((r) => r.id === assigned?.id)?.revision,
                  additionalRoleIds: additional,
                  additionalRevisions: Object.fromEntries(
                    roles.filter((r) => additional.includes(r.id)).map((r) => [r.id, r.revision]),
                  ),
                },
                who ? 'PATCH' : 'POST',
                'Staff account saved',
              )
              close()
            }}
          >
            <label>
              Full name
              <input data-focus name="name" defaultValue={who?.name} required maxLength={120} />
            </label>
            <label>
              Email address
              <input
                type="email"
                name="email"
                autoComplete="off"
                defaultValue={who?.email}
                required
                maxLength={254}
              />
            </label>
            <label>
              {who ? 'New password (optional)' : 'Password'}
              <input
                type="password"
                name="password"
                aria-label={who ? 'New password (optional)' : 'Password'}
                required={!who}
                autoComplete="new-password"
                pattern="[^\s]{6,128}"
                maxLength={128}
                placeholder={who ? 'Leave blank to keep current password' : 'Enter a password'}
              />
              <small>Use the school password policy. The default is six characters without spaces.</small>
            </label>
            <label>
              Role
              <select
                name="roleId"
                aria-label="Role"
                required
                value={assigned?.id || ''}
                onChange={(e) => {
                  const next = e.target.value
                  if (assigned && additional.includes(next))
                    setAdditional(additional.map((id) => (id === next ? assigned.id : id)))
                  selectRole(next)
                }}
              >
                <option value="" disabled>
                  Select role
                </option>
                {!!roles.length && (
                  <optgroup label="School roles">
                    {roles.map((r) => (
                      <option
                        key={r.id}
                        value={r.id}
                        disabled={!!additional.length && r.grants.some(exclusive)}
                      >
                        {r.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {!!unused.length && (
                  <optgroup label="Create from preset">
                    {unused.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        disabled={!!additional.length && p.grants.some(exclusive)}
                      >
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {assigned && <small>{describe(assigned)}</small>}
            </label>
            {assigned && !assigned.grants.some(exclusive) && (
              <details className="gov-additional">
                <summary>Additional roles · {additional.length} selected</summary>
                <p className="muted">
                  Sign-in starts with {assigned.name}. Switch roles from the account menu. Only one role is
                  active at a time and all roles share branch access.
                </p>
                <div className="gov-options">
                  {choices
                    .filter((r) => r.id !== assigned.id && !r.grants.some(exclusive))
                    .map((r) => (
                      <label key={r.id}>
                        <input
                          type="checkbox"
                          checked={additional.includes(r.id)}
                          disabled={
                            !additional.includes(r.id) &&
                            (((!!branch || needsBranch) && !isScoped(r)) || (!scopedRole && r.branchRequired))
                          }
                          onChange={(e) =>
                            setAdditional(
                              e.target.checked
                                ? [...additional, r.id]
                                : additional.filter((id) => id !== r.id),
                            )
                          }
                        />
                        <span>
                          {r.name}
                          <small>
                            {r.branchRequired
                              ? 'Single branch only'
                              : isScoped(r)
                                ? 'One or all branches'
                                : 'School-wide'}
                          </small>
                        </span>
                      </label>
                    ))}
                </div>
                {group
                  .filter((role) => additional.includes(role.id))
                  .map((role) => (
                    <p key={role.id} className="muted">
                      <b>{role.name}</b> · {describe(role)}
                    </p>
                  ))}
              </details>
            )}
            <label>
              Branch access
              <select
                name="branchId"
                aria-label="Branch access"
                value={branch}
                onChange={(e) => selectBranch(e.target.value)}
                required={needsBranch}
              >
                <option value="" disabled={needsBranch}>
                  {needsBranch ? 'Select a branch' : 'All branches'}
                </option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id} disabled={!scopedRole}>
                    {b.name}
                  </option>
                ))}
              </select>
              <small>
                {needsBranch && !scopedRole
                  ? 'Remove incompatible additional roles before continuing.'
                  : needsBranch && branches.length
                    ? 'A selected role requires a single branch.'
                    : !branches.length
                      ? 'Create a branch to limit access to one campus.'
                      : scopedRole === false
                        ? 'A selected role requires school-wide access. Choose All branches to continue.'
                        : 'Branch access follows the current class and teacher rosters, including fee and staff attendance history.'}
              </small>
            </label>
            <label>
              Account status
              <select name="enabled" defaultValue={who?.enabled === false ? 'no' : 'yes'}>
                <option value="yes">Active</option>
                <option value="no">Paused</option>
              </select>
            </label>
            {who && <small>Saving signs this person out of all devices.</small>}
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

const decisions = { approve: 'Approve', decline: 'Decline', withdraw: 'Withdraw' }
type Choice = keyof typeof decisions
export function Approvals({ school, write }: Actions) {
  const { submit, review, configure, required, requests } = school.spending!
  const years = school.academicSessions || (school.teaching ? [school.teaching.session] : [])
  const [yearId, choose] = useState('')
  const year = years.find((s) => s.id === yearId) || years.find((s) => s.active) || years[0]
  const [filter, setFilter] = useState('')
  const [dialog, show] = useState<'new' | 'policy' | { row: Expense; action: Choice }>()
  const close = () => show(undefined)
  const visible = requests.filter((r) => !filter || r.status === filter)
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Expense approvals</h1>
          <p className="date">
            {review ? 'Review staff expenses and track your requests.' : 'Track your own expense requests.'}
          </p>
        </div>
        {submit && (
          <button className="primary" disabled={!year} onClick={() => show('new')}>
            <Plus />
            Request expense
          </button>
        )}
      </div>
      {configure && (
        <div className="panel gov-list">
          <div className="gov-row">
            <div>
              <b>Ledger approvals {required ? 'required' : 'optional'}</b>
              <small>
                {required
                  ? 'New expenses require a second reviewer.'
                  : 'Staff can still add expenses directly in Income & expenses.'}
              </small>
            </div>
            <button className="secondary" onClick={() => show('policy')}>
              Change policy
            </button>
          </div>
        </div>
      )}
      <section className="panel gov-list">
        <div className="panel-head">
          <h2>{requests.filter((r) => r.status === 'Pending').length} pending</h2>
          <select aria-label="Request status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All requests</option>
            {['Pending', 'Approved', 'Declined', 'Withdrawn'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        {visible.map((row) => (
          <div key={row.id} className="gov-row">
            <div>
              <b>
                {row.name} · {displayAmount(row.amountMinor)}
              </b>
              <small>
                {branchName(school, row.branchId) && branchName(school, row.branchId) + ' · '}
                {row.id} · {row.category} · {row.requester} · {displayDate(row.date)} · {row.sessionName}
                {row.reference ? ' · ' + row.reference : ''}
              </small>
              <small>
                {row.status}
                {row.reviewer ? ' by ' + row.reviewer : ''}
                {row.transactionId ? ' · ' + row.transactionId : ''}
                {row.voided ? ' (voided)' : ''}
                {row.note ? ' · ' + row.note : ''}
              </small>
            </div>
            {row.status === 'Pending' && (
              <div className="gov-buttons">
                {(row.requesterId === school.user.id
                  ? (['withdraw'] as const)
                  : review
                    ? (['decline', 'approve'] as const)
                    : []
                ).map((action) => (
                  <button
                    key={action}
                    className={action === 'approve' ? 'primary' : 'secondary'}
                    onClick={() => show({ action, row })}
                  >
                    {decisions[action]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {!visible.length && <p>No requests here. Approved expenses appear automatically in the ledger.</p>}
      </section>
      {dialog === 'policy' && (
        <Modal close={close} title="Ledger approval policy">
          <SubmitForm
            close={close}
            submit={required ? 'Allow direct expenses' : 'Require approvals'}
            onSave={async () => {
              await write(
                'expensepolicy',
                { required: !required, previous: required },
                'POST',
                'Approval policy updated',
              )
              close()
            }}
          >
            <p>
              {required
                ? 'Staff with ledger access will be able to post expenses directly again.'
                : 'All new expenses will require approval from someone other than the requester. Give another staff member review permission before submitting your own expenses.'}
            </p>
            <p className="muted">
              Existing requests, payments and payslips stay unchanged. Approved entries can be voided for
              corrections.
            </p>
          </SubmitForm>
        </Modal>
      )}
      {dialog === 'new' && year && (
        <Modal close={close} title="Request expense">
          <SubmitForm
            close={close}
            submit="Submit request"
            onSave={async (d) => {
              await write(
                'expenses',
                {
                  ...(d.has('branchId') ? { branchId: d.get('branchId') } : {}),
                  name: d.get('name'),
                  category: d.get('category'),
                  reference: d.get('reference'),
                  date: d.get('date'),
                  type: 'expense',
                  sessionId: year.id,
                  amountMinor: parseAmount(d.get('amount')),
                },
                'POST',
                'Expense submitted',
              )
              close()
            }}
          >
            <label>
              Academic session
              <select value={year.id} onChange={(e) => choose(e.target.value)}>
                {years.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <BranchField school={school} />
            <label>
              Description
              <input data-focus required name="name" maxLength={100} />
            </label>
            <label>
              Category
              <input name="category" required placeholder="e.g. Supplies" maxLength={50} />
            </label>
            <label>
              Amount
              <input type="number" name="amount" step="0.01" min="0.01" max="999999999.99" required />
            </label>
            <label>
              Transaction date
              <input
                key={year.id}
                name="date"
                type="date"
                min={year.startDate}
                max={year.endDate}
                required
                defaultValue={defaultDate(year)}
              />
            </label>
            <label>
              Reference (optional)
              <input name="reference" maxLength={100} />
            </label>
          </SubmitForm>
        </Modal>
      )}
      {typeof dialog === 'object' && (
        <Modal title={decisions[dialog.action] + ' expense?'} close={close}>
          <SubmitForm
            close={close}
            submit={decisions[dialog.action] + ' expense'}
            danger={dialog.action !== 'approve'}
            onSave={async (d) => {
              await write(
                'expenses/' + dialog.row.id,
                { action: dialog.action, note: d.get('note') },
                'PATCH',
                dialog.action === 'approve' ? 'Expense posted to the ledger' : 'Request updated',
              )
              close()
            }}
          >
            <p>
              {dialog.row.name} · {displayAmount(dialog.row.amountMinor)} · {dialog.row.sessionName}
            </p>
            {dialog.action === 'approve' && (
              <small>This will add the expense to the ledger immediately.</small>
            )}
            <label>
              {dialog.action === 'decline' ? 'Reason' : 'Note (optional)'}
              <input name="note" required={dialog.action === 'decline'} maxLength={350} />
            </label>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

interface AuditEvent {
  number: number
  time: string
  actorId: string
  actor: string
  role: string
  resource: string
  operation: string
  target: string
  changes: string
  outcome: string
}
interface AuditPage {
  events: AuditEvent[]
  resources: string[]
  more: boolean
}
function download(events: AuditEvent[]) {
  const escape = (raw: string | number) => {
    const v = String(raw)
    return '"' + (/^[\s]*[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"'
  }
  const rows = [
    ['Event', 'UTC', 'Actor ID', 'Name', 'Role', 'Module', 'Action', 'Record IDs', 'Fields', 'Outcome'],
    ...events.map((e) => [
      e.number,
      e.time,
      e.actorId,
      e.actor,
      e.role,
      e.resource,
      e.operation,
      e.target,
      e.changes,
      e.outcome,
    ]),
  ]
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([rows.map((r) => r.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }),
  )
  link.download = 'audit-' + events[0].number + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function Audit() {
  const [exporting, exportCount] = useState<number | null>(null)
  async function exportAll() {
    exportCount(0)
    const rows: AuditEvent[] = []
    try {
      let before: number | undefined
      do {
        const page: AuditPage = await request<AuditPage>('audit', { ...filters, before }, 'POST')
        rows.push(...page.events)
        before = page.more ? page.events.at(-1)?.number : undefined
        exportCount(rows.length)
      } while (before)
      if (rows.length) download(rows)
    } catch (e) {
      report((e as Error).message)
    } finally {
      exportCount(null)
    }
  }
  const [filters, apply] = useState<Record<string, FormDataEntryValue>>({})
  const [history, move] = useState<number[]>([])
  const [result, set] = useState<AuditPage>()
  const [error, report] = useState('')
  const [busy, wait] = useState(true)
  useEffect(() => {
    let ended = false
    wait(true)
    report('')
    request<AuditPage>('audit', { ...filters, before: history.at(-1) }, 'POST')
      .then((data) => {
        if (!ended) set(data)
      })
      .catch((e) => {
        if (!ended) report(e.message)
      })
      .finally(() => {
        if (!ended) wait(false)
      })
    return () => {
      ended = true
    }
  }, [filters, history])
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Audit logs</h1>
          <p className="date">Account activity and school changes in UTC</p>
        </div>
        <div className="gov-buttons">
          <button
            className="primary"
            disabled={busy || !!error || !result?.events.length || exporting !== null}
            onClick={exportAll}
          >
            <Download />
            {exporting === null ? 'Export all results' : 'Exporting ' + exporting + '…'}
          </button>
          <button
            className="secondary"
            disabled={busy || !!error || !result?.events.length}
            onClick={() => download(result!.events)}
          >
            <Download />
            Export page
          </button>
        </div>
      </div>
      <section className="panel gov-list">
        <form
          className="gov-search"
          onSubmit={(e) => {
            e.preventDefault()
            apply(Object.fromEntries(new FormData(e.currentTarget)))
            move([])
          }}
        >
          <label>
            Find activity
            <input name="search" type="search" placeholder="Name, action or ID" maxLength={100} />
          </label>
          <label>
            Module
            <select name="resource">
              <option value="">All modules</option>
              {result?.resources.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            From
            <input type="date" name="from" />
          </label>
          <label>
            To
            <input type="date" name="to" />
          </label>
          <button className="primary" disabled={busy}>
            <Search />
            Search
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Refresh audit logs"
            disabled={busy}
            onClick={() => move([])}
          >
            <RefreshCw />
          </button>
        </form>
        {error ? (
          <p role="alert">{error}</p>
        ) : busy ? (
          <p role="status">Loading activity…</p>
        ) : result?.events.length ? (
          result.events.map((event) => (
            <div key={event.number} className="gov-row">
              <div>
                <b>
                  {event.operation} · {event.resource} · {event.outcome}
                </b>
                <small>
                  {event.actor} {event.actorId} · {event.role}
                  {event.target ? ' · ' + event.target : ''}
                </small>
                {event.changes && <small>Fields · {event.changes}</small>}
              </div>
              <small>
                #{event.number} · {event.time.slice(0, 19).replace('T', ' ')}
              </small>
            </div>
          ))
        ) : (
          <p>No matching activity.</p>
        )}
        <div className="gov-buttons gov-pagination">
          <button
            className="secondary"
            disabled={!history.length || busy}
            onClick={() => move(history.slice(0, -1))}
          >
            Newer
          </button>
          <span>Page {history.length + 1}</span>
          <button
            className="secondary"
            disabled={!result?.more || busy || !!error}
            onClick={() => move([...history, result!.events.at(-1)!.number])}
          >
            Older
          </button>
        </div>
      </section>
    </>
  )
}
