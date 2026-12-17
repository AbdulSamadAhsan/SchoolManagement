import { useBranding } from './school-brand'
import { lazy, Suspense, useState } from 'react'
import { ChevronRight, Link2, Pencil, Plus, Search, UserRoundPlus } from 'lucide-react'
import {
  schoolYear,
  managementPages,
  adminGroups,
  officeLabel,
  officePages,
  isOfficePage,
  isManagementPage,
  isPortalPage,
  type OfficePage,
  portalPages,
  type PortalPage,
  type ManagementPage,
  accessible,
  assignmentLabels,
  classesOf,
  classMembers,
  collections,
  firstLetter,
  labelFor,
  matches,
  teacherSubjects,
  subjectTeachers,
  types,
  type Actions,
  type Collection,
  type Entity,
  type Item,
  type Overlay,
} from './model'
import { Empty, EntryIcon, Modal } from './ui'
import { TransportDialog, StudentTransport } from './transport-dialogs'
import { AccountDialog } from './forms'
import { DirectoryDialog } from './directory-review'

const AddTransporter = lazy(() => import('./transporters').then((m) => ({ default: m.AddTransporter })))

function Details({ school, open, item, kind }: Actions & Entity) {
  const isAdmin = school.user.role === 'admin'
  const [query, setQuery] = useState('')
  const groups: Partial<Record<Collection, Item[]>> = {}
  if ('room' in item) {
    const { subjects, students } = classMembers(school, item)
    groups.subjects = subjects
    if (isAdmin) groups.students = students
  } else if ('studentIds' in item) {
    groups.students = school.students.filter((s) => item.studentIds.includes(s.id))
  } else if ('subjectIds' in item) {
    groups.subjects = teacherSubjects(school, item)
  } else {
    const classes = classesOf(school, item)
    groups.classes = classes
    if (isAdmin && kind === 'subjects') groups.teachers = subjectTeachers(school, item.id)
    if ('classId' in item) {
      if (classes[0]) {
        const members = classMembers(school, classes[0])
        groups.subjects = members.subjects
      }
      if (isAdmin) groups.parents = school.parents.filter((p) => p.studentIds.includes(item.id))
    }
  }
  return (
    <Modal wide title={firstLetter(types[kind].label) + ' details'} close={() => open(null)}>
      <div className="form-body details">
        <div className="identity">
          <EntryIcon kind={kind} item={item} size={50} />
          <div>
            <h2>{item.name}</h2>
            <small>
              {item.id}
              {'room' in item && item.room && ' · Room ' + item.room}
              {'code' in item && item.code && ' · ' + item.code}
            </small>
            {'email' in item && item.email && <small>{item.email}</small>}
          </div>
        </div>
        {isAdmin && kind === 'students' && (
          <StudentTransport school={school} open={open} studentId={item.id} />
        )}
        {(Object.keys(groups) as Collection[]).map((group) => {
          const items = groups[group]!
          const canAdd = isAdmin && kind === 'classes' && group === 'students'
          const filtered = group === 'students' ? items.filter((i) => matches(i, query)) : items
          return (
            <div key={group} className="detail-group">
              <h3>
                {labelFor(school.user, group)} <span className="muted">({items.length})</span>
                {isAdmin && kind === 'subjects' && group === 'teachers' && (
                  <button
                    className="text-btn"
                    onClick={() => open({ type: 'assign', item, kind, target: 'teachers' })}
                  >
                    <UserRoundPlus /> Assign teachers
                  </button>
                )}
                {canAdd && (
                  <button
                    className="text-btn"
                    onClick={() => open({ type: 'editor', kind: 'students', classId: item.id })}
                  >
                    <Plus /> Add student
                  </button>
                )}
              </h3>
              {group === 'students' && items.length > 8 && (
                <input
                  type="search"
                  placeholder="Find a student…"
                  aria-label="Find a student"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              <div className="link-group">
                {filtered.length ? (
                  filtered.map((link) => (
                    <button key={link.id} onClick={() => open({ type: 'details', item: link, kind: group })}>
                      <EntryIcon item={link} kind={group} size={28} />
                      {link.name}
                    </button>
                  ))
                ) : (
                  <span className="muted">{items.length ? 'No results' : 'None assigned'}</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {isAdmin && (
        <div className="modal-actions">
          <button className="secondary" onClick={() => open({ type: 'editor', item, kind })}>
            <Pencil />
            Edit {types[kind].label}
          </button>
          <button className="primary" onClick={() => open({ type: 'assign', item, kind })}>
            {kind === 'classes' || kind === 'subjects' || kind === 'teachers' ? <Link2 /> : <UserRoundPlus />}
            {assignmentLabels[kind]}
          </button>
        </div>
      )}
    </Modal>
  )
}

function SearchDialog({ school, open, navigate }: Actions) {
  const [query, setQuery] = useState('')
  let count = 0
  const sections = collections
    .filter((kind) => accessible(school.user, kind))
    .map((kind) => {
      const hits = school[kind].filter((i) => matches(i, query))
      count += hits.length
      return { kind, hits: hits.slice(0, query ? 12 : 2) }
    })
  const first = sections.find((s) => s.hits.length)
  const management =
    (school.user.role === 'admin' || school.user.role === 'transporter') && query.trim()
      ? (Object.keys(managementPages) as ManagementPage[]).filter((key) => {
          const keywords = {
            analytics: 'school trends performance advanced reports attendance data summary charts',
            academics: 'academic sessions years terms',
            transport: 'transport routes vehicles buses bus stop rider driver',
            timetable: 'class timetable periods schedules',
            exams: 'exam management results marks grades',
            attendance: 'attendance absence register',
            fees: 'fee management payments printable fee receipts balances edit status paid unpaid partial overdue discounts scholarships fines',
            finance:
              'income and expense management transactions ledger balance finance accounting spending revenue cash flow',
            calendar: 'school calendar holidays events vacation',
            reports: 'report cards grading system grade scales marks results',
            idcards: 'id cards student teacher identification print',
            library: 'library management books loans borrowing issue returns',
            inventory: 'inventory management supplies stock items',
            staffattendance: 'teacher attendance staff register support staff attendance employee attendance',
            payroll: 'payroll salaries payslips salary allowances deductions support staff payroll',
            salaries: 'salary payment pay staff employees teachers salaries payroll wages cash bank cheque payslips',
          }
          const term = query.toLowerCase().trim()
          return (
            accessible(school.user, key) &&
            (managementPages[key].title.toLowerCase().includes(term) || keywords[key].includes(term))
          )
        })
      : []
  const extras = query.trim()
    ? (Object.keys(portalPages) as PortalPage[]).filter((key) => {
        const terms = {
          leave: 'apply leave requests approval absence',
          messages: 'parent teacher conversations chat messages',
          marks: 'exam grades scores marks',
          materials: 'study materials download upload files',
          homework:
            'homework and assignments submit upload work comparison plagiarism detection rubrics grading',
          myattendance: 'attendance history',
          register: 'mark student attendance register',
          schedule: 'class timetable schedule',
          myfees: 'fee receipts payments balance',
          results: 'exam results grades report cards',
          mytransport: 'transport route bus vehicle driver stop',
        }
        return (
          accessible(school.user, key) &&
          (portalPages[key].title.toLowerCase() + ' ' + terms[key]).includes(query.toLowerCase().trim())
        )
      })
    : []
  const office = query.trim()
    ? (Object.keys(officePages) as OfficePage[]).filter(
        (key) =>
          accessible(school.user, key) &&
          (officeLabel(key, school.user).toLowerCase() + ' ' + officePages[key].keywords).includes(
            query.toLowerCase().trim(),
          ),
      )
    : []
  const modules = [...management, ...extras, ...office]
  return (
    <Modal title="Search school" close={() => open(null)}>
      <div className="search-body">
        <label className="filter-search">
          <Search size={18} />
          <input
            data-focus
            type="search"
            aria-label="Search school"
            placeholder="Search tools, names, rooms or IDs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && modules.length) navigate(modules[0])
              else if (e.key === 'Enter' && first)
                open({ type: 'details', kind: first.kind, item: first.hits[0] })
            }}
          />
        </label>
        <div className="results" key={query}>
          {modules.length > 0 && (
            <section>
              <h3>School tools</h3>
              {modules.map((key) => {
                const { icon: Icon, title } = { ...managementPages, ...portalPages, ...officePages }[key]
                return (
                  <button className="class-link" key={key} onClick={() => navigate(key)}>
                    <span className="entry-icon tone mint">
                      <Icon size={18} />
                    </span>
                    {isOfficePage(key) ? officeLabel(key, school.user) : title}
                    <ChevronRight size={16} />
                  </button>
                )
              })}
            </section>
          )}
          {sections.map(({ kind, hits }) =>
            hits.length ? (
              <section key={kind}>
                <h3>{labelFor(school.user, kind)}</h3>
                {hits.map((item) => (
                  <button
                    className="class-link"
                    key={item.id}
                    onClick={() => open({ type: 'details', kind, item })}
                  >
                    <EntryIcon kind={kind} item={item} size={32} />
                    {item.name} <small>{item.id}</small>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </section>
            ) : null,
          )}
          {!count && !modules.length && <Empty title="No results found" hint="Try a different name or ID." />}
        </div>
      </div>
    </Modal>
  )
}

function Information({ school, open, navigate, about }: { about: boolean } & Actions) {
  const { name: schoolName, logo, tagline } = useBranding()
  return (
    <Modal title={about ? 'School information' : 'Help center'} close={() => open(null)}>
      <div className="form-body info">
        {about ? (
          <>
            <img
              src={logo || '/campus.svg'}
              style={logo ? { width: 80, margin: 'auto' } : undefined}
              alt=""
            />
            <h2>{schoolName}</h2>
            {tagline && <p>{tagline}</p>}
            <p>Academic session {schoolYear(school)}</p>
            {accessible(school.user, 'branding') && (
              <button className="text-btn" onClick={() => navigate('branding')}>
                Edit school branding
              </button>
            )}
            {school.demo && (
              <p className="hint">
                This school uses shared sample records. Sign in with your own account and use fictional
                details only.
              </p>
            )}
          </>
        ) : (
          <>
            {school.user.role === 'transporter' ? (
              <>
                <div>
                  <h3>Where are my riders?</h3>
                  <p>
                    Open My routes and choose a route to see your vehicle, stops and riders. Contact the
                    school office if a route or rider is missing.
                  </p>
                </div>
                <div>
                  <h3>How do I share a trip?</h3>
                  <p>
                    While parked, select GPS &amp; stop alerts, start sharing and allow location access. Keep
                    the page open and stop sharing at the end of the trip. Confirm pickups and drop-offs only
                    when stopped.
                  </p>
                </div>
                <div>
                  <h3>How do I report a delay?</h3>
                  <p>
                    Choose New report in Transport reports and check back for the school’s response. For
                    emergencies, contact emergency services directly.
                  </p>
                </div>
              </>
            ) : school.user.role === 'admin' ? (
              <>
                <div>
                  <h3>How do I set up a class?</h3>
                  <p>
                    Choose Quick add, then Add class. Give it a name. You can add a room and select subjects
                    now or later.
                  </p>
                </div>
                <div>
                  <h3>How do I link classes and subjects?</h3>
                  <p>
                    Open a class and choose Assign subjects, or open a subject and choose Assign classes.
                    Select or clear any number of links and save. Both records update together.
                  </p>
                </div>
                <div>
                  <h3>How do I assign a subject to a teacher?</h3>
                  <p>
                    Open Teachers, select a teacher and choose Assign subjects. Check the subjects they teach
                    and save. You can also open a subject and choose Assign teachers.
                  </p>
                </div>
                <div>
                  <h3>How do I enroll a student?</h3>
                  <p>
                    In Admissions, review an application and enroll the student. You can also choose Assign
                    class on a student record. Use Promotions to advance a group of students.
                  </p>
                </div>
                <div>
                  <h3>How do academic sessions work?</h3>
                  <p>
                    Open Academic sessions to set the default year. Use the session selector to review
                    attendance, payroll, fees, income, expenses, timetables, exams, report cards or events for
                    another year. Classes, people, transport, library and inventory are shared across years.
                  </p>
                </div>
                <div>
                  <h3>How do I schedule a class?</h3>
                  <p>
                    Link subjects to the class first. In Timetable, select the class and add a period. In
                    Exams, schedule an exam and enter marks for its students.
                  </p>
                </div>
                <div>
                  <h3>How do I record attendance?</h3>
                  <p>
                    Open Attendance and choose a class for students, or open Teacher attendance for staff.
                    Support hires appear under Support staff. Choose the date, mark the register and save. Use
                    History to review an earlier date.
                  </p>
                </div>
                <div>
                  <h3>How do I prepare payroll?</h3>
                  <p>
                    In Payroll, choose a month and create a payslip. Review the attendance counts and enter
                    salary, allowances and deductions. After paying an employee, open Finance → Salary payments,
                    choose Record payment and enter the payment details. This locks the payslip and adds the
                    net amount to expenses. Use Payroll transfers to schedule a transfer instead.
                  </p>
                </div>
                <div>
                  <h3>How do I generate report cards?</h3>
                  <p>
                    Save marks in Exams. Open Report cards, choose a class and review the Grading scale. Print
                    a student’s report or the class batch. Pending marks are excluded from the grade.
                  </p>
                </div>
                <div>
                  <h3>How do I manage fees for a school year?</h3>
                  <p>
                    Open Academic sessions and choose Manage fees beside the year you need. Add a charge, then
                    record payments against it. A late payment stays with the original year's fee. Each year
                    has its own totals, balances and payment history.
                  </p>
                </div>
                <div>
                  <h3>How do I change a fee status?</h3>
                  <p>
                    Click the fee's status and choose Paid, Partial or Unpaid. For Partial, enter the total
                    received so far. Check the new balance and confirm any receipts to void before saving.
                    Overdue appears automatically when a balance remains after the due date.
                  </p>
                </div>
                <div>
                  <h3>How do I adjust fees and print receipts?</h3>
                  <p>
                    Choose Adjust fee from the fee menu to apply a discount, scholarship or fine. Enter the
                    amount, date and reason. Choose View details and select Print receipt beside a payment to
                    print it or save a PDF.
                  </p>
                </div>
                <div>
                  <h3>How do I track income and expenses?</h3>
                  <p>
                    Open Income &amp; expenses and choose the academic session. Fee receipts and paid payslips
                    appear automatically. Add other income or expenses with a date, amount and category. Use
                    the entry menu to edit a manual entry or void it while keeping its history. Export CSV
                    downloads the transactions that match your filters.
                  </p>
                </div>
                <div>
                  <h3>How do I print ID cards?</h3>
                  <p>
                    Open ID cards, select students or teachers and review the preview. Use A4 paper and print
                    at actual size to keep the card dimensions.
                  </p>
                </div>
                <div>
                  <h3>Where do I manage books and supplies?</h3>
                  <p>
                    In Library, add books and issue copies to students or teachers. Record each return to make
                    a copy available again. In Inventory, add supplies and record stock in or out.
                  </p>
                </div>
                <div>
                  <h3>How do I add holidays and events?</h3>
                  <p>
                    Open School calendar and select the year. Add a holiday or event with its start and end
                    dates. Use the agenda to review upcoming dates.
                  </p>
                </div>
                <div>
                  <h3>How do I set up transport?</h3>
                  <p>
                    In Transport, add a vehicle with a seat capacity. Create a route, select its vehicle and
                    add pickup stops. Under Riders, select Assign student and choose a route and stop. To move
                    a rider, edit their assignment. Open Transporters to create a sign-in and assign routes.
                    Review delays and vehicle issues in Transport reports.
                  </p>
                </div>
                <div>
                  <h3>How do I review leave?</h3>
                  <p>
                    Open Leave requests and filter by student or teacher. Review the dates and reason, then
                    approve or decline. Your response is visible to the applicant. Update attendance or
                    payroll separately.
                  </p>
                </div>
                <div>
                  <h3>How do I give someone access?</h3>
                  <p>
                    Set a unique email address and a password that meets school policy when adding or editing
                    a person. For a parent, link the students they should see.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <h3>Where can I find classes and subjects?</h3>
                  <p>
                    Open Classes to see the subjects offered in each class. Open Subjects to see the classes
                    linked to a subject.
                  </p>
                </div>
                {school.user.role === 'teacher' && (
                  <>
                    <div>
                      <h3>Which classes can I work with?</h3>
                      <p>
                        Your assigned subjects determine your classes. Student attendance uses the daily class
                        register. My timetable and Exam marks show periods and exams for your subjects in the
                        active year.
                      </p>
                    </div>
                    <div>
                      <h3>How do I share work?</h3>
                      <p>
                        Choose Homework &amp; assignments or Study materials. Select the subject and class,
                        add text or a file and publish. Choose View submissions on a task to review student
                        answers.
                      </p>
                    </div>
                  </>
                )}
                {school.user.role === 'student' && (
                  <>
                    <div>
                      <h3>How do I submit homework?</h3>
                      <p>
                        Open Homework &amp; assignments, choose a task and submit text or a file. Editing your
                        answer changes the submission time. Download files for your class in Study materials.
                      </p>
                    </div>
                    <div>
                      <h3>How do I find earlier records?</h3>
                      <p>
                        Choose the year on Attendance history, Fees &amp; receipts or Results &amp; report
                        cards. You can print a payment receipt or report card and save it as a PDF.
                      </p>
                    </div>
                  </>
                )}
                {accessible(school.user, 'messages') && (
                  <div>
                    <h3>How do I contact a {school.user.role === 'teacher' ? 'parent' : 'teacher'}?</h3>
                    <p>
                      Choose Messages and select the person and child. A current class, subject, and family
                      link are required. Messages are delivered in Classwell.
                    </p>
                  </div>
                )}
                {accessible(school.user, 'leave') && (
                  <div>
                    <h3>How do I apply for leave?</h3>
                    <p>
                      Choose Leave requests, then Apply for leave. Submit dates and a reason. You can cancel a
                      pending request or return here to see the administrator’s decision.
                    </p>
                  </div>
                )}
                <div>
                  <h3>How do I change my password?</h3>
                  <p>Open Settings. Enter your current password and a new password, then save.</p>
                </div>
              </>
            )}
            <div>
              <h3>Find a record</h3>
              <p>Use the search bar or press Ctrl K (⌘ K on Mac) to search by name or ID.</p>
            </div>
            {school.demo && (
              <p className="hint">
                To use a different account, sign out from the account menu and sign in with the other email
                and password.
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

export function Dialogs({
  overlay,
  refresh,
  ...actions
}: { overlay: Overlay; refresh: () => Promise<void> } & Actions) {
  const { school } = actions
  switch (overlay.type) {
    case 'addTransporter':
      return (
        school.user.role === 'admin' &&
        accessible(school.user, 'transporters') && (
          <Suspense
            fallback={
              <div className="toast" role="status">
                Loading transporter form…
              </div>
            }
          >
            <AddTransporter {...actions} />
          </Suspense>
        )
      )
    case 'transport':
      return (
        accessible(school.user, 'transport') &&
        (school.user.role === 'admin' ||
          (school.user.role === 'transporter' &&
            overlay.mode === 'details' &&
            (overlay.kind === 'routes' || overlay.kind === 'vehicles'))) &&
        <TransportDialog {...actions} overlay={overlay} />
      )
    case 'details':
      return <Details {...actions} {...overlay} />
    case 'remove':
    case 'assign':
    case 'editor':
      return (
        school.user.role === 'admin' && <DirectoryDialog {...actions} overlay={overlay} refresh={refresh} />
      )
    case 'account':
      return <AccountDialog {...actions} />
    case 'tools':
      return (
        school.user.role === 'admin' && (
          <Modal title="School tools" wide close={() => actions.open(null)}>
            <div className="tools-index">
              {adminGroups
                .filter((g) => g.pages.some((key) => accessible(school.user, key)))
                .map((group) => (
                  <section key={group.title}>
                    <h3>{group.title}</h3>
                    {group.pages.map((page) => {
                      if (page === 'dashboard' || !accessible(school.user, page)) return null
                      const { icon: Icon, title } = isManagementPage(page)
                        ? managementPages[page]
                        : isOfficePage(page)
                          ? officePages[page]
                          : isPortalPage(page)
                            ? portalPages[page]
                            : types[page]
                      return (
                        <button key={page} onClick={() => actions.navigate(page)}>
                          <Icon size={17} />
                          {title}
                        </button>
                      )
                    })}
                  </section>
                ))}
            </div>
          </Modal>
        )
      )
    case 'search':
      return <SearchDialog {...actions} />
    default:
      return <Information {...actions} about={overlay.type === 'school'} />
  }
}
