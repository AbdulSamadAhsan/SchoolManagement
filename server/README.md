# Classwell server

Use Node.js 24. Run `npm ci`, `npm run build` and `npm start` from the project root. For development, `npm run dev` starts the frontend and proxies API requests to port 3001.

See the [feature and service guide](INTEGRATIONS.md) for [Classwell AI and Gemini](INTEGRATIONS.md#classwell-ai-and-gemini), account security, service configuration, offline storage, financial workflows and scheduled jobs.

## Accounts and sessions

Sign in through the school’s login page. The server verifies salted scrypt password hashes. A random session token is stored in an HTTP-only SameSite cookie with a 12-hour lifetime and the Secure flag on HTTPS. Only the token hash is stored in SQLite. Five failed checks during a five-minute window temporarily block further attempts. The failed-attempt count is stored for each account across restarts. Changing an email or password requires the current password and revokes other sessions. Administrative resets revoke every session belonging to the edited account.

A signed-out state request returns the public login branding and empty directories. Every signed-in role can edit its own profile. The administrator manages the directory, links and academic settings. Teacher and student data lives in separate role-specific fields. The API checks the user's current relationships on every request, including downloads.

## Teacher, student and parent workflows

| Endpoint | Access and behavior |
| --- | --- |
| `/api/register` | Teachers post a daily or scheduled lesson register for the active session. A live subject link is required. For a period, include its `periodId`, `slot` formatted as `subjectId/startTime/endTime` and a `previous` value for each student. See [teacher drafts](TEACHER-DRAFTS.md). |
| `/api/marks/<examId>` | Teachers patch results for an assigned subject, scheduled exam and current roster. Only result changes are accepted. |
| `/api/coursework` | Teachers post homework, assignments and materials for a subject and class. The author can patch or delete by ID with the current revision. Existing submissions protect the task from deletion or reassignment. |
| `/api/submissions` | Enrolled students can create one response per task and patch their own response by ID with the current revision. |
| `/api/assessment/EVD-<number>` | A student or parent can attach one supporting document or image to their own review request. Downloads require current access to the request as the requester, assigned teacher or authorized examination office. A guardian cannot download a student's separate appeal evidence. |
| `/api/files/<id>` | Students can retrieve coursework for their class and their own responses. The publishing teacher can retrieve the post and its current students' responses. The API returns the file name and base64 data. |
| `/api/myfees/<sessionId>` | Students get their own selected year's fees, adjustments and payments in `learning`. This endpoint is read-only. Authorized wallet payments use `/api/wallets`. |
| `/api/messages` | Linked teachers and parents can send messages for a particular child. Get a thread by message ID, or patch it with a read acknowledgment. |
| `/api/leave` | Teachers and students apply and can cancel their own pending requests. Administrators can approve or decline by ID. |
| `/api/family/<studentId>[/<sessionId>]` | Parents can request a current linked child’s learning data. The server checks the relationship again on each request. |
| `/api/childfiles/<studentId>/<id>` | Linked parents can fetch the child’s visible study files and submission attachments. |
| `/api/childleave` | Parents can submit for a linked child and withdraw only their own pending requests. |
| `/api/feedback/<submissionId>` | The publishing teacher can set a score and comment or reopen a graded submission using its current revision. |
| `/api/updates` | Teachers manage class lessons, announcements and student-specific remarks. Only published records are shared with the applicable students and families. |
| `/api/quizzes` and `/api/attempts` | Teachers publish quizzes and release results. Student answers save automatically after a short pause while connected. Save and exit remains available. Each write verifies the draft revision and attempt number. Students can submit up to the configured number of attempts. Answers are graded on the server. |
| `/api/chat` and `/api/meetings` | Teacher–student messages and parent–teacher meeting proposals use live class and subject relationships. |
| `/api/online` | The administrator configures payments, reconciles checkouts and approves or declines transfers. Students and linked parents can initiate payment and check their own card requests. |

The `teaching` object is scoped to subjects, linked classes, current students and the active session. The `learning` object includes only the signed-in student's history and timetable, and the student's assigned transport details. Students switching classes retain their earlier marks, attendance and fees. Conversations are hidden when family or teaching links no longer apply.

Homework, assignments and submissions support up to five attachments with a combined size of 3 MiB before base64 encoding. Send `files` as an array of new uploads with `name` and `data` or retained attachments with `id`. The original file uses the publication or response ID. Additional files have `AUX-` IDs in `extraFiles`. Omit the field on edits to retain the current set. The original single `file` payload still replaces the set. Earlier submission versions preserve all their attachments. Study materials, admission documents and exam review evidence accept one file per upload up to 3 MiB. Lecture videos use 2 MiB parts with a 128 MiB total limit. Local installations keep bytes in private SQLite tables. Vercel stores bytes in separate private Blob objects. The snapshot contains metadata and server-only object keys. New objects are written before committing the snapshot, and replaced files are retired after the conditional write succeeds. Back up the private objects along with the snapshot. The server validates file types and sizes. It has no antivirus scanner.

## School administration

The administrator manages applications and class advances at `/api/admissions` and `/api/promotions`. Campus operations use `/api/rooms`, `/api/stays`, `/api/vacancies`, `/api/applicants` and `/api/visitors`. Notices and certificates are written through `/api/notices` and `/api/certificates`. The frontend parses Excel files locally. Only the validated batch of directory rows goes to `/api/workbooks`, with a 1 MiB JSON limit.

The administrator updates branding and reminders through `/api/branding` and `/api/reminders` with revision checks. The server validates and strips metadata from the resized PNG logo. Alerts and payment balances are projected per account. See the [payment configuration guide](../README.md#online-payments-and-automatic-reminders) before enabling transfers or Stripe.

## Academic records and fees

The server creates the first academic session when opening a school without one. Only the administrator receives `academicSessions`, `attendance`, `teacherAttendance`, `payroll`, `fees`, `transactions`, `periods`, `exams`, `gradingScales` and `events` in the state response. Other signed-in users receive the active session name for display. The administrator endpoints require administrator access. Teacher register and marks updates use the separate scoped routes above.

| Endpoint | Behavior |
| --- | --- |
| `/api/academics` | Create a session with a name, start date and end date. Patch a session with `active: true` to activate it. Exactly one session remains active. |
| `/api/attendance` | Post a session, class, date and array of student marks in `records`. For a lesson include the same period fields as `/api/register`. Omitted students keep their marks. A null status clears a mark. |
| `/api/staffattendance` | Post a session, date and teacher register in `records`. Each entry has a teacher ID, status and optional previous status for conflict detection. |
| `/api/payroll` | Post `sessionId`, `teacherId`, `month` (YYYY-MM), `baseMinor` and optional `allowancesMinor` and `deductionsMinor`. Include the session and revision when editing or deleting a pending payslip. Patching with `status: "paid"` and `paidOn` locks the record with the teacher name and attendance counts. |
| `/api/fees` | Create a charge for a student and session. Store amounts as integer hundredths in `amountMinor`. The due date must fall within the session. |
| `/api/payments` | Post a fee ID, amount in hundredths, payment date and optional reference. Patch a payment with `voided: true` to cancel it. Each fee includes its payment history. |
| `/api/adjustments` | Post `sessionId`, `feeId`, `type`, `amountMinor`, `reason` and `date`. Discounts and scholarships reduce the charge. Fines increase it. Patch with the session and `voided: true` to reverse an entry. Adjustments preserve the original charge and cannot take the total below payments received. |
| `/api/transactions` | Post a session's manual income or expense. Patch the entry by ID with its session and revision to edit or void it. |
| `/api/periods` | Schedule a class and subject for one session. Use days 1 through 7 for Monday through Sunday and local times in 24-hour format. |
| `/api/exams` | Schedule a class and subject with a session, name, date, time and total marks. Patch `results` to change marks for individual students. A null mark clears that result. |
| `/api/grading` | Post `sessionId` and `bands` with unique grade labels and minimum percentages (`grade` and `min`). Include 0% as the lowest threshold. Set `bands` to null to restore defaults. |
| `/api/events` | Add, edit or delete a calendar entry. Set `type` to `holiday` or `event`. Supply `sessionId`, `name` and `startDate`. The end date, time, location and details are optional. |

Dates use `YYYY-MM-DD`. School years cannot be shortened past existing attendance dates, payroll months, calendar entries, manual transaction dates, fee due dates or exams. An existing period or exam protects the class–subject link. Changing enrollment preserves saved marks and attendance in the original class. The administrator's browser generates report cards, payslips, receipts and ID cards from the authorized records.

### Selecting a financial session

For administrators, `GET /api/state` returns `feeSessionId` and only the active session's fees and manual transactions. Use `GET /api/fees/ACY-002` to load the fees and manual transactions for session `ACY-002` without changing the active year. Each fee includes the receipts linked to that charge, including payments received outside the session dates.

Include the selected `sessionId` in the JSON body of every fee, adjustment, payment and manual transaction write, including deletion and voiding. The server rejects mismatched sessions and returns the selected session's fees and transactions after a successful change. A new session starts empty. Existing records keep their original links.

### Manual income and expenses

Post `sessionId`, `type` (`income` or `expense`), `name`, `category`, `amountMinor`, `date` and optional `reference` to `/api/transactions`. The amount is a positive integer in hundredths of one currency unit. Manual dates must fall within the session. Send `sessionId`, the current `revision` and the edited fields to `PATCH /api/transactions/<id>`. To void an entry send only `sessionId`, `revision` and `voided: true`. The server rejects stale revisions and prevents deletion, changing years and editing voided entries.

Only manual entries are stored in `ledger_transactions`. The browser combines these with the session's actual fee payments and settled net payroll using their original IDs. Pending payroll and voided receipts or transactions have no effect on the balance.

### Editing fee status

Administrators can use `PATCH /api/fees/<feeId>` with `sessionId`, `status` (Paid, Partial or Unpaid), `paidMinor` (new total paid), `expectedAmountMinor`, `expectedPaidMinor`, `date`, `voidPaymentIds` and an optional `reference`. Send the exact ordered IDs of the receipts confirmed for voiding, newest payment date first, breaking ties by most recent entry. Send an empty list for increases. The server checks the previous totals and the smallest set of newest receipts needed for the correction, then writes the receipt changes and activity log in one transaction. The payment history determines the displayed payment status. Overdue depends on the due date and outstanding balance.

## Library and inventory

Only administrators receive `books`, `loans` and `inventory`. These records apply schoolwide. Use `/api/books` to maintain the catalog. Post to `/api/loans` to issue a copy and patch the loan with `returnedDate` to record its return. Use `/api/inventory` for items and post to `/api/stock` to record changes in quantity. Archived items retain their history. The server rejects loans without available copies and stock movements that would leave a negative quantity.

## School transport

Administrators manage transport records. A student sees their assigned route, stop, pickup and drop-off, vehicle, plate and driver name. Only administrators and the assigned transporter receive the vehicle driver’s phone number. The administrator’s `GET /api/state` response includes `vehicles`, `routes` and `riders`. These lists start empty for both new and existing schools. The server adds the tables on first open and preserves existing accounts and records.

| Create with POST | Required fields | Optional fields | PATCH or DELETE by |
| --- | --- | --- | --- |
| `/api/vehicles` | `name`, unique `plate`, integer `capacity` from 1 to 200 | `driver`, `phone` | Vehicle ID |
| `/api/routes` | Unique `name` | `vehicleId`, ordered `stops` | Route ID |
| `/api/riders` | `studentId`, `routeId`, `stopId` | None | Student ID |

Append the ID to the collection path when editing or deleting a record. For example, `PATCH /api/routes/RTE-001` can change just the vehicle. If you provide `stops`, include the complete ordered list. Retain each existing stop's `id` and omit the ID for a new stop. Stop names must be unique within a route. Optional `pickup` and `dropoff` times use the 24-hour `HH:MM` format. Clear a time with an empty string.

Each vehicle serves at most one route. Each student can have one stop on one route with a vehicle. Reassign or remove riders before deleting their stop or route. Removing a student frees their seat. To delete a vehicle, first detach it from its route or replace it with one that has enough seats.

### Transporter operations

- A full administrator can create an account with `POST /api/transporters` using `name`, `email`, `password` and optional `phone`, `enabled` and `routeIds`. For `PATCH /api/transporters/DRV-001`, include the current `revision` and changed fields. Omit the password to keep it. Disabling sign-in releases all assignments and revokes sessions. An assignment change ends the affected live trip.
- The transporter’s state contains assigned routes, vehicles, stops and rider names and IDs. Only assigned routes are available for live location and stop confirmations through `/api/tracking` and `/api/dispatch`. Administrators manage stop zones.
- A transporter can submit `routeId`, `vehicleId`, `category` and `details` to `POST /api/transportreports`. A full administrator reviews with `PATCH /api/transportreports/RPT-001` using `revision`, `status` and `note`. Responses appear with the original report. Resolved reports are closed.
- Existing SQLite schools upgrade in one transaction. The update preserves user IDs, compatible sessions and foreign keys. An optional fifth bootstrap hash provisions an unassigned transporter on a new sample school.

## Server configuration

The default school has sample data and five starter accounts on a fresh local installation. An existing four-account school keeps its credentials and can add accounts through **Transporters**. The local server writes their one-time details into `.data/Classwell-logins.txt` and the password hashes into `.data/bootstrap.json`. Protect both files. Access is shared across devices connected to the same server. Credentials and existing school records survive restarts.

| Setting | Purpose |
| --- | --- |
| `DEMO_MODE` | Defaults to sample data. Set to `false` to start an empty school with one administrator. Both modes require authentication. |
| `CLASSWELL_BOOTSTRAP` | Sensitive JSON of initial password hashes, keyed by admin, teacher, student and parent. Needed for initial sample school setup on Vercel. Local startup generates these when absent. |
| `ADMIN_NAME` | Optional initial administrator name for an empty school. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Needed to initialize an empty school. Supply a six-character password via a sensitive server variable and remove it after provisioning. |
| `DB_PATH` | Local SQLite path. Defaults to `.data/demo.sqlite` for sample data and `.data/school.sqlite` for an empty school. |
| `PORT` | Local HTTP port, default 3000. |

Keep the database outside the static site. Use HTTPS behind a trusted reverse proxy that sets X-Forwarded-Proto. On Vercel the API uses a shared, private Blob snapshot with a separate storage key for each school mode. Use a dedicated store per deployment environment. Keep all credential material out of client build variables. Only public labels such as `VITE_SCHOOL_NAME` and `VITE_ACADEMIC_YEAR` belong in frontend configuration.

This is a sample application. The short password policy and snapshot storage are intended for limited testing with fictional data.

## Role extensions

The migrations run against the existing school and preserve existing account types. Custom staff use office accounts with a current grant list. Access is checked per request and responses are projected to the fields needed for those tools. Grant changes revoke existing sessions. Existing delegated roles keep school-wide access unless a branch is selected for an eligible staff account. Public applications and CMS pages use `POST /api/apply`, `POST /api/intake` and `GET /api/website`. The tracking endpoint requires a private application reference and contact number. Public submissions are rate limited and do not authorize login.

Audit entries record successful changes, identifiable failed credential checks, sign-ins and sign-outs. Logs include a UTC timestamp, actor, module, operation, relevant IDs and selected field names. They omit request bodies, credential values and GPS coordinates. The audit table rejects ordinary updates and deletes. This history lives inside the same database as the school. Protect database access, including the school-held Ed25519 teacher signing keys, as privileged access.

For live absence SMS, provision a separate live school and set server-only `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER` in international E.164 format for the sender. Redeploy, enable school alerts and obtain each parent's opt-in. The shared demo always simulates SMS. Only a new current-day absence creates an eligible event. On Vercel, provider calls occur after the attendance snapshot is committed. Use **Check delivery** for eligible Twilio submissions. Acceptance alone does not confirm delivery. Check the status before manual follow-up to avoid duplicate texts.

Browser passkeys require a secure origin and are bound to the site hostname. GPS sharing requires explicit location permission. Only the latest location is used and expired fixes are hidden. Jitsi and school-provided video hosting are external services. Before handling real student data, check the school's provider terms, identity checks, consent, data retention and account security.
