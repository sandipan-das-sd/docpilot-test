# Part D — Answers

## RideRules.kt (Kotlin / Android)

### 1. What does this code do, in plain words?

It's an Android Accessibility Service that watches the screen of a ride-hailing app. Whenever
a new ride offer appears (the screen shows an "Accept" button), it reads the fare, pickup
distance and drop distance text off the offer card, parses those strings into numbers, checks
them against the driver's saved rules (minimum fare, max pickup distance, minimum ₹/km rate),
and if all three pass, it automatically taps "Accept" on the driver's behalf — so the driver
doesn't have to manually read and accept every offer.

### 2. `shouldAccept` for each input (`minFare=60, maxPickupKm=2.0, minRatePerKm=10.0`)

| # | fare | pickup | drop | Returns **today** | **Should** return | Why |
|---|---|---|---|---|---|---|
| a | `₹1,250` | `1.2 km` | `40 km` | `false` | `true` | `parseAmount` splits on `","` and keeps only the piece *before* the comma, so `"₹1,250"` → `"1"` → fare parsed as **1**, not 1250. `1 < 60` wrongly fails the fare check. Real fare is 1250, well above the minimum, rate is 1250/40 = 31.25/km — should accept. |
| b | `₹90` | `850 m` | `6 km` | `false` | `true` | `parseKm`'s meters branch divides by **100** instead of **1000**, so `"850 m"` → **8.5** km instead of 0.85 km. `8.5 > 2.0` wrongly fails the pickup-distance check. Real pickup is 0.85 km (well within range), fare 90 ≥ 60, rate 90/6 = 15/km — should accept. |
| c | `₹70` | `1 km` | `0 km` | `true` | `false` | `ratePerKm = fare / drop` divides by **0.0**. In Kotlin, a positive `Double` divided by `0.0` is `Infinity`, not an exception, and `Infinity >= 10.0` is `true`, so the rate check passes by accident. A 0 km drop is degenerate/bad data (no real "rate per km" exists) and should never auto-qualify an offer — this should be rejected, not accepted via a math artifact. |
| d | `₹80` | `1.5 kms` | `5 km` | **crashes** (throws `NumberFormatException`) | `true` | `parseKm` only recognizes a trailing `"km"`; `"1.5 kms"` ends in `"s"`, so it falls into the meters branch, tries `removeSuffix("m")` (no-op, since the string ends in `"s"` not `"m"`), then calls `.toDouble()` on `"1.5 kms"` directly, which throws. Real pickup is 1.5 km (≤ 2.0), fare 80 ≥ 60, rate 80/5 = 16/km — should accept, but instead the service crashes on this offer. |

### 3. Bugs / risks in `RideRules` and `AcceptService`

1. **`parseAmount` mis-parses any fare with a thousands comma** (`"₹1,250"` → `1`). This silently *under*-counts fares above ₹999, causing good offers to be rejected. (See case a.)
2. **`parseKm`'s meters-to-km conversion divides by 100 instead of 1000** (`"850 m"` → 8.5 km instead of 0.85 km). This inflates every meter-based pickup distance by 10x, causing nearby pickups to be wrongly rejected. (See case b.)
3. **`parseKm` crashes (`NumberFormatException`) on any unit spelling it doesn't expect**, e.g. the plural `"kms"`, extra spaces, or a stray non-breaking space from the OCR'd/read screen text. Only the exact literal suffix `"km"` is handled; everything else falls into the meters branch and then explodes if it doesn't end in `"m"` either. (See case d.) A crash here is not just a missed offer — depending on how `onAccessibilityEvent` handles the exception, it can degrade or kill the whole accessibility service, silently disabling auto-accept until the driver notices and restarts it, mid-shift.
4. **Division by zero in `shouldAccept` when `drop == 0`** produces `Infinity`, which always satisfies `ratePerKm >= minRatePerKm`. A 0 km (or malformed/blank) drop distance should be treated as invalid data, not an automatic pass. (See case c.)
5. **`parseAmount` silently returns `0` on any unparseable input** (`?: 0`) instead of signaling a parse failure. This fails "safe" in the sense that a 0 fare won't meet `minFare`, but it also means a genuine parsing bug is invisible — the driver just sees offers being silently skipped with no error, no log, no way to tell "the offer was unreadable" apart from "the offer was declined by the rules."
6. **`parseAmount` truncates decimals via `toInt()` instead of rounding** (`"₹85.50"` → 85, not 86). Usually harmless, but it means a fare exactly at the boundary (e.g. ₹59.60, truncated to 59) could be rejected when a rounded comparison might accept it — a minor but real edge case right at `minFare`.
7. **`rootInActiveWindow` is used without a null check** ([line 53](RideRules.kt#L53)) — this API can return `null` (e.g. if no window is currently active/accessible), and `root.findAccessibilityNodeInfosByText(...)` on a null `root` would throw a `NullPointerException`, crashing the event handler. This can happen transiently and often, since accessibility events fire frequently as the screen changes.
8. **No null/empty handling if the ride app's layout changes.** `readOffer` falls back to `""` for any view ID it can't find ([line 65](RideRules.kt#L65)), which then flows into `parseAmount("")` / `parseKm("")` — `parseAmount` returns 0 safely, but `parseKm("")` hits the meters branch, calls `"".toDouble()`, and throws. A ride-app UI update that renames/removes a view ID silently breaks this with a crash rather than a clear "can't read this offer" signal.
9. **No reuse of found nodes / no recycling.** `AccessibilityNodeInfo` objects obtained via `findAccessibilityNodeInfosByText`/`ByViewId` should generally be recycled (`.recycle()`) when done, especially in a handler that fires on every accessibility event; not doing so can leak and exhaust the node pool over a long driving shift, degrading or crashing the service over time.
10. **No debouncing.** `onAccessibilityEvent` re-evaluates and could re-tap "Accept" on every qualifying event fired for the same offer (screen redraws, minor UI updates, etc.) — not strictly a parsing bug, but a real risk of a duplicate/extra tap on the ride app's UI if the button is still present on a subsequent event.

### 4. Fixed `parseAmount` and `parseKm`

```kotlin
fun parseAmount(text: String): Int {
    // Strip the currency symbol and every thousands separator, keep digits and a decimal point.
    val cleaned = text.replace("₹", "").replace(",", "").trim()
    return cleaned.toDoubleOrNull()?.let { Math.round(it).toInt() } ?: 0
}

fun parseKm(text: String): Double {
    val t = text.lowercase().trim()
    return when {
        t.endsWith("kms") -> t.removeSuffix("kms").trim().toDoubleOrNull() ?: 0.0
        t.endsWith("km") -> t.removeSuffix("km").trim().toDoubleOrNull() ?: 0.0
        t.endsWith("m") -> (t.removeSuffix("m").trim().toDoubleOrNull() ?: 0.0) / 1000.0
        else -> 0.0
    }
}
```

- `parseAmount`: removes commas instead of splitting on them, and rounds instead of truncating.
- `parseKm`: handles both `"km"` and the plural `"kms"`, divides meters by **1000** (not 100), and uses `toDoubleOrNull()` everywhere so an unexpected format returns a safe `0.0` instead of crashing.
- (Not shown, but worth doing alongside this: guard `shouldAccept`'s division — e.g. `if (drop <= 0.0) return false` before computing `ratePerKm` — so a zero/invalid drop distance can never auto-qualify via `Infinity`.)

---

## listing_screen.dart (Flutter / Firestore)

### 5. "Hostel list is empty, but hostels are there." Why?

[Line 61](listing_screen.dart#L61): the query filters `.where('status', isEqualTo: 'Active')` —
capital **A**. The stored values are documented as lowercase (`"active"`, `"paused"`,
`"deleted"`). Firestore string equality is case-sensitive, so this query matches **zero**
documents even though thousands of `status: "active"` documents exist. Fix: query for
`'active'` (lowercase), matching the real stored value.

### 6. After fixing #5, the app crashes opening the list. Why? Which documents cause it?

Once the query actually returns the ~4,000 `active` documents, `Listing.fromDoc` runs on all of
them — including two categories of document that don't fit the model's assumptions:

- **Documents from ~2 years ago, created by an older app version, that predate the `rating`
  field** (added only 6 months ago). For these, `m['rating']` is `null`. `Listing.rating` is
  declared as a non-nullable `double`, and `m['rating']` is typed `dynamic`, so Dart doesn't
  catch this at compile time — it throws at runtime: *"type 'Null' is not a subtype of type
  'double'"*.
- **Documents where the admin panel saved `rent` with a decimal** (`4500.0`) instead of a
  whole number (`4500`). Firestore returns that field as a Dart `double`, but `Listing.rent` is
  declared as `int`. Assigning a `double` into the `int` field throws at runtime: *"type
  'double' is not a subtype of type 'int'"*.

Either kind of document, once it's actually returned by the (now-fixed) query, crashes
`Listing.fromDoc` and takes the whole screen down with it (there's no `try/catch` around the
mapping).

### 7. Other problems in this screen

- **No pagination/limit.** The query fetches *every* matching document (~4,000 and growing) on
  every screen open — slow, wastes mobile data, and costs more Firestore reads than needed.
  Should page with `.limit(...)` and load more on scroll.
- **No error handling.** `await ... .get()` has no `try/catch`; any Firestore error (offline,
  permission change, quota) throws unhandled and crashes the screen, with no retry/error UI.
- **No loading state.** Between `initState` firing `load()` and the data arriving, `items` is
  `[]`, so the screen renders a confusingly-empty list rather than a spinner.
- **`doc.data() as Map<String, dynamic>` is an unchecked cast** — if a document's data is ever
  `null` (edge case, but possible), this throws before `fromDoc` even gets to the field access.
- **`title` is also read with no null-safety** (`m['title']`) — an old document missing
  `title` would crash the same way `rating` does, just not mentioned in the given facts.
- **`rating`'s type doesn't reflect reality.** The model declares it non-nullable, but the data
  guarantees some documents won't have it. The type should be `double?`, with the UI showing a
  sensible fallback (e.g. "New" / no stars) instead of forcing every document to have a value
  that doesn't exist for a large, known subset of them.
- **Money field typed too strictly.** Given the admin panel is known to sometimes write
  decimals, `rent` should be parsed defensively from `num`, not assumed to always be `int`.
  (Same class of bug that caused the crash in #6 — fixing `rent` alone doesn't fix `rating`,
  and vice versa; both need the same defensive treatment.)
- **No `mounted` check before `setState`.** If the user navigates away while `load()`'s Firestore
  call is still in flight, the `await` resolves after the widget is disposed, and calling
  `setState` on a disposed `State` throws. Should guard with `if (!mounted) return;` before the
  `setState` call.
- **One-time `.get()`, not a live `.snapshots()` listener.** Not necessarily wrong, but means
  the list never updates if a listing's status changes while the screen is open — worth
  confirming this is the intended behavior rather than an oversight.
- **Hardcoded status string with no shared constant/enum**, which is exactly how the
  capitalization bug in #5 happened — a typo'd literal with no single source of truth for valid
  status values.

### 8. Fixed `Listing.fromDoc`

```dart
class Listing {
  final String id;
  final String title;
  final int rent;
  final String status;
  final double? rating; // not every document has one

  Listing({
    required this.id,
    required this.title,
    required this.rent,
    required this.status,
    this.rating,
  });

  factory Listing.fromDoc(DocumentSnapshot doc) {
    final m = doc.data() as Map<String, dynamic>? ?? {};

    final rentValue = m['rent'];
    final ratingValue = m['rating'];

    return Listing(
      id: doc.id,
      title: (m['title'] as String?) ?? 'Untitled',
      // rent may arrive as int or double (admin panel sometimes saves decimals) - normalize.
      rent: rentValue is num ? rentValue.round() : 0,
      status: ((m['status'] as String?) ?? 'unknown').toLowerCase(),
      // rating may be missing on older documents, or stored as int/double - normalize.
      rating: ratingValue is num ? ratingValue.toDouble() : null,
    );
  }
}
```

The UI (`build`) would also need a small follow-up change to handle `rating == null`, e.g.:
```dart
subtitle: Text('₹${items[i].rent} / month'
    '${items[i].rating != null ? ' · ⭐ ${items[i].rating}' : ''}'),
```

### 9. Renaming the Firestore field `rent` → `monthlyRent` on a live app with old versions still out there

You can never just rename it — old app versions in the wild will still read `rent` and would
break instantly. This needs a staged "expand → migrate → contract" rollout:

1. **Expand — dual-write.** Update every writer of this collection (admin panel, any backend
   scripts/Cloud Functions) to write **both** `rent` and `monthlyRent` with the same value on
   every create/update. Add a Firestore `onWrite` Cloud Function as a safety net that backfills
   `monthlyRent` from `rent` (or vice versa) if a writer ever forgets, so the two fields can
   never drift apart.
2. **Backfill existing data.** Run a one-time migration script over all ~4,000 existing
   documents, copying `rent` → `monthlyRent` so every document has both fields populated and
   matching, old and new.
3. **Ship a new app version that reads `monthlyRent`**, falling back to `rent` if
   `monthlyRent` is somehow missing (defense-in-depth during rollout). Keep writing both fields.
4. **Wait out the old-version tail.** Use existing app-version telemetry/analytics to track how
   many active sessions are still on versions that only know about `rent`. Don't proceed until
   that number is at (or near) zero, or until a "please update" prompt has pushed most stragglers
   forward — this can take weeks to months depending on how aggressively you push updates.
5. **Contract — stop writing `rent`.** Once confident no live reader still needs it, switch
   writers to populate only `monthlyRent`. Leave the old `rent` field on existing documents for
   a while longer as a safety buffer rather than deleting it immediately.
6. **Clean up.** Only after a further safe period (and ideally a final confirmation nothing
   reads `rent` anymore, via logging/analytics on reads if that's feasible) remove `rent` from
   documents, e.g. in a final migration pass.

The core discipline: never remove or stop writing the old field until you have evidence (not
just an assumption) that nothing live still depends on it.
