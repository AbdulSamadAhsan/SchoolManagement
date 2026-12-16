import { workFiles } from './work-files'
import type { Source } from './studio-text'
import { useMemo, useState } from 'react'
import { ScanSearch } from 'lucide-react'
import type { Submission } from './coursework'
import './faculty-similarity.css'

function phrases(text: string) {
  const tokens =
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) || []
  const phrases = new Set<string>()
  for (let i = 3; i < tokens.length; i++) phrases.add(tokens.slice(i - 3, i + 1).join(' '))
  return { phrases, words: tokens.length }
}

// Compare distinct four-word sequences, excluding those supplied in the
// assignment. A partial copy can be detected even when lengths differ.
function compare(submissions: Submission[], instructions: string) {
  const ignored = phrases(instructions).phrases
  const docs = submissions
    .map((submission) => {
      const { phrases: grams, words } = phrases(submission.details)
      for (const gram of grams) if (ignored.has(gram)) grams.delete(gram)
      return { submission, grams, words }
    })
    .filter((item) => item.words >= 8 && item.grams.size >= 3)
  const pairs = []
  const seen = new Map<string, number[]>()
  for (const [index, doc] of docs.entries()) {
    const overlaps = new Map<number, number>()
    for (const phrase of doc.grams) {
      let matches = seen.get(phrase)
      if (!matches) seen.set(phrase, (matches = []))
      for (const other of matches) overlaps.set(other, (overlaps.get(other) || 0) + 1)
      matches.push(index)
    }
    for (const [other, count] of overlaps) {
      const peer = docs[other]
      const score = Math.round((100 * count) / Math.min(doc.grams.size, peer.grams.size))
      if (count >= 3 && score >= 20) pairs.push({ doc, peer, count, score })
    }
  }
  return { eligible: docs.length, pairs: pairs.sort((a, b) => b.score - a.score || b.count - a.count) }
}

function Sources({ web, submissions, instructions }: CheckProps) {
  const [selected, setSelected] = useState(submissions[0]?.id)
  const [query, setQuery] = useState('')
  const [approved, approve] = useState(false)
  const [provider, choose] = useState('wikipedia')
  const [pending, setPending] = useState(false)
  const [error, fail] = useState('')
  const [results, setResults] = useState<Source[]>()
  const submission = submissions.find((s) => s.id === selected)
  const input = phrases(submission?.details || '').phrases
  for (const gram of phrases(instructions).phrases) input.delete(gram)
  function reset() {
    setResults(undefined)
    fail('')
    approve(false)
  }
  async function check() {
    if (!approved || !query.trim() || pending) return
    setPending(true)
    reset()
    try {
      const { lookup } = await import('./studio-text')
      setResults(await lookup(query.trim(), provider))
    } catch {
      fail('Search unavailable. Check your connection or try again later.')
    } finally {
      setPending(false)
    }
  }
  const matches = results
    ?.map((source) => {
      const sourcePhrases = phrases(source.text).phrases
      const common = [...sourcePhrases].filter((gram) => input.has(gram))
      return { source, common }
    })
    .sort((a, b) => b.common.length - a.common.length)
  return (
    <details>
      <summary>Check internet sources</summary>
      <fieldset className="studio-sources" disabled={pending}>
        <label>
          Compare submission
          <select
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value)
              setQuery('')
              reset()
            }}
          >
            {submissions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.studentName} · {s.studentId}
              </option>
            ))}
          </select>
        </label>
        {web && (
          <label>
            Source
            <select
              value={provider}
              onChange={(e) => {
                choose(e.target.value)
                reset()
              }}
            >
              <option value="wikipedia">English Wikipedia</option>
              <option value="web">Web via Brave Search</option>
            </select>
          </label>
        )}
        {!input.size ? (
          <small>Include files or choose a submission with four or more words beyond the instructions.</small>
        ) : (
          <>
            <label>
              Public search phrase
              <input
                value={query}
                minLength={8}
                maxLength={180}
                placeholder="8–180 characters"
                onChange={(e) => {
                  setQuery(e.target.value)
                  reset()
                }}
              />
            </label>
            <button
              className="text-btn"
              type="button"
              onClick={() => {
                setQuery(
                  (submission?.details || '')
                    .trim()
                    .replace(/\s+/g, ' ')
                    .split(' ')
                    .slice(0, 10)
                    .join(' ')
                    .slice(0, 180),
                )
                reset()
              }}
            >
              Preview first ten words
            </button>
            <small>
              Remove names and personal details. Only this phrase goes to{' '}
              {provider === 'web' ? 'Brave Search' : 'Wikipedia'}. Matching runs in your browser.
            </small>
            <label className="studio-check">
              <input type="checkbox" checked={approved} onChange={(e) => approve(e.target.checked)} />I have
              permission to share this non-identifying search phrase.
            </label>
            <button
              type="button"
              className="secondary"
              disabled={!approved || query.trim().length < 8}
              onClick={check}
            >
              {pending ? 'Checking…' : 'Search and compare'}
            </button>
          </>
        )}
      </fieldset>
      {error && <small role="alert">{error}</small>}
      {matches && (
        <p>
          {matches.length
            ? 'Compared ' + matches.length + ' source excerpts. Review each match in context.'
            : 'No excerpts found. Try a shorter phrase.'}
        </p>
      )}
      {matches?.map(({ source, common }, index) => (
        <article className="studio-source" key={index}>
          <a target="_blank" rel="noopener noreferrer" href={source.url}>
            {source.title}
          </a>
          <strong>{common.length} shared four-word phrases</strong>
          {common.length > 0 && (
            <small>
              {common
                .slice(0, 3)
                .map((phrase) => '“' + phrase + '”')
                .join(', ')}
            </small>
          )}
          <details>
            <summary>Source excerpt</summary>
            <p>{source.text}</p>
          </details>
        </article>
      ))}
    </details>
  )
}

type CheckProps = { submissions: Submission[]; instructions: string; web?: boolean }
function OverlapResults({ submissions: responses, instructions, web }: CheckProps) {
  const [minimum, setMinimum] = useState(40)
  const [files, setFiles] = useState<Map<string, string>>()
  const [busy, setBusy] = useState(false)
  const [skipped, setSkipped] = useState<string[]>([])
  const attachments = responses.flatMap((s) => workFiles(s).map((file) => ({ s, file })))
  const filesCount = attachments.length
  const submissions = useMemo(
    () =>
      files
        ? responses.map((s) => {
            const text = workFiles(s)
              .map((file) => files.get(s.id + ':' + s.revision + ':' + file.id))
              .filter(Boolean)
              .join('\n')
            return text ? { ...s, details: (s.details + '\n' + text).trim() } : s
          })
        : responses,
    [responses, files],
  )
  const { pairs, eligible } = useMemo(() => compare(submissions, instructions), [submissions, instructions])
  const matches = pairs.filter((pair) => pair.score >= minimum)
  async function scan() {
    setBusy(true)
    const map = new Map<string, string>()
    const missing = []
    let budget = 1000000
    for (const { s, file } of attachments) {
      const label = s.studentName + ' · ' + file.name
      if (budget <= 0) {
        missing.push(label + ' (batch limit)')
        continue
      }
      if (!/\.(txt|csv|docx|xlsx|pptx|pdf)$/i.test(file.name)) {
        missing.push(label + ' (image)')
        continue
      }
      try {
        const { extract } = await import('./studio-text')
        const text = (await extract(file.id)).slice(0, budget)
        if (!text) throw new Error()
        map.set(s.id + ':' + s.revision + ':' + file.id, text)
        budget -= text.length
      } catch {
        missing.push(label + ' (unavailable or no readable text)')
      }
    }
    setFiles(map)
    setSkipped(missing)
    setBusy(false)
  }
  return (
    <div className="similarity-report">
      <p>
        Compare typed work and optional attachments. A match requires human review and does not prove
        plagiarism.
      </p>
      {!!filesCount && (
        <>
          <button type="button" className="secondary" onClick={scan} disabled={busy}>
            {busy ? 'Reading files…' : files ? 'Recheck files' : 'Include files'}
          </button>
          <small>
            Reads text locally from TXT, CSV, DOCX, PPTX, XLSX and text PDFs. Up to 40 PDF pages, 40,000
            characters per file and one million per batch. Images and scans need manual review.
          </small>
          {files && (
            <small role="status">
              {attachments.filter(({ s, file }) => files.has(s.id + ':' + s.revision + ':' + file.id)).length}{' '}
              of {filesCount} files included.
            </small>
          )}
          {!!skipped.length && (
            <details>
              <summary>Skipped files ({skipped.length})</summary>
              {skipped.map((reason, i) => (
                <p key={i}>{reason}</p>
              ))}
            </details>
          )}
        </>
      )}
      <Sources web={web} instructions={instructions} submissions={submissions} />
      <small>
        {eligible} of {submissions.length} submissions qualify. Each needs eight words and three distinct
        four-word phrases beyond the instructions. Scores measure shared phrases as a percentage of the
        smaller set.
      </small>
      <label>
        Minimum overlap
        <select value={minimum} onChange={(e) => setMinimum(Number(e.target.value))}>
          {[20, 40, 60, 80, 100].map((n) => (
            <option key={n} value={n}>
              {n}%
            </option>
          ))}
        </select>
      </label>
      {eligible < 2 ? (
        <p>Two qualifying submissions are required.</p>
      ) : (
        <p>
          <b>
            {matches.length} {matches.length === 1 ? 'pair' : 'pairs'} with at least three shared phrases
          </b>
        </p>
      )}
      {matches.slice(0, 50).map(({ doc, peer, score, count }) => (
        <details key={doc.submission.id + peer.submission.id}>
          <summary>
            {score}% · {doc.submission.studentName} and {peer.submission.studentName}
          </summary>
          <p>
            {count} shared phrases. Examples include{' '}
            {[...doc.grams]
              .filter((gram) => peer.grams.has(gram))
              .slice(0, 3)
              .map((phrase) => '“' + phrase + '”')
              .join(', ')}
            .
          </p>
          {[doc, peer].map(({ submission }) => (
            <div key={submission.id}>
              <strong>
                {submission.studentName} · {submission.studentId}
              </strong>
              <p>{submission.details}</p>
            </div>
          ))}
        </details>
      ))}
      {matches.length > 50 && <small>Showing the 50 closest matches.</small>}
    </div>
  )
}

export function SimilarityCheck(props: CheckProps) {
  const [active, show] = useState(false)
  return (
    <div>
      <button type="button" className="secondary" aria-expanded={active} onClick={() => show(!active)}>
        <ScanSearch size={17} />
        {active ? 'Hide similarity report' : 'Check for plagiarism'}
      </button>
      {active && <OverlapResults {...props} />}
    </div>
  )
}
