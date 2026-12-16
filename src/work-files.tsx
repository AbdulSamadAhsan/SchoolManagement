import { useRef, useState } from 'react'
import { Download, Paperclip, Plus, Upload, X } from 'lucide-react'
import { schoolHeaders } from './school-code'
import './coursework.css'

export type WorkFile = { id: string; name: string; size: number }
export interface WorkItem {
  id: string
  file: { name: string; size: number } | null
  extraFiles?: WorkFile[]
}
export function workFiles(item?: WorkItem) {
  return item ? [...(item.file ? [{ id: item.id, ...item.file }] : []), ...(item.extraFiles ?? [])] : []
}

const accepted = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,.pptx,.txt,.csv'
const sizeLabel = (size: number) =>
  size < 1024 * 1024 ? Math.ceil(size / 1024) + ' KB' : (size / 1024 / 1024).toFixed(1) + ' MB'

function encode(file: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Unable to read this file. Choose it again.'))
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] })
    reader.readAsDataURL(file)
  })
}

export function FileLink({ file, child = '' }: { file: WorkFile; child?: string }) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const base = file.id.startsWith('EVD-')
    ? '/api/assessment/'
    : child
      ? '/api/childfiles/' + child + '/'
      : '/api/files/'
  async function download() {
    setError('')
    setLoading(true)
    try {
      const response = await fetch(base + file.id, {
        cache: 'no-store',
        headers: schoolHeaders,
      })
      if (response.status === 401) {
        window.location.reload()
        return
      }
      if (!response.ok) throw new Error('Attachment unavailable')
      const { name, data } = await response.json()
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch {
      setError('Unable to download the file. Refresh the page and try again.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div>
      <button
        type="button"
        className="cw-file"
        aria-label={'Download ' + file.name}
        disabled={loading}
        onClick={download}
      >
        <Paperclip size={15} />
        <span>{loading ? 'Downloading…' : file.name}</span>
        <small>{sizeLabel(file.size)}</small>
        <Download size={15} />
      </button>
      {error && (
        <small role="alert" className="danger">
          {error}
        </small>
      )}
    </div>
  )
}

export function useUpload(entry?: WorkItem, multiple = true, label = 'Attachment') {
  const [items, setItems] = useState<(WorkFile | File)[]>(() => workFiles(entry))
  const [fileError, setFileError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const append = useRef(false)
  function browse(more: boolean) {
    append.current = more
    input.current?.click()
  }
  function choose(list: FileList | null) {
    if (!list?.length) return
    const batch = Array.from(list)
    if (input.current) input.current.value = ''
    const next = append.current ? [...items, ...batch] : batch
    append.current = false
    let error = ''
    if (next.length > (multiple ? 5 : 1)) error = multiple ? 'Choose up to five files.' : 'Choose one file.'
    else if (batch.some((f) => !f.size)) error = 'Choose a non-empty file.'
    else if (next.reduce((sum, f) => sum + f.size, 0) > 3 * 1024 * 1024)
      error = 'Attachments must total 3 MB or less.'
    else if (batch.some((f) => f.name.length > 180)) error = 'Use a file name of 180 characters or fewer.'
    else if (batch.some((f) => !accepted.split(',').some((ext) => f.name.toLowerCase().endsWith(ext))))
      error = 'Choose a supported file type.'
    setFileError(error)
    if (!error) setItems(next)
  }
  const hasFiles = items.length > 0
  const total = items.reduce((sum, file) => sum + file.size, 0)
  return {
    attachment: hasFiles,
    fileError,
    encodeFiles: () => Promise.all(items.map((f) => ('id' in f ? { id: f.id } : encode(f)))),
    field: (
      <div className="cw-attachment">
        <input
          hidden
          ref={input}
          type="file"
          multiple={multiple}
          accept={accepted}
          aria-label={label}
          onChange={(e) => choose(e.target.files)}
        />
        {items.map((file, index) => (
          <div className="cw-current" key={index}>
            <Paperclip size={16} />
            <span>{file.name}</span>
            <small>{sizeLabel(file.size)}</small>
            <button
              type="button"
              className="icon-btn"
              aria-label={items.length === 1 ? 'Remove attachment' : 'Remove ' + file.name}
              onClick={() => {
                setItems(items.filter((_, i) => i !== index))
                setFileError('')
              }}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <div className="cw-pick">
          {hasFiles && multiple && items.length < 5 && (
            <button type="button" className="secondary" onClick={() => browse(true)}>
              <Plus />
              Add more
            </button>
          )}
          <button type="button" className="secondary" onClick={() => browse(false)}>
            <Upload />
            {hasFiles
              ? items.length === 1
                ? 'Replace file'
                : 'Replace all'
              : label === 'Evidence'
                ? 'Attach evidence'
                : 'Attach file'}
          </button>
        </div>
        <small>
          {multiple
            ? hasFiles
              ? items.length + ' of 5 files · ' + sizeLabel(total) + ' of 3 MB used. '
              : 'Up to 5 files, 3 MB in total. '
            : 'One file up to 3 MB. '}
          PDF, JPG, PNG, DOCX, XLSX, PPTX, TXT or CSV.
        </small>
        {fileError && (
          <div role="alert" className="error">
            {fileError}
            <button
              type="button"
              className="icon-btn"
              aria-label="Dismiss file error"
              onClick={() => setFileError('')}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    ),
  }
}
