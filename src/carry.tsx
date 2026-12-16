import { useState } from 'react'
import { ArrowRight, CalendarRange, Settings2 } from 'lucide-react'
import { displayAmount, displayDate } from './billing'
import { SubmitForm } from './forms'
import type { Actions } from './model'
import { Empty, Modal } from './ui'
import './treasury.css'

type Link = {
  sessionId: string
  sourceId: string
  originalMinor: number
  balanceMinor: number
  carriedAt: string
  feeId: string
  name: string
  student: string
  studentId: string
  dueDate: string
}

export interface CarryState {
  carry?: {
    enabled: boolean
    revision: number
    links: Link[]
    preview: { count: number; totalMinor: number }
  }
}

export function Carry({ school, write, navigate }: Actions) {
  const { enabled, revision, links, preview } = school.carry!
  const sessions = school.academicSessions!
  const [id, select] = useState('')
  const [query, search] = useState('')
  const [filter, choose] = useState('Outstanding')
  const [dialog, show] = useState<'configure' | 'apply'>()
  const close = () => show(undefined)
  const session = sessions.find((s) => s.id === id) || sessions.find((s) => s.active)!
  const selected = links.filter((l) => l.sessionId === session.id)
  const open = selected.filter((l) => l.balanceMinor > 0)
  const rows = selected.filter(
    (l) =>
      (filter === 'All' || filter === (l.balanceMinor > 0 ? 'Outstanding' : 'Settled')) &&
      [l.student, l.studentId, l.name, l.feeId].join(' ').toLowerCase().includes(query.toLowerCase().trim()),
  )
  const toggle = enabled ? 'Turn off carry-forward' : 'Enable carry-forward'
  return (
    <div className="treasury">
      <div className="page-head">
        <div>
          <h1>Fee carry-forward</h1>
          <p className="date">Track earlier unpaid fees from the session you’re working in.</p>
        </div>
        <button className="secondary" onClick={() => navigate('academics')}>
          <CalendarRange /> Academic sessions
        </button>
      </div>
      <section className="panel">
        <div className="panel-head">
          <div className="treasury-description">
            <h2>Automatic carry-forward · {enabled ? 'On' : 'Off'}</h2>
            <small>
              When you activate a session, include outstanding fees from all sessions that ended before it
              began. Each balance stays linked to the original fee.
            </small>
          </div>
          <button className={enabled ? 'secondary' : 'primary'} onClick={() => show('configure')}>
            <Settings2 />
            {toggle}
          </button>
        </div>
        {enabled && session.active && preview.count > 0 && (
          <div className="treasury-row">
            <div className="treasury-description">
              <b>
                {preview.count} more eligible · {displayAmount(preview.totalMinor)}
              </b>
              <small>
                Include balances that were outstanding before you enabled this setting or were added later.
              </small>
            </div>
            <button className="secondary" onClick={() => show('apply')}>
              Carry forward now
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <div className="panel-head">
          <div className="treasury-description">
            <h2>{displayAmount(open.reduce((sum, l) => sum + l.balanceMinor, 0))} outstanding</h2>
            <small>
              {open.length} open · {selected.length - open.length} settled in the selected list
            </small>
          </div>
          <select aria-label="Academic session" value={session.id} onChange={(e) => select(e.target.value)}>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.active ? ' · Active' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="treasury-row">
          <input
            className="treasury-description"
            type="search"
            aria-label="Find a carried fee"
            placeholder="Student or fee…"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select aria-label="Balance status" value={filter} onChange={(e) => choose(e.target.value)}>
            {['Outstanding', 'Settled', 'All'].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
        {!rows.length && (
          <Empty
            title={selected.length ? 'No matching fees' : 'No fees carried forward'}
            hint={
              selected.length
                ? 'Try another search or status.'
                : 'Carried fees for this session will appear here.'
            }
          />
        )}
        {rows.map((l) => (
          <div className="treasury-row" key={l.feeId}>
            <div className="treasury-description">
              <b>
                {l.student} · {l.studentId}
              </b>
              <small>
                {l.name} · {l.feeId} · Due {displayDate(l.dueDate)}
              </small>
              <small>From {sessions.find((s) => s.id === l.sourceId)?.name}</small>
            </div>
            <div className="treasury-description">
              <b className={l.balanceMinor ? 'warning' : 'credit'}>
                {l.balanceMinor ? displayAmount(l.balanceMinor) + ' outstanding' : 'Settled'}
              </b>
              <small>
                {displayAmount(l.originalMinor)} carried on {displayDate(l.carriedAt.slice(0, 10))}
              </small>
            </div>
            <a className="text-btn" href={'#fees/' + l.sourceId}>
              Original fees <ArrowRight />
            </a>
          </div>
        ))}
        {selected.length > 0 && (
          <p className="treasury-detail">
            Record payments in the original session. The same fee may appear on several lists as it carries
            forward. Its balance updates everywhere.
          </p>
        )}
      </section>
      {dialog && (
        <Modal close={close} title={dialog === 'configure' ? toggle : 'Carry forward now'}>
          <SubmitForm
            close={close}
            submit={dialog === 'configure' ? toggle : 'Carry forward now'}
            onSave={async () => {
              const data =
                dialog === 'configure' ? { enabled: !enabled } : { sessionId: session.id, ...preview }
              await write(
                'carry',
                { action: dialog, revision, ...data },
                'POST',
                dialog === 'configure' ? 'Carry-forward setting saved' : 'Balances carried forward',
              )
              close()
            }}
          >
            <p>
              {dialog === 'apply'
                ? 'Link ' +
                  preview.count +
                  ' outstanding fees totaling ' +
                  displayAmount(preview.totalMinor) +
                  ' to ' +
                  session.name +
                  '?'
                : enabled
                  ? 'Stop adding balances when a session is activated? Existing lists stay available.'
                  : 'Automatically include earlier outstanding balances each time you activate a session? You can also add missing balances to the current session after enabling this setting.'}
            </p>
            <p>Charges, adjustments and receipts stay in their original sessions.</p>
          </SubmitForm>
        </Modal>
      )}
    </div>
  )
}
