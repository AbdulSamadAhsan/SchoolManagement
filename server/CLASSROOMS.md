# Classroom tools and learning support

## Homework and assignments

Use **Add homework** and choose **Repeat homework** to schedule 2–52 daily, weekly or fortnightly posts. All deadlines must fit the active session. Classwell publishes the first post immediately. Later posts become available at midnight UTC on the day after the previous scheduled deadline. The server checks publication dates on every request, including downloads. No background job is required.

Each post has its own instructions, attachments, submissions and grade history. Add shared written instructions when scheduling and attach files to individual posts afterward. Editing a deadline changes only that occurrence. **Cancel future posts** removes all unpublished occurrences and their attachments. Published work stays in place.

From the actions menu on a homework task or assignment, choose **Individual deadlines**. Pick an enrolled student and set a later date within the active session. The student and their linked parents see the effective deadline. Reminders and late status use that date. Choose **Restore class deadline** to remove an extension. Moving the class deadline to or beyond an extension also removes that extension.

Student answer text saves automatically while connected. Wait for **Draft saved** or use **Save draft and exit**. Drafts are private to the student. File selections must be made again after leaving the form. Submitting successfully clears the private draft, while replacing submitted work preserves the previous version. During an outage keep the page open for automatic retries. A stale tab cannot overwrite a newer draft.

## Quiz scoring

In **Online quizzes**, choose a question type for each item.

- **Single choice** awards points for one correct selection.
- **Multiple selection** requires at least two correct choices in the key. The student must select every correct choice and no others for full points. There is no partial credit.
- **Short answer** accepts up to 300 characters. Matching ignores capitalization and extra spaces. Spelling and punctuation count.

Scoring runs on the server. Draft recovery, shuffling and retakes apply across all question types. Students see answers and scores after release. Linked parents see the best score only.

## Departments

Assign the **Department Head** permission preset to an office account. An administrator can create a department and assign its head. A head may create and manage their own departments. Choose subjects and teachers who currently teach at least one of them. Removing a teacher's last matching subject link removes access to the department.

The **Teachers** tab summarizes current-session coursework, published quizzes and syllabus completion. **Add review** records observations, next steps and a follow-up date. The reviewed teacher can respond. A head or administrator can close the review with an outcome. Other teachers cannot read it. **Team notes** are visible to all current members and should contain only team-wide information. Archiving retains records and hides the department from teachers.

## Individual learning plans

Assign the **Special Education Coordinator** preset to an office account. Administrators and coordinators can manage school-wide plans. In **Learning plans**, save a draft with accommodations, up to ten measurable goals, a weekly service target and a review date. Select teachers who currently teach the student's class.

**Share plan** makes the plan and subsequent entries visible to the student, linked parents and selected teachers. Use this space only for information intended for those participants. Teachers and coordinators can record goal progress and service minutes. Count service time once per session, even when working on several goals. Weekly totals start on Monday UTC. Parents may leave feedback. Student access is read-only. Class transfers and removed family links are checked on every request.

Filter by **Review due** to find active plans due today or overdue. A review schedules the next date. Changes to shared plans require a reason. Existing goals stay in place so their progress history remains meaningful. **Complete plan** records a closing review and permanently ends further updates.

## Verification

Run `node server/classplus.test.mjs` and `node server/quizzes.test.mjs` for access, date, scoring and concurrency checks. After building, run `node tests/classplus.mjs` for a four-account mobile browser exercise against an in-memory school. Existing browser checks are `npm run test:coursework` and `npm run test:quizzes`.
