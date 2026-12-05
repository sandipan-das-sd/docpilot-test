# Part E — Production incident: answer

## 1. What exactly is the cause?

The rules diff didn't *add* admin access alongside the existing owner access — it **replaced**
it. The old rule let a user read a booking if `resource.data.userId == request.auth.uid`. The
new rule throws that condition away entirely and only allows `isAdmin()`. So every normal
user's own real-time listener (`bookings where userId == <their uid>`) now evaluates against a
rule that has no path to `true` for them, and Firestore returns `PERMISSION_DENIED` for every
one of them, all at once, the moment the new rules went live at 7:05 PM. The admin panel
works because admin accounts satisfy `isAdmin()`; every regular customer doesn't, which matches
the symptom exactly ("admin panel works fine," everyone else's bookings page is blank or erroring).

It's an authorization regression from an unreviewed rules change deployed straight to
production (`firebase deploy --only firestore:rules`, no staging, no review, no rules tests).

## 2. First 15 minutes — in order

1. **(~1 min) Confirm the correlation.** Deploy at 7:05, first complaints at 7:10, client log
   shows `PERMISSION_DENIED` on exactly the query the old rule used to allow. This is enough to
   be confident it's the 7:05 rules deploy, not a coincidence — no need to dig further before acting.
2. **(~1 min) Post in the team/on-call channel immediately**: "Bookings page broken for all
   users since 7:05 rules deploy — rolling back now, please hold off deploying anything else."
   This stops anyone else from deploying on top of you mid-incident.
3. **(~2–5 min) Roll back the rules, not forward-fix them.** Get the previous ruleset — either
   `git show HEAD~1:firestore.rules` if rules are version-controlled, or the Firebase Console's
   Firestore → Rules → History tab, which keeps every previously-deployed version and lets you
   republish an older one directly. Redeploy that previous version
   (`firebase deploy --only firestore:rules`) immediately. A rollback is faster and safer than
   trying to hand-write the "correct" combined rule correctly under pressure — do that next,
   not first.
4. **(~2–3 min, can overlap with step 3) Draft the short holding message for support** (see
   Q5) so they can start replying to the 14+ customers waiting, without needing to understand
   the technical cause.
5. **(~3–5 min) Verify the rollback actually fixed it** (see Q4 for exactly how) before telling
   anyone "it's resolved."
6. **(remaining time) Once confirmed stable**, start drafting the actual correct rule (owner OR
   admin, not owner replaced by admin) to redeploy properly — ideally with a second person
   reviewing it this time — rather than leaving the admin panel's new requirement unmet
   indefinitely just because the rollback reverted it too.

Total target: customers stop seeing errors within ~10 minutes of the first complaint, well
inside the 15-minute window; the *correct* long-term rule follows shortly after, not rushed.

## 3. The correct rule

```
match /bookings/{bookingId} {
  allow read: if request.auth != null
              && (resource.data.userId == request.auth.uid || isAdmin());
  allow create: if request.auth != null
                && request.resource.data.userId == request.auth.uid;
  allow update, delete: if isAdmin();
}
```

The fix is one word: **OR**, not replace. A user can read their own booking, *or* an admin can
read any booking — both conditions need to coexist, since the admin panel's new requirement was
additive, not a replacement for existing user access.

## 4. How do you confirm the fix worked?

- Load the bookings page as a real (non-admin) test account and confirm it renders bookings
  instead of blank/"Something went wrong."
- Watch for `PERMISSION_DENIED` on `bookings where userId==...` to stop appearing in logs/
  Crashlytics after the redeploy — compare the few minutes before vs. after.
- Re-test as an admin account to make sure the rollback (or the final corrected rule) didn't
  take away the admin panel's new access — both sides need to work, not just the one that broke.
- Use the Firebase Rules Playground/simulator in the console to directly simulate both cases
  (owner read, admin read) against the deployed rule before fully trusting live traffic.
- Watch the support queue — new "booking not showing" complaints should taper to zero within a
  few minutes of the fix actually propagating (Firestore rules updates are close to instant,
  but client listeners may need a reconnect/retry to pick it up).

## 5. Message to support team / customers

**To the support team (internal, more detail):**
> Heads-up — the "bookings not showing" / "Something went wrong" reports since ~7:10 PM were
> caused by a bad Firestore permissions change deployed at 7:05 PM; it accidentally blocked
> users from reading their own bookings. We've rolled it back and redeployed a corrected rule
> — should be resolved now. No bookings or payments were lost or exposed; this only affected
> the *ability to view* the list. If a customer says it's still broken after a refresh/reopen
> of the app, please ping me directly rather than troubleshooting further.

**To customers (via support, shorter, no jargon):**
> Sorry for the trouble! We found and fixed a temporary issue that stopped some users from
> seeing their bookings list. Your booking and payment are safe and unaffected — please
> refresh or reopen the app and it should show up again. Let us know if it still doesn't.

## 6. What changes so this never happens again (process + tools)

- **No direct-to-prod rules deploys.** Firestore rules changes go through the same PR +
  review process as app code, and deploy via CI/CD rather than an ad-hoc local
  `firebase deploy` run by whoever made the change.
- **Automated rules tests.** Adopt `@firebase/rules-unit-testing` and write cases for the
  `bookings` collection: owner can read their own, a different user cannot read someone else's,
  admin can read any, non-admin/non-owner can't write. Run these in CI on every rules change —
  this specific regression (an entire permission branch deleted instead of extended) would have
  failed the "owner can read own booking" test immediately, before it ever reached production.
- **Mandatory second reviewer for `firestore.rules` diffs specifically**, same bar as a
  production code change — a second set of eyes on `allow read: if A` → `allow read: if B`
  (replace, not extend) is exactly the kind of one-line change that's easy to catch in review
  and easy to miss when deploying solo.
- **Alerting on permission-denied spikes.** A simple Cloud Monitoring alert (or a Cloud
  Function counting `PERMISSION_DENIED` events) that pages someone within a minute or two of a
  spike, instead of relying on WhatsApp complaints trickling in over 30+ minutes to surface it.
- **A written rollback runbook** for Firestore rules specifically (where the previous version
  lives, exact rollback command) so whoever is on call doesn't have to figure that out live
  during an incident — this is what actually shortens the "first 15 minutes."
- **A policy against solo, unreviewed security-sensitive deploys late on a Friday** (or any
  time) when no one else is available to help if it goes wrong — security rules changes should
  default to "needs another person," not "I'll just ship it."
