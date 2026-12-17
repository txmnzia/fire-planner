---
name: testing-and-ci
description: How to write, extend, and run tests for the FIRE planner and how CI works. Load before adding or modifying anything in tests/, before changing .github/workflows/ci.yml, when a financial bug fix needs its mandatory regression test, or when deciding whether some logic can be unit-tested under Node at all. Covers the zero-dependency node:test setup, the makeGl/makeSc fixture contract, hand-computed expectations, tolerance and property-test styles, and what is and is not testable without a browser.
---

# Testing and CI

## Running

```sh
node --test tests/*.test.mjs                              # all tests (Node ≥ 20; CI uses 22)
for f in js/*.js js/ui/*.js; do node --check "$f"; done   # syntax check (CI runs both)
```

Current state (verified, v8.0): **251 tests, all pass**: 31 in `tests/engine.test.mjs`,
9 in `tests/montecarlo.test.mjs`, 195 in `tests/golden.test.mjs` (the v8 golden master:
96 cases (v8.23: one partner model; originally 192 frozen from the v7.3 engine) in `tests/fixtures/v8-golden.json`, built from
`tests/golden-cases.mjs`, plus purity and determinism), 8 in `tests/scenarioGrid.test.mjs`
(grid cells = `computeCardMetrics`), 8 in `tests/markup.test.mjs` (unique ids, every
`SYNC_FIELDS` id has an input, every inline handler is on `window`, grid rows have five
cells). `tests/fixtures/simple-mode-snapshot.json` freezes simple-mode `project()` output
(regression for the two-person model).

**Golden master rule (v8):** increments that only reorganise inputs must leave
`v8-golden.json` untouched. A deliberate calculation change regenerates it with
`node tests/tools/gen-golden.mjs` in its own commit, and the commit message says what
moved and why.

There is no package.json and no test framework. Tests use only `node:test` and
`node:assert/strict`. **Never add a framework, an npm dependency, or a build step** —
the zero-dependency property is what lets the pure engines run identically in the
browser and under Node.

## Layout and naming

- Test files: `tests/<module>.test.mjs`, one per pure engine
  (`engine.test.mjs`, `montecarlo.test.mjs`). New pure logic gets a test in the
  matching file, or a new `tests/*.test.mjs` (the glob picks it up in CI automatically).
- Imports: `import test from 'node:test'; import assert from 'node:assert/strict';`
  then named imports from `../js/engine.js` / `../js/montecarlo.js`.

## The makeGl / makeSc fixture contract

Both test files define `makeGl(over = {})` and a scenario fixture mirroring **exactly**
what `getGlobals()` / `getScenario()` in `js/inputs.js` produce: rates already divided
by 100 (`inflation: 0.02`, `guardCut: 0.10`, `taxRate: 0.30`), monthly today's-money
amounts (`samPersonalNow: 1200`), `invested` carrying the portfolio, `partnerAgeOff`
instead of a birth year, `windfalls` as `[{yr, amt}]`. `tests/golden-cases.mjs`
(`baseGl`/`baseSc`/`goldenCases`) holds the shared golden shapes. Note: `makeGl()` and
`baseGl()` still default to `wdMode: 'swr'` for the golden master; the app always runs
`'fixed'` (v8.38), so a test of current behaviour passes `wdMode: 'fixed'`.

**Rule: if you add or rename a field in `getGlobals()`/`getScenario()`, extend `makeGl`
in BOTH test files (and `makeSc` in `engine.test.mjs`) in the same commit.** The engines
read `gl.newField` as `undefined` otherwise — tests keep passing against a stale input
shape and silently stop covering the code path you added. There is no shared fixture
module; the duplication between the two files is deliberate (each file stays runnable
standalone) but it means two places to update.

**Shared state (audit 2026-12-17 T1):** import `state` from `./appState.mjs`, never
from `'../js/state.js'`. Node keys modules by URL, and every app module imports
`state.js?v=…`; the plain import is a different, unused object.

**Today (v8.40):** `gl.yearElapsed` absent = 1 January, so every existing fixture keeps
full first years. A change to the first year is tested in `tests/yearElapsed.test.mjs`.

Variations are expressed as overrides, never by mutating: `makeGl({ wdMode: 'fixed' })`,
`makeSc({ retAge: 33, hasPartner: true })`.

## What a good engine test looks like here

**1. Hand-computed closed-form expectation, shown in a comment.** The expected value is
derived independently of the code under test. Real examples from `tests/engine.test.mjs`:

```js
test('mortgageAnnual: standard annuity payment for 3.5% / 25y', () => {
  const gl = makeGl();
  const principal = 350000 * 0.8, mr = 0.035 / 12, nm = 300;
  const expected = principal * mr * Math.pow(1 + mr, nm) / (Math.pow(1 + mr, nm) - 1) * 12;
  assert.ok(Math.abs(mortgageAnnual(gl) - expected) < 1e-6);
});

// tests/yearElapsed.test.mjs (v8.40): a quarter of the year left
test('first year from 1 October: a quarter of the growth and of the savings (hand-computed)', () => {
  const p = project(sc, gl({ yearElapsed: 0.75 }));
  // 100,000 × 1.10^0.25 = 102,411.38, + 6,000 saved; cash 10,000 × 1.02^0.25 = 10,049.63
  assert.ok(Math.abs(p.values[1] - (102411.38 + 6000 + 10049.63)) < 1);
});
```

Never compute the expectation by calling the function under test, and never paste in a
magic number the code produced ("golden" values lock in bugs).

**2. Tolerance style.** Floating-point comparisons use
`assert.ok(Math.abs(a - b) < eps)` with `eps` between `1e-6` and `1e-12` depending on
how much arithmetic accumulates. Use exact `assert.equal` only when the function's
contract is exact: integer outputs (`computeFireTarget` ends in `Math.round`), degenerate
closed forms (`annuityPV(100, 0.03, 0.03, 12)` is exactly `1200`), or counts/lengths.
Statistical MC assertions use wide tolerances with a message
(`assert.ok(Math.abs(gs - 0.07) < 0.01, \`stock geo-mean ${gs} not ≈ 0.07\`)`).

**3. Determinism.** Same inputs twice must produce identical output:
`project()` is compared with `assert.deepEqual(p1.values, p2.values)`; Monte Carlo is
deterministic only for a fixed `cfg.seed` (see the determinism tests in
`tests/montecarlo.test.mjs`). Any new randomness must be driven by
the seeded `mulberry32` PRNG, and a determinism test added.

**4. Property-style tests** for shapes and orderings rather than exact values:
- percentile ordering: `p10 ≤ p50 ≤ p90` at every year of the MC bands;
- non-negativity: `p1.values.every(v => v >= 0)`;
- array alignment: `MC_HIST_STOCK.length === MC_HIST_BOND.length`; the projection
  horizon `values.length === gl.lifeExp - gl.currentAge + 1`;
- risk monotonicity: a later stop age never raises `badCase` on the same paths;
- ledgers per golden household (`tests/consistency.test.mjs`).

## The regression-test rule

**Every financial bug fix ships, in the same commit, with a regression test whose
expected value is computed by hand** and whose comment cites the AUDIT.md finding. If
you can't hand-compute the exact value, assert the invariant that was violated.
Template (the guardrail, audit 2026-12-17 F2; runs and passes in
`tests/montecarlo.test.mjs`):

```js
test('guardrail (hand-computed): cut when the withdrawal rate is 20% above the first year\'s, not in the last 15 years', () => {
  // €1,000,000, €40,000 a year, no growth: the plan's rate is 4.0%. −30% in 2026:
  // 1 Jan 2027 = 700,000 − 40,000 = 660,000 → 6.06% > 4.8% → cut 10% of 40,000.
  const bad = project(gkSc, gk(), { returnSeq: seq, guardWR0: 0.04 });
  assert.equal(bad.values[1], 660000);
  assert.equal(bad.rows[1].guardCut, 4000);
  // 2027..2041 cut (15 years at 36,000): 1 Jan 2042 = 660,000 − 15 × 36,000 = 120,000
  assert.equal(bad.values[16], 120000);
});
```

## What is NOT unit-testable (and the one exception)

The `js/ui/` renderers, `js/inputs.js` form readers, and `js/sync.js` need a real DOM /
`localStorage` — there is no browser test harness and no jsdom (zero deps). **Keep
logic out of them**: computation belongs in `js/engine.js` / `js/montecarlo.js`, or in
`computeCardMetrics(sc, gl, proj)` in `js/ui/cards.js`.

`computeCardMetrics` is the exception, verified to work: `js/ui/cards.js` imports
`el`/`eur` from `js/util.js`, `state` from `js/state.js`, `getScenarioName` from
`js/inputs.js`, and engine functions — but none of those modules touch `document` at
module-evaluation time, so `import('./js/ui/cards.js')` succeeds under Node and
`computeCardMetrics(sc, gl, proj)` runs (it never calls `el()`). Two caveats when
testing it: it reads the shared `state.nwHistory` (import `state` and set/reset it
around the assertion, through `./appState.mjs`), and its sibling render functions in the same file DO need the
DOM — call only `computeCardMetrics` and the `*RowHTML` helpers. If a future edit adds
a DOM call to it, move that call out — Node-testability of the card numbers is worth
protecting. Everything else in `js/ui/` is verified manually in the browser
(`python3 -m http.server 8000`; see the `release-checklist` skill).

## CI anatomy

`.github/workflows/ci.yml` — one job, runs on every push to `main` and on all PRs:
1. checkout + `actions/setup-node@v4` with Node 22;
2. `for f in js/*.js js/ui/*.js; do node --check "$f"; done` — catches syntax errors in
   DOM modules the tests can't load (a broken `js/ui/*.js` otherwise ships silently,
   and merging to main deploys it);
3. `node --test tests/*.test.mjs`.

New top-level js directories must be added to the syntax loop (in CI **and** in the
CLAUDE.md command). Local pre-commit equivalent, run before every commit:

```sh
for f in js/*.js js/ui/*.js; do node --check "$f"; done && node --test tests/*.test.mjs
```

## Coverage priorities for new tests

Highest-value gaps, in order:
1. **`project()` retirement-branch behaviours** — surplus reinvestment (I6), the
   deficit chain portfolio → cash → `infeasibleYear` (I5), her income never your income
   (I9), the first-row weight with a partner (`scaleTp`).
2. **`computeFireTarget`** — the DCF with a stop in the current year (it counts a full
   first year), windfall independence (I8 — the target still moves slightly via
   `gainFracAtRet`, so assert on the credit logic, not raw equality).
3. **MC** — `mcRiskStats` edge cases (cut + shortfall at exactly 10%), `mcFindStopAge`
   when `fromAge` already passes.
4. **`computeCardMetrics`** — `fireShown`/`wr90` from `with90`, `progressNow`.

**Test the live mode**: the app only runs `wdMode: 'fixed'` (v8.38). The golden master
still runs both, so a change that touches shared code must keep the 64 `'swr'` cases
passing too, until the dormant branches are removed (ENGINE.md 4.9).
