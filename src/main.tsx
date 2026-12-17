import { Sidebar } from './sidebar'
import { schoolCode } from './school-code'
import { Security as EnrollSecurity } from './security'
import { TransporterDashboard } from './transporter-dashboard'
import { Alerts } from './alerts'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bell,
  ChevronDown,
  CircleCheck,
  Command,
  ShieldCheck,
  ArrowLeftRight,
  LogOut,
  Menu,
  Search,
  Settings,
} from 'lucide-react'
import {
  isPortalPage,
  isManagementPage,
  accessible,
  setActingRole,
  collections,
  request,
  refreshState,
  roles,
  isOfficePage,
  serverTime,
  type Actions,
  type Collection,
  type Overlay,
  type Page,
  type School,
  type State,
  type Write,
} from './model'
import { Avatar, Brand, Popup, Modal } from './ui'
import { ActivityList, Dashboard } from './dashboard'
import { ActivityPage, Directory } from './directory'
import { Dialogs } from './dialogs'
import { Login, SubmitForm } from './forms'
import { Portal } from './portal'
import { BrandContext, defaultBranding, colors } from './school-brand'
import { Office } from './office'
import { Management } from './management'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/manrope'
import './styles.css'
import './device.css'
import './transport.css'
import './management.css'
import './office.css'
import './sidebar.css'

const VerifyTranscript = lazy(() => import('./transcripts').then((m) => ({ default: m.VerifyTranscript })))
const SharedPortfolio = lazy(() => import('./showcase').then((m) => ({ default: m.SharedPortfolio })))
const PublicSite = lazy(() => import('./registry').then((m) => ({ default: m.PublicSite })))
function currentRoute(): {
  page: Page
  feeSessionId?: string
  external?: 'website' | 'apply' | 'showcase' | 'verify'
} {
  const hash = window.location.hash.slice(1)
  if (hash === 'verify' || hash.startsWith('verify/')) return { page: 'dashboard', external: 'verify' }
  if (hash.startsWith('showcase/')) return { page: 'dashboard', external: 'showcase' }
  if (hash === 'website' || hash === 'apply') return { page: 'dashboard', external: hash }
  if (hash.startsWith('online?')) return { page: 'online' }
  const financial = hash.match(/^(fees|finance|analytics|myfees)\/(.*)$/)
  if (financial)
    return { page: financial[1] as 'fees' | 'finance' | 'analytics' | 'myfees', feeSessionId: financial[2] }
  if (
    isOfficePage(hash) ||
    isPortalPage(hash) ||
    isManagementPage(hash) ||
    hash === 'activity' ||
    collections.includes(hash as Collection)
  )
    return { page: hash as Page }
  return { page: 'dashboard' }
}
function Header({
  school,
  open,
  navigate,
  write,
  expand,
  expanded,
  logout,
}: Actions & { expand: () => void; expanded: boolean; logout: () => void }) {
  const { user } = school
  const [switching, setSwitching] = useState(false)
  const office = school.officeAccess
  const closeSwitch = () => setSwitching(false)
  const [seen, markSeen] = useState(() => localStorage.getItem('activitySeen'))
  const latest = school.activity[0]?.time
  return (
    <header className="top">
      <button
        className="icon-btn mobile"
        id="main-menu-button"
        aria-controls="school-navigation"
        aria-expanded={expanded}
        aria-label="Open menu"
        onClick={expand}
      >
        <Menu />
      </button>
      <button className="search-trigger" aria-label="Search school" onClick={() => open({ type: 'search' })}>
        <Search size={19} />
        <span className="desktop-search">
          {user.role === 'admin' ? 'Search students, teachers, classes...' : 'Search school...'}
        </span>
        <span className="mobile-search">Search school...</span>
        <kbd>
          <Command size={13} /> K
        </kbd>
      </button>
      <div className="spacer" />
      {(user.role !== 'admin' || user.pages) && user.role !== 'transporter' && (
        <Alerts school={school} navigate={navigate} />
      )}
      {user.role === 'admin' && !user.pages && (
        <div
          className="notifications"
          onClick={() => {
            if (latest) {
              localStorage.setItem('activitySeen', latest)
              markSeen(latest)
            }
          }}
        >
          <Popup
            name="bell"
            label="Notifications"
            trigger={
              <>
                <Bell size={21} />
                {latest && latest !== seen && <i />}
              </>
            }
          >
            <div className="panel-head">
              <h2>Notifications</h2>
              <button className="text-btn" onClick={() => navigate('activity')}>
                View all
              </button>
            </div>
            <ActivityList activity={school.activity.slice(0, 4)} />
          </Popup>
        </div>
      )}
      <Popup
        label="Account menu"
        name="account"
        cls="profile"
        trigger={
          <>
            <Avatar person={user} size={40} />
            <span>
              <b>{user.name}</b>
              <small>{user.customTitle || roles[user.role]}</small>
            </span>
            <ChevronDown size={16} />
          </>
        }
      >
        {office && office.roles.length > 1 && (
          <button onClick={() => setSwitching(true)}>
            <ArrowLeftRight />
            Switch role
          </button>
        )}
        <button onClick={() => open({ type: 'account' })}>
          <Settings />
          Account settings
        </button>
        <button onClick={() => navigate('security')}>
          <ShieldCheck />
          Sign-in security
        </button>
        <hr />
        <button onClick={logout}>
          <LogOut />
          Sign out
        </button>
      </Popup>
      {switching && office && (
        <Modal title="Switch role" close={closeSwitch}>
          <SubmitForm
            close={closeSwitch}
            submit="Switch role"
            onSave={async (data) => {
              await write(
                'switchrole',
                {
                  action: 'switch',
                  roleId: data.get('roleId'),
                  previous: office.roleId,
                },
                'POST',
                'Active role changed',
              )
              closeSwitch()
            }}
          >
            <p className="muted">
              Current role · {user.customTitle}. Changing roles updates all tabs in this browser. Your other
              devices stay in their current role.
            </p>
            <label>
              Switch to
              <select data-focus required name="roleId" defaultValue="">
                <option value="" disabled>
                  Select an assigned role
                </option>
                {office.roles
                  .filter((r) => r.id !== office.roleId)
                  .map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
              </select>
            </label>
          </SubmitForm>
        </Modal>
      )}
    </header>
  )
}

import { OfflineReader } from './offline'

// Offline study materials, teacher drafts and web notifications share this worker.
if ('serviceWorker' in navigator && import.meta.env.PROD && window.isSecureContext)
  navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})

function App() {
  const [state, setState] = useState<State>()
  const latest = useRef<State | undefined>(undefined)
  useEffect(() => {
    latest.current = state
    setActingRole(state?.officeAccess?.roleId)
  }, [state])
  const [loadError, setLoadError] = useState<Error & { status?: number }>()
  const [{ page, feeSessionId, external }, setRoute] = useState(currentRoute)
  const pendingAttendance = useRef<Page | null>(null)
  const trackPending = useCallback(
    (pending: boolean) => {
      pendingAttendance.current = pending ? page : null
    },
    [page],
  )
  const canLeave = useCallback(() => {
    if (!pendingAttendance.current) return true
    if (
      !window.confirm(
        pendingAttendance.current === 'marks'
          ? 'Discard unsaved marks?'
          : 'Discard unsaved attendance changes?',
      )
    )
      return false
    pendingAttendance.current = null
    return true
  }, [])
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const [sidebar, setSidebar] = useState(false)
  const [notice, setNotice] = useState<{ message: string; error?: boolean; details?: Overlay }>()
  useEffect(() => {
    refreshState().then(setState).catch(setLoadError)
    function handleHash() {
      const route = currentRoute()
      if (route.page !== pendingAttendance.current && !canLeave()) {
        window.history.replaceState(null, '', '#' + pendingAttendance.current)
        return
      }
      setRoute(route)
      setOverlay(null)
      setSidebar(false)
      window.scrollTo(0, 0)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) setSidebar(false)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog')) {
        e.preventDefault()
        setSidebar(false)
        setOverlay({ type: 'search' })
      }
    }
    // Remove stale privileged views in every open tab when the account changes.
    function authChanged(e: StorageEvent) {
      if (e.key === 'classwell-auth-change' + schoolCode) window.location.reload()
    }
    function pageRestored(e: PageTransitionEvent) {
      if (e.persisted) window.location.reload()
    }
    window.addEventListener('storage', authChanged)
    window.addEventListener('pageshow', pageRestored)
    window.addEventListener('hashchange', handleHash)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('storage', authChanged)
      window.removeEventListener('pageshow', pageRestored)
      window.removeEventListener('hashchange', handleHash)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  useEffect(() => {
    if (!state?.user || !state.sessionExpiresAt) return
    const expires = state.sessionExpiresAt
    const timer = window.setTimeout(
      () => window.location.reload(),
      Math.max(0, expires - serverTime() + 1000),
    )
    let active = true
    function checkAccount() {
      if (document.hidden) return
      refreshState(latest.current)
        .then((current) => {
          if (
            active &&
            (current.sessionExpiresAt !== expires ||
              !!current.enrollFactor !== !!state?.enrollFactor ||
              current.officeAccess?.roleId !== state?.officeAccess?.roleId)
          )
            window.location.reload()
        })
        .catch((error) => {
          if (active && (serverTime() >= expires || (schoolCode && error.status === 404)))
            window.location.reload()
        })
    }
    const siteCheck = schoolCode ? window.setInterval(checkAccount, 60000) : undefined
    document.addEventListener('visibilitychange', checkAccount)
    return () => {
      active = false
      clearTimeout(timer)
      clearInterval(siteCheck)
      document.removeEventListener('visibilitychange', checkAccount)
    }
  }, [state?.sessionExpiresAt, state?.user?.id, state?.officeAccess?.roleId])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), 3400)
    return () => window.clearTimeout(timer)
  }, [notice])
  function navigate(next: Page) {
    if (next !== page && !canLeave()) return
    setSidebar(false)
    setOverlay(null)
    setRoute({ page: next })
    if (window.location.hash !== '#' + next) window.location.hash = next
    window.scrollTo(0, 0)
  }
  const open = (next: Overlay | null) => {
    setSidebar(false)
    setOverlay(next)
    setNotice(undefined)
  }
  // A slow background read must never replace a later write or a different login.
  const refreshVersion = useRef(0)
  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current
    const next = await refreshState(latest.current)
    if (version !== refreshVersion.current) return
    if (
      next.sessionExpiresAt !== state?.sessionExpiresAt ||
      next.user?.id !== state?.user?.id ||
      next.officeAccess?.roleId !== state?.officeAccess?.roleId
    ) {
      window.location.reload()
      return
    }
    setState(next)
  }, [state?.sessionExpiresAt, state?.user?.id, state?.officeAccess?.roleId])
  // Supplement the server's scheduled and GPS checks while a driver or fleet
  // officer is signed in. The server alone determines whether a backup is due.
  const nextSOS = state?.fleet?.sos?.reduce((next, a) => Math.min(next, a.backupDue ?? Infinity), Infinity)
  useEffect(() => {
    if (!nextSOS || !Number.isFinite(nextSOS)) return
    let closed = false
    async function check() {
      try {
        await request('fleet', { action: 'checkSOS' }, 'POST')
        if (!closed && page === 'fleet' && !document.querySelector('dialog')) await refresh()
      } catch {
        if (!closed) timer = window.setTimeout(check, 15000)
      }
    }
    let timer = window.setTimeout(check, Math.max(2000, nextSOS - serverTime() + 1000))
    return () => {
      closed = true
      window.clearTimeout(timer)
    }
  }, [nextSOS, refresh, page])
  useEffect(() => {
    if (!state?.user || !accessible(state.user, page)) return
    if (
      ![
        'messages',
        'leave',
        'homework',
        'materials',
        'diary',
        'approvals',
        'dispatch',
        'fleet',
        'assessment',
        'wellbeing',
        'personnel',
        'carry',
        'purchasing',
        'network',
        'policy',
        'oversight',
        'graduates',
        'transporters',
        'transport',
        'gate',
        'shifts',
        'safeguarding',
        'followups',
        'canteen',
        'helpdesk',
        'labs',
        'facilities',
        'eventsplus',
        'sports',
        'lostfound',
        'departments',
        'learningplans',
        'renewals',
        'enrollplus',
        'seating',
        'bankmatch',
        'stocks',
        'tills',
        'quotes',
        'paytools',
        'transportReports',
        'tracking',
        'wallet',
        'payouts',
        'budgets',
        'careers',
        'mentor',
        'assistant',
        'recommendations',
        'consents',
        'concerns',
        'alerts',
        'studentlife',
        'safety',
        'classroom',
        'forum',
        'substitutes',
        'childleave',
        'notices',
        'updates',
        'quizzes',
        'chat',
        'meetings',
        'online',
        'dashboard',
      ].includes(page)
    )
      return
    const update = () => {
      if (!document.hidden && !document.querySelector('dialog')) refresh().catch(() => {})
    }
    if (page !== 'dashboard' && page !== 'online') update()
    const timer = [
      'messages',
      'chat',
      'dashboard',
      'notices',
      'transportReports',
      'transport',
      'fleet',
      'tracking',
      'gate',
      'shifts',
      'safeguarding',
      'followups',
      'dispatch',
    ].includes(page)
      ? window.setInterval(update, 60000)
      : undefined
    document.addEventListener('visibilitychange', update)
    return () => {
      refreshVersion.current++
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [page, refresh, state?.user?.id])
  const write: Write = async (url, data = {}, method = 'POST', message) => {
    if ((url === 'logout' || url === 'switchrole') && !canLeave()) return
    const updated = await request(url, data, method)
    refreshVersion.current++
    setState(updated)
    if (!/^(messages|chat)(\/|$)/.test(url)) open(null)
    if (url === 'login' || url === 'logout' || url === 'switchrole') {
      if (!(
        url === 'login' &&
        updated.user &&
        (isManagementPage(page) || isPortalPage(page) || isOfficePage(page)) &&
        accessible(updated.user, page)
      ))
        navigate('dashboard')
      localStorage.setItem('classwell-auth-change' + schoolCode, String(Date.now()))
    }
    if (message) {
      const kind = collections.find((k) => k === url)
      const created = kind && method === 'POST' ? updated[kind].at(-1) : null
      setNotice({ message, details: kind && created ? { type: 'details', kind, item: created } : undefined })
    }
  }
  const alert = (err: Error) => setNotice({ message: err.message, error: true })
  useEffect(() => {
    const brand = state?.branding || defaultBranding
    document.documentElement.style.setProperty('--green', colors[brand.accent])
    const icon = document.querySelector<HTMLLinkElement>('link[rel=icon]')
    if (icon) {
      icon.type = brand.logo ? 'image/png' : 'image/svg+xml'
      icon.href = brand.logo || '/classwell.svg'
    }
  }, [state?.branding?.revision])
  if (!state && loadError)
    return <OfflineReader failure={loadError.message} unavailable={loadError.status === 503} />
  if (!state)
    return (
      <div className="loading">
        <Brand />
      </div>
    )
  const branding = state.branding || defaultBranding
  const actions: Actions = { school: state as School, open, navigate, write }
  const active = state.user && accessible(state.user, page) ? page : 'dashboard'
  return (
    <BrandContext.Provider value={branding}>
      {external ? (
        <Suspense
          fallback={
            <div className="loading">
              <Brand />
            </div>
          }
        >
          {external === 'verify' ? (
            <VerifyTranscript key={location.hash} />
          ) : external === 'showcase' ? (
            <SharedPortfolio key={location.hash} />
          ) : (
            <PublicSite page={external} school={state} />
          )}
        </Suspense>
      ) : !state.user ? (
        <Login write={write} demo={state.demo} />
      ) : state.enrollFactor ? (
        <main className="content" style={{ maxWidth: 840, margin: 'auto' }}>
          <p role="status">
            Your school requires two-step verification. Set up your authenticator to continue.
          </p>
          <button className="text-btn" onClick={() => write('logout').catch(alert)}>
            Sign out
          </button>
          <EnrollSecurity {...actions} />
        </main>
      ) : (
        <>
          <Sidebar
            key={JSON.stringify([state.user.id, state.officeAccess?.roleId])}
            {...actions}
            page={active}
            expanded={sidebar}
            hide={() => setSidebar(false)}
          />
          <div className="workspace" inert={sidebar}>
            <Header
              expanded={sidebar}
              {...actions}
              expand={() => setSidebar(true)}
              logout={() => write('logout').catch(alert)}
            />
            <main className="content">
              {active !== 'dispatch' && !!state.dispatch?.backup?.length && (
                <button
                  className="secondary"
                  style={{ color: '#b21a2e', marginBottom: 16 }}
                  onClick={() => navigate('dispatch')}
                >
                  Transport SOS · Contact the office now
                </button>
              )}
              {state.user.role === 'admin' &&
                active !== 'fleet' &&
                state.fleet?.sos?.some((a) => !a.acknowledged) && (
                  <button
                    className="secondary"
                    style={{ color: '#b21a2e', marginBottom: 16 }}
                    onClick={() => navigate('fleet')}
                  >
                    {state.fleet.sos.some((a) => !a.acknowledged && a.backupId === state.user?.id)
                      ? 'Escalated SOS'
                      : 'Urgent bus alert'}{' '}
                    · Open Fleet &amp; trips
                  </button>
                )}
              {active === 'dashboard' ? (
                state.user.role === 'transporter' ? (
                  <TransporterDashboard {...actions} />
                ) : state.user.pages?.includes('graduates') ||
                  state.user.pages?.includes('network') ||
                  state.user.pages?.includes('oversight') ? (
                  <Office
                    page={
                      state.user.pages.includes('network')
                        ? 'network'
                        : state.user.pages.includes('graduates')
                          ? 'graduates'
                          : 'oversight'
                    }
                    refresh={refresh}
                    {...actions}
                  />
                ) : (
                  <Dashboard {...actions} />
                )
              ) : active === 'activity' ? (
                <ActivityPage {...actions} />
              ) : isOfficePage(active) ? (
                <Office key={active} page={active} refresh={refresh} {...actions} />
              ) : isPortalPage(active) ? (
                <Portal
                  key={active}
                  page={active}
                  onPendingChange={trackPending}
                  refresh={refresh}
                  feeSessionId={feeSessionId}
                  onLoaded={setState}
                  {...actions}
                />
              ) : isManagementPage(active) ? (
                <Management
                  refresh={refresh}
                  key={active}
                  page={active}
                  feeSessionId={feeSessionId}
                  onFeesLoaded={setState}
                  onPendingChange={trackPending}
                  canLeave={canLeave}
                  {...actions}
                />
              ) : (
                <Directory key={active} kind={active} {...actions} />
              )}
            </main>
          </div>
          {overlay && (
            <Dialogs
              refresh={refresh}
              key={
                overlay.type === 'transport'
                  ? [overlay.kind, overlay.mode, overlay.id, overlay.studentId].join('/')
                  : overlay.type + ('item' in overlay ? overlay.item?.id : '')
              }
              overlay={overlay}
              {...actions}
            />
          )}
        </>
      )}
      {notice && (
        <div className={'toast' + (notice.error ? ' failed' : '')} role="status">
          {!notice.error && <CircleCheck size={18} />}
          {notice.message}
          {notice.details && <button onClick={() => open(notice.details!)}>View</button>}
        </div>
      )}
    </BrandContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
