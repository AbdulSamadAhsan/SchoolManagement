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
4. Check the attendance totals. A contract draft uses the monthly base salary. Adjust partial months, allowances and deductions before payment. Pay the employee outside Classwell and use **Mark paid** to record the date and reference. The school records a locked attendance snapshot and the net salary in the session ledger. Scheduled bank transfers still cover teacher payroll only.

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
