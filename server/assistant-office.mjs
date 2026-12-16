// The only input for office summaries is the same projection sent to this
// role's dashboard. Never use the regular administrator's cards or raw rows.
const topics = [
  [
    'staffAttendance',
    'staff',
    'Summarize staff attendance',
    /(?:staff|teacher).*attend|attend.*(?:staff|teacher)/i,
  ],
  [
    'admissions',
    'admissionView admissions documents enroll',
    'How many applications are pending?',
    /admission|applica/i,
  ],
  ['library', 'library', 'How many books are overdue?', /library|books?|loans?|overdue/i],
  ['purchasing', 'purchasing', 'How many invoices need payment?', /purchas|invoic|supplier/i],
  ['inventory', 'stores', 'How many items are low on stock?', /inventor|stock|items/i],
  ['visitors', 'visitors', 'How many visitors are on campus?', /visit|guest|reception/i],
  ['hostel', 'beds hostelView', 'How many students live in the hostel?', /bed|hostel|resident/i],
  ['clinic', 'clinic', 'Summarize clinic visits and medication requests', /clinic|medicat|nurs/i],
  ['counseling', 'counseling', 'How many counseling requests are waiting?', /counsel|appoint/i],
  ['incidents', 'discipline residence', 'How many incidents are unresolved?', /disciplin|incident/i],
  ['transport', 'transport fleet journeys', 'Summarize bus operations', /fleet|bus|transport|route|vehicle/i],
  ['personnel', 'personnel', 'How many staff contracts are active?', /contract|employee|personnel/i],
  ['recruitment', 'recruitment recruitmentView', 'Summarize recruitment', /recruit|vacanc|hiring|hired/i],
  [
    'payroll',
    'payroll payrollView salaryReview',
    'How many payslips are pending?',
    /payroll|payslip|salar|wages/i,
  ],
  ['approvals', 'approve expenses finance', 'How many expenses await approval?', /approv|expense request/i],
  ['assessments', 'assessment', 'How many exam reviews are pending?', /review|recheck|appeal/i],
  ['exams', 'exam reports academic', 'Summarize exam results', /exam|results?|grades?|marks?/i],
  [
    'attendance',
    'attendance reports oversight',
    'Summarize student attendance',
    /attend|absen|late|present/i,
  ],
  [
    'fees',
    'billing oversight',
    'How much is outstanding in fees?',
    /fees?|balance|tuition|dues?|outstanding/i,
  ],
  ['finance', 'finance', 'Summarize income and expenses', /income|expense|ledger|revenue|profit/i],
  ['enrollment', 'people oversight', 'How many students are enrolled?', /student|enrol|roster|headcount/i],
  ['calendar', 'calendar', 'How many upcoming events are there?', /holiday|calendar|event/i],
  ['notices', 'notices', 'How many notices are on file?', /notice|bulletin/i],
  ['audit', 'audit', 'How can I review audit activity?', /audit|log|activity/i],
  ['timetable', 'academic', 'How many periods are scheduled?', /timetable|period|schedule/i],
  ['branding', 'branding', 'Which school brand is active?', /brand|logo/i],
  ['access', 'assistant', 'What can I access in this role?', /access|tool|permission|role|help/i],
]
export function officeIdeas(grants) {
  return topics
    .filter(([, requires]) => requires.split(' ').some((key) => grants.includes(key)))
    .map(([, , idea]) => idea)
}
export function officeTopic(question, cards) {
  const exact = topics.find(([topic, , example]) => cards[topic] && example === question)
  return exact?.[0] || topics.find(([topic, , , match]) => cards[topic] && match.test(question))?.[0]
}
const sum = (rows, fn) => rows.reduce((n, row) => n + fn(row), 0)
const money = (minor) =>
  (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function officeCards(view, now) {
  const cards = {}
  const { grants } = view.officeAccess
  const allowed = (...keys) => keys.some((key) => grants.includes(key))
  const pages = view.user.pages
  const today = now.toISOString().slice(0, 10)
  const current = view.academicSessions.find((s) => s.active)
  const year = (rows) => (rows || []).filter((r) => r.sessionId === current.id)
  const overview = view.oversight?.classes
  const collected = () =>
    sum(year(view.fees), (r) =>
      sum(
        r.payments.filter((p) => !p.voided),
        (p) => p.amountMinor,
      ),
    )
  function add(topic, page, title, summary, items = []) {
    if (pages.includes(page)) cards[topic] = { page, title, summary, items }
  }
  function registers(rows) {
    const counted = year(rows).filter((r) => r.status !== 'excused')
    return [counted.filter((r) => r.status !== 'absent').length, counted.length]
  }
  function attendance(topic, page, title, [present, marked]) {
    add(
      topic,
      page,
      title + ' · ' + current.name,
      marked
        ? present +
            ' of ' +
            marked +
            ' recorded attendances were present or late (' +
            Math.round((100 * present) / marked) +
            '%). Excused days are excluded.'
        : 'No unexcused attendance records yet.',
    )
  }
  if (allowed('staff'))
    attendance(
      'staffAttendance',
      'staffattendance',
      'Staff attendance',
      registers([...(view.teacherAttendance || []), ...(view.supportAttendance || [])]),
    )
  if (allowed('attendance', 'reports', 'oversight')) {
    const marks = overview
      ? [sum(overview, (r) => r.present), sum(overview, (r) => r.marked)]
      : registers(view.attendance)
    attendance(
      'attendance',
      overview ? 'oversight' : allowed('attendance') ? 'attendance' : 'reports',
      'Student attendance',
      marks,
    )
  }
  if (allowed('people', 'oversight'))
    add(
      'enrollment',
      overview ? 'oversight' : 'students',
      'Current roster',
      (overview ? sum(overview, (r) => r.students) : view.students.length) + ' students in your scope.',
    )
  if (allowed('billing', 'oversight')) {
    const billed = overview ? sum(overview, (r) => r.billedMinor) : sum(year(view.fees), (r) => r.amountMinor)
    const paid = overview ? sum(overview, (r) => r.paidMinor) : collected()
    add(
      'fees',
      allowed('billing') ? 'fees' : 'oversight',
      'Fees · ' + current.name,
      money(billed - paid) + ' outstanding.',
      [money(billed) + ' billed', money(paid) + ' collected'],
    )
  }
  if (allowed('finance')) {
    const entries = year(view.transactions).filter((r) => !r.voided)
    const slips = year([...(view.payroll || []), ...(view.supportPayroll || [])]).filter(
      (r) => r.status === 'paid' && r.paidOn,
    )
    const income =
      sum(
        entries.filter((r) => r.type === 'income'),
        (r) => r.amountMinor,
      ) + collected()
    const expense =
      sum(
        entries.filter((r) => r.type === 'expense'),
        (r) => r.amountMinor,
      ) + sum(slips, (r) => r.netMinor)
    add(
      'finance',
      'finance',
      'Income and expenses · ' + current.name,
      money(income) + ' income and ' + money(expense) + ' expenses including fee receipts and paid salaries.',
      ['Net balance · ' + money(income - expense)],
    )
  }
  if (allowed('approve', 'expenses', 'finance'))
    add(
      'approvals',
      'approvals',
      'Expense requests',
      year(view.spending.requests).filter((r) => r.status === 'Pending').length +
        ' pending requests in ' +
        current.name +
        ' visible to your role.',
    )
  if (allowed('admissionView', 'admissions', 'documents', 'enroll'))
    add(
      'admissions',
      'admissions',
      'Admissions · ' + current.name,
      year(view.admissions).filter((r) => r.status === 'pending').length + ' pending applications.',
    )
  if (allowed('exam', 'reports', 'academic')) {
    const exams = year(view.exams)
    add(
      'exams',
      pages.includes('exams') ? 'exams' : 'reports',
      'Exams · ' + current.name,
      exams.length + ' exams and ' + sum(exams, (e) => e.results.length) + ' published marks.',
    )
  }
  if (allowed('assessment'))
    add(
      'assessments',
      'assessment',
      'Exam review',
      view.assessment.requests.filter((r) => !r.decision).length + ' requests awaiting a decision.',
    )
  if (allowed('personnel'))
    add(
      'personnel',
      'personnel',
      'Staff contracts',
      view.personnel.contracts.filter((r) => r.startDate <= today && (r.endedOn || r.endDate) >= today)
        .length + ' active contracts today.',
    )
  if (allowed('recruitment', 'recruitmentView'))
    add(
      'recruitment',
      'recruitment',
      'Recruitment',
      view.vacancies.filter((r) => r.open).length +
        ' open vacancies and ' +
        view.applicants.length +
        ' applicants on file.',
    )
  if (allowed('payroll', 'payrollView', 'salaryReview')) {
    const slips = year([...(view.payroll || []), ...(view.supportPayroll || [])])
    add(
      'payroll',
      'payroll',
      'Payroll · ' + current.name,
      slips.filter((r) => r.status !== 'paid').length + ' pending payslips out of ' + slips.length + '.',
    )
  }
  if (allowed('visitors'))
    add(
      'visitors',
      'visitors',
      'Visitors',
      view.visitors.filter((r) => !r.departure).length + ' visitors are checked in.',
    )
  if (allowed('beds', 'hostelView'))
    add(
      'hostel',
      'hostel',
      'Hostel',
      view.campusStays.filter((r) => !r.departure).length + ' current residents.',
    )
  if (allowed('clinic'))
    add(
      'clinic',
      'wellbeing',
      'Clinic',
      view.wellbeing.clinic.visits.filter((r) => r.time.startsWith(today)).length +
        ' visits today. ' +
        view.wellbeing.clinic.medications.filter((r) => r.status === 'Pending').length +
        ' pending medication requests.',
    )
  if (allowed('counseling'))
    add(
      'counseling',
      'wellbeing',
      'Counseling',
      view.wellbeing.counseling.appointments.filter((r) => r.status === 'Requested').length +
        ' waiting requests.',
    )
  if (allowed('discipline', 'residence'))
    add(
      'incidents',
      'wellbeing',
      'Open incidents',
      [...(view.wellbeing.discipline || []), ...(view.wellbeing.residence || [])].filter((r) => !r.resolvedAt)
        .length + ' unresolved incidents.',
    )
  if (allowed('stores')) {
    const low = view.inventory.filter((r) => !r.archived && r.quantity <= r.minimum)
    add('inventory', 'inventory', 'Stock levels', low.length + ' items at or below minimum stock.')
  }
  if (allowed('purchasing'))
    add(
      'purchasing',
      'purchasing',
      'Purchasing',
      view.purchasing.invoices.filter((i) => !i.voided && !i.paidOn).length + ' open invoices.',
    )
  if (allowed('library')) {
    const open = view.loans.filter((l) => !l.returnedDate)
    add(
      'library',
      'library',
      'Library',
      open.filter((l) => l.dueDate < today).length +
        ' overdue books across ' +
        open.length +
        ' active loans.',
    )
  }
  if (allowed('transport', 'journeys', 'fleet')) {
    const summary = []
    if (allowed('transport'))
      summary.push(view.routes.length + ' routes and ' + view.vehicles.length + ' vehicles.')
    if (allowed('journeys'))
      summary.push(
        view.transportReports.filter((r) => r.status !== 'Resolved').length + ' unresolved reports.',
      )
    if (allowed('fleet')) summary.push(view.fleet.alerts.length + ' fleet alerts.')
    add(
      'transport',
      allowed('transport') ? 'transport' : allowed('fleet') ? 'fleet' : 'transportReports',
      'Transport',
      summary.join(' '),
    )
  }
  if (allowed('notices')) add('notices', 'notices', 'Notices', view.notices.length + ' notices on file.')
  if (allowed('calendar'))
    add(
      'calendar',
      'calendar',
      'School calendar',
      year(view.events).filter((r) => r.endDate >= today).length +
        ' ongoing or upcoming events in ' +
        current.name +
        '.',
    )
  if (allowed('audit'))
    add(
      'audit',
      'audit',
      'Review activity',
      'Open Audit logs to filter by actor, module or date and export the selected page.',
    )
  if (allowed('academic'))
    add(
      'timetable',
      'timetable',
      'Timetable',
      year(view.periods).length + ' scheduled periods in the weekly timetable for ' + current.name + '.',
    )
  if (allowed('branding'))
    add('branding', 'branding', 'School branding', view.branding?.name || 'Default school branding')
  const accessible = pages.filter((page) => page !== 'assistant')
  add(
    'access',
    accessible[0],
    'Your current access',
    view.user.customTitle +
      ' · ' +
      accessible.length +
      ' school tool' +
      (accessible.length === 1 ? '' : 's') +
      '. This assistant can only read summaries.',
    officeIdeas(grants).slice(0, -1),
  )
  return cards
}
