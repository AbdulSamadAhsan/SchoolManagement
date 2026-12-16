import { safetyAlerts } from './safety-alerts'
import { Bell, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { accessible, serverTime, type Actions, type Page, type School } from './model'
import { Popup } from './ui'
import { displayAmount, displayDate } from './billing'

type Alert = { key: string; label: string; detail: string; page: Page }
function alerts(school: School) {
  const items: Alert[] = []
  for (const item of safetyAlerts(school)) add(item.page, item.key, item.label, item.detail)
  for (const item of school.fleet?.alerts || []) add('fleet', item.key, item.label, item.detail)
  const prefs = school.dispatch?.preferences
  for (const item of school.dispatch?.items || []) {
    if (
      prefs?.inApp &&
      item.inApp &&
      !item.seen &&
      (item.topic === 'test' || prefs[item.topic]) &&
      !['notices', 'fees', 'homework'].includes(item.topic)
    ) {
      add('dispatch', String(item.id), item.subject, item.detail)
    }
  }
  if (school.user.role === 'teacher' && prefs?.inApp && prefs.homework) {
    for (const work of school.dispatch?.deadlines || [])
      add('dispatch', work.workId + work.dueDate, 'Homework deadline', work.detail)
  }
  const student = school.user.role === 'student'
  const parent = school.user.role === 'parent'
  const day = new Date(serverTime()).toISOString().slice(0, 10)
  function add(page: Page, key: string, label: string, detail: string) {
    if (accessible(school.user, page)) items.push({ page, key: page + '-' + key, label, detail })
  }
  const name = (id: string) => school.students.find((s) => s.id === id)?.name || id
  for (const c of school.online?.balances || [])
    if (prefs?.inApp !== false && prefs?.fees !== false && school.feeReminders?.feeIds.includes(c.feeId))
      add(
        'online',
        c.feeId + day,
        'Fee reminder · ' + name(c.studentId),
        c.name + ' · ' + displayAmount(c.balanceMinor) + ' due ' + displayDate(c.dueDate),
      )
  for (const [page, rows] of [
    ['messages', school.conversations],
    ['chat', school.chats],
  ] as const) {
    const count = rows?.reduce((n, r) => n + r.unread, 0) || 0
    if (count)
      add(
        page,
        String(count),
        count === 1 ? 'One unread message' : count + ' unread messages',
        page === 'messages' ? 'Parent and teacher messages' : 'Student and teacher chat',
      )
  }
  for (const m of prefs?.meetings === false || prefs?.inApp === false ? [] : school.meetings || [])
    if (
      (m.status === 'Pending' && m.requesterId !== school.user.id) ||
      (m.status === 'Scheduled' && Date.parse(m.endsAt) > serverTime())
    )
      add(
        'meetings',
        m.id + m.status + m.startsAt + m.revision,
        m.change && m.change.requesterId !== school.user.id
          ? 'Review meeting change'
          : m.status === 'Scheduled'
            ? 'Meeting scheduled'
            : 'Meeting invitation',
        m.topic + ' · ' + new Date(m.startsAt).toLocaleString(),
      )
  for (const n of school.notices || [])
    if (prefs?.inApp !== false && prefs?.notices !== false && n.status === 'Published')
      add('notices', n.id + n.publishDate, 'School notice', n.title)
  for (const r of school.childLeave || school.leaveRequests || [])
    if (['approved', 'declined'].includes(r.status))
      add(
        parent ? 'childleave' : 'leave',
        r.id + r.status,
        'Leave ' + r.status,
        displayDate(r.startDate) + ' – ' + displayDate(r.endDate),
      )
  if (student || parent) {
    const work = school.familyWork || [
      {
        studentId: school.user.id,
        coursework: school.coursework || [],
        submissions: school.submissions || [],
      },
    ]
    for (const child of work)
      for (const entry of child.coursework) {
        const response = child.submissions.find((s) => s.courseworkId === entry.id)
        const prefix = parent ? name(child.studentId) + ' · ' : ''
        const page = parent ? 'diary' : 'homework'
        if (response?.feedback)
          add(
            page,
            response.id + response.revision,
            'Homework graded',
            prefix + entry.title + ' · ' + response.feedback.score + '/100',
          )
        else if (prefs?.inApp !== false && prefs?.homework !== false && !response && entry.dueDate)
          add(
            page,
            entry.id + child.studentId,
            day > entry.dueDate ? 'Overdue work' : 'Due ' + displayDate(entry.dueDate),
            prefix + entry.title,
          )
      }
    for (const q of school.quizzes || [])
      if (
        (q.status === 'released' && prefs?.results !== false && prefs?.inApp !== false) ||
        (!q.closed && q.status === 'open' && !q.attempts.length)
      )
        add('quizzes', q.id + q.status, q.status === 'released' ? 'Quiz results' : 'Open quiz', q.title)
    for (const u of school.updates || []) add('updates', u.id + u.revision, 'Class update', u.title)
  } else {
    const pending = school.submissions?.filter((r) => !r.feedback).length
    if (pending)
      add(
        'homework',
        String(pending),
        'Awaiting feedback',
        pending === 1 ? 'One submission' : pending + ' submissions',
      )
  }
  for (const l of school.services?.loans || [])
    if (!l.returnedDate && l.dueDate <= day)
      add('services', l.id + day, 'Library return due', l.name + ' · ' + displayDate(l.dueDate))
  return items
}

export function Alerts({ school, navigate }: Pick<Actions, 'school' | 'navigate'>) {
  const [seen, mark] = useState('')
  const items = alerts(school)
  const signature = items.map((i) => i.key).join('/')
  return (
    <div className="notifications" onClick={() => mark(signature)}>
      <Popup
        name="bell"
        label="Notifications"
        trigger={
          <>
            <Bell size={21} />
            {!!signature && seen !== signature && <i />}
          </>
        }
      >
        <div className="panel-head">
          <h2>Notifications</h2>
          {school.dispatch && accessible(school.user, 'dispatch') && (
            <button className="text-btn" onClick={() => navigate('dispatch')}>
              Open inbox
            </button>
          )}
        </div>
        <div className="school-notifications">
          {!items.length && <p className="muted">You’re all caught up.</p>}
          {items.map((item) => (
            <button key={item.key} onClick={() => navigate(item.page)}>
              <span>
                <b>{item.label}</b>
                <small>{item.detail}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      </Popup>
    </div>
  )
}
