import { TeacherDrafts } from './teacher-drafts'
import { useState } from 'react'
import { CalendarDays, BookOpen } from 'lucide-react'
import { Attendance } from './attendance'
import { Exams } from './exams'
import { compare, type Actions, type ManagementProps } from './model'
import { WeeklySchedule } from './timetable'
import './teaching.css'

export type TeachingProps = Actions & { onPendingChange: (pending: boolean) => void }

// The teacher's catalog is broader than their working roster. Only use the
// server-scoped teaching data for the register, mark entry and schedule.
function teachingScope({ school, ...actions }: TeachingProps): ManagementProps | null {
  if (school.user.role !== 'teacher' || !school.teaching?.classes.length) return null
  const { session, classes, subjects, students, periods, exams, attendance } = school.teaching
  return {
    ...actions,
    session,
    school: {
      ...school,
      classes,
      subjects,
      students: students.map((student) => ({ ...student, email: '' })),
      periods,
      exams,
      attendance,
      periodAttendance: school.teaching.periodAttendance,
    },
  }
}

function NoClasses() {
  return (
    <div className="panel empty">
      <BookOpen />
      <b>No classes available</b>
      <span>Ask your administrator to assign you a subject linked to a class.</span>
    </div>
  )
}

export function Register(props: TeachingProps) {
  const scope = teachingScope(props)
  return scope ? (
    <Attendance {...scope} />
  ) : (
    <>
      <TeacherDrafts owner={props.school.user.id} write={props.write} />
      <NoClasses />
    </>
  )
}

export function Marks(props: TeachingProps) {
  const scope = teachingScope(props)
  return scope ? (
    <Exams key={scope.session.id} {...scope} />
  ) : (
    <>
      <TeacherDrafts owner={props.school.user.id} write={props.write} />
      <NoClasses />
    </>
  )
}

export function Schedule(props: TeachingProps) {
  const scope = teachingScope(props)
  return scope ? <TeacherSchedule key={scope.session.id} {...scope} /> : <NoClasses />
}

function TeacherSchedule({ school, session }: ManagementProps) {
  const [classId, setClass] = useState('')
  const [subjectId, setSubject] = useState('')
  const classes = [...school.classes].sort(compare)
  const subjects = school.subjects
    .filter((s) => (!classId ? s.classIds.length : s.classIds.includes(classId)))
    .sort(compare)
  const periods = (school.periods || []).filter(
    (p) => (!classId || p.classId === classId) && (!subjectId || p.subjectId === subjectId),
  )
  const filtered = classId || subjectId
  return (
    <section className="panel tt-panel" aria-label="Weekly schedule">
      <div className="tt-bar teaching-filters">
        <label>
          <span>Class</span>
          <select
            aria-label="Class"
            value={classId}
            onChange={(event) => {
              setClass(event.target.value)
              setSubject('')
            }}
          >
            <option value="">All classes</option>
            {classes.map((group) => (
              <option value={group.id} key={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Subject</span>
          <select aria-label="Subject" value={subjectId} onChange={(event) => setSubject(event.target.value)}>
            <option value="">All subjects</option>
            {subjects.map((subject) => (
              <option value={subject.id} key={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {periods.length ? (
        <WeeklySchedule
          active={session.active}
          periods={periods}
          subjects={school.subjects}
          classNames={new Map(classes.map((group) => [group.id, group.name]))}
        />
      ) : (
        <div className="empty tt-empty">
          <CalendarDays />
          <b>{filtered ? 'No matching periods' : 'No periods scheduled'}</b>
          {filtered ? (
            <button
              className="text-btn"
              onClick={() => {
                setClass('')
                setSubject('')
              }}
            >
              Clear filters
            </button>
          ) : (
            <span>
              Periods for your subjects will appear here when the administrator adds them to the timetable.
            </span>
          )}
        </div>
      )}
    </section>
  )
}
