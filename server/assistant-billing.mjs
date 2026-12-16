import { schoolDate } from './academics.mjs'
import { dates, match, select, today } from './assistant-fields.mjs'
import { balances, checkFeeChange, settings } from './online.mjs'
import { amount, field, RequestError } from './validation.mjs'

const amounts = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const manualWarning = 'Record only money already received. This creates a receipt without moving funds.'
const transferWarning =
  'Submit only a transfer you already sent. This sends the reference for school review. No money moves and the balance changes only after approval.'

function authorize(db, user, allowed, studentId) {
  if (
    !allowed.includes(user?.role) ||
    typeof user.id !== 'string' ||
    user.id.startsWith('OFC-') ||
    !db.prepare('SELECT 1 FROM users WHERE id=? AND role=?').get(user.id, user.role)
  )
    throw new RequestError('Access denied.', 403)
  if (user.role === 'student' && studentId && studentId !== user.id)
    throw new RequestError('Student access required.', 403)
  if (
    user.role === 'parent' &&
    (typeof studentId !== 'string' ||
      !db.prepare('SELECT 1 FROM parent_students WHERE parentId=? AND studentId=?').get(user.id, studentId))
  )
    throw new RequestError('Select a linked child first.', 403)
}

const moneyFor = (currency) => (minor) => (currency ? currency + ' ' : '') + amounts.format(minor / 100)
function feeLabel(fee, money) {
  return [
    fee.name,
    fee.feeId,
    fee.sessionName,
    'Due ' + fee.dueDate,
    money(fee.balanceMinor),
    fee.pending ? 'Pending' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

// Keep this a read-only link. The payment page rechecks the fee before checkout.
export function cardPayment(db, user, { question, studentId }) {
  authorize(db, user, ['student', 'parent'], studentId)
  const target = user.role === 'student' ? user.id : studentId
  const ids = question.toUpperCase().match(/\bFEE-\d+\b/g)
  const fees = balances(db, user).filter(
    (fee) => fee.studentId === target && (!ids || ids.includes(fee.feeId)),
  )
  const { card, currency } = settings(db)
  const money = moneyFor(currency)
  let summary = 'Choose a fee, review the amount and continue to Stripe. Enter card details only on Stripe.'
  if (!fees.length) summary = 'No matching outstanding fees for this student.'
  else if (fees.every((fee) => fee.pending))
    summary = 'A payment or installment plan is already pending. Check its status in Online payments.'
  else if (!card) summary = 'Stripe is unavailable. Check Online payments for other ways to pay.'
  return {
    title: 'Card payments',
    page: 'online',
    summary,
    items: fees.slice(0, 6).map((fee) => feeLabel(fee, money)),
  }
}

// Keep integer hundredths throughout, including inputs such as 1.15 and .01.
function minorUnits(text) {
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(text))
    throw new RequestError('Enter a positive amount with up to two decimal places.')
  const [whole, fraction = ''] = text.split('.')
  return amount(Number(whole) * 100 + Number(fraction.padEnd(2, '0')))
}

function requestedAmount(question, fee, currency) {
  // Only recognize amounts next to a payment cue. Leave dates, IDs, ambiguous
  // amounts and malformed decimal groups for the user to clarify.
  const text = question.replace(/\b([a-z]{3})\s+(?=\d)/gi, (word, code) =>
    code.toUpperCase() === currency ? '' : word,
  )
  const pattern =
    /\b(?:collect(?:ed)?|record(?:ed)?|paid|pay|payment|fees|tuition|transfer(?:red)?|sent|received|amount|of|for)\b\s*[:=]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d*\.\d{1,2}|\d+)(?![\w/\-]|[.,]\d)/gi
  const matches = [...text.matchAll(pattern)]
  if (matches.length) return matches.length === 1 ? matches[0][1].replaceAll(',', '') : ''
  return /\b(?:in full|full (?:amount|balance|payment|fees?)|entire balance)\b/i.test(question)
    ? (fee.balanceMinor / 100).toFixed(2)
    : ''
}

function requestedReference(question) {
  const token = question
    .match(/\b(?:ref(?:erence)?|(?:transaction|receipt) (?:id|number))\b[\s#:=]+(\S+)/i)?.[1]
    .replace(/[.,!?]$/, '')
  return token && /^[\w./-]+$/.test(token) && /\d/.test(token) ? token : ''
}

function requestedFee(question, fees, sessions) {
  // An explicit fee ID takes precedence. Never silently substitute a settled or inaccessible fee.
  const ids = question.match(/\bFEE-\d+\b/gi)
  if (ids) return ids.length === 1 ? ids[0].toUpperCase() : ''
  const session = match(question, sessions)
  const active = sessions.find((s) => s.active)
  const previous = /\b(?:last|previous|prior) (?:session|year|term)\b/i.test(question)
  const current = /\b(?:this|current|active) (?:session|year|term)\b/i.test(question)
  const period =
    session || (previous ? sessions.find((s) => s.startDate < active.startDate) : current ? active : null)
  const choices = fees.filter((f) => (!session && !previous && !current) || f.sessionId === period?.id)
  return (
    match(
      question,
      choices.map((f) => ({ id: f.feeId, name: f.name })),
    )?.id ?? (choices.length === 1 ? choices[0].feeId : '')
  )
}

// Receipt replacement and voiding can leave the balance unchanged. Bind the
// review to the exact ledger entries without reading anyone's bank references.
function ledger(db, fee) {
  return {
    balanceMinor: fee.balanceMinor,
    receipts: db
      .prepare('SELECT id,amountMinor,voided FROM payments WHERE feeId=? ORDER BY id')
      .all(fee.feeId),
    adjustments: db
      .prepare('SELECT id,type,amountMinor,voided FROM fee_adjustments WHERE feeId=? ORDER BY id')
      .all(fee.feeId),
  }
}

export function plan({ db, user, kind, question = '', values = {}, studentId = '', now = new Date() }) {
  const transfer = kind === 'transfer'
  authorize(db, user, kind === 'payment' ? ['admin'] : transfer ? ['student', 'parent'] : [], studentId)
  const { currency, revision, transfer: enabled } = settings(db)
  const money = moneyFor(currency)
  const fields = []
  if (transfer && !enabled) return { fields, hint: 'The school has not enabled bank transfer submissions.' }

  const open = balances(db, user)
  let student
  if (transfer) {
    student = db
      .prepare("SELECT id,name FROM users WHERE id=? AND role='student'")
      .get(user.role === 'student' ? user.id : studentId)
  } else {
    const ids = new Set(open.map((f) => f.studentId))
    const students = db.prepare("SELECT id,name FROM users WHERE role='student' ORDER BY name,id").all()
    const explicitFee = question.match(/\bFEE-\d+\b/i)?.[0].toUpperCase()
    const id =
      values.studentId ??
      match(question, students)?.id ??
      open.find((f) => f.feeId === explicitFee)?.studentId
    const choices = students
      .filter((s) => ids.has(s.id))
      .map((s) => ({ id: s.id, name: s.name + ' · ' + s.id }))
    if (!choices.length) return { fields, hint: 'There are no outstanding fees.' }
    const selection = select('studentId', 'Student', choices, id, true)
    fields.push(selection)
    student = students.find((s) => s.id === selection.value)
    if (!student)
      return { fields, hint: 'Choose a student to see outstanding fees across academic sessions.' }
  }

  const fees = open.filter((f) => f.studentId === student.id)
  if (!fees.length) return { fields, hint: 'There are no outstanding fees for this student.' }
  const sessions = db
    .prepare('SELECT id,name,active,startDate FROM academic_sessions ORDER BY startDate DESC')
    .all()
  const options = fees.map((f) => ({ id: f.feeId, name: feeLabel(f, money) }))
  const selection = select(
    'feeId',
    'Outstanding fee',
    options,
    values.feeId ?? requestedFee(question, fees, sessions),
    true,
  )
  fields.push(selection)
  const fee = fees.find((f) => f.feeId === selection.value)
  if (!fee)
    return {
      fields,
      hint: 'Choose an outstanding fee for ' + student.name + '. Check the session and due date.',
    }
  const { feeId, sessionId, balanceMinor } = fee
  if (transfer && fee.pending)
    return { fields, hint: 'This fee has a pending payment or reservation. Check Online payments.' }
  let warning = transfer ? transferWarning : manualWarning
  try {
    if (!transfer) {
      checkFeeChange(db, 'POST', 'payments', null, { feeId })
      if (fee.pending)
        warning += ' A transfer awaits review in Online payments. Check that this is a separate payment.'
    }
    const raw = values.amount ?? requestedAmount(question, fee, currency)
    const asked = dates(question, now)
    const date = values.date ?? (asked.length > 1 ? '' : (asked[0] ?? today(now)))
    const ref = values.reference ?? requestedReference(question)
    const label = transfer ? 'Transaction reference' : 'Reference'
    const maxLength = transfer ? 70 : 120
    fields.push({
      name: 'amount',
      label: (transfer ? 'Amount sent' : 'Payment amount') + (currency ? ' (' + currency + ')' : ''),
      type: 'number',
      value: raw,
      placeholder: (balanceMinor / 100).toFixed(2),
    })
    if (!transfer) fields.push({ name: 'date', label: 'Payment date', type: 'date', value: date })
    fields.push({
      name: 'reference',
      label,
      type: 'text',
      value: ref,
      maxLength,
      ...(!transfer && { optional: true }),
      placeholder: transfer ? 'Bank or wallet transaction ID' : 'Receipt number or payment method',
    })
    if (Object.keys(values).some((key) => !fields.some((f) => f.name === key)))
      return { fields, hint: 'Use only the payment details shown here.' }
    const hint = warning + (transfer ? ' Never enter a PIN, password or card number.' : '')
    if (!raw || (transfer && !ref) || (!transfer && !date)) return { fields, hint }
    const amountMinor = minorUnits(raw)
    if (amountMinor > balanceMinor)
      return { fields, hint: 'The amount exceeds the outstanding balance of ' + money(balanceMinor) + '.' }
    const reference = field(ref, label, transfer, maxLength)
    if (
      transfer &&
      db
        .prepare(
          "SELECT 1 FROM online_requests WHERE method='transfer' AND reference=? AND status IN ('Pending','Approved')",
        )
        .get(reference)
    )
      return { fields, hint: 'This transaction reference has already been submitted.' }
    const data = transfer
      ? { action: 'submit', method: 'transfer', revision, feeId, amountMinor, reference }
      : { sessionId, feeId, amountMinor, date: schoolDate(date, 'Payment date'), reference }
    const rows = [
      ['Student', student.name + ' · ' + student.id],
      ['Fee', fee.name + ' · ' + feeId],
      ['Academic session', fee.sessionName],
      ['Due date', fee.dueDate],
      ['Current balance', money(balanceMinor)],
      [transfer ? 'Amount sent' : 'Payment amount', money(amountMinor)],
      ...(!transfer ? [['Payment date', date]] : []),
      [label, reference || 'None'],
      [transfer ? 'Balance after approval' : 'Balance after payment', money(balanceMinor - amountMinor)],
    ]
    const change = {
      path: transfer ? 'online' : 'payments',
      method: 'POST',
      data,
      rows,
      warning,
      guard: ledger(db, fee),
      success: transfer
        ? 'Transfer submitted for school review.'
        : 'Payment recorded for ' + student.name + '.',
    }
    return { fields, hint, change }
  } catch (error) {
    if (!(error instanceof RequestError)) throw error
    return { fields, hint: error.message }
  }
}
