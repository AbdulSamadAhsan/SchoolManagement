import { schoolCode } from './school-code'
import { Security as EnrollSecurity } from './security'
import { TransporterDashboard } from './transporter-dashboard'
import { Alerts } from './alerts'
import { lazy, Suspense, Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bell,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Command,
  ShieldCheck,
  ArrowLeftRight,
  Smartphone,
  LayoutDashboard,
  LogOut,
  Menu,
  School as SchoolIcon,
  Search,
  Settings,
  X,
} from 'lucide-react'
import {
  managementPages,
  portalPages,
  isPortalPage,
  isManagementPage,
  schoolYear,
  accessible,
  setActingRole,
  collections,
  labelFor,
  request,
  roles,
  officePages,
  officeLabel,
  isOfficePage,
  adminGroups,
  serverTime,
  types,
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
function Sidebar({
  page,
  expanded,
  hide,
  school,
  navigate,
  open,
}: Actions & { page: Page; expanded: boolean; hide: () => void }) {
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = navRef.current
    const selected = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !selected) return
    const offset = selected.getBoundingClientRect().top - nav.getBoundingClientRect().top
    if (offset < 0 || offset + selected.offsetHeight > nav.clientHeight) {
      nav.scrollTop += offset - (nav.clientHeight - selected.offsetHeight) / 2
    }
  }, [page, expanded, school.user.role])
  function link(kind: Exclude<Page, 'activity'>) {
    if (!accessible(school.user, kind)) return null
    const marked =
      kind === 'transportReports'
        ? school.user.role === 'admin' && school.transportReports?.some((r) => r.status === 'Open')
        : kind === 'online'
          ? school.user.role === 'admin'
            ? school.online?.requests.some((r) => r.status === 'Pending')
            : school.feeReminders?.feeIds.length
          : kind === 'meetings'
            ? school.meetings?.some((m) => m.status === 'Pending' && m.requesterId !== school.user.id)
            : kind === 'chat'
              ? school.chats?.some((c) => c.unread > 0)
              : kind === 'messages'
                ? school.conversations?.some((c) => c.unread > 0)
                : kind === 'leave' &&
                  school.user.role === 'admin' &&
                  school.leaveRequests?.some((r) => r.status === 'pending')
    const Icon =
      kind === 'dashboard'
        ? LayoutDashboard
        : isOfficePage(kind)
          ? officePages[kind].icon
          : isPortalPage(kind)
            ? portalPages[kind].icon
            : isManagementPage(kind)
              ? managementPages[kind].icon
              : types[kind].icon
    const label =
      kind === 'dashboard'
        ? school.user.role === 'transporter'
          ? 'My routes'
          : 'Dashboard'
        : isOfficePage(kind)
          ? officeLabel(kind, school.user)
          : isPortalPage(kind)
            ? portalPages[kind].title
            : isManagementPage(kind)
              ? managementPages[kind].title
              : labelFor(school.user, kind)
    return (
      <button
        key={kind}
        className={kind === 'homework' || kind === 'results' ? 'nav-btn course-link' : 'nav-btn'}
        aria-current={kind === page ? 'page' : undefined}
        onClick={() => navigate(kind)}
      >
        <Icon size={20} />
        {label}
        {marked && <i className="nav-mark" aria-hidden="true" />}
      </button>
    )
  }
  return (
    <>
      {expanded && <button className="screen" onClick={hide} aria-label="Close navigation" />}
      <aside className={(expanded ? 'expanded ' : '') + 'admin-menu'}>
        <div className="brand-row">
          <Brand />
          <button className="mobile icon-btn" aria-label="Close menu" onClick={hide}>
            <X />
          </button>
        </div>
        <button className="school" onClick={() => open({ type: 'school' })}>
          <span className="entry-icon tone mint">
            <SchoolIcon size={19} />
          </span>
          <span>
            <b>{school.branding?.name || defaultBranding.name}</b>
            <small title={schoolYear(school)}>{schoolYear(school)}</small>
          </span>
          <ChevronRight size={15} />
        </button>
        <nav ref={navRef} aria-label="Main navigation">
          {link('dashboard')}
          {link('assistant')}
          {school.user.role === 'transporter' ? (
            <>
              <h3>Transport</h3>
              {link('tracking')}
              {link('fleet')}
              {link('transportReports')}
              {link('shifts')}
              {link('insights')}
              <h3>Account</h3>
              {link('mobile')}
              {link('security')}
            </>
          ) : school.user.role === 'admin' ? (
            adminGroups
              .filter((group) => group.pages.some((key) => accessible(school.user, key)))
              .map((group) => (
                <Fragment key={group.title}>
                  <h3>{group.title}</h3>
                  {group.pages.map(link)}
                </Fragment>
              ))
          ) : (
            <>
              <h3>Academics</h3>
              {link('classes')}
              {link('subjects')}
              {link('students')}
              {link('family')}
              {link('comparison')}
              {link('diary')}
              {link('labs')}
              {link('departments')}
              {link('learningplans')}
              {link('insights')}

              {school.user.role === 'teacher' && <h3>Teaching</h3>}
              {school.user.role === 'student' && <h3>Learning</h3>}
              {link('register')}
              {link('checkin')}
              {link('classroom')}
              {link('forum')}
              {link('myattendance')}
              {link('homework')}
              {link('materials')}
              {link('offline')}
              {link('mentor')}
              {link('careers')}
              {link('marks')}
              {link('assessment')}
              {link('results')}
              {link('schedule')}
              {link('quizzes')}
              {link('questions')}
              {link('papers')}
              {link('syllabus')}
              {link('workload')}
              {link('substitutes')}
              {link('recommendations')}
              {link('progress')}
              {link('updates')}
              <h3>School</h3>
              {link('myfees')}
              {link('online')}
              {link('wallet')}
              {link('mytransport')}
              {link('mystaff')}
              {link('services')}
              {link('wellbeing')}
              {link('fleet')}
              {link('studentlife')}
              {link('gate')}
              {link('followups')}
              {link('helpdesk')}
              {link('sports')}
              {link('canteen')}
              {link('facilities')}
              {link('eventsplus')}
              {link('lostfound')}
              {link('renewals')}

              {link('approvals')}
              {link('tracking')}
              {link('consents')}
              {link('alerts')}
              {link('safety')}
              {link('leave')}
              {link('childleave')}
              <h3>Communication</h3>
              {link('notices')}
              {link('messages')}
              {link('chat')}
              {link('meetings')}
              {link('concerns')}
              {link('dispatch')}
              {link('mobile')}
              {link('security')}
            </>
          )}
        </nav>
        <div className="side-bottom">
          <img className="campus" src="/campus.svg" alt="" />
          <div>
            <button className="nav-btn" onClick={() => open({ type: 'account' })}>
              <Settings size={20} />
              Settings
            </button>
            <button className="nav-btn" onClick={() => open({ type: 'help' })}>
              <CircleHelp size={20} />
              Help center
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
function Header({
  school,
  open,
  navigate,
  write,
  expand,
  logout,
}: Actions & { expand: () => void; logout: () => void }) {
  const { user } = school
  const [switching, setSwitching] = useState(false)
  const office = school.officeAccess
  const closeSwitch = () => setSwitching(false)
  const [seen, markSeen] = useState(() => localStorage.getItem('activitySeen'))
  const latest = school.activity[0]?.time
  return (
    <header className="top">
      <button className="icon-btn mobile" aria-label="Open menu" onClick={expand}>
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
        <button onClick={() => navigate('mobile')}>
          <Smartphone />
          Mobile app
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
import { registerApp } from './mobile'
registerApp()

function App() {
  const [state, setState] = useState<State>()
  useEffect(() => {
    setActingRole(state?.officeAccess?.roleId)
  }, [state?.officeAccess?.roleId])
  const [loadError, setLoadError] = useState('')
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
    request('state')
      .then(setState)
      .catch((error) => setLoadError(error.message))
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
      if (e.key === 'Escape') setSidebar(false)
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
      request('state')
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
    const next = await request('state')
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
  if (!state && loadError) return <OfflineReader failure={loadError} />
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
          <Sidebar {...actions} page={active} expanded={sidebar} hide={() => setSidebar(false)} />
          <div className="workspace">
            <Header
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
