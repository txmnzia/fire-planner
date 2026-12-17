---
name: engine-development
description: How to work on the pure financial engine in js/engine.js — the purity contract, the gl/sc input shapes, the anatomy of project() and computeFireTarget(), who consumes their output, and the safe-change procedure. Load before editing js/engine.js (projection loop, FIRE targets, budgets, plan-vs-actual) or reviewing such a change. Load financial-invariants alongside — it is mandatory for any financial-logic change.
---

# Engine development (js/engine.js)

Read `CLAUDE.md` (iron rules) and load the `financial-invariants` skill first — this skill
explains the *code*; that one holds the correctness rules and the pre-merge checklist.
`AUDIT.md` is the list of bugs already made once; finding IDs (F1…, T4…) below refer to it.

## The purity contract

`js/engine.js` imports **nothing** and must never touch the DOM, `window`, `localStorage`,
or the shared `state` object from `js/state.js`. Every input arrives through three plain
objects: `gl` (globals), `sc` (scenario), `opts`. Every output is the return value.
Why: the engine runs under plain Node (`node --test tests/*.test.mjs`) with zero
dependencies — that is the only automated coverage the financial math has. A single DOM
reference makes the module unloadable in Node and silently kills the entire test suite's
grip on reality (CLAUDE.md iron rule 1). If a computation needs browser data (e.g.
net-worth history), the caller passes it in — see `buildPlanProj(sc, gl, history)`,
whose `history` parameter exists precisely to keep the engine pure.

## Input shapes

Built by `getGlobals()` / `getScenario()` in `js/inputs.js` — that file is the source of
truth for units. Rates arrive **already divided by 100** (decimals); money inputs are
**monthly, in today's euros** unless noted. Never divide a `gl` rate by 100 again.

`gl` (globals):

| Field | Unit / meaning |
|---|---|
| `currentAge` | years, derived from `dob` vs `baseYear` (`currentAgeFromDOB()`) |
| `invested` | EUR, investable portfolio today (`state.ibkrTotal`) |
| `cash`, `cashReturn` | EUR reserve outside the portfolio; decimal rate p.a. |
| `lifeExp`, `baseYear` | simulation ends at age `lifeExp`; year 0 of the plan |
| `yearElapsed` | v8.40: 0–1, how far into `baseYear` today (the portfolio's date) is; the first row only has `w = 1 − yearElapsed` of a year (absent = 0) |
| `spendNow`, `spendRet` | No longer read (v8.23: the Simple model is gone). Spending is `samPersonalNow/Ret`, `sharedNow`, `soloShared` (two-person) |
| `inflation`, `stockRet`, `bondRet` | decimals p.a.; returns are **geometric/CAGR** |
| `stockAlloc` | decimal stock share today (`1 − bondAllocNow/100`) |
| `bondAllocRet` | decimal bond share at retirement (glide-path endpoint) |
| `taxRate`, `residence` | decimal flat CGT rate on the gain part, from `COUNTRY_TAX` (`js/taxTable.js`, I13); per year via `taxRateAt(gl, yr)` |
| `gainFrac` | decimal 0–0.99, unrealized-gain share of the portfolio **today** — only the seed for cost basis (I1) |
| `pensionAmt`, `pensionAge`, `pension2Amt`, `pension2Age`, `pensionsMore` | EUR/month today's money, **net** (`pensionNet` in `getGlobals`); age each starts; `scGl` adds rights earned until the stop (`accruedPensions`) |
| `windfalls` | array of `{yr, amt}` — nominal EUR landing in calendar year `yr` |
| `wdMode`, `swr`, `guardCut` | `wdMode` always `'fixed'` since v8.38 (the `'swr'` branches are dormant, ENGINE.md 4.9); `swr` only sets your share-income for her share in retirement; `guardCut` = the bad-year guardrail cut (decimal, default 0.10) |
| `partnerInc`, `partnerRetAge`, `partnerPension`, `partnerPensionAge` | EUR/month; partner's own ages |
| `samPersonalNow/Ret`, `samPaysIn`, `partnerPaysIn`, `sharedNow/Ret`, `yearlyItems(Ret)`, `retMult` | your spending, one model (v8.8): your own, the joint account, yearly items, the change once you stop |
| `partnerAgeOff` | years; **partnerAge = yourAge + partnerAgeOff** (from `partnerBirthYear`, 0 if unset) |
| `propBuyYear`, `propPrice`, `propDownPct`, `propTxCostPct`, `propMortgageRate`, `propMortgageTerm`, `propRentSaved` | property model; pcts/rates are decimals; rent saved is EUR/month today's money |
| `childBirthYear`, `childCostYearly` (EUR/**year**), `childCostUntilAge`, `childMaternityMonths`, `childMaternityIncome` (EUR/month) | child model |

`sc` (one of five scenarios): `id` (1–5), `retAge`, `income` (EUR/month take-home,
`baseIncome`), `payChanges` (`[{from, to, amt, gross}]`, the latest started wins),
`rentMoves`/`residence` (plans switched on for it), and the feature
flags `hasPartner`/`hasProp`/`hasChild` (from `features` in `js/state.js` — the partner/
property/child *parameters* are global; the flags decide per-scenario whether they apply).

## Anatomy of `project(sc, gl, opts)`

One loop over calendar years `loopStart..baseYear + (lifeExp − currentAge)`. Everything
keys off `t = yr − gl.baseYear`, `age = currentAge + t`, `infl = (1+inflation)^t` —
even in anchored mode, so inflation always compounds from `baseYear`.

Per-iteration, before the branch: the glide-path stock fraction `sf` and return `r`
(overridden by `opts.returnSeq[t]` when Monte Carlo injects a path — blended by `sf`,
see the `monte-carlo` skill); `gainFracAtRet` is captured from the tracked cost basis on
the first iteration with `yr >= retYear`, *before* that year's transactions; windfalls
for the year are summed; a `row` object is initialised.

**First row (v8.40):** `w = 1 − gl.yearElapsed` for `yr === baseYear` (not anchored),
else 1. Growth uses `rY = (1+r)^w − 1`, cash `(1+cashReturn)^w`, and every yearly flow
(pay, spending, child, loan, ownership, rent saved, pensions, the budget; `scaleTp` for
the partner) × `w`; a purchase or a windfall counts in full. The German fund tax is
priced for the whole year on an estimate of the 1 January value.

**Accumulation branch (`yr < retYear`):** pay = `payIncomeAt(sc, yr)×12×infl` (the latest
started pay change, else `sc.income`), adjusted by `incomeInYear()` for your parental
leave (inflation-adjusted — F10). Alone: spending = `soloSpend(gl, false, yr)×12×infl`
+ child − rent saved + loan + ownership + purchase. With the partner: `twoPersonCost`
gives your cost after her contribution (her income only sets her share, never your
income). `netFlow` lands on the portfolio after growth; a negative net flow is a sale
taxed on its gain part (I2c), overflowing into `cashVal` and then `infeasibleYear` (I5).
Cost basis: positive `netFlow` and windfalls add at full value; a sale reduces it
proportionally (I7). In anchored mode, `pastOverride()` replaces pay/spending with real
history for years before `baseYear`.

**Retirement branch (`yr >= retYear`):** grows the portfolio first
(`portAfterGrowth`), recomputes `gainFracNow` from tracked basis, derives
`netFrac = 1 − gainFracNow×taxRateAt(yr)`. Builds the year's `budget` (same composition
as `yearOneBudget`, I2; with the partner `twoPersonCost(...).samCost`) and records it as
`row.budgetFull`; `otherInc` = your pensions only. Then (fixed, the only live branch):
`row.wrNeed = (budget − otherInc)/w ÷ (portfolio + cash at the start)`; with
`opts.guardWR0 > 0` (Monte Carlo only), `wrNeed > 1.2 × guardWR0` and 15+ years left,
the living part of the budget is cut by `gl.guardCut` (`row.guardCut`).
`needNet = budget + purchaseCost − otherInc`; if positive, sell `needNet/netFrac`; if
negative the surplus is reinvested (I6). A `gross` exceeding `portAfterGrowth` drains
cash; once cash is gone the unpaid part is `row.shortfall` and `infeasibleYear` is set.

**Outputs:** `years[]`, `values[]` (**start-of-year** net worth `portfolioBefore +
cashBefore`; `values[0]` is at the portfolio's date, `values[k≥1]` on 1 January; the
last year's end state exists only in `finalNetWorth` — test both, T4), `fireNums[]`,
`allocations[]` (stock % per year), `rows[]` (per-year ledger — ENGINE.md 4.8),
`retYear`, `gainFracAtRet`, `infeasibleYear`, `finalNetWorth`, `yearElapsed`, and the
DCF `fireTarget` priced after the loop with `taxMultRet` (`fireTargetAdj` equals it).

**Anchored / plan-vs-actual mode:** `opts.startPort` + `opts.startYear` re-base the loop
at a past net-worth snapshot (treated as all-portfolio, cash 0, full first year) and
`opts.history` supplies real past income/spending overrides. `buildPlanProj(sc, gl,
history)` wraps this (returns `null` without a pre-`baseYear` snapshot); it is only the
fallback when the plan version has no frozen path (`js/ui/planLine.js`).

## Anatomy of `computeFireTarget(fromAge, sc, gl, taxMult, opts)`

Returns 0 when `fromAge >= lifeExp`. `taxMult` is a **parameter**: `project()` passes
`taxMultRet` (from `gainFracAtRet`) — the function itself never picks a gain fraction
(I1). The live path (fixed) sums year by year (`dcfLoop`; with the partner
`partialTargetTwo`): each year's net need (alone: spending − pensions, + health, child,
loan, ownership − rent saved; partner: `selfFundedCost(...).samCost − pensions`) ×
`tmAt(k+1)` (the rising gain fraction, the rate where you live that year) ÷
`(1+rFrom)^(k+1)`, plus a home bought at or after the stop. `opts.closedForm` keeps the
pre-v8.5 annuity form for the equivalence test only. Windfalls appear nowhere here — by
design (I8). The `wdMode === 'swr'` branches are dormant.

## Who consumes `project()` — change it and you change all of them

`js/recalc.js` `recalc()` runs it for all five scenarios and fans the results out to:
`renderSummaryTiles` (v8.32: the only results view) via `computeCardMetrics` (`js/ui/cards.js`),
`buildChart`/`buildFlowChart` (`js/ui/charts.js` — `values`, `fireTarget`, `rows`,
`retYear`), `renderTable` (`js/ui/table.js` — every `rows[]` field plus `values` and
`allocations`). `mcRunScenario` in `js/montecarlo.js` calls it once for the plan and
once per simulated path (`opts.returnSeq`, `opts.guardWR0`), for every candidate stop
age of `mcFindStopAge`; `with90` (cards.js) reads `values` at the 90% age.
There is no engine change that affects "just one tab". Run the agreement-matrix grep
from `financial-invariants` before and after.

## How to make a change safely

1. **Baseline.** Run the "Quick numeric self-check" snippet from `financial-invariants`
   and record `fireTarget`, `gainFracAtRet`, `finalNetWorth`, `infeasibleYear`, `budget`
   (verified at v8.40: 1,023,145 / 0.459 / 1,142,557 / null / 41,991).
2. **Change**, keeping `yearOneBudget` and the retirement-branch `budget` in lockstep
   (I2), new flows through the deficit chain (I5) and cost basis (I7), inflation applied
   (I10), partner ages offset (I9/F11).
3. **Explain every delta.** Re-run the baseline; each number that moved must be
   explainable from the change, with rough magnitude. An unexplained move in
   `gainFracAtRet` or `budget` means a broken invariant.
4. **Tests.** Add a hand-computed expectation to `tests/engine.test.mjs`
   (fixtures `makeGl`/`makeSc` there mirror `getGlobals()`/`getScenario()`), then
   `node --test tests/*.test.mjs` and `for f in js/*.js js/ui/*.js; do node --check "$f"; done`.
5. **Run the `financial-invariants` pre-merge checklist** and update README.md's
   calculation-logic sections in the same commit (CLAUDE.md iron rule 8).
