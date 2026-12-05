# Notes

## What's done so far

- Setup, Part A (all 5 bugs), Part B (referral feature) backend + dashboard UI, Part C
  (security review - 7 findings documented, 4 fixed with regression tests), Part D
  (9 code-review questions answered in `part-d-code-review/ANSWERS.md`), Part E
  (incident write-up in `part-e-incident/ANSWER.md`).
- All parts attempted. Still missing: `AI_LOG.md` (AI tools used, prompts, where AI was wrong).

## Assumptions

- Part B: the web app has no signup screen today (only login for seeded users). The task's
  bullets describe the `/api/auth/signup` API contract (accepting `referralCode` from the new
  app and `ref` from the old Android app), not a request to build a new signup page. I
  implemented and tested the backend contract and the dashboard "your referral code + Copy"
  display, but did not add a signup UI, since nothing in the brief asked for one and it would
  be new scope beyond what's listed. Verified signup end-to-end with curl and automated tests
  instead.

## Referral abuse thoughts (Part B)

- **Self-referral for free credits.** There's no email verification, so one person can sign up
  a "friend" account with a disposable/plus-addressed email, refer themselves, and collect +5
  on both accounts (8 extra credits for the price of one signup). Nothing today stops this.
- **Farming the 20-signup cap.** Since signup only needs a unique email and no verification,
  a referrer (or anyone colluding with them) can script 20 throwaway signups against their own
  code to grab the full 100-credit reward (20 x 5) almost instantly, and once one referrer
  account is capped, spin up a fresh referrer account (itself free to create) and repeat
  indefinitely. The 20-cap limits *each account*, not each *person*.
- **No rate limiting anywhere.** `/api/auth/signup` has no throttling, so both of the above
  can be scripted at high volume, and the referral code field could also be brute-forced
  (36^6 ≈ 2.2B combinations - a large space, but with zero rate limiting it's not protected by
  anything other than keyspace size).
- **Net effect:** the referral program currently doubles as a "free credits" exploit via fake
  accounts, independent of any real referral happening. The fix that would matter most is
  identity verification (email confirmation and/or phone OTP) and basic rate limiting on
  signup, which are bigger than this test's scope - flagging here rather than implementing.

## Security findings (Part C)

Reviewed `server/src/*`. Findings below, most serious first. **Fixed** ones have tests in
`server/test/api.test.js`; **documented only** ones were left as-is (out of scope for the time
available), per the task's "fix the most serious ones" instruction.

1. **[FIXED] Auth tokens were forgeable - full account takeover.** `issueToken()` was just
   `Buffer.from(userId).toString('base64')`, and `requireAuth` reversed it with no signature
   check at all. Anyone could compute `base64('u_asha')` and use it as a Bearer token to
   become Asha - no password needed - since user IDs are predictable (`u_<name>`). This is as
   bad as it gets: full impersonation of any user, including spending their credits and
   reading their files.
   Fix: tokens are now `base64url(payload).HMAC-SHA256(payload, authSecret)` with a 7-day
   expiry, verified with `timingSafeEqual`. `requireAuth` also now rejects a token whose user
   no longer exists in the DB (see #5).

2. **[FIXED] Payment webhook signature check was skipped when the header was simply absent.**
   `if (signature && signature !== expected)` only rejects a *wrong* signature - omitting the
   `x-signature` header entirely bypassed the check completely. Anyone could `POST` a fake
   `payment.captured` event for any order they created via `/api/payments/create-order` and
   grant themselves credits or an unlimited plan without ever paying. Free money, zero auth
   needed.
   Fix: the webhook now requires a present *and* correct signature (constant-time compared),
   full stop.

3. **[FIXED] IDOR on `GET /api/files/:id` - read any user's file metadata.** Unlike
   `GET /api/files` and `/api/tools/run`, this endpoint never checked that the file belonged to
   the requesting user. File IDs are sequential and guessable (`f_1001`, `f_1002`, ...), so any
   logged-in user could enumerate other users' file names/sizes/page counts.
   Fix: added the same ownership check (`f.ownerId === req.userId`) the other endpoints already
   had.

4. **[FIXED] `requireAuth` never checked the token's user actually exists.** Combined with #1,
   a forged token for a made-up user ID would reach `/api/tools/run`, where
   `db.users.find(...)` returns `undefined` and the next line (`file.ownerId === user.id`)
   throws inside an async handler - an easy, unauthenticated way to trigger unhandled
   rejections repeatedly (a cheap DoS angle, on top of the auth bypass itself).
   Fix: `requireAuth` now does a DB lookup and 401s if the user in the token doesn't exist, so
   every route benefits uniformly.

5. **[NOT FIXED - documented only] Hardcoded fallback secrets in `config.js`.**
   `webhookSecret` and (new) `authSecret` both fall back to a hardcoded string
   (`process.env.X || 'literal_value'`) committed in the repo. If the env var is ever unset in
   a real deployment, signatures/tokens become forgeable again even with fixes #1/#2 in place.
   Not fixed because the real fix is a deployment/ops change (fail fast if the env var is
   missing in production, or use a secrets manager), not a pure code change, and risks breaking
   local dev/test runs that rely on the fallback.
6. **[NOT FIXED - documented only] No rate limiting anywhere** (login, signup, webhook). Enables
   password brute-forcing and the referral-farming abuse described above. Needs a rate-limiting
   middleware (e.g. `express-rate-limit`) plus a decision on limits per route - bigger than a
   quick fix, so just flagged.
7. **[NOT FIXED - documented only] Weak password policy** - only a 6-character minimum, no
   complexity rules. Low severity, easy to add later (`zxcvbn` or a simple regex) but not worth
   spending review time on given the above.
