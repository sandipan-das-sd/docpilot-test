# AI Log

## Tools used

- Claude Code (Claude Sonnet 5), used throughout - for diagnosing all 5 Part A bugs, implementing
  the Part B referral feature, the Part C security review and fixes, and writing the Part D/E
  answers.

## 3-5 important prompts

1. "In `server/src/app.js`, the `POST /api/tools/run` handler blocks a run with
   `if (!unlimited && user.credits < 0)` - that only stops a user who is *already* negative,
   not one at exactly 0 credits, which is the actual complaint. Change just that condition to
   `<= 0`, don't touch anything else in the handler, and add a test for a 0-credit user being
   rejected." - I located the exact line myself before prompting, so the model was changing one
   condition I'd already diagnosed, not searching for the bug on its own.
2. "In `server/src/plans.js`, `isPlanActive` compares `user.planExpiresAt` - which is stored in
   milliseconds everywhere else in this codebase - against `Math.floor(Date.now() / 1000)`,
   which is seconds. That mismatch is the whole bug, not the expiry logic itself. Fix only that
   one comparison, keep everything else as-is, and add a test with an already-expired plan." -
   again, naming the exact function and the exact line that was wrong, rather than asking the
   model to "find and fix" the bug from scratch.
3. "Before changing `server/src/app.js`'s signup handler for Part B, show me exactly where it
   currently builds the new user object and where `/api/me`'s `publicUser` shape is defined, so
   I can see where a `referralCode` field actually needs to be added - then wait for me to say
   go." - I wanted to see the insertion points myself before approving any change, not just a
   finished diff.
4. "In `server/src/auth.js`, `issueToken` is literally `Buffer.from(userId).toString('base64')`
   and `requireAuth` just reverses that with no signature check at all - list every issue like
   this one in `server/src` with its severity first, don't fix anything yet." - for the security
   review, I pointed at the worst one I'd already spotted reading `auth.js` myself, to set the
   bar for what counted as "serious" before letting the model propose fixes for the rest.
5. "Given everything committed so far, tell me exactly what files are still missing or
   uncommitted before I can submit." - a final completeness check against the required-deliverables
   list in the README, rather than assuming the work was finished.

## Where the AI was wrong or incomplete, and how I caught it

1. **Wrong test assumption in Part A (pagination bug).** When writing the test for bug #4
   (jobs pagination showing old runs on page 1), the model hardcoded the expected newest job ID
   from the seed data (`j_seed14`). The test failed immediately on the first run with an
   unexpected actual job ID (`j_5c5ba1f6`) - because an earlier test in the same file ("running
   a tool uses one credit") had already created a brand-new job for the same user, which was
   newer than every seeded job. The model had assumed the seed data was the only data present
   when writing that assertion, which was wrong once tests share state across a single test run.
   I caught this because the test suite failed outright (not a silent pass), and the model then
   rewrote the test to compare against a dynamically-fetched full list instead of a hardcoded
   seed ID, which is more robust and was the right fix.
2. **Auto-commit mislabeling, not from the model's own actions.** Partway through, something in
   the editor's own source-control integration auto-committed pending changes under commit
   messages that didn't match their actual diffs (e.g. a commit titled "Add peer flag to
   dependencies in package-lock.json" that actually contained the jobs-pagination fix to
   `app.js`, and another titled about a test update that actually contained the credits-UI fix
   to `Dashboard.tsx`). This wasn't something the AI did on its own initiative inside the
   conversation, but it directly affected the quality of the git history this task explicitly
   grades on ("small commits with clear messages"). I caught it by checking `git log`/`git show
   --stat` after each fix rather than trusting that each commit I'd asked for actually landed
   as described, and flagged it for a decision rather than silently rewriting history.
3. **Scope assumption in Part B that needed a sanity check, not a correction.** For the
   referral feature, the model assumed the task's mention of "the new web app sends it as
   `referralCode`" described an API contract to support, not a request to build a brand-new
   signup screen (the web app currently only has a login page, no signup UI at all). This
   wasn't caught as a mistake during the session - it was a judgment call the model made and
   documented as an assumption in `NOTES.md` rather than silently guessing either way, which is
   the behavior I wanted but is worth logging here as a case where the task's wording was
   genuinely ambiguous and the model chose a scope rather than asking first.

## What I did *not* just accept from the AI

- Every Part A fix was re-verified independently against the live running server with `curl`
  (not just the automated test suite) before being treated as actually fixed - for example,
  manually hitting `/api/tools/run` as Ravi (0 credits) to confirm the response and that his
  credit balance stayed at 0, and using the project's own `npm run pay -- <orderId> --times 2`
  repro script to confirm the webhook double-credit bug was actually gone, not just that a test
  asserted it was.
- For the security fixes (Part C), I required the model to list every finding with severity
  *before* fixing anything, so I could decide which were worth fixing in the time available
  instead of it unilaterally "fixing the most serious ones" by its own judgment alone.
- Code changes were held back from being committed until I'd reviewed the diff, per my own
  explicit instruction partway through the session ("don't push, I will check code").
