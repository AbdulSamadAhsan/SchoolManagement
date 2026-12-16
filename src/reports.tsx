import { useBranding } from './school-brand'
import { useState } from 'react'
import { FileText, Plus, Printer, Settings2, Trash2 } from 'lucide-react'
import { accessible, compare, type Classroom, type ManagementProps, type School, type Student } from './model'
import { SubmitForm } from './forms'
import { learningStudent } from './learning'
import { Modal } from './ui'
import type { Exam } from './exams'
import './reports.css'

type Band = { grade: string; min: number }
type SelectedScale = ManagementProps & { bands: Band[] }
type Score = { exam: Exam; marks: number | undefined }

// Exams accept marks to two decimal places. Sum hundredths to avoid floating-point
// errors, and apply thresholds to the same two-decimal percentage the reader sees.
function summarize(scores: Score[], bands: Band[]) {
  let earned = 0
  let possible = 0
  let graded = 0
  for (const { exam, marks } of scores) {
    if (marks === undefined) continue
    earned += Math.round(marks * 100)
    possible += Math.round(exam.totalMarks * 100)
    graded++
  }
  const percent = possible ? Math.round((earned * 10000) / possible) / 100 : undefined
  const grade = percent === undefined ? undefined : bands.find((b) => percent >= b.min)?.grade
  return {
    graded,
    grade,
    percentage: percent === undefined ? '—' : percent + '%',
    marks: possible ? earned / 100 + ' / ' + possible / 100 : '—',
  }
}

function GradingScale({ session, bands, write, close }: SelectedScale & { close: () => void }) {
  const [rows, setRows] = useState(() => bands.map((b) => ({ grade: b.grade, min: String(b.min) })))
  const [reset, setReset] = useState(false)
  function update(index: number, field: 'grade' | 'min', value: string) {
    setRows(rows.map((item, i) => (i === index ? { ...item, [field]: value } : item)))
  }
  return (
    <Modal title="Grading scale" close={close}>
      <SubmitForm
        close={close}
        submit="Save scale"
        onSave={async () => {
          await write(
            'grading',
            {
              sessionId: session.id,
              bands: reset ? null : rows.map((b) => ({ grade: b.grade, min: Number(b.min) })),
            },
            'POST',
            'Grading scale updated',
          )
          close()
        }}
      >
        <p>
          Changes apply to every report in <b>{session.name}</b>. Exam marks stay the same.
        </p>
        {reset ? (
          <p className="hint">
            Save to restore the default grades of A (90%), B (80%), C (70%), D (60%) and F (0%).
          </p>
        ) : (
          <>
            <div className="report-bands">
              <div className="report-band">
                <b>Grade</b>
                <b>Minimum %</b>
              </div>
              {rows.map((row, i) => (
                <div key={i} className="report-band">
                  <input
                    aria-label={'Grade ' + (i + 1)}
                    maxLength={12}
                    required
                    value={row.grade}
                    onChange={(e) => update(i, 'grade', e.target.value)}
                  />
                  <input
                    aria-label={'Minimum ' + (i + 1)}
                    type="number"
                    required
                    step="0.01"
                    min="0"
                    max="100"
                    value={row.min}
                    onChange={(e) => update(i, 'min', e.target.value)}
                  />
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label={'Remove grade ' + (i + 1)}
                    disabled={rows.length <= 2}
                    onClick={() => setRows(rows.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              ))}
            </div>
            <small>Each grade starts at its minimum percentage. Include a grade starting at 0%.</small>
          </>
        )}
        <div className="report-band-actions">
          {!reset && (
            <button
              className="text-btn"
              type="button"
              disabled={rows.length >= 30}
              onClick={() => setRows([...rows, { grade: '', min: '' }])}
            >
              <Plus />
              Add grade
            </button>
          )}
          <button className="text-btn" type="button" onClick={() => setReset(!reset)}>
            {reset ? 'Keep editing' : 'Restore defaults'}
          </button>
        </div>
      </SubmitForm>
    </Modal>
  )
}

function ReportCard({
  student,
  group,
  exams,
  school,
  session,
  bands,
}: Pick<SelectedScale, 'session' | 'bands'> & {
  school: Pick<School, 'subjects' | 'attendance'>
  student: Student
  group: Classroom
  exams: Exam[]
}) {
  const { name: schoolName, logo } = useBranding()
  const current = student.classId === group.id
  const scores = exams
    .map((exam) => ({ exam, marks: exam.results.find((r) => r.studentId === student.id)?.marks }))
    .filter((entry) => current || entry.marks !== undefined)
  const total = summarize(scores, bands)
  const subjects = school.subjects
    .filter((s) => scores.some((entry) => entry.exam.subjectId === s.id))
    .sort(compare)
  const records =
    school.attendance?.filter(
      (a) => a.classId === group.id && a.sessionId === session.id && a.studentId === student.id,
    ) || []
  return (
    <article className="panel report-card" aria-label={'Report card for ' + student.name}>
      <div className="report-school">
        <img style={{ objectFit: 'contain' }} src={logo || '/classwell.svg'} width="37" height="37" alt="" />
        <div>
          <b>{schoolName}</b>
          <small>Report card · {session.name}</small>
        </div>
        <div className="report-grade">
          <small>Overall grade</small>
          <strong>{total.grade ?? 'Pending'}</strong>
        </div>
      </div>
      <div className="report-heading">
        <div>
          <h2>{student.name}</h2>
          <small>
            {student.id} · {group.name}
            {!current && ' · Former class'}
          </small>
        </div>
        <div>
          {total.graded} of {scores.length} exams graded
        </div>
      </div>
      {total.graded < scores.length && (
        <p className="report-note">Interim report. Only graded exams count toward the totals.</p>
      )}
      <table className="report-table">
        <thead>
          <tr>
            <th>Subject</th>
            <th>Marks</th>
            <th>Score</th>
            <th>Grade</th>
          </tr>
        </thead>
        <tbody>
          {subjects.map((subject) => {
            const entries = scores.filter((entry) => entry.exam.subjectId === subject.id)
            const summary = summarize(entries, bands)
            return (
              <tr key={subject.id}>
                <td>
                  <b>{subject.name}</b>
                  {entries.map(({ exam, marks }) => (
                    <small key={exam.id}>
                      {exam.name} · {marks === undefined ? 'Ungraded' : marks + ' / ' + exam.totalMarks}
                    </small>
                  ))}
                </td>
                <td>{summary.marks}</td>
                <td>{summary.percentage}</td>
                <td>{summary.grade ?? '—'}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td>{total.marks}</td>
            <td>{total.percentage}</td>
            <td>{total.grade ?? '—'}</td>
          </tr>
        </tfoot>
      </table>
      {records.length > 0 && (
        <div className="report-attendance">
          <b>Attendance</b>
          {(['present', 'absent', 'late', 'excused'] as const).map((status) => (
            <span key={status}>
              {status} {records.filter((r) => r.status === status).length}
            </span>
          ))}
        </div>
      )}
      <div className="report-legend">
        <b>Grade minimums</b>
        {bands.map((band) => (
          <span key={band.grade}>
            {band.grade} {band.min}%
          </span>
        ))}
      </div>
    </article>
  )
}

export function StudentResults({ school, session }: ManagementProps) {
  const { learning } = school
  const student = learningStudent(school)
  const [classId, setClassId] = useState(student?.classId)
  if (!student || !learning) return null

  // Previous classes can have recorded grades even after a student transfers.
  // Only the current class includes exams without a mark for this student.
  const exams = learning.exams.filter(
    (exam) =>
      exam.sessionId === session.id &&
      (exam.classId === student.classId || exam.results.some((r) => r.studentId === student.id)),
  )
  const classIds = new Set(exams.map((exam) => exam.classId))
  const classes = learning.classes.filter((c) => classIds.has(c.id)).sort(compare)
  const group = classes.find((c) => c.id === classId) || classes[0]
  if (!group) {
    return (
      <div className="panel empty report-initial">
        <span className="entry-icon tone mint">
          <FileText size={25} />
        </span>
        <b>No exams to show for {session.name}</b>
        <span>
          {school.user.role === 'parent'
            ? 'Results and a report card will appear here when the school adds exams.'
            : 'Your results and report card will appear here when your school adds exams.'}
        </span>
      </div>
    )
  }
  const bands = learning.gradingScales.find((scale) => scale.sessionId === session.id)?.bands || []
  const classExams = exams.filter((exam) => exam.classId === group.id)
  const subjectCount = new Set(classExams.map((exam) => exam.subjectId)).size
  return (
    <section className="report-page">
      <div className="student-report-tools">
        {classes.length > 1 ? (
          <label>
            Class
            <select aria-label="Class" value={group.id} onChange={(e) => setClassId(e.target.value)}>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.id === student.classId ? '' : ' · Former class'}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>
            <b>{group.name}</b> · {subjectCount} {subjectCount === 1 ? 'subject' : 'subjects'}
          </span>
        )}
        <button type="button" className="primary" onClick={() => window.print()}>
          <Printer />
          Print / Save as PDF
        </button>
      </div>
      <ReportCard
        school={learning}
        session={session}
        student={student}
        group={group}
        exams={classExams}
        bands={bands}
      />
    </section>
  )
}

export function Reports(props: ManagementProps) {
  const { school, session, navigate } = props
  const bands = school.gradingScales?.find((scale) => scale.sessionId === session.id)?.bands || []
  const classes = [...school.classes].sort(compare)
  const [classId, setClassId] = useState(classes[0]?.id || '')
  const [studentId, setStudentId] = useState('')
  const [generated, setGenerated] = useState(false)
  const [editing, setEditing] = useState(false)
  const group = classes.find((c) => c.id === classId)
  const exams = (school.exams || []).filter(
    (exam) => exam.sessionId === session.id && exam.classId === classId,
  )
  const gradedIds = new Set(exams.flatMap((e) => e.results.map((r) => r.studentId)))
  const students = school.students
    .filter((student) => student.classId === classId || gradedIds.has(student.id))
    .sort(compare)
  const selected = students.filter((student) =>
    studentId === 'all' ? gradedIds.has(student.id) : student.id === studentId,
  )
  const ready = !!(group && selected.length && exams.length && bands.length)

  if (school.user.role !== 'admin') return null
  return (
    <section className="report-page">
      <form
        className="panel report-tools"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) setGenerated(true)
        }}
      >
        <label>
          Class
          <select
            aria-label="Class"
            value={classId}
            required
            onChange={(e) => {
              setClassId(e.target.value)
              setStudentId('')
              setGenerated(false)
            }}
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Student
          <select
            aria-label="Student"
            value={studentId}
            required
            onChange={(e) => {
              setStudentId(e.target.value)
              setGenerated(false)
            }}
          >
            <option value="">Select a student</option>
            {!!gradedIds.size && <option value="all">All students with marks ({gradedIds.size})</option>}
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.id}
                {s.classId !== classId ? ' · Former class' : ''}
              </option>
            ))}
          </select>
        </label>
        {generated && ready ? (
          <button type="button" className="primary" onClick={() => window.print()}>
            <Printer />
            Print / Save as PDF
          </button>
        ) : (
          <button type="submit" className="primary" disabled={!ready}>
            <FileText />
            Generate report
          </button>
        )}
        {(!school.officeAccess ||
          (!school.officeAccess.branch &&
            school.officeAccess.grants.some((key) => key === 'exam' || key === 'academic'))) && (
          <button className="secondary" type="button" onClick={() => setEditing(true)}>
            <Settings2 />
            Grading scale
          </button>
        )}
      </form>
      {generated && ready && group ? (
        selected.map((student) => (
          <ReportCard
            key={student.id}
            {...props}
            bands={bands}
            group={group}
            exams={exams}
            student={student}
          />
        ))
      ) : (
        <div className="panel empty report-initial">
          <span className="entry-icon tone mint">
            <FileText size={25} />
          </span>
          {!group ? (
            <>
              <b>No classes yet</b>
              {accessible(school.user, 'classes') && (
                <button className="text-btn" onClick={() => navigate('classes')}>
                  Manage classes
                </button>
              )}
            </>
          ) : !exams.length ? (
            <>
              <b>No exams for {group.name} in this session</b>
              <span>Schedule exams and enter marks to generate report cards.</span>
              {accessible(school.user, 'exams') && (
                <button className="text-btn" onClick={() => navigate('exams')}>
                  Open exams
                </button>
              )}
            </>
          ) : !students.length ? (
            <>
              <b>No students in this class</b>
              {accessible(school.user, 'students') && (
                <button className="text-btn" onClick={() => navigate('students')}>
                  Manage students
                </button>
              )}
            </>
          ) : !gradedIds.size ? (
            <>
              <b>No marks recorded yet</b>
              <span>Choose a student to preview a pending report.</span>
              {accessible(school.user, 'exams') && (
                <button className="text-btn" onClick={() => navigate('exams')}>
                  Open exams
                </button>
              )}
            </>
          ) : (
            <>
              <b>
                {gradedIds.size} of {students.length} students have marks
              </b>
              <span>Choose a student or generate report cards for everyone with recorded marks.</span>
            </>
          )}
        </div>
      )}
      {editing && <GradingScale {...props} bands={bands} close={() => setEditing(false)} />}
    </section>
  )
}
