import { Security } from './security'
import { Offline } from './offline'
import { lazy, Suspense, type ComponentType } from 'react'
import type { Actions, OfficePage } from './model'
import { Leave } from './leave'
import { Diary } from './coursework'
import './extensions.css'
function tool(load: () => Promise<{ default: ComponentType<Actions & { page: string; data: any }> }>) {
  const View = lazy(load)
  return (page: string) =>
    function Section(props: Actions) {
      const data = props.school.extras?.[page]
      if (!data)
        return (
          <section className="panel empty">
            <strong>Unavailable for this account</strong>
          </section>
        )
      return (
        <div className="plus-page">
          <View key={page} {...props} data={data} page={page} />
        </div>
      )
    }
}
const businessplus = tool(() => import('./businessplus'))
const campusplus = tool(() => import('./campusplus'))
const classplus = tool(() => import('./classplus'))
const enrollplus = tool(() => import('./enrollplus'))
const growth = tool(() => import('./growth'))
const safetyplus = tool(() => import('./safetyplus'))
const views = {
  gate: safetyplus('gate'),
  safeguarding: safetyplus('safeguarding'),
  followups: safetyplus('followups'),
  shifts: safetyplus('shifts'),
  helpdesk: campusplus('helpdesk'),
  sports: campusplus('sports'),
  labs: campusplus('labs'),
  canteen: campusplus('canteen'),
  facilities: campusplus('facilities'),
  eventsplus: campusplus('eventsplus'),
  lostfound: campusplus('lostfound'),
  departments: classplus('departments'),
  learningplans: classplus('learningplans'),
  enrollplus: enrollplus('enrollplus'),
  seating: enrollplus('seating'),
  insights: growth('insights'),
  renewals: growth('renewals'),
  bankmatch: businessplus('bankmatch'),
  tills: businessplus('tills'),
  stocks: businessplus('stocks'),
  quotes: businessplus('quotes'),
  paytools: businessplus('paytools'),

  fleet: lazy(() => import('./fleet').then((m) => ({ default: m.Fleet }))),
  assessment: lazy(() => import('./assessment').then((m) => ({ default: m.Assessment }))),
  wellbeing: lazy(() => import('./wellbeing').then((m) => ({ default: m.Wellbeing }))),
  personnel: lazy(() => import('./personnel').then((m) => ({ default: m.Personnel }))),
  purchasing: lazy(() => import('./purchasing').then((m) => ({ default: m.Purchasing }))),
  carry: lazy(() => import('./carry').then((m) => ({ default: m.Carry }))),
  graduates: lazy(() => import('./operations').then((m) => ({ default: m.Graduates }))),
  network: lazy(() => import('./operations').then((m) => ({ default: m.Network }))),
  policy: lazy(() => import('./operations').then((m) => ({ default: m.Policy }))),
  oversight: lazy(() => import('./operations').then((m) => ({ default: m.Oversight }))),
  assistant: lazy(() => import('./assistant').then((m) => ({ default: m.Assistant }))),
  mentor: lazy(() => import('./mentor').then((m) => ({ default: m.Mentor }))),
  careers: lazy(() => import('./mentor').then((m) => ({ default: m.Careers }))),
  budgets: lazy(() => import('./treasury').then((m) => ({ default: m.Budgets }))),
  payouts: lazy(() => import('./treasury').then((m) => ({ default: m.Payouts }))),
  wallet: lazy(() => import('./treasury').then((m) => ({ default: m.Wallet }))),
  dispatch: lazy(() => import('./dispatch').then((m) => ({ default: m.Dispatch }))),
  security: Security,
  offline: Offline,

  site: lazy(() => import('./registry').then((m) => ({ default: m.SiteEditor }))),
  transfers: lazy(() => import('./registry').then((m) => ({ default: m.Transfers }))),
  alumni: lazy(() => import('./registry').then((m) => ({ default: m.Alumni }))),
  branches: lazy(() => import('./registry').then((m) => ({ default: m.Branches }))),
  studentlife: lazy(() => import('./studentlife').then((m) => ({ default: m.StudentLife }))),
  classroom: lazy(() => import('./connect').then((m) => ({ default: m.Classroom }))),
  forum: lazy(() => import('./connect').then((m) => ({ default: m.Forum }))),
  transporters: lazy(() => import('./transporters').then((m) => ({ default: m.Transporters }))),
  transportReports: lazy(() => import('./transport-reports').then((m) => ({ default: m.TransportReports }))),
  tracking: lazy(() => import('./connect').then((m) => ({ default: m.Tracking }))),
  questions: lazy(() => import('./faculty').then((m) => ({ default: m.QuestionBank }))),
  papers: lazy(() => import('./faculty').then((m) => ({ default: m.Papers }))),
  syllabus: lazy(() => import('./faculty').then((m) => ({ default: m.Syllabus }))),
  workload: lazy(() => import('./faculty').then((m) => ({ default: m.Workload }))),
  recommendations: lazy(() => import('./faculty').then((m) => ({ default: m.Recommendations }))),
  concerns: lazy(() => import('./care').then((m) => ({ default: m.Concerns }))),
  consents: lazy(() => import('./care').then((m) => ({ default: m.Consents }))),
  safety: lazy(() => import('./care').then((m) => ({ default: m.Safety }))),
  alerts: lazy(() => import('./care').then((m) => ({ default: m.Alerts }))),
  checkin: lazy(() => import('./checkin').then((m) => ({ default: m.Checkin }))),
  generate: lazy(() => import('./checkin').then((m) => ({ default: m.Generate }))),
  substitutes: lazy(() => import('./checkin').then((m) => ({ default: m.Substitutes }))),
  access: lazy(() => import('./governance').then((m) => ({ default: m.Access }))),
  approvals: lazy(() => import('./governance').then((m) => ({ default: m.Approvals }))),
  audit: lazy(() => import('./governance').then((m) => ({ default: m.Audit }))),
  comparison: lazy(() => import('./comparison').then((m) => ({ default: m.Comparison }))),

  notices: lazy(() => import('./publications').then((m) => ({ default: m.Notices }))),
  certificates: lazy(() => import('./publications').then((m) => ({ default: m.Certificates }))),
  admissions: lazy(() => import('./enrollment').then((m) => ({ default: m.Admissions }))),
  promotions: lazy(() => import('./enrollment').then((m) => ({ default: m.Promotions }))),
  online: lazy(() => import('./online').then((m) => ({ default: m.Online }))),
  visitors: lazy(() => import('./campus').then((m) => ({ default: m.Visitors }))),
  hostel: lazy(() => import('./campus').then((m) => ({ default: m.Hostel }))),
  recruitment: lazy(() => import('./campus').then((m) => ({ default: m.Recruitment }))),
  excel: lazy(() => import('./workbooks').then((m) => ({ default: m.Workbooks }))),
  branding: lazy(() => import('./settings').then((m) => ({ default: m.BrandSettings }))),
  reminders: lazy(() => import('./settings').then((m) => ({ default: m.ReminderSettings }))),
  family: lazy(() => import('./family').then((m) => ({ default: m.Family }))),
  childleave: Leave,
  diary: Diary,
  progress: lazy(() => import('./progress').then((m) => ({ default: m.Progress }))),
  salaryhistory: lazy(() => import('./teacher-salary')),
  mystaff: lazy(() => import('./progress').then((m) => ({ default: m.MyStaff }))),
  services: lazy(() => import('./services').then((m) => ({ default: m.Services }))),
  updates: lazy(() => import('./planner').then((m) => ({ default: m.Planner }))),
  quizzes: lazy(() => import('./quizzes').then((m) => ({ default: m.Quizzes }))),
  chat: lazy(() => import('./contact').then((m) => ({ default: m.Contact }))),
  meetings: lazy(() => import('./contact').then((m) => ({ default: m.Meetings }))),
}

export function Office({ page, ...props }: Actions & { page: OfficePage; refresh: () => Promise<void> }) {
  const View = views[page]
  return (
    <Suspense
      fallback={
        <div className="panel empty" role="status">
          Loading…
        </div>
      }
    >
      <View {...props} />
    </Suspense>
  )
}
