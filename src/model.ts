import { schoolHeaders, schoolCode } from './school-code'
import type { OperationsState } from './operations'
import type { FleetState } from './fleet'
import type { AssessmentState } from './assessment'
import type { WellbeingState } from './wellbeing'
import type { PersonnelState } from './personnel'
import type { PurchasingState } from './purchasing'
import type { CarryState } from './carry'
import type { StudioState } from './studio'
import type { TreasuryState } from './treasury'
import type { MentorState } from './mentor'
import type { TransportReportsState } from './transport-reports'
import type { DispatchState } from './dispatch'
import type { RegistryState } from './registry'
import type { ConnectState } from './connect'
import type { StudentlifeState } from './studentlife'
import type { CheckinState } from './checkin'
import type { FacultyState } from './faculty'
import type { CareState } from './care'
import type { GovernanceState } from './governance'
import {
  Laptop,
  Trophy,
  FlaskConical,
  Utensils,
  Wrench,
  TicketCheck,
  SearchCheck,
  LayoutGrid,
  Landmark,
  BotMessageSquare,
  ArrowRightLeft,
  WalletCards,
  CalendarCheck,
  FolderDown,
  ChartPie,
  Sparkles,
  Compass,
  Building2,
  CalendarCog,
  FileCheck2,
  FileSignature,
  Globe2,
  KeyRound,
  Lightbulb,
  ListChecks,
  ListTodo,
  MapPin,
  Medal,
  MessageSquareMore,
  ReceiptText,
  ScanLine,
  ScrollText,
  ShieldCheck,
  UserRoundCheck,
  Video,
} from 'lucide-react'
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
import type { AttendanceRecord, PeriodRecord } from './attendance'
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
import { BadgeCheck, Banknote, HandCoins, Boxes, FileChartColumn, IdCard, LibraryBig } from 'lucide-react'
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
export const stats = ['students', 'teachers', 'classes', 'subjects', 'transporters'] as const
export const managementPages = {
  analytics: { title: 'Reports & analytics', icon: ChartNoAxesCombined, log: 'grading' },
  attendance: { title: 'Attendance', icon: ClipboardCheck, log: 'attendance' },
  timetable: { title: 'Timetable', icon: CalendarDays, log: 'timetable' },
  exams: { title: 'Exams', icon: FilePenLine, log: 'exam' },
  reports: { title: 'Report cards', icon: FileChartColumn, log: 'grading' },
  calendar: { title: 'School calendar', icon: CalendarCheck, log: 'event' },
  staffattendance: { title: 'Teacher attendance', icon: BadgeCheck, log: 'staffattendance' },
  payroll: { title: 'Payroll', icon: Banknote, log: 'payroll' },
  salaries: { title: 'Salary payments', icon: HandCoins, log: 'payroll' },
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
  gate: {
    title: 'Gate & pickup',
    icon: ScanLine,
    roles: ['admin', 'parent'],
    keywords: 'entry pickup handover visitor guard',
  },
  safeguarding: {
    title: 'Safeguarding',
    icon: ShieldCheck,
    roles: ['admin'],
    keywords: 'confidential referrals protection escalation',
  },
  followups: {
    title: 'Care & follow-up',
    icon: ListChecks,
    roles: ['admin', 'teacher'],
    keywords: 'medication discipline counseling outing hostel visitor approval',
  },
  shifts: {
    title: 'Shifts & inspections',
    icon: BusFront,
    roles: ['admin', 'transporter'],
    keywords: 'drivers defects substitute clearance pre-trip',
  },
  helpdesk: {
    title: 'IT support',
    icon: Laptop,
    roles: ['admin', 'student', 'teacher', 'parent'],
    keywords: 'devices repairs tickets',
  },
  sports: {
    title: 'Sports teams',
    icon: Trophy,
    roles: ['admin', 'student', 'parent'],
    keywords: 'teams tournaments performance',
  },
  labs: {
    title: 'Laboratories',
    icon: FlaskConical,
    roles: ['admin', 'student', 'teacher'],
    keywords: 'practical equipment experiments lab',
  },
  canteen: {
    title: 'Canteen',
    icon: Utensils,
    roles: ['admin', 'student', 'parent'],
    keywords: 'meals menu orders stock food spending',
  },
  facilities: {
    title: 'Facilities',
    icon: Wrench,
    roles: ['admin', 'student', 'teacher', 'parent'],
    keywords: 'building maintenance repairs inspections',
  },
  eventsplus: {
    title: 'Event planning',
    icon: TicketCheck,
    roles: ['admin', 'student', 'teacher', 'parent'],
    keywords: 'volunteers registration budgets events',
  },
  lostfound: {
    title: 'Lost & found',
    icon: SearchCheck,
    roles: ['admin', 'student'],
    keywords: 'lost found item claim',
  },
  departments: {
    title: 'Departments',
    icon: Building2,
    roles: ['admin', 'teacher'],
    keywords: 'teacher collaboration reviews department head',
  },
  learningplans: {
    title: 'Learning plans',
    icon: FolderHeart,
    roles: ['admin', 'student', 'teacher', 'parent'],
    keywords: 'individual assistance special education progress goals accommodations',
  },
  enrollplus: {
    title: 'Enrollment planning',
    icon: UserRoundPlus,
    roles: ['admin'],
    keywords: 'waiting list waitlist promotions roll numbers seats capacity admission fees',
  },
  seating: { title: 'Exam seating', icon: LayoutGrid, roles: ['admin'], keywords: 'invigilators exam rooms' },
  insights: {
    title: 'Insights & planning',
    icon: Sparkles,
    roles: ['admin', 'student', 'teacher', 'parent', 'transporter'],
    keywords: 'AI review patterns risk attendance forecasts optimize route planning textbooks grading',
  },
  renewals: {
    title: 'Book renewals',
    icon: BookMarked,
    roles: ['admin', 'student'],
    keywords: 'loan extension renew library',
  },
  bankmatch: {
    title: 'Bank reconciliation',
    icon: Landmark,
    roles: ['admin'],
    keywords: 'statement matching',
  },
  tills: { title: 'Cash handover', icon: Banknote, roles: ['admin'], keywords: 'cashier shift balancing' },
  stocks: {
    title: 'Stock counts',
    icon: Boxes,
    roles: ['admin'],
    keywords: 'discrepancies physical stocktake inventory',
  },
  quotes: {
    title: 'Compare quotations',
    icon: ReceiptText,
    roles: ['admin'],
    keywords: 'supplier bidding award quotes',
  },
  paytools: {
    title: 'Payroll transfers',
    icon: WalletCards,
    roles: ['admin'],
    keywords: 'prorate payroll staff transfers',
  },

  fleet: {
    title: 'Fleet & trips',
    icon: BusFront,
    roles: ['admin', 'transporter', 'parent'],
    keywords: 'sos route bus transportation cancellation ETA fuel log',
  },
  assessment: {
    title: 'Exam review',
    icon: FileCheck2,
    roles: ['admin', 'teacher', 'student', 'parent'],
    keywords: 'exams appeal publish recheck accommodation extra time',
  },
  wellbeing: {
    title: 'Health & wellbeing',
    icon: HeartHandshake,
    roles: ['admin', 'student', 'parent'],
    keywords: 'nurse clinic medical records health medication counseling discipline hostel',
  },
  personnel: {
    title: 'Employee records',
    icon: ContactRound,
    roles: ['admin'],
    keywords: 'hr human resources contracts employee performance',
  },
  purchasing: {
    title: 'Purchasing',
    icon: ReceiptText,
    roles: ['admin'],
    keywords: 'suppliers purchase orders stock deliveries',
  },
  carry: {
    title: 'Fee carry-forward',
    icon: ArrowRightLeft,
    roles: ['admin'],
    keywords: 'balances sessions due unpaid',
  },
  graduates: {
    title: 'Alumni portal',
    icon: GraduationCap,
    roles: ['admin'],
    keywords: 'graduate transcript alumni requests',
  },
  network: {
    title: 'School network',
    icon: Building2,
    roles: ['admin'],
    keywords: 'super admin multi school',
  },
  policy: {
    title: 'Security policy',
    icon: ShieldCheck,
    roles: ['admin'],
    keywords: 'biometric attendance terminals password policy MFA',
  },
  oversight: {
    title: 'School overview',
    icon: ChartPie,
    roles: ['admin'],
    keywords: 'principal oversight branch overview',
  },
  assistant: {
    title: 'Classwell AI',
    icon: BotMessageSquare,
    roles: ['admin', 'teacher', 'student', 'parent'],
    keywords: 'Gemini role based chatbot assistant ask school questions AI chat help',
  },
  mentor: {
    title: 'Study assistant',
    icon: Sparkles,
    roles: ['student'],
    keywords: 'AI tutor personal academic goals study help',
  },
  careers: {
    title: 'Career guidance',
    icon: Compass,
    roles: ['student', 'teacher'],
    keywords: 'career counseling goals counselor guidance',
  },
  dispatch: {
    title: 'Notification center',
    icon: BellRing,
    roles: ['admin', 'teacher', 'student', 'parent'],
    keywords:
      'preferences automatic assignments deadlines homework email push notifications bus pickup drop off weekly monthly summary reports',
  },
  budgets: {
    title: 'Financial budgets',
    icon: ChartPie,
    roles: ['admin'],
    keywords: 'budget planning estimated actual cost income expense allocation',
  },
  payouts: {
    title: 'Payroll transfers',
    icon: CalendarCheck,
    roles: ['admin'],
    keywords: 'automatic payroll payouts bank salary transfers schedule',
  },
  wallet: {
    title: 'Student wallet',
    icon: WalletCards,
    roles: ['admin', 'student'],
    keywords: 'student digital wallet funds balance fee payment',
  },
  security: {
    title: 'Sign-in security',
    icon: ShieldCheck,
    roles: ['admin', 'teacher', 'student', 'parent', 'transporter'],
    keywords: 'two factor authentication 2fa passcode OTP password recovery codes',
  },
  offline: {
    title: 'Offline library',
    icon: FolderDown,
    roles: ['student'],
    keywords: 'offline learning study materials download offline library device',
  },
  site: {
    title: 'School website',
    icon: Globe2,
    roles: ['admin'],
    keywords: 'cms website home content public publish application portal online admission',
  },
  transfers: {
    title: 'Transfers & withdrawals',
    icon: ArrowRightLeft,
    roles: ['admin'],
    keywords: 'transfer withdrawal graduate rejoin student status',
  },
  alumni: {
    title: 'Alumni',
    icon: GraduationCap,
    roles: ['admin'],
    keywords: 'graduate alumni network contact',
  },
  branches: {
    title: 'Branches',
    icon: Building2,
    roles: ['admin'],
    keywords: 'campuses branch multi school location roster',
  },
  studentlife: {
    title: 'Student life',
    icon: Medal,
    roles: ['admin', 'student', 'teacher'],
    keywords:
      'personal study planner digital portfolio share public link scholarship application extracurricular activity registration clubs achievement badges rewards library book reservations',
  },
  classroom: {
    title: 'Online classes',
    icon: Video,
    roles: ['teacher', 'student'],
    keywords: 'live video virtual classes recorded lectures recording upload',
  },
  forum: {
    title: 'Discussion forum',
    icon: MessagesSquare,
    roles: ['teacher', 'student'],
    keywords: 'student posts discussions questions replies',
  },
  transporters: {
    title: 'Transporters',
    icon: BusFront,
    roles: ['admin'],
    keywords: 'drivers transporter accounts bus route assignment',
  },
  transportReports: {
    title: 'Transport reports',
    icon: ClipboardCheck,
    roles: ['admin', 'transporter'],
    keywords: 'transport bus delay vehicle issue route reports',
  },
  tracking: {
    title: 'Bus tracking',
    icon: MapPin,
    roles: ['admin', 'parent', 'transporter'],
    keywords: 'live school bus gps transport tracking location map',
  },
  questions: {
    title: 'Question bank',
    icon: ListChecks,
    roles: ['teacher'],
    keywords: 'exam questions management answers AI generation',
  },
  papers: {
    title: 'Question papers',
    icon: FileSignature,
    roles: ['teacher'],
    keywords: 'automatic generation exam digital signature signed print answers',
  },
  syllabus: {
    title: 'Syllabus tracker',
    icon: ListTodo,
    roles: ['teacher'],
    keywords: 'syllabus progress learning outcomes completion topics',
  },
  workload: {
    title: 'Teaching workload',
    icon: ChartNoAxesCombined,
    roles: ['teacher'],
    keywords: 'teaching workload reports periods',
  },
  recommendations: {
    title: 'Learning recommendations',
    icon: Lightbulb,
    roles: ['teacher', 'student', 'parent'],
    keywords: 'progress student performance recommendations guidance',
  },
  concerns: {
    title: 'Complaints & feedback',
    icon: MessageSquareMore,
    roles: ['admin', 'student', 'parent'],
    keywords: 'issues suggestions complaint tracking feedback rating online',
  },
  consents: {
    title: 'Consent forms',
    icon: FileCheck2,
    roles: ['admin', 'parent'],
    keywords: 'digital parental consent forms approve permission slips',
  },
  safety: {
    title: 'Contacts & pickup',
    icon: ShieldCheck,
    roles: ['admin', 'parent'],
    keywords: 'emergency contact numbers pickup authorization child guardian',
  },
  alerts: {
    title: 'Absence alerts',
    icon: BellRing,
    roles: ['admin', 'parent'],
    keywords: 'attendance absent automatic sms text parent alerts',
  },
  checkin: {
    title: 'Attendance check-in',
    icon: ScanLine,
    roles: ['admin', 'teacher', 'student'],
    keywords: 'qr code biometric fingerprint passkey attendance check in',
  },
  generate: {
    title: 'Timetable generator',
    icon: CalendarCog,
    roles: ['admin'],
    keywords: 'automatic class timetable generation schedule',
  },
  substitutes: {
    title: 'Substitutes',
    icon: UserRoundCheck,
    roles: ['admin', 'teacher'],
    keywords: 'substitute teacher coverage requests timetable',
  },
  access: {
    title: 'Roles & permissions',
    icon: KeyRound,
    roles: ['admin'],
    keywords: 'custom user roles staff permissions access control accounts',
  },
  approvals: {
    title: 'Expense approvals',
    icon: ReceiptText,
    roles: ['admin', 'teacher'],
    keywords: 'finance expenditure expense requests approval workflow',
  },
  audit: {
    title: 'Audit logs',
    icon: ScrollText,
    roles: ['admin'],
    keywords: 'detailed action history activity audit log actions',
  },
  comparison: {
    title: 'Performance comparison',
    icon: ChartNoAxesCombined,
    roles: ['parent'],
    keywords: 'child progress history session grades performance attendance compare',
  },

  admissions: {
    title: 'Admissions',
    icon: UserRoundPlus,
    roles: ['admin'],
    keywords: 'admission applications enrollment students document upload tracking status',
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
    keywords: 'generate print issue awards school completion certificate graduation',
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
    keywords:
      'pay fees stripe checkout bank transfer receipt reconciliation refunds recurring automatic autopay',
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
  salaryhistory: {
    title: 'Salary payment history',
    icon: HandCoins,
    roles: ['teacher'],
    keywords: 'my pay salary payments payslips payroll wages paid pending download salary slip PDF',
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
    keywords: 'online exams tests marks results randomization shuffle',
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
    keywords: 'teacher video call appointment schedule conference',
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
    pages: [
      'classes',
      'subjects',
      'attendance',
      'timetable',
      'exams',
      'reports',
      'calendar',
      'academics',
      'generate',
      'assessment',
      'checkin',
      'labs',
      'departments',
      'learningplans',
      'seating',
      'insights',
    ],
  },
  {
    title: 'People',
    pages: [
      'students',
      'teachers',
      'parents',
      'admissions',
      'promotions',
      'transfers',
      'alumni',
      'graduates',
      'idcards',
      'certificates',
      'enrollplus',
    ],
  },
  {
    title: 'Staff',
    pages: [
      'staffattendance',
      'personnel',
      'payroll',
      'payouts',
      'leave',
      'recruitment',
      'substitutes',
      'paytools',
    ],
  },
  {
    title: 'Finance',
    pages: [
      'fees',
      'carry',
      'purchasing',
      'online',
      'reminders',
      'finance',
      'salaries',
      'approvals',
      'budgets',
      'wallet',
      'bankmatch',
      'tills',
      'quotes',
    ],
  },
  {
    title: 'Campus',
    pages: [
      'branches',
      'transport',
      'transporters',
      'tracking',
      'transportReports',
      'fleet',
      'library',
      'inventory',
      'hostel',
      'visitors',
      'studentlife',
      'gate',
      'shifts',
      'helpdesk',
      'sports',
      'canteen',
      'facilities',
      'eventsplus',
      'lostfound',
      'renewals',
      'stocks',
    ],
  },
  {
    title: 'Family support',
    pages: ['wellbeing', 'concerns', 'consents', 'alerts', 'safety', 'safeguarding', 'followups'],
  },
  {
    title: 'Administration',
    pages: [
      'notices',
      'oversight',
      'analytics',
      'network',
      'policy',
      'excel',
      'branding',
      'site',
      'access',
      'audit',
      'dispatch',
      'security',
    ],
  },
]

export interface AcademicSession {
  id: string
  name: string
  startDate: string
  endDate: string
  active: boolean
}
export interface ManagementProps extends Actions {
  refresh?: () => Promise<void>
  onPendingChange?: (pending: boolean) => void
  session: AcademicSession
}
export type Role = 'admin' | 'student' | 'teacher' | 'parent' | 'transporter'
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
  customTitle?: string
  pages?: string[]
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
  transporter?: { name: string; phone: string; onShift: boolean }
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
  driverOnly?: boolean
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
    ContactState,
    RegistryState,
    ConnectState,
    StudentlifeState,
    CheckinState,
    FacultyState,
    CareState,
    StudioState,
    TreasuryState,
    MentorState,
    DispatchState,
    TransportReportsState,
    OperationsState,
    FleetState,
    AssessmentState,
    WellbeingState,
    PersonnelState,
    PurchasingState,
    CarryState,
    GovernanceState {
  transporters?: {
    id: string
    name: string
    email: string
    phone: string
    routeIds: string[]
    enabled: boolean
    revision: number
  }[]
  assistant?: {
    enabled: boolean
    remaining: number
    actions: { kind: string; title: string }[]
    ideas?: string[]
  }
  branding?: Branding
  familyWork?: { studentId: string; coursework: Coursework[]; submissions: Submission[] }[]
  extras?: Record<string, any>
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
    approvedLeave?: { studentId: string; startDate: string; endDate: string }[]
    session: AcademicSession
    students: Omit<Student, 'email'>[]
    subjects: Subject[]
    classes: Classroom[]
    attendance: AttendanceRecord[]
    periodAttendance?: PeriodRecord[]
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
    periodAttendance?: PeriodRecord[]
    periods: Period[]
    exams: Exam[]
    gradingScales: { sessionId: string; bands: { grade: string; min: number }[] }[]
    fees: FeeRecord[]
    feeSessionId: string
    transport: StudentTransport | null
  }
  attendance?: AttendanceRecord[]
  periodAttendance?: PeriodRecord[]
  approvedLeave?: { studentId: string; startDate: string; endDate: string }[]
  supportStaff?: { id: string; name: string }[]
  supportAttendance?: TeacherAttendanceRecord[]
  supportPayroll?: PayrollRecord[]
  officeBranches?: { id: string; name: string }[]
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
  | { type: 'addTransporter' }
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
  transporter: 'Transporter',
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
  if (kind === 'network' && schoolCode) return false
  if (user.role === 'transporter')
    return (
      kind === 'dashboard' ||
      kind === 'transport' ||
      (isOfficePage(kind) && officePages[kind].roles.includes(user.role))
    )
  if (user.pages) return ['security', 'dashboard'].includes(kind) || user.pages.includes(kind)
  if (kind === 'paytools') return false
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
export function deliveryLabel(status: string) {
  return status === 'Demo' ? 'Simulated' : status
}

let clockOffset = 0
let actingRole: string | undefined
export function setActingRole(roleId?: string) {
  actingRole = roleId
}
export function serverTime() {
  return Date.now() + clockOffset
}

async function send(url: string, data?: object, method = 'GET', tag?: string) {
  let result: Response
  try {
    result = await fetch('/api/' + url, {
      method,
      headers: {
        ...schoolHeaders,
        ...(tag ? { 'If-None-Match': tag } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(actingRole ? { 'X-Classwell-Role': actingRole } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    })
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.')
  }
  const date = result.headers.get('date')
  if (date) clockOffset = Date.parse(date) - Date.now()
  return result
}

async function decode<T>(url: string, result: Response): Promise<T> {
  const body = await result.json().catch(() => null)
  if (!result.ok || !body) {
    if (result.status === 401 && url !== 'login') window.location.reload()
    throw Object.assign(new Error(body?.error || 'Something went wrong. Please try again.'), {
      status: result.status,
    })
  }
  return body
}

export async function request<T = State>(url: string, data?: object, method = 'GET'): Promise<T> {
  return decode<T>(url, await send(url, data, method))
}

// Validators live only as long as the corresponding view in this tab.
const versions = new WeakMap<State, string>()
const pending = new WeakMap<State, Promise<State>>()

async function readState(previous?: State) {
  const tag = previous && versions.get(previous)
  const response = await send('state', undefined, 'GET', tag)
  const current = response.headers.get('ETag')
  if (previous && tag && response.status === 304 && current === tag) return previous
  const state = await decode<State>('state', response)
  if (state.user && current) versions.set(state, current)
  return state
}

export function refreshState(previous?: State): Promise<State> {
  if (!previous) return readState()
  // Visibility, account, and page listeners can fire together. Only combine
  // requests queued before the fetch starts, never reuse an in-flight read.
  const queued = pending.get(previous)
  if (queued) return queued
  const next = new Promise<State>((resolve) => {
    window.setTimeout(() => {
      pending.delete(previous)
      resolve(readState(previous))
    }, 0)
  })
  pending.set(previous, next)
  return next
}
