import { useBranding } from './school-brand'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  BusFront,
  Check,
  ChevronDown,
  Ellipsis,
  Link2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRoundPlus,
  X,
} from 'lucide-react'
import {
  assignmentLabels,
  collections,
  matches,
  types,
  type Actions,
  type Collection,
  type Entity,
  type Item,
  type Person,
} from './model'

export function Brand() {
  const { logo } = useBranding()
  return (
    <div className="brand">
      <img style={{ objectFit: 'contain' }} src={logo || '/classwell.svg'} alt="" width="38" height="38" />
      Classwell
    </div>
  )
}

const palette = ['mint', 'lilac', 'peach', 'blue', 'pink', 'yellow']
function colorFor(id: string) {
  return palette[((Number(id.split('-')[1]) || 1) - 1) % palette.length]
}
export function initials(name: string) {
  const words = name.trim().split(/\s+/)
  return (words[0][0] + (words.length > 1 ? words.at(-1)![0] : '')).toUpperCase()
}
export function Avatar({ person, size = 34 }: { person: Person; size?: number }) {
  return person.avatar ? (
    <img alt="" width={size} height={size} src={person.avatar} className="avatar" />
  ) : (
    <span
      aria-hidden
      className={'avatar tone ' + colorFor(person.id)}
      style={{ width: size, height: size, fontSize: size * 0.37 }}
    >
      {initials(person.name)}
    </span>
  )
}
export function EntryIcon({ kind, item, size = 35 }: { kind: Collection; item: Item; size?: number }) {
  if ('email' in item) return <Avatar person={item} size={size} />
  const Icon = types[kind].icon
  const short = kind === 'classes' && item.name.match(/^(?:grade|class)\s+([a-z\d -]{1,4})$/i)?.[1]
  return (
    <span
      className={'entry-icon tone ' + colorFor(item.id)}
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.39 }}
    >
      {short || <Icon size={size * 0.54} />}
    </span>
  )
}
export function Empty({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Search size={24} />
      <b>{title}</b>
      {hint && <span>{hint}</span>}
      {children}
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
  icon,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  icon?: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const autofocus = dialog.querySelector<HTMLElement>('[data-focus]')
    if (autofocus) autofocus.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={close}
      aria-labelledby="dialog-title"
      onClick={(event) => {
        if (event.target === ref.current) close()
      }}
    >
      <div className="modal-content">
        <div className="modal-head">
          {icon}
          <h2 id="dialog-title">{title}</h2>
          <button aria-label="Close" className="icon-btn" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

interface PopupProps {
  label: string
  trigger: ReactNode
  children: ReactNode
  cls?: string
  name?: string
}
export function Popup({ label, trigger, children, cls = 'icon-btn', name = '' }: PopupProps) {
  const [expanded, setExpanded] = useState(false)
  const [above, setAbove] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!expanded) return
    const off = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setExpanded(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', off)
    document.addEventListener('focusin', off)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', off)
      document.removeEventListener('focusin', off)
      document.removeEventListener('keydown', esc)
    }
  }, [expanded])
  return (
    <div ref={root} className={'popup ' + name}>
      <button
        ref={triggerRef}
        aria-label={label}
        aria-expanded={expanded}
        className={cls}
        onClick={(e) => {
          const pos = e.currentTarget.getBoundingClientRect()
          setAbove(pos.top > 260 && pos.bottom > window.innerHeight - 220)
          setExpanded(!expanded)
        }}
      >
        {trigger}
      </button>
      {expanded && (
        <div className={'pop-content ' + (above ? 'above' : '')} onClick={() => setExpanded(false)}>
          {children}
        </div>
      )}
    </div>
  )
}

export function QuickAdd({ open }: { open: Actions['open'] }) {
  return (
    <Popup
      label="Quick add"
      cls="primary"
      trigger={
        <>
          <Plus size={19} />
          Quick add
          <ChevronDown size={16} />
        </>
      }
    >
      {collections.map((kind) => {
        const { icon: Icon, label } = types[kind]
        return (
          <button key={kind} onClick={() => open({ type: 'editor', kind })}>
            <Icon />
            Add {label}
          </button>
        )
      })}
      <button onClick={() => open({ type: 'addTransporter' })}>
        <BusFront />
        Add transporter
      </button>
    </Popup>
  )
}

export function RowActions({ open, kind, item }: { open: Actions['open'] } & Entity) {
  return (
    <Popup label={'Actions for ' + item.name} trigger={<Ellipsis size={20} />}>
      <button onClick={() => open({ type: 'details', kind, item })}>
        <ArrowRight />
        View details
      </button>
      <button onClick={() => open({ type: 'editor', kind, item })}>
        <Pencil />
        Edit {types[kind].label}
      </button>
      <button onClick={() => open({ type: 'assign', kind, item })}>
        {kind === 'classes' || kind === 'subjects' || kind === 'teachers' ? <Link2 /> : <UserRoundPlus />}
        {assignmentLabels[kind]}
      </button>
      {kind === 'subjects' && (
        <button onClick={() => open({ type: 'assign', kind, item, target: 'teachers' })}>
          <UserRoundPlus /> Assign teachers
        </button>
      )}
      <button className="danger" onClick={() => open({ type: 'remove', kind, item })}>
        <Trash2 />
        Delete {types[kind].label}
      </button>
    </Popup>
  )
}

export function Selection({
  items,
  selected,
  setSelected,
  title,
  kind,
}: {
  items: Item[]
  selected: string[]
  setSelected: (items: string[]) => void
  title: string
  kind: Collection
}) {
  const [query, setQuery] = useState('')
  const options = items.filter((i) => matches(i, query))
  const all = options.length > 0 && options.every((i) => selected.includes(i.id))
  const toggleAll = () => {
    const ids = options.map((i) => i.id)
    setSelected(all ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])])
  }
  return (
    <fieldset>
      <legend>
        {title} <span className="muted">({selected.length} selected)</span>
      </legend>
      {items.length === 0 ? (
        <p className="subtle">Add {types[kind].title.toLowerCase()} to the school to link them here.</p>
      ) : (
        <div className="selection">
          <div className="selection-tools">
            <Search size={16} />
            <input
              type="search"
              value={query}
              aria-label={'Find ' + kind}
              placeholder={'Find ' + kind + '…'}
              onChange={(e) => setQuery(e.target.value)}
            />
            {kind !== 'students' && (
              <button className="text-btn" type="button" disabled={!options.length} onClick={toggleAll}>
                {all ? 'Clear' : 'Select all'}
              </button>
            )}
          </div>
          <div className="options">
            {options.map((item) => {
              const checked = selected.includes(item.id)
              return (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelected(checked ? selected.filter((id) => id !== item.id) : [...selected, item.id])
                    }
                  />
                  <span className="check">{checked && <Check size={14} />}</span>
                  <span>{item.name}</span>
                  <small>
                    {'room' in item
                      ? item.room && 'Room ' + item.room
                      : 'code' in item
                        ? item.code || item.id
                        : item.id}
                  </small>
                </label>
              )
            })}
            {!options.length && <p className="no-match">No matching {kind}</p>}
          </div>
        </div>
      )}
    </fieldset>
  )
}
