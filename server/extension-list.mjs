import * as safetyplus from './safetyplus.mjs'
import * as campusplus from './campusplus.mjs'
import * as classplus from './classplus.mjs'
import * as enrollplus from './enrollplus.mjs'
import * as businessplus from './businessplus.mjs'
import * as growth from './growth.mjs'
export const modules = [
  { tools: safetyplus, pages: 'gate safeguarding followups shifts'.split(' ') },
  { tools: campusplus, pages: 'helpdesk sports labs canteen facilities eventsplus lostfound'.split(' ') },
  { tools: classplus, pages: 'departments learningplans classplus'.split(' ') },
  { tools: enrollplus, pages: 'enrollplus seating'.split(' ') },
  { tools: businessplus, pages: 'bankmatch tills stocks quotes paytools'.split(' ') },
  { tools: growth, pages: 'renewals goalsplus deliveries insights'.split(' ') },
]
