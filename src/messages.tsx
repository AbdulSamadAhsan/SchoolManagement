import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, LockKeyhole, MessageCircle, RefreshCw, Search, Send } from 'lucide-react'
import { request, type Actions } from './model'
import { Avatar, Empty } from './ui'
import './messages.css'

interface Note {
  id: string
  sender: 'teacher' | 'parent' | 'student'
  body: string
  time: string
}
export interface Conversation {
  contactId: string
  name: string
  avatar?: string
  studentId: string
  studentName: string
  className: string
  unread: number
  latest?: Note
}
interface Thread {
  messages: Note[]
  previous: string | null
}
export interface MessagesState {
  conversations?: Conversation[]
}

const threadId = (contact: Conversation) => contact.contactId + '/' + contact.studentId
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function Portrait({ contact }: { contact: Conversation }) {
  return (
    <Avatar
      size={37}
      person={{ id: contact.contactId, name: contact.name, avatar: contact.avatar, email: '' }}
    />
  )
}

// While the contact list only needs short previews, every open thread loads
// verified full messages. Keep earlier pages in view when new messages arrive.
function mergeLatest(current: Thread, latest: Thread) {
  const start = current.messages.findIndex((m) => m.id === latest.messages[0]?.id)
  if (start < 1) return latest
  return { previous: current.previous, messages: [...current.messages.slice(0, start), ...latest.messages] }
}

interface ChatProps extends Pick<Actions, 'school' | 'write'> {
  endpoint: 'messages' | 'chat'
  contact: Conversation
  back: () => void
  refreshButton: React.ReactNode
  draft: string
  setDraft: (value: string) => void
}

function Chat({ school, write, contact, back, refreshButton, draft, setDraft, endpoint }: ChatProps) {
  const [thread, setThread] = useState<Thread>({ messages: [], previous: null })
  const [attempt, setAttempt] = useState(0)
  const [historyError, setHistoryError] = useState('')
  const [sendError, setSendError] = useState('')
  const [sending, setSending] = useState(false)
  const [older, setOlder] = useState(false)
  const [marking, setMarking] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const offset = useRef<number | null>(null)
  const latestId = contact.latest?.id
  const loadedId = thread.messages.at(-1)?.id
  const markRead = useEffectEvent(async (id: string) => {
    if (!contact.unread || document.hidden || marking) return
    setMarking(true)
    try {
      await write(endpoint + '/' + id, { read: true }, 'PATCH')
    } catch (err) {
      setHistoryError((err as Error).message)
    } finally {
      setMarking(false)
    }
  })

  useEffect(() => {
    if (!latestId) return
    let current = true
    setHistoryError('')
    request<Thread>(endpoint + '/' + latestId)
      .then((page) => {
        if (!current) return
        setThread((prev) => mergeLatest(prev, page))
      })
      .catch((error) => {
        if (current) setHistoryError(error.message)
      })
    return () => {
      current = false
    }
  }, [latestId, attempt, endpoint])

  // A background tab can finish its request while hidden. Acknowledge the
  // displayed page only when it is visible, and never mark a newer note.
  useEffect(() => {
    if (!loadedId || loadedId !== latestId || !contact.unread) return
    const visible = () => void markRead(loadedId)
    if (!document.hidden) visible()
    else document.addEventListener('visibilitychange', visible, { once: true })
    return () => document.removeEventListener('visibilitychange', visible)
  }, [latestId, loadedId, contact.unread, attempt])

  useLayoutEffect(() => {
    const box = list.current
    if (!box) return
    box.scrollTop = box.scrollHeight - (offset.current || 0)
    offset.current = null
  }, [thread])

  async function loadEarlier() {
    if (!thread.previous || older) return
    setOlder(true)
    setHistoryError('')
    try {
      const page = await request<Thread>(endpoint + '/' + thread.previous)
      if (list.current) offset.current = list.current.scrollHeight - list.current.scrollTop
      setThread((current) =>
        current.previous === thread.previous
          ? {
              previous: page.previous,
              messages: [...page.messages, ...current.messages],
            }
          : current,
      )
    } catch (err) {
      setHistoryError((err as Error).message)
    } finally {
      setOlder(false)
    }
  }

  const allowed = !!draft.trim() && !sending && !marking
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!allowed) return
    setSending(true)
    setSendError('')
    try {
      const { contactId, studentId } = contact
      await write(endpoint, { contactId, studentId, body: draft.trim() })
      setDraft('')
    } catch (err) {
      setSendError((err as Error).message)
    } finally {
      setSending(false)
    }
  }
  return (
    <section className="chat-room" aria-label="Conversation">
      <div className="chat-heading">
        <button className="icon-btn chat-back" aria-label="Back to contacts" onClick={back}>
          <ArrowLeft size={18} />
        </button>
        <Portrait contact={contact} />
        <div className="chat-about">
          <h2>{contact.name}</h2>
          <small>
            {endpoint === 'messages' ? contact.studentName : contact.contactId} · {contact.className}
          </small>
        </div>
        {refreshButton}
      </div>
      <div className="chat-history" ref={list}>
        {thread.previous && (
          <button className="text-btn chat-earlier" disabled={older} onClick={loadEarlier}>
            {older ? 'Loading…' : 'Show earlier messages'}
          </button>
        )}
        {!latestId ? (
          <div className="empty">
            <span className="entry-icon tone mint">
              <LockKeyhole size={19} />
            </span>
            <b>Private conversation</b>
            <span>
              Send {contact.name} a message{endpoint === 'messages' ? ' about ' + contact.studentName : ''}.
            </span>
          </div>
        ) : (
          <div role="log" aria-label="Message history" aria-live="polite">
            {thread.messages.map((note, i) => {
              const mine = school.user.role === note.sender
              const date = new Date(note.time)
              const newDay = !i || day.format(date) !== day.format(new Date(thread.messages[i - 1].time))
              return (
                <div className={mine ? 'chat-outgoing' : 'chat-incoming'} key={note.id}>
                  {newDay && <div className="chat-day">{day.format(date)}</div>}
                  <div className="chat-bubble">
                    <span className="sr-only">{mine ? 'You' : contact.name} </span>
                    <p>{note.body}</p>
                    <time dateTime={note.time}>{clock.format(date)}</time>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {loadedId !== latestId && !historyError && <small role="status">Loading messages…</small>}
      </div>
      {historyError && (
        <div className="chat-error" role="alert">
          {historyError}
          <button className="text-btn" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {sendError && (
        <div className="chat-error" role="alert">
          {sendError}
        </div>
      )}
      <form className="chat-form" onSubmit={send}>
        <div>
          <textarea
            aria-label="Message"
            rows={2}
            placeholder="Write a message…"
            maxLength={2000}
            value={draft}
            disabled={sending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          {draft.length > 1700 && <small>{draft.length} / 2,000</small>}
        </div>
        <button className="primary" type="submit" aria-label="Send message" disabled={!allowed}>
          <Send />
          <span>{sending ? 'Sending…' : 'Send'}</span>
        </button>
      </form>
    </section>
  )
}

export function Messages({
  school,
  write,
  refresh,
  studentChat = false,
}: Actions & { refresh: () => Promise<void>; studentChat?: boolean }) {
  const contacts = (studentChat ? school.chats : school.conversations) || []
  const teacher = school.user.role === 'teacher'
  const audience = teacher ? (studentChat ? 'student' : 'parent') : 'teacher'
  const [selected, select] = useState('')
  const [query, search] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const contact = contacts.find((c) => threadId(c) === selected)
  const term = query.toLowerCase().trim()
  const visible = contacts.filter((c) =>
    [c.name, c.studentName, c.className, c.studentId, c.contactId].some((v) =>
      v.toLowerCase().includes(term),
    ),
  )
  async function reload() {
    setRefreshing(true)
    setError('')
    try {
      await refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setRefreshing(false)
    }
  }
  const refreshButton = (
    <button
      type="button"
      className="icon-btn chat-refresh"
      title="Refresh messages"
      aria-label="Refresh messages"
      disabled={refreshing}
      onClick={reload}
    >
      <RefreshCw size={17} />
    </button>
  )
  return (
    <>
      {error && (
        <div role="alert" className="chat-error">
          {error}
        </div>
      )}
      <div className={'panel inbox' + (contact ? ' chat-open' : '')}>
        <section className="chat-contacts">
          <div className="chat-tools">
            <div className="chat-heading">
              <h2>
                {teacher ? (studentChat ? 'Students' : 'Parents') : 'Teachers'}
                <span className="counter">{contacts.length}</span>
              </h2>
              {!contact && refreshButton}
            </div>
            {contacts.length > 0 && (
              <label className="filter-search">
                <Search size={17} />
                <input
                  type="search"
                  aria-label="Search contacts"
                  placeholder="Search by name or class"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            )}
          </div>
          <div className="chat-list">
            {visible.map((c) => (
              <button
                key={threadId(c)}
                type="button"
                aria-pressed={selected === threadId(c)}
                className="chat-item"
                onClick={() => select(threadId(c))}
              >
                <Portrait contact={c} />
                <span className="chat-label">
                  <b>{c.name}</b>
                  <small>
                    {studentChat ? c.contactId : c.studentName} · {c.className}
                  </small>
                  {c.latest && (
                    <small>
                      {c.latest.sender === school.user.role ? 'You · ' : ''}
                      {c.latest.body}
                    </small>
                  )}
                </span>
                {c.unread > 0 && (
                  <span className="chat-count">
                    {c.unread}
                    <span className="sr-only"> unread</span>
                  </span>
                )}
              </button>
            ))}
            {!contacts.length ? (
              <Empty
                title={'No ' + audience + 's available'}
                hint={
                  studentChat
                    ? teacher
                      ? 'Students need a login and a class that offers one of your subjects.'
                      : 'Teachers need a login and a subject linked to your class.'
                    : teacher
                      ? 'Parents need a login and a child in a class that offers one of your subjects.'
                      : 'Teachers need a login and a subject linked to your child’s class.'
                }
              />
            ) : (
              !visible.length && (
                <Empty title="No matching contacts">
                  <button className="text-btn" onClick={() => search('')}>
                    Clear search
                  </button>
                </Empty>
              )
            )}
          </div>
        </section>
        {contact ? (
          <Chat
            key={selected}
            endpoint={studentChat ? 'chat' : 'messages'}
            school={school}
            write={write}
            contact={contact}
            back={() => select('')}
            refreshButton={refreshButton}
            draft={drafts[selected] || ''}
            setDraft={(value) => setDrafts((old) => ({ ...old, [selected]: value }))}
          />
        ) : (
          <div className="empty chat-start">
            <span className="entry-icon tone mint">
              <MessageCircle size={23} />
            </span>
            <b>{contacts.length ? 'Select a ' + audience : 'No conversations yet'}</b>
            <span>
              {contacts.length
                ? studentChat
                  ? 'Only you and the selected contact can read your messages.'
                  : 'Each student has a separate private conversation.'
                : 'New contacts will appear here when available.'}
            </span>
          </div>
        )}
      </div>
    </>
  )
}
