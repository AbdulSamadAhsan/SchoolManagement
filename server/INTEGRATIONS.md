# Classwell features and service setup

Classwell includes five built-in roles. Use **Search school** to find each tool. Existing credentials, active sessions, class and subject links, fee ledgers and role boundaries continue to apply. Do not use real personal, financial or academic information on the shared sample school.

## Classwell AI and Gemini

Administrators, teachers, students and parents can use **Classwell AI** after signing in. Transporters use a separate local route assistant. Delegated staff with the assistant permission can ask for read-only summaries through **School only**. The server validates every request against the current role and school links. **School only** searches the available topics in English and works without an API key. It never contacts Google. Fee balances, attendance, grades, suggested check-ins and comparisons come from Classwell. Answers link back to the relevant school pages.

1. Create a dedicated key in Google AI Studio. Restrict its use to the Gemini API and set appropriate provider quotas. Review provider terms, data handling, age requirements and school permissions before enabling access for your school. Use fictional examples in the shared demo.
2. Set `GEMINI_API_KEY` in the environment of the Node server before starting it. For Vercel, set it as a sensitive production environment variable and redeploy. Keep it out of source files, browser settings and `VITE_` variables. If exposed, rotate it, replace the production value, redeploy and revoke the old key.
3. Sign in, open **Classwell AI** and try **Ask Gemini** with a generic question. Confirm that the reply includes **Gemini guidance**. Removing the variable and redeploying leaves **School only** available. This setting is independent of the existing Study assistant and Question bank.

When the user chooses **Ask Gemini**, Classwell first checks for common action requests locally. For other prompts, Google receives the typed question, role, available topic and action names and at most one previous topic label. The request excludes previous messages, selected IDs, balances, names from the roster, file contents and other school records. Users can still type personal details. The server checks some common contact and credential patterns, so never rely on automatic filtering. Google’s own data retention policies apply. The app keeps up to 12 turns in page memory and stores usage counters and the last request time. Confirmed changes use the ordinary school records and audit history. Chat text stays out of the school's audit trail.

Classwell reserves an allowance before contacting the provider. The limits are 12 requests per account and 60 per school per UTC day, with two seconds between requests for an account. Failed provider attempts count. Usage resets at midnight UTC. The Flash-Lite model has an 18-second request timeout. If Gemini times out, rejects a question or reaches a limit, the app can still display matching school records. Verify AI guidance independently. Gemini can suggest an allowed form. It has no access to school data, confirmation tokens or write endpoints.

### Confirming actions in Classwell AI

**School only** and the action buttons do not require a Gemini key. A recognized command opens a form using the current authenticated user's permissions. Classwell checks teacher subject links and class rosters, parent and child links, leave ownership and payment balances. The assistant cannot manage credentials, delete records, approve pickups, initiate a card charge or change permission grants.

The assistant endpoint accepts form, review and confirmation requests. Only the last step can write a school record. A review binds the session, normalized fields, target, previous values and proposed update to a signed one-time token valid for five minutes. The signing key belongs to the school database. Consumed proofs are kept until expiry and cleaned during subsequent confirmations. No transcript is stored. Current records are checked again on confirmation, then the original endpoint handles permission checks, validation, audit entries, receipts and notifications. On Vercel the used proof and the school record are saved in the same conditional snapshot write. If a response is interrupted, check the relevant school page before starting a new payment.

Fees support partial or full manual payments against an outstanding charge, including past academic sessions. Classwell records money already received. A student or linked parent can submit an existing bank transfer reference if school settings allow it. A pending transfer needs separate verification in Online payments. An explicit card payment request opens Online payments for review. The assistant cannot collect card details or confirm a card charge.

Run `node --test server/assistant*.test.mjs server/storage.test.mjs` for role restrictions, record calculations, provider handling and quota checks. After building, `npm run test:assistant` exercises the four AI roles with a simulated provider.

## Sign-in security

Users of all five roles and delegated staff can open **Sign-in security** from the account menu. Set up an authenticator by confirming the current password, scanning the QR code or entering the setup key and verifying a six-digit time-based code. Setup lasts ten minutes. This signs out other sessions. Each authenticator code works once, so wait for a fresh code before a new login. Use a personal test account to try this in a shared school.

**Recovery codes** issues eight single-use codes. Save them securely outside this app. Issuing replacements invalidates all previous codes. A code can replace the authenticator step or reset a forgotten password. Generate codes even without a second factor if recovery email is unavailable. Disabling two-step verification removes the codes. When an administrator changes another user's email or password, old recovery codes become invalid. That user's authenticator remains active.

Select **Forgot password?** on the login page, supply a recovery code and enter the new password twice using the current school policy. A successful reset revokes all sessions and keeps two-step verification enabled. If a user loses the authenticator and has no other sign-in method, the school must verify identity and arrange account recovery with its operator. Enabling two-step verification on a shared login can lock out other visitors.

A live school with a verified Resend sender can set server-only `RESEND_API_KEY` and `EMAIL_FROM` for email recovery. A code expires after 15 minutes. Requests are throttled per registered address and reset attempts are limited. The public response does not disclose whether an account exists. Email password recovery runs independently of optional notification preferences. Secure the database, which contains authenticator secrets. Before use with real records, revise the six-character password policy, establish an account recovery process and review retention, access and applicable privacy requirements.

## Mobile and offline use

**Mobile app** explains how to install the web app on iOS, Android and desktop. Installation depends on HTTPS and browser support. There is no separate app-store download. Sign-in and synchronization require connectivity. Teachers can prepare [encrypted attendance and exam drafts](TEACHER-DRAFTS.md) to edit offline. A service worker caches the static shell and app assets only. It does not cache API responses.

A student can open **Offline library**, choose a separate passphrase of at least eight characters and save selected study materials, including their attachments. Wait for the save confirmation before disconnecting. On the same device, reload the main school URL offline and unlock the library. One library is supported per browser profile. A random salt, PBKDF2-SHA256 with 600,000 iterations and AES-GCM protect the library in IndexedDB. Losing the passphrase requires deleting the device library and downloading the materials again. Browser storage limits, clearing site data or private browsing can also remove saved copies.

Saved materials remain on the device after sign-out. The app locks the library on leaving the page or after 15 minutes. While signed in and unlocked on the library page, reconnecting refreshes materials that have changed and removes ones no longer available. Use **Refresh saved lessons** to do this manually. Use **Remove copy** or **Delete device library** before sharing the device. Offline copies cannot be revoked remotely. Files exported outside the app are no longer encrypted by the library.

## Student project sharing

Open **Student life → Digital portfolio → Share portfolio**. Select up to 20 projects, optionally choose a public display name, set a lifetime of one, seven or thirty days and confirm the audience. A student may have ten active links. Copy the URL on creation. Only a digest of the random access token is kept on the server.

Anyone with the link can view the chosen titles, categories, dates, descriptions, HTTPS links and display name. Review these fields for private information before sharing. The public snapshot omits school IDs, submission files, grades and account details. It remains unchanged if its source projects are edited or deleted. Revoke a link in **Share portfolio**. A withdrawal ends access, and expired links stop working immediately. Recipients may have made their own copies.

## Scheduled tasks and service limits

The Vercel configuration schedules `GET /api/daily` at 06:15 UTC every day. Set a fresh, high-entropy `CRON_SECRET` as a sensitive production variable before deploying. Vercel supplies the bearer token. Self-hosted schedulers must send the same Authorization header over HTTPS. Calls without the exact configured secret are rejected. Check the job response and logs for failed groups. Scheduled jobs process eligible fee payments and refunds, due authorized payroll transfers, notifications and reminders. They also clear expired challenges and portfolio snapshots. Bus events follow trip updates and do not wait for the daily job.

The shared school retains its private Blob-backed SQLite snapshot and conditional writes. A school deploying at higher volume should use a transactional data store, monitored job queues and an operational recovery plan. A remote transaction may finish even if a local save fails. Verify provider results and stored request keys before retrying. Conditional write conflicts require reloading. No live API keys, card details, recipient aliases, credential sheets or signing secrets belong in the source tree.

## Role workflows and optional providers

### Application tracking and supporting documents

Applicants can choose **Track application** on `#website` or `#apply`, even when new applications are paused. Keep the random `WEB-` reference private. Tracking requires that reference and the current contact number including the country code if originally supplied. It shows application and decision dates, status and document review states. The school keeps personal details, filenames, download links and staff notes private.

Applicants can attach one optional document when applying and add more while the application is pending. Each application can have one proof of age, one school report and one other document, each up to 3 MiB in PDF, PNG or JPEG format. In **Admissions → Review**, a full administrator can download a file, mark it verified, request a replacement or permanently remove it. Applicants can replace a file only after a replacement request. Verify or remove submitted files before enrollment. Applications without documents keep the existing enrollment flow.

Attachments use private Vercel Blob storage or local SQLite. File extensions, sizes and file signatures are validated. Treat uploads as untrusted and scan downloaded files before opening them. Use fictional documents in the demo.

### Multiple staff roles and Classwell AI

A full administrator can open **Roles & permissions → Add staff** or edit a staff account. **Role** sets the default at sign-in. **Additional roles** accepts compatible saved roles and presets. One branch selection covers all roles. Super Admin and alumni access each require a separate account. The five built-in account types keep their original sign-ins.

Use **Account menu → Switch role**. Each session selects exactly one assignment. The API verifies the prior role, rechecks the selected role and branch, then returns a fresh dashboard. Tabs sharing a session reload after a switch. Other devices retain their own roles. Editing assignments or an assigned role revokes affected sessions. The switch event records the original acting role and target role ID. Later audited actions use the selected role.

The **Ask Classwell AI for read-only summaries** permission is enabled in new general staff presets. Existing saved roles keep their original grants until a full administrator explicitly enables this permission. Select at least one additional tool. Summary counts and totals come from the same filtered records as the active role’s pages. An assigned cashier can ask about outstanding fees, while a librarian can ask about overdue loans. Staff prompts stay local. Gemini, action forms, reviews and confirmations are unavailable in this mode.

Run `node --test server/control.test.mjs server/storage.test.mjs` for role assignment, session isolation and access checks. After building, run `node tests/staff-roles.mjs` for the browser flow.

### Branch access for delegated administrators

Assign classes and teachers in **Branches**. **Staff access** opens **Roles & permissions**. Pick a branch-compatible preset or combine branch permissions for school summaries, reports, attendance, timetables, exams, fees, admissions, recruitment, employee records, payroll, inventory, purchasing, the finance ledger and expense approvals. Select that role and a branch on the staff account. Existing accounts keep all-branch access unless changed. Directory access and grading configuration require all-branch access. See [staff and branch operations](staff-operations.md) for record ownership, support payroll and invoice settlement.

The server checks each request against current branch assignments. Students follow their class. The student's fee ledger and teacher's attendance history move with their current assignment. Class attendance and exam marks require both the class and the student to be in scope. A full administrator can update an exam that includes students who have left the branch. Reassign any linked staff accounts before deleting a branch.

Run `node server/intake.test.mjs` for server coverage and `node tests/intake.mjs` after building for the disposable browser test.

### Financial budgets, payroll transfers and the student wallet

Full administrators can open **Finance → Financial budgets** to set category targets for each academic session and export the filtered forecast to CSV. Expense and income categories have separate budgets. Actuals include posted transactions, fee receipts under Student fees and paid payslips under Salaries. Pending expense requests and unpaid payslips count only toward the forecast. Voided payments and entries drop out of actuals. Removing a budget leaves the source records intact.

In **Student wallet**, an administrator records funds already received or returned by the office with a unique reference per student. These records track prepaid credit across sessions. Students can spend their own available credit on a partial or full fee balance. The school records income once, at payment. Pending online transactions and reserved installment balances block settlement. Each payment produces a regular receipt in the corresponding session. Voiding that receipt credits the wallet in the same transaction and preserves its transaction history. Wallet credit represents school-held funds. An office return records funds already returned outside Classwell.

A student or linked parent can also choose **Add funds by card**. Each payer may have one open checkout per student. Only that payer can see its link. A signed event, browser return, administrator check or scheduled reconciliation verifies the Stripe session, currency, amount and return token before creating a single wallet entry. A closed unpaid checkout creates no credit. School staff must not add a separate manual deposit for an online payment.

In **Staff → Payroll transfers**, select up to 50 unpaid payslips from one session, review each employee and net amount, then confirm a date in UTC. Recording this authorization reserves the payslips against further edits and manual payments. HR managers with payroll preparation, salary confirmation and salary transfer permissions can also schedule and process transfers through **Payroll → Payroll transfers**. Each manual run processes up to 50 authorized transfers in the current branch scope. The authenticated daily job processes up to 50 school-wide. Live schedules can be cancelled before the UTC due date. A confirmed payment preserves the original payroll snapshots and posts to the ledger. A definitive rejection releases the slip. Simulated payments always run locally without contacting a payout service. Existing roles must explicitly receive the salary transfer permission before they can schedule or process transfers.

Live payroll transfers default to disabled and require a server-side HTTPS gateway plus a school currency in online payment settings. Only enable these settings after verifying provider access, payout destinations and durable idempotency.

- Set `PAYROLL_TRANSFERS_ENABLED=true`, `PAYROLL_TRANSFER_URL` (HTTPS, no query string or embedded credentials) and a private `PAYROLL_TRANSFER_SECRET` of at least 32 characters.
- Set `PAYROLL_TRANSFER_DESTINATIONS` to a server-only JSON map such as `{"TCH-001":"teacher_recipient_alias","APL-001":"support_recipient_alias"}`. Use each teacher ID or hired support applicant ID shown beside the payslip. Values must be 4–120 letters, numbers, underscores or hyphens. Use opaque, pre-verified recipient aliases. Keep bank details at the provider.
- Configure the authenticated daily job for automatic processing. The gateway receives a JSON POST with `requestKey`, `recipient`, `currency` and integer `amountMinor` in hundredths. `Idempotency-Key` equals the request key. Verify `X-Payroll-Signature` against the lowercase hex HMAC-SHA256 of `X-Payroll-Time`, a literal dot and the exact request body using the shared secret. Verify the timestamp (Unix milliseconds) is fresh.
- The gateway must permanently deduplicate by request key, reject different payloads for that key and return the original final result on retries. Return 2xx JSON echoing all four fields with `status` set to `paid` after settlement or `rejected` after a final refusal, plus a unique `reference` of 1–90 letters, digits, dots, underscores or hyphens. A pending result, timeout, mismatch or destination change leaves the transfer in **Review**, keeping the slip locked. Retries use the stored key. Reconcile with the gateway first and restore the original recipient configuration if it has changed. Keep endpoint and currency stable until the queue clears.

Run `node --test server/treasury.test.mjs` for ledger and mock-gateway checks. After building, run `node tests/treasury.mjs` for disposable browser checks.

### Reconciliation, recurring fees and refunds

Enable **Monthly installment plans** in **Finance → Online payments → Payment settings**. Live plans require Stripe Checkout and a daily scheduler secured with `CRON_SECRET`. The shared school supports sandbox cards or local simulation when Stripe is unavailable. Automatic card use always requires a parent's explicit approval of the payment schedule and completion of Stripe setup.

A parent can choose **Online payments → New installment plan** for one outstanding fee of a linked, enrolled child. Review the total, first payment date and 2–12 monthly amounts before accepting the schedule. Complete card setup with Stripe for card plans. The school stores provider identifiers and the agreed terms. Stripe handles card details. Payments fall on the same UTC day each month, clamped to the end of shorter months. The final payment includes any rounding remainder. Cancel before the next due date to stop future collections. Payments already posted keep their receipts. A card requiring further authentication pauses the plan. Cancel and authorize a new plan to continue.

**Reconcile now** and the daily job check card payments, process queued refunds and collect due installments across all sessions. Each run handles up to 15 items. Check **Recent activity** for any waiting items or exceptions. Bank and mobile transfers still require staff verification. For prompt updates, register `POST /api/stripehook` with Stripe and set the server-only `STRIPE_WEBHOOK_SECRET` to the endpoint signing secret for the same mode. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated` and `refund.failed`. The endpoint authenticates the original request bytes, rejects stale signatures and checks the transaction with Stripe before changing the ledger.

For a full or partial refund of an approved online payment, cancel any open plan for its fee and choose **Refund**. Enter the amount to return and a reason that the payer can see. For transfers, first return that amount through the bank or wallet and record its unique refund reference. For Stripe, confirm the amount and reason to queue a refund to the original card. Use **Check refund** to refresh a pending refund. Each partial refund has a separate provider key so a retry can recover the same transaction.

Confirmation restores the refunded amount to the outstanding fee balance and voids the previous receipt. A partial refund issues a replacement receipt for the remaining payment under the original payment date and session. Expand **Partially refunded** to see amounts, reasons and receipt history. You can refund the remaining amount in one or more operations. Stripe fee receipts require a confirmed refund before reversal. Manual receipt corrections never send money.

### Notification center and bus alerts

Admin, teacher, student and parent accounts have a private **Notification center**. Preferences control in-app reminders, email and browser push by topic. Email and push require individual opt-in. The demo school records preview receipts locally and never contacts delivery providers, even with provider credentials present. Direct messages, classroom updates and absence SMS keep their existing controls.

- **Preferences** has an account-wide switch for each delivery method and individual choices under each topic. Enable both to receive an email or push. New meeting changes, results, personal study tasks and backup SOS topics initially have external delivery off. Recheck these choices after a credential change.
- **Meeting changes** covers requests, bookings, decisions, cancellations and rescheduling. The other participant receives the update. For a confirmed appointment select **Reschedule**. The current time stays booked and the alternative remains available until acceptance. Classwell checks schedule conflicts again when the other person accepts. If either time passes first, the proposed change expires.
- **Exam and quiz results** covers published exam marks, corrections and released quizzes for participating students and linked parents. Draft marks stay private. Follow the inbox link to the protected result.
- Students can turn on **Personal study tasks** and choose the task date alone or 1, 3 or 7 days in advance plus the task date. Daily checks use UTC. Changes made on a reminder day also trigger a check. Completed or deleted tasks drop out.
- Students, parents and teachers can choose assignment reminders on the due date or 1, 3 or 7 days ahead plus the due date. Only outstanding work in the active session qualifies. Teachers see outstanding counts for their own work. Notices follow publication date and audience. Fee reminders use the school’s existing reminder policy and unsettled balances.
- Parents can preview and subscribe to summaries for each linked child. Each report covers the last completed Monday–Sunday week or calendar month in UTC. It summarizes attendance, submissions and the percentage of total possible marks earned on graded exams. Late attendance counts as present and excused days are excluded. The first check includes the latest completed period.
- In **Bus tracking**, an administrator can set a stop’s coordinates and arrival radius (50–1,000 m). A current GPS reading inside the zone with accuracy at least as precise as the radius creates one arrival per stop and trip. Administrators and the route’s assigned transporter can confirm arrival during a live trip and must explicitly confirm each student’s pickup or drop-off. Only parents linked to the corresponding rider receive updates. Pickup alerts do not confer pickup authorization.
- **Run scheduled checks** in the admin center performs an immediate check. The authenticated daily job uses the same rules. Assignment and notice changes also run checks. Stop alerts run on active trip updates.

For live delivery, configure a trusted HTTPS origin in `SCHOOL_URL` or use `VERCEL_PROJECT_PRODUCTION_URL`. Set `RESEND_API_KEY` and a verified `EMAIL_FROM` for email. For Web Push, generate one VAPID keypair outside the repository and configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` contact). Keep keys server-side. Only the public VAPID key is shared with browsers. Configure `CRON_SECRET` for scheduled checks. After testing consent, pricing and verified contact information, an administrator can enable or pause configured channels in **School delivery**.

Browser push uses the latest connected browser per account. It requires notification permission, a service worker and a supported push service. Disable push before sharing a device. Changing credentials clears preferences and disconnects the subscription. External messages show the type of update and link to the authenticated inbox. Student names, marks, stop details and private message content stay inside the portal.

An accepted provider request does not guarantee receipt. A pending request is eligible for a later check, with priority for bus updates and up to 32 external requests per pass. Use further scheduled checks or the admin action to drain large queues. Arrival requests expire after two minutes and pickup or drop-off requests after an hour. Other requests expire after one day. Submitting or unknown results require provider review before any manual resend. The inbox displays the latest 100 accessible entries. Scheduled checks remove entries older than 120 days and trip event markers older than 14 days.

### Transport SOS escalation

A full administrator can open **Fleet & trips → SOS escalation**, choose a backup account and set a delay from 1 to 15 minutes. An unacknowledged SOS escalates once on the next check after this delay. Teachers get a call-the-office notification in the portal without rider or location details and can acknowledge after contacting the office. Fleet coordinators receive the alert in Fleet while their default role grants fleet access. Teachers and full administrators can also opt in to email or push in **Notification center**. The office can check delivery statuses, acknowledge and resolve an SOS. The transporter sees status and timestamps for assigned routes. Resolution notes stay in the office.

The portal checks while the reporting driver or fleet staff have the alert open, on GPS updates and during scheduled checks. Browser timers and network service can be interrupted. For unattended checks, use a scheduler to call `GET /api/daily?task=sos` every minute with the same bearer token as the daily job. For another school, append `&school=CODE` and use that school’s separate scheduling token. This task only handles SOS for the selected school. The built-in once-daily schedule alone cannot ensure fast escalation. Test the entire workflow with the school before use. SOS does not call emergency services. For immediate help, make a direct call.

### Study help, question drafts and career counseling

- **Student → Study assistant** offers an explanation, practice question and a worked answer to reveal. Academic goals on the same page have a target, unit, deadline, optional action plan and editable progress. Only the student can read or change those goals.
- **Teacher → Question bank → Generate questions** creates up to four drafts for an assigned subject. Teachers review and can edit each draft before saving it in the existing private bank. Generating drafts alone does not add questions or change papers.
- **Student → Career guidance** shows possible roles, useful subjects and a project for each interest. Students can ask a question privately or withdraw an unanswered request. The selected teacher replies under **Career guidance**. Teachers need an active login and an assigned subject linked to the student's current class. Losing the link removes the teacher's access. The student retains the exchange.

The default local guide uses built-in lessons, arithmetic and recall exercises drawn from the user's notes. For unfamiliar subjects, enter a short passage with complete sentences. This mode does not use generative AI or send material to a provider. The sample school always uses it.

Optional online AI requires a live school, server-side `CLASSWELL_AI=openai` and a secret `OPENAI_API_KEY`. Enable it only after confirming approval for school and student use, data handling and provider costs. Users must select OpenAI and consent for each request. The server sends the prompt, optional notes and relevant generation settings to OpenAI's Chat Completions API with `gpt-4o-mini` and `store: false`. It does not attach school records, account information or earlier prompts. Contact-detail checks are incomplete, so exclude names, private details and student work. Provider retention policies still apply. A counter limits online requests to 20 per account per UTC day. A failed provider request can count toward the limit. Verify answers and model solutions before use. With online AI unavailable, select **Local guide**.

Run `node --test server/mentor.test.mjs` for role, visibility, provider and validation checks. Run `node tests/mentor.mjs` after building for the browser workflows. Provider calls are mocked in tests.

### Teacher assessment tools and private lectures

- In **Homework**, teachers can create reusable **Grading rubrics** with 2–12 criteria totaling 100 whole points. Pick a rubric while grading a submission to calculate the total. The student and linked parents see each criterion with its earned and available points. Each grade retains a copy of the criteria even after the template changes. Reopening the submission removes its assessment.
- In **Online quizzes**, choose **Shuffle automatically for each student** before publishing. The order stays stable on reload and during released answer review. Teachers see the original order and can keep **As written** for any quiz.
- In **View submissions → Check for plagiarism**, **Include files** reads text from TXT, CSV, DOCX, PPTX, XLSX and searchable PDFs in the teacher's browser. The check reads up to 40 PDF pages, 40,000 characters per file and one million attachment characters per batch. Images, scans, protected files, oversized Office documents and unreadable text need manual review. Similarity uses distinct shared four-word phrases, excluding instructions. Review matches in context before drawing conclusions.
- **Check internet sources** compares a selected submission with English Wikipedia introductions. For broader search results, configure the server-only `BRAVE_SEARCH_API_KEY` in live mode. Teachers review and authorize an 8–180 character search phrase before each query. Only the approved phrase is sent to the search service. Attachment processing and matching run in the teacher’s browser. Excerpts are limited to the returned sources and do not represent the entire web.
- Teachers can add a recording from **Online classes** or attach one when scheduling or editing a lesson. Use an HTTPS link, upload an MP4 or WebM, or record from a camera or screen and microphone. Browser capture needs HTTPS or localhost, device permission and consent to record. Preview the clip before publishing.
- Private videos are limited to 128 MiB each and transferred in 2 MiB parts. The local server uses SQLite. Vercel uses private attachments. Only the publishing teacher and enrolled students with current session and subject access can load the clip. **Recordings → Watch** loads the full clip before playback or download. Saving a replacement or deleting the lesson retires its private recording. Teachers can discard interrupted uploads from the recording form. Each teacher may have four unfinished uploads.
- Verification uses `node server/studio.test.mjs` and, after building, `node tests/studio.mjs`. The browser test uses simulated camera and microphone input plus intercepted public search responses.

## Attendance terminals

Full administrators register a gateway under **Security policy → Connect terminal**. Copy the generated key to the trusted gateway once. The server stores its digest. Revoke compromised keys immediately. Each device should have its own credential.

After verifying an enrolled student or teacher locally, send an HTTPS `POST /api/terminal` with `Authorization: Bearer <device-key>` and `Content-Type: application/json`. For an independent school include `X-Classwell-School` with the code from its school link. The terminal needs a synchronized clock. Use a unique event ID per scan.

```js
const body = JSON.stringify({ event: crypto.randomUUID(), subject: schoolId, timestamp: Date.now() })
```

The gateway sends just these three fields. Keep fingerprints, templates and images on the device. Timestamps are UTC milliseconds within two minutes of the server. Replaying an event for the same person is idempotent. Check-ins respect the active academic session and never replace a prior attendance mark. The HTTPS contract is vendor-neutral. Configure the reader or its middleware separately.

## Independent schools

The school code selects an independent SQLite snapshot with a separate session cookie. Only the primary school provisions sites. Each change must match the saved site revision and the primary private Blob version. Each site has separate users, classes, finance records and files. This design shares the deployment’s storage and write capacity. Before scaling to large schools, migrate to managed transactional databases with separate per-school quotas and monitoring.

The main school keeps its existing environment settings. Each additional school starts without access to those keys. In **School network**, expand **Independent services** to check which settings are present. This screen never reveals provider credentials. Each school controls payment, delivery and opt-in settings inside its own portal.

For additional schools, configure a sensitive server variable named `CLASSWELL_SCHOOL_SERVICES`. Supply a JSON object keyed by exact school code. Each entry uses the same string values as the primary environment. For example, the following enables daily scheduling for one school without enabling real external services.

```json
{"north":{"RUN_DAILY":"true"}}
```

Use dedicated accounts and secrets. The server ignores missing, malformed or duplicate credential settings for secondary schools. Store secret values only in the hosting environment. Redeploy after editing them. The public origin uses the deployment-wide trusted HTTPS URL. Provider return links include the school code.

| Service | Fields in this school's entry |
| --- | --- |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Register the webhook at `/api/stripehook?school=north`, replacing the school code. Each endpoint verifies its own signature. |
| Notifications | `RESEND_API_KEY`, `EMAIL_FROM`, `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`. The email settings also control recovery. A browser may need a fresh push subscription when changing schools. |
| Absence SMS | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`. |
| Payroll | `PAYROLL_TRANSFERS_ENABLED`, `PAYROLL_TRANSFER_URL`, `PAYROLL_TRANSFER_SECRET`, `PAYROLL_TRANSFER_DESTINATIONS`. The destination map is a JSON-encoded string. Verify aliases separately for each school. |
| Optional guidance | A dedicated `GEMINI_API_KEY` for the four supported primary account types. Delegated assistants use local summaries. |
| Road traffic | `TRAFFIC_ENABLED`, `GOOGLE_ROUTES_API_KEY`. See below. |

With the primary `CRON_SECRET` configured, `RUN_DAILY` set to the string `true` includes this school in the deployment's daily run. For a separate schedule, set a unique `CRON_SECRET` in the school entry and configure a trusted scheduler to send an authenticated GET to `/api/daily?school=north` with that school's bearer token. Choose one daily schedule per school. Paused schools are skipped. The per-school payment, notification and SMS logs stay with the relevant school. Delivery receipts are recorded after the snapshot containing the claim commits on Vercel. Demo restrictions still apply.

## Traffic estimates

The existing straight-line and timetable estimates work without a provider. For authorized live use, enable the Google Maps Routes API, configure billing and API restrictions, set a server-only `GOOGLE_ROUTES_API_KEY` and set `TRAFFIC_ENABLED=true`. Each school needs its own configuration. Review location sharing and consent before enabling. The shared demo does not send coordinates.

Pin each stop in **Bus tracking** and start a pickup or drop-off trip. Valid live GPS updates request traffic-aware driving durations for the displayed stop order, with at most 26 remaining stops. The provider receives GPS and stop coordinates without student or staff identifiers. Each trip attempts at most one refresh per minute. A change of stops, an expired estimate, a failed provider check or missing coordinates can cause a fallback to estimated or scheduled times. The portal identifies the source. The cache stores durations and a digest of the stop order until the trip is removed. This estimate cannot guarantee an arrival time.
