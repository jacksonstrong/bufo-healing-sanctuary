# Microdose Medicine Tracker: guest portal setup

The new journal lives inside **Guest Portal**, using the existing email-code sign-in, the website's styling and existing Supabase project. No extra framework, Jotform embed or API key is required. The booking button uses Marla's confirmed integration calendar: https://calendly.com/bufohealingsanctuary/integration-coaching-.

## Before merging to main (important)

1. Back up the existing Supabase project. Review access, retention, backups, and handling of sensitive information before collecting real entries.
2. Open the sanctuary's existing Supabase project's SQL Editor. Confirm that the guest portal and access-admin schemas are already installed.
3. In a new query, paste and run the complete `microdose-tracker-schema.sql` once. It adds a new table, policies and an own-name lookup; it does not change existing guest or ceremony tables.
4. Run `microdose-tracker-privacy-test.sql` in a new query. Expect the PASS result. It uses synthetic records and rolls back.
5. Use a Vercel preview or controlled deployment to perform the browser release checks below. Do not merge to main until privacy and live setup checks pass, and the owner has approved access and data-handling practices. Existing main keeps using Jotform until you merge.
6. Merge the approved PR into main. Vercel deploys as usual. No DNS or new domain configuration.

## Guest journal

- Approved guests sign in at /guest-portal and open the tracker.
- The approved name is prefilled if present in access-admin; otherwise the guest enters it. Date defaults to the guest's local calendar date.
- Select a dosing or non-dosing day. Dose-related fields hide on rest days. The form only records experiences and past use; it offers no dosing schedule, dose recommendations or medical interpretation.
- Save a draft to complete the pre- and later-day check-ins at different times. Drafts can be reopened from history after signing in again. Submitted entries are read-only. Nothing is saved to browser localStorage/sessionStorage.
- Marla can sign into the guest portal as her existing approved facilitator account, open Guest tracker review and load submitted entries. Other guests/facilitators cannot read those submissions; even Marla cannot access another guest's unfinished draft through the portal. The review list is paginated.
- Book an integration session opens the confirmed Calendly page in a new tab; journal fields are not sent to Calendly.

## Production release checks (use synthetic data, not guests' private data)

- After running the SQL privacy test, use two approved test guests and an unapproved/inactive test account. Check sign-in, own profile name prefill, complete and submit, draft reopen across sign-ins, rest-day conditional fields, failed-save retention, and duplicate prevention after retries. Guest B cannot read guest A's entries. Revoke guest A and confirm access to data is denied.
- Sign in as Marla and confirm a submitted test entry appears and a different guest's draft does not. Verify ordinary facilitators only see their own records.
- Check the Calendly page opens the intended event and permits a booking without completing a test booking unless authorized. Test mobile, desktop, and keyboard navigation, and verify logout/session expiry clears the visible fields and both histories.
- Confirm Supabase table Row Level Security is enabled; never put a service role or secret key in a browser file. Keep portal access restricted to approved users. Disable unauthorized analytics/recordings on sensitive portal pages and do not log journal answers. Review backup/retention and deletion requests with the sanctuary administrator. No HIPAA or other legal compliance is claimed.

## Scope

The existing Jotform's six historical submissions are not migrated or deleted. Confirm the original answer choices and required fields with Marla if a literal one-to-one match is desired; question labels were used as the basis for the new tracker. Optional additions: heart rate, health changes, unexpected effects, daily insights, patterns and integration discussion. No automatic health alerts, email notifications, dosing protocols, clinical monitoring, or assignment of guest records to other facilitators. Authorization remains tied to the existing active portal memberships, not a new microdose-specific enrollment decision. Only enrolled guests should use it. Review submitted records through the authenticated guest portal, not email.

## Local checks

JavaScript syntax checks and the static form/schema checks (`python3 tracker-working/check-microdose.py`) passed. A mocked browser test is provided (`node tracker-working/test-microdose.cjs`); its execution was blocked because the local Chromium binary was missing, so mobile layout and interactive flows have not yet been verified. The SQL privacy test must still be run in the sanctuary project. These checks do not verify live Supabase or Calendly.
