import { delegation } from './control.mjs'
import { RequestError } from './validation.mjs'
import { modules } from './extension-list.mjs'

// Scope is determined from the active server session on each read and write.
// No permissions are inferred from a job title or a client-provided role.
export const registered = (page) => modules.some((m) => m.pages.includes(page))
const access = {
  gate: ['gate'],
  safeguarding: ['safeguarding'],
  helpdesk: ['helpdesk'],
  sports: ['sports'],
  labs: ['labs'],
  canteen: ['canteen'],
  departments: ['departments'],
  facilities: ['facilities'],
  learningplans: ['learningplans'],
  eventsplus: ['eventsplus'],
  lostfound: ['lostfound'],
  followups: ['discipline', 'clinic', 'counseling', 'residence', 'visitors'],
  shifts: ['fleet'],
  enrollplus: ['admissions', 'enroll'],
  seating: ['exam'],
  renewals: ['library'],
  goalsplus: ['oversight'],
  deliveries: ['graduates'],
  insights: ['fleet', 'academic', 'finance'],
  bankmatch: ['finance'],
  tills: ['billing'],
  stocks: ['stores'],
  quotes: ['purchasing'],
  paytools: ['payroll'],
}
const portals = {
  student: [
    'helpdesk',
    'facilities',
    'eventsplus',
    'sports',
    'canteen',
    'labs',
    'lostfound',
    'learningplans',
    'classplus',
    'insights',
    'renewals',
  ],
  teacher: [
    'helpdesk',
    'facilities',
    'eventsplus',
    'labs',
    'departments',
    'learningplans',
    'followups',
    'insights',
    'classplus',
  ],
  parent: ['helpdesk', 'facilities', 'eventsplus', 'sports', 'canteen', 'learningplans', 'gate', 'insights'],
  transporter: ['shifts', 'insights'],
}
export const context = (db, user) => {
  const staff = delegation(db, user)
  const admin = user.role === 'admin' && !staff
  return { admin, staff, scope: staff?.scope || null, has: (key) => admin || !!staff?.allowed.includes(key) }
}
function allowed(ctx, user, page) {
  if (ctx.admin) return true
  if (ctx.staff) return !!access[page]?.some(ctx.has)
  return !!portals[user.role]?.includes(page)
}
export function attach(db, user, state) {
  const ctx = context(db, user)
  const extras = {}
  for (const { pages, tools } of modules) {
    const visible = pages.filter((page) => allowed(ctx, user, page))
    if (!visible.length) continue
    const data = tools.read(db, user, ctx, state)
    for (const page of visible) {
      if (data?.[page] == null) continue
      extras[page] = data[page]
      if (ctx.staff && !['goalsplus', 'deliveries'].includes(page) && !state.user.pages.includes(page))
        state.user.pages.push(page)
    }
  }
  if (Object.keys(extras).length) state.extras = extras
  return state
}
export async function edit(db, user, input) {
  const item = modules.find((m) => m.pages.includes(input.page))
  const ctx = context(db, user)
  if (!item || !allowed(ctx, user, input.page)) throw new RequestError('Access denied.', 403)
  return item.tools.edit(db, user, input, ctx)
}
export async function runScheduled(db) {
  let failed = false
  for (const { tools, pages } of modules)
    if (tools.daily) {
      try {
        await tools.daily(db)
      } catch {
        failed = true
        console.warn('Scheduled task failed', pages[0])
      }
    }
  if (failed) throw new RequestError('A scheduled school task could not finish.', 503)
}
