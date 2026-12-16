// Approval, rejection, posting and voiding all update the invoice in the same
// SQLite transaction. Outstanding requests reserve funds until a decision.
export function refreshInvoice(db, invoiceId) {
  if (!invoiceId) return
  const invoice = db.prepare('SELECT * FROM purchase_invoices WHERE id=?').get(invoiceId)
  const paid = db
    .prepare("SELECT * FROM invoice_history WHERE invoiceId=? AND status='Paid' ORDER BY paidOn DESC,id DESC")
    .all(invoiceId)
  const complete = paid.reduce((sum, r) => sum + r.amountMinor, 0) === invoice.amountMinor
  db.prepare('UPDATE purchase_invoices SET paidOn=?,payment=? WHERE id=?').run(
    complete ? paid[0].paidOn : null,
    complete ? paid[0].payment : null,
    invoiceId,
  )
  db.prepare('UPDATE purchase_orders SET revision=revision+1 WHERE id=?').run(invoice.orderId)
}
