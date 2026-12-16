# Classwell

Administrators, teachers, students, parents and transporters each sign in with their own account.

[Open Classwell](https://classwell-school-manager.vercel.app/) · [Roles, certificates and new workflows](server/EXPANSION.md) · [Feature guide](server/FEATURES.md)

## School operations and role presets

Open **Administration → Roles & permissions → Add staff** as a full administrator. Pick a preset or a saved role. Assign the account to a branch when required and save. The first assignment saves the preset as a reusable role. Use **New role** to tailor the permissions. The five original sign-in types continue to work. Role presets use the same session and authorization checks. They do not create users or default passwords until assigned.

| Preset | Workspace and access |
| --- | --- |
| Super Admin | The primary school’s **School network** lists independent schools and lets a network owner create, pause or restore them. A dedicated Super Admin has network access only. |
| Principal | View school summaries and student reports, and review expenses. |
| Vice principal | Academic and attendance tools, reports and discipline records. |
| Branch manager | Single-branch summaries, attendance, reports, timetables, exams, fees and admissions. Select a branch when adding the account. |
| HR manager | Contracts, leave, appraisals, hiring, attendance and payroll for teaching and support staff. Transfers require separate authorization and a configured gateway. |
| Admissions officer | Review applications and documents and enroll students. |
| Exam controller | Schedule exams, review marks, arrange accommodations and decide review requests. |
| Hostel warden | Manage rooms, bed assignments, daily roll calls and incidents. |
| School nurse | Maintain clinic profiles, allergies, medications, visit records and family summaries. |
| School counselor | Respond to appointment requests and maintain private case notes. |
| Transport coordinator | Manage vehicles and routes, see fleet data and live trips, and review reports. Transporter credentials stay with full administrators. |
| Alumni member | After assigning the account, open **Alumni portal → Link record**. The member can edit contact information and request, open and download transcripts for the linked graduate only. |

Other presets cover library, accounting, cashier, reception, inventory, purchasing and audit work. Select only the permissions required for the job. New roles and new accounts are separate from the existing directory.

### Assign and switch staff roles

Under **Roles & permissions**, add or edit a staff account. Choose the default role, expand **Additional roles**, select any other duties and review their permissions. A branch selection applies to all assigned roles. Every role on a single-branch account must support that branch policy. Super Admin and Alumni member each require a dedicated account. The built-in administrator, teacher, student, parent and transporter sign-ins remain separate.

The account starts in its default role on each sign-in. Choose **Account menu → Switch role** to use a different assigned role. Only one role is active per session. Tabs sharing the login update together. Other devices keep their own selection. Audit logs record the acting role. Editing any assignment or assigned role ends affected sessions.

### Start a school or configure sign-in

- For an additional campus within a shared school use **Branches**. For a separate school use **School network → Add school**, choose a unique code, set up its administrator and share its sign-in link. The new school starts empty. School records, sign-in cookies and user accounts are separate. Pausing access ends active sessions. Storage still shares the deployment’s private snapshot and write limit. Expand **Independent services** to see which provider settings are supplied. Each additional school uses its [own credentials and schedule](server/INTEGRATIONS.md#independent-schools).
- **Security policy** sets a minimum password length for new passwords and can require mixed case and numbers. Set up your personal authenticator and save your recovery codes before requiring two-step verification for administrators, staff or everyone. The six-character default remains for compatibility. Do not enforce MFA on shared sample accounts.
- **Security policy → Connect terminal** creates a revocable check-in credential for a school device gateway. See the [terminal protocol](server/INTEGRATIONS.md#attendance-terminals). Keep biometric records on the device.

### Academic and family workflows

- Open **Exam review**. Select **Require approval** before marks entry, or use **Draft marks**. The teacher submits changes for review and the controller approves or returns them. Only publication changes the visible scores. Existing direct entry remains available for exams without a review workflow. Students can request rechecks or appeal a result. Linked parents can request reviews. A request can include one private evidence file up to 3 MiB. Track teacher replies and controller decisions under **Requests**. **Accommodations** records individual extra time and instructions.
- Quiz answers autosave while online. Wait for the saved status or choose **Save and exit** before leaving. The open page retries interrupted saves. Students can resume saved drafts while the quiz is open. Teachers can permit up to five attempts. The highest submitted score counts. New submission edits and grading changes retain earlier homework versions, attachments and feedback from this upgrade onward.
- Approved student leave appears as an excused suggestion in the register. Staff confirm it before saving. Saved marks, pending edits and check-ins take precedence. Leave reasons stay private.
- **Parent meetings** supports teacher availability slots. Parents can book free slots for linked children. The school checks the teaching timetable, approved teacher leave, cover, live lessons and overlapping appointments. Meeting times display locally. Timetable conflicts use UTC.
- **Health & wellbeing** provides student and family health history, parent medication decisions, counseling requests and the appropriately restricted staff workspaces. Use only fictional data on the shared demo.

### Alumni records

A linked graduate can choose **Alumni portal → Request a transcript**. Full administrators use **Review & issue** to check the complete list of published results, add a statement and approve a copy. For a historical graduate without imported marks the school must supply a certified statement. Review the scope with the graduate before issuing a complete record. Internal notes, evidence and draft scores stay private. If the record changes during review, reopen it to check the latest results.

Use **Open transcript** to print or save a PDF. **Download original** saves a private JSON file. The printed verification link shows whether the code is valid and which school issued it. A recipient can select the original JSON to check whether its contents match the school's SHA-256 digest. The browser checks the file locally. A code alone cannot verify changes to a printout. **Revoke transcript** invalidates that code and allows a corrected issue with a fresh review. Copies issued in the demo have no official standing.

### Finance and transport workflows

- **Employee records** supports contracts, leave and appraisals for teachers and support staff. Eligible contracts can create a pending payslip with optional calendar-day proration. Record external payments manually or schedule net pay through [Payroll transfers](server/INTEGRATIONS.md#financial-budgets-payroll-transfers-and-the-student-wallet). **Purchasing** links suppliers, orders, stock receipts and invoice payment references. Each partial or full settlement can refer to an existing external payment, post a linked expense if allowed or request approval. The reference option leaves the ledger unchanged. Pending requests reserve the amount until a decision.
- In **Fee carry-forward**, review eligible balances and enable automatic linking when a later session becomes active. You can also apply it to the active session after reviewing the preview. A carried balance links to the original charge. Adjustments, voids and payments update the displayed balance without duplicating the debt.
- **Fleet & trips** covers service, mileage, fuel and document renewals. Transporters reconcile journey lists, record no-shows and review trip history. Parents can skip a particular ride. The local route assistant answers questions about the assigned route and prepares issue reports for review.
- Pin stop coordinates for route suggestions. The suggested order is a distance-based heuristic. With the [traffic provider](server/INTEGRATIONS.md#traffic-estimates) enabled, live trips show road travel times and two minutes per intermediate stop. The labeled fallback assumes 25 km/h in a straight line or shows the timetable when GPS is unavailable. Trip days use UTC. SOS creates an in-app alert and offers a phone link when configured. In **Fleet & trips → SOS escalation**, select a backup and delay. Configure [frequent checks](server/INTEGRATIONS.md#transport-sos-escalation) for unattended monitoring. It does not call emergency services. Use the interface only while safely stopped.
- Open the portal in a browser on a phone, tablet or computer. For bus tracking, keep the trip page open and allow location access.

## Classwell AI

Delegated staff with **Ask Classwell AI for read-only summaries** can open **Classwell AI** and choose **School only**. A librarian can ask “How many books are overdue?” A branch cashier can ask “How much is outstanding in fees?” Answers use only the current role’s permitted records and branch. The ten specialist presets, Super Admin and Alumni accounts omit this permission by default. For an existing role, use **Roles & permissions → Edit** to enable it alongside the required school tools. These accounts use local questions without Gemini, action forms or record changes.

Administrators, teachers, students and parents can open [Classwell AI](https://classwell-school-manager.vercel.app/#assistant) below Dashboard. Pick a suggested question or write your own. Choose **School only** to look up current school records, or **Ask Gemini** for additional guidance. Use the links in a result to check the source. To make changes, choose an action or enter a command using **School only**.

| Role | Try asking |
| --- | --- |
| Administrator | How much is outstanding in fees this session? |
| Teacher | Which students could use extra support in mathematics? |
| Student | What should I revise for my next exam? |
| Parent | Has my child improved since last session? |

Teachers can narrow the search by subject and linked class. Parents choose a linked child. Students see their own records. A teacher's suggested check-ins use weighted marks below 60% per subject, excluding pending scores. Review individual work before deciding how to help.

### Review and save a change

Choose an action at the top of the assistant or type a request. Check the selected person, date, session and values. Choose **Review changes**, then **Confirm and save**. Use **Edit details** to revise the form or **Cancel** to exit without saving. Classwell requires a fresh review after five minutes, a change in the record or a change of login. The server checks current permissions when saving.

| Role | Available actions | Example command |
| --- | --- | --- |
| Administrator | Mark student or staff attendance, enter exam marks, collect fees, decide pending leave, edit directory records and manage emergency contacts | Approve leave LEV-001 |
| Teacher | Mark student attendance in linked classes, enter marks for assigned subjects, request or withdraw own pending leave | Mark all students present in Grade 1A today |
| Student | Request leave, withdraw a personal pending request, add or edit a study task, submit a transfer reference when enabled | Add a study task for fractions tomorrow |
| Parent | Request or withdraw leave for the selected child, manage family contacts and submit transfer references when enabled | Request sick leave tomorrow because of a medical appointment |

Use your school's actual IDs and class names. To record a fee payment already received, try **Collect 50 for fee FEE-001**. Check the balance and academic session before confirming. Classwell records a receipt and updates the balance. A transfer reference awaits school verification. Neither action moves money. Use Online payments for card checkout.

**Edit records** covers student, teacher and parent names, student class placement, class names and rooms, and subject names and codes. Attendance and marks use the active academic session. Whole-class attendance skips saved marks and approved leave. Select an individual student to make a correction. Absence alerts follow normal school settings. Leave decisions keep attendance and payroll separate. An edit to a verified pickup contact requires a new school review.

Use **School only** or the action buttons for private details. Recognized commands open a local form. For other prompts, **Ask Gemini** sends your question, role and previous topic, if any, to Google. Classwell calculates the figures separately and does not attach school records to the request. Leave names and private information out of questions. New chat, changing the selection or leaving the page clears the conversation. Use fictional data in the shared demo. See [Gemini setup, limits and privacy](server/INTEGRATIONS.md#classwell-ai-and-gemini).

## New tools by role

| Role | Where to start |
| --- | --- |
| Admin | **Branches** for scoped staff accounts, **Admissions** for applicant tracking and files, **Financial budgets**, **Payroll transfers**, **Student wallet**, **Online payments** for reconciliation and refunds, and **Notification center** for scheduled delivery. |
| Teacher | **Homework** for reusable rubrics, file comparison and internet source checks, **Question bank** for question drafts, **Online quizzes** for shuffling, **Online classes** for recording and private uploads, and **Notification center** for deadlines. |
| Student | **Study assistant** for explanations and goals, **Career guidance** for private counseling, **Offline library** for saved lessons, **Student wallet** for fee payments, **Student life** for shareable portfolios and **Notification center** for due dates. |
| Parent | **Bus tracking** and **Notification center** for arrival, pickup and drop-off alerts, email and push preferences, weekly and monthly summaries, and **Online payments** for recurring installments. |

Every role can use **Sign-in security**. The shared demo simulates external delivery, recurring payments and payroll and a local study guide. The [feature and service guide](server/INTEGRATIONS.md) covers account recovery, privacy, schedules, upload limits and optional providers.

## Sign in

Every account signs in with its email address and case-sensitive password. The server determines the role from the account. Use **Account menu → Sign out** before changing users. To change an email address or password, enter the current password in **Account settings**. The default is six characters without spaces. Administrators can set longer passwords in Security policy.

| Role | School records available |
| --- | --- |
| Administrator | Directory and assignments, academic sessions, attendance, timetables, exams and reports, school calendar, payroll, fees, income and expenses, library, inventory, ID cards, transport, leave review, admissions, promotions, recruitment, hostel, visitors, announcements, certificates, online payments, reminders, analytics, Excel and branding |
| Teacher | Assigned subjects, student attendance, exams, timetable, coursework, grading, lesson plans, remarks, quizzes, performance, messages, meetings, own attendance, payslips and leave |
| Student | Own class, timetable, attendance history, assignments, materials, fees, results, transport, leave, quizzes, performance, class updates, teacher chat and school services |
| Parent | Linked children’s attendance, timetables, results, receipts, schoolwork, transport, class updates, quizzes, school services, payments, leave, meetings and teacher messages |
| Transporter | Assigned vehicles, routes, stops, rider names, live GPS, pickup and drop-off confirmations, and transport reports |

Administrators manage the school directory, academic sessions, subject links and enrollments. Use **Quick add** to add classes, subjects, teachers, students or parents. A person record can exist without a login. Set both an email address and a password on the record to give the person access. To reset someone’s password, open their record and choose **Edit**.

- Open a class and choose **Assign subjects**, or open a subject and choose **Assign classes**. Changes appear on both records.
- Open a teacher and choose **Assign subjects**, or open a subject and choose **Assign teachers**. Teachers are linked only to subjects.
- Use **Assign class** on a student to enroll them in one class or clear their enrollment.
- Link children on each parent record to grant access to their classes and subjects.

## Finding tools

Use **Search school** or press **Ctrl K** (**⌘ K** on Mac) to find an authorized page. Administrators can also use **School tools** on the dashboard.

Expand a section in the sidebar or use **Find a module** to narrow longer menus. Choose the star beside a module to pin it to **Favorites**. Stars and expanded sections are saved in this browser separately for each school, account and active staff role. They never grant access. In the mobile menu, Escape clears a filter first, then closes the menu and returns focus to the opener.

Teachers, students and parents can open **Notice board** and review the notification bell. **School services** includes the calendar, book availability, personal loan history, printable ID cards and issued certificates. Students and parents can also see current hostel assignments. School information is limited to the authorized person or linked child.

## Admissions and school operations

The [school website](https://classwell-school-manager.vercel.app/#website) and [application form](https://classwell-school-manager.vercel.app/#apply) are public. Sign-in is required for account access. Only the applicant reference and contact number can unlock public application tracking. Use only fictional details on the shared demo.

| Tool | How to use it |
| --- | --- |
| School website | Save a private draft and preview the public page. Publish the introduction, sections, contact details, application instructions and chosen class labels together. Pause applications separately. |
| Admissions | Review public applications along with office applications. A submission gives the applicant a receipt. Staff decide whether to accept and enroll the student. |
| Branches | Group classes and staff by location within the shared school. Students follow their class. Scope delegated operational roles to one branch or keep school-wide access. |
| Transfers & withdrawals, Alumni | Change a class, record a departure, return a former student or graduate a class member into the alumni directory. Departures end student sessions and preserve academic history. |
| Timetable generator, Substitutes | Preview proposed periods before adding them. The generator accounts for rooms, existing lessons and teachers linked through subjects. A substitute covers a specific dated period after accepting the offer. |
| Roles & permissions | Create a custom role with selected tools, then an account with its own email and password. Changes end affected sessions. Only a full administrator can allocate roles or change the expense policy. |
| Expense approvals | Teachers and authorized staff can request expenses. A different reviewer can approve or decline. Approval posts one locked expense to the selected session. Direct ledger entries remain available by default. To require approval, choose **Change policy**. Assign a second reviewer before requesting your own expenses. |
| Audit logs | Search by actor, action or record ID. Filter by module or UTC date, page through results and export the current page to CSV. Logging starts with this version. |
| Complaints & feedback | Review submissions, provide a response and update the status. Students and parents can follow their own cases. |

### Transporter accounts and trips

1. As an administrator, open **Transport**. Add a vehicle, set up a route and its stops, then assign students under **Riders**. The driver field on a vehicle is for contact details. A separate transporter account controls access.
2. Open **Transporters → Add transporter**. Enter a name, email and a password following school policy. A phone number and route assignments are optional. One transporter can cover multiple routes. Each route can have one transporter at a time.
3. Sign in as the transporter and open **My routes**. Choose a route, then check the vehicle and scheduled stops. Search by stop or student. Access is limited to assigned routes and excludes grades, fees and family contact records.
4. While parked, choose **GPS & stop alerts → Start trip → Share location** on an authorized device. Keep the page visible and stop sharing when you finish. Confirm arrivals and each rider’s pickup and drop-off only after verifying them. Linked parents can follow the live trip and receive updates.
5. Use **Report delay or issue** to send a delay, route problem or vehicle issue to the school. Administrators open **Transport reports → Review** to respond and mark a report **In review** or **Resolved**. Transporters can see their own reports and responses on currently assigned routes.
6. To hand over a route, edit the current transporter, clear the route and save, then assign it to the next person. Changing the assignment ends live sharing. Disabling sign-in releases all routes and signs the transporter out of every device.

### Attendance, transport and family safety

- In **Attendance check-in**, an administrator opens a timed window for students or staff. Choose a rotating QR code, passkey verification or both. Students and teachers check in through their own accounts. QR codes rotate every 45 seconds. A passkey uses the device's biometric sensor or PIN. Classwell stores a public credential and no biometric scans. Use HTTPS or localhost and grant camera access to scan a code. The existing register remains available.
- Open **Absence alerts** to enable alerts at school level. Parents opt in with their own international phone number. A new absence recorded for the current UTC day triggers one alert per linked child and parent per day. Demo alerts are simulated. Live delivery requires a separate live school and Twilio configuration described in the [server guide](server/README.md).
- In **Bus tracking**, an administrator or assigned transporter on the bus starts sharing from an authorized location-enabled device. Keep the page open and stop sharing at the end of the trip. Linked parents can view a current position for their child's route. A fix expires after 75 seconds and a trip lasts at most two hours.
- **Consent forms** lets the school issue a request and a linked parent record a decision.
- In **Contacts & pickup**, administrators can select **Add contact**, choose a student and a linked parent, then enter the emergency contact’s details. Use **Edit** beside an active contact to update the name, relationship, phone or pickup request. The selected parent can also edit or remove the contact. A pickup request stays pending until the school confirms the person’s identity and the parent’s authorization. Saving edits ends any existing approval. Check identity at each pickup.
- In **Performance comparison**, choose a linked child and two sessions. The report compares recorded marks against total possible marks and includes subject breakdowns. Attendance counts late arrivals as present and excludes excused days. Pending grades remain unscored.

### Learning and student life

- In **Online classes**, teachers schedule a live period or publish a private video or HTTPS recording. Leave the meeting URL blank to generate a Jitsi room or supply a school meeting link. The host may need to sign in. Student join links open ten minutes before the scheduled start. Video meetings with parents also use external meeting rooms. Hosts manage access to video and recordings.
- **Discussion forum** supports class discussions, replies and teacher moderation. In **Homework & assignments → Submissions**, compare typed answers from the same assignment for similarities. Review the matches yourself. Choose file comparison or authorize a selected search phrase for internet matches.
- Teachers maintain their **Question bank**, generate printable **Question papers** and answer keys, and sign or revoke a paper. The school stores a per-teacher signing key. Verification covers the saved paper, answer key and approval details. The signature is for internal verification. **Syllabus tracker**, **Learning recommendations** and **Teaching workload** cover topic completion, individual guidance and estimated scheduled hours.
- Students use **Student life** to plan study tasks, build a printable portfolio with optional expiring links, request scholarships, register for activities, see badges and reward points, and reserve library books. Administrators manage applications, activities and awards. Scholarship approval adjusts the relevant session's fee. Librarians can fulfill reservations from **Library**. Teachers can award badges to eligible students.

## Teacher guide

**Teaching tools** uses the active academic session. A class becomes available when the administrator links one of your subjects to it. The class and subject catalogs remain available for reference.

- In **Student attendance**, choose a class and date. Save the daily register for the class. Other teachers with access to that class and the administrator share this register. Choose **Periods** to take separate lesson attendance for an assigned subject. Filter **History → Period history** by subject.
- Teachers can choose **Keep offline** on a register or an exam marks form. Save a private copy before disconnecting, then unlock **Teacher offline drafts** and select **Save on device** after editing. Reconnect and select **Review sync** to check changes before confirming. See [attendance and offline teacher drafts](server/TEACHER-DRAFTS.md) for access, storage and recovery guidance.
- In **My timetable**, review scheduled periods for your assigned subjects. Use **Exam marks** to enter marks for scheduled exams. These results feed the administrator's and students' reports.
- In **Homework & assignments**, publish instructions and up to five attachments (3 MiB combined) with a subject, class and due date. Student answers have the same file limits. Use **View submissions** to read answers and download files. After a submission, the task stays with its original subject and class.
- In **Study materials**, share files or notes with a class. Each publication or submission allows one file up to 3 MiB. Supported formats include PDF, PNG, JPEG, DOCX, XLSX, PPTX, UTF-8 text and CSV.
- In **Messages**, choose a parent and child. Parents can open **Messages** to start a conversation or reply. Both accounts need sign-in access and a current link through the student's class and the teacher's subject. Messages stay inside Classwell.

- In **View submissions**, choose **Grade submission** for a score out of 100 and comments. Grading locks the answer. **Reopen work** removes the grade and permits corrections. These scores are separate from exam marks.
- **Class updates** supports lesson plans, announcements and individual behavior remarks. Check the audience before publishing. Students and linked parents can read published items relating to them.
- Use **Online quizzes** to draft up to 30 weighted multiple-choice questions. Publish for the class, optionally close early, and release scores when ready. The default is one attempt. Teachers may allow up to five. Optional deadlines use UTC.
- Review **Performance** for classes and subjects you teach. Open **Attendance & payslips** to check attendance by session and preview or print payslips.
- Open **Salary payment history** to review your own paid and pending salary slips across academic sessions. Filter by session and status. Use **Download salary slip** to save a PDF to your device. Pending slips can change until payment is recorded. Keep salary files private on shared devices.
- Use **Student chat** for a private student conversation. Use **Parent meetings** to propose, reschedule, accept, decline or cancel meetings. Times display in the browser’s time zone.

## Student guide

Open **My school** on your dashboard or use the sidebar.

- Choose the academic session in **Attendance history**, **Fees & receipts** or **Results & report cards**. Select a payment receipt or report card and print or save as PDF. A voided payment cannot be printed as a valid receipt.
- **My timetable** shows the active class schedule. **My transport** shows your assigned route, stop, pickup and drop-off times and vehicle details.
- In **Homework & assignments**, open a task and submit an answer, an attachment or both. An edit updates your current submission and retains the previous version. Submissions after the due date are accepted and marked late, using UTC dates.
- Use **Study materials** to read or download content posted for your current class.

- Open **Class updates** for your lessons and remarks. **Teacher chat** reaches teachers through current subject links.
- Check homework feedback in **View details**, take a published quiz under **Online quizzes**, then check results once released. **Performance** shows subject trends across your graded work.

Teachers and students can open **Leave requests** to apply for leave, cancel pending requests and read decisions. Administrators review both types under **Staff → Leave requests**. Approval leaves attendance and payroll unchanged.

## Parent guide

- Open **My children’s records** and choose a linked child to review attendance, timetable, fees and printable receipts, exam results and report cards, and transport. Choose a session for historical records.
- **Schoolwork** shows assignments, submissions, feedback and study materials. **Online quizzes** shows released results. Use **Class updates** for published lessons and individual remarks.
- Submit a leave request under **Child leave**. Parents can withdraw only their own pending requests. The school administrator decides requests. Students can see a parent-submitted request in their history.
- **Messages** connects you to the child’s teachers. **Parent meetings** lets either party request a time or respond to an invitation.
- Students and linked parents can use **Online payments** when the school enables payment methods. The bell shows upcoming balances and school notices.

## Administrator guide

Start with **Academic sessions**. The first session runs from August 1 to July 31. Edit its name and dates to match your school calendar. Use **Add session** to create another year and **Set active** to change the default. Only empty, inactive sessions can be deleted.

Student and teacher attendance, payroll, fees, income and expenses, timetables, exams, report cards, grading scales and calendar entries each belong to an academic session. Use the session selector to work on another year without changing the school default. The directory, current class enrollments, subject links, transport, library and inventory are shared across years. Use **Promotions** to advance a group or change an individual enrollment from **Students**.

Choose **Expand all** in the sidebar to see every available module, or press **Ctrl K** (**⌘ K** on Mac) and type a page name.

| Page | What to do |
| --- | --- |
| Admissions | Record, edit, decline or reopen applications. Enroll an applicant once to create the student profile and optionally assign a class. |
| Promotions | Select a class, students, destination class and academic session. Verify the group before saving. This changes the current roster immediately. The promotion history retains previous classes. |
| Recruitment | Set up vacancies, add applicants, track stages and hire candidates. A teaching hire creates a teacher record. Enable sign-in and assign subjects separately. A support hire can also appear in Employee records, attendance and payroll without receiving a teaching profile. |
| Hostel | Set room capacity and allocate beds. Release a bed when the resident moves out. Review earlier stays in history. |
| Visitors | Check a visitor in, record their host and purpose, then check them out and review the log. |
| Notice board | Publish immediately or schedule a notice, choose an audience and optionally set an expiration date. Dates use UTC. |
| Certificates | Issue and print student or staff certificates, review history or revoke a certificate. Recipient details are captured at issuance. Printing uses current branding. |
| Reports & analytics | Choose an academic session, filter the results, compare attendance and grades, review fees and cash flow, and print or export a report. |
| Excel import & export | Download an XLSX template and import up to 500 new directory records per batch. Check the preview before saving. A rejected row rolls back the entire batch. Exports cover directory data and exclude credentials. |
| School branding | Set the school name, motto, accent and logo. The name, motto and logo are public on the sign-in screen. |
| Online payments | Configure currency and payment methods, review transfers and check card checkout status. |
| Fee reminders | Set the advance notice period, overdue behavior, session scope, message and student or parent audience. |
| Attendance | Choose a class and date. Mark students present, absent, late or excused, then save. Use **History** to review or correct earlier registers. **Periods** keeps subject attendance separate from daily totals and absence alerts. |
| Teacher attendance | Select a date and mark each teacher. Review saved registers in **History**. |
| Payroll | Create one payslip per teacher and month. Review attendance, enter base salary, allowances and deductions, then check net pay. Schedule an authorized transfer, or pay the teacher separately and choose **Mark paid** to lock the amounts and attendance counts. Print or save the payslip. |
| Salary payments | Open **Finance → Salary payments** to see teacher and support staff payslips together. Choose a session, then filter by month, employee group or status. Choose **Create payslip** if one is missing. After paying an employee, select **Record payment** and enter the payment date and method. Bank transfers and cheques require a reference. Select **View payslip** to print the receipt. |
| Fees | Add a student charge with a due date. Record full or partial payments, track outstanding balances and void incorrect entries. Use one currency consistently. Online payments appear here after verification. |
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

### Laboratory management

Open **Academics → Laboratories** as an administrator or open **Laboratories** as a laboratory manager.

1. On **Laboratories**, choose **Add laboratory**. Existing equipment rooms already appear here. **Edit laboratory** renames a room and keeps the equipment linked.
2. In **Equipment**, add the equipment for a lab, including the available units. You can edit details or mark equipment for maintenance.
3. In **Experiments**, choose **Add experiment** and enter the equipment, units and instructions. Use **Edit experiment** to make corrections.
4. In **Practicals**, choose **Schedule practical** and select the experiment, teacher, class, date and times. Use **Edit practical** on a request or scheduled session. Teacher requests still require approval. Scheduled sessions cannot overlap for the same room, teacher or class.

Students see their class schedule. Completed and cancelled practicals retain their recorded details and stay closed.

### Reviewing concurrent changes

When staff change a directory record while you have its form open, review the saved values alongside your draft before saving or deleting it. Passwords must be re-entered. When a mark changes during entry, compare the current and proposed scores before saving again. Exam review flags transferred students before publication so staff can resolve affected marks and resubmit.

### Fees by academic session

Open **Academic sessions** and choose **Manage fees** beside a school year. You can bookmark that year's page or select another year from the dropdown. Opening **Fees** from the sidebar starts in the active year.

Every session starts with its own empty fee list. Charges, payment history, searches and totals apply only to the selected year. Automatic carry-forward is off by default. When enabled it links outstanding fees without copying the original charges. To collect an outstanding fee from an earlier year, open that year's page and enter the actual payment date. The payment stays with the original charge even when received early or late.

To correct a fee, select its status or choose **Edit status** from its row menu. **Paid** records the remaining balance. For **Partial**, enter the total received to date. **Unpaid** resets the paid amount to zero. The app previews the new balance and asks for confirmation before voiding any receipts. Voided entries remain in the fee's payment history. A correction can create a replacement receipt for the portion still paid. These changes do not transfer or refund money.

**Overdue** appears automatically when a fee has a balance after its due date. For example, a partially paid fee can appear under both the Partial and Overdue filters.

Choose **Adjust fee** from the fee menu. Enter a fixed amount, reason and date. A discount or scholarship reduces the charge and a fine increases it. The total cannot fall below the amount already paid. A fee reduced to zero shows **Covered** and adds nothing to collections. Open **View details** to review or void adjustments.

To print a receipt, open **View details** and choose **Print receipt** beside a payment. Use the browser print dialog to select a printer or save a PDF. Voided payments remain visible in the history and cannot be printed as valid receipts.

For an incoming transfer, review pending submissions in **Online payments** first. If the transaction is separate and already received, choose **Bank or mobile transfer** when recording payment and enter its transaction ID. These receipts stay out of cash handover. Once configured, the currency is locked after a payment, including a manual receipt.

### Online payments and automatic reminders

**Finance → Online payments → Payment settings** is the place to choose one supported currency for the school. Configure transfer instructions to accept bank or mobile transfer references. Independently check that the transfer arrived before approving it. An accepted reference creates a receipt for the original session. A declined request leaves the balance outstanding.

Students and linked parents can choose **Pay with Stripe** on an outstanding fee or **Online payments → Pay fee**. Review the academic session, student and remaining balance, enter the full amount or a partial payment and choose **Continue to Stripe**. Enter payment details only on Stripe. A pending checkout reserves the fee until Stripe confirms payment or expiry. Only the original payer can resume a checkout. If the browser closes, use **Check status**. Parents can also authorize [monthly installments](server/INTEGRATIONS.md#reconciliation-recurring-fees-and-refunds).

Choose **Online payments → Wallet deposits → Add funds by card** to fund a student wallet. Students can also start from **Student wallet**. A verified Stripe deposit adds prepaid credit once. The school records fee income when the student spends the credit. For card payments applied directly to a fee, use **Refund** in Online payments for a full or partial refund. Wallet returns remain a separate office procedure.

Set the server-only `STRIPE_SECRET_KEY` and an HTTPS `SCHOOL_URL` or Vercel’s `VERCEL_PROJECT_PRODUCTION_URL`, then enable cards in **Payment settings**. Connect the [signed Stripe endpoint](server/INTEGRATIONS.md#reconciliation-recurring-fees-and-refunds) and schedule reconciliation. On the shared school, use a Stripe sandbox key and sample cards only. No funds move. Deployments can opt into a one-time activation with `CLASSWELL_STRIPE_SANDBOX_CURRENCY` set to a supported currency such as `PKR`. This keeps any saved currency and transfer instructions, enables installments when the daily scheduler is configured and respects later administrative changes. Live processing requires a separate live school database, live keys and the corresponding webhook.

**Fee reminders** are in-app alerts. By default, students and linked parents see unpaid fees beginning seven days before the due date, including overdue fees in all sessions. The server refreshes reminders on reads using UTC dates. A pending payment pauses that fee’s alert. Payments, scholarships and other adjustments update the balance. Students and parents can opt in to email or push delivery in **Notification center** when enabled by the school.

### Income and expenses

Open **Finance → Income & expenses** and select an academic session. Each non-voided student payment counts as income. Each paid payslip contributes its net amount to expenses. A late receipt or salary payment stays in its original session. Outstanding fees, scholarships, discounts and unpaid payslips have no cash effect on their own.

Use **Add income** or **Add expense** for other transactions, such as donations and utility bills. Enter a description, amount, date and category. You can type a new category and optionally enter a reference. Use the row menu to edit a manual entry or void it permanently. Voided entries remain available under **Voided**. Manage fee corrections in **Fees**. Paid payslips are locked.

The three cards show totals for the entire academic session. Net balance is income minus expenses for the session, with no starting balance or carryover. Search by name or reference, or filter by type, status, source, category or date. The list shows the net change for matching active entries. **Export CSV** includes all matching rows across pages. Voided entries have zero net change.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run build
npm start
```

Open http://localhost:3000. On a fresh installation the local server creates a sample school, five random passwords, and a private credential sheet at `.data/Classwell-logins.txt`. Save it securely, give each user only their own sign-in details and remove the sheet after distribution. Changing a password does not update the sheet. Never commit or publish the contents of `.data/`.

The server keeps all sample accounts in the same local SQLite database. A fresh copy of the source creates its own credentials. For hot reload, `npm run dev` runs Vite on port 3000 and the API on port 3001.

## Hosting

The current Vercel project is `classwell-school-manager`. It uses a private Vercel Blob store for a shared sample school. **Use fictional information only.** All account types require credentials. Earlier anonymous per-browser schools are separate and are never merged into this school. A six-character password is weak for real student records. Before using real records, configure longer passwords, require two-step verification and review privacy, retention and backup requirements.

The app builds with Vite and runs its API in Node.js 24. A fresh deployment with sample data requires private Blob storage and a sensitive server variable named `CLASSWELL_BOOTSTRAP` containing the JSON from a fresh local `.data/bootstrap.json`. This file contains salted scrypt hashes for the sample accounts. Existing deployments can keep their original four hashes. Administrators can create transporter accounts in the app. Protect it as a secret. The data directory, tests and generated credential sheet are excluded from deployment.

To update an existing deployment, link its Vercel project and run `vercel deploy --prod`. Leave the storage connection and school mode unchanged. The server checks permissions before returning data or accepting edits. Changes are saved with conditional writes to prevent one request from overwriting another. If a save conflicts, reload to see the latest data and retry.

See the [server guide](server/README.md) for configuration, sessions and local storage. Sample portraits are credited in [AVATARS.md](AVATARS.md).

## Checks

- Run `npm run build` followed by `npm run test:operations` for independent school sign-in, role dashboards, exam approval, policy changes and new page layouts.

- Run `npm run test:assistant` after building for the four original AI roles, mobile layouts, privacy checks, action confirmation and cancellation, and a simulated Gemini provider. Run `node tests/staff-roles.mjs` for staff account creation, switching, school-only summaries and mobile layouts.

- After building, run `npm run test:extended` for admissions, permissions, approvals, QR and passkey check-in, online lessons, the student and teacher tools, and family services. GPS, cameras, passkeys and SMS use test devices or simulated providers.

- Run `npm run test:browser` after building for the full set of browser suites. `npm run test:office` runs the new office and role workflows. The Stripe browser test simulates the provider and uses disposable data.

- After building, run `npm run test:portal` for teacher, student and parent workflows, including assignments, leave, messages and private student receipts. Use Chromium and Poppler as described below.
- Run `npm test` for permissions, sign-in, throttling, validation, session revocation and snapshot persistence.
- Run `npm run build` and `npm run test:flows` to exercise the original four sign-ins, academic assignments and account changes in a disposable school. Install Chromium with `npx playwright install chromium` or set `CHROMIUM_PATH` to a Chromium executable.
- Run `npm run test:admin` for the academic, staff, billing, income and expense, calendar, library, inventory and ID card workflows. Install Poppler's `pdftotext` for PDF checks.
- Run `npm run test:transport` for fleet and rider checks plus the transporter workflow. Run `npm run test:transporters` for just the fifth sign-in, route access, simulated GPS, parent tracking, stop confirmations, reports and account suspension.
