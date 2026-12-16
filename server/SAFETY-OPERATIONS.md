# Safety and care operations

The active office role and current school determine which tools and records are available. The four workspaces use the existing school database and the authenticated `POST /api/extensions` endpoint. No external messaging service is required.

## Gate & pickup

1. A parent adds a pickup contact in **Contacts & pickup**. A school administrator verifies the request.
2. A Security Guard records student entry, then selects the student’s verified contact and confirms the identity check at release. The server checks the approval, expiry, parent link, contact revision and open entry again before recording the handoff.
3. Every currently linked parent receives an in-app confirmation with the child, pickup contact and timestamp. Parents can mark confirmations as read. Removing the parent link removes access to those receipts. A pickup alert from bus tracking does not authorize school-gate collection.
4. The guard can log and resolve security incidents. Parents see only their pickup confirmations.

## Safeguarding

The reporting officer selects a case owner, a different escalation reviewer and a deadline. Eligible accounts are full administrators and active staff with safeguarding access. The author and case owner see the referral immediately. The reviewer gains access on manual escalation or once an open referral reaches its deadline. The daily task records elapsed escalations. Access also changes immediately on the next read, independent of the daily task.

The case retains its action log and closure details. General audit history omits the student identifier on safeguarding actions.

## Care & follow-up

| Workspace | Who uses it | Operation |
| --- | --- | --- |
| Medication | School nurse | Schedule one daily time for up to 90 days within an approved permission. Create another schedule for additional daily times. A due reminder moves to missed-dose follow-up after 15 minutes without a record. This interval is for record review. Administration requires current consent and a live parent link. |
| Counseling | School counselor | Book weekly or fortnightly sessions lasting 15–120 minutes. A conflict affecting the student or counselor rejects the entire series. Manage individual appointments and notes in **Health & wellbeing**. |
| Discipline | Vice principal | Assign an open incident to an authorized owner and set a review date. Past dates are flagged until reassigned or resolved. |
| Outings | Hostel warden | Issue a pass at departure and enter the expected return. While a pass is open, the bed stays assigned. Record the return to close the pass and clear a late alert. |
| Visitors | Receptionist and host | Select a teacher or full administrator with a login as host. Only that host can approve or decline. A receptionist can convert an approved booking into a single visit on its scheduled UTC date. Use **Visitors** for check-out. |

The browser displays local appointment and return times. Daily permissions, date-only deadlines and trip legs use UTC dates. In-app alerts refresh with school state.

## Shifts & inspections

The Transport coordinator can schedule an enabled transporter for a pickup or drop-off shift lasting up to 24 hours. A temporary assignment replaces regular route access during the scheduled interval. The regular assignment resumes automatically when the shift ends or is cancelled. The driver accepts the handover and completes the checklist before departure.

For regular routes, select **Require checks** or save the first inspection to enable mandatory checks. A pass applies to the current vehicle, route, driver, shift, UTC day and leg. A failure blocks departure for the vehicle across routes. A fleet manager records repairs and verification for each open defect. A fresh passing inspection is then required before starting a trip or confirming a ride.

Run `node server/safetyplus.test.mjs` for permission and workflow coverage. After building the client, run `node tests/safetyplus.mjs` for desktop and mobile browser checks.
