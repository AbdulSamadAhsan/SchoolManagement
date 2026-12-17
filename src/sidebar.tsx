import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  BookOpen,
  BriefcaseBusiness,
  BusFront,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  GraduationCap,
  HeartHandshake,
  Landmark,
  LayoutDashboard,
  MessagesSquare,
  School as SchoolIcon,
  Search,
  Settings,
  ShieldCheck,
  Star,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  accessible,
  adminGroups,
  isManagementPage,
  isOfficePage,
  isPortalPage,
  labelFor,
  managementPages,
  officeLabel,
  officePages,
  portalPages,
  schoolYear,
  types,
  type Actions,
  type Page,
  type School,
  type User,
} from './model'
import { schoolCode } from './school-code'
import { defaultBranding } from './school-brand'
import { Brand } from './ui'

type Key = Exclude<Page, 'activity'>
type Group = { title: string; pages: Key[] }
type SettingsState = { favorites: Key[]; expanded: Record<string, boolean> }
const icons: Record<string, LucideIcon> = {
  Academics: GraduationCap,
  People: UsersRound,
  Staff: BriefcaseBusiness,
  Finance: Landmark,
  Campus: SchoolIcon,
  'Family support': HeartHandshake,
  Administration: ShieldCheck,
  School: SchoolIcon,
  Communication: MessagesSquare,
  Teaching: BookOpen,
  Learning: BookOpen,
  Transport: BusFront,
  Account: ShieldCheck,
}
const driverGroups: Group[] = [
  { title: 'Transport', pages: ['transport', 'tracking', 'fleet', 'transportReports', 'shifts', 'insights'] },
  { title: 'Account', pages: ['security'] },
]
function groupsFor(user: User): Group[] {
  if (user.role === 'admin') return adminGroups
  if (user.role === 'transporter') return driverGroups
  return [
    {
      title: 'Academics',
      pages: [
        'classes',
        'subjects',
        'students',
        'family',
        'comparison',
        'diary',
        'labs',
        'departments',
        'learningplans',
        'insights',
      ],
    },
    {
      title: user.role === 'teacher' ? 'Teaching' : 'Learning',
      pages: [
        'register',
        'checkin',
        'classroom',
        'forum',
        'myattendance',
        'homework',
        'materials',
        'offline',
        'mentor',
        'careers',
        'marks',
        'assessment',
        'results',
        'schedule',
        'quizzes',
        'questions',
        'papers',
        'syllabus',
        'workload',
        'substitutes',
        'recommendations',
        'progress',
        'updates',
      ],
    },
    {
      title: 'School',
      pages: [
        'myfees',
        'online',
        'wallet',
        'mytransport',
        'mystaff',
        'salaryhistory',
        'services',
        'wellbeing',
        'fleet',
        'studentlife',
        'gate',
        'followups',
        'helpdesk',
        'sports',
        'canteen',
        'facilities',
        'eventsplus',
        'lostfound',
        'renewals',
        'approvals',
        'tracking',
        'consents',
        'alerts',
        'safety',
        'leave',
        'childleave',
      ],
    },
    {
      title: 'Communication',
      pages: ['notices', 'messages', 'chat', 'meetings', 'concerns', 'dispatch', 'security'],
    },
  ]
}
function moduleInfo(user: User, key: Key) {
  if (key === 'transport' && user.role === 'transporter') return { title: 'Routes & vehicles', icon: BusFront }
  if (key === 'dashboard')
    return { title: user.role === 'transporter' ? 'My routes' : 'Dashboard', icon: LayoutDashboard }
  if (isOfficePage(key)) return { title: officeLabel(key, user), icon: officePages[key].icon }
  if (isPortalPage(key)) return portalPages[key]
  if (isManagementPage(key)) return managementPages[key]
  return { title: labelFor(user, key), icon: types[key].icon }
}
function hasUpdate(school: School, kind: Key) {
  return kind === 'transportReports'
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
}
// Keep preferences on this device. Only page keys from the current user's
// visible groups can be rendered, including after permissions change.
function loadSettings(key: string): SettingsState {
  try {
    const data = JSON.parse(localStorage.getItem(key) || 'null')
    if (Array.isArray(data?.favorites) && data.expanded && typeof data.expanded === 'object') return data
  } catch {
    /* Private browsing or unavailable storage. */
  }
  return { favorites: [], expanded: {} }
}
function trapTab(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab') return
  const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled')].filter(
    (el) => el.getClientRects().length > 0,
  )
  const first = controls[0],
    last = controls.at(-1)
  if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
    e.preventDefault()
    ;(e.shiftKey ? last : first)?.focus()
  }
}
export function Sidebar({
  school,
  page,
  navigate,
  open,
  expanded,
  hide,
}: Actions & { page: Page; expanded: boolean; hide: () => void }) {
  const { user } = school
  const storageKey =
    'classwell-sidebar-v1:' + JSON.stringify([schoolCode, user.id, school.officeAccess?.roleId || user.role])
  const [settings, change] = useState(() => loadSettings(storageKey))
  const [term, search] = useState('')
  const [message, announce] = useState('')
  const close = useRef<HTMLButtonElement>(null)
  const nav = useRef<HTMLElement>(null)
  const filter = useRef<HTMLInputElement>(null)
  const wasOpen = useRef(false)
  const onHide = useRef(hide)
  onHide.current = hide
  const groups = groupsFor(user)
    .map((g) => ({ ...g, pages: g.pages.filter((key) => accessible(user, key)) }))
    .filter((g) => g.pages.length > 0)
  const available = groups.flatMap((g) => g.pages)
  const favorites = [...new Set(settings.favorites)].filter((key) => available.includes(key))
  const compact = user.role === 'admin' && available.length > 14
  const selected = groups.find((g) => g.pages.some((k) => k === page))?.title
  const [revealed, reveal] = useState(selected)
  const shown = (name: string) => revealed === name || (settings.expanded[name] ?? !compact)
  const allExpanded = groups.every((g) => shown(g.title))
  const query = term.trim().toLowerCase()
  const matches = query
    ? available.filter((key) => {
        const label = moduleInfo(user, key).title
        const keywords = isOfficePage(key) ? officePages[key].keywords : ''
        return (label + ' ' + keywords).toLowerCase().includes(query)
      })
    : []
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) change(loadSettings(storageKey))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])
  function update(patch: Partial<SettingsState>) {
    const next = { ...settings, favorites, ...patch }
    change(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      announce('Preferences will last until you leave this page.')
    }
  }
  useLayoutEffect(() => {
    if (expanded) {
      close.current?.focus({ preventScroll: true })
      const media = matchMedia('(max-width: 900px)')
      const resized = () => {
        if (!media.matches) onHide.current()
      }
      media.addEventListener('change', resized)
      wasOpen.current = true
      return () => media.removeEventListener('change', resized)
    }
    if (wasOpen.current) {
      wasOpen.current = false
      search('')
      document.getElementById('main-menu-button')?.focus({ preventScroll: true })
    }
  }, [expanded])
  useLayoutEffect(() => {
    search('')
    reveal(selected)
  }, [page, selected])
  useLayoutEffect(() => {
    const list = nav.current
    if (!list || !list.clientHeight) return
    const current = list.querySelector<HTMLElement>('[aria-current=page]')
    if (!current) {
      list.scrollTop = 0
      return
    }
    const offset = current.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (offset < 0 || offset + current.offsetHeight > list.clientHeight)
      list.scrollTop += offset - (list.clientHeight - current.offsetHeight) / 2
  }, [page, expanded, selected, !!query])
  function go(key: Key) {
    search('')
    navigate(key)
  }
  function toggleStar(key: Key, title: string, shortcut: boolean) {
    const active = favorites.includes(key)
    announce(title + (active ? ' removed from favorites' : ' added to favorites'))
    const list = nav.current
    const currentTop = list
      ?.querySelector<HTMLElement>('[data-module="' + key + '"]')
      ?.getBoundingClientRect().top
    if (shortcut) {
      const neighbors = list?.querySelectorAll<HTMLButtonElement>('[data-shortcut]')
      const i = favorites.indexOf(key)
      ;(
        neighbors?.[i + 1] ||
        neighbors?.[i - 1] ||
        filter.current ||
        list?.querySelector<HTMLButtonElement>('.nav-btn')
      )?.focus()
    }
    update({ favorites: active ? favorites.filter((k) => k !== key) : [...favorites, key] })
    if (list && currentTop !== undefined && !shortcut)
      requestAnimationFrame(() => {
        const row = list.querySelector<HTMLElement>('[data-module="' + key + '"]')
        if (row && row.getBoundingClientRect().top > list.getBoundingClientRect().bottom - row.offsetHeight)
          list.scrollTop += row.getBoundingClientRect().top - currentTop
      })
  }
  function link(key: Key, shortcut = false) {
    if (!accessible(user, key)) return null
    const { title, icon: Icon } = moduleInfo(user, key)
    const active = favorites.includes(key),
      fixed = key === 'dashboard' || key === 'assistant'
    const starLabel = active ? 'Remove ' + title + ' from favorites' : 'Add ' + title + ' to favorites'
    return (
      <div
        key={key}
        data-module={!shortcut ? key : undefined}
        className={'cw-nav-row' + (page === key ? ' is-current' : '')}
      >
        <button
          type="button"
          className="nav-btn"
          aria-label={shortcut ? 'Open favorite ' + title : undefined}
          aria-current={page === key && (!shortcut || !selected || !shown(selected)) ? 'page' : undefined}
          data-shortcut={shortcut ? key : undefined}
          onClick={() => go(key)}
        >
          <Icon size={18} aria-hidden="true" />
          <span>{title}</span>
          {!!hasUpdate(school, key) && <i className="nav-mark" aria-hidden="true" />}
        </button>
        {!fixed && (
          <button
            className="cw-star"
            onClick={() => toggleStar(key, title, shortcut)}
            title={starLabel}
            aria-label={shortcut ? 'Unpin ' + title : starLabel}
            aria-pressed={active}
          >
            <Star size={15} fill={active ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        )}
      </div>
    )
  }
  return (
    <>
      {expanded && <div className="screen" aria-hidden="true" onClick={hide} />}
      <aside
        id="school-navigation"
        className={(expanded ? 'expanded ' : '') + 'admin-menu'}
        role={expanded ? 'dialog' : undefined}
        aria-modal={expanded || undefined}
        aria-label={expanded ? 'School navigation' : undefined}
        onKeyDown={expanded ? trapTab : undefined}
      >
        <div className="brand-row">
          <Brand />
          <button className="mobile icon-btn" aria-label="Close menu" ref={close} onClick={hide}>
            <X />
          </button>
        </div>
        <button className="school" onClick={() => open({ type: 'school' })}>
          <span className="entry-icon tone mint">
            <SchoolIcon size={19} />
          </span>
          <span>
            <b title={school.branding?.name}>{school.branding?.name || defaultBranding.name}</b>
            <small title={schoolYear(school)}>{schoolYear(school)}</small>
          </span>
          <ChevronRight size={15} />
        </button>
        {available.length > 10 && (
          <div className="cw-nav-filter">
            <Search size={16} aria-hidden="true" />
            <input
              ref={filter}
              type="text"
              aria-label="Find a module"
              placeholder="Find a module"
              value={term}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && term) {
                  e.preventDefault()
                  search('')
                }
                if (e.key === 'Enter' && matches.length === 1) go(matches[0])
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  nav.current?.querySelector<HTMLButtonElement>('.nav-btn')?.focus()
                }
              }}
            />
            {term && (
              <button
                aria-label="Clear module search"
                onClick={() => {
                  search('')
                  filter.current?.focus()
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>
        )}
        <nav ref={nav} aria-label="Main navigation">
          {query ? (
            <>
              <div className="cw-nav-label" role="status">
                {matches.length} {matches.length === 1 ? 'match' : 'matches'}
              </div>
              {matches.map((k) => link(k))}
              {!matches.length && (
                <p className="cw-nav-hint">Try a shorter name or clear the search to see all modules.</p>
              )}
            </>
          ) : (
            <>
              {link('dashboard')}
              {link('assistant')}
              {available.length > 0 && (
                <>
                  <div className="cw-nav-label">Favorites</div>
                  {favorites.length ? (
                    favorites.map((k) => link(k, true))
                  ) : (
                    <p className="cw-nav-hint">Star a module to keep it here.</p>
                  )}
                  <div className="cw-nav-label">
                    Modules
                    {groups.length > 1 && (
                      <button
                        onClick={() => {
                          reveal(undefined)
                          update({ expanded: Object.fromEntries(groups.map((g) => [g.title, !allExpanded])) })
                        }}
                      >
                        {allExpanded ? 'Collapse all' : 'Expand all'}
                      </button>
                    )}
                  </div>
                  {groups.map(({ title, pages }) => {
                    const id = 'section-' + title.toLowerCase().replaceAll(' ', '-')
                    const opened = shown(title),
                      Icon = icons[title] || BookOpen
                    return (
                      <div className="cw-nav-group" key={title}>
                        <button
                          className={'cw-nav-toggle' + (title === selected ? ' is-selected' : '')}
                          aria-expanded={opened}
                          aria-controls={id}
                          aria-label={title + ' modules'}
                          onClick={() => {
                            if (revealed === title) reveal(undefined)
                            update({ expanded: { ...settings.expanded, [title]: !opened } })
                          }}
                        >
                          <Icon size={18} aria-hidden="true" />
                          <span>{title}</span>
                          {!opened && pages.some((k) => !!hasUpdate(school, k)) && (
                            <i className="nav-mark" aria-hidden="true" />
                          )}
                          <ChevronDown aria-hidden="true" size={15} />
                        </button>
                        <div hidden={!opened} id={id} className="cw-nav-list">
                          {pages.map((k) => link(k))}
                        </div>
                      </div>
                    )
                  })}
                </>
              )}
            </>
          )}
        </nav>
        <span role="status" className="sr-only">
          {message}
        </span>
        <div className="side-bottom">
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
