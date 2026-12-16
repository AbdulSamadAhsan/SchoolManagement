import { useEffect, useRef, useState } from 'react'
import { request } from './model'
import { Modal } from './ui'
import './studio.css'

export interface PrivateVideo {
  id: string
  size: number
  parts: number
  mime: string
}
export type Clip = Blob | 'retain' | 'empty' | undefined
const limit = 128 * 1024 * 1024
export function videoSize(size: number) {
  return size < 1048576 ? Math.ceil(size / 1024) + ' KiB' : (size / 1048576).toFixed(1) + ' MiB'
}
function call<T>(action: string, body: object = {}) {
  return request<T>('lectures', { action, ...body }, 'POST')
}
function base64(part: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Cannot read this video.'))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(part)
  })
}

// Upload privately first. Only saving the lesson makes a completed recording visible to its group.
export async function withVideo(
  clip: Clip,
  original: PrivateVideo | undefined,
  title: string,
  progress: (percent: number | undefined) => void,
  publish: (videoId: string) => Promise<void>,
) {
  if (clip === 'empty') throw new Error('Record or choose a video first.')
  if (!(clip instanceof Blob)) return publish(clip === 'retain' && original ? original.id : '')
  progress(0)
  let id = ''
  try {
    const upload = await call<{ id: string; unit: number }>('begin', {
      title,
      size: clip.size,
      mime: clip.type.split(';')[0],
    })
    id = upload.id
    const count = Math.ceil(clip.size / upload.unit)
    for (let index = 0; index < count; index++) {
      const data = await base64(clip.slice(index * upload.unit, (index + 1) * upload.unit))
      await call('part', { id, index, data })
      progress(Math.round((100 * (index + 1)) / count))
    }
    await publish(id)
  } catch (e) {
    if (id) await call('discard', { id }).catch(() => {})
    throw e
  } finally {
    progress(undefined)
  }
}
function Preview({ clip }: { clip: Blob }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const src = URL.createObjectURL(clip)
    ref.current!.src = src
    return () => URL.revokeObjectURL(src)
  }, [clip])
  return (
    <>
      <video ref={ref} controls playsInline preload="metadata" />
      <small>Preview · {videoSize(clip.size)}. Check playback before publishing to the selected class.</small>
    </>
  )
}
function Recorder({ setClip }: { setClip: (value: Clip) => void }) {
  const [approved, approve] = useState(false)
  const [error, fail] = useState('')
  const [capture, choose] = useState('camera')
  const [status, setStatus] = useState<'idle' | 'starting' | 'recording'>('idle')
  const [size, setSize] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const preview = useRef<HTMLVideoElement>(null)
  useEffect(
    () => () => {
      const current = recorder.current
      if (current) {
        if (current.state !== 'inactive') current.stop()
        current.stream.getTracks().forEach((track) => track.stop())
      }
      recorder.current = null
    },
    [],
  )
  async function start() {
    setStatus('starting')
    setClip('empty')
    setSize(0)
    fail('')
    const tracks: MediaStreamTrack[] = []
    const stop = () => tracks.forEach((track) => track.stop())
    try {
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }
      if (capture === 'screen') {
        const display = await navigator.mediaDevices.getDisplayMedia({ video })
        tracks.push(...display.getVideoTracks())
        if (!preview.current) return stop()
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
        tracks.push(...mic.getAudioTracks())
      } else {
        const webcam = await navigator.mediaDevices.getUserMedia({ video, audio: true })
        tracks.push(...webcam.getTracks())
      }
      if (!preview.current) return stop()
      const stream = new MediaStream(tracks)
      preview.current.srcObject = stream
      const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      )
      if (!mimeType) throw new Error()
      const active = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 800000,
        audioBitsPerSecond: 64000,
      })
      recorder.current = active
      const parts: Blob[] = []
      let total = 0
      let failed = false
      active.ondataavailable = (event) => {
        total += event.data.size
        if (total <= limit) parts.push(event.data)
        setSize(total)
        if (total >= limit - 2 * 1024 * 1024 && active.state === 'recording') active.stop()
      }
      active.onerror = () => {
        failed = true
        stop()
      }
      active.onstop = () => {
        stop()
        if (recorder.current !== active) return
        recorder.current = null
        if (preview.current) preview.current.srcObject = null
        setStatus('idle')
        if (failed || total < 12 || total > limit) {
          fail('Recording unavailable. Try a shorter clip or upload a file.')
          return
        }
        setClip(new Blob(parts, { type: mimeType.split(';')[0] }))
      }
      stream.getVideoTracks()[0].onended = () => {
        if (active.state === 'recording') active.stop()
      }
      active.start(1000)
      setStatus('recording')
    } catch {
      stop()
      fail('Cannot start recording. Check your browser permissions and microphone, or upload a video.')
      setStatus('idle')
    }
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
    return (
      <small>
        Recording requires a compatible browser and a secure connection. You can upload a video instead.
      </small>
    )
  return (
    <>
      <video autoPlay playsInline muted ref={preview} hidden={status !== 'recording'} />
      {status === 'recording' ? (
        <>
          <strong role="status">Recording · {videoSize(size)}</strong>
          <button
            className="secondary"
            type="button"
            onClick={() => {
              if (recorder.current?.state === 'recording') recorder.current.stop()
            }}
          >
            Stop recording
          </button>
        </>
      ) : (
        <>
          <label>
            Capture
            <select value={capture} disabled={status === 'starting'} onChange={(e) => choose(e.target.value)}>
              <option value="camera">Camera and microphone</option>
              {'getDisplayMedia' in navigator.mediaDevices && (
                <option value="screen">Screen and microphone</option>
              )}
            </select>
          </label>
          <label className="studio-check">
            <input
              type="checkbox"
              checked={approved}
              disabled={status === 'starting'}
              onChange={(e) => approve(e.target.checked)}
            />
            I have permission to record and share this lecture with the class.
          </label>
          <button
            className="secondary"
            type="button"
            disabled={!approved || status === 'starting'}
            onClick={start}
          >
            {status === 'starting' ? 'Starting…' : 'Start recording'}
          </button>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </>
  )
}
export function VideoDrafts() {
  const [drafts, update] = useState<{ id: string; title: string; size: number }[]>([])
  const [error, fail] = useState('')
  useEffect(() => {
    call<{ drafts: typeof drafts }>('drafts')
      .then((d) => update(d.drafts))
      .catch((e) => fail(e.message))
  }, [])
  return (
    <>
      {drafts.length > 0 && (
        <details className="studio-drafts">
          <summary>Unfinished uploads ({drafts.length})</summary>
          {drafts.map((d) => (
            <div className="studio-strip" key={d.id}>
              <span>
                {d.title} · {videoSize(d.size)}
              </span>
              <button
                type="button"
                className="text-btn"
                onClick={async () => {
                  if (!confirm('Permanently discard this unfinished upload?')) return
                  fail('')
                  try {
                    await call('discard', { id: d.id })
                    update((old) => old.filter((r) => r.id !== d.id))
                  } catch (e) {
                    fail((e as Error).message)
                  }
                }}
              >
                Discard
              </button>
            </div>
          ))}
        </details>
      )}
      {error && <small role="alert">{error}</small>}
    </>
  )
}

export function VideoInput({
  live,
  original,
  recording,
  clip,
  setClip,
  progress,
}: {
  live: boolean
  original?: PrivateVideo
  recording?: string
  clip: Clip
  setClip: (value: Clip) => void
  progress?: number
}) {
  const [source, choose] = useState(original ? 'retain' : 'link')
  const [error, fail] = useState('')
  return (
    <fieldset className="studio-video" disabled={progress !== undefined}>
      <label>
        Recording source
        <select
          value={source}
          onChange={(e) => {
            const value = e.target.value
            choose(value)
            fail('')
            setClip(value === 'retain' ? 'retain' : value === 'link' ? undefined : 'empty')
          }}
        >
          {original && <option value="retain">Keep private video · {videoSize(original.size)}</option>}
          <option value="link">Online link{live ? ' or no recording' : ''}</option>
          <option value="record">Record here</option>
          <option value="file">Upload video</option>
        </select>
      </label>
      {source === 'link' && (
        <label>
          Recording link{live ? ' (optional)' : ''}
          <input
            name="recording"
            type="url"
            maxLength={1800}
            required={!live}
            defaultValue={recording}
            placeholder="https://…"
          />
          <small>Use a school-approved HTTPS link. Direct MP4 and WebM links support playback here.</small>
        </label>
      )}
      {source === 'file' && (
        <label>
          Video file
          <input
            type="file"
            accept="video/mp4,video/webm,.mp4,.webm"
            onChange={(e) => {
              const file = e.target.files?.[0]
              fail('')
              setClip('empty')
              if (!file) return
              if (file.size > limit || file.size < 12 || !['video/webm', 'video/mp4'].includes(file.type)) {
                fail('Choose an MP4 or WebM video up to 128 MiB.')
                return
              }
              setClip(file)
            }}
          />
        </label>
      )}
      {source === 'record' && <Recorder setClip={setClip} />}
      {error && <small role="alert">{error}</small>}
      {(source === 'record' || source === 'file') && (
        <>
          {clip instanceof Blob && <Preview clip={clip} />}
          <small>Private class video · WebM or MP4, up to 128 MiB. Capture stops near the size limit.</small>
          <VideoDrafts />
        </>
      )}
      {original && source !== 'retain' && <small>Saving deletes the previous private video.</small>}
      {progress !== undefined && (
        <strong role="status">
          {progress < 100 ? 'Uploading video · ' + progress + '%' : 'Publishing lesson…'}
        </strong>
      )}
    </fieldset>
  )
}

export function VideoPlayer({
  video,
  title,
  close,
}: {
  video: PrivateVideo
  title: string
  close: () => void
}) {
  const [progress, setProgress] = useState(0)
  const [error, fail] = useState('')
  const [url, setUrl] = useState('')
  const { id, parts, mime, size } = video
  useEffect(() => {
    let stopped = false
    let src = ''
    async function load() {
      const chunks: Uint8Array<ArrayBuffer>[] = []
      for (let index = 0; index < parts; index++) {
        const { data } = await call<{ data: string }>('read', { id, index })
        if (stopped) return
        const raw = atob(data)
        const bytes = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
        chunks.push(bytes)
        setProgress(Math.round((100 * (index + 1)) / parts))
      }
      const file = new Blob(chunks, { type: mime })
      if (file.size !== size) throw new Error('This recording is incomplete.')
      src = URL.createObjectURL(file)
      setUrl(src)
    }
    load().catch((e) => {
      if (!stopped) fail(e.message)
    })
    return () => {
      stopped = true
      if (src) URL.revokeObjectURL(src)
    }
  }, [id, parts, mime, size])
  return (
    <Modal title="Recorded lecture" close={close} wide>
      <div className="connect-player">
        <h3>{title}</h3>
        {error && <span role="alert">{error}</span>}
        {url ? (
          <>
            <video
              controls
              playsInline
              src={url}
              onError={() =>
                fail('Playback unavailable on this device. Download the video to view it in another player.')
              }
            />
            <a className="secondary" href={url} download={title + '.' + mime.split('/')[1]}>
              Download recording · {videoSize(size)}
            </a>
          </>
        ) : (
          !error && <p role="status">Loading private video · {progress}%</p>
        )}
      </div>
    </Modal>
  )
}
