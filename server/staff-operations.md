# Staff, branch and supplier workflows

## Assign a branch

In **Roles & permissions**, choose a role that supports branch access and assign one branch. HR manager, Accountant, Inventory officer and Purchasing officer support this restriction. **New role** can combine the available branch permissions. A branch assignment limits the account’s active role on each request.

School-wide staff with the appropriate permission can select a branch when adding a vacancy, supplier, stock item, manual transaction or expense request. A single-branch account automatically uses its assigned branch. Existing office records without an assignment stay school-wide. Pick the branch carefully because these records retain their original assignment for history.

- Applicants and hired support staff follow the vacancy. Teaching hires join its branch in **Branches**. Current teacher assignments govern teacher contracts, attendance and salary history. Fee records follow the student's current class.
- A purchase order uses a supplier and stock from the same branch. Supplier names and item locations can repeat across branches. Linked invoices, expense requests and posted expenses stay with that branch.
- Expense requests submitted by teachers use their branch at submission. A reviewer must have approval access to that branch. A requester cannot review their own request.
- Branch limits apply to reads, writes, summary totals and exported ledger rows. A branch with office history must be retained.

## Record support attendance and salary

1. In **Recruitment**, open a **Support** vacancy, add an applicant and choose **Hired**. No teacher record or school login is created.
2. Open **Teacher attendance → Support staff**. If this branch has only support hires, the register opens directly. Choose a day in the session, mark attendance and save. Review previous entries in **History**.
3. In **Employee records**, add a contract and select **Prepare payslip** for an eligible month. Alternatively, open **Payroll → Support staff** and create a payslip directly. A support employee can have one payslip per month, even across overlapping sessions.
4. Check the attendance totals. For a partial contract month, choose calendar-day proration when preparing the payslip. Review allowances, deductions and net pay before payment.
5. After paying an employee, open **Finance → Salary payments → Record payment**. Confirm the person, pay month and net pay, then choose the date and method. Enter a reference for bank transfers and cheques. The record locks the payslip and counts the salary in the original session’s expenses. Do not add a separate expense. The existing **Mark paid** action in Payroll also works.
6. **Salary payments** records money already paid. It does not send money. For a scheduled transfer, open **Payroll transfers**, review the employee ID, month and net amount, and confirm the date. A confirmed payment records the attendance snapshot and net salary in the session ledger.

Transfers require payroll preparation, payment approval and salary transfer permissions. Give existing HR roles the separate salary transfer permission only if they may authorize payments. Configure [the payroll gateway](INTEGRATIONS.md#financial-budgets-payroll-transfers-and-the-student-wallet) with the correct school currency and a verified destination for each employee. Use the hired applicant ID for support staff and the teacher ID for teaching staff. An unconfirmed transfer stays in **Review** and reserves the payslip until the gateway reports a final outcome.

## Reconcile bank and cash receipts

- In **Bank reconciliation**, import a CSV of up to 500 entries for one account and branch. Include Date (YYYY-MM-DD), Reference and Amount, with negative amounts for withdrawals. Separate Debit and Credit columns are also supported. Description is optional. Check the preview before importing. A duplicate blocks the full import.
- Choose **Find match** to review unassigned ledger entries with the same amount and direction. Match one receipt, salary or transaction per bank line. **Undo match** releases the association while keeping the source record. Check any matched source that later changes.
- In **Cash handover**, open a shift with its float and business date. Record fees in **Fees**, then choose **Balance shift** and select the manual receipts you collected in cash. Count the drawer including the opening float. Explain any difference and sign with your account name. A second authorized account checks and signs for the cash. The register preserves the signed amount and flags later receipt voids.

## Count stock and compare offers

- Use **Stock counts → New stocktake** to enter counted quantities. Leave uncounted items blank. A second inventory officer can approve the count and post stock movements for the differences. Reject and repeat a count if stock has moved since submission.
- In **Compare quotations**, request a quantity of one inventory item. Record at least two current quotations from different active suppliers in that branch, including the full unit price, delivery date and terms. Select **Award**, record the reason and confirm. The resulting order appears in **Purchasing** for delivery and invoicing.

## Record a supplier payment

In **Purchasing**, receive the ordered goods, record an invoice and select **Record payment**. Enter all or part of the available balance and use a unique payment reference for each installment.

| Finance action | Result |
| --- | --- |
| Record reference only | Reconciles an external payment already handled elsewhere. It adds no ledger expense. |
| Submit expense for approval | Reserves the amount. Another authorized reviewer can approve the request in **Expense approvals** to post one expense and credit that amount to the invoice. Declined and withdrawn requests release the reservation. |
| Post expense to ledger | Records the payment as an expense immediately. This requires finance access and an expense policy allowing direct posting. |

These operations record financial activity and never transfer funds. Linked posting dates must fall inside the chosen academic session. Each invoice displays its history and unallocated balance. Voiding a linked expense in **Income & expenses** preserves its history and restores the corresponding invoice balance. Record a corrected payment from **Purchasing** to avoid duplicate entries.

Run `node server/office-scope.test.mjs` to exercise branch isolation, support attendance, payslip locking, invoice approvals, partial payments and reversals with an in-memory school.
After building the app, run `node tests/office-workflows.mjs` to verify the support register, payroll and partial invoice posting in a disposable local school.
