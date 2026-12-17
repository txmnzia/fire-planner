---
name: financial-invariants
description: The non-negotiable correctness rules for ALL financial logic in the FIRE planner. Load before changing anything in js/engine.js, js/montecarlo.js, js/ui/cards.js, or any code that computes FIRE targets, budgets, withdrawals, tax, income, or projections — and before reviewing such a change. Every rule here exists because its violation was a real audited bug.
---

# Financial invariants

This app produces numbers a real person uses for retirement decisions. Every invariant
below was violated at least once (see `AUDIT.md`, findings F1–F11 / T1–T8) and fixed in
v6.5. Your job is to not reintroduce them. When your change conflicts with one of these
rules, the rule wins until the user explicitly decides otherwise.

## Conventions (get these right before writing any code)

- **Units.** Form inputs are **monthly, in today's money** (`samPersonalNow`,
  `samPaysIn`, `pensionAmt`, `partnerInc`, …; `childCostYearly` and `grossNow` are per
  year; windfalls are nominal € of their year). Engine internals are **annual, nominal (future) euros**. The
  conversion is always `monthly × 12 × infl` where `infl = (1+gl.inflation)^t`.
  Rates in `gl` are decimals (`getGlobals()` divides by 100); never divide again.
- **Time.** `t = yr − gl.baseYear`. `age = gl.currentAge + t`. Inflation compounds from
  `baseYear`, never from an arbitrary year. Retirement year:
  `retYear = baseYear + (sc.retAge − currentAge)`.
- **Today is part-way through `baseYear` (v8.40, audit 2026-12-17 F1).** `values[0]`
  is the portfolio at the date of the portfolio figure, `gl.yearElapsed` (0–1) into
  `baseYear`; the first row's growth is `(1+r)^w − 1` and every yearly flow × `w`
  (`w = 1 − yearElapsed`; one-offs such as a purchase or a windfall in full); `values[k
  ≥ 1]` are 1 January. Any new yearly flow in `project()` must be scaled by `w` in the
  first row, or late in the year it counts a year that already happened (up to a year
  too early on every stop age). `yearElapsed` absent or 0 = the pre-v8.40 behaviour
  (the golden master).
- **Partner time.** The partner has their own age: `partnerAge = age + gl.partnerAgeOff`
  (offset derived from `partnerBirthYear`; 0 when unset). Every comparison against
  `partnerRetAge` / `partnerPensionAge` must use `age + off`, never `age` (was F11).
- **Portfolio vs cash.** `gl.invested` is the investable portfolio; `gl.cash` is a
  separate last-resort reserve earning `cashReturn`, drawn only once the portfolio is
  empty. Net worth = portfolio + cash.
- **`proj.values[]` are start-of-year** net worth. The end state of the final year lives
  only in `proj.finalNetWorth`. Any survival/depletion check must test **both** (was T4).
- **Return inputs are geometric (CAGR).** The deterministic tabs compound them directly;
  Monte Carlo recentering anchors the *geometric* mean multiplicatively. Never recenter
  by shifting the arithmetic mean — that compounds ~σ²/2 below the input (volatility
  drag) and silently contradicts the other tabs (was F6).

## The invariants

**I1 — Tax gross-up, always, with the right gain fraction.**
Converting a net (after-tax) need into a gross withdrawal always uses
`netFrac = 1 − gainFrac × gl.taxRate`, i.e. `gross = net / netFrac`, clamped via
`Math.max(0.001, …)`. The gain fraction is:
- inside the projection loop: `gainFracNow`, recomputed from the tracked cost basis
  each year;
- for the FIRE target, Coast number, and scenario cards: `proj.gainFracAtRet`, the
  fraction the loop tracked to the retirement year.
`gl.gainFrac` (today's value) is only ever the *seed* for the initial cost basis.
Fixed-mode (DCF) targets go one step further since v8.5: a sale k years into
retirement uses `taxMultAfter(taxMultRet, taxRate, r, k+1)`, because growth keeps
raising the gain fraction of what is left. A flat gross-up over decades understated
the target by up to ~15% (households "funded" that ran dry).
Using today's fraction for a retirement-era quantity was bugs F1, F4 and T6 —
it understates targets and overstates card income by 8–18%.

**One partner model (v8.8/v8.23):** her money is never your income. With a partner
your cost comes from `twoPersonCost` (projection) / `selfFundedCost` (FIRE target): her
share of the shared costs follows what she pays in today, else both incomes pro rata.
Without her, your cost is `soloSpend` (own + 70% of the joint costs and rent). `spendNow`,
`spendRet` and `partnerSpendMult` are not read.

**One withdrawal logic (v8.38):** a fixed real budget; sell what is needed after tax.
`gl.wdMode` is always `'fixed'`. The `'swr'` branches in `engine.js`, `cards.js`,
`explanation.js` are unreachable (ENGINE.md 4.9) and are only exercised by the golden
master and a few tests; do not add features to them.

**I2 — The retirement budget is defined once.**
`yearOneBudget(fromAge, sc, gl)` in `js/engine.js` is the definition of the annual
retirement budget at a stop age: alone, `soloSpend(retired) × 12 × infl + health +
child (net of benefit) + loan + ownership − rent saved`; with the partner,
`selfFundedCost(...).samCost`. The retirement branch of `project()` builds the identical
composition per year (variable `budget`, recorded as `row.budgetFull`), and
`rowCost(row)` is the one "your cost in a row" for every display and Monte Carlo
(`budgetYear`). If you add a budget component, it goes into `yearOneBudget`, the
`budget` expression in `project()`'s retirement branch, the DCF (`computeFireTarget`)
and `rowCost` in the same commit (tested: `yearOneBudget` equals the first retirement
row at the FIRE number, `tests/consistency.test.mjs`).

**I2c — Every sale pays tax (v8.24, audit 2026-11).** A negative net flow before the
stop age is a sale grossed up by the gain fraction (`row.sold`, `row.taxPaid`). Checked
for every golden household in `tests/consistency.test.mjs` — extend that file, don't
fork it.

**I3 — The plan spends a fixed real budget and can run out; the risk is the
shortfall.** The plan (`project()` without options) never cuts and assumes average
returns. Monte Carlo replays retirement with historical returns and the bad-year
guardrail (v8.40: cut living costs by `guardCut` when the withdrawal rate is 20% above
the plan's first-year rate, not in the last 15 years). The only risk quantity is
`row.shortfall` (what cannot be paid once portfolio and cash are gone), summarised by
`mcRiskStats` (three figures). With a fixed budget a "short year" is in practice a year
after the money ran out; say so in any wording (audit 2026-12-17 F3). Never present the
plan's average-markets age as safe: the stop age shown is the 90% one
(`mcFindStopAge`).

**I4 — Two FIRE numbers, one shown.** The DCF number (`proj.fireTarget`) prices every
future year's net need at average returns; it sets the average-markets stop age, the
Coast number and the saved versions' figure. The tiles show `fire90` (the portfolio the
plan has at the 90% age, `with90`) once known. Neither credits windfalls (I8); pensions
count only in the years they flow.

**I5 — Deficits never vanish.**
Whenever an outflow exceeds the portfolio, the overflow chain is:
portfolio → floor at 0 → draw the remainder from `cashVal` → if cash goes negative,
clamp to 0 **and set `infeasibleYear`** (first such year). Both the accumulation and
retirement branches implement this. Any new cash flow you add must flow through this
chain. Silently clamping (`Math.max(0, …)` alone) was F5 — the plan behaved as if
someone gifted the shortfall.

**I6 — Surplus income is reinvested, and only what's needed is sold.**
In retirement, pensions beyond the budget become `surplus`, added back to the portfolio
**and to cost basis**; only `need / netFrac` is sold. Discarding surpluses was F7.

**I7 — Cost-basis accounting.**
Contributions (positive net flow), windfalls, and reinvested surplus add to cost basis
at full value. Sales reduce it proportionally:
`costBasis ×= (1 − fractionSold)` where `fractionSold = gross / portfolioAfterGrowth`,
clamped to [0,1]. The derived gain fraction is always clamped to [0,1]. If you add any
flow into or out of the portfolio, update cost basis in the same expression — a missed
basis update corrupts every later tax calculation.

**I8 — Windfalls are never credited against the FIRE target.**
They boost the projection curve (and cost basis) in their year, so the curve crosses
the target earlier — but no PV credit ever reduces the target. Conservative by design;
documented in README. Don't "helpfully" credit them. (Note: a windfall still moves the
target *slightly* and indirectly, because it raises cost basis and therefore changes
`gainFracAtRet` and the tax gross-up — that second-order effect is correct, not a bug,
and it means "windfall added ⇒ target identical" is NOT a valid test assertion.)

**I9 — Her money is never your income (v8.8).** Her salary and pension only set her
share of the shared costs (`partnerIncomeAt`, by her own age `age + partnerAgeOff`, F11).
They must never be added to your income, your `otherInc`, the FIRE target or a
Monte Carlo income. Her savings are not modelled.

**I10 — Everything entered in today's money gets inflated at use.**
Including the easy-to-forget ones: maternity-leave income (was F10), rent saved, child
costs, pensions. If you introduce a new today's-money input and use it raw in a future
year, it silently shrinks by ~2%/yr.

**I11 — An input that drives the numbers must be visible.**
An input the engine reads must have a visible field wherever it matters (was F8 — an
entire analysis hinged on a hidden field). `swr` is the one hidden input left: it only
sets your share-income for her share in retirement (ENGINE.md 4.6).

**I12 — Monte Carlo reuses `project()` — never fork it.**
MC injects `opts.returnSeq` (and `opts.guardWR0` for the guardrail) into the same engine. All planning logic changes propagate
to MC automatically; a parallel simulation would drift. MC results go stale on any
input change — `recalc()` must keep calling `markMcStale()` (before drawing) and
`scheduleMcRun()` (v8.30 background run).

**I13 — Country tax is keyed by country code, not rate.**
`retCountry` option values are ISO-ish codes; rates come from `COUNTRY_TAX` in
`js/taxTable.js` (per year through `taxRateAt` and the residence list); legacy numeric saved values migrate through `LEGACY_RATE_TO_CODE` in
`applyState()`. Rates are flat-rate approximations — documented as such in README; do
not present them as authoritative tax advice (see AUDIT.md Part 4 for the known gaps:
Irish ETF exit tax, etc.; the German Vorabpauschale is modelled since v8.28 — `vorabAt`,
row `vorabTax`, part of the portfolio ledger and credited to cost basis).

## Agreement matrix — one number, many places

Before merging, confirm every consumer of the quantity you touched still agrees:

| Quantity | Single source | Consumers that must match |
|---|---|---|
| Retirement budget | `yearOneBudget()` + `budget` in `project()` ret-branch + `rowCost(row)` | DCF FIRE target, Explanation tab, MC `budgetYear` |
| Gain fraction at retirement | `proj.gainFracAtRet` | DCF `taxMultRet`, Coast number |
| FIRE number shown | `m.fireShown` = `proj.fire90 ?? proj.fireTarget` (`computeCardMetrics`) | tile, chart FIRE line, Progress today |
| DCF FIRE number | `proj.fireTarget` | average-markets stop age (`isFunded`), Coast number, Explanation, saved versions |
| Stop age shown | `withConfidenceAges()` (90% age via `confFor`) | tile chip, stop year, chart, table, versions |
| Card metrics | `computeCardMetrics()` | Results tiles, grid results, Explanation (never duplicate — was T8) |
| Net worth path | `proj.values[]` + `proj.finalNetWorth` | chart, table, MC bands, depletion checks, frozen plan paths |
| Risk figures | `mcRiskStats()` | the three tile rows |

`grep -rn "yearOneBudget\|gainFracAtRet\|computeCardMetrics\|rowCost\|fire90" js/` before and
after your change; every hit is a consumer you are responsible for.

## Pre-merge checklist (run it, don't skim it)

- [ ] Ran the agreement-matrix grep; verified each consumer of the changed quantity.
- [ ] Correct gain fraction (tracked / at-retirement, not `gl.gainFrac`) everywhere new.
- [ ] New cash flows: inflation-adjusted? through the deficit chain (I5)? cost basis
      updated (I7)?
- [ ] New yearly flows scaled by the first-row weight `w` (v8.40) and tested with
      `yearElapsed > 0` (`tests/yearElapsed.test.mjs`).
- [ ] Monte Carlo either unaffected or intentionally, verifiably affected (it calls the
      same `project()`).
- [ ] Added a test with a **hand-computed** expected value (see `testing-and-ci` skill),
      and `node --test tests/*.test.mjs` passes.
- [ ] README.md updated if any formula, default, or behaviour changed.
- [ ] Nothing here contradicts a documented user decision in DECISIONS.md or AUDIT.md's
      resolution tables — if it does, stop and ask the user.

## Quick numeric self-check

To sanity-check any change from Node without the browser (the golden fixtures in
`tests/golden-cases.mjs` are the reference shapes):

```sh
node -e "
Promise.all([import('./js/engine.js'),import('./tests/golden-cases.mjs')]).then(([E,G]) => {
  const gl = G.baseGl({ wdMode:'fixed', partnerModel:'two', guardCut:0.1 }), sc = G.baseSc({ retAge: 50 });
  const p = E.project(sc, gl);
  console.log({fireTarget:p.fireTarget, gainFracAtRet:+p.gainFracAtRet.toFixed(3),
    finalNW:Math.round(p.finalNetWorth), infeasible:p.infeasibleYear,
    budget:Math.round(E.yearOneBudget(50,sc,gl)), firstRetRowCost:Math.round(E.rowCost(p.rows[15]))});
});"
```

Verified at v8.40: `fireTarget 1023145, gainFracAtRet 0.459, finalNW 1142557,
infeasible null, budget 41991, firstRetRowCost 41991`.

Record the numbers before your change, reason about which of them *should* move and by
roughly how much, then compare after. An unexplained change in `fireTarget`,
`gainFracAtRet`, or `budget` means you broke an invariant.
