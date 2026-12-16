import { FileLink, useUpload, type WorkFile } from './work-files'
import { useState } from 'react'
import { CircleAlert, ClipboardCheck, Clock3, MessageSquareText, Plus, Search } from 'lucide-react'
import { displayDate } from './billing'
import { MarksForm, type Exam } from './exams'
import { SubmitForm } from './forms'
import { compare, firstLetter, type Actions, type School } from './model'
import { Empty, Modal } from './ui'
import './assessment.css'

type Release = {
  examId: string
  revision: number
  status: 'draft' | 'submitted' | 'approved' | 'published'
  note: string
  updatedBy: string
  updatedAt: string
  publishedAt: string | null
  transferIds?: string[]
  results: { studentId: string; marks: number | null }[]
}
type Detail = {
  studentName: string
  studentId: string
  examId: string
  examName: string
  subjectName: string
  sessionName: string
  date: string
  time: string
  totalMarks: number
}
type Result = Detail & { marks: number }
type Support = Detail & { minutes: number; instructions: string; revision: number }
type Review = Detail & {
  evidence?: WorkFile
  id: number
  revision: number
  kind: 'review' | 'appeal' | 'recheck'
  originalMarks: number
  currentMarks: number | null
  finalMarks: number | null
  requesterName: string
  requestedAt: string
  reason: string
  reply: string | null
  repliedBy: string | null
  repliedAt: string | null
  decision: 'confirmed' | 'declined' | 'corrected' | null
  resolvedBy: string | null
  resolvedAt: string | null
  response: string | null
}
export interface AssessmentState {
  assessment?: { releases?: Release[]; requests: Review[]; results?: Result[]; accommodations: Support[] }
}

const kinds = { review: 'Parent review', appeal: 'Result appeal', recheck: 'Recheck' }
const steps = {
  enable: [
    'Require approval',
    'All future marks for this exam must be approved before publication. Existing scores stay visible.',
    'Approval enabled',
  ],
  submit: [
    'Submit for approval',
    'Send these changes to the examination controller. Edits will be locked during review.',
    'Marks submitted',
  ],
  approve: [
    'Approve marks',
    'Confirm the proposed marks. Students and families will see them after publication.',
    'Marks approved',
  ],
  return: ['Return for changes', 'Unlock the draft and explain what needs attention.', 'Draft returned'],
  publish: [
    'Publish marks',
    'Update reports for the students listed below. A dash in the new column removes a published mark.',
    'Marks published',
  ],
  discard: [
    'Discard draft',
    'Remove all pending changes for this exam. Published scores will stay as they are.',
    'Draft discarded',
  ],
  excludeTransfers: [
    'Review transfers',
    'These students left the class before their first marks were published. Remove only the proposed marks below, or cancel to keep them while you check enrollment. All other proposals stay in the draft for resubmission. Published marks stay unchanged.',
    'Transferred students removed from the draft. Review and resubmit the remaining marks.',
  ],
}
type ReleaseAction = keyof typeof steps
type Dialog =
  | { type: 'marks'; exam: Exam }
  | { type: 'release'; exam: Exam; action: ReleaseAction; release?: Release }
  | { type: 'request'; result: Result; kind: Review['kind'] }
  | { type: 'respond'; request: Review }
  | { type: 'support'; item?: Support; remove?: boolean }

const roster = (school: School) => school.teaching?.students ?? school.students
const examsFor = (school: School) => school.teaching?.exams ?? school.exams ?? []
const examLabel = (school: School, exam: Exam) =>
  [
    school.classes.find((group) => group.id === exam.classId)?.name,
    school.subjects.find((subject) => subject.id === exam.subjectId)?.name,
    displayDate(exam.date),
    school.academicSessions?.find((s) => s.id === exam.sessionId)?.name,
  ]
    .filter(Boolean)
    .join(' · ')
const stamp = (date: string) =>
  new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function Title({ row }: { row: Detail }) {
  return (
    <div>
      <b>
        {row.examName} · {row.subjectName}
      </b>
      <small>
        {row.studentName} · {row.studentId} · {displayDate(row.date)} · {row.sessionName}
      </small>
    </div>
  )
}

function Changes({ school, exam, release }: { school: School; exam: Exam; release: Release }) {
  const students = new Map(roster(school).map((student) => [student.id, student]))
  const marks = new Map(exam.results.map((row) => [row.studentId, row.marks]))
  return (
    <div className="as-changes">
      <div>
        <small>Student</small>
        <small>Published</small>
        <small>New</small>
      </div>
      {release.results.map((row) => {
        const student = students.get(row.studentId)
        return (
          <div key={row.studentId}>
            <span>
              {student?.name}
              <small>
                {row.studentId}
                {student?.classId !== exam.classId ? ' · Former student' : ''}
              </small>
            </span>
            <span>{marks.get(row.studentId) ?? '—'}</span>
            <strong>{row.marks ?? '—'}</strong>
          </div>
        )
      })}
    </div>
  )
}

function AssessmentDialog({
  school,
  write,
  dialog,
  close,
  openRequests,
  refresh,
}: Pick<Actions, 'school' | 'write'> & {
  refresh?: () => Promise<void>
  dialog: Dialog
  close: () => void
  openRequests: () => void
}) {
  const evidence = useUpload(undefined, false, 'Evidence')
  const [selected, setSelected] = useState('')
  const [decision, decide] = useState('confirmed')
  const [stale, setStale] = useState(false)
  async function save(data: object, message: string) {
    await write('assessment', data, 'POST', message)
    close()
  }
  if (dialog.type === 'marks')
    return <MarksForm draftOnly school={school} write={write} close={close} exam={dialog.exam} />
  if (dialog.type === 'release') {
    const { exam, release, action } = dialog
    const [title, hint, notice] = steps[action]
    const exclude = action === 'excludeTransfers'
    const rows =
      release && exclude
        ? {
            ...release,
            results: release.results.filter((row) => release.transferIds?.includes(row.studentId)),
          }
        : release
    return (
      <Modal title={title} close={close}>
        <SubmitForm
          close={close}
          submit={exclude ? 'Remove from draft' : title}
          danger={action === 'discard' || exclude}
          disabled={stale}
          onSave={async (data) => {
            try {
              await save(
                {
                  examId: exam.id,
                  action,
                  revision: release?.revision ?? 0,
                  ...(exclude && { studentIds: release?.transferIds }),
                  ...(action === 'return' && { note: data.get('note') }),
                },
                notice,
              )
            } catch (error) {
              if (
                (error as { status?: number }).status === 409 &&
                refresh &&
                (exclude || action === 'approve' || action === 'publish')
              ) {
                await refresh()
                setStale(true)
              }
              throw error
            }
          }}
        >
          <div>
            <b>
              {exam.name} · {exam.totalMarks} marks
            </b>
            <small>{examLabel(school, exam)}</small>
          </div>
          <p>{hint}</p>
          {action === 'discard' && !release?.publishedAt && (
            <p>This also turns off the approval requirement.</p>
          )}
          {!!rows?.results.length && <Changes school={school} exam={exam} release={rows} />}
          {stale && <small>Close this window to review the latest class records.</small>}
          {action === 'return' && (
            <label>
              Reason for return
              <textarea required name="note" maxLength={1000} />
            </label>
          )}
        </SubmitForm>
      </Modal>
    )
  }
  if (dialog.type === 'request') {
    const { result, kind } = dialog
    return (
      <Modal title={kinds[kind]} close={close}>
        <SubmitForm
          close={close}
          submit="Send request"
          disabled={!!evidence.fileError}
          onSave={async (data) => {
            await save(
              {
                action: 'request',
                examId: result.examId,
                studentId: result.studentId,
                previous: result.marks,
                kind,
                reason: data.get('reason'),
                evidence: (await evidence.encodeFiles())[0],
              },
              'Request sent',
            )
            openRequests()
          }}
        >
          <Title row={result} />
          <p>
            Published mark · {result.marks} / {result.totalMarks}
          </p>
          <label>
            What should we review?
            <textarea
              name="reason"
              required
              maxLength={1000}
              data-focus
              placeholder={
                kind === 'recheck'
                  ? 'Which answer or total should we check?'
                  : 'Explain what you would like the school to review.'
              }
            />
          </label>
          <div>
            <b>Supporting evidence</b> (optional)
          </div>
          {evidence.field}
          <small>
            Only you, the assigned subject teacher and the examination office can view your request and
            evidence.
          </small>
        </SubmitForm>
      </Modal>
    )
  }
  if (dialog.type === 'respond') {
    const { request } = dialog
    const controller = school.user.role === 'admin'
    return (
      <Modal title={controller ? 'Resolve request' : 'Teacher response'} close={close}>
        <SubmitForm
          close={close}
          submit={
            controller ? (decision === 'corrected' ? 'Publish correction' : 'Save decision') : 'Send response'
          }
          onSave={(data) =>
            save(
              {
                examId: request.examId,
                requestId: request.id,
                revision: request.revision,
                ...(controller
                  ? {
                      action: 'resolve',
                      decision,
                      response: data.get('message'),
                      previous: request.currentMarks,
                      ...(decision === 'corrected' && { marks: Number(data.get('marks')) }),
                    }
                  : { action: 'reply', reply: data.get('message') }),
              },
              controller ? 'Decision recorded' : 'Response sent',
            )
          }
        >
          <Title row={request} />
          <p>{request.reason}</p>
          {request.evidence && <FileLink file={request.evidence} />}
          {request.reply && (
            <p>
              {request.repliedBy} · {request.reply}
            </p>
          )}
          <small>
            Original mark · {request.originalMarks} / {request.totalMarks} · Current mark ·{' '}
            {request.currentMarks ?? '—'}
          </small>
          {controller && (
            <label>
              Decision
              <select value={decision} onChange={(e) => decide(e.target.value)}>
                <option value="confirmed" disabled={request.currentMarks === null}>
                  Confirm current mark
                </option>
                <option value="corrected" disabled={request.currentMarks === null}>
                  Correct published mark
                </option>
                <option value="declined">Decline request</option>
              </select>
            </label>
          )}
          {controller && decision === 'corrected' && (
            <label>
              Corrected mark
              <input name="marks" required type="number" min="0" max={request.totalMarks} step="0.01" />
              <small>Saving this decision immediately changes the published mark and report.</small>
            </label>
          )}
          <label>
            {controller ? 'Decision explanation' : 'Findings for the requester and controller'}
            <textarea name="message" required maxLength={1000} />
          </label>
          <small>
            {controller
              ? 'The requester will see this decision.'
              : 'The examination office makes the final decision.'}
          </small>
        </SubmitForm>
      </Modal>
    )
  }
  const { item, remove } = dialog
  const examId = item?.examId ?? selected
  const exams = examsFor(school)
  const exam = exams.find((entry) => entry.id === examId)
  const students = roster(school)
    .filter(
      (s) =>
        s.classId === exam?.classId &&
        !school.assessment?.accommodations.some((a) => a.examId === examId && a.studentId === s.id),
    )
    .sort(compare)
  return (
    <Modal
      title={remove ? 'Remove accommodation' : item ? 'Edit accommodation' : 'Add accommodation'}
      close={close}
    >
      <SubmitForm
        close={close}
        submit={remove ? 'Remove accommodation' : 'Save accommodation'}
        danger={remove}
        onSave={(data) =>
          save(
            {
              action: remove ? 'remove' : 'accommodate',
              examId,
              revision: item?.revision ?? 0,
              studentId: item?.studentId ?? data.get('studentId'),
              ...(!remove && {
                minutes: Number(data.get('minutes')),
                instructions: data.get('instructions'),
              }),
            },
            remove ? 'Accommodation removed' : 'Accommodation saved',
          )
        }
      >
        {item ? (
          <Title row={item} />
        ) : (
          <>
            <label>
              Exam
              <select required value={selected} onChange={(e) => setSelected(e.target.value)}>
                <option value="">Choose an exam</option>
                {exams.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} · {examLabel(school, e)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Student
              <select required key={examId} name="studentId">
                <option value="">
                  {examId && !students.length ? 'No remaining students' : 'Choose a student'}
                </option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.id}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {remove ? (
          <p>Remove this student’s extra time and instructions for this exam?</p>
        ) : (
          <>
            <label>
              Extra minutes
              <input
                name="minutes"
                type="number"
                min="0"
                max="480"
                step="1"
                required
                defaultValue={item?.minutes ?? 0}
              />
            </label>
            <label>
              Instructions
              <input
                name="instructions"
                defaultValue={item?.instructions}
                maxLength={500}
                placeholder="e.g. Quiet room, large print paper"
              />
            </label>
            <small>
              Visible to the student, linked parents, subject teachers and examination office. Leave out
              medical details.
            </small>
          </>
        )}
      </SubmitForm>
    </Modal>
  )
}

export function Assessment({ school, write, refresh }: Actions & { refresh?: () => Promise<void> }) {
  const [tab, setTab] = useState<'marks' | 'requests' | 'support'>('marks')
  const [query, search] = useState('')
  const [dialog, show] = useState<Dialog>()
  const [filter, choose] = useState('')
  const data = school.assessment
  if (!data) return null
  const controller = school.user.role === 'admin'
  const staff = controller || school.user.role === 'teacher'
  const student = school.user.role === 'student'
  const matched = (...fields: string[]) => fields.join(' ').toLowerCase().includes(query.toLowerCase().trim())
  const matchRow = (row: Detail) =>
    matched(row.studentName, row.studentId, row.examName, row.subjectName, row.sessionName)
  const releases = new Map(data.releases?.map((row) => [row.examId, row]))
  const names = new Map(roster(school).map((student) => [student.id, student.name]))
  const exams = examsFor(school).filter(
    (e) =>
      matched(e.name, examLabel(school, e)) &&
      (!filter || (releases.get(e.id)?.status ?? 'direct') === filter),
  )
  const results = data.results?.filter(matchRow) ?? []
  const requests = data.requests.filter(matchRow)
  const support = data.accommodations.filter(matchRow)
  const pending = data.requests.filter((item) => !item.decision)
  const tabs = [
    ['marks', staff ? 'Mark approval' : 'Published marks', ClipboardCheck],
    ['requests', 'Requests' + (pending.length ? ' · ' + pending.length : ''), MessageSquareText],
    ['support', 'Accommodations', Clock3],
  ] as const
  function switchTab(next: typeof tab) {
    setTab(next)
    search('')
    choose('')
  }
  return (
    <div className="assessment">
      <div className="page-head">
        <div>
          <h1>Exam review</h1>
          <p className="date">
            {staff
              ? 'Review mark changes, respond to requests and arrange exam support.'
              : 'Check published marks, track reviews and see exam arrangements.'}
          </p>
        </div>
        {tab === 'support' && staff && (
          <button
            className="primary"
            disabled={!examsFor(school).length}
            onClick={() => show({ type: 'support' })}
          >
            <Plus size={17} />
            Add accommodation
          </button>
        )}
      </div>
      <div className="as-tabs">
        {tabs.map(([key, label, Icon]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => switchTab(key)}>
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>
      <section className="panel">
        <div className="as-tools">
          <label className="filter-search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search exam review"
              placeholder={
                staff && tab === 'marks' ? 'Search exams or classes…' : 'Search exams or students…'
              }
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {staff && tab === 'marks' && (
            <select aria-label="Approval status" value={filter} onChange={(e) => choose(e.target.value)}>
              <option value="">All statuses</option>
              <option value="direct">Direct entry</option>
              {['draft', 'submitted', 'approved', 'published'].map((value) => (
                <option value={value} key={value}>
                  {firstLetter(value)}
                </option>
              ))}
            </select>
          )}
        </div>
        {tab === 'marks' &&
          (staff ? (
            <>
              {!exams.length && (
                <Empty
                  title={query || filter ? 'No matching exams' : 'No exams available'}
                  hint="Scheduled exams for your subjects will appear here."
                />
              )}
              {exams.map((exam) => {
                const release = releases.get(exam.id)
                const status = release?.status
                const locked = status === 'approved' || status === 'submitted'
                const count = release?.results.length ?? 0
                const moved = release?.transferIds ?? []
                const action = (action: ReleaseAction, primary = false) => (
                  <button
                    className={primary ? 'primary' : 'secondary'}
                    onClick={() => show({ type: 'release', action, exam, release })}
                  >
                    {steps[action][0]}
                  </button>
                )
                return (
                  <article className="as-row" key={exam.id}>
                    <div className="as-info">
                      <span
                        className={
                          'as-status tone ' +
                          (status === 'submitted'
                            ? 'yellow'
                            : status === 'approved'
                              ? 'blue'
                              : status === 'published'
                                ? 'mint'
                                : 'lilac')
                        }
                      >
                        {status ? firstLetter(status) : 'Direct entry'}
                      </span>
                      <h2>{exam.name}</h2>
                      <small>{examLabel(school, exam)}</small>
                      <small>
                        {exam.totalMarks} total marks · {exam.results.length} published
                        {release && ' · Updated by ' + release.updatedBy + ' · ' + stamp(release.updatedAt)}
                      </small>
                      {release?.note && <p>Returned for changes · {release.note}</p>}
                      {moved.length > 0 && (
                        <div className="as-transfer-notice">
                          <strong>
                            <CircleAlert size={16} /> Enrollment changed
                          </strong>
                          <p>
                            {moved.map((id) => (names.get(id) || 'Student') + ' (' + id + ')').join(', ')}{' '}
                            left this class. Review these proposed marks before approving or publishing.
                          </p>
                        </div>
                      )}
                      {release && count > 0 && (
                        <details>
                          <summary>
                            {count} proposed {count === 1 ? 'change' : 'changes'}
                          </summary>
                          <Changes school={school} exam={exam} release={release} />
                        </details>
                      )}
                    </div>
                    <div className="as-actions">
                      {controller && moved.length > 0 && action('excludeTransfers', true)}
                      {!release && controller && action('enable')}
                      {!locked && (
                        <button className="secondary" onClick={() => show({ type: 'marks', exam })}>
                          {count ? 'Edit draft' : 'Draft marks'}
                        </button>
                      )}
                      {status === 'draft' && controller && action('discard')}
                      {status === 'draft' && count > 0 && !moved.length && action('submit', true)}
                      {locked && controller && action('return')}
                      {status === 'submitted' && controller && !moved.length && action('approve', true)}
                      {status === 'approved' && controller && !moved.length && action('publish', true)}
                    </div>
                  </article>
                )
              })}
            </>
          ) : (
            <>
              {!results.length && (
                <Empty
                  title={query ? 'No matching marks' : 'No published marks yet'}
                  hint="You can request a review once a mark is published."
                />
              )}
              {results.map((result) => (
                <article className="as-row" key={result.examId + result.studentId}>
                  <div className="as-info">
                    <Title row={result} />
                    <h2>
                      {result.marks} / {result.totalMarks}
                    </h2>
                  </div>
                  <div className="as-actions">
                    {(student ? (['recheck', 'appeal'] as const) : (['review'] as const)).map((kind) => {
                      const open = pending.some(
                        (item) =>
                          item.kind === kind &&
                          item.examId === result.examId &&
                          item.studentId === result.studentId,
                      )
                      return (
                        <button
                          key={kind}
                          className="secondary"
                          onClick={() =>
                            open ? switchTab('requests') : show({ type: 'request', result, kind })
                          }
                        >
                          {open
                            ? kinds[kind] + ' pending'
                            : kind === 'appeal'
                              ? 'Appeal result'
                              : kind === 'recheck'
                                ? 'Request recheck'
                                : 'Request review'}
                        </button>
                      )
                    })}
                  </div>
                </article>
              ))}
            </>
          ))}
        {tab === 'requests' && (
          <>
            {!requests.length && (
              <Empty
                title={query ? 'No matching requests' : 'No review requests'}
                hint={
                  staff
                    ? 'Student and family requests will appear here.'
                    : 'Choose a published mark to request a review.'
                }
              />
            )}
            {requests.map((row) => (
              <article className="as-row" key={row.id}>
                <div className="as-info">
                  <span
                    className={'as-status tone ' + (row.decision ? 'mint' : row.reply ? 'blue' : 'yellow')}
                  >
                    {kinds[row.kind]} ·{' '}
                    {row.decision ? firstLetter(row.decision) : row.reply ? 'Teacher reviewed' : 'Open'}
                  </span>
                  <Title row={row} />
                  <small>
                    Original mark · {row.originalMarks} / {row.totalMarks}
                    {row.originalMarks !== row.currentMarks &&
                      ' · Current mark · ' + (row.currentMarks ?? '—')}
                  </small>
                  <p>{row.reason}</p>
                  {row.evidence && <FileLink file={row.evidence} />}
                  <small>
                    {row.requesterName} · {stamp(row.requestedAt)}
                  </small>
                  {row.reply && (
                    <>
                      <p>Teacher response · {row.reply}</p>
                      <small>
                        {row.repliedBy} · {stamp(row.repliedAt!)}
                      </small>
                    </>
                  )}
                  {row.decision && (
                    <>
                      <p>Decision · {row.response}</p>
                      <small>
                        {row.resolvedBy} · {stamp(row.resolvedAt!)} · Final mark · {row.finalMarks ?? '—'}
                      </small>
                    </>
                  )}
                </div>
                {!row.decision && staff && (controller || !row.reply) && (
                  <button className="secondary" onClick={() => show({ type: 'respond', request: row })}>
                    {controller ? 'Resolve request' : 'Respond'}
                  </button>
                )}
              </article>
            ))}
          </>
        )}
        {tab === 'support' && (
          <>
            {!support.length && (
              <Empty
                title={query ? 'No matching accommodations' : 'No exam accommodations'}
                hint="Individual extra time and instructions will appear here."
              />
            )}
            {support.map((item) => (
              <article className="as-row" key={item.examId + item.studentId}>
                <div className="as-info">
                  <Title row={item} />
                  <small>Starts at {item.time}</small>
                  {item.minutes > 0 && <h2>{item.minutes} extra minutes</h2>}
                  {item.instructions && <p>{item.instructions}</p>}
                </div>
                {staff && (
                  <div className="as-actions">
                    <button className="secondary" onClick={() => show({ type: 'support', item })}>
                      Edit
                    </button>
                    <button
                      className="secondary"
                      onClick={() => show({ type: 'support', item, remove: true })}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </article>
            ))}
          </>
        )}
      </section>
      {dialog && (
        <AssessmentDialog
          dialog={dialog}
          close={() => show(undefined)}
          school={school}
          write={write}
          refresh={refresh}
          openRequests={() => switchTab('requests')}
        />
      )}
    </div>
  )
}
