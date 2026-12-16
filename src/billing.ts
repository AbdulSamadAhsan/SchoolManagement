import type { Student } from './model'

export interface Payment {
  id: string
  amountMinor: number
  date: string
  reference: string
  manualTransfer?: boolean
  voided: boolean
}
export interface Adjustment {
  id: string
  type: 'discount' | 'scholarship' | 'fine'
  amountMinor: number
  date: string
  reason: string
  voided: boolean
}
export interface FeeRecord {
  id: string
  sessionId: string
  studentId: string
  name: string
  dueDate: string
  amountMinor: number
  payments: Payment[]
  pendingTransfer?: boolean
  baseMinor?: number
  adjustments?: Adjustment[]
}

export type FeeStatus = 'Paid' | 'Partial' | 'Unpaid'
export type FeeRow = FeeRecord & {
  student: Student
  paid: number
  balance: number
  status: FeeStatus
  overdue: boolean
}
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const displayAmount = (minor: number) => money.format(minor / 100)
export const displayDate = (date: string) =>
  new Date(date + 'T12:00:00').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
export function today() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

// Keep amounts in integer hundredths through validation and arithmetic.
export const amountPattern = /^(?:\d+|\d*\.\d{1,2})$/
export function parseAmount(raw: FormDataEntryValue | null) {
  const text = String(raw).trim()
  if (!amountPattern.test(text)) throw new Error('Enter a positive amount with up to two decimal places.')
  const [whole, fraction = ''] = text.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}
export function totalPaid(fee: FeeRecord) {
  return fee.payments.reduce((sum, p) => (p.voided ? sum : sum + p.amountMinor), 0)
}

export const canEditFee = (fee: FeeRow) => !fee.paid && !fee.adjustments?.some((a) => !a.voided)
export const adjustmentLabels = { discount: 'Discount', scholarship: 'Scholarship', fine: 'Fine' }
export const adjustmentAmount = (entry: Adjustment) =>
  (entry.type === 'fine' ? '+' : '−') + displayAmount(entry.amountMinor)
