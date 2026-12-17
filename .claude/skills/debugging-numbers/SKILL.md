---
name: debugging-numbers
description: Decision procedure for investigating "this number looks wrong" or "two views disagree" in the FIRE planner — reproduce in Node without the browser, trace the projection year via proj.rows[], compare consumers, and match symptoms against the catalogue of classic root causes (gain fraction, inflation, off-by-one, units, staleness). Load whenever a displayed figure is suspect, inconsistent between cards/charts/table/Monte Carlo, or changed unexpectedly.
---

# Debugging numbers

Prime directive (CLAUDE.md): **a wrong number is worse than a crash** — one real person
makes retirement decisions from this app. Second directive (AUDIT.md T8): when two views
disagree, the fix goes in the **shared source function** (`yearOneBudget`,
`computeCardMetrics`, `project`, …) — never patch the discrepancy inside one renderer.
The duplicated-display-math era already caused drift once; do not restart it.

## The decision procedure

**1. Identify the quantity.** Find it in the agreement matrix of the
`financial-invariants` skill (retirement budget, gain fraction at retirement, the FIRE
number shown vs the DCF one, the stop age shown, card metrics, net-worth path, risk
figures). That names its single source function and
every consumer that must agree. If it's not in the matrix, trace the on-screen value
back through `js/ui/*` until you hit an engine output or a `computeCardMetrics` field.

**2. Reproduce in Node — no browser.** The engine is pure; if the wrong number comes
from `js/engine.js` or `js/montecarlo.js` you can reproduce it headlessly. Use the
`baseGl`/`baseSc` fixtures from `tests/golden-cases.mjs` (or `makeGl`/`makeSc` in `tests/engine.test.mjs`) (they mirror
`getGlobals()`/`getScenario()` in `js/inputs.js`), overriding only the fields that match
the user's report. The `financial-invariants` "Quick numeric self-check" snippet is the
ready-made harness. If the number reproduces here, it's engine logic; if not, the bug is
in input reading, persistence, or a renderer — go to "When the browser IS needed".

**3. Trace the specific year via `proj.rows[]`.** Index by `yr − gl.baseYear` (same
index as `values[]`, `years[]`, `fireNums[]`, `allocations[]`). Fields (all rounded
EUR/year except `cashVal`):

| Field | Meaning |
|---|---|
| `yr`, `age`, `phase` | calendar year, your age, `'acc'` or `'ret'` |
| `portReturn`, `cashReturn` | this year's growth on start-of-year portfolio / cash (row 0: only the part of the year after today, v8.40) |
| `windfall`, `vorabTax` | lump sum landing this year; German yearly fund tax |
| `income` | accumulation: your take-home (her pay is never your income); retirement: 0 |
| `spending` | living costs before child/loan/ownership/rent saved (alone `soloSpend`; partner own + shared − child − loan − ownership + rent saved, before her contribution); retirement adds health |
| `netFlow`, `sold`, `taxPaid` | accumulation: saved (+) or sold (−); a sale's gross and its tax |
| `pension` | your pensions (net), annual nominal; `partnerPension` is always 0 |
| `withdrawal`, `taxPaid` | retirement: gross sold; `gross × gainFracNow × taxRate` |
| `budgetFull`, `wrNeed`, `guardCut` | retirement: the budget before any cut; the withdrawal rate (need per year ÷ money at the start); the guardrail cut (Monte Carlo histories only) |
| `shortfall` | net € that could not be paid once portfolio and cash were gone |
| `childCost`, `mortgagePayment`, `ownership`, `rentSavings`, `extraCost` | add-on flows; `extraCost` = one-time purchase (your part) |
| `partnerContrib`, `partnerShare`, `partnerIncome` | partner scenarios: her contribution and share, her income |
| `cashVal` | cash at the **start** of the year (unrounded) |

`rowCost(row)` is "your cost in this row" for every display (ENGINE.md 4.8).

Remember: `values[i]` is **start-of-year** net worth (portfolio + cash before growth);
`values[0]` is at the portfolio's date (`proj.yearElapsed` into the first year, v8.40);
the final year's outcome exists only in `finalNetWorth` (T4).

**4. Compare consumers one by one.** Recompute the quantity from the engine output by
hand, then diff each consumer against it: `computeCardMetrics` (`js/ui/cards.js` — feeds
both scenario cards and summary tiles), `buildChart`/`buildFlowChart`
(`js/ui/charts.js`), `renderTable` (`js/ui/table.js`), MC tiles (`js/ui/mcTab.js`). The
first consumer that disagrees with the shared source is where the bug lives — and per
T8 the fix is to make it *consume* the source, not to adjust its local math.

## Classic root causes — symptom table

Every row was a real audited bug (IDs → AUDIT.md) or a recurring near-miss.

| Symptom | Root cause | Check |
|---|---|---|
| Target/income off by 8–18%, worse for longer horizons | Today's `gl.gainFrac` used for a retirement-era quantity (F1, F4, T6) | grep the code path for `gl.gainFrac` — only the cost-basis seed may use it; everything else uses `proj.gainFracAtRet` or in-loop `gainFracNow` |
| Value drifts ~2%/yr low vs expectation; exact in year 0 | Missing `× infl` on a today's-money input (F10, I10) | every `gl.*` money field used in year `t` needs `Math.pow(1+gl.inflation, t)` |
| Partner income/pension starts or stops in the wrong year | Compared `age` instead of `age + gl.partnerAgeOff` (F11), or partner salary dropped at *your* retirement (F2) | grep `partnerRetAge\|partnerPensionAge` — every comparison must add `off` |
| Depletion wrong only in the final year; "NW at retirement" looks stale | `values[]` are start-of-year; end state only in `finalNetWorth` (T4) | any depletion check must test both; retirement-year NW is pre-growth by design |
| Plan absorbs a huge outflow (e.g. €112k property year) with no warning | A bare `Math.max(0, …)` clamp swallowed a deficit instead of the cash→`infeasibleYear` chain (F5, I5) | trace the overflow: portfolio → cash → `infeasibleYear` set |
| Off by ~12× | Monthly input used as annual or vice versa | form fields are EUR/**month** (except `childCostYearly`); engine internals are EUR/**year** — the conversion is `×12` exactly once |
| Off by ~100× | Rate not divided by 100, or divided twice | `getGlobals()` already returns decimals; engine code must never `/100` |
| MC range/tiles contradict freshly-changed inputs | A result from an older input generation shown as current (T5) | `recalc()` must call `markMcStale()` before drawing and `scheduleMcRun()` after; results are keyed by `gen` in `js/ui/mcTab.js` and dim ("Working out the 90% stop ages…") until they match |
| Output responds to a field the user can't see | Hidden input still driving the calc (F8, I11) | check `index.html` visibility vs what `getGlobals()` reads (`swr` is the one hidden input still read: her share in retirement) |
| Stop ages a year too early late in the year; first-year growth looks like a full year | `gl.yearElapsed` missing or 0 (F1 of audit 2026-12-17) | `getGlobals().yearElapsed` should be the portfolio date's fraction of `baseYear`; a new yearly flow in `project()` not scaled by `w` |
| Tile FIRE number ≠ Explanation / saved-version FIRE number | Not a bug: the tile shows `fire90` (portfolio at the 90% age), the others the DCF `fireTarget` | ENGINE.md 5.2 |
| Stop age flips by a year after an unrelated tiny change | The 90% age is a step on a noisy estimate (audit 2026-12-17 F4) | print `shortRate` at that age and the one before; within ~1 point of 10% = noise |

## Worked example — hand-verify the budget and the first retirement year

Golden fixture `baseGl({wdMode:'fixed', partnerModel:'two', guardCut:0.1})`,
`baseSc({retAge:50})`: alone, currentAge 35, stop at 50 → row 15 (2041),
`infl = 1.02^15 = 1.345868`. All figures were computed by running the engine (v8.40).

**Budget:** `soloSpend(gl, true, 2041) = 2,600`/mo → `2,600 × 12 × 1.345868 = €41,991`
= `yearOneBudget(50, sc, gl)` = `rows[15].budgetFull` = `rowCost(rows[15])`.
**Sale:** no pension at 50, so the net need is 41,991; `withdrawal 49,172`,
`taxPaid 7,181` (= 49,172 × gainFracNow × 30%, gain fraction ≈ 0.487 after that year's
growth). **Withdrawal rate:** `wrNeed = 41,991 / 1,175,901 = 3.57%` (`values[15]`).
**DCF FIRE number:** 1,023,145 < 1,175,901, so this stop age is funded at average
markets. Verify:

```sh
node -e "
Promise.all([import('./js/engine.js'),import('./tests/golden-cases.mjs')]).then(([E,G]) => {
  const gl = G.baseGl({ wdMode:'fixed', partnerModel:'two', guardCut:0.1 }), sc = G.baseSc({ retAge: 50 });
  const p = E.project(sc, gl), r = p.rows[15];
  console.log({ budget: Math.round(E.yearOneBudget(50, sc, gl)), budgetFull: r.budgetFull,
    rowCost: E.rowCost(r), withdrawal: r.withdrawal, taxPaid: r.taxPaid,
    wrNeed: +r.wrNeed.toFixed(4), valueAtStop: Math.round(p.values[15]), fireTarget: p.fireTarget });
});"
```

Adapt the same pattern for any suspect year: print `p.rows[yr − gl.baseYear]` and
rebuild the arithmetic from ENGINE.md section 4.

## When the browser IS needed

Node can't reproduce bugs in **input reading** (`js/inputs.js` reading the DOM — wrong
element id, radio default, `optVal` returning null), **persistence** (`js/sync.js` — value resets on reload usually means a field missing from `SYNC_FIELDS`,
T2), or **rendering** (a renderer displaying the right number wrongly). Then:

1. `python3 -m http.server 8000` from the repo root (ES modules don't load over
   `file://`), open `http://localhost:8000`.
2. In the console, compare the three layers: what the form holds
   (`document.getElementById('samPersonalNow').value`), what the engine receives —
   recompute via the modules **with the app's `?v=`** (a module URL without it is a
   separate copy with an empty `state`): `const v = document.querySelector('script[type=module]').src.split('?v=')[1];
   const {getGlobals} = await import('./js/inputs.js?v=' + v); getGlobals()` — and
   what was persisted:
   `JSON.parse(localStorage.getItem('fire_state'))`. The layer where the value first
   goes wrong is the bug's home.
3. Last-computed engine outputs are kept on the shared state for inspection:
   `const {state} = await import('./js/state.js?v=' + v); state.lastProjs[0].rows[10]`.
4. To test first-visit behaviour (empty form, nothing saved until an edit):
   `localStorage.removeItem('fire_state')` and reload.

## Closing the investigation

Once found: fix the shared source (T8), add a regression test with a **hand-computed**
expectation to `tests/*.test.mjs`, run `node --test tests/*.test.mjs`, and walk the
`financial-invariants` pre-merge checklist. If the "wrong" number turns out to be a
documented deliberate choice (DCF vs 90% FIRE number I4, windfall-free target I8,
conservative bond caveat), do not "fix" it — point the user at the documentation.
