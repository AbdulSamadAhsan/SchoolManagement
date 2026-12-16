import {
  VideoDrafts,
  VideoInput,
  VideoPlayer,
  videoSize,
  withVideo,
  type Clip,
  type PrivateVideo,
} from './studio-video'
import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Clapperboard,
  Film,
  LockKeyhole,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  Video,
} from 'lucide-react'
import { request, serverTime, type Actions, type Write } from './model'
import { SubmitForm } from './forms'
import { Empty, Modal } from './ui'
import './connect.css'
export { Tracking } from './connect-tracking'
import type { Bus } from './connect-tracking'

type Audience = { classId: string; subjectId: string }
type Group = Audience & { className: string; subjectName: string }
type Lesson = Audience & {
  id: string
  title: string
  notes: string
  startsAt: string
  endsAt: string
  room: string
  recording: string
  video?: PrivateVideo
  teacher: string
  revision: number
}
type Post = {
  id: string
  createdAt: string
  author: string
  role: 'student' | 'teacher'
  mine: boolean
}
type Discussion = Audience & Post & { title: string; locked: boolean; revision: number; replies: number }
type Reply = Post & { body: string }
type Thread = { body: string; replies: Reply[]; previous: string | null }
interface Learning {
  groups: Group[]
  lessons: Lesson[]
  discussions: Discussion[]
  session: { id: string; name: string }
}
export interface ConnectState {
  connect?: Partial<Learning> & { buses?: Bus[] }
}
type Props = Actions & { refresh: () => Promise<void> }
const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
function time(value: string) {
  return format.format(new Date(value))
}
function localTime(value?: string) {
  const d = value ? new Date(value) : new Date(serverTime())
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const key = (g: Audience) => g.classId + '/' + g.subjectId
const audience = (g: Group) => g.className + ' · ' + g.subjectName

function useRefresh(refresh: Props['refresh']) {
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    function update() {
      if (document.hidden || document.querySelector('dialog')) return
      refresh()
        .then(() => {
          if (active) setError('')
        })
        .catch((e) => {
          if (active) setError(e.message)
        })
    }
    const timer = window.setInterval(update, 30000)
    document.addEventListener('visibilitychange', update)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [refresh])
  return error
}

function AudiencePicker({
  groups,
  selected,
  locked = false,
}: {
  groups: Group[]
  selected: string
  locked?: boolean
}) {
  return (
    <label>
      Class and subject
      <select
        name="group"
        defaultValue={selected || (groups.length === 1 ? key(groups[0]) : '')}
        disabled={locked}
        required
      >
        <option value="">Choose a class and subject</option>
        {groups.map((g) => (
          <option key={key(g)} value={key(g)}>
            {audience(g)}
          </option>
        ))}
      </select>
    </label>
  )
}
function Filters({
  groups,
  selected,
  onSelect,
  query,
  search,
}: {
  groups: Group[]
  selected: string
  onSelect: (s: string) => void
  query: string
  search: (s: string) => void
}) {
  return (
    <>
      <label className="filter-search">
        <Search size={16} />
        <input
          type="search"
          aria-label="Search by title"
          placeholder="Search by title"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <select
        value={selected}
        onChange={(e) => onSelect(e.target.value)}
        aria-label="Filter by class and subject"
      >
        <option value="">All classes and subjects</option>
        {groups.map((g) => (
          <option key={key(g)} value={key(g)}>
            {audience(g)}
          </option>
        ))}
      </select>
    </>
  )
}
type LessonDialog = { kind: 'live' | 'recording'; lesson?: Lesson }
function LessonForm({
  dialog,
  groups,
  selected,
  sessionId,
  write,
  close,
}: {
  dialog: LessonDialog
  groups: Group[]
  selected: string
  sessionId: string
  write: Write
  close: () => void
}) {
  const { lesson, kind } = dialog
  const live = kind === 'live'
  const [clip, setClip] = useState<Clip>(lesson?.video ? 'retain' : undefined)
  const [progress, setProgress] = useState<number>()
  const duration = lesson && live ? (Date.parse(lesson.endsAt) - Date.parse(lesson.startsAt)) / 60000 : 45
  const heading = lesson ? 'Edit lesson' : live ? 'Schedule class' : 'Add recording'
  return (
    <Modal
      close={progress === undefined ? close : (event?: { preventDefault(): void }) => event?.preventDefault()}
      title={heading}
    >
      <SubmitForm
        disabled={clip === 'empty'}
        close={progress === undefined ? close : undefined}
        submit={lesson ? 'Save changes' : live ? 'Schedule class' : 'Publish recording'}
        onSave={async (data) => {
          const [classId, subjectId] = (lesson ? key(lesson) : String(data.get('group'))).split('/')
          await withVideo(clip, lesson?.video, String(data.get('title')), setProgress, async (videoId) => {
            await write(
              lesson ? 'lessons/' + lesson.id : 'lessons',
              {
                sessionId,
                classId,
                subjectId,
                kind,
                revision: lesson?.revision,
                title: data.get('title'),
                notes: data.get('notes'),
                videoId,
                recording: String(data.get('recording') || '').trim(),
                ...(live && {
                  timeZone: zone,
                  startsAt: new Date(String(data.get('start'))).toISOString(),
                  minutes: Number(data.get('minutes')),
                  room: String(data.get('room') || '').trim(),
                }),
              },
              lesson ? 'PATCH' : 'POST',
              lesson ? 'Lesson updated' : live ? 'Class scheduled' : 'Recording published',
            )
          })
          close()
        }}
      >
        <AudiencePicker groups={groups} selected={lesson ? key(lesson) : selected} locked={!!lesson} />
        <label>
          Lesson title
          <input name="title" data-focus defaultValue={lesson?.title} required maxLength={120} />
        </label>
        {live && (
          <>
            <label>
              Start time
              <input name="start" type="datetime-local" required defaultValue={localTime(lesson?.startsAt)} />
              <small>Local time in {zone}. Keep the current time to start now.</small>
            </label>
            <label>
              Duration
              <select name="minutes" defaultValue={duration}>
                {[15, 20, 30, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n} minutes
                  </option>
                ))}
              </select>
            </label>
            <label>
              Meeting link (optional)
              <input
                type="url"
                name="room"
                maxLength={1800}
                defaultValue={lesson?.room}
                placeholder="https://…"
              />
              <small>
                Leave blank for a unique Jitsi room. The host may need to sign in. Students can join 10
                minutes before class.
              </small>
            </label>
          </>
        )}
        <VideoInput
          original={lesson?.video}
          live={live}
          recording={lesson?.recording}
          clip={clip}
          setClip={setClip}
          progress={progress}
        />
        <label>
          Description (optional)
          <input name="notes" defaultValue={lesson?.notes} maxLength={400} />
        </label>
      </SubmitForm>
    </Modal>
  )
}

function Player({ lesson, close }: { lesson: Lesson; close: () => void }) {
  const url = new URL(lesson.recording)
  const [failed, setFailed] = useState(false)
  return (
    <Modal title="Recorded lecture" close={close} wide>
      <div className="connect-player">
        <h3>{lesson.title}</h3>
        <video controls preload="none" playsInline src={lesson.recording} onError={() => setFailed(true)} />
        {failed && <small>Playback is unavailable here. Open the recording on its host.</small>}
        <div className="connect-actions">
          <a className="primary" href={lesson.recording} target="_blank" rel="noopener noreferrer">
            Open recording <ArrowUpRight size={16} />
          </a>
          <a className="secondary" href={lesson.recording} target="_blank" rel="noopener noreferrer" download>
            Download
          </a>
        </div>
        <small>Hosted by {url.hostname}. Download availability depends on the video provider.</small>
      </div>
    </Modal>
  )
}

export function Classroom({ school, write, refresh }: Props) {
  const { groups = [], lessons = [], session } = school.connect || {}
  const teacher = school.user.role === 'teacher'
  const [selected, select] = useState('')
  const [query, search] = useState('')
  const [dialog, open] = useState<LessonDialog>()
  const [recordings, tab] = useState(false)
  const [play, setPlay] = useState('')
  const [remove, setRemove] = useState<Lesson>()
  const error = useRefresh(refresh)
  const now = serverTime()
  const rows = lessons.filter(
    (l) =>
      (recordings ? l.recording || l.video : l.startsAt) &&
      (!selected || key(l) === selected) &&
      l.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  if (!recordings)
    rows.sort((a, b) => {
      const old = Date.parse(a.endsAt) <= now
      const other = Date.parse(b.endsAt) <= now
      if (old !== other) return old ? 1 : -1
      return (old ? -1 : 1) * a.startsAt.localeCompare(b.startsAt)
    })
  const current = lessons.find((l) => l.id === play && (l.recording || l.video))
  return (
    <>
      <div className="page-head connect-heading">
        <h1>Online classes</h1>
        {teacher && (
          <div className="connect-actions">
            <button
              className="secondary"
              disabled={!groups.length}
              onClick={() => open({ kind: 'recording' })}
            >
              <Film size={17} /> Add recording
            </button>
            <button className="primary" disabled={!groups.length} onClick={() => open({ kind: 'live' })}>
              <Video size={17} /> Schedule class
            </button>
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <section className="panel connect-panel">
        <div className="connect-toolbar">
          <div className="connect-tabs">
            <button aria-pressed={!recordings} onClick={() => tab(false)}>
              Live classes
            </button>
            <button aria-pressed={recordings} onClick={() => tab(true)}>
              Recordings
            </button>
          </div>
          <Filters groups={groups} selected={selected} onSelect={select} query={query} search={search} />
        </div>
        <small className="connect-hint">
          {session?.name} · Times shown in {zone}. External meeting and video links open their hosting sites.
        </small>
        {teacher && !groups.length && <VideoDrafts />}
        {rows.map((l) => {
          const group = groups.find((g) => key(g) === key(l))
          const ended = Date.parse(l.endsAt) <= now
          const live = !ended && Date.parse(l.startsAt) <= now
          const join = l.room && !ended && (teacher || Date.parse(l.startsAt) <= now + 600000)
          return (
            <div className="connect-row" key={l.id}>
              <span className="entry-icon tone mint">
                {recordings ? <Clapperboard size={18} /> : <Video size={18} />}
              </span>
              <div className="connect-copy">
                <b>{l.title}</b>
                <small>
                  {group && audience(group)} · {l.teacher}
                </small>
                {l.notes && <p>{l.notes}</p>}
                {!recordings && (
                  <small>
                    {time(l.startsAt)} · {(Date.parse(l.endsAt) - Date.parse(l.startsAt)) / 60000} min ·{' '}
                    {ended ? 'Ended' : live ? 'Live now' : 'Upcoming'}
                  </small>
                )}
                {l.video && <small>Private class video · {videoSize(l.video.size)}</small>}
                {l.recording && <small>Recording on {new URL(l.recording).hostname}</small>}
                {!recordings && join && <small>Meeting on {new URL(l.room).hostname}</small>}
              </div>
              <div className="connect-actions">
                {!recordings && join && (
                  <a className="primary" href={l.room} target="_blank" rel="noopener noreferrer">
                    Join class <ArrowUpRight size={16} />
                  </a>
                )}
                {(l.recording || l.video) && (
                  <button className="secondary" onClick={() => setPlay(l.id)}>
                    Watch
                  </button>
                )}
                {teacher && (
                  <>
                    <button
                      className="icon-btn"
                      aria-label="Edit lesson"
                      onClick={() => open({ kind: l.startsAt ? 'live' : 'recording', lesson: l })}
                    >
                      <Pencil size={17} />
                    </button>
                    <button className="icon-btn" aria-label="Remove lesson" onClick={() => setRemove(l)}>
                      <Trash2 size={17} />
                    </button>
                  </>
                )}
              </div>
            </div>
          )
        })}
        {!rows.length && (
          <Empty
            title={!groups.length ? 'No linked subjects' : recordings ? 'No recordings' : 'No live classes'}
            hint={
              !groups.length
                ? 'A class and subject must be linked to access lessons.'
                : selected || query
                  ? 'Try another search or filter.'
                  : teacher
                    ? 'Schedule a class or publish a recorded lecture.'
                    : 'Your teacher’s lessons will appear here.'
            }
          />
        )}
      </section>
      {dialog && session && (
        <LessonForm
          dialog={dialog}
          groups={groups}
          selected={selected}
          sessionId={session.id}
          write={write}
          close={() => open(undefined)}
        />
      )}
      {current?.video ? (
        <VideoPlayer
          key={current.video.id}
          video={current.video}
          title={current.title}
          close={() => setPlay('')}
        />
      ) : (
        current && <Player lesson={current} close={() => setPlay('')} />
      )}
      {remove && (
        <Modal title="Remove lesson" close={() => setRemove(undefined)}>
          <SubmitForm
            danger
            close={() => setRemove(undefined)}
            submit="Remove"
            onSave={async () => {
              await write('lessons/' + remove.id, { revision: remove.revision }, 'DELETE', 'Lesson removed')
              setRemove(undefined)
            }}
          >
            <p>
              Remove {remove.title} and its links from the class?
              {remove.video && ' Its private video will be deleted permanently.'}
            </p>
          </SubmitForm>
        </Modal>
      )}
    </>
  )
}

function Author({ row }: { row: Post }) {
  return (
    <small>
      {row.mine ? 'You' : row.author} · {row.role === 'teacher' ? 'Teacher' : 'Student'} ·{' '}
      {time(row.createdAt)}
    </small>
  )
}
function Topic({
  topic,
  teacher,
  write,
  close,
}: {
  topic: Discussion
  teacher: boolean
  write: Write
  close: () => void
}) {
  const [thread, setThread] = useState<Thread>()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, reload] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    request<Thread>('discussions/' + topic.id)
      .then((data) => {
        if (active) setThread(data)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [topic.id, topic.revision, retry])
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const removable = teacher || (topic.mine && !topic.locked && !topic.replies)
  return (
    <Modal title="Discussion" close={close} wide>
      <div className="connect-thread">
        <h2>{topic.title}</h2>
        <Author row={topic} />
        {!thread && !error && <small role="status">Loading discussion…</small>}
        {thread && (
          <>
            <p>{thread.body}</p>
            {(teacher || removable) && (
              <div className="connect-actions">
                {teacher && (
                  <button
                    className="text-btn"
                    disabled={busy}
                    onClick={() =>
                      run(() =>
                        write(
                          'discussions/' + topic.id,
                          { revision: topic.revision, locked: !topic.locked },
                          'PATCH',
                          topic.locked ? 'Topic reopened' : 'Topic locked',
                        ),
                      )
                    }
                  >
                    {topic.locked ? 'Reopen topic' : 'Lock topic'}
                  </button>
                )}
                {removable && (
                  <button
                    className="text-btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        if (!window.confirm('Delete this topic and its replies?')) return
                        await write(
                          'discussions/' + topic.id,
                          { revision: topic.revision },
                          'DELETE',
                          'Topic deleted',
                        )
                        close()
                      })
                    }
                  >
                    Delete topic
                  </button>
                )}
              </div>
            )}
            {thread.previous && (
              <button
                className="text-btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const older = await request<Thread>('replies/' + thread.previous)
                    setThread({ ...older, replies: [...older.replies, ...thread.replies] })
                  })
                }
              >
                Show earlier replies
              </button>
            )}
            {thread.replies.map((r) => (
              <div className="connect-reply" key={r.id}>
                <Author row={r} />
                <p>{r.body}</p>
                {(teacher || (r.mine && !topic.locked)) && (
                  <button
                    className="text-btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        if (window.confirm('Remove this reply?'))
                          await write('replies/' + r.id, {}, 'DELETE', 'Reply removed')
                      })
                    }
                  >
                    Remove reply
                  </button>
                )}
              </div>
            ))}
            {topic.locked ? (
              <p>
                <LockKeyhole size={16} /> This topic is locked.
              </p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!body.trim()) return
                  void run(async () => {
                    await write('replies', { discussionId: topic.id, body }, 'POST', 'Reply added')
                    setBody('')
                  })
                }}
              >
                <label>
                  Reply
                  <textarea
                    required
                    rows={3}
                    maxLength={2000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className="connect-note"
                  />
                </label>
                <button className="primary" disabled={busy || !body.trim()}>
                  Post reply
                </button>
              </form>
            )}
          </>
        )}
        {error && (
          <div role="alert" className="error">
            {error}
            <button className="text-btn" onClick={() => reload((i) => i + 1)}>
              Reload
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}

export function Forum({ school, write, refresh }: Props) {
  const { groups = [], discussions = [], session } = school.connect || {}
  const teacher = school.user.role === 'teacher'
  const [selected, select] = useState('')
  const [query, search] = useState('')
  const [newTopic, setNewTopic] = useState(false)
  const [active, setActive] = useState('')
  const error = useRefresh(refresh)
  const rows = discussions.filter(
    (r) => (!selected || key(r) === selected) && r.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const topic = discussions.find((r) => r.id === active)
  return (
    <>
      <div className="page-head connect-heading">
        <h1>Discussion forum</h1>
        <button className="primary" disabled={!groups.length} onClick={() => setNewTopic(true)}>
          <Plus size={17} /> New topic
        </button>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <section className="panel connect-panel">
        <div className="connect-toolbar">
          <div>
            <h2>Class topics</h2>
            <small>{session?.name}</small>
          </div>
          <Filters groups={groups} selected={selected} onSelect={select} query={query} search={search} />
        </div>
        {rows.map((r) => {
          const group = groups.find((g) => key(g) === key(r))
          return (
            <div className="connect-row" key={r.id}>
              <span className="entry-icon tone blue">
                {r.locked ? <LockKeyhole size={18} /> : <MessageSquare size={18} />}
              </span>
              <div className="connect-copy">
                <b>{r.title}</b>
                <small>
                  {group && audience(group)} · {r.replies} {r.replies === 1 ? 'reply' : 'replies'}
                  {r.locked ? ' · Locked' : ''}
                </small>
                <Author row={r} />
              </div>
              <button className="secondary" onClick={() => setActive(r.id)}>
                View topic
              </button>
            </div>
          )
        })}
        {!rows.length && (
          <Empty
            title={!groups.length ? 'No linked subjects' : 'No discussions yet'}
            hint={
              !groups.length
                ? 'Your class needs a subject before you can post.'
                : query || selected
                  ? 'Try another filter.'
                  : 'Start a topic to discuss a subject with your class.'
            }
          />
        )}
      </section>
      {newTopic && session && (
        <Modal title="New topic" close={() => setNewTopic(false)}>
          <SubmitForm
            submit="Publish topic"
            close={() => setNewTopic(false)}
            onSave={async (data) => {
              const [classId, subjectId] = String(data.get('group')).split('/')
              await write(
                'discussions',
                {
                  sessionId: session.id,
                  classId,
                  subjectId,
                  title: data.get('title'),
                  body: data.get('body'),
                },
                'POST',
                'Topic published',
              )
              setNewTopic(false)
            }}
          >
            <AudiencePicker groups={groups} selected={selected} />
            <label>
              Topic title
              <input name="title" required data-focus maxLength={120} />
            </label>
            <label>
              Message
              <textarea name="body" maxLength={2000} rows={4} className="connect-note" required />
            </label>
            <small>Your classmates and the teachers for this subject will see your name and post.</small>
          </SubmitForm>
        </Modal>
      )}
      {topic && (
        <Topic key={topic.id} topic={topic} teacher={teacher} write={write} close={() => setActive('')} />
      )}
    </>
  )
}
