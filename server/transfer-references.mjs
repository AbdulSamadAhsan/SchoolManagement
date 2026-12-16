import { RequestError } from './validation.mjs'

// Compare the transaction ID, including when copied from a receipt labelled
// "Transfer <id>". Keep the entered reference intact on the receipt.
function referenceKey(value) {
  const text = value.normalize('NFKC').trim().toLowerCase()
  return text
    .replace(/^(?:(?:(?:bank|mobile)\s+)?transfer(?:\s*[:#·]\s*|\s+)(?=\S))+/u, '')
    .replace(/[\s\u2010-\u2015-]+/gu, '')
}

function receiptConflict(sameAmount) {
  throw new RequestError(
    (sameAmount
      ? 'A receipt already records this reference and amount for this fee.'
      : 'A receipt for this fee already uses this reference with a different amount.') +
      ' Check the receipt with the school office before posting another payment.',
    409,
  )
}

function checkReference(db, feeId, reference, amountMinor, source, requestId = null) {
  const key = referenceKey(reference)
  const explicit = source !== 'other'
  if (!key) {
    if (explicit) throw new RequestError('Enter the bank or mobile transfer reference.')
    return
  }

  // Both kinds of bank transfer share one school-wide set of IDs. A free-form
  // payment description such as "Cash" can be reused on unrelated receipts.
  const distinctive = /\d/u.test(key) && !/^(?:cash|receipt|register|cheque|check)\d*$/u.test(key)
  const transfers = db.prepare(`
    SELECT o.id,o.feeId,o.reference,o.status,o.amountMinor FROM online_requests o
    WHERE o.method='transfer' AND o.status IN ('Pending','Approved')
    UNION ALL
    SELECT p.id,p.feeId,p.reference,'Manual',p.amountMinor
    FROM manual_transfers t JOIN payments p ON p.id=t.paymentId WHERE p.voided=0
  `)
  for (const row of transfers.iterate()) {
    if (row.id === requestId || referenceKey(row.reference) !== key) continue
    // Do not disclose the owner, fee, amount or status outside this fee.
    if (row.feeId !== feeId && !explicit && !distinctive) continue
    if (row.feeId !== feeId || (source === 'online' && row.status !== 'Manual'))
      throw new RequestError('This transaction reference has already been submitted.', 409)
    if (row.status === 'Manual') receiptConflict(row.amountMinor === amountMinor)
    if (row.amountMinor !== amountMinor)
      throw new RequestError(
        'This transfer reference has a different amount in Online payments. Ask an administrator to review it.',
        409,
      )
    throw new RequestError(
      row.status === 'Pending'
        ? 'This transfer is awaiting review in Online payments. Ask an administrator to review it there.'
        : 'This transfer already has a receipt. Check the payment history for this fee.',
      409,
    )
  }

  // Historical receipts may have only a bank reference, without a method.
  // Compare these against explicit transfers, never against one another.
  if (!explicit) return
  const receipts = db.prepare(`
    SELECT p.feeId,p.reference,p.amountMinor FROM payments p
    WHERE (p.feeId=? OR ?=1) AND p.voided=0 AND p.reference<>''
      AND NOT EXISTS(SELECT 1 FROM online_requests o WHERE o.paymentId=p.id)
      AND NOT EXISTS(SELECT 1 FROM wallet_entries w WHERE w.paymentId=p.id)
      AND NOT EXISTS(SELECT 1 FROM manual_transfers t WHERE t.paymentId=p.id)
  `)
  for (const row of receipts.iterate(feeId, +distinctive)) {
    if (referenceKey(row.reference) !== key) continue
    if (row.feeId !== feeId)
      throw new RequestError('This transaction reference has already been submitted.', 409)
    receiptConflict(row.amountMinor === amountMinor)
  }
}

export function checkManualReference(db, feeId, reference, amountMinor, transfer = false) {
  checkReference(db, feeId, reference, amountMinor, transfer ? 'manual' : 'other')
}

export function checkTransferReference(db, feeId, reference, amountMinor, requestId = null) {
  checkReference(db, feeId, reference, amountMinor, 'online', requestId)
}
