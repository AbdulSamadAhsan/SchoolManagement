import { lazy, Suspense } from 'react'
import type { Actions, OfficePage } from './model'
import { Leave } from './leave'
import { Diary } from './coursework'
const views = {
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
