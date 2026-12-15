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

function OverlapResults({ submissions, instructions }: { submissions: Submission[]; instructions: string }) {
  const [minimum, setMinimum] = useState(40)
  const { pairs, eligible } = useMemo(() => compare(submissions, instructions), [submissions, instructions])
  const matches = pairs.filter((pair) => pair.score >= minimum)
  return (
    <div className="similarity-report">
      <p>
        Compares typed text within this assignment only. Files and external sources are excluded. A match
        requires human review and does not prove plagiarism.
      </p>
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

export function SimilarityCheck(props: { submissions: Submission[]; instructions: string }) {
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
