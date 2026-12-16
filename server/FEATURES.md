# Classwell update guide

Use the page search in the portal to find each tool. The available controls depend on the account’s active role, branch and school. Use fictional data in the shared demo.

## Admin, HR and finance

| Feature | Where to use it |
| --- | --- |
| Support staff attendance and payroll | Mark a support applicant **Hired** in Recruitment. Use **Teacher attendance → Support staff** and **Payroll → Support staff**. Record an external payment with **Mark paid**. Authorized staff can schedule transfers for teaching and support staff through the [configured payroll gateway](INTEGRATIONS.md#financial-budgets-payroll-transfers-and-the-student-wallet). |
| Branch permissions | Choose a branch when assigning a compatible HR, accounting, inventory or purchasing role. All the account’s roles must support the selected branch. Unassigned historical office records remain school-wide. |
| Multiple staff roles | Under **Roles & permissions**, edit a staff account and expand **Additional roles**. Use **Account menu → Switch role**. One staff role is active per session. Super Admin, alumni and the five original sign-in types stay separate. |
| Independent school services | Open **School network → Independent services** to review provider settings. Each school has its own private credentials, provider controls and scheduling options. |
| Link invoices and expenses | In **Purchasing**, receive the goods and record the invoice. **Record payment** can submit all or part for approval, post an expense if permitted, or record an external reference. |
| Partial refunds | Find an approved payment in **Online payments → Refund** and enter the amount. After confirmation, the previous receipt is voided and a partial refund creates a replacement for the net amount. Transfer refunds require a bank or wallet reference. |

[Staff, branches and invoices](staff-operations.md) · [Provider setup](INTEGRATIONS.md#independent-schools) · [Refunds and installments](INTEGRATIONS.md#reconciliation-recurring-fees-and-refunds)

## Teachers

| Feature | Where to use it |
| --- | --- |
| Subject and period attendance | Open **Student attendance → Periods**, select a timetable slot and mark that lesson. The daily register and daily absence alerts remain separate. |
| Offline attendance and marks | Use **Keep offline** on a register or exam sheet before disconnecting. Keep the device private and protect the local copy with a passphrase. Reconnect, review conflicts and confirm the sync. |
| Multiple files | In **Homework & assignments**, attach up to five files totaling 3 MiB. The same limit applies to student answers. Earlier versions preserve submitted files. |
| Protected AI attendance | Bulk commands in **Classwell AI** skip approved leave and previously recorded attendance. Review skipped students, correct individual records if necessary and confirm the changes. |

[How offline drafts work](TEACHER-DRAFTS.md)

## Students

| Feature | Where to use it |
| --- | --- |
| Quiz autosave | In **Online quizzes**, wait for the saved status. Reopen a saved attempt while the quiz is open. If the connection drops, keep the page open for retries. |
| Exam evidence | Open **Exam review** to add an optional private file up to 3 MiB to a recheck or appeal. |
| Study reminders | Choose **Notification center → Preferences → Personal study tasks** and select a lead time. Manage tasks in the study planner. |

## Families

| Feature | Where to use it |
| --- | --- |
| Confirmed meeting changes | In **Parent meetings**, propose a replacement time. The original booking remains in place until the other party agrees and scheduling checks pass. |
| Per-topic alerts | Under **Notification center → Preferences**, enable email or push at the account level and choose each topic, including results and meetings. |
| Partial card checkout | Choose **Pay with Stripe** on a fee or enter a payment amount under **Online payments**. Stripe confirms the amount before the school issues a receipt. |
| Wallet credit by card | In **Online payments → Wallet deposits**, students and parents can add prepaid credit for a student using Stripe. |

## Transport

| Feature | Where to use it |
| --- | --- |
| Traffic-aware arrivals | In **Bus tracking**, pin each stop and start a trip. With the provider enabled, the trip view shows traffic-based ETAs. Otherwise it labels the straight-line estimate or shows scheduled times. |
| SOS escalation | In **Fleet & trips → SOS escalation**, choose a backup and a delay. The next check after the delay escalates an unanswered alert. A frequent scheduler is needed for timely checks when no one has the app open. Call emergency services directly when needed. |

[Traffic estimates](INTEGRATIONS.md#traffic-estimates) · [SOS checks](INTEGRATIONS.md#transport-sos-escalation)

## Alumni and other staff

| Feature | Where to use it |
| --- | --- |
| Verified transcripts | Request a transcript in **Alumni portal**. After an administrator reviews and issues it, open the document to print or download. The verification link checks issuance. Choose the original JSON file on that page to verify its contents locally. |
| Staff AI access | In **Roles & permissions**, grant **Ask Classwell AI** to an eligible role. The assistant offers local, read-only summaries within the active role and branch. It cannot change records for delegated staff. |
