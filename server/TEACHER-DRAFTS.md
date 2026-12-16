# Attendance and offline teacher drafts

## Choose a register

- **Daily register** remains the shared record for a class and date. It supplies daily totals, report cards and absence alerts. Bulk attendance in Classwell AI skips existing marks and students with approved leave. Review skipped entries and choose an individual student for corrections.
- **Periods** shows lessons scheduled on that weekday in the selected class and session. Choose a date and a subject with a time, mark the students and select **Save attendance**. Teachers can open lessons for their assigned subjects. Administrators with attendance access can manage lessons in their scope. The daily register is independent, so an absence from one lesson does not count as an absent day.
- **History → Period history** shows lesson totals by subject. Open a lesson to correct its register. Rescheduling or removing a timetable slot preserves its earlier entries as history. Students and linked parents can expand **Period attendance** in the student's attendance history.

## Prepare for a connection outage

Use only a trusted private device. The installed web app or a supported browser needs HTTPS, a working service worker and browser storage. Start online with the correct school selected. Load the app fully before disconnecting. On the shared demo, use fictional information only.

1. As a teacher, open **Student attendance** for a date and class, optionally selecting a period. Alternatively, open a marks form for one exam under **Exam marks** or **Exam review**.
2. Choose **Keep offline**. Create a separate passphrase of at least 10 characters on first use. Select **Save encrypted copy**. This saves the visible register's roster, including students outside the search filter, or the selected exam sheet. Current edits move to the device copy. Repeat for other dates, periods or exams before going offline.
3. Expand **Teacher offline drafts → Open drafts**. If the app has been closed, reopen the same school address on the same browser while offline. Unlock the drafts with the passphrase, select the saved sheet, make changes and choose **Save on device**. Save before leaving the editor or locking it. Drafts lock after 15 minutes of inactivity in the editor.
4. Reconnect and sign in to the original teacher account. Open **Student attendance** or **Exam marks**, unlock the saved sheet and choose **Review sync**. Compare each change with the current school record. A newly approved leave request, a transfer or a different school value requires a decision. Ineligible records can only keep the school value.
5. Choose **Confirm sync** to apply the selected changes. The server checks access, roster, session and previous values again. A changed session, rescheduled lesson, changed exam or locked review may require manual reconciliation. Review again after a conflict. Exam approvals still apply. A successful sync removes the device copy. If a connection fails during sync, check the online record before retrying.

## Storage and privacy

Each school uses one teacher vault per browser profile. IndexedDB holds AES-GCM ciphertext and a random salt, nonce and version. The encryption key is derived with PBKDF2-SHA256 and 600,000 iterations. The passphrase is never sent to the school. Copies remain after sign-out. Offline decryption depends on the passphrase and cannot be revoked remotely. Use **Delete copy** to discard a sheet and **Remove empty vault** before reusing a device. Losing the passphrase or clearing browser data can permanently lose unsynced work.

## Verification

Run `node --test server/assistant-register.test.mjs server/teaching.test.mjs`. After a web build, run `npm run test:teaching` to exercise encrypted offline reload, incorrect passphrases, a conflicting edit, daily totals, period history, marks and access revocation on a disposable school.
