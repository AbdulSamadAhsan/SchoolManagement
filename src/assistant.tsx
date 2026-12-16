import { useState, useRef, useEffect } from 'react'
import {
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
import './assistant.css'

type AnswerCard = { title: string; summary: string; items: string[]; page: Page }
type Mode = 'gemini' | 'school'
type Reply = {
  mode: Mode
  topic: string
  answer: string
  cards: AnswerCard[]
  notice?: string
  remaining: number
}
type Turn = { question: string; reply: Reply }
const starters: Record<Role, [LucideIcon, string][]> = {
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

export function Assistant({ school, navigate }: Actions) {
  const role = school.user.role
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
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<Mode>()
  const [error, warn] = useState('')
  const [remaining, setRemaining] = useState(school.assistant?.remaining || 0)
  const enabled = !!school.assistant?.enabled
  const input = useRef<HTMLTextAreaElement>(null)
  const latest = useRef<HTMLDivElement>(null)
  const scrollBox = useRef<HTMLDivElement>(null)
  const busy = !!pending
  function clear() {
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
          previousTopic: turns.at(-1)?.reply.topic,
          ...(isParent ? { studentId: child } : {}),
          ...(role === 'teacher' ? { subjectId: subject, classId: group } : {}),
        },
        'POST',
      )
      setTurns((items) => [...items.slice(-11), { question, reply: data }])
      setRemaining(data.remaining)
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
            {roles[role]} · {schoolYear(school)}
          </p>
        </div>
        <button className="secondary" disabled={busy || (!turns.length && !draft)} onClick={clear}>
          <MessageSquarePlus />
          New chat
        </button>
      </div>
      <section className="panel cw-ai-chat">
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
        {blank ? (
          <div className="cw-ai-intro">
            <div className="cw-ai-emblem">
              <BotMessageSquare size={31} />
              <Sparkles size={21} />
            </div>
            <h2>What would you like to know?</h2>
            <p>
              {validChild
                ? 'Choose a question to get started or write your own.'
                : students.length
                  ? 'Choose a child above to see their records.'
                  : 'Ask your school to link your child to your parent account.'}
            </p>
            <div className="cw-ai-ideas">
              {starters[role].map(([Icon, text]) => (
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
              <div className="cw-ai-turn" key={i} ref={!busy && i === turns.length - 1 ? latest : undefined}>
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
          <div className="cw-ai-box">
            <textarea
              aria-label="Your question"
              ref={input}
              rows={2}
              placeholder="Ask a question…"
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
                {enabled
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
            School only keeps your question in Classwell. Leaving this page clears the chat.
          </p>
        </div>
      </section>
    </div>
  )
}
