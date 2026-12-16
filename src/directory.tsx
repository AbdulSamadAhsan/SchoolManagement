import { useEffect, useRef, useState } from 'react'
import { ArrowDownAZ, ArrowLeft, ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react'
import {
  classesOf,
  compare,
  labelFor,
  managementPages,
  matches,
  teacherSubjects,
  types,
  type Actions,
  type Classroom,
  type Collection,
  type Item,
} from './model'
import { ActivityList, ClassTable } from './dashboard'
import { Empty, EntryIcon, RowActions } from './ui'

export function ActivityPage({ school, navigate }: Actions) {
  const [filter, setFilter] = useState('')
  return (
    <>
      <button className="text-btn back" onClick={() => navigate('dashboard')}>
        <ArrowLeft /> Dashboard
      </button>
      <div className="page-head">
        <h1>Activity log</h1>
        <select aria-label="Filter activity" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All activity</option>
          {Object.values(managementPages)
            .filter(
              (page, index, pages) =>
                page.log !== 'idcard' && pages.findIndex((entry) => entry.log === page.log) === index,
            )
            .map(({ log, title }) => (
              <option key={log} value={log}>
                {title}
              </option>
            ))}
          {Object.values(types).map((t) => (
            <option key={t.label} value={t.label}>
              {t.title}
            </option>
          ))}
        </select>
      </div>
      <section className="panel log">
        <ActivityList activity={school.activity.filter((a) => !filter || a.kind === filter)} />
      </section>
    </>
  )
}

function PeopleAndSubjects({ kind, rows, school, open }: { kind: Collection; rows: Item[] } & Actions) {
  const admin = school.user.role === 'admin'
  const secondary =
    kind === 'teachers'
      ? 'Subjects'
      : kind === 'parents'
        ? 'Children'
        : kind === 'students'
          ? 'Class'
          : 'Classes'
  return (
    <table className="directory-table">
      <thead>
        <tr>
          <th>Name</th>
          <th className="record-id">{kind === 'subjects' ? 'Subject code' : 'ID'}</th>
          <th>{secondary}</th>
          <th className="actions-cell">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((item) => {
          const links =
            'studentIds' in item
              ? school.students.filter((s) => item.studentIds.includes(s.id))
              : 'subjectIds' in item
                ? teacherSubjects(school, item)
                : classesOf(school, item)
          const details = () => open({ type: 'details', kind, item })
          return (
            <tr key={item.id} onClick={details}>
              <td>
                <button className="item-link">
                  <EntryIcon kind={kind} item={item} />
                  <span>
                    {item.name}
                    {'email' in item && <small>{item.email}</small>}
                  </span>
                </button>
              </td>
              <td className="record-id">{'code' in item ? item.code || '—' : item.id}</td>
              <td>
                <div className="tags">
                  {links.slice(0, 2).map((link) =>
                    kind === 'subjects' || kind === 'teachers' ? (
                      <button
                        key={link.id}
                        className="tag"
                        onClick={(event) => {
                          event.stopPropagation()
                          open({
                            type: 'details',
                            kind: kind === 'subjects' ? 'classes' : 'subjects',
                            item: link,
                          })
                        }}
                      >
                        {link.name}
                      </button>
                    ) : (
                      <span className="tag" title={link.name} key={link.id}>
                        {link.name}
                      </span>
                    ),
                  )}
                  {links.length > 2 && <span className="tag extra">+{links.length - 2}</span>}
                  {!links.length &&
                    (kind === 'teachers' && admin ? (
                      <button
                        className="text-btn assign-empty"
                        aria-label={'Assign subjects for ' + item.name}
                        onClick={(event) => {
                          event.stopPropagation()
                          open({ type: 'assign', kind, item })
                        }}
                      >
                        Assign subjects
                      </button>
                    ) : (
                      <span className="muted">{kind === 'parents' ? 'None linked' : 'Unassigned'}</span>
                    ))}
                </div>
              </td>
              <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                {admin ? (
                  <RowActions kind={kind} item={item} open={open} />
                ) : (
                  <button className="icon-btn" aria-label={'View ' + item.name} onClick={details}>
                    <ChevronRight />
                  </button>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function Directory({ kind, ...actions }: { kind: Collection } & Actions) {
  const { school, open } = actions
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState(kind === 'classes' ? 'name' : 'newest')
  const [page, setPage] = useState(0)
  const count = school[kind].length
  const previousCount = useRef(count)
  useEffect(() => {
    if (count > previousCount.current) {
      setPage(0)
      setQuery('')
      setFilter('')
      setSort('newest')
    }
    previousCount.current = count
  }, [count])
  const user = school.user
  const title = labelFor(user, kind)
  const admin = user.role === 'admin'
  const label = types[kind].label
  const filterBy = kind === 'teachers' ? 'subjects' : 'classes'
  const filtered = school[kind].filter((item) => {
    if (!matches(item, query)) return false
    if (!filter) return true
    if ('subjectIds' in item)
      return filter === 'none' ? !item.subjectIds.length : item.subjectIds.includes(filter)
    const linked = classesOf(school, item)
    return filter === 'none' ? !linked.length : linked.some((c) => c.id === filter)
  })
  if (sort === 'name') filtered.sort(compare)
  else if (sort === 'reverse') filtered.sort((a, b) => compare(b, a))
  else filtered.reverse()
  const perPage = 10
  const lastPage = Math.max(0, Math.ceil(filtered.length / perPage) - 1)
  const currentPage = Math.min(page, lastPage)
  const from = currentPage * perPage
  const rows = filtered.slice(from, from + perPage)
  const filters = !!(query || filter)
  return (
    <>
      <div className="page-head">
        <h1>
          {title}
          <span className="counter">{school[kind].length}</span>
        </h1>
        {admin && (
          <button className="primary" onClick={() => open({ type: 'editor', kind })}>
            <Plus size={18} />
            Add {label}
          </button>
        )}
      </div>
      <section className="panel directory">
        <div className="toolbar">
          <label className="filter-search">
            <Search size={18} />
            <input
              type="search"
              value={query}
              aria-label={'Search ' + kind}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(0)
              }}
              placeholder={'Search ' + kind + '…'}
            />
          </label>
          {kind !== 'classes' && (
            <select
              value={filter}
              aria-label={'Filter by ' + types[filterBy].label}
              onChange={(e) => {
                setFilter(e.target.value)
                setPage(0)
              }}
            >
              <option value="">All {filterBy}</option>
              <option value="none">Unassigned</option>
              {[...school[filterBy]].sort(compare).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <label className="sort">
            <ArrowDownAZ size={17} />
            <select
              aria-label="Sort by"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value)
                setPage(0)
              }}
            >
              <option value="newest">Newest first</option>
              <option value="name">Name A–Z</option>
              <option value="reverse">Name Z–A</option>
            </select>
          </label>
        </div>
        {filtered.length ? (
          <>
            {kind === 'classes' ? (
              <ClassTable {...actions} classes={rows as Classroom[]} />
            ) : (
              <PeopleAndSubjects {...actions} kind={kind} rows={rows} />
            )}
            <div className="pagination">
              <span>
                Showing {from + 1}–{from + rows.length} of {filtered.length}
              </span>
              <button
                aria-label="Previous page"
                className="icon-btn"
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                <ChevronLeft />
              </button>
              <span>
                {currentPage + 1} / {lastPage + 1}
              </span>
              <button
                aria-label="Next page"
                className="icon-btn"
                disabled={currentPage === lastPage}
                onClick={() => setPage(currentPage + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          </>
        ) : (
          <Empty
            title={filters ? 'No results found' : 'No ' + title.toLowerCase() + ' yet'}
            hint={
              filters
                ? 'Try a different name or filter.'
                : admin
                  ? 'Add your first ' + label + ' to get started.'
                  : 'Contact your school administrator for more information.'
            }
          >
            {filters && (
              <button
                className="text-btn"
                onClick={() => {
                  setFilter('')
                  setQuery('')
                }}
              >
                Clear filters
              </button>
            )}
          </Empty>
        )}
      </section>
    </>
  )
}
