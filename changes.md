# Planned Application Changes

This document records the role, access, assignment, and tracking changes needed for the Practical Management System. It also notes related gaps found in the current implementation.

## 1. Role-aware sign-in and account creation

- Registration asks only for an email address and password. Every new account starts with the `student` role, a NULL `institution_id`, and an empty `batch_id` array until profile completion.
- After registration, require students to complete their profile with exactly one batch ID; their name is optional. Derive and store `institution_id` from that batch.
- On the login/register screen, add **Proceed as teacher** and **Proceed as admin** buttons below the existing student access controls. These buttons should lead to the appropriate sign-in flow, not create privileged accounts.
- Do not offer public teacher or admin registration. Admins promote registered student accounts to teachers and assign their institution and one or more batches.
- Seed the initial admin account through a controlled database/bootstrap operation. Do not expose a public route or UI to create the first admin.
- Return the authenticated user's role consistently from login/register and the current-user endpoint. Use the server-authenticated role for access decisions.
- Standardize the supported role names (including whether `admin` and `institution_admin` are distinct roles) across the API, database, and UI.

## 2. Admin user and batch management

- Add an admin-only workflow to promote registered users to teachers and manage teacher accounts.
- Let admins assign one teacher to multiple batches, and update or revoke those assignments.
- Let admins manage student enrollment/batch membership and view the users and batches they administer.
- Validate that every selected batch exists and belongs to the correct institution; prevent unauthorized cross-institution assignments.
- Record who created or changed accounts and assignments, with timestamps or an audit trail for privileged operations.

## 3. Practical and assessment authoring and assignment

- Allow teachers and admins to create practicals and assessments and assign each activity to one or more specific batches.
- Restrict creation, editing, and deletion of practicals and assessments to teachers and admins. Enforce these permissions on the server as well as hiding or disabling controls in the UI.
- Ensure that teachers can manage activities only for batches and subjects they are authorized to teach; admins can manage activities within their permitted institution scope.
- Validate activity ownership, batch membership, subject, due date, and any submitted identifiers before saving an assignment.
- Provide confirmation and clear handling for deletes. Define whether deleting an activity is a soft delete/archive or a permanent delete, and preserve submission history when activities are archived.

## 4. Student activity visibility and submissions

- Show students only practicals and assessments assigned to their enrolled batch(es), not the global activity catalog.
- Show students their own submissions and submission history only. Do not allow a student to access another student's work by changing an ID or query parameter.
- Keep submitted code and execution output attached to the correct student, activity, and (for assessments) question.
- Distinguish activity states such as not started, submitted, evaluated/graded, and late where applicable; calculate due-date and completion states consistently.
- Make assignment and visibility checks apply to activity detail, execution, submission creation, submission listing, and individual submission retrieval—not just the list screen.

## 5. Teacher batch dashboard and submission review

- Add a teacher dashboard filterable by batch and practical/assessment.
- For each activity, show the assigned/enrolled student count, successful submissions, students who have not submitted, and relevant submission/evaluation status.
- Calculate counts from the students assigned to the selected batch and the activity's actual submissions; avoid treating a missing submission as a successful completion.
- Let teachers open each submission to review the student's submitted code and captured execution output, along with submission time and grading state.
- Scope dashboard data and submission review to the teacher's assigned batches. Admins may have institution-wide visibility according to their permissions.

## 6. Related implementation gaps to correct

The following gaps are visible in the current code and should be addressed as part of this work:

- Signup must remain limited to email and password; profile completion supplies the user's name and batch after the account exists.
- Newly registered student rows need a temporary incomplete-profile state with a NULL institution and empty batch array; profile completion sets both consistently.
- Admins need a safe way to locate registered users and assign teacher role, institution, and multiple batches without public privileged registration.
- User records and student registration currently use a single `batch_id`. This does not represent a teacher assigned to multiple batches; add an appropriate many-to-many teacher/batch relationship rather than overloading the student's field.
- Practical and assessment records currently have no batch assignment relationship in the initial schema. Their list endpoints return the full catalog, and the frontend loads those lists for every signed-in role. Add assignment data and server-side role/batch filtering.
- The gateway authenticates requests, but its shared middleware does not enforce role-specific permissions. Add centralized or service-level authorization checks for authoring, user management, assignment, and review operations; do not rely on UI checks.
- Practical and assessment APIs currently expose create/update/read routes but no delete routes; the frontend likewise has no delete controls. Add authorized delete/archive behavior and protect existing submission records.
- Submission listing currently accepts a caller-provided `submitter_id`, and the default list returns recent submissions. Enforce ownership and teacher batch scope on the server for list and detail access; never treat a client-supplied user ID as authorization.
- Submission creation currently accepts `submitter_id` from the request body. Derive the submitter from the authenticated identity and verify that the activity is assigned to the student's batch before accepting the submission.
- The current teacher-facing submission list is not a batch/activity completion dashboard. Add scoped aggregate counts and a view of each student's code and execution output.
- Login/register responses do not consistently include the role in the returned user object, although the token contains it. Return a consistent authenticated user shape and use the server-validated identity for role-aware screens.

## 7. Data model and API work

- Add teacher-to-batch assignments and activity-to-batch assignments with foreign keys, uniqueness constraints, and indexes suitable for filtering by user, batch, and activity.
- Define how a student's batch membership is represented if students may belong to more than one batch. Keep student enrollment separate from teacher assignment if their rules differ.
- Add admin-only user/batch management endpoints, teacher/admin authoring and deletion endpoints, assigned-activity queries, and teacher dashboard/submission-review endpoints.
- Update the frontend API types and client methods to reflect the new role, batch assignment, activity assignment, and dashboard data.
- Add migrations and tests for role authorization, batch scoping, unauthorized cross-student submission access, activity visibility, delete/archive behavior, and accurate submission counts.

## 8. Acceptance criteria

- Students can register with email and password, complete their profile with one batch, and can only view activities assigned to that batch and their own submissions.
- Teachers can sign in only with provisioned accounts, see only their assigned batches, create/assign activities for those batches, and review submission code and output.
- Admins can sign in only with provisioned accounts, promote registered users to teachers, manage batch assignments, and create/assign activities within their authorized scope.
- Non-teachers and non-admins cannot create, edit, or delete practicals or assessments, even when calling the API directly.
- A teacher can select a batch and activity and see an accurate submitted/not-submitted breakdown based on enrolled students.
- Users cannot retrieve or submit data outside their permitted user, batch, institution, and activity scope by altering request IDs or parameters.
