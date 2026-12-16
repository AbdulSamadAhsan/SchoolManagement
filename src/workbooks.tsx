import { useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleAlert, Download, FileSpreadsheet, Upload } from 'lucide-react'
import { collections, types, type Actions, type Collection, type Item, type School } from './model'
import type { SheetData } from 'read-excel-file/universal-single-thread'
import type { FileContent, Sheet } from 'write-excel-file/browser'
import './workbooks.css'

const formats = {
  students: { detail: 'email', label: 'Email', link: 'classId', target: 'classes' },
  teachers: { detail: 'email', label: 'Email', link: 'subjectIds', target: 'subjects' },
  classes: { detail: 'room', label: 'Room', link: 'subjectIds', target: 'subjects' },
  subjects: { detail: 'code', label: 'Code', link: 'classIds', target: 'classes' },
  parents: { detail: 'email', label: 'Email', link: 'studentIds', target: 'students' },
} as const

function headers(kind: Collection) {
  const { target, label } = formats[kind]
  const noun = types[target].label
  return ['Name', label, noun[0].toUpperCase() + noun.slice(1) + (kind === 'students' ? ' ID' : ' IDs')]
}

function sheet(sheet: string, columns: string[], rows: string[][] = []): Sheet<FileContent> {
  return {
    sheet,
    stickyRowsCount: 1,
    autoFilter:
      rows.length > 0
        ? { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } }
        : false,
    columns: columns.map((title) => ({ width: title === 'ID' ? 16 : 33 })),
    data: [
      columns.map((value) => ({
        value,
        fontWeight: 'bold' as const,
        textColor: '#ffffff',
        backgroundColor: '#086953',
        height: 27,
      })),
      // Force spreadsheet text even for a name beginning with "=".
      ...rows.map((row) => row.map((value) => ({ type: String, value, wrap: true }))),
    ],
  }
}

function directoryRows(school: School, kind: Collection) {
  const links = new Map<string, string[]>()
  if (kind === 'classes') {
    for (const subject of school.subjects) {
      for (const id of subject.classIds) links.set(id, [...(links.get(id) ?? []), subject.id])
    }
  }
  const targets = new Map(school[formats[kind].target].map((item) => [item.id, item.name]))
  const rows = school[kind].map((item: Item) => {
    const detail = 'email' in item ? item.email : 'room' in item ? item.room : item.code
    let ids: string[]
    if ('classId' in item) ids = item.classId ? [item.classId] : []
    else if ('classIds' in item) ids = item.classIds
    else if ('subjectIds' in item) ids = item.subjectIds
    else if ('studentIds' in item) ids = item.studentIds
    else ids = links.get(item.id) ?? []
    return [item.id, item.name, detail, ids.join(', '), ids.map((id) => targets.get(id)).join(', ')]
  })
  return rows
}

function exportSheet(school: School, kind: Collection) {
  const rows = directoryRows(school, kind)
  const target = kind === 'students' ? 'Class' : types[formats[kind].target].title
  return sheet(types[kind].title, ['ID', ...headers(kind), target], rows)
}

const editHeaders = (kind: Collection) => ['ID', ...headers(kind), 'Version']
async function versions(school: School, kind: Collection) {
  return Promise.all(
    directoryRows(school, kind).map(async ([id, name, value, links]) => {
      const ids = links ? links.split(', ').sort() : []
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify([id, name, value, ids])),
      )
      const version = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
      return [id, name, value, links, version]
    }),
  )
}

type ExportType = 'template' | 'export' | 'all' | 'edit'
async function download(school: School, kind: Collection, action: ExportType) {
  const { default: writeExcel } = await import('write-excel-file/browser')
  const lookup = formats[kind].target
  const pages =
    action === 'template' || action === 'edit'
      ? [
          action === 'edit'
            ? sheet(types[kind].title, editHeaders(kind), await versions(school, kind))
            : sheet(types[kind].title, headers(kind)),
          sheet(
            'Reference',
            ['ID', 'Name'],
            school[lookup].map(({ id, name }) => [id, name]),
          ),
        ]
      : (action === 'all' ? collections : [kind]).map((key) => exportSheet(school, key))
  const file =
    action === 'edit'
      ? kind + '-edit'
      : action === 'template'
        ? kind + '-template'
        : action === 'all'
          ? 'directory'
          : kind
  await writeExcel(pages, { worker: false }).toFile('classwell-' + file + '.xlsx')
}

// Check expanded sizes and sparse coordinates before creating a sheet matrix.
// The workbook stays in the browser. Only confirmed directory rows are sent.
async function readFile(file: File, kind: Collection) {
  if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 2 * 1024 * 1024) {
    throw new Error('Choose an .xlsx workbook up to 2 MB.')
  }
  const [{ unzipSync, strFromU8 }, { default: readExcel }] = await Promise.all([
    import('fflate'),
    import('read-excel-file/universal-single-thread'),
  ])
  const bytes = new Uint8Array(await file.arrayBuffer())
  let total = 0
  let count = 0
  const invalid = 'Use an unprotected .xlsx file created from the template.'
  const oversized = 'This workbook is too large. Copy the rows into a fresh template.'
  let sheets
  try {
    sheets = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        total += originalSize
        if (++count > 250 || total > 8 * 1024 * 1024) throw new Error(oversized)
        return name.startsWith('xl/worksheets/') && name.endsWith('.xml')
      },
    })
  } catch {
    throw new Error(count > 250 || total > 8 * 1024 * 1024 ? oversized : invalid)
  }
  for (const source of Object.values(sheets)) {
    const xml = strFromU8(source)
    if (/<(?:\w+:)?f[\s/>]/.test(xml)) throw new Error('Replace formulas with plain values before importing.')
    for (const match of xml.matchAll(/\sr\s*=\s*["']([^"']+)["']/g)) {
      if (!/^[A-Z]?\d{1,5}$/.test(match[1])) throw new Error(oversized)
    }
  }
  const [first] = await readExcel(bytes).catch(() => {
    throw new Error(invalid)
  })
  if (!first) throw new Error(invalid)
  const named = collections.find((key) => key === first.sheet.toLowerCase())
  if (named && named !== kind) throw new Error('Select ' + types[named].title + ' to import this workbook.')
  return first.data
}

async function previewRows(school: School, kind: Collection, data: SheetData, editing: boolean) {
  const [titles = [], ...body] = data
  const expected = [...headers(kind), ...(editing ? ['ID', 'Version'] : [])]
  const current = new Map((editing ? await versions(school, kind) : []).map((row) => [row[0], row]))
  const seen = new Set<string>()
  const fields = titles.map((value) =>
    expected.findIndex((label) => label.toLowerCase() === String(value).trim().toLowerCase()),
  )
  if (editing && (fields.length !== 5 || fields.includes(-1) || new Set(fields).size !== 5))
    throw new Error('Keep all five edit headers, including ID and Version.')
  if (!fields.includes(0) || fields.includes(-1) || new Set(fields).size !== fields.length) {
    throw new Error('Use the template headers in the first row. Only Name is required.')
  }
  const { detail, link, target } = formats[kind]
  const names = new Set(school[kind].map((item) => item.name.toLowerCase()))
  const emails = new Set(
    [school.user, ...school.students, ...school.teachers, ...school.parents].map((user) =>
      user.email.toLowerCase(),
    ),
  )
  const codes = new Set(school.subjects.map((subject) => subject.code.toLowerCase()))
  const references = new Map(school[target].map((item) => [item.id, item.name]))
  let assignments = 0
  const rows = body.flatMap((cells, index) => {
    const values = expected.map((_, field) => String(cells[fields.indexOf(field)] ?? '').trim())
    if (!values.some(Boolean)) return []
    const [name, value, linked, id, version] = values
    const original = current.get(id)
    const ids = linked
      ? linked
          .toUpperCase()
          .split(',')
          .map((id) => id.trim())
      : []
    const issues: string[] = []
    if (editing) {
      if (!original) issues.push('Unknown record ID')
      else if (original[4] !== version) issues.push('Record changed. Download a fresh edit workbook')
      if (seen.has(id)) issues.push('Duplicate ID')
      seen.add(id)
    }
    if (cells.some((cell) => cell instanceof Date || typeof cell === 'boolean'))
      issues.push('Use text or numbers')
    if (values.some((text) => /[\u0000-\u001f\u007f]/u.test(text))) issues.push('Remove line breaks or tabs')
    if (!name || name.length > 120) issues.push('Enter a name of 1–120 characters')
    else if (
      names.has(name.toLowerCase()) &&
      original?.[1].toLowerCase() !== name.toLowerCase() &&
      !(detail === 'email' && value)
    ) {
      issues.push(detail === 'email' ? 'Add a unique email for this repeated name' : 'Duplicate name')
    }
    names.add(name.toLowerCase())
    if (detail === 'email' && value) {
      if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) issues.push('Invalid email')
      else if (emails.has(value.toLowerCase()) && original?.[2].toLowerCase() !== value.toLowerCase())
        issues.push('Duplicate email')
      emails.add(value.toLowerCase())
    } else if (value.length > 120) issues.push('Use up to 120 characters')
    if (detail === 'code' && value) {
      if (codes.has(value.toLowerCase()) && original?.[2].toLowerCase() !== value.toLowerCase())
        issues.push('Duplicate code')
      codes.add(value.toLowerCase())
    }
    if (kind === 'students' && ids.length > 1) issues.push('Use only one class ID')
    if (new Set(ids).size !== ids.length) issues.push('Repeated IDs')
    if (ids.some((id) => !references.has(id))) issues.push('Check ' + types[target].label + ' IDs')
    const row = {
      row: index + 2,
      name,
      ...(editing ? { id, version } : {}),
      [detail]: value,
      [link]: kind === 'students' ? (ids[0] ?? '') : ids,
    }
    const connections = ids.map((id) => references.get(id) || id).join(', ')
    const changes: string[] = []
    if (original) {
      if (name !== original[1]) changes.push('Name · ' + original[1] + ' → ' + name)
      if (value !== original[2])
        changes.push(formats[kind].label + ' · ' + (original[2] || '—') + ' → ' + (value || 'Clear'))
      if ([...ids].sort().join(', ') !== original[3].split(', ').sort().join(', '))
        changes.push('Links · ' + (original[3] || '—') + ' → ' + (linked || 'Clear'))
    }
    if (!editing || changes.length) assignments += ids.length
    if (assignments > 5000) throw new Error('Import at most 5,000 assignments at a time.')
    return [{ row, value, connections, issues, changes }]
  })
  if (editing) {
    const changed = rows.filter((r) => r.issues.length || r.changes.length)
    if (!changed.length) throw new Error('No changes found. Edit the directory values first.')
    if (changed.length > 500) throw new Error('Update up to 500 records at a time.')
    return changed
  }
  if (!rows.length || rows.length > 500) throw new Error('Enter 1 to 500 records below the header row.')
  return rows
}

type Preview = { filename: string; rows: Awaited<ReturnType<typeof previewRows>> }

export function Workbooks({ school, write, navigate }: Actions) {
  const [kind, select] = useState<Collection>('students')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [added, setAdded] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const { label, target, detail } = formats[kind]
  const issues = preview?.rows.filter((item) => item.issues.length).length ?? 0

  async function run(action: string, task: () => Promise<void>) {
    setError('')
    setBusy(action)
    try {
      await task()
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy('')
    }
  }
  function inspect(file: File) {
    setPreview(null)
    setAdded(0)
    run('Checking rows…', async () => {
      const data = await readFile(file, kind)
      setPreview({ filename: file.name, rows: await previewRows(school, kind, data, editing) })
    })
  }
  function save() {
    if (!preview || issues || busy) return
    const rows = preview.rows.map((item) => item.row)
    run('Importing…', async () => {
      await write(
        'workbooks',
        { kind, rows, ...(editing ? { action: 'update' } : {}) },
        'POST',
        editing ? 'Update complete' : 'Import complete',
      )
      setAdded(rows.length)
      setPreview(null)
    })
  }
  const exportFile = (action: ExportType) => run('Preparing workbook…', () => download(school, kind, action))

  return (
    <div className="workbooks">
      <div className="page-head">
        <h1>Excel import &amp; export</h1>
        <button className="secondary" disabled={!!busy} onClick={() => exportFile('all')}>
          <Download size={17} /> Export all directories
        </button>
      </div>
      <div className="wb-options" role="group" aria-label="Directory">
        {collections.map((key) => {
          const { icon: Icon, color, title } = types[key]
          return (
            <button
              key={key}
              aria-pressed={kind === key}
              aria-label={title}
              disabled={!!busy}
              onClick={() => {
                if (key === kind) return
                setPreview(null)
                setAdded(0)
                setError('')
                select(key)
              }}
            >
              <span className={'entry-icon tone ' + color}>
                <Icon size={19} />
              </span>
              <span>
                {title}
                <small>{school[key].length.toLocaleString()}</small>
              </span>
            </button>
          )
        })}
      </div>
      <div aria-live="polite">
        {busy && <p className="wb-status">{busy}</p>}
        {error && (
          <div className="error" role="alert">
            <CircleAlert size={17} />
            {error}
          </div>
        )}
        {added > 0 && (
          <div className="wb-success">
            <CheckCircle2 size={18} />
            {added} {added === 1 ? 'record' : 'records'} {editing ? 'updated' : 'added'}
            <button onClick={() => navigate(kind)}>
              View {kind} <ArrowRight size={16} />
            </button>
          </div>
        )}
      </div>
      {preview ? (
        <section className="panel wb-preview">
          <div className="panel-head">
            <div>
              <h2>Review {kind}</h2>
              <small>
                {preview.filename} · {preview.rows.length} {preview.rows.length === 1 ? 'row' : 'rows'}
              </small>
            </div>
            <div className="wb-actions">
              <button
                className="secondary"
                disabled={!!busy}
                onClick={() => {
                  setPreview(null)
                  setError('')
                }}
              >
                Cancel
              </button>
              <button className="primary" disabled={!!busy || !!issues} onClick={save}>
                {editing ? 'Update' : 'Import'} {kind}
              </button>
            </div>
          </div>
          {issues > 0 && (
            <div className="error" role="alert">
              <CircleAlert size={17} /> Correct {issues} {issues === 1 ? 'row' : 'rows'} in Excel and choose
              the file again.
              <button disabled={!!busy} onClick={() => input.current?.click()}>
                Choose file
              </button>
            </div>
          )}
          <div className="wb-table">
            <table aria-label="Import preview">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Name</th>
                  <th>{label}</th>
                  <th>{kind === 'students' ? 'Class' : types[target].title}</th>
                  {editing && <th>Changes</th>}
                  <th>Check</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map(({ row, value, connections, issues, changes }) => (
                  <tr key={row.row} className={issues.length ? 'wb-invalid' : ''}>
                    <td>{row.row}</td>
                    <td>
                      {row.name || '—'}
                      {editing && <small>{row.id}</small>}
                    </td>
                    <td>{value || '—'}</td>
                    <td>{connections || '—'}</td>
                    {editing && (
                      <td>
                        {changes.map((c) => (
                          <div key={c}>{c}</div>
                        ))}
                      </td>
                    )}
                    <td>{issues.join(' · ') || 'Ready'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="wb-panels">
          <section className="panel">
            <h2>Import {kind}</h2>
            <p>
              Use the first sheet to add up to 500 new records. Enter a name for each row. All other columns
              are optional.
            </p>
            <p>
              {kind === 'students'
                ? 'Use one class ID per student.'
                : 'Separate multiple ' + types[target].label + ' IDs with commas.'}{' '}
              Find IDs on the Reference sheet.
            </p>
            <div className="wb-actions">
              <button className="secondary" disabled={!!busy} onClick={() => exportFile('template')}>
                <Download size={17} />
                Download template
              </button>
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => {
                  setEditing(false)
                  input.current?.click()
                }}
              >
                <Upload size={17} />
                Choose file
              </button>
            </div>
            <small>.xlsx · Up to 2 MB · Review rows before saving</small>
          </section>
          <section className="panel">
            <h2>Update existing {kind}</h2>
            <p>
              Download a current copy, edit the values and upload it to review changes. Keep ID and Version
              unchanged. Blank cells clear existing values. Omitted rows stay unchanged.
            </p>
            {detail === 'email' && (
              <p>Changing an email signs the user out and updates their sign-in address.</p>
            )}
            <div className="wb-actions">
              <button
                className="secondary"
                disabled={!!busy || !school[kind].length}
                onClick={() => exportFile('edit')}
              >
                <Download size={17} />
                Download edit workbook
              </button>
              <button
                className="primary"
                disabled={!!busy || !school[kind].length}
                onClick={() => {
                  setEditing(true)
                  input.current?.click()
                }}
              >
                <Upload size={17} />
                Review edits
              </button>
            </div>
            <small>Up to 500 changes · All rows must pass validation</small>
          </section>
          <section className="panel">
            <h2>Export {kind}</h2>
            <p>
              Download all {kind} with record IDs and linked {types[target].title.toLowerCase()}.
            </p>
            {detail === 'email' && (
              <p>Manage sign-in details separately in {types[kind].title}. Passwords stay out of Excel.</p>
            )}
            <div className="wb-actions">
              <button className="secondary" disabled={!!busy} onClick={() => exportFile('export')}>
                <FileSpreadsheet size={17} />
                Export {kind}
              </button>
            </div>
            <small>
              One worksheet · {school[kind].length.toLocaleString()}{' '}
              {school[kind].length === 1 ? 'record' : 'records'}
            </small>
          </section>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept=".xlsx"
        hidden
        aria-label="Excel workbook"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) inspect(file)
        }}
      />
    </div>
  )
}
