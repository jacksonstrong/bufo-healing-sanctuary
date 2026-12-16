# Facilitator assessment system: setup checklist

This adds chapter assessments, automatic grading, retakes, and email
notifications to the existing Facilitator Portal and admin dashboard. It
replaces the old Jotform assessments. It reuses the sanctuary's existing
Supabase project, Vercel project, and Resend account - no new paid service.

## Before this goes live

1. **Run `assessment-schema.sql` once** in the Supabase SQL editor (after
   `portal-schema.sql` and `access-admin-schema.sql`, which must already be
   applied). It is safe to run on the live project - it only adds new
   tables, views and functions, and does not touch guests or ceremonies.
2. **Enable `pg_net`** if the `create extension` line in that file reports
   it isn't already on (Supabase dashboard: Database > Extensions). No
   cost.
3. **Set the webhook secret in two places, matching exactly:**
   - In the SQL editor: `insert into public.app_config(key,value) values
     ('assessment_webhook_secret','<a long random string>');`
   - In Vercel: Settings > Environment Variables > add
     `ASSESSMENT_EMAIL_SECRET` with that same value, then redeploy.
4. **Confirm `RESEND_API_KEY` is already set in Vercel** (it should be,
   from the existing sign-in email setup). The new email function reuses
   it.
5. **Optional:** set `ASSESSMENT_ADMIN_EMAIL` in Vercel to the address that
   should get a copy of every completed assessment. If it's not set, only
   the facilitator gets an email; results still save either way.
6. **Create a training program** in `/access-admin` ("Training programs"
   panel), e.g. "Bufo Alvarius Facilitator Training".
7. **Assign each facilitator to that program** in the same page ("Assign a
   facilitator's training programs"), by their email. A facilitator can be
   assigned to more than one program at once; one with no program assigned
   sees no assessments yet.
8. **Build the prototype assessment** ("Bufo Alvarius - Welcome &
   Introduction") using Import Assessment (paste the 10 questions) or the
   manual question editor, then Save as Draft and Preview it before
   choosing Publish.
9. **Copy its link** (Copy assessment link button) and paste that exact
   URL into the matching Skool classroom module.
10. Test the full loop end to end on this branch's Vercel preview URL
    before merging to `main`: open the link from Skool, sign in as a test
    facilitator, submit with a known number of correct answers, confirm
    the score/pass-or-retake message, confirm the facilitator and admin
    emails arrive, confirm the submission shows up under Review
    Submissions in `/access-admin`, and confirm CSV export works.

## What stayed the same

- Sign-in is still the existing passwordless email-code flow. No new
  accounts, no new login page.
- No service-role or secret key is used in the browser anywhere, including
  for grading - grading happens inside a Postgres function the browser can
  only call, never read the answer key from directly.
- Guest and ceremony records are untouched.

## Known costs

- Everything fits inside the existing free tiers of Supabase, Vercel, and
  Resend at this program's expected scale.
- The one limit worth watching: Resend's free tier caps at 100 emails/day.
  Each completed assessment sends up to 2 emails (facilitator + optional
  admin copy). If that cap is ever hit, emails fail silently but results
  still save - facilitators just won't get a results email until the next
  day, or until upgrading to Resend Pro ($20/month, no daily cap).
