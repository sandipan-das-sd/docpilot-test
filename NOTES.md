# Notes

## What's done so far

- Setup, Part A (all 5 bugs), Part B (referral feature) backend + dashboard UI.
- Not yet done: Part C (security review), Part D (code reading), Part E (incident).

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
