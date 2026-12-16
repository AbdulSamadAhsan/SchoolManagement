import { useState, useRef, useEffect } from 'react'
import {
  Mic,
  Square,
  ArrowUpRight,
  ArrowRight,
  Banknote,
  BookOpenCheck,
  BotMessageSquare,
  ChartNoAxesCombined,
  CalendarClock,
  ClipboardCheck,
  GraduationCap,
  Landmark,
  LockKeyhole,
  MessageSquarePlus,
  Send,
  Sparkles,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { accessible, compare, request, roles, schoolYear, type Actions, type Role, type Page } from './model'
import { ActionEditor, Shortcuts, actionForm, type Draft, type Form } from './assistant-actions'
import './assistant.css'

type AnswerCard = { title: string; summary: string; items: string[]; page: Page }
type Mode = 'gemini' | 'school'
type Reply = {
  action?: Form
  suggestedAction?: string
  mode: Mode
  topic: string
  answer: string
  cards: AnswerCard[]
  notice?: string
  remaining: number
}
type Turn = { question: string; reply: Reply }
const starters: Partial<Record<Role, [LucideIcon, string][]>> = {
  admin: [
    [Banknote, 'How much is outstanding in fees this session?'],
    [ClipboardCheck, 'How is attendance today?'],
    [Landmark, 'Compare income and expenses'],
    [UsersRound, 'How many students are enrolled?'],
  ],
  teacher: [
    [UsersRound, 'Which students could use extra support?'],
    [BookOpenCheck, 'Which assignments need my attention?'],
    [ChartNoAxesCombined, 'Summarize exam results'],
    [CalendarClock, 'Show my teaching timetable'],
  ],
  student: [
    [GraduationCap, 'What should I revise for my next exam?'],
    [BookOpenCheck, 'What homework is due soon?'],
    [ClipboardCheck, 'What is my attendance rate?'],
    [CalendarClock, 'Show my class timetable'],
  ],
  parent: [
    [ChartNoAxesCombined, 'Has my child improved since last session?'],
    [ClipboardCheck, 'How is my child’s attendance?'],
    [Banknote, 'Are there outstanding fees?'],
    [BookOpenCheck, 'Which assignments are coming up?'],
  ],
}
const destinations: Partial<Record<Page, string>> = {
  timetable: 'Timetable',
  branding: 'School branding',
  audit: 'Audit logs',
  approvals: 'Expense approvals',
  assessment: 'Exam review',
  reports: 'Report cards',
  wellbeing: 'Health & wellbeing',
  hostel: 'Hostel',
  oversight: 'School overview',
  library: 'Library',
  inventory: 'Inventory',
  purchasing: 'Purchasing',
  fleet: 'Fleet & trips',
  transport: 'Transport',
  transportReports: 'Transport reports',
  personnel: 'Employee records',
  recruitment: 'Recruitment',
  visitors: 'Visitors',
  calendar: 'School calendar',
  notices: 'Notice board',
  leave: 'Leave',
  childleave: 'Child leave',
  safety: 'Contacts & pickup',
  online: 'Online payments',
  staffattendance: 'Teacher attendance',
  studentlife: 'Student life',
  students: 'Students',
  teachers: 'Teachers',
  parents: 'Parents',
  classes: 'Classes',
  subjects: 'Subjects',
  fees: 'Fees',
  attendance: 'Attendance',
  analytics: 'Reports & analytics',
  finance: 'Income & expenses',
  admissions: 'Admissions',
  payroll: 'Payroll',
  exams: 'Exams',
  results: 'Results & report cards',
  schedule: 'Timetable',
  myattendance: 'Attendance history',
  myfees: 'Fees & receipts',
  diary: 'Schoolwork',
  family: 'Family records',
  homework: 'Homework & assignments',
  comparison: 'Performance comparison',
  progress: 'Progress',
  marks: 'Exam marks',
  register: 'Student attendance',
}

function Results({ reply, school, navigate }: { reply: Reply } & Pick<Actions, 'school' | 'navigate'>) {
  return (
    <div className="cw-ai-reply">
      {reply.notice && (
        <p role="status" className="cw-ai-note">
          {reply.notice} Showing school-only answers.
        </p>
      )}
      {reply.cards.map((card) => (
        <section key={card.page + card.title} className="cw-ai-record">
          <div className="cw-ai-source">
            <LockKeyhole /> School records
          </div>
          <h3>{card.title}</h3>
          <p>{card.summary}</p>
          {!!card.items.length && (
            <ul>
              {card.items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          )}
          {destinations[card.page] && accessible(school.user, card.page) && (
            <button className="text-btn" onClick={() => navigate(card.page)}>
              Open {destinations[card.page]}
              <ArrowRight />
            </button>
          )}
        </section>
      ))}
      {reply.answer && (
        <div className="cw-ai-answer">
          <div className="cw-ai-source">
            {reply.mode === 'gemini' ? (
              <>
                <Sparkles />
                Gemini guidance
              </>
            ) : (
              <>
                <BotMessageSquare />
                Classwell
              </>
            )}
          </div>
          <p dir="auto">{reply.answer}</p>
        </div>
      )}
    </div>
  )
}

const languages = {
  English: 'en-US',
  Urdu: 'ur-PK',
  Arabic: 'ar-SA',
  Spanish: 'es-ES',
  French: 'fr-FR',
  Hindi: 'hi-IN',
}
type Language = keyof typeof languages
type Dictation = {
  lang: string
  start: () => void
  abort: () => void
  stop: () => void
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onend: () => void
  onerror: () => void
}
export function Assistant({ school, navigate, write }: Actions) {
  const role = school.user.role
  const readOnly = !!school.officeAccess
  const suggestions = readOnly
    ? school.assistant?.ideas?.slice(0, 4).map((idea): [LucideIcon, string] => [ClipboardCheck, idea])
    : starters[role]
  const isParent = role === 'parent'
  const students = isParent ? [...school.students].sort(compare) : []
  const [child, selectChild] = useState(isParent && students.length === 1 ? students[0].id : '')
  const [subject, selectSubject] = useState('')
  const [group, selectClass] = useState('')
  const subjects = school.teaching?.subjects.filter((s) => s.classIds.length).sort(compare) || []
  const classes =
    school.teaching?.classes
      .filter((c) => !subject || subjects.find((s) => s.id === subject)?.classIds.includes(c.id))
      .sort(compare) || []
  const validChild = !isParent || students.some((s) => s.id === child)
  const [language, setLanguage] = useState<Language | ''>('')
  const recognition = useRef<Dictation | null>(null)
  const [listening, listen] = useState(false)
  const web = window as Window & {
    SpeechRecognition?: new () => Dictation
    webkitSpeechRecognition?: new () => Dictation
  }
  const Speech = web.SpeechRecognition || web.webkitSpeechRecognition
  function abortVoice() {
    const active = recognition.current
    recognition.current = null
    active?.abort()
    listen(false)
  }
  useEffect(
    () => () => {
      const active = recognition.current
      recognition.current = null
      active?.abort()
    },
    [child, subject, group],
  )
  function dictate() {
    if (!Speech) return
    if (recognition.current) {
      recognition.current.stop()
      return
    }
    warn('')
    try {
      const capture = new Speech()
      recognition.current = capture
      capture.lang = language ? languages[language] : navigator.language
      capture.onresult = (e) => {
        if (recognition.current !== capture) return
        const phrase = e.results[0]?.[0]?.transcript || ''
        setDraft((current) => (current + ' ' + phrase).trim().slice(0, 600))
        input.current?.focus()
      }
      capture.onerror = () => {
        if (recognition.current === capture)
          warn('Could not hear speech. Check microphone access or type your question.')
      }
      capture.onend = () => {
        if (recognition.current === capture) {
          recognition.current = null
          listen(false)
        }
      }
      listen(true)
      capture.start()
    } catch {
      abortVoice()
      warn('Voice input is unavailable. Type your question instead.')
    }
  }
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [action, setAction] = useState<Draft>()
  const [pending, setPending] = useState<Mode>()
  const [error, warn] = useState('')
  const [remaining, setRemaining] = useState(school.assistant?.remaining || 0)
  const enabled = !!school.assistant?.enabled
  const input = useRef<HTMLTextAreaElement>(null)
  const latest = useRef<HTMLDivElement>(null)
  const scrollBox = useRef<HTMLDivElement>(null)
  const busy = !!pending || listening
  const scope = isParent
    ? { studentId: child }
    : role === 'teacher'
      ? { subjectId: subject, classId: group }
      : {}
  const tools =
    school.assistant?.actions?.filter((t) => t.kind !== 'transfer' || school.online?.transfer) || []
  function clear() {
    abortVoice()
    setAction(undefined)
    setDraft('')
    setTurns([])
    warn('')
  }
  function fill(text: string) {
    setDraft(text)
    warn('')
    input.current?.focus()
  }
  useEffect(() => {
    setRemaining(school.assistant?.remaining ?? 0)
  }, [school.assistant])
  useEffect(() => {
    const log = scrollBox.current
    if (log && latest.current) log.scrollTop = latest.current.offsetTop
  }, [turns, pending])
  useEffect(() => {
    if (!validChild) clear()
  }, [validChild])
  async function choose(kind: string) {
    if (busy || !validChild) return
    warn('')
    setPending('school')
    try {
      const form = await actionForm(kind, '', scope)
      setAction({ form, question: '', scope })
    } catch (err) {
      warn((err as Error).message)
    } finally {
      setPending(undefined)
    }
  }
  function completed(form: Form, review: NonNullable<Form['review']>) {
    if (!action) return
    const { kind, title, fields } = form
    const items = review.rows
      .filter(([label]) =>
        [
          'Student',
          'Attendance',
          'Payment amount',
          'Balance after payment',
          'Amount sent',
          'Request',
          'Status',
          'Exam',
          'Class',
          'Date',
          'Marks',
          'Class register',
        ].includes(label),
      )
      .map(([label, value]) => label + ' · ' + value)
    if (kind === 'attendance' && !items.some((line) => line.startsWith('Class register'))) {
      const entry = review.rows.find(([label]) => label.includes('STU-'))
      if (entry) items.push(entry.join(' · '))
    }
    const collection = fields.find((f) => f.name === 'collection')?.value as Page | undefined
    const pages: Record<string, Page> = {
      attendance: role === 'teacher' ? 'register' : 'attendance',
      staffAttendance: 'staffattendance',
      marks: role === 'teacher' ? 'marks' : 'exams',
      decideLeave: 'leave',
      applyLeave: isParent ? 'childleave' : 'leave',
      cancelLeave: isParent ? 'childleave' : 'leave',
      payment: 'fees',
      transfer: 'online',
      records: collection || 'students',
      contact: 'safety',
      studyPlan: 'studentlife',
    }
    const question = title
    const reply: Reply = {
      mode: 'school',
      topic: 'general',
      remaining,
      answer: '',
      cards: [{ title: 'Saved', summary: review.success, items, page: pages[kind] }],
    }
    setTurns((items) => [...items.slice(-11), { question, reply }])
    if (action.question) setDraft('')
    setAction(undefined)
  }
  async function submit(mode: Mode) {
    const question = draft.trim()
    if (!question || !validChild || busy) return
    setPending(mode)
    warn('')
    try {
      const data = await request<Reply>(
        'assistant',
        {
          question,
          mode,
          ...(language ? { language } : {}),
          previousTopic: turns.at(-1)?.reply.topic,
          ...(isParent ? { studentId: child } : {}),
          ...(role === 'teacher' ? { subjectId: subject, classId: group } : {}),
        },
        'POST',
      )
      setRemaining(data.remaining)
      if (data.action || data.suggestedAction) {
        const form = data.action ?? (await actionForm(data.suggestedAction!, question, scope))
        setAction({ form, question, scope })
        return
      }
      setTurns((items) => [...items.slice(-11), { question, reply: data }])
      setDraft('')
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setPending(undefined)
    }
  }
  const blank = !turns.length && !busy
  const disabled = busy || !validChild || !draft.trim()
  return (
    <div className="cw-ai">
      <div className="page-head">
        <div>
          <h1>Classwell AI</h1>
          <p className="date">
            {school.user.customTitle || roles[role]} · {schoolYear(school)}
          </p>
        </div>
        <button
          className="secondary"
          disabled={busy || !!action || (!turns.length && !draft)}
          onClick={clear}
        >
          <MessageSquarePlus />
          New chat
        </button>
      </div>
      <section className="panel cw-ai-chat">
        {action ? (
          <ActionEditor draft={action} write={write} cancel={() => setAction(undefined)} saved={completed} />
        ) : (
          <>
            {(isParent || role === 'teacher') && (
              <div className="cw-ai-context">
                {isParent ? (
                  <label>
                    Child
                    <select
                      aria-label="Child"
                      value={child}
                      disabled={busy || !students.length}
                      onChange={(e) => {
                        clear()
                        selectChild(e.target.value)
                      }}
                    >
                      <option value="" disabled>
                        {students.length ? 'Choose a child' : 'No linked students'}
                      </option>
                      {students.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {s.id}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <label>
                      Subject
                      <select
                        aria-label="Subject"
                        value={subject}
                        disabled={busy}
                        onChange={(e) => {
                          clear()
                          selectSubject(e.target.value)
                          selectClass('')
                        }}
                      >
                        <option value="">All my subjects</option>
                        {subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Class
                      <select
                        aria-label="Class"
                        value={group}
                        disabled={busy}
                        onChange={(e) => {
                          clear()
                          selectClass(e.target.value)
                        }}
                      >
                        <option value="">All linked classes</option>
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </div>
            )}
            {!!tools.length && <Shortcuts items={tools} disabled={busy || !validChild} choose={choose} />}
            {blank ? (
              <div className="cw-ai-intro">
                <div className="cw-ai-emblem">
                  <BotMessageSquare size={31} />
                  <Sparkles size={21} />
                </div>
                <h2>How can I help?</h2>
                <p>
                  {readOnly
                    ? 'Ask for a read-only summary of records available to your active role.'
                    : validChild
                      ? 'Ask a question or choose an action above. You’ll review any changes before saving.'
                      : students.length
                        ? 'Choose a child above to see their records.'
                        : 'Ask your school to link your child to your parent account.'}
                </p>
                <div className="cw-ai-ideas">
                  {suggestions?.map(([Icon, text]) => (
                    <button key={text} disabled={!validChild} onClick={() => fill(text)}>
                      <Icon size={20} />
                      <span>{text}</span>
                      <ArrowUpRight size={16} />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="cw-ai-log" role="log" aria-label="Conversation" ref={scrollBox} tabIndex={0}>
                {turns.map(({ question, reply }, i) => (
                  <div
                    className="cw-ai-turn"
                    key={i}
                    ref={!busy && i === turns.length - 1 ? latest : undefined}
                  >
                    <p dir="auto" className="cw-ai-question">
                      {question}
                    </p>
                    <Results reply={reply} school={school} navigate={navigate} />
                  </div>
                ))}
                {busy && (
                  <div className="cw-ai-turn" ref={latest}>
                    <p className="cw-ai-question" dir="auto">
                      {draft}
                    </p>
                    <div role="status" className="cw-ai-source">
                      <BotMessageSquare />
                      {pending === 'gemini' ? 'Asking Gemini…' : 'Checking school records…'}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="cw-ai-compose">
              {error && (
                <div className="error" role="alert">
                  {error}
                </div>
              )}
              <div className="cw-language">
                <select
                  disabled={busy}
                  aria-label="Voice and Gemini language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as Language | '')}
                >
                  <option value="">Automatic language</option>
                  {Object.keys(languages).map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
                {Speech ? (
                  <button className="text-btn" disabled={!!pending || !validChild} onClick={dictate}>
                    {listening ? (
                      <>
                        <Square size={15} />
                        Stop listening
                      </>
                    ) : (
                      <>
                        <Mic size={16} />
                        Dictate
                      </>
                    )}
                  </button>
                ) : (
                  <small>Voice input unavailable in this browser</small>
                )}
                {Speech && (
                  <small>Browser voice services may process audio. Review text before sending.</small>
                )}
              </div>
              <div className="cw-ai-box">
                <textarea
                  aria-label="Your question"
                  ref={input}
                  rows={2}
                  placeholder={
                    readOnly ? 'Ask about your assigned tools…' : 'Ask a question or describe a change…'
                  }
                  maxLength={600}
                  disabled={busy || !validChild}
                  value={draft}
                  onChange={(e) => {
                    warn('')
                    setDraft(e.target.value)
                  }}
                />
                <div className="cw-ai-actions">
                  <small>
                    {readOnly
                      ? 'Read-only access'
                      : enabled
                        ? remaining
                          ? remaining + ' Gemini question' + (remaining === 1 ? '' : 's') + ' left today'
                          : 'Gemini limit reached for today'
                        : 'Gemini is not configured'}
                  </small>
                  <button className="secondary" disabled={disabled} onClick={() => submit('school')}>
                    <LockKeyhole />
                    School only
                  </button>
                  {enabled && (
                    <button
                      className="primary"
                      disabled={disabled || !remaining}
                      onClick={() => submit('gemini')}
                    >
                      <Send />
                      Ask Gemini
                    </button>
                  )}
                </div>
              </div>
              <p className="cw-ai-privacy">
                {enabled
                  ? 'Ask Gemini sends your question, role and previous topic to Google. Omit names and private details. Check AI answers against your records. '
                  : ''}
                {readOnly
                  ? 'Only your active role’s tools are included.'
                  : 'Use School only for names and record changes.'}{' '}
                Leaving this page clears the chat.
              </p>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
