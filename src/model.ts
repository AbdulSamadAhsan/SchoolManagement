import type { EnrollmentState } from './enrollment'
import type { CampusState } from './campus'
import type { PublicationsState } from './publications'
import type { OnlineState } from './online'
import type { ProgressState } from './progress'
import type { PlannerState } from './planner'
import type { QuizzesState } from './quizzes'
import type { ServicesState } from './services'
import type { ContactState } from './contact'
import type { Branding } from './school-brand'
import type { SettingsState } from './settings'
import {
  Award,
  BedDouble,
  BellRing,
  BookMarked,
  BriefcaseBusiness,
  CalendarCheck2,
  ChartNoAxesCombined,
  ClipboardList,
  Contact,
  CreditCard,
  FileSpreadsheet,
  FolderHeart,
  Megaphone,
  MessagesSquare,
  Palette,
  Presentation,
  School2,
  TrendingUp,
  UserRoundPlus,
  UsersRound,
  NotepadText,
  ArrowUpFromLine,
} from 'lucide-react'
import type { AttendanceRecord } from './attendance'
import type { StudentTransport } from './learning'
import type { Coursework, Submission } from './coursework'
import type { LeaveState } from './leave'
import type { MessagesState } from './messages'
import type { FeeRecord } from './billing'
import type { Transaction } from './ledger'
import type { Exam } from './exams'
import type { Period } from './timetable'
import type { TeacherAttendanceRecord, PayrollRecord } from './staff'
import type { SchoolEvent } from './calendar'
import type { LibraryBook, BookLoan, InventoryItem } from './resources'
import { BadgeCheck, Banknote, Boxes, CalendarCheck, FileChartColumn, IdCard, LibraryBig } from 'lucide-react'
import {
  ArrowLeftRight,
  CalendarClock,
  CalendarPlus,
  Files,
  MessageCircle,
  NotebookPen,
  BusFront,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  FilePenLine,
  Wallet,
} from 'lucide-react'
import { BookOpen, ContactRound, GraduationCap, HeartHandshake, School, type LucideIcon } from 'lucide-react'

export const collections = ['students', 'teachers', 'classes', 'subjects', 'parents'] as const
export type Collection = (typeof collections)[number]
export const stats = ['students', 'teachers', 'classes', 'subjects'] as const
export const managementPages = {
  analytics: { title: 'Reports & analytics', icon: ChartNoAxesCombined, log: 'grading' },
  attendance: { title: 'Attendance', icon: ClipboardCheck, log: 'attendance' },
  timetable: { title: 'Timetable', icon: CalendarDays, log: 'timetable' },
  exams: { title: 'Exams', icon: FilePenLine, log: 'exam' },
  reports: { title: 'Report cards', icon: FileChartColumn, log: 'grading' },
  calendar: { title: 'School calendar', icon: CalendarCheck, log: 'event' },
  staffattendance: { title: 'Teacher attendance', icon: BadgeCheck, log: 'staffattendance' },
  payroll: { title: 'Payroll', icon: Banknote, log: 'payroll' },
  library: { title: 'Library', icon: LibraryBig, log: 'library' },
  inventory: { title: 'Inventory', icon: Boxes, log: 'inventory' },
  idcards: { title: 'ID cards', icon: IdCard, log: 'idcard' },
  fees: { title: 'Fees', icon: Wallet, log: 'fee' },
  finance: { title: 'Income & expenses', icon: ArrowLeftRight, log: 'transaction' },
  transport: { title: 'Transport', icon: BusFront, log: 'transport' },
  academics: { title: 'Academic sessions', icon: CalendarRange, log: 'session' },
} as const
export type ManagementPage = keyof typeof managementPages
export const isManagementPage = (page: string): page is ManagementPage => Object.hasOwn(managementPages, page)
export const portalPages = {
  register: { title: 'Student attendance', icon: ClipboardCheck, roles: ['teacher'], tone: 'mint' },
  homework: {
    title: 'Homework & assignments',
    icon: NotebookPen,
    roles: ['teacher', 'student'],
    tone: 'lilac',
  },
  materials: { title: 'Study materials', icon: Files, roles: ['teacher', 'student'], tone: 'blue' },
  marks: { title: 'Exam marks', icon: FilePenLine, roles: ['teacher'], tone: 'peach' },
  myattendance: { title: 'Attendance history', icon: ClipboardCheck, roles: ['student'], tone: 'mint' },
  results: { title: 'Results & report cards', icon: FileChartColumn, roles: ['student'], tone: 'peach' },
  myfees: { title: 'Fees & receipts', icon: Wallet, roles: ['student'], tone: 'mint' },
  mytransport: { title: 'My transport', icon: BusFront, roles: ['student'], tone: 'blue' },
  schedule: { title: 'My timetable', icon: CalendarClock, roles: ['teacher', 'student'], tone: 'yellow' },
  messages: { title: 'Messages', icon: MessageCircle, roles: ['teacher', 'parent'], tone: 'mint' },
  leave: {
    title: 'Leave requests',
    icon: CalendarPlus,
    roles: ['teacher', 'student', 'admin'],
    tone: 'pink',
  },
}
export type PortalPage = keyof typeof portalPages
export const isPortalPage = (page: string): page is PortalPage => Object.hasOwn(portalPages, page)
export const officePages = {
  admissions: {
    title: 'Admissions',
    icon: UserRoundPlus,
    roles: ['admin'],
    keywords: 'admission applications enrollment students',
  },
  promotions: {
    title: 'Promotions',
    icon: ArrowUpFromLine,
    roles: ['admin'],
    keywords: 'promote students next class advance transfer',
  },
  recruitment: {
    title: 'Recruitment',
    icon: BriefcaseBusiness,
    roles: ['admin'],
    keywords: 'jobs vacancy applicants hire staff teacher',
  },
  hostel: { title: 'Hostel', icon: BedDouble, roles: ['admin'], keywords: 'rooms boarders dormitory beds' },
  visitors: {
    title: 'Visitors',
    icon: Contact,
    roles: ['admin'],
    keywords: 'visitor log reception check in out badge',
  },
  notices: {
    title: 'Notice board',
    icon: Megaphone,
    roles: ['admin', 'teacher', 'student', 'parent'],
    keywords: 'announcements news school alerts',
  },
  certificates: {
    title: 'Certificates',
    icon: Award,
    roles: ['admin'],
    keywords: 'generate print issue awards',
  },
  excel: {
    title: 'Excel import & export',
    icon: FileSpreadsheet,
    roles: ['admin'],
    keywords: 'bulk upload spreadsheet templates xlsx download',
  },
  online: {
    title: 'Online payments',
    icon: CreditCard,
    roles: ['admin', 'student', 'parent'],
    keywords: 'pay fees stripe checkout bank transfer receipt',
  },
  reminders: {
    title: 'Fee reminders',
    icon: BellRing,
    roles: ['admin'],
    keywords: 'automatic notifications due overdue balances',
  },
  branding: {
    title: 'School branding',
    icon: Palette,
    roles: ['admin'],
    keywords: 'settings logo colors name school motto',
  },
  family: {
    title: 'My children’s records',
    icon: FolderHeart,
    roles: ['parent'],
    keywords: 'attendance fees receipts grades report cards results timetable schedule transport',
  },
  diary: {
    title: 'Schoolwork',
    icon: BookMarked,
    roles: ['parent'],
    keywords: 'homework assignments submissions feedback study materials',
  },
  childleave: {
    title: 'Child leave',
    icon: CalendarCheck2,
    roles: ['parent'],
    keywords: 'apply leave requests absence',
  },
  progress: {
    title: 'Performance',
    icon: TrendingUp,
    roles: ['teacher', 'student'],
    keywords: 'progress analytics grades marks scores reports',
  },
  mystaff: {
    title: 'Attendance & payslips',
    icon: ClipboardList,
    roles: ['teacher'],
    keywords: 'payroll salary attendance history',
  },
  quizzes: {
    title: 'Online quizzes',
    icon: NotepadText,
    roles: ['teacher', 'student', 'parent'],
    keywords: 'online exams tests marks results',
  },
  updates: {
    title: 'Class updates',
    icon: Presentation,
    roles: ['teacher', 'student', 'parent'],
    keywords: 'lesson plans behavior behaviour discipline announcements remarks',
  },
  services: {
    title: 'School services',
    icon: School2,
    roles: ['teacher', 'student', 'parent'],
    keywords: 'holiday event calendar library books loans hostel room id card certificates',
  },
  chat: {
    title: 'Teacher chat',
    icon: MessagesSquare,
    roles: ['student', 'teacher'],
    keywords: 'teacher student chat messages',
  },
  meetings: {
    title: 'Parent meetings',
    icon: UsersRound,
    roles: ['teacher', 'parent'],
    keywords: 'teacher appointment schedule conference',
  },
}
export type OfficePage = keyof typeof officePages
export const isOfficePage = (page: string): page is OfficePage => Object.hasOwn(officePages, page)
export const officeLabel = (key: OfficePage, user: User) =>
  key === 'chat' && user.role === 'teacher' ? 'Student chat' : officePages[key].title
export type Page = Collection | 'dashboard' | 'activity' | ManagementPage | PortalPage | OfficePage
export const adminGroups: { title: string; pages: Exclude<Page, 'activity'>[] }[] = [
  {
    title: 'Academics',
    pages: ['classes', 'subjects', 'attendance', 'timetable', 'exams', 'reports', 'calendar', 'academics'],
  },
  {
    title: 'People',
    pages: ['students', 'teachers', 'parents', 'admissions', 'promotions', 'idcards', 'certificates'],
  },
  { title: 'Staff', pages: ['staffattendance', 'payroll', 'leave', 'recruitment'] },
  { title: 'Finance', pages: ['fees', 'online', 'reminders', 'finance'] },
  { title: 'Campus', pages: ['transport', 'library', 'inventory', 'hostel', 'visitors'] },
  { title: 'Administration', pages: ['notices', 'analytics', 'excel', 'branding'] },
]

export interface AcademicSession {
  id: string
  name: string
  startDate: string
  endDate: string
  active: boolean
}
export interface ManagementProps extends Actions {
  onPendingChange?: (pending: boolean) => void
  session: AcademicSession
}
export type Role = 'admin' | 'student' | 'teacher' | 'parent'
export interface Entry {
  id: string
  name: string
}
export interface Person extends Entry {
  email: string
  avatar?: string
}
export interface User extends Person {
  role: Role
}
export interface Classroom extends Entry {
  room: string
}
export interface Subject extends Entry {
  code: string
  classIds: string[]
}
export interface Student extends Person {
  classId: string | null
}
export interface Teacher extends Person {
  subjectIds: string[]
}
export interface Parent extends Person {
  studentIds: string[]
}
export interface Vehicle extends Entry {
  plate: string
  driver: string
  phone: string
  capacity: number
}
export interface Stop extends Entry {
  pickup: string
  dropoff: string
}
export interface BusRoute extends Entry {
  vehicleId: string | null
  stops: Stop[]
}
export interface Rider {
  studentId: string
  routeId: string
  stopId: string
}
export type TransportKind = 'routes' | 'vehicles' | 'riders'
export type TransportOverlay = {
  type: 'transport'
  kind: TransportKind
  mode: 'details' | 'edit' | 'remove'
  id?: string
  routeId?: string
  studentId?: string
  vehicleId?: string
}
export interface Activity extends Entry {
  kind:
    | 'class'
    | 'subject'
    | 'student'
    | 'teacher'
    | 'parent'
    | 'publication'
    | 'campus'
    | 'workbook'
    | 'branding'
    | (typeof managementPages)[ManagementPage]['log']
  time: string
  action: string
}
export interface State
  extends
    MessagesState,
    LeaveState,
    SettingsState,
    EnrollmentState,
    CampusState,
    PublicationsState,
    OnlineState,
    ProgressState,
    PlannerState,
    QuizzesState,
    ServicesState,
    ContactState {
  branding?: Branding
  familyWork?: { studentId: string; coursework: Coursework[]; submissions: Submission[] }[]
  demo: boolean
  sessionExpiresAt?: number
  user: User | null
  classes: Classroom[]
  subjects: Subject[]
  students: Student[]
  parents: Parent[]
  teachers: Teacher[]
  activity: Activity[]
  academicSessions?: AcademicSession[]
  activeSessionName?: string
  teaching?: {
    session: AcademicSession
    students: Omit<Student, 'email'>[]
    subjects: Subject[]
    classes: Classroom[]
    attendance: AttendanceRecord[]
    lockedDates: { studentId: string; date: string }[]
    periods: Period[]
    exams: Exam[]
  }
  coursework?: Coursework[]
  submissions?: Submission[]
  learning?: {
    sessions: AcademicSession[]
    classes: Classroom[]
    subjects: Subject[]
    attendance: AttendanceRecord[]
    periods: Period[]
    exams: Exam[]
    gradingScales: { sessionId: string; bands: { grade: string; min: number }[] }[]
    fees: FeeRecord[]
    feeSessionId: string
    transport: StudentTransport | null
  }
  attendance?: AttendanceRecord[]
  teacherAttendance?: TeacherAttendanceRecord[]
  payroll?: PayrollRecord[]
  events?: SchoolEvent[]
  gradingScales?: { sessionId: string; bands: { grade: string; min: number }[] }[]
  books?: LibraryBook[]
  loans?: BookLoan[]
  inventory?: InventoryItem[]
  feeSessionId?: string
  fees?: FeeRecord[]
  transactions?: Transaction[]
  periods?: Period[]
  exams?: Exam[]
  vehicles?: Vehicle[]
  routes?: BusRoute[]
  riders?: Rider[]
}
export type School = State & { user: User }
export type Item = Student | Classroom | Subject | Teacher | Parent
export type Entity = { kind: Collection; item: Item }
export type Overlay =
  | TransportOverlay
  | { type: 'editor'; kind: Collection; item?: Item; classId?: string }
  | { type: 'details' | 'remove'; kind: Collection; item: Item }
  | { type: 'assign'; kind: Collection; item: Item; target?: 'teachers' }
  | { type: 'account' | 'help' | 'search' | 'school' | 'tools' }
export type Write = (
  url: string,
  data?: object,
  method?: 'POST' | 'PATCH' | 'DELETE',
  message?: string,
) => Promise<void>
export interface Actions {
  school: School
  open: (overlay: Overlay | null) => void
  navigate: (page: Page) => void
  write: Write
}
export const roles: Record<Role, string> = {
  admin: 'Administrator',
  teacher: 'Teacher',
  student: 'Student',
  parent: 'Parent',
}
export const types: Record<Collection, { label: string; title: string; icon: LucideIcon; color: string }> = {
  students: { label: 'student', title: 'Students', icon: GraduationCap, color: 'mint' },
  teachers: { label: 'teacher', title: 'Teachers', icon: ContactRound, color: 'lilac' },
  classes: { label: 'class', title: 'Classes', icon: School, color: 'peach' },
  subjects: { label: 'subject', title: 'Subjects', icon: BookOpen, color: 'yellow' },
  parents: { label: 'parent', title: 'Parents', icon: HeartHandshake, color: 'blue' },
}
export const assignmentLabels: Record<Collection, string> = {
  classes: 'Assign subjects',
  teachers: 'Assign subjects',
  subjects: 'Assign classes',
  students: 'Assign class',
  parents: 'Link students',
}
export const schoolName = import.meta.env.VITE_SCHOOL_NAME || 'Greenfield Academy'
export const year = new Date().getFullYear() - (new Date().getMonth() < 7 ? 1 : 0)
export const academicYear = import.meta.env.VITE_ACADEMIC_YEAR || year + ' – ' + (year + 1)
export const compare = (a: Entry, b: Entry) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
export function schoolYear(school: School) {
  return school.academicSessions?.find((s) => s.active)?.name || school.activeSessionName || academicYear
}
export function accessible(user: User, kind: Page) {
  if (isOfficePage(kind)) return officePages[kind].roles.includes(user.role)
  if (isPortalPage(kind)) return portalPages[kind].roles.includes(user.role)
  if (isManagementPage(kind) || kind === 'activity' || kind === 'parents' || kind === 'teachers')
    return user.role === 'admin'
  if (kind === 'students') return user.role === 'admin' || user.role === 'parent'
  return true
}
export function classesOf(school: School, item: Item) {
  if ('classIds' in item) return school.classes.filter((c) => item.classIds.includes(c.id))
  if ('classId' in item) return school.classes.filter((c) => c.id === item.classId)
  if ('studentIds' in item) {
    const classes = school.students.filter((s) => item.studentIds.includes(s.id)).map((s) => s.classId)
    return school.classes.filter((c) => classes.includes(c.id))
  }
  return []
}
export function classMembers(school: School, c: Classroom) {
  return {
    students: school.students.filter((s) => s.classId === c.id),
    subjects: school.subjects.filter((s) => s.classIds.includes(c.id)),
  }
}
export function teacherSubjects(school: School, teacher: Teacher) {
  return school.subjects.filter((subject) => teacher.subjectIds.includes(subject.id))
}
export function subjectTeachers(school: School, subjectId: string) {
  return school.teachers.filter((teacher) => teacher.subjectIds.includes(subjectId))
}
export function matches(item: Item, text: string) {
  const value = [
    item.name,
    item.id,
    'email' in item ? item.email : '',
    'code' in item ? item.code : '',
    'room' in item ? item.room : '',
  ].join(' ')
  return value.toLowerCase().includes(text.toLowerCase().trim())
}
export function firstLetter(word: string) {
  return word[0].toUpperCase() + word.slice(1)
}
export function labelFor(user: User, kind: Collection) {
  return user.role === 'parent' && kind === 'students' ? 'My children' : types[kind].title
}

let clockOffset = 0
export function serverTime() {
  return Date.now() + clockOffset
}

export async function request<T = State>(url: string, data?: object, method = 'GET'): Promise<T> {
  let result: Response
  try {
    result = await fetch('/api/' + url, {
      method,
      headers: data ? { 'Content-Type': 'application/json' } : {},
      body: data ? JSON.stringify(data) : undefined,
    })
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.')
  }
  const date = result.headers.get('date')
  if (date) clockOffset = Date.parse(date) - Date.now()
  const body = await result.json().catch(() => null)
  if (!result.ok || !body) {
    if (result.status === 401 && url !== 'login') window.location.reload()
    throw new Error(body?.error || 'Something went wrong. Please try again.')
  }
  return body
}
