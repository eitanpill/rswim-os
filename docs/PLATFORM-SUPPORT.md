# Support access: a platform admin inside a school

The platform console (`/platform`) has an **"כניסה לבית הספר"** button on every school. A platform admin who presses
it lands on that school's owner home (`/admin`, or `/dive` for a freediving club) and can see, change, add and
remove anything the owner can. A red banner on every screen names the school and offers **"יציאה לפלטפורמה"**.

## How it works

- Nobody shares a password. The admin keeps their own sign-in; the visit gives them an **owner membership** in that
  school for as long as it lasts (`enterSchool` in `@rswim/domain-platform/support`). Their next token carries the
  school (`active_org_id`), exactly like switching schools on `/me/schools`, so RLS and every screen work unchanged.
- Leaving (`leaveSchool`) removes that membership, or puts back the role the admin already had there, and the token
  stops pointing at the school. Entering another school leaves the previous one first: one school at a time.
- Only platform admins: the server action checks the session, and the database step re-reads `platform_admins` live.
- A second factor first: on Supabase sign-in the console, its actions and "enter the school" need a session that
  passed an authenticator-app code (`aal2`, `platformAccess` in `apps/web/src/lib/auth/platform.ts`). Without one the
  admin is sent to `/me/security`, which adds the app (QR code) the first time and asks for its code after that.
  Dev sign-in is exempt.
- A visit lasts at most an hour (`SUPPORT_VISIT_MINUTES`): the worker (`platform-support-expiry`, every ten minutes)
  ends older visits exactly as the exit button does.
- A school with its own database: the membership is written there (the admin's sign-in row is mirrored first) and
  the platform's directory is updated (`syncUp`), so it works the same for shared and dedicated schools.

## What is recorded

- `platform_support_sessions` (platform database, no access for signed-in users): one row per visit with who, which
  school, start, end and the membership to restore. The console lists the latest visits.
- The school's own `audit_log`: `support_enter` and `support_exit`, and `support_write` for each form the admin saved
  during the visit (the screen's path and the field names, never the values; `runForm` in `apps/web/src/lib/forms.ts`).
  Row-level audit triggers on core tables also carry the admin as the actor.
- The owner sees it: for a week after a visit her home (`/admin`, the club's owner bridge) says when the support team
  entered and left (`supportVisitsHere`, read from the school's audit log).

## Privacy

Inside a school the admin is its owner, so owner-only screens open too, including the ones that take secrets sealed
with the school's own key (GHL token, payment processor keys, WhatsApp token) and the sensitive fields an owner may
read. That is the point of the feature (setting a school up for its owner), and every entry and change is recorded,
but it means a platform admin can see and change the school's customers' data. Use it with the school's consent.

## Known limits

- The owner is told on her home screen, not by message.
- Server actions that do not go through `runForm` are covered only by the row-level audit triggers.
