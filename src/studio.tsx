import { createContext, useContext, useState } from 'react'
import { ListChecks, Plus, X } from 'lucide-react'
import { SubmitForm } from './forms'
import type { Write } from './model'
import { Modal } from './ui'
import './studio.css'

interface Rubric {
  id: string
  title: string
  revision: number
  criteria: { label: string; limit: number }[]
}
export interface Assessment extends Rubric {
  scores: number[]
}
export interface StudioState {
  studio?: { rubrics: Rubric[]; web: boolean }
}
export const Rubrics = createContext<Rubric[]>([])

function RubricEditor({ rubric, write, back }: { rubric?: Rubric; write: Write; back: () => void }) {
  const [rows, setRows] = useState(
    rubric?.criteria || [
      { label: '', limit: 60 },
      { label: '', limit: 40 },
    ],
  )
  const total = rows.reduce((n, item) => n + item.limit, 0)
  return (
    <SubmitForm
      close={back}
      submit="Save rubric"
      disabled={total !== 100}
      onSave={async (data) => {
        await write(
          rubric ? 'rubrics/' + rubric.id : 'rubrics',
          { title: data.get('title'), criteria: rows, revision: rubric?.revision },
          rubric ? 'PATCH' : 'POST',
          'Rubric saved',
        )
        back()
      }}
    >
      <label>
        Rubric title
        <input
          name="title"
          data-focus
          required
          maxLength={90}
          defaultValue={rubric?.title}
          placeholder="Research essay"
        />
      </label>
      {rows.map(({ label, limit }, i) => (
        <div className="studio-criterion" key={i}>
          <label>
            Criterion {i + 1}
            <input
              required
              maxLength={100}
              value={label}
              placeholder={['Argument and evidence', 'Clarity and style'][i]}
              onChange={(e) => setRows(rows.map((r, j) => (i === j ? { ...r, label: e.target.value } : r)))}
            />
          </label>
          <label>
            Points
            <input
              aria-label={'Points for criterion ' + (i + 1)}
              type="number"
              min="1"
              max="99"
              required
              value={limit || ''}
              onChange={(e) =>
                setRows(rows.map((r, j) => (i === j ? { ...r, limit: Number(e.target.value) } : r)))
              }
            />
          </label>
          <button
            type="button"
            className="secondary"
            aria-label={'Remove criterion ' + (i + 1)}
            disabled={rows.length === 2}
            onClick={() => setRows(rows.filter((_, j) => j !== i))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <div className="studio-strip">
        <button
          type="button"
          className="text-btn"
          disabled={rows.length >= 12}
          onClick={() => setRows([...rows, { label: '', limit: 0 }])}
        >
          <Plus size={15} /> Add criterion
        </button>
        <strong>{total} / 100 points</strong>
      </div>
      <small>
        Allocate exactly 100 whole points across 2 to 12 criteria. Changes only affect future grades.
      </small>
    </SubmitForm>
  )
}

export function RubricManager({ rubrics, write }: { rubrics: Rubric[]; write: Write }) {
  const [dialog, show] = useState<'list' | 'create' | Rubric>()
  const [error, fail] = useState('')
  const back = () => show('list')
  function close() {
    fail('')
    show(undefined)
  }
  return (
    <>
      <button className="secondary" onClick={back}>
        <ListChecks size={17} /> Grading rubrics
      </button>
      {dialog && (
        <Modal
          title={
            dialog === 'list'
              ? 'Grading rubrics'
              : dialog === 'create'
                ? 'New grading rubric'
                : 'Edit grading rubric'
          }
          close={close}
        >
          {dialog === 'list' ? (
            <>
              <div className="form-body">
                <p>
                  Reuse these criteria when grading homework and assignments. Students see the points awarded
                  for each criterion.
                </p>
                {rubrics.map((r) => (
                  <div className="studio-template" key={r.id}>
                    <strong>{r.title}</strong>
                    {r.criteria.map((c) => (
                      <div className="studio-strip" key={c.label}>
                        <span>{c.label}</span>
                        <b>{c.limit}</b>
                      </div>
                    ))}
                    <div className="studio-strip">
                      <button className="text-btn" onClick={() => show(r)}>
                        Edit
                      </button>
                      <button
                        className="text-btn"
                        onClick={async () => {
                          if (
                            !confirm(
                              'Delete “' +
                                r.title +
                                '”? Existing grades and their criteria will stay available.',
                            )
                          )
                            return
                          fail('')
                          try {
                            await write(
                              'rubrics/' + r.id,
                              { revision: r.revision },
                              'DELETE',
                              'Rubric deleted',
                            )
                          } catch (e) {
                            fail((e as Error).message)
                          }
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
                {error && <small role="alert">{error}</small>}
              </div>
              <div className="modal-actions">
                <button className="secondary" onClick={close}>
                  Done
                </button>
                <button className="primary" onClick={() => show('create')}>
                  <Plus size={16} /> New rubric
                </button>
              </div>
            </>
          ) : (
            <RubricEditor rubric={dialog === 'create' ? undefined : dialog} write={write} back={back} />
          )}
        </Modal>
      )}
    </>
  )
}
export function RubricResult({ assessment }: { assessment: Assessment }) {
  return (
    <div className="studio-result">
      <strong>{assessment.title}</strong>
      {assessment.criteria.map((item, i) => (
        <div className="studio-strip" key={item.label}>
          <span>{item.label}</span>
          <b>
            {assessment.scores[i]}/{item.limit}
          </b>
        </div>
      ))}
    </div>
  )
}
function version(row: Rubric) {
  return row.id + ':' + row.revision
}
export function RubricScore({ feedback }: { feedback?: { score: number; rubric?: Assessment } }) {
  const rubrics = useContext(Rubrics)
  const original = feedback?.rubric
  const options =
    original && !rubrics.some((r) => version(r) === version(original)) ? [original, ...rubrics] : rubrics
  const [selection, choose] = useState(original ? version(original) : '')
  const selected = options.find((r) => version(r) === selection)
  const [scores, setScores] = useState<string[]>(original?.scores.map(String) || [])
  const total = scores.reduce((n, v) => n + Number(v), 0)
  return (
    <>
      {!!options.length && (
        <label>
          Grading method
          <select
            value={selection}
            onChange={(e) => {
              choose(e.target.value)
              setScores(original && version(original) === e.target.value ? original.scores.map(String) : [])
            }}
          >
            <option value="">Single score</option>
            {options.map((r) => (
              <option key={version(r)} value={version(r)}>
                {r.title}
                {r === original ? ' (original)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected ? (
        <div className="studio-template">
          <input name="rubricId" type="hidden" value={selected.id} />
          <input name="rubricRevision" type="hidden" value={selected.revision} />
          {selected.criteria.map(({ label, limit }, i) => (
            <label key={label}>
              {label} · out of {limit}
              <input
                type="number"
                name="criterionScore"
                required
                min="0"
                max={limit}
                value={scores[i] || ''}
                onChange={(e) => {
                  const copy = scores.slice()
                  copy[i] = e.target.value
                  setScores(copy)
                }}
              />
            </label>
          ))}
          <strong aria-live="polite">Total score · {total}/100</strong>
          <input name="score" type="hidden" value={total} />
        </div>
      ) : (
        <label>
          Score out of 100
          <input name="score" type="number" min="0" max="100" required defaultValue={feedback?.score} />
        </label>
      )}
    </>
  )
}
export function rubricInput(data: FormData) {
  if (!data.has('rubricId')) return undefined
  return {
    id: data.get('rubricId'),
    revision: Number(data.get('rubricRevision')),
    scores: data.getAll('criterionScore').map(Number),
  }
}
