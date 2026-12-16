import type { AcademicSession, School } from './model'

export type Direction = 'income' | 'expense'
interface Entry {
  id: string
  type: Direction
  amountMinor: number
  date: string
  name: string
  reference: string
  category: string
  voided: boolean
}

export interface Transaction extends Entry {
  branchId?: string | null
  sessionId: string
  revision: number
  approved?: boolean
}

export type LedgerRow =
  | (Transaction & { source: 'Manual' })
  | (Entry & { source: 'Fees' | 'Payroll'; person: string; origin: string })

// Use each actual receipt and net payment exactly once. The originating record
// determines the session, even when the payment date is outside the school year.
export function buildLedger(school: School, sessionId: string): LedgerRow[] {
  const rows: LedgerRow[] = []
  for (const entry of school.transactions || []) {
    if (entry.sessionId === sessionId) rows.push({ ...entry, source: 'Manual' })
  }
  const students = new Map(school.students.map((s) => [s.id, s.name]))
  for (const fee of school.fees || []) {
    if (fee.sessionId !== sessionId) continue
    for (const payment of fee.payments) {
      rows.push({
        ...payment,
        source: 'Fees',
        type: 'income',
        name: fee.name,
        category: 'Student fees',
        person: students.get(fee.studentId) || fee.studentId,
        origin: fee.id,
      })
    }
  }
  for (const slip of [...(school.payroll || []), ...(school.supportPayroll || [])]) {
    if (slip.sessionId !== sessionId || slip.status !== 'paid' || !slip.paidOn) continue
    rows.push({
      id: slip.id,
      source: 'Payroll',
      type: 'expense',
      name:
        'Salary · ' +
        new Date(slip.month + '-01T12:00:00').toLocaleDateString('en-GB', {
          month: 'short',
          year: 'numeric',
        }),
      category: 'Salaries',
      amountMinor: slip.netMinor,
      date: slip.paidOn,
      reference: slip.reference,
      person: slip.paidName || slip.teacherId,
      origin: slip.teacherId,
      voided: false,
    })
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

export function summarize(rows: LedgerRow[]) {
  let income = 0
  let expense = 0
  for (const row of rows) {
    if (row.voided) continue
    if (row.type === 'income') income += row.amountMinor
    else expense += row.amountMinor
  }
  return { income, expense, balance: income - expense }
}

export const defaults = { query: '', type: '', status: 'active', category: '', source: '', from: '', to: '' }
export function filterEntries(rows: LedgerRow[], filter: typeof defaults) {
  const query = filter.query.toLowerCase().trim()
  return rows.filter((row) => {
    if (row.voided !== (filter.status === 'voided')) return false
    if (filter.type && row.type !== filter.type) return false
    if (filter.category && row.category !== filter.category) return false
    if (filter.source && row.source !== filter.source) return false
    if ((filter.from && row.date < filter.from) || (filter.to && row.date > filter.to)) return false
    return (
      !query ||
      [
        row.name,
        row.id,
        row.category,
        row.reference,
        row.source,
        ...(row.source === 'Manual' ? [] : [row.person, row.origin]),
      ].some((field) => field.toLowerCase().includes(query))
    )
  })
}

// Always quote text, and prevent user-entered descriptions or references from
// becoming spreadsheet formulas. Numeric amount columns stay numeric.
function csvText(value: string) {
  const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function exportLedger(rows: LedgerRow[], session: AcademicSession) {
  const lines = [
    'Session,Date,ID,Type,Category,Description,Person,Source,Source ID,Reference,Status,Amount,Net change',
  ]
  for (const row of rows) {
    const amount = (row.amountMinor / 100).toFixed(2)
    const change = row.voided ? '0.00' : row.type === 'income' ? amount : '-' + amount
    const text = [
      session.name,
      row.date,
      row.id,
      row.type,
      row.category,
      row.name,
      row.source === 'Manual' ? '' : row.person,
      row.source,
      row.source === 'Manual' ? '' : row.origin,
      row.reference,
      row.voided ? 'Voided' : 'Active',
    ]
    lines.push([...text.map(csvText), amount, change].join(','))
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'transactions-' + session.id + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
