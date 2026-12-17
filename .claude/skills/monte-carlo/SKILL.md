---
name: monte-carlo
description: How the Monte Carlo simulation in js/montecarlo.js works and how to change it safely — block bootstrap, geometric recentering, seeding, shared paths, injection into project(), the bad-year guardrail, the 90% stop age search, and the exact definitions of the three shortfall risk figures. Load before editing js/montecarlo.js, js/ui/mcTab.js, or any MC metric, chart, or tile — and before "simplifying" any metric definition.
---

# Monte Carlo (js/montecarlo.js)

Load `financial-invariants` alongside (I5, I6, I12 govern this module). The README's
"Monte Carlo Simulation" section is the user-facing spec; keep it in sync. `AUDIT.md`
finding F6 and commit `629cc2d` are the two recorded MC mistakes — both are explained
below so you don't remake them.

## Design: historical block bootstrap — and why

`mcBuildPath()` builds each simulated path by stitching **random blocks of consecutive
real historical years** (default block length 5, wrapping at the dataset end) instead of
drawing from a synthetic bell curve. Two properties this buys, both load-bearing:

1. **Consecutive years preserve real short-run dynamics** — momentum, volatility
   clustering, and crash-then-recovery sequencing (1973–74, 2000–02, 2008, 2022). A
   normal-i.i.d. draw understates crashes and destroys sequence-of-returns risk, which
   is the entire point of the simulation.
2. **Stock and bond are always sampled from the same historical year** (`idx` indexes
   both arrays), so their real co-movement/correlation is preserved with no correlation
   model at all.

Do not replace this with independent per-asset or per-year draws without an explicit
user decision — you would be deleting the correlation and clustering structure silently.

## The embedded history

`MC_HIST_STOCK` / `MC_HIST_BOND` (with `MC_HIST_START_YEAR = 1970`) are **approximate**
annual total returns, 1970–2024, MSCI World + a global government-bond proxy, compiled
to reproduce realistic dynamics rather than exact index levels (documented in the file
header and README). Hard constraints if you touch them:

- The two arrays must stay **aligned by year and equal in length** — the same-year
  sampling above depends on it. `tests/montecarlo.test.mjs` asserts equal length.
- **Known caveat (AUDIT.md Part 4, item 7):** the bond series is unusually strong
  (arithmetic ~6.7%/yr, only 6 negative years in 55) and low-volatility (σ≈6.9%).
  Recentering overrides its mean, but the low volatility still flatters bond-heavy /
  glide-path results. Treat bond-heavy MC output as optimistic; disclose, don't hide.

## Geometric recentering (default ON) — the F6 lesson

With recentering, each sampled return is shifted **multiplicatively, anchored on
geometric means** (in `mcBuildPath`):

```
1 + r' = (1 + userMean) × (1 + r_hist) / (1 + histGeoMean)
```

where `histGeoMean` comes from `mcGeoMean()` and `userMean` is `gl.stockRet` /
`gl.bondRet`. Result: history's shape (volatility, fat tails, sequencing) is kept while
the long-run **compound** return of the paths matches the user's inputs — which is
exactly how the deterministic tabs interpret those inputs (they compound them directly;
invariants skill, "Return inputs are geometric").

**Arithmetic recentering is forbidden** (was F6): shifting the arithmetic mean makes the
median path compound roughly σ²/2 below the input — volatility drag, ~1.6 pp/yr at
σ≈17% — so MC silently contradicts every other tab by a huge margin over 50 years. If
you ever change this formula, re-run the recentering test in `tests/montecarlo.test.mjs`
(path geo-mean ≈ user input) and re-read AUDIT.md F6 first.

## Seeding and reproducibility

`mulberry32(seed)` is the only randomness source. `mcBuildPaths` seeds it with
`cfg.seed`, defaulting to `0x1F1E33` when unset — and the UI (`startRun` in
`js/ui/mcTab.js`) never sets a seed, so **identical inputs give identical results
across button presses**. This is deliberate: the user must not see numbers jitter when
nothing changed. Tests rely on explicit seeds for determinism. Never fall back to
`Math.random()` anywhere in this module.

## Shared paths and engine reuse — the two structural rules

- **One set of paths, all scenarios.** `runConfidenceOrdered` builds `paths[]` once
  (`mcBuildPaths`), then runs every scenario and every candidate stop age on the same
  array. Differences between scenario results therefore
  reflect the *plan*, never sampling noise. Giving each scenario independent draws would
  make A-vs-B comparisons meaningless — do not "parallelise" this away.
- **Never fork the engine (I12).** Each path is fed into the real
  `project(sc, gl, { returnSeq: path, guardWR0 })`. Inside `project()` (js/engine.js) the drawn
  `{stock, bond}` pair for year-offset `t` is blended by that year's glide-path stock
  fraction: `r = sf×seq[t].stock + (1−sf)×seq[t].bond`. All tax, budget, pension,
  partner, property and deficit logic is the deterministic engine's own — a change to
  `project()` changes MC automatically, and a parallel MC simulation would drift.
  Inflation stays deterministic (the user's input). Audit 2026-12-17: bootstrapping
  real returns instead moves the 90% age by 0 to 1 year; not worth the complexity.

## The guardrail and the 90% stop age

- One withdrawal logic (fixed real budget, v8.38); `gl.wdMode` is always 'fixed'.
- **Guardrail (v8.40, Guyton-Klinger capital preservation; audit 2026-12-17 F2).** Every
  fixed-branch retirement row records `row.wrNeed` = (budget − pensions) per full year
  ÷ money at the start of the year (no one-off purchase). `mcRunScenario` passes
  `opts.guardWR0` = the plan's `wrNeed` in its first retirement row. In a history, when
  `wrNeed > guardWR0 × GUARD_TRIGGER` (1.2) and `endYear − yr ≥ GUARD_LAST_YEARS` (15),
  living costs × (1 − `gl.guardCut`); mortgage, child, ownership and health are never
  cut. Rows carry `budgetFull` (before the cut) and `guardCut`. The plan never passes
  `guardWR0`, so it never cuts; `guardWR0 ≤ 0` (pensions cover the first year) = no
  guardrail. **Do not go back to comparing money with the plan's path** (v8.38 to
  v8.39, `opts.planValues`): the plan path keeps growing, so that rule cut in about a
  third of all retirement years for the same stop age.
- `mcFindStopAge` bisects from the average-markets age to 75 on `shortRate ≤ 0.10`
  (`CONFIDENCE`), every candidate on the full path set; valid because `shortRate`
  falls with the stop age (checked on the owner's scenarios, audit 2026-12-17).
  `runConfidenceOrdered` is the worker job; `withConfidenceAges` (cards.js) applies the
  ages; `renderResults` (recalc.js) re-renders when each arrives (no new run, no save).
- The integer 90% age is a step on a noisy estimate: near the threshold, a different
  seed moves `shortRate` by about a point and the age by a year (audit F4). The fixed
  seed keeps it stable for unchanged inputs.

## The risk figures (v8.35) — exact definitions

**v8.36: random from the stop age only.** `mcRunScenario` passes each path with
`null` before `retIdx`, so `project()` uses the deterministic glide-path return there:
every history reaches the stop year with the plan's own portfolio (tested: bands
collapse onto `proj.values` up to the stop year).

The older metric families (survival rate; fundedRate, typicalCoverage, condShortDepth,
worstYearP10, end values, histogram) were **removed** in v8.35 (DECISIONS 2026-12-03).
Three figures come from `mcRiskStats(histories, gl)` (pure, hand-tested), on one
quantity: `row.shortfall` from the engine, the net € a year cannot pay once portfolio
and cash are gone (working years included), deflated to today's money.

| Field | Definition |
|---|---|
| `shortRate` | share of histories with a year where `guardCut + shortfall > (1 − SHORT_LIMIT) × budgetFull + 1` (`budgetFull` = the budget before the cut, else `rowCost(row)`), `SHORT_LIMIT` = 0.9. A cut alone is never a short year; with an unpaid part it counts toward the 10% |
| `shortPerYear`, `shortPerYearPct` | pooled over those short years of all histories: mean deflated shortfall, and Σ shortfall ÷ Σ budget |
| `badCase` | mean of the largest ceil(N/10) per-history lifetime totals (all shortfall, small dips included) |
| `budgetYear` | the deterministic plan's mean retirement `rowCost` in today's € (to express `badCase` in years) |

With a fixed budget a short year only happens once the money has run out, so
`shortRate` is in practice the share of histories that run out before life
expectancy (97 to 98%, audit 2026-12-17 F3).

Properties to keep: bounded; does not saturate over the horizon; a later stop age never
raises `badCase` on the same paths (tested). The v6.6 lesson still applies to any new
metric: bounded, non-saturating, not dominated by lucky late-life outliers (the
shortfall is one-sided, so surpluses cannot buy back short years).

## Staleness and the UI boundary (v8.30: background runs on Results)

There is no Run button. `recalc()` calls `markMcStale()` **before** drawing (bumps the
input generation `gen`, so every cached result is now stale and paints dimmed) and
`scheduleMcRun()` at the end (600 ms debounce). `startRun` in `js/ui/mcTab.js` takes
recalc's own `state.lastDetStops`/`state.lastGl` (the average-markets stop ages, never
a re-read of the form), terminates any older worker (latest wins) and posts one job to
`js/mcWorker.js`, which only calls `runConfidenceOrdered` with the active scenario
first. Each result is stored as `{gen, r, age, found}` and shown undimmed only when `gen` matches
the inputs on screen (T5). Fallback when no module worker: the same function on the
page, one scenario per task. `cfg.recenter` is hard-wired `true`. Scenarios with a
blocking missing input are not run ("—"). Consumers: `mcBandsFor(i)` → the range on
the Portfolio Projection chart, `mcHeadlineHTML(i)` → the three risk rows on each tile (How sure, histogram and
fan chart are gone).
If you add a code path that changes inputs without going through `recalc()`, it must
call `markMcStale()` and `scheduleMcRun()` too.

## Validating a change

1. `node --test tests/*.test.mjs` — covers array alignment, PRNG reproducibility,
   recentering convergence, seed determinism, band ordering, `mcRiskStats` by hand,
   the guardrail by hand and `mcFindStopAge`.
2. **Convergence check** (run from repo root; verified v8.40): metrics must stabilise
   as sims grow. With the golden fixture (`baseGl({wdMode:'fixed', guardCut:0.1})`,
   `baseSc({retAge:50})`), `blockLen:5, recenter:true, seed:42`: `shortRate`
   0.222 / 0.230 / 0.230 / 0.231 and `shortPerYearPct` 0.692 at 500/1000/2000/4000
   sims; `badCase` 243k–252k. Drift beyond ~2 pp between 2000 and 4000 sims, or a
   metric trending monotonically with N, means an unstable definition:

```sh
node -e "
Promise.all([import('./js/montecarlo.js'),import('./tests/golden-cases.mjs')]).then(([M,G]) => {
  const gl = G.baseGl({ wdMode:'fixed', guardCut:0.1 }), sc = G.baseSc({ retAge: 50 });
  for (const sims of [500,1000,2000,4000]) {
    const paths = M.mcBuildPaths(gl,{sims,blockLen:5,recenter:true,seed:42});
    const r = M.mcRunScenario(sc,gl,paths,{});
    console.log(sims,'shortRate',+r.shortRate.toFixed(3),'shortPerYearPct',+r.shortPerYearPct.toFixed(3),'badCase',Math.round(r.badCase));
  }
});"
```

3. Recentering sanity: a very long recentered path's geo-means must approach the inputs
   (verified: 20,000-year path, seed 7 → stock 0.0676 vs 0.07, bond 0.0299 vs 0.03;
   raw history geo-means are 0.0938 / 0.0651).
4. Cross-view consistency: with recentering ON, the MC median band at retirement should
   sit near the deterministic curve (same compounding assumption). A systematic gap
   means F6 is back.
