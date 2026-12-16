import { useEffect, useState } from 'react'
import {
  LayoutGrid,
  BellRing,
  Megaphone,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Presentation,
  School as SchoolIcon,
  UserRoundPlus,
  Users,
  type LucideIcon,
} from 'lucide-react'
import {
  classMembers,
  labelFor,
  managementPages,
  officePages,
  adminGroups,
  isOfficePage,
  isManagementPage,
  isPortalPage,
  accessible,
  portalPages,
  serverTime,
  stats,
  teacherSubjects,
  types,
  type Actions,
  type Activity,
  type Classroom,
  type Collection,
} from './model'
import { PortalTools } from './portal'
import { Avatar, Empty, EntryIcon, QuickAdd, RowActions } from './ui'

export function ActivityList({ activity }: { activity: Activity[] }) {
  const [now, setNow] = useState(serverTime())
  useEffect(() => {
    const interval = setInterval(() => setNow(serverTime()), 30000)
    return () => clearInterval(interval)
  }, [])
  if (!activity.length)
    return <Empty title="No activity yet" hint="Updates will appear here as you add school records." />
  const details: Record<Activity['kind'], [string, LucideIcon]> = {
    student: ['mint', UserRoundPlus],
    teacher: ['lilac', Presentation],
    subject: ['yellow', BookOpen],
    class: ['peach', SchoolIcon],
    parent: ['blue', Users],
    transport: ['yellow', managementPages.transport.icon],
    fee: ['mint', managementPages.fees.icon],
    transaction: ['mint', managementPages.finance.icon],
    session: ['blue', managementPages.academics.icon],
    exam: ['lilac', managementPages.exams.icon],
    timetable: ['yellow', managementPages.timetable.icon],
    attendance: ['peach', managementPages.attendance.icon],
    grading: ['lilac', managementPages.reports.icon],
    event: ['blue', managementPages.calendar.icon],
    payroll: ['mint', managementPages.payroll.icon],
    staffattendance: ['yellow', managementPages.staffattendance.icon],
    library: ['peach', managementPages.library.icon],
    inventory: ['yellow', managementPages.inventory.icon],
    idcard: ['blue', managementPages.idcards.icon],
    branding: ['peach', officePages.branding.icon],
    publication: ['blue', officePages.notices.icon],
    campus: ['lilac', officePages.hostel.icon],
    workbook: ['mint', officePages.excel.icon],
  }
  return (
    <ol className="activity-list">
      {activity.map((a) => {
        const [color, Icon] = details[a.kind]
        const date = new Date(a.time)
        const minutes = Math.floor((now - date.getTime()) / 60000)
        const unit = minutes < 60 ? 'minute' : minutes < 1440 ? 'hour' : 'day'
        const value = Math.floor(minutes / (unit === 'minute' ? 1 : unit === 'hour' ? 60 : 1440))
        const ago =
          minutes < 1
            ? 'Just now'
            : minutes >= 10080
              ? date.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
              : value + ' ' + unit + (value === 1 ? '' : 's') + ' ago'
        return (
          <li key={a.id}>
            <span className={'round-icon tone ' + color}>
              <Icon size={18} />
            </span>
            <div>
              <p>
                <b>{a.name}</b> {a.action}
              </p>
              <time title={date.toLocaleString()} dateTime={a.time}>
                {ago}
              </time>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
export function ClassTable({
  classes,
  overview,
  school,
  open,
}: { classes: Classroom[]; overview?: boolean } & Actions) {
  const admin = school.user.role === 'admin'
  return (
    <table className={`classes-table ${overview ? 'compact' : ''} ${admin ? 'with-students' : ''}`}>
      <thead>
        <tr>
          <th>Class name</th>
          <th className="room">Room</th>
          {admin && <th className="number">Students</th>}
          <th className="subjects-cell">Subjects</th>
          <th className="actions-cell">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {classes.map((c) => {
          const { students, subjects } = classMembers(school, c)
          const details = () => open({ type: 'details', kind: 'classes', item: c })
          return (
            <tr key={c.id} onClick={details}>
              <td>
                <button className="item-link">
                  <EntryIcon kind="classes" item={c} />
                  <span>{c.name}</span>
                </button>
              </td>
              <td className="room">{c.room || '—'}</td>
              {admin && <td className="number">{students.length}</td>}
              <td className="subjects-cell">
                {admin ? (
                  <button
                    className="subject-count"
                    aria-label={'Assign subjects for ' + c.name}
                    onClick={(event) => {
                      event.stopPropagation()
                      open({ type: 'assign', kind: 'classes', item: c })
                    }}
                  >
                    <BookOpen size={15} />
                    {subjects.length ? subjects.length : 'Add'}
                    <span>{subjects.length === 1 ? 'subject' : 'subjects'}</span>
                  </button>
                ) : (
                  subjects.length
                )}
              </td>
              <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                {admin ? (
                  <RowActions item={c} kind="classes" open={open} />
                ) : (
                  <button aria-label={'View ' + c.name} className="icon-btn" onClick={details}>
                    <ChevronRight />
                  </button>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function StatCards({
  school,
  navigate,
  items,
}: { items: readonly Exclude<Collection, 'parents'>[] } & Actions) {
  const admin = school.user.role === 'admin'
  return (
    <div className={'stats count-' + items.length}>
      {items.map((kind) => (
        <button key={kind} className={'stat tone ' + types[kind].color} onClick={() => navigate(kind)}>
          <img src={'/art/' + kind + '.svg'} alt="" />
          <span className="stat-name">{admin ? 'Total ' + kind : labelFor(school.user, kind)}</span>
          <strong>{school[kind].length.toLocaleString()}</strong>
          <span className="stat-arrow">
            <ArrowUpRight size={17} />
          </span>
        </button>
      ))}
    </div>
  )
}
function Welcome({ school, open }: Actions) {
  const date = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
  return (
    <div className="page-head">
      <div>
        <h1>
          {school.user.role === 'admin' ? 'Dashboard' : 'Welcome, ' + school.user.name.split(' ')[0] + '!'}
        </h1>
        <p className="date">
          <CalendarDays size={16} />
          {date}
        </p>
      </div>
      {school.user.role === 'admin' && (
        <div className="office-launch">
          <button className="secondary" aria-label="School tools" onClick={() => open({ type: 'tools' })}>
            <LayoutGrid size={17} />
            <span>School tools</span>
          </button>
          <QuickAdd open={open} />
        </div>
      )}
    </div>
  )
}
export function Dashboard(actions: Actions) {
  const { school, navigate, open } = actions
  const { role } = school.user
  if (school.user.pages)
    return (
      <>
        <div className="page-head">
          <div>
            <h1>{school.user.customTitle}</h1>
            <p className="date">Signed in as {school.user.name}</p>
          </div>
        </div>
        {adminGroups
          .filter((g) => g.pages.some((k) => accessible(school.user, k)))
          .map((g) => (
            <section className="panel assigned-office" key={g.title}>
              <div className="panel-head">
                <h2>{g.title}</h2>
              </div>
              <div className="tool-grid">
                {g.pages
                  .filter((k) => accessible(school.user, k))
                  .map((k) => {
                    if (k === 'dashboard') return null
                    const { icon: Icon, title } = isOfficePage(k)
                      ? officePages[k]
                      : isManagementPage(k)
                        ? managementPages[k]
                        : isPortalPage(k)
                          ? portalPages[k]
                          : types[k]
                    return (
                      <button key={k} onClick={() => navigate(k)}>
                        <span className="entry-icon tone mint">
                          <Icon size={20} />
                        </span>
                        <b>{title}</b>
                        <ChevronRight size={17} />
                      </button>
                    )
                  })}
              </div>
            </section>
          ))}
      </>
    )
  const published = school.notices?.filter((n) => n.status === 'Published') || []
  const due = school.online?.balances.filter((b) => school.feeReminders?.feeIds.includes(b.feeId)) || []
  const admin = role === 'admin'
  const family = role === 'parent' || role === 'student'
  const teacher = role === 'teacher' && school.teachers.find((t) => t.id === school.user.id)
  const subjects = teacher ? teacherSubjects(school, teacher) : school.subjects.slice(0, 8)
  return (
    <>
      <Welcome {...actions} />
      {(published.length > 0 || (family && due.length > 0)) && (
        <div className="school-alerts">
          {published.length > 0 && (
            <button onClick={() => navigate('notices')}>
              <Megaphone size={19} />
              <span>
                <b>{published.length === 1 ? 'Notice' : published.length + ' notices'}</b> ·{' '}
                {published[0].title}
              </span>
              <ChevronRight size={18} />
            </button>
          )}
          {family && due.length > 0 && (
            <button onClick={() => navigate('online')}>
              <BellRing size={19} />
              <span>
                <b>{due.length === 1 ? 'Fee reminder' : due.length + ' fee reminders'}</b> · {due[0].name} for{' '}
                {school.students.find((s) => s.id === due[0].studentId)?.name} · Due {due[0].dueDate}
                {school.feeReminders?.message && <small>{school.feeReminders.message}</small>}
              </span>
              <ChevronRight size={18} />
            </button>
          )}
        </div>
      )}
      <StatCards {...actions} items={admin ? stats : ['classes', 'subjects']} />
      {role === 'parent' && (
        <section className="panel family-links" aria-label="Family tools">
          {(
            [
              'family',
              'assistant',
              'comparison',
              'recommendations',
              'diary',
              'quizzes',
              'updates',
              'online',
              'childleave',
              'meetings',
              'messages',
              'notices',
              'services',
              'tracking',
              'alerts',
              'consents',
              'safety',
              'concerns',
              'dispatch',
              'mobile',
            ] as const
          ).map((key) => {
            const { title, icon: Icon } = key === 'messages' ? portalPages.messages : officePages[key]
            return (
              <button key={key} onClick={() => navigate(key)}>
                <Icon size={18} />
                {title}
              </button>
            )
          })}
        </section>
      )}
      <div className="overview">
        {(teacher || role === 'student') && <PortalTools {...actions} />}
        {!teacher && (
          <section className="panel class-panel">
            <div className="panel-head">
              <h2>{family ? (role === 'parent' ? 'My children' : 'My class') : 'Class overview'}</h2>
              {!family && (
                <button className="text-btn" onClick={() => navigate('classes')}>
                  View all <ArrowRight />
                </button>
              )}
            </div>
            {family ? (
              <div className="children-list">
                {!school.students.length && (
                  <Empty
                    title="No children linked"
                    hint="Contact your school administrator to link a student."
                  />
                )}
                {school.students.map((s) => {
                  const c = school.classes.find((c) => c.id === s.classId)
                  const group = c && classMembers(school, c)
                  return (
                    <div key={s.id} className="child">
                      <div className="identity">
                        <Avatar person={s} size={46} />
                        <div>
                          <b>{s.name}</b>
                          <small>{s.id}</small>
                        </div>
                      </div>
                      {c && group ? (
                        <>
                          <button
                            className="class-link"
                            onClick={() => open({ type: 'details', kind: 'classes', item: c })}
                          >
                            <EntryIcon kind="classes" item={c} />
                            {c.name} {c.room && <span className="muted">Room {c.room}</span>}
                            <ChevronRight size={18} />
                          </button>
                          <h3>Subjects</h3>
                          <div className="link-group">
                            {group.subjects.map((subject) => (
                              <button
                                key={subject.id}
                                onClick={() => open({ type: 'details', kind: 'subjects', item: subject })}
                              >
                                <EntryIcon kind="subjects" item={subject} size={28} />
                                {subject.name}
                              </button>
                            ))}
                            {!group.subjects.length && <span className="muted">No subjects assigned</span>}
                          </div>
                        </>
                      ) : (
                        <p className="muted">No class assigned yet.</p>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : school.classes.length ? (
              <ClassTable {...actions} classes={school.classes.slice(0, 6)} overview />
            ) : (
              <Empty
                title="No classes yet"
                hint={
                  admin
                    ? 'Start by adding your first class.'
                    : 'Classes will appear here when added by the administrator.'
                }
              >
                {admin && (
                  <button className="primary" onClick={() => open({ type: 'editor', kind: 'classes' })}>
                    Add class
                  </button>
                )}
              </Empty>
            )}
          </section>
        )}
        {role !== 'student' && (
          <section className="panel side-panel">
            <div className="panel-head">
              <h2>{admin ? 'Recent activity' : teacher ? 'My subjects' : 'Subjects'}</h2>
              <button className="text-btn" onClick={() => navigate(admin ? 'activity' : 'subjects')}>
                {teacher ? 'All subjects' : 'View all'} <ArrowRight />
              </button>
            </div>
            {admin ? (
              <ActivityList activity={school.activity.slice(0, 5)} />
            ) : (
              <div className={teacher ? 'subject-list assigned-list' : 'subject-list'}>
                {subjects.map((item) => (
                  <button
                    className="class-link"
                    key={item.id}
                    onClick={() => open({ type: 'details', kind: 'subjects', item })}
                  >
                    <EntryIcon kind="subjects" item={item} />
                    {item.name}
                    <ChevronRight size={17} />
                  </button>
                ))}
                {!subjects.length && (
                  <Empty
                    title="No subjects assigned"
                    hint={
                      teacher
                        ? 'Your subjects will appear here when the administrator assigns them.'
                        : undefined
                    }
                  />
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </>
  )
}
