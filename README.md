# Classwell

**Under development** · All four roles require sign-in.

[Open Classwell](https://classwell-school-manager.vercel.app/)

## Sign in

Every account signs in with its email address and case-sensitive password. The server determines the role from the account. Use **Account menu → Sign out** before changing users. To change an email address or password, enter the current password in **Account settings**. Passwords are exactly six characters without spaces.

| Role | School records available |
| --- | --- |
| Administrator | Directory and assignments, academic sessions, attendance, timetables, exams and reports, school calendar, payroll, fees, income and expenses, library, inventory, ID cards, transport, leave review and recent activity |
| Teacher | Assigned subjects, student attendance, exams, timetable, coursework, messages and leave |
| Student | Own class, timetable, attendance history, assignments, materials, fees, results, transport and leave |
| Parent | Linked children, their classes and subjects, and private messages with their teachers |

Administrators manage the school directory, academic sessions, subject links and enrollments. Use **Quick add** to add classes, subjects, teachers, students or parents. A person record can exist without a login. Set both an email address and a password on the record to give the person access. To reset someone’s password, open their record and choose **Edit**.

- Open a class and choose **Assign subjects**, or open a subject and choose **Assign classes**. Changes appear on both records.
- Open a teacher and choose **Assign subjects**, or open a subject and choose **Assign teachers**. Teachers are linked only to subjects.
- Use **Assign class** on a student to enroll them in one class or clear their enrollment.
- Link children on each parent record to grant access to their classes and subjects.

## Teacher guide

**Teaching tools** uses the active academic session. A class becomes available when the administrator links one of your subjects to it. The class and subject catalogs remain available for reference.

- In **Student attendance**, choose a class and date. Save the daily register for the class. Other teachers with access to that class and the administrator share this register.
- In **My timetable**, review scheduled periods for your assigned subjects. Use **Exam marks** to enter marks for scheduled exams. These results feed the administrator's and students' reports.
- In **Homework & assignments**, publish instructions or an attachment with a subject, class and due date. Use **View submissions** to read answers and download files. After a submission, the task stays with its original subject and class.
- In **Study materials**, share files or notes with a class. Each publication or submission allows one file up to 3 MiB. Supported formats include PDF, PNG, JPEG, DOCX, XLSX, PPTX, UTF-8 text and CSV.
- In **Messages**, choose a parent and child. Parents can open **Messages** to start a conversation or reply. Both accounts need sign-in access and a current link through the student's class and the teacher's subject. Messages stay inside Classwell.

## Student guide

Open **My school** on your dashboard or use the sidebar.

- Choose the academic session in **Attendance history**, **Fees & receipts** or **Results & report cards**. Select a payment receipt or report card and print or save as PDF. A voided payment cannot be printed as a valid receipt.
- **My timetable** shows the active class schedule. **My transport** shows your assigned route, stop, pickup and drop-off times and vehicle details.
- In **Homework & assignments**, open a task and submit an answer, an attachment or both. An edit replaces your submission and updates its timestamp. Submissions after the due date are accepted and marked late, using UTC dates.
- Use **Study materials** to read or download content posted for your current class.

Teachers and students can open **Leave requests** to apply for leave, cancel pending requests and read decisions. Administrators review both types under **Staff → Leave requests**. Approval leaves attendance and payroll unchanged.

## Administrator guide

Start with **Academic sessions**. The first session runs from August 1 to July 31. Edit its name and dates to match your school calendar. Use **Add session** to create another year and **Set active** to change the default. Only empty, inactive sessions can be deleted.

Student and teacher attendance, payroll, fees, income and expenses, timetables, exams, report cards, grading scales and calendar entries each belong to an academic session. Use the session selector to work on another year without changing the school default. The directory, current class enrollments, subject links, transport, library and inventory are shared across years. Update student enrollments manually when students advance.

Scroll the sidebar to see all pages, or press **Ctrl K** (**⌘ K** on Mac) and type a page name.

| Page | What to do |
| --- | --- |
| Attendance | Choose a class and date. Mark students present, absent, late or excused, then save. Use **History** to review or correct earlier registers. |
| Teacher attendance | Select a date and mark each teacher. Review saved registers in **History**. |
| Payroll | Create one payslip per teacher and month. Review attendance, enter base salary, allowances and deductions, then check net pay. Pay the teacher separately and choose **Mark paid** to lock the amounts and attendance counts. Print or save the payslip. |
| Fees | Add a student charge with a due date. Record full or partial payments, track outstanding balances and void incorrect entries. Use one currency consistently. Payments are entered manually and the app does not process money. |
| Income & expenses | Review session totals and net balance. Record other income and expenses, filter transactions and export a CSV. The ledger includes fee receipts and paid payslips automatically. |
| Timetable | Choose a class and add weekly periods with a day, start and end times, subject and optional room. The app checks for overlap within the class. |
| Exams | Schedule an exam for a class and subject. Set the date, time and total marks. Enter or edit each student's marks and save partial results. |
| Report cards | Select a class and one student or **All students with marks**. Choose **Generate report** to review grades and attendance, then print or save a PDF. |
| School calendar | Create a holiday or event for one day or a date range. Add time, location and notes as needed. Switch between month and agenda views. |
| Library | Add titles and copy counts, issue books to students or teachers, review overdue loans and record returns. Archive retired books to preserve loan history. |
| Inventory | Add items and low stock thresholds. Record stock in and out, check movement history and archive retired items. |
| ID cards | Select students and teachers for a single card or a batch. Cards use the active session, the person's school ID and barcode, and a photo or initials. Print on A4 at actual size, up to eight cards per sheet. |
| Transport | Add a vehicle with its seat limit and driver details. Create a route with stops, link the vehicle and assign students to stops under **Riders**. |

For exams and timetables, link the subject to the class first. Classes and teachers can be created independently.

Use **Report cards → Grading scale** to change grade labels and minimum percentages for the selected session. The defaults are A at 90%, B at 80%, C at 70%, D at 60% and F below 60%. Reports divide marks earned by the total available marks for graded exams. Zero counts as a grade. Pending marks are excluded.

### Fees by academic session

Open **Academic sessions** and choose **Manage fees** beside a school year. You can bookmark that year's page or select another year from the dropdown. Opening **Fees** from the sidebar starts in the active year.

Every session starts with its own empty fee list. Charges, payment history, searches and totals apply only to the selected year. Nothing carries forward automatically. To collect an outstanding fee from an earlier year, open that year's page and enter the actual payment date. The payment stays with the original charge even when received early or late.

To correct a fee, select its status or choose **Edit status** from its row menu. **Paid** records the remaining balance. For **Partial**, enter the total received to date. **Unpaid** resets the paid amount to zero. The app previews the new balance and asks for confirmation before voiding any receipts. Voided entries remain in the fee's payment history. A correction can create a replacement receipt for the portion still paid. These changes do not transfer or refund money.

**Overdue** appears automatically when a fee has a balance after its due date. For example, a partially paid fee can appear under both the Partial and Overdue filters.

Choose **Adjust fee** from the fee menu. Enter a fixed amount, reason and date. A discount or scholarship reduces the charge and a fine increases it. The total cannot fall below the amount already paid. A fee reduced to zero shows **Covered** and adds nothing to collections. Open **View details** to review or void adjustments.

To print a receipt, open **View details** and choose **Print receipt** beside a payment. Use the browser print dialog to select a printer or save a PDF. Voided payments remain visible in the history and cannot be printed as valid receipts.

### Income and expenses

Open **Management → Income & expenses** and select an academic session. Each non-voided student payment counts as income. Each paid payslip contributes its net amount to expenses. A late receipt or salary payment stays in its original session. Outstanding fees, scholarships, discounts and unpaid payslips have no cash effect on their own.

Use **Add income** or **Add expense** for other transactions, such as donations and utility bills. Enter a description, amount, date and category. You can type a new category and optionally enter a reference. Use the row menu to edit a manual entry or void it permanently. Voided entries remain available under **Voided**. Manage fee corrections in **Fees**. Paid payslips are locked.

The three cards show totals for the entire academic session. Net balance is income minus expenses for the session, with no starting balance or carryover. Search by name or reference, or filter by type, status, source, category or date. The list shows the net change for matching active entries. **Export CSV** includes all matching rows across pages. Voided entries have zero net change.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run build
npm start
```

Open http://localhost:3000. On a fresh installation the local server creates a sample school, four random passwords, and a private credential sheet at `.data/Classwell-logins.txt`. Save it securely, give each user only their own sign-in details and remove the sheet after distribution. Changing a password does not update the sheet. Never commit or publish the contents of `.data/`.

The server keeps all sample accounts in the same local SQLite database. A fresh copy of the source creates its own credentials. For hot reload, `npm run dev` runs Vite on port 3000 and the API on port 3001.

## Hosting

The current Vercel project is `classwell-school-manager`. It uses a private Vercel Blob store for a shared sample school. **Use fictional information only.** All four roles require credentials. Earlier anonymous per-browser schools are separate and are never merged into this school. A six-character password is weak for real student records. For a production school, allow longer passwords, add multifactor authentication and review privacy, retention and backup requirements.

The app builds with Vite and runs its API in Node.js 24. A fresh deployment with sample data requires private Blob storage and a sensitive server variable named `CLASSWELL_BOOTSTRAP` containing the JSON from a fresh local `.data/bootstrap.json`. This file contains salted scrypt hashes for the four sample accounts. It is read only when provisioning them. Protect it as a secret. The data directory, tests and generated credential sheet are excluded from deployment.

To update an existing deployment, link its Vercel project and run `vercel deploy --prod`. Leave the storage connection and school mode unchanged. The server checks permissions before returning data or accepting edits. Changes are saved with conditional writes to prevent one request from overwriting another. If a save conflicts, reload to see the latest data and retry.

See the [server guide](server/README.md) for configuration, sessions and local storage. Sample portraits are credited in [AVATARS.md](AVATARS.md).

## Checks

- After building, run `npm run test:portal` for teacher, student and parent workflows, including assignments, leave, messages and private student receipts. Use Chromium and Poppler as described below.
- Run `npm test` for permissions, sign-in, throttling, validation, session revocation and snapshot persistence.
- Run `npm run build` and `npm run test:flows` to exercise the four sign-ins, academic assignments and account changes in a disposable school. Install Chromium with `npx playwright install chromium` or set `CHROMIUM_PATH` to a Chromium executable.
- Run `npm run test:admin` for the academic, staff, billing, income and expense, calendar, library, inventory and ID card workflows. Install Poppler's `pdftotext` for PDF checks.
- Run `npm run test:transport` for vehicle, route, seat capacity and rider checks.
