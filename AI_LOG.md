# AI Log

## Tools used

- Claude Code (Claude Sonnet 5), used throughout - for diagnosing all 5 Part A bugs, implementing
  the Part B referral feature, the Part C security review and fixes, and writing the Part D/E
  answers.

## 3-5 important prompts

1. "find the root cause, fix it, add a test" (paraphrased, repeated per Part A bug) - asked for
   the credits-going-negative bug first; the model found `user.credits < 0` should have been
   `<= 0` in the tool-run check, fixed it, added a test, and I verified it live against the
   running server with curl before accepting it.
2. "do part b where u find qns of part a showmme and the part b show me then when i tllu strs
   olving" - asked it to show the referral requirements before writing any code, and wait for
   an explicit go-ahead. Used this same "show problem + solution, wait for 'fix it'" pattern for
   the rest of the security fixes in Part C too, instead of letting it make changes
   unsupervised.
3. "do partc" (security review) - asked for a full review of the server code for security
   issues before fixing anything, so I could see the whole list (severity-ranked) and choose
   which ones were worth fixing in the time available, rather than the model silently fixing
   whatever it found.
4. "now do the part e" - asked it to write up the production-incident answer (Part E) after it
   had already answered Part D, treating both as pure write-ups to review rather than code to
   trust blindly.
5. "so what to submit now hiwoit uit rlme steps" - asked at the end for the exact remaining
   steps to get to a submittable state, which is what surfaced that `AI_LOG.md` was still
   missing and that some fixes were still uncommitted.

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
