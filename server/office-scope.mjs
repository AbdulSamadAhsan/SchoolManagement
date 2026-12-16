import { RequestError } from './validation.mjs'

// IDs use distinct prefixes and monotonic sequences. Ownership is immutable.
// Existing, unassigned office records remain visible only to school-wide staff.
export function owner(db, id) {
  return db.prepare('SELECT branchId FROM branch_records WHERE recordId=?').get(id)?.branchId || null
}
export function assignBranch(db, id, branchId) {
  if (branchId == null || branchId === '') return
  if (typeof branchId !== 'string' || !db.prepare('SELECT 1 FROM branches WHERE id=?').get(branchId))
    throw new RequestError('Choose an existing branch.')
  db.prepare('INSERT INTO branch_records(recordId,branchId) VALUES(?,?)').run(id, branchId)
}
export function branchOptions(db) {
  return db.prepare('SELECT id,name FROM branches ORDER BY name').all()
}
export function officeScope(db, branchId) {
  const set = (sql) =>
    new Set(
      db
        .prepare(sql)
        .all(branchId)
        .map((row) => row.id),
    )
  return {
    id: branchId,
    owned: set('SELECT recordId AS id FROM branch_records WHERE branchId=?'),
    support: set(`SELECT a.id FROM job_applicants a JOIN branch_records b ON b.recordId=a.vacancyId
   JOIN job_vacancies v ON v.id=a.vacancyId WHERE b.branchId=? AND a.stage='Hired' AND v.type='Support'`),
    orders: set(
      'SELECT o.id FROM purchase_orders o JOIN branch_records b ON b.recordId=o.supplierId WHERE b.branchId=?',
    ),
  }
}
function deny() {
  throw new RequestError('This record is outside your branch.', 403)
}
// Only allow creation inside the assigned branch. Children inherit ownership
// from their vacancy, supplier, contract or expense request.
export function guardOffice(db, scope, collection, input, id) {
  const { owned, support, teachers, orders } = scope
  if (input.branchId && input.branchId !== scope.id) deny()
  switch (collection) {
    case 'transactions':
    case 'expenses':
    case 'vacancies':
    case 'inventory':
      if (id && !owned.has(id)) deny()
      if (!id) input.branchId = scope.id
      return
    case 'stock':
      if (!owned.has(input.itemId)) deny()
      return
    case 'applicants': {
      const job = id
        ? db.prepare('SELECT vacancyId FROM job_applicants WHERE id=?').get(id)?.vacancyId
        : input.vacancyId
      if (!owned.has(job)) deny()
      return
    }
    case 'personnel': {
      const employee =
        input.action === 'contract'
          ? input.employeeId
          : typeof input.contractId === 'string' &&
            db
              .prepare(
                'SELECT coalesce(teacherId,applicantId) AS employee FROM employee_contracts WHERE id=?',
              )
              .get(input.contractId)?.employee
      if (!teachers.has(employee) && !support.has(employee)) deny()
      return
    }
    case 'purchasing':
      if (input.action === 'supplier' && input.supplierId === undefined) input.branchId = scope.id
      else if (['supplier', 'archive', 'order'].includes(input.action)) {
        if (!owned.has(input.supplierId)) deny()
        if (
          input.action === 'order' &&
          Array.isArray(input.lines) &&
          input.lines.some((l) => !owned.has(l?.itemId))
        )
          deny()
      } else if (!orders.has(input.orderId)) deny()
      return
    default:
      deny()
  }
}
export function filterOffice(view, scope) {
  const { owned, support, teachers, orders } = scope
  if (view.supportStaff) view.supportStaff = view.supportStaff.filter((r) => support.has(r.id))
  if (view.supportAttendance)
    view.supportAttendance = view.supportAttendance.filter((r) => support.has(r.teacherId))
  if (view.supportPayroll) view.supportPayroll = view.supportPayroll.filter((r) => support.has(r.teacherId))
  if (view.transactions) view.transactions = view.transactions.filter((r) => owned.has(r.id))
  if (view.spending)
    view.spending = { ...view.spending, requests: view.spending.requests.filter((r) => owned.has(r.id)) }
  if (view.vacancies) view.vacancies = view.vacancies.filter((r) => owned.has(r.id))
  if (view.applicants) view.applicants = view.applicants.filter((r) => owned.has(r.vacancyId))
  if (view.inventory) view.inventory = view.inventory.filter((r) => owned.has(r.id))
  if (view.purchasing) {
    const data = view.purchasing
    view.purchasing = {
      ...data,
      suppliers: data.suppliers.filter((r) => owned.has(r.id)),
      orders: data.orders.filter((r) => orders.has(r.id)),
    }
    for (const key of ['lines', 'deliveries', 'invoices'])
      view.purchasing[key] = data[key].filter((r) => orders.has(r.orderId))
  }
  if (view.personnel) {
    const data = view.personnel
    const included = (id) => teachers.has(id) || support.has(id)
    const contracts = data.contracts.filter((r) => included(r.employeeId))
    const ids = new Set(contracts.map((r) => r.id))
    view.personnel = { ...data, candidates: data.candidates.filter((r) => included(r.id)), contracts }
    for (const key of ['appraisals', 'leave', 'slips'])
      view.personnel[key] = data[key].filter((r) => ids.has(r.contractId))
  }
}

// The existing supplier and stock tables have case-insensitive unique name
// constraints. Qualify only new branch labels with a separator forbidden in
// user input. This avoids cross-branch collisions without rebuilding tables
// referenced by purchase, delivery and stock history.
const separator = '\u001f'
export function storageName(name, branchId) {
  if (branchId == null || branchId === '') return name
  if (typeof branchId !== 'string' || !/^BRN-\d+$/.test(branchId))
    throw new RequestError('Choose an existing branch.')
  return name + separator + branchId
}
export const displayName = (name) => name.split(separator, 1)[0]
