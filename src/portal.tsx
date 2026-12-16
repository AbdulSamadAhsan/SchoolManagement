import { useState } from 'react'
import { FinancialRecords } from './management'
import { MyAttendance, MySchedule, MyTransport } from './learning'
import { StudentResults } from './reports'
import { CalendarDays, CalendarRange, ChevronRight } from 'lucide-react'
import {
  accessible,
  portalPages,
  schoolYear,
  officePages,
  officeLabel,
  isPortalPage,
  type PortalPage,
  type Actions,
  type State,
} from './model'
import { Homework, Materials } from './coursework'
import { Leave } from './leave'
import { Messages } from './messages'
import { Register, Marks, Schedule, type TeachingProps } from './teaching'
import './portal.css'

const views = {
  register: Register,
  marks: Marks,
  schedule: Schedule,
  homework: Homework,
  materials: Materials,
  leave: Leave,
  messages: Messages,
}

const studentViews = {
  myattendance: MyAttendance,
  schedule: MySchedule,
  results: StudentResults,
  mytransport: MyTransport,
}

export function Portal({
  page,
  feeSessionId,
  onLoaded,
  ...props
}: TeachingProps & {
  page: PortalPage
  refresh: () => Promise<void>
  feeSessionId?: string
  onLoaded: (next: State) => void
}) {
  const { school } = props
  const [year, setYear] = useState('')
  if (!accessible(school.user, page)) return null
  const heading = portalPages[page].title
  if (
    page === 'myattendance' ||
    page === 'myfees' ||
    page === 'results' ||
    page === 'mytransport' ||
    (page === 'schedule' && school.user.role === 'student')
  ) {
    const sessions = school.learning?.sessions ?? []
    const session =
      page === 'myfees' && feeSessionId !== undefined
        ? sessions.find((s) => s.id === feeSessionId)
        : sessions.find((s) => s.id === year) || sessions.find((s) => s.active)
    if (!session)
      return (
        <div className="panel empty">
          <b>This academic session is unavailable.</b>
          <button className="primary" onClick={() => props.navigate('dashboard')}>
            Dashboard
          </button>
        </div>
      )
    const choose = page !== 'schedule' && page !== 'mytransport'
    const View = page === 'myfees' ? null : studentViews[page]
    return (
      <>
        <div className="page-head management-heading portal-heading">
          <div>
            <h1>{heading}</h1>
            {choose && (
              <p className="fee-year">
                <strong>{session.name}</strong>
              </p>
            )}
            {page === 'schedule' && (
              <p className="date">
                <CalendarDays size={16} />
                {session.name}
              </p>
            )}
          </div>
          {choose && (
            <label className="year-picker">
              <CalendarRange size={17} />
              <select
                aria-label="Academic session"
                value={session.id}
                onChange={(e) => {
                  if (page === 'myfees') window.location.hash = 'myfees/' + e.target.value
                  else setYear(e.target.value)
                }}
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.active ? ' · Active' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {View ? (
          <View key={session.id} session={session} {...props} />
        ) : (
          <FinancialRecords key={session.id} page="myfees" session={session} onLoaded={onLoaded} {...props} />
        )}
      </>
    )
  }
  const View = views[page]
  const scoped = page !== 'messages' && page !== 'leave'
  return (
    <>
      <div className="page-head portal-heading">
        <div>
          <h1>{heading}</h1>
          {scoped && (
            <p className="date">
              <CalendarDays size={16} />
              {schoolYear(school)}
            </p>
          )}
        </div>
      </div>
      <View {...props} />
    </>
  )
}

export function PortalTools({ school, navigate }: Actions) {
  const teaching = school.teaching
  const student = school.user.role === 'student'
  if (!teaching && !student) return null
  const unread = school.conversations?.reduce((n, c) => n + c.unread, 0) || 0
  const extra = {
    assistant: { tone: 'mint', description: 'Ask about your school records' },
    mentor: { tone: 'lilac', description: 'Study help and personal goals' },
    careers: { tone: 'mint', description: 'Career paths and counseling' },
    wallet: { tone: 'yellow', description: 'Your balance and fee payments' },
    offline: { tone: 'blue', description: 'Save study materials to this device' },
    dispatch: { tone: 'peach', description: 'Reminders and delivery settings' },
    classroom: { tone: 'blue', description: 'Live classes and video lectures' },
    forum: { tone: 'lilac', description: 'Ask and discuss class questions' },
    studentlife: {
      tone: 'yellow',
      description: student ? 'Planner, portfolio, clubs and more' : 'Award badges and points',
    },
    questions: { tone: 'mint', description: 'Create and organize questions' },
    papers: { tone: 'blue', description: 'Generate and sign exam papers' },
    checkin: { tone: 'peach', description: 'QR and device attendance' },
    workload: { tone: 'peach', description: 'Review your scheduled hours' },
    recommendations: {
      tone: 'lilac',
      description: student ? 'Read teacher guidance' : 'Share next steps with students',
    },
    syllabus: { tone: 'mint', description: 'Track completed topics' },
    substitutes: { tone: 'yellow', description: 'Request or review cover' },
    approvals: { tone: 'blue', description: 'Submit and track expenses' },
    concerns: { tone: 'pink', description: 'Submit a concern and track replies' },
    quizzes: {
      tone: 'yellow',
      description: student ? 'Take quizzes and view scores' : 'Publish quizzes and release scores',
    },
    updates: {
      tone: 'blue',
      description: student ? 'Lessons, news and feedback' : 'Lessons, notices and remarks',
    },
    progress: { tone: 'peach', description: student ? 'Track subject scores' : 'Review student progress' },
    chat: { tone: 'lilac', description: student ? 'Message your teachers' : 'Message your students' },
    online: { tone: 'mint', description: 'Review outstanding fees' },
    meetings: { tone: 'yellow', description: 'Set a time to meet' },
    mystaff: { tone: 'mint', description: 'Review your staff records' },
    salaryhistory: { tone: 'blue', description: 'Review payments and download salary slips' },
    notices: { tone: 'blue', description: 'Read school announcements' },
    services: { tone: 'lilac', description: 'Calendar, library and ID cards' },
  }
  const order: (PortalPage | keyof typeof extra)[] = [
    'register',
    'checkin',
    'classroom',
    'forum',
    'homework',
    'materials',
    'quizzes',
    'questions',
    'papers',
    'syllabus',
    'studentlife',
    'offline',
    'assistant',
    'mentor',
    'careers',
    'wallet',
    'updates',
    'marks',
    'myattendance',
    'results',
    'progress',
    'recommendations',
    'workload',
    'schedule',
    'substitutes',
    'myfees',
    'online',
    'mytransport',
    'messages',
    'chat',
    'meetings',
    'mystaff',
    'salaryhistory',
    'leave',
    'notices',
    'services',
    'approvals',
    'concerns',
    'dispatch',
  ]
  const details: Record<PortalPage, string> = {
    myattendance: 'Review your daily record',
    results: 'View marks and print reports',
    myfees: 'Check payments and balances',
    mytransport: 'View your route and stop',
    register: 'Mark and review daily attendance',
    homework: student ? 'View and submit work' : 'Set work and due dates',
    materials: student ? 'Download files and notes' : 'Share files and notes',
    marks: 'Enter and update results',
    schedule: 'View weekly periods',
    messages: unread ? unread + ' unread ' + (unread === 1 ? 'message' : 'messages') : 'Talk with parents',
    leave: 'Apply or check a decision',
  }
  return (
    <section className="panel teaching-tools">
      <div className="panel-head">
        <h2>{student ? 'My school' : 'Teaching tools'}</h2>
      </div>
      <div className="tool-grid">
        {order
          .filter((page) => accessible(school.user, page))
          .map((page) => {
            const {
              icon: Icon,
              title,
              tone,
              description,
            } = isPortalPage(page)
              ? { ...portalPages[page], description: details[page] }
              : { ...extra[page], icon: officePages[page].icon, title: officeLabel(page, school.user) }
            return (
              <button key={page} onClick={() => navigate(page)}>
                <span className={'entry-icon tone ' + tone}>
                  <Icon size={20} />
                </span>
                <span>
                  <b>{title}</b>
                  <small>{description}</small>
                </span>
                <ChevronRight size={17} />
              </button>
            )
          })}
      </div>
    </section>
  )
}
