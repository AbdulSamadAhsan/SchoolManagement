import { useBranding } from './school-brand'
import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ContactRound, GraduationCap, Printer, Search } from 'lucide-react'
import {
  compare,
  matches,
  schoolYear,
  teacherSubjects,
  type Actions,
  type Person,
  type School,
} from './model'
import { Avatar, Empty, initials } from './ui'
import './id-cards.css'

type Card = {
  person: Person
  role: 'Student' | 'Teacher'
  detail: string
}

// Code 39 symbols for the identifiers issued by the school (STU-… and TCH-…).
// Each nine-bit pattern alternates bars and spaces. A set bit means a wide element.
const symbols: Record<string, number> = {
  '*': 0x094,
  '-': 0x085,
  S: 0x046,
  T: 0x016,
  U: 0x181,
  C: 0x148,
  H: 0x10c,
  0: 0x034,
  1: 0x121,
  2: 0x061,
  3: 0x160,
  4: 0x031,
  5: 0x130,
  6: 0x070,
  7: 0x025,
  8: 0x124,
  9: 0x064,
}

function Barcode({ id }: { id: string }) {
  if (!/^(STU|TCH)-\d+$/.test(id)) return null
  let x = 20
  let bars = ''
  for (const character of '*' + id + '*') {
    for (let i = 0; i < 9; i++) {
      const width = symbols[character] & (256 >> i) ? 5 : 2
      if (i % 2 === 0) bars += 'M' + x + ' 0h' + width + 'v40h-' + width + 'Z'
      x += width
    }
    x += 2
  }
  return (
    <svg aria-hidden="true" viewBox={'0 0 ' + (x + 18) + ' 40'} preserveAspectRatio="none">
      <path d={bars} fill="#132925" />
    </svg>
  )
}

function IdentityCard({ card, year }: { card: Card; year: string }) {
  const { name: schoolName, logo } = useBranding()
  const { person, role, detail } = card
  const length = person.name.length
  const fontSize = length > 80 ? 2.4 : length > 54 ? 3 : length > 34 ? 3.7 : length > 20 ? 4.5 : 5.3
  return (
    <article
      className={'idc-card ' + (role === 'Teacher' ? 'idc-teacher' : '')}
      aria-label={role + ' ID card for ' + person.name}
    >
      <div className="idc-band">
        <svg aria-hidden="true" viewBox="0 0 440 66" preserveAspectRatio="none">
          <path d="M0 0h440v66H0Z" fill="var(--card-ink)" />
          <path d="M285 66Q350 60 403 0h37v66Z" fill="var(--card-accent)" opacity=".32" />
          <path d="M327 66q59-5 113-55v55Z" fill="var(--card-accent)" opacity=".7" />
          <path d="M382 66q29-3 58-24v24Z" fill="#ffd873" />
        </svg>
        <img style={{ objectFit: 'contain' }} src={logo || '/classwell.svg'} alt="" />
        <div>
          <b style={{ fontSize: schoolName.length > 30 ? '3.5cqw' : undefined }}>{schoolName}</b>
          <span>{year}</span>
        </div>
      </div>
      <div className="idc-information">
        {person.avatar ? (
          <img className="idc-portrait" alt="" src={person.avatar} />
        ) : (
          <span className="idc-portrait" aria-hidden="true">
            {initials(person.name)}
          </span>
        )}
        <div className="idc-info-text">
          <span>{role}</span>
          <b style={{ fontSize: fontSize + 'cqw' }}>{person.name}</b>
          {detail && <p title={detail}>{detail}</p>}
        </div>
      </div>
      <div className="idc-number">
        <div>
          <span>{role} ID</span>
          <b>{person.id}</b>
        </div>
        <Barcode id={person.id} />
      </div>
    </article>
  )
}

function identityCards(school: School) {
  const classes = new Map(school.classes.map((c) => [c.id, c.name]))
  const cards = new Map<string, Card>()
  for (const person of school.students) {
    cards.set(person.id, { person, role: 'Student', detail: classes.get(person.classId || '') || '' })
  }
  for (const person of school.teachers) {
    const detail = teacherSubjects(school, person)
      .map((s) => s.name)
      .join(' · ')
    cards.set(person.id, { person, role: 'Teacher', detail })
  }
  return cards
}

export function PersonalCard({ school, personId }: { school: School; personId: string }) {
  const card = identityCards(school).get(personId)
  const year = schoolYear(school)
  if (!card) return <Empty title="No card available" />
  return (
    <div className="idc-page">
      <section className="panel idc-preview" aria-label="Card preview">
        <div className="panel-head">
          <h2>ID card</h2>
          <button className="secondary" onClick={() => window.print()}>
            <Printer />
            Print / Save PDF
          </button>
        </div>
        <div className="idc-stage">
          <IdentityCard card={card} year={year} />
        </div>
        <p className="idc-hint">
          Print at 100% scale for a standard 85.6 × 54 mm card. Choose Save as PDF to download a copy.
        </p>
      </section>
      <div className="idc-sheet">
        <IdentityCard card={card} year={year} />
      </div>
    </div>
  )
}

export function IdCards({ school }: Actions) {
  const [teachers, setTeachers] = useState(false)
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<string[]>([])
  const [previewId, setPreviewId] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const year = schoolYear(school)
  const people = teachers ? school.teachers : school.students
  const category = teachers ? 'teachers' : 'students'
  const groups = teachers ? school.subjects : school.classes
  const cards = identityCards(school)
  const results = people
    .filter((person) => {
      if (filter) {
        const ids = 'subjectIds' in person ? person.subjectIds : person.classId ? [person.classId] : []
        if (filter === 'unassigned' ? ids.length : !ids.includes(filter)) return false
      }
      return matches(person, query)
    })
    .sort(compare)
  const selected = selection.flatMap((id) => (cards.has(id) ? [cards.get(id)!] : []))
  const ids = new Set(selected.map((card) => card.person.id))
  const marked = results.filter((p) => ids.has(p.id)).length
  const all = results.length > 0 && marked === results.length
  const index = Math.max(
    selected.findIndex((card) => card.person.id === previewId),
    0,
  )
  const preview = selected[index] || cards.get(results[0]?.id)

  function changeFilter(value: string) {
    setFilter(value)
    list.current?.scrollTo(0, 0)
  }
  function changeRole(showTeachers: boolean) {
    setTeachers(showTeachers)
    changeFilter('')
    setQuery('')
  }
  function toggle(id: string) {
    if (ids.has(id)) {
      setSelection(selection.filter((value) => value !== id))
      if (previewId === id)
        setPreviewId(selected[index + 1]?.person.id || selected[index - 1]?.person.id || '')
    } else {
      setSelection([...selection, id])
      setPreviewId(id)
    }
  }
  function toggleResults() {
    const matches = new Set(results.map((p) => p.id))
    setSelection(
      all ? selection.filter((id) => !matches.has(id)) : [...new Set([...selection, ...matches])],
    )
    if (!all) setPreviewId(results[0].id)
  }

  return (
    <div className="idc-page">
      <div className="page-head">
        <h1>ID cards</h1>
        <button className="primary" disabled={!selected.length} onClick={() => window.print()}>
          <Printer /> Print / Save PDF
        </button>
      </div>
      <div className="idc-layout">
        <section className="panel idc-picker" aria-label="Choose cardholders">
          <div className="idc-tools">
            <div className="idc-types">
              <button
                aria-label="Student cards"
                aria-pressed={!teachers}
                onClick={() => changeRole(false)}
              >
                <GraduationCap size={18} /> Students
              </button>
              <button
                aria-label="Teacher cards"
                aria-pressed={teachers}
                onClick={() => changeRole(true)}
              >
                <ContactRound size={17} /> Teachers
              </button>
            </div>
            <div className="idc-filters">
              <label className="filter-search">
                <Search size={17} />
                <input
                  type="search"
                  aria-label={'Search ' + category}
                  placeholder="Name or ID"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    list.current?.scrollTo(0, 0)
                  }}
                />
              </label>
              <select
                value={filter}
                onChange={(event) => changeFilter(event.target.value)}
                aria-label={teachers ? 'Subject' : 'Class'}
              >
                <option value="">All {teachers ? 'subjects' : 'classes'}</option>
                {[...groups].sort(compare).map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
                <option value="unassigned">Unassigned</option>
              </select>
            </div>
          </div>
          <div className="idc-summary">
            <label>
              <input
                type="checkbox"
                aria-label="Select all results"
                checked={all}
                disabled={!results.length}
                ref={(element) => {
                  if (element) element.indeterminate = marked > 0 && !all
                }}
                onChange={toggleResults}
              />
              Select all ({results.length})
            </label>
            <button className="text-btn" disabled={!selected.length} onClick={() => setSelection([])}>
              Clear selection
            </button>
          </div>
          <div className="idc-list" ref={list}>
            {results.map((person) => (
              <label className="idc-person" key={person.id}>
                <input
                  type="checkbox"
                  aria-label={'Select ' + person.name}
                  checked={ids.has(person.id)}
                  onChange={() => toggle(person.id)}
                />
                <Avatar person={person} size={35} />
                <span>
                  <b>{person.name}</b>
                  <small>{person.id}</small>
                </span>
                <span className="idc-detail">{cards.get(person.id)!.detail || 'Unassigned'}</span>
              </label>
            ))}
            {!results.length && (
              <Empty
                title={people.length ? 'No matching ' + category : 'No ' + category + ' yet'}
                hint={
                  people.length
                    ? 'Try a different name or filter.'
                    : 'Add ' + category + ' to generate their ID cards.'
                }
              />
            )}
          </div>
        </section>
        <section className="panel idc-preview" aria-label="Card preview">
          <div className="panel-head">
            <h2>Card preview</h2>
            <span className="tag" role="status">
              {selected.length} selected
            </span>
          </div>
          <div className="idc-stage">
            {preview ? (
              <IdentityCard card={preview} year={year} />
            ) : (
              <Empty title="No card to preview" hint="Choose a student or teacher." />
            )}
          </div>
          <div className="idc-pager">
            {selected.length > 1 && (
              <>
                <button
                  className="icon-btn"
                  aria-label="Previous card"
                  disabled={index === 0}
                  onClick={() => setPreviewId(selected[index - 1].person.id)}
                >
                  <ChevronLeft />
                </button>
                <span aria-live="polite">
                  {index + 1} of {selected.length}
                </span>
                <button
                  className="icon-btn"
                  aria-label="Next card"
                  disabled={index === selected.length - 1}
                  onClick={() => setPreviewId(selected[index + 1].person.id)}
                >
                  <ChevronRight />
                </button>
              </>
            )}
            {preview && (
              <button className="text-btn" onClick={() => toggle(preview.person.id)}>
                {selected.length ? 'Remove card' : 'Select this card'}
              </button>
            )}
          </div>
          <p className="idc-hint">
            Print the selected cards at 100% scale for a standard 85.6 × 54 mm size. Choose Save as PDF
            in the print dialog to download them.
          </p>
        </section>
      </div>
      <div className="idc-sheet">
        {selected.map((card) => (
          <IdentityCard key={card.person.id} card={card} year={year} />
        ))}
      </div>
    </div>
  )
}
