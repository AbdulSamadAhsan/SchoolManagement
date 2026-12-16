# School workflows and permissions

## Start here

Sign in as a full administrator. In **Administration → Roles & permissions → Add staff**, choose a preset or a saved role. The school now has 29 presets in addition to the five built-in account types. A preset creates a reusable permission set on first assignment. It does not create a login on its own. Existing roles keep their permissions, including any local changes. Use **Switch role** to change duties on a multi-role account. Permissions are checked for the selected role on each request.

### Issue a School Completion Certificate

Go to **People → Certificates → Issue certificate**. Select **School Completion Certificate** under **Template**, then choose the student, completion session, final class and completion date. Add a qualification if applicable. Check the statement and signatory before issuing. The school name and final details are saved with the certificate. Use **Print** to print or save a PDF. Active certificates are available to the recipient and linked family. Revoke an incorrect certificate and issue a replacement. Issuing a certificate does not change enrollment.

## New presets

| Preset | Where to work | What to do |
| --- | --- | --- |
| Security Guard | Gate & pickup, Lost & found | Record arrivals, verify pickup authorizations, confirm release and resolve property claims. Linked parents receive an in-app handoff record. |
| IT Support Technician | IT support | Triage tickets, assign devices from inventory, handle repairs and record returns. |
| Sports Coordinator | Sports teams | Manage teams, registration, fixtures, capacity and individual performance. |
| Laboratory Manager | Laboratories | Track equipment and review practical requests against availability and conflicting bookings. |
| Canteen Manager | Canteen | Set menu availability, manage food stock, fulfill wallet orders and process returns. |
| Department Head | Departments | Organize subjects and teaching teams, review progress, share notes and follow up on observations. |
| Facilities Manager | Facilities | Coordinate maintenance requests, contractors and inspections. Failed checks create urgent requests. |
| Special Education Coordinator | Learning plans | Create and share individual plans with goals, accommodations, services, review dates and progress updates. |
| Safeguarding Officer | Safeguarding | Record confidential referrals, assign an owner and reviewer and track actions and escalations. Access follows case responsibility. |
| Event Coordinator | Event planning | Schedule events, manage registration, track volunteers, check attendance and monitor event budgets. |

## Existing workspaces

- **Super Admin** can compare enabled schools in **School network**. Results use each school's active session and disclose totals only. Review the displayed session labels before comparing amounts. Schools can use different calendars or currencies.
- **Principal and branch leadership** can set performance targets and name a responsible person in **School overview**. The selected scope and academic session separate the targets. The vice principal can assign discipline follow-up.
- **Admissions officers** use **Enrollment planning** to handle waitlists and expiring offers. Full administrators and authorized branch managers also manage class capacity, roll numbers and scheduled promotions. Authorized staff can preview and apply bulk record updates in **Excel import & export**. An administrator can set an application fee for online admissions. Stripe must be configured for card collection.
- **Exam controller** can plan rooms, assign seats and select invigilators in **Exam seating**.
- **HR** can prorate a new contract payslip by calendar days. Teacher and support-staff transfers require a [configured gateway](INTEGRATIONS.md), a matching destination and explicit preparation, approval and transfer permissions. Existing roles with manual approval alone retain manual access.
- **Accountants** can import CSV statements and match one line per transaction. **Fee cashiers and accountants** can balance selected manual receipts and record a second person's handover signature. Use **Bank reconciliation** and **Cash handover**.
- **Inventory and purchasing** can submit physical counts for variance approval and compare supplier quotes before awarding an order. The approved stock or order uses the existing inventory and purchasing records.
- **Librarian** reviews student requests in **Book renewals**. A loan can be extended twice for 14 days each. Waiting borrowers take priority.
- **Reception, health, counseling, hostel, transport and security** use [Safety and care operations](SAFETY-OPERATIONS.md) for visitor approval, medication schedules, repeated appointments, outings, substitute drivers, inspections and handovers.
- **Auditors** can export the full filtered history, including further pages. **Alumni** can request university delivery for an issued transcript. The school dispatches the document separately, then records tracking and the outcome.
- **Teachers and students** have [classroom workflows](CLASSROOMS.md) for recurring assignments, individual extensions, private text drafts, multi-answer and short-answer quizzes. Teacher access continues to follow subject links.
- **Families** can register for activities and order meals. Parents can set daily wallet limits. The purchase date uses UTC. Event budgets stay within Event planning. Financial posting remains a separate action.
- **Online payments** supports combined family checkout, per-fee receipts, optional retries, wallet refunds, downloadable statements and Stripe reconciliation. See [Stripe operations](stripe-operations.md) for dispute handling, payout matching and webhook setup.

## Insights & planning

The school's server analyzes current attendance and published results. Indicators identify patterns for a human check-in. They do not diagnose an individual student or predict withdrawal with a validated probability. Student and parent suggestions use the lowest published scores in their own records. Teachers see students in their subject-linked classes and marks for those subjects.

Cash flow estimates use a damped trend over up to six completed months, including fee collections, ledger entries and paid salaries. Timetable proposals check existing classes, rooms and subject-linked teachers. Route suggestions use pinned stops with fixed endpoints and straight-line distances. Review actual traffic, safety and timing before making changes. Reports never apply changes automatically.

In **Insights & planning**, teachers can extract an excerpt from a text-based PDF, TXT or DOCX and draft questions or assignment feedback. Local coverage checks match exact concepts. They cannot judge reasoning. The Gemini option requires a configured key, quota, and explicit consent to send the reviewed excerpt and instructions. Remove names and sensitive information. Grades and questions still require teacher review and publication.

**Classwell AI** supports English, Urdu, Arabic, Spanish, French and Hindi. Choose a language for speech input and Gemini responses. Dictation depends on browser support, microphone permission and the browser's speech service. Speech becomes editable text before sending. Local prompts include common topic names and short commands such as حاضری لگائیں. Existing review and confirmation rules apply.

## Operations

The existing daily scheduler runs at 06:15 UTC on Vercel when configured. It covers scheduled promotions and escalation checks. Keep the school time zone in mind for date-only fields and check scheduled work after any outage. The payment and payroll integrations keep provider credentials on the server. Production financial services require their own approved configuration.

Run `npm run build`, then `npm test` and `npm run test:expansion` for the new browser exercises. Use disposable local data and a Chromium installation.
