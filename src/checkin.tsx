import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, Fingerprint, QrCode, RefreshCw, CalendarClock, WandSparkles } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import { compare, request, serverTime, firstLetter, type Actions, type School } from './model'
import { displayDate } from './billing'
import { Empty, Modal } from './ui'
import type { Period } from './timetable'
import './checkin.css'

interface Cover {
  id: string
  teacherId: string
  teacher: string
  substituteId: string | null
  substitute: string | null
  sessionId: string
  date: string
  startTime: string
  endTime: string
  subject: string
  className: string
  room: string
  note: string
  revision: number
  status: 'Requested' | 'Offered' | 'Accepted' | 'Declined' | 'Cancelled'
}
type Person = { userId: string; name: string; role: string }
type Mode = 'qr' | 'passkey' | 'both'
export interface CheckinState {
  checkin?: {
    date: string
    session: { id: string; name: string; startDate: string; endDate: string }
    covers: Cover[]
    window?: { mode: Mode; audience: string; until: number; code?: string; refreshAt?: number }
    registered?: string
    status?: string
    scans?: (Person & { method: Mode; stamp: string })[]
    devices?: (Person & { created: string })[]
    options?: PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON
  }
}
const methods = { qr: 'QR code', passkey: 'Passkey', both: 'QR code + passkey' }
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const time = (stamp: number | string) =>
  new Date(stamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const message = error ? (
    <div className="error" role="alert">
      {error}
    </div>
  ) : null
  return { busy, message, run }
}
function Scanner({ onScan, close }: { onScan: (v: string) => void; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let stream: MediaStream | undefined,
      finished = false,
      timer = 0
    function stop() {
      finished = true
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error()
      const { default: decode } = await import('jsqr')
      if (finished) return
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      if (finished || !video.current) return stop()
      const player = video.current
      player.srcObject = stream
      await player.play()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      function scan() {
        if (finished) return
        const side = Math.min(player.videoWidth, player.videoHeight)
        if (side) {
          canvas.width = canvas.height = Math.min(side, 520)
          ctx.drawImage(
            player,
            (player.videoWidth - side) / 2,
            (player.videoHeight - side) / 2,
            side,
            side,
            0,
            0,
            canvas.width,
            canvas.height,
          )
          const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
          const qr = decode(image.data, image.width, image.height)
          if (qr && /^[A-F0-9]{16}$/.test(qr.data)) {
            stop()
            onScan(qr.data)
            return
          }
        }
        timer = window.setTimeout(scan, 200)
      }
      scan()
    }
    start().catch(() => {
      if (!finished) setError('Camera unavailable. Allow camera access or type the displayed code.')
      stop()
    })
    return stop
  }, [onScan])
  return (
    <div className="checkin-scanner">
      {error ? <p role="alert">{error}</p> : <video muted playsInline ref={video} />}
      <button type="button" className="secondary" onClick={close}>
        Close camera
      </button>
    </div>
  )
}

type PageProps = Actions & { refresh: () => Promise<void> }
export function Checkin({ school, write, refresh }: PageProps) {
  const info = school.checkin!
  const admin = school.user.role === 'admin'
  const [now, setNow] = useState(serverTime)
  const [scan, setScan] = useState(false)
  const [project, setProject] = useState(false)
  const [code, setCode] = useState('')
  const { busy, message, run } = useAction()
  const [reloadError, setReloadError] = useState('')
  const current = info.window
  const active = !!current && current.until > now
  const needCode = active && current.mode !== 'passkey'
  const needKey = active && current.mode !== 'qr'
  const expires = current?.refreshAt || current?.until
  useEffect(() => {
    if (!current) return
    const interval = window.setInterval(() => setNow(serverTime()), 1000)
    return () => clearInterval(interval)
  }, [current])
  useEffect(() => {
    if (!expires) return
    let timer = window.setTimeout(
      function reload() {
        refresh()
          .then(() => setReloadError(''))
          .catch(() => {
            setReloadError('Unable to refresh. Reconnecting…')
            timer = window.setTimeout(reload, 5000)
          })
      },
      Math.max(1000, expires - serverTime() + 150),
    )
    return () => clearTimeout(timer)
  }, [expires, refresh])
  async function passkey(enroll: boolean) {
    if (!window.PublicKeyCredential || !window.isSecureContext)
      throw new Error('Passkeys require a secure browser on this school website.')
    const { startRegistration, startAuthentication } = await import('@simplewebauthn/browser')
    const options = (await request('checkin', { action: enroll ? 'enroll' : 'verify', code }, 'POST')).checkin
      ?.options
    if (!options) throw new Error('Cannot start device verification. Please reload.')
    const response = enroll
      ? await startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON })
      : await startAuthentication({ optionsJSON: options as PublicKeyCredentialRequestOptionsJSON })
    await write(
      'checkin',
      { action: enroll ? 'enrolled' : 'verified', response },
      'POST',
      enroll ? 'Passkey registered' : 'Attendance saved',
    )
  }
  const refreshPage = () =>
    run(async () => {
      await refresh()
      setReloadError('')
      setNow(serverTime())
    })
  const receiveCode = useRef((value: string) => {
    setCode(value)
    setScan(false)
  })
  const date = info.date
  const unavailable = date < info.session.startDate || date > info.session.endDate
  const codeDisplay = needCode ? (
    <div className="ci-qr">
      {current.code && current.refreshAt! > now ? (
        <>
          <QRCodeSVG value={current.code} marginSize={4} size={245} level="M" title="Attendance QR code" />
          <b>{current.code}</b>
          <small>Updates in {Math.ceil((current.refreshAt! - now) / 1000)} seconds</small>
        </>
      ) : (
        <p>Refreshing code…</p>
      )}
    </div>
  ) : null
  return (
    <>
      {project && admin && (
        <Modal title="Attendance check-in" close={() => setProject(false)}>
          <div className="ci-project">
            {codeDisplay || <p>Check-in closed</p>}
            {reloadError && <p role="alert">{reloadError}</p>}
            {needCode && <p>Sign in, open Attendance check-in, then scan this code.</p>}
          </div>
        </Modal>
      )}
      <div className="page-head management-heading">
        <div>
          <h1>Attendance check-in</h1>
          <p className="fee-year">
            {displayDate(date)} UTC · {info.session.name}
          </p>
        </div>
        <button className="secondary" disabled={busy} onClick={refreshPage}>
          <RefreshCw />
          Refresh
        </button>
      </div>
      <div className="ci-stack">
        {message}
        {reloadError && (
          <div role="alert" className="error">
            {reloadError}
          </div>
        )}
        {admin ? (
          <>
            <section className="panel ci-box">
              {!active ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const data = Object.fromEntries(new FormData(e.currentTarget))
                    run(() =>
                      write(
                        'checkin',
                        { action: 'open', ...data, minutes: Number(data.minutes) },
                        'POST',
                        'Check-in opened',
                      ),
                    )
                  }}
                >
                  <h2>Open a check-in window</h2>
                  <p>
                    Students and teachers sign in and confirm their own attendance. Existing marks stay
                    unchanged.
                  </p>
                  <div className="ci-fields">
                    <label>
                      Audience
                      <select name="audience">
                        <option value="students">All enrolled students</option>
                        <option value="teachers">Teachers</option>
                        {[...school.classes].sort(compare).map((c) => (
                          <option value={c.id} key={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Verification
                      <select name="mode">
                        {Object.entries(methods).map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Duration
                      <select name="minutes" defaultValue="10">
                        {[5, 10, 15, 30, 60].map((m) => (
                          <option value={m} key={m}>
                            {m} minutes
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {unavailable ? (
                    <p role="alert">Today falls outside the active academic session.</p>
                  ) : (
                    <button className="primary" disabled={busy}>
                      <QrCode />
                      Open check-in
                    </button>
                  )}
                </form>
              ) : (
                <div className="ci-display">
                  {needCode && codeDisplay}
                  <div>
                    <span className="ci-pill tone mint">Check-in open</span>
                    <h2>
                      {school.classes.find((c) => c.id === current.audience)?.name ||
                        firstLetter(current.audience)}
                    </h2>
                    <p>
                      {methods[current.mode]} · closes at {time(current.until)} UTC
                    </p>
                    <p>
                      {needCode
                        ? 'The code changes every 45 seconds. Show only the QR code when projecting.'
                        : 'Participants can confirm attendance on a registered device.'}
                    </p>
                    <div className="ci-actions">
                      {needCode && (
                        <button className="primary" onClick={() => setProject(true)}>
                          <QrCode />
                          Show code only
                        </button>
                      )}
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          run(() => write('checkin', { action: 'close' }, 'POST', 'Check-in closed'))
                        }
                      >
                        Close check-in
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
            <section className="panel ci-box">
              <h2>Today’s check-ins · {info.scans?.length}</h2>
              <p>Refresh to see new entries. Corrections appear in the attendance register.</p>
              {info.scans?.map((r) => (
                <div className="ci-line" key={r.userId}>
                  <div>
                    <b>{r.name}</b>
                    <small>
                      {r.userId} · {firstLetter(r.role)}
                    </small>
                  </div>
                  <div>
                    {methods[r.method]}
                    <small>{time(r.stamp)} UTC</small>
                  </div>
                </div>
              ))}
            </section>
            <section className="panel ci-box">
              <h2>Registered passkeys · {info.devices?.length}</h2>
              <p>
                Revoke a lost device before registering a replacement. Biometric data stays on the device.
              </p>
              {info.devices?.map((d) => (
                <div className="ci-line" key={d.userId}>
                  <div>
                    <b>{d.name}</b>
                    <small>
                      {d.userId} · {displayDate(d.created.slice(0, 10))}
                    </small>
                  </div>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Revoke the passkey for ' + d.name + '?'))
                        run(() =>
                          write('checkin', { action: 'revoke', userId: d.userId }, 'POST', 'Passkey revoked'),
                        )
                    }}
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </section>
          </>
        ) : (
          <>
            <section className="panel ci-box">
              <h2>
                {info.status
                  ? 'Today’s attendance · ' + firstLetter(info.status)
                  : active
                    ? 'Confirm your attendance'
                    : 'No open check-in'}
              </h2>
              {info.status ? (
                <p>Your attendance has already been recorded. Contact the school for corrections.</p>
              ) : !active ? (
                <p>Refresh when the school opens a check-in for your group.</p>
              ) : (
                <>
                  <p>
                    {methods[current.mode]} · closes at {time(current.until)} UTC
                  </p>
                  {needCode && (
                    <>
                      <div className="ci-fields">
                        <label>
                          Check-in code
                          <input
                            autoComplete="off"
                            maxLength={16}
                            placeholder="16 characters"
                            value={code}
                            onChange={(e) => setCode(e.target.value.trim().toUpperCase())}
                          />
                        </label>
                        {!scan && (
                          <button className="secondary" onClick={() => setScan(true)}>
                            <Camera />
                            Scan QR code
                          </button>
                        )}
                      </div>
                      {scan && <Scanner close={() => setScan(false)} onScan={receiveCode.current} />}
                    </>
                  )}
                  {needKey && !info.registered ? (
                    <p>Register your device below to check in.</p>
                  ) : (
                    <button
                      className="primary"
                      disabled={busy || (needCode && code.length !== 16)}
                      onClick={() =>
                        run(() =>
                          needKey
                            ? passkey(false)
                            : write('checkin', { action: 'scan', code }, 'POST', 'Attendance saved'),
                        )
                      }
                    >
                      {needKey ? <Fingerprint /> : <QrCode />}
                      {needKey ? 'Check in with passkey' : 'Check in'}
                    </button>
                  )}
                </>
              )}
            </section>
            <section className="panel ci-box">
              <h2>Device verification</h2>
              <p>
                Your device uses a fingerprint, face recognition or its screen lock. The school only stores a
                public key and verification details.
              </p>
              {info.registered ? (
                <b>Passkey registered · {displayDate(info.registered.slice(0, 10))}</b>
              ) : (
                <button className="secondary" disabled={busy} onClick={() => run(() => passkey(true))}>
                  <Fingerprint />
                  Register passkey
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </>
  )
}
type Draft = Omit<Period, 'id'>
function clock(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0')
}
const dateDay = (date: string) => new Date(date + 'T12:00Z').getUTCDay() || 7
function timetable(school: School, form: FormData) {
  const sessionId = String(form.get('sessionId'))
  const group = String(form.get('class'))
  const classes = school.classes.filter((c) => !group || c.id === group).sort(compare)
  const [hour, min] = String(form.get('start')).split(':').map(Number)
  const start = hour * 60 + min,
    length = Number(form.get('length')),
    gap = Number(form.get('gap'))
  const daily = Number(form.get('daily')),
    times = Number(form.get('times'))
  const weekdays = form.getAll('days').map(Number)
  if (!weekdays.length) throw new Error('Select at least one school day.')
  if (start + length * daily + gap * (daily - 1) >= 1440)
    throw new Error('All periods must finish before midnight.')
  const saved = (school.periods || []).filter((p) => p.sessionId === sessionId)
  const periods: Draft[] = []
  const missing: string[] = []
  const staff = new Map(
    school.subjects.map((s) => [
      s.id,
      new Set(school.teachers.filter((t) => t.subjectIds.includes(s.id)).map((t) => t.id)),
    ]),
  )
  const reserved = (school.checkin?.covers || []).filter(
    (r) =>
      r.sessionId === sessionId &&
      r.date >= school.checkin!.date &&
      ['Offered', 'Accepted'].includes(r.status),
  )
  const conflicts = (p: Draft) => {
    const teachers = staff.get(p.subjectId)!
    const overlaps = (q: { startTime: string; endTime: string }) =>
      q.startTime < p.endTime && q.endTime > p.startTime
    return (
      reserved.some(
        (r) => r.substituteId && teachers.has(r.substituteId) && dateDay(r.date) === p.day && overlaps(r),
      ) ||
      saved.some(
        (q) =>
          q.day === p.day &&
          overlaps(q) &&
          (p.classId === q.classId ||
            (!!p.room && q.room.toLowerCase() === p.room.toLowerCase()) ||
            [...teachers].some((id) => staff.get(q.subjectId)?.has(id))),
      )
    )
  }
  for (const c of classes) {
    const subjects = school.subjects.filter((s) => s.classIds.includes(c.id)).sort(compare)
    if (!subjects.length) missing.push(c.name + ' has no linked subjects.')
    for (let i = 0; i < times; i++)
      for (const subject of subjects) {
        const matching = saved.filter((p) => p.classId === c.id && p.subjectId === subject.id)
        if (matching.length > i) continue
        const weight = (day: number) =>
          saved.filter((p) => p.day === day && p.classId === c.id).length +
          matching.filter((p) => p.day === day).length * 100
        const order = [...weekdays].sort((a, b) => weight(a) - weight(b))
        let added = false
        for (const day of order) {
          for (let slot = 0; slot < daily; slot++) {
            const begin = start + slot * (length + gap)
            const p = {
              classId: c.id,
              subjectId: subject.id,
              room: c.room || '',
              startTime: clock(begin),
              endTime: clock(begin + length),
              day,
              sessionId,
            }
            if (conflicts(p)) continue
            periods.push(p)
            if (periods.length > 300)
              throw new Error(
                'This preview exceeds 300 periods. Choose one class or lower the weekly target.',
              )
            saved.push({ ...p, id: '' })
            added = true
            break
          }
          if (added) break
        }
        if (!added && i === times - 1)
          missing.push(
            c.name + ' · ' + subject.name + ' has ' + matching.length + ' of ' + times + ' periods.',
          )
      }
  }
  periods.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime))
  return { sessionId, periods, missing }
}
function periodInfo(school: School, p: Draft) {
  const c = school.classes.find((c) => c.id === p.classId)
  const s = school.subjects.find((s) => s.id === p.subjectId)
  return [p.startTime + '–' + p.endTime, c?.name, s?.name, p.room].filter(Boolean).join(' · ')
}
export function Generate({ school, write, navigate }: Actions) {
  const [plan, setPlan] = useState<ReturnType<typeof timetable>>()
  const { busy, run, message } = useAction()
  const sessions = school.academicSessions || []
  function preview(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    run(async () => setPlan(timetable(school, data)))
  }
  return (
    <>
      <div className="page-head management-heading">
        <h1>Timetable generator</h1>
        <button className="secondary" onClick={() => navigate('timetable')}>
          <CalendarClock />
          View timetable
        </button>
      </div>
      <div className="ci-stack">
        <form onSubmit={preview} className="panel ci-box" onChange={() => setPlan(undefined)}>
          <h2>Plan a teaching week</h2>
          <p>
            Set a weekly target for each linked subject. Existing lessons count toward the target. New periods
            use the classroom and avoid clashes for rooms, classes and teachers linked by subject.
          </p>
          <div className="ci-fields">
            <label>
              Academic session
              <select name="sessionId" defaultValue={sessions.find((s) => s.active)?.id}>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Class
              <select name="class">
                <option value="">All classes</option>
                {[...school.classes].sort(compare).map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Periods per subject weekly
              <input name="times" type="number" min="1" max="10" defaultValue="3" required />
            </label>
          </div>
          <fieldset className="ci-week">
            <legend>School days</legend>
            {days.map((day, i) => (
              <label key={day}>
                <input type="checkbox" name="days" value={i + 1} defaultChecked={i < 5} />
                {day.slice(0, 3)}
              </label>
            ))}
          </fieldset>
          <div className="ci-fields">
            <label>
              First period
              <input type="time" name="start" required defaultValue="08:30" />
            </label>
            <label>
              Slots per day
              <input type="number" name="daily" required min="1" max="12" defaultValue="6" />
            </label>
            <label>
              Period minutes
              <input type="number" name="length" required min="10" max="180" defaultValue="45" />
            </label>
            <label>
              Break minutes
              <input type="number" name="gap" required min="0" max="90" defaultValue="5" />
            </label>
          </div>
          <button className="primary" disabled={busy}>
            <WandSparkles />
            Generate preview
          </button>
        </form>
        {message}
        {plan && (
          <section className="panel ci-box">
            <div className="ci-title">
              <h2>Preview · {plan.periods.length} new periods</h2>
              {!!plan.periods.length && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await write(
                        'generate',
                        { sessionId: plan.sessionId, periods: plan.periods },
                        'POST',
                        'Timetable updated',
                      )
                      setPlan(undefined)
                    })
                  }
                >
                  Save periods
                </button>
              )}
            </div>
            {!!plan.missing.length && (
              <details className="ci-warning" open>
                <summary>Unfilled targets · {plan.missing.length}</summary>
                {plan.missing.map((m) => (
                  <p key={m}>{m}</p>
                ))}
              </details>
            )}
            {!plan.periods.length && !plan.missing.length && (
              <p>All linked subjects meet this weekly target.</p>
            )}
            {plan.periods.map((p, i) => (
              <div className="ci-line" key={i}>
                <b>{days[p.day - 1]}</b>
                <span>{periodInfo(school, p)}</span>
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  )
}

function CoverCard({ row, school, write }: Pick<Actions, 'school' | 'write'> & { row: Cover }) {
  const admin = school.user.role === 'admin'
  const mine = row.teacherId === school.user.id
  const { busy, message, run } = useAction()
  const open = row.date >= school.checkin!.date && ['Requested', 'Offered', 'Accepted'].includes(row.status)
  const [target, setTarget] = useState('')
  function act(status: Cover['status']) {
    run(() =>
      write(
        'substitutes/' + row.id,
        { status, substituteId: target, revision: row.revision },
        'PATCH',
        'Substitute request updated',
      ),
    )
  }
  return (
    <article className="panel ci-box">
      <div className="ci-title">
        <h2>
          {row.subject} · {row.className}
        </h2>
        <span
          className={
            'ci-pill tone ' +
            (row.status === 'Accepted'
              ? 'mint'
              : row.status === 'Offered'
                ? 'lilac'
                : row.status === 'Requested'
                  ? 'yellow'
                  : 'pink')
          }
        >
          {row.status}
        </span>
      </div>
      <p>
        {displayDate(row.date)} · {row.startTime}–{row.endTime}
        {row.room ? ' · ' + row.room : ''}
      </p>
      <b>{row.teacher}</b>{' '}
      {row.substitute && (
        <>
          {' '}
          · Substitute <b>{row.substitute}</b>
        </>
      )}
      {row.note && <p>{row.note}</p>}
      {open && (
        <div className="ci-actions">
          {admin && (
            <>
              <select
                aria-label="Substitute teacher"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">Choose a substitute</option>
                {school.teachers
                  .filter((t) => t.id !== row.teacherId && t.id !== row.substituteId)
                  .sort(compare)
                  .map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name} · {t.id}
                    </option>
                  ))}
              </select>
              <button className="primary" disabled={busy || !target} onClick={() => act('Offered')}>
                {row.substituteId ? 'Reassign' : 'Assign substitute'}
              </button>
              {row.status === 'Requested' && (
                <button className="secondary" disabled={busy} onClick={() => act('Declined')}>
                  Decline
                </button>
              )}
            </>
          )}
          {!admin && !mine && row.status === 'Offered' && (
            <>
              <button className="primary" disabled={busy} onClick={() => act('Accepted')}>
                Accept duty
              </button>
              <button className="secondary" disabled={busy} onClick={() => act('Declined')}>
                Decline
              </button>
            </>
          )}
          {(admin || (mine && row.status === 'Requested')) && (
            <button disabled={busy} className="secondary" onClick={() => act('Cancelled')}>
              Cancel request
            </button>
          )}
        </div>
      )}
      {message}
    </article>
  )
}
export function Substitutes({ school, write, refresh }: PageProps) {
  const admin = school.user.role === 'admin'
  const { date, session, covers } = school.checkin!
  const [day, setDay] = useState(date > session.startDate ? date : session.startDate)
  const [owner, setOwner] = useState(admin ? '' : school.user.id)
  const [view, setView] = useState('Upcoming')
  const { busy, message, run } = useAction()
  const subjectIds = admin
    ? school.teachers.find((t) => t.id === owner)?.subjectIds
    : school.teaching?.subjects.map((s) => s.id)
  const periods = (school.teaching?.periods || school.periods || []).filter(
    (p) => p.sessionId === session.id && p.day === dateDay(day) && subjectIds?.includes(p.subjectId),
  )
  const filtered = covers
    .filter((r) =>
      view === 'History'
        ? r.date < date || ['Declined', 'Cancelled'].includes(r.status)
        : r.date >= date &&
          ['Offered', 'Requested', 'Accepted'].includes(r.status) &&
          (view !== 'My duties' || r.substituteId === school.user.id),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
  return (
    <>
      <div className="page-head management-heading">
        <div>
          <h1>Substitutes</h1>
          <p className="fee-year">{session.name}</p>
        </div>
        <button className="secondary" disabled={busy} onClick={() => run(refresh)}>
          <RefreshCw />
          Refresh
        </button>
      </div>
      <div className="ci-stack">
        <form
          className="panel ci-box"
          onSubmit={(e) => {
            e.preventDefault()
            const data = Object.fromEntries(new FormData(e.currentTarget))
            run(() => write('substitutes', { ...data, teacherId: owner }, 'POST', 'Substitute requested'))
          }}
        >
          <h2>Request a substitute</h2>
          <p>
            Choose a single scheduled lesson. Substitute duty leaves the weekly timetable and permanent
            subject assignments unchanged.
          </p>
          <div className="ci-fields">
            {admin && (
              <label>
                Teacher
                <select required value={owner} onChange={(e) => setOwner(e.target.value)}>
                  <option value="">Choose teacher</option>
                  {[...school.teachers].sort(compare).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Lesson date
              <input
                name="date"
                type="date"
                min={date > session.startDate ? date : session.startDate}
                max={session.endDate}
                required
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <label className="ci-wide">
              Lesson
              <select required name="periodId" key={day + owner}>
                <option value="">Choose a period</option>
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {periodInfo(school, p)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {owner && !periods.length && (
            <small>No scheduled periods for this teacher on the selected day.</small>
          )}
          <div className="ci-fields">
            <label className="ci-wide">
              Note for administration
              <input name="note" maxLength={300} placeholder="Optional" />
            </label>
            <button className="primary" disabled={busy || !periods.length}>
              Request substitute
            </button>
          </div>
          {message}
        </form>
        <div className="ci-title">
          <h2>Cover schedule · {filtered.length}</h2>
          <select aria-label="Cover schedule" value={view} onChange={(e) => setView(e.target.value)}>
            <option>Upcoming</option>
            {!admin && <option>My duties</option>}
            <option>History</option>
          </select>
        </div>
        {filtered.map((r) => (
          <CoverCard key={r.id + r.revision} row={r} school={school} write={write} />
        ))}
        {!filtered.length && (
          <section className="panel">
            <Empty title="No substitute assignments" />
          </section>
        )}
      </div>
    </>
  )
}
