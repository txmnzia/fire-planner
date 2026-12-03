# ENGINE.md: calculation reference (v8.39.2)

A reference for coding agents. It describes the code as it is at v8.39.1. If this file
and the code disagree, the code wins: fix this file in the same commit (CLAUDE.md rule 8).
Where README.md, ARCHITECTURE.md or `.claude/skills/*` disagree with the code, see the
last section, "Known stale docs".

Conventions used below: `gl` = globals, `sc` = scenario, `t = yr − gl.baseYear`,
`infl(t) = (1 + gl.inflation)^t`. "Today's €" = real money of `baseYear`.
"Nominal" = money of that calendar year.

---

## 1. Purpose and mental model

The planner answers one question per scenario (A–E): **at what age can I stop working?**

- **The plan** is a deterministic year-by-year projection (`project()` in `js/engine.js`)
  at your average return assumptions (CAGR). Retirement uses one withdrawal logic, the
  4% rule's (Bengen/Trinity): spend a fixed real budget, sell what is needed after tax.
  The plan's own stop age (the **average-markets age**) is the earliest age at which the
  portfolio at the stop reaches the DCF FIRE number and the money lasts to life
  expectancy (`earliestStopAge` in `js/ui/cards.js`).
- **The risk** is Monte Carlo (`js/montecarlo.js`): the same `project()`, with the
  plan's own returns until the stop year and historical block-bootstrapped returns
  after it, plus a 10% bad-year guardrail. The quantity measured is the **shortfall**
  (net € a year cannot pay of its budget).
- **The stop age shown** is the earliest age, from the average-markets age up to 75, at
  which at most 1 history in 10 has a year below 90% of budget (`mcFindStopAge`). The
  FIRE number shown is then the portfolio the plan has at that age (`with90`).

---

## 2. Data flow end to end

```
index.html form + state (js/state.js)
  │ getGlobals()            js/inputs.js  → gl   (one object, all scenarios)
  │ getScenario(s, gl)      js/inputs.js  → sc   (s = 1..5; effectiveFeatures, plansForScenario, payChangesFor)
  ▼
recalc()                    js/recalc.js
  ├ withStopAges(scs, gl)   js/ui/cards.js  → det[i] = {found, missing, age, sc, proj}
  │    └ earliestStopAge → project(sc', gl) for a = lo..hi, isFunded(sc', gl, proj)
  │                               (every engine helper calls scGl(gl, sc) first: per-scenario
  │                                rent moves, residence, pension accrual to sc.retAge)
  ├ state.lastGl = gl; state.lastDetStops = det
  ├ markMcStale()           js/ui/mcTab.js  (gen++, before anything draws)
  ├ renderTiles(gl)         js/ui/tiles.js  (Changes tab summaries)
  ├ renderResults()         js/recalc.js
  │    ├ withConfidenceAges(det, gl)  js/ui/cards.js → stops[i] (90% age once known, else det + confPending)
  │    │    └ with90(proj, sc, gl, found) → proj copy + fire90, wr90
  │    ├ state.lastProjs / lastScenarios / lastStops
  │    ├ buildChart(projs, gl, mcBandsFor(active)), buildFlowChart, renderTable
  │    ├ renderSummaryTiles(projs, gl, scenarios, stops)  → computeCardMetrics, scenarioGridResults, mcHeadlineHTML
  │    └ renderExplanation(projs, gl, scenarios)
  ├ scheduleMcRun(renderResults, min(75, lifeExp − 1))   (600 ms debounce)
  │    └ js/mcWorker.js → runConfidenceOrdered → mcFindStopAge → mcRunScenario → project(…, {returnSeq, planValues})
  │         each scenario's answer → results[i] in mcTab.js → renderResults() again (no new run, no save)
  └ scheduleSave()          js/sync.js
```

`renderResults()` is the only thing re-run when a Monte Carlo answer lands; `recalc()`
runs on every input change.

---

## 3. Inputs: `gl` and `sc`

Built by `getGlobals()` and `getScenario(s, gl)` in `js/inputs.js`. Units:
- Rates are decimals (`7` in the form → `0.07`).
- Spending, pay, pensions, rent, charges, health, child benefit: **€/month, today's money**
  unless stated. The engine converts with `× 12 × infl(t)`.
- `childCostYearly`, `grossNow`: **€/year, today's money**.
- `propPrice`: today's money, inflated to the purchase year by `priceAtBuy` (v8.25), except
  a confirmed home (`homeOwned`), which keeps the price paid.
- Windfalls: **nominal € of their year, after tax** (added as typed, no inflation).
- `invested` (portfolio from the IBKR import, `state.ibkrTotal`) and `cash`: € today.

### gl, by topic

| Topic | Fields |
|---|---|
| Time | `currentAge` (from DOB at 1 Jan `baseYear`), `baseYear`, `lifeExp` (form default 100) |
| Portfolio | `invested`, `gainFrac` (today's unrealised gain share, clamped 0–0.99), `cash`, `cashReturn` |
| Markets | `stockRet`, `bondRet`, `inflation`, `stockAlloc` (= 1 − bonds now), `bondAllocRet` (bonds at the stop) |
| Tax | `taxRate` (= `residence[0].tax`), `residence` (`buildResidence` in `js/countries.js`: `[{from:null, country, tax, col:1}, …moves {from, country, tax, col, off}]`), `taxJoint` (married/PACS; Vorabpauschale allowance ×2 and pay calculators) |
| Withdrawal | `wdMode` (always `'fixed'` since v8.38), `guardCut` (0, 0.05, 0.10 default, 0.15), `swr` (hidden input fixed at 4 → 0.04; still read, see 4.6) |
| Your spending (one model, v8.8) | `samPersonalNow` (your own), `samPersonalRet = own × retMult`, `samPaysIn`, `partnerPaysIn`, `sharedNow = samPaysIn + partnerPaysIn` (joint account, includes rent), `sharedRet = (joint − rent) × retMult + rent`, `retMult = 1 + clamp(retSpendChange, −0.9, 1)`, `yearlyItems` (€/yr, shared), `yearlyItemsRet = yearlyItems × retMult`, `rentInJoint: true` |
| Housing | `propRentSaved` (rent today, €/mo, inside the joint account), `rentMoves` (`[{from, rent, off}]`, sorted) |
| Pensions | `pensionAmt` (German, net via `pensionNet('DE', gross)`), `pensionAge`, `pension2Amt` (French, net), `pension2Age`, `pensionsMore` (`[{amt net, age}]`, `pensionsMoreNet`) |
| Pay / accrual | `grossNow` (€/yr; only for pension rights, null = no accrual), `healthAfterStop` (€/mo typed or null), `healthGainMonthly` (derived: 0.5 × your monthly cost today from `investNowMonthly`) |
| Partner | `partnerInc` (her take-home €/mo), `partnerRetAge`, `partnerPension` (net via `pensionNet(partnerPensionCountry)`), `partnerPensionAge`, `partnerAgeOff` (her age − yours), `partnerLeaveMonths`, `partnerLeaveIncome` |
| Property | `propBuyYear`, `propPrice`, `propDownPct`, `propTxCostPct` (empty → `buyCostPreset` of the country you live in in the purchase year: DE 10, FR 8, else 8), `propMortgageRate`, `propMortgageTerm`, `propFixedYears` (null = fixed for the term), `propRateAfter` (null = same rate), `propCharges` (€/mo), `propHerShare` (her share of down payment + buying costs), `homeOwned` |
| Child | `childBirthYear`, `childCostYearly`, `childCostUntilAge`, `childBenefit` (€/mo, null = country preset), `childMaternityMonths` / `childMaternityIncome` (**your** leave in the birth year) |
| Windfalls | `windfalls` (`[{yr, amt, off}]`, `off` = scenario ids where it does not arrive) |

**Fields still built but no longer read by the calculation**: `spendNow`, `spendRet`
(always 0), `partnerModel` ("two", only a label), `retSpendChange` (UI only),
`soloSharedDerived`. `soloShared` / `soloSharedRet` are read only by `checks.js` and by
the legacy branch of `soloSpend` (no `yr` argument), which only the
`computeFireTarget` closed-form/test paths and `baseSpend` in the partner DCF reach.
`partnerPersonal` is not built (reads as 0). `gl.swr` matters only via the partner
share-income (4.6).

### sc

```
{ id, retAge,                 // s{n}_ret hidden field; replaced by the automatic stop age
  income,                     // baseIncome: your take-home €/mo today
  chgYear: null, chgInc: null,// legacy, not used when payChanges is an array
  payChanges: [{from, to, amt, gross}],   // payChangesFor + resolvePay (netPay.js fills amt/gross)
  rentMoves, residence,       // plansForScenario: moves switched on for this scenario
  hasPartner, hasProp, hasChild }         // effectiveFeatures (js/checks.js)
```

`effectiveFeatures`: a switch counts only once its plan is set up (`plansSetUp`:
property needs `propPrice > 0`; child needs a cost or leave months). A confirmed home
(`homeOwned`) turns property on in every scenario.

### scGl(gl, sc)

Every engine entry point calls `scGl` first. It returns a copy of `gl` with the
scenario's `rentMoves` and `residence`, and, when `gl.grossNow > 0`, the pension rights
earned from `baseYear` to the year before `sc.retAge` (`accruedPensions`):
`pensionAmt += accrued.de`, `pension2Amt += accrued.fr`. It is cached on
`(_sc, _ret)`; a different `retAge` rebuilds it.

---

## 4. `project(sc, gl, opts)` in detail (`js/engine.js`)

### 4.1 Loop and time conventions

```
startYear = gl.baseYear; loopStart = opts.startYear ?? baseYear
endYear   = baseYear + (lifeExp − currentAge)       // inclusive: horizon + 1 rows
retYear   = baseYear + (sc.retAge − currentAge)
for yr = loopStart..endYear:  t = yr − baseYear, age = currentAge + t
phase = yr < retYear ? 'acc' : 'ret'
```

- `values[i]` = portfolio + cash at the **start** of the year. The end state after the
  last year is only in `finalNetWorth` (AUDIT T4).
- All flows happen at **year end**, after a full year of growth on the start-of-year
  portfolio.
- Return of the year: `r = sf·stockRet + (1−sf)·bondRet`, with the stock share `sf`
  gliding linearly from `stockAlloc` today to `1 − bondAllocRet` at `sc.retAge`, flat
  after (`portReturnAt`; inline copy in the loop). With `opts.returnSeq[t]` non-null:
  `r = sf·seq.stock + (1−sf)·seq.bond` (Monte Carlo).
- Cash: `cash ← cash × (1 + cashReturn)` every year; it is only spent once the
  portfolio is empty.
- Options: `returnSeq` (MC), `planValues` (MC guardrail reference), `startPort` /
  `startYear` / `history` (anchored plan-vs-actual, `buildPlanProj`: starts from a past
  snapshot with cash 0 and past income/spending overrides).

### 4.2 Cost basis and tax (both phases)

```
costBasis0 = invested × (1 − gainFrac)
g          = clamp01((P − costBasis) / P)          // gain fraction of the portfolio P
netFrac    = max(0.001, 1 − g × taxRateAt(gl, yr)) // € received per € sold
gross sale = need / netFrac;  taxPaid = gross × g × rate
costBasis ← costBasis × (1 − gross / P)            // proportional selling
```

- `taxRateAt(gl, yr)` = the rate of the country you live in that year
  (`residenceAt`), else `gl.taxRate`. Rates are flat approximations on the gain part
  (`COUNTRY_TAX` in `js/taxTable.js`; DE 18.5% = 26.375% on 70%).
- Contributions (positive net flow), windfalls and surplus income add to cost basis
  euro for euro.
- `gainFracAtRet` = `g` on the start-of-year portfolio of the first retirement year;
  if retirement is never reached it is `gl.gainFrac`.
- **Vorabpauschale** (`vorabAt`, only while resident in `DE`):
  `base = max(0, min(P × 0.032 × 0.7, P × r))`,
  `tax = max(0, base − (taxJoint ? 2 : 1) × 1000 / 0.7) × rate`. The tax is taken from
  the portfolio after growth; `base` is added to cost basis. Row: `vorabTax`.

### 4.3 Accumulation branch (`yr < retYear`)

```
annInc = payIncomeAt(sc, yr) × 12 × infl         // latest-started pay change wins; else sc.income
       → incomeInYear: with hasChild, in childBirthYear, your leave months at childMaternityIncome × infl
alone:   annSpendNow = soloSpend(gl, false, yr) × 12 × infl;  childCost = childCostAt(gl, yr)
         netFlow = annInc − annSpendNow − childCost − purchase − mortgage − ownership + rentSaved
partner: tp = twoPersonCost(yr, sc, gl, annInc, 0, false, false, payChanged)
         netFlow = annInc − tp.samCost − purchase      // purchase = your part, not shared
pag = P × (1 + r) + windfall − vorabTax;  costBasis += windfall + vorabBase
netFlow ≥ 0: P = pag + netFlow;  costBasis += netFlow
netFlow < 0: a sale, taxed on its gain part (v8.24, audit F1): gross = −netFlow / netFrac(pag)
             gross > pag → sell all; cash −= need − pag·netFrac; cash < 0 → shortfall
```

`payChanged` = your income this year differs from `sc.income × 12 × infl` by more than
€0.5 (pay change or your parental leave); then her real share stops applying (4.6).
Rows: `income`, `spending`, `childCost`, `netFlow`, `sold`, `taxPaid`,
`mortgagePayment`, `ownership`, `rentSavings`, `extraCost`.

### 4.4 Retirement branch (`yr ≥ retYear`)

```
pag = P × (1 + r) + windfall − vorabTax;  costBasis += windfall + vorabBase
g, netFrac on pag
pAnn = pensionMonthlyAt(gl, age) × 12 × infl     // your pensions (net), each from its own age
alone:   annRetSpend = soloSpend(gl, true, yr) × 12 × infl + healthCostAt(gl, yr)
         budget = max(0, annRetSpend + child + mortgage + ownership − rentSaved)
partner: tp = twoPersonCost(yr, sc, gl, pAnn + samDrawStart, 0, true)
         budget = max(0, tp.samCost)
row.budgetFull = budget
guardrail (only with opts.planValues and guardCut > 0):
  if (P_start + cash_start) < planValues[t] / GUARD_TRIGGER:      // GUARD_TRIGGER = 1.2
     cut = max(0, budget − (child + mortgage + ownership + health)) × guardCut
     budget −= cut;  row.guardCut = cut
needNet = budget + purchase − pAnn
needNet > 0: gross = needNet / netFrac          else: gross = 0, surplus = −needNet
gross ≤ pag: P = pag − gross
else:        cash −= gross − pag; P = 0; cash < 0 → infeasibleYear, shortfall = −cash × netFrac, cash = 0
costBasis × (1 − gross/pag);  surplus > 0: P += surplus, costBasis += surplus
```

Notes:
- The guardrail trigger "money < plan / 1.2" means more than ~17% behind the plan's own
  path that year, i.e. the withdrawal rate 20% above the plan's (Guyton-Klinger
  capital-preservation rule, one capped step). The plan itself never passes
  `planValues`, so the plan never cuts (DECISIONS 2026-12-03, v8.38).
- `otherInc = pAnn` only: `partnerPensionAnn` and `partnerSalAnn` are hard 0 (her money
  is never your income since v8.8); `row.income` and `row.partnerPension` are 0 in
  retirement.
- A home bought after the stop: the purchase is added to `needNet` that year.

### 4.5 Cash flows, one by one

| Flow | Function | Rule |
|---|---|---|
| Your pay | `payIncomeAt(sc, yr)` | take-home €/mo today; among changes with `from ≤ yr ≤ to` (to null = for good) the latest `from` wins; else `sc.income` |
| Your leave | `incomeInYear` (in `project`) | birth year only, `hasChild`: `(12−m)/12 × pay + m × childMaternityIncome × infl` |
| Spending alone | `soloSpend(gl, retired, yr)` | `own × col + 0.7 × ((sharedNow − rentToday) + yearlyItems/12) × m × col + 0.7 × rentAt(yr)`; `own` = `samPersonalRet` retired else `samPersonalNow`; `m` = `retMult` retired else 1; `col` = `colAt(gl, yr)`; `SOLO_SHARE = 0.7` |
| Spending with partner | `householdCosts(yr, sc, gl, retired)` | `samPersonal = own × 12 × infl × col (+ health if retired)`; `sharedBase = (((shared − rentToday) × 12 + yearly) × col + rentAt(yr) × 12) × infl`, `shared`/`yearly` = retirement values when retired; `shared = max(0, sharedBase + child + mortgage + ownership − rentSaved)` |
| Partner share | `twoPersonCost` | `share = actualShare(gl)` (= `partnerPaysIn / sharedNow`) while you work with unchanged pay and she works, not on leave; else `partnerShare(her.total, samInc) = her / (her + yours)`; `contrib = share × shared`; `samCost = samPersonal + shared − contrib` |
| Her income | `partnerIncomeAt(yr, gl, 0, sc)` | her age = yours + `partnerAgeOff`; salary `partnerInc × 12 × infl` while her age < `partnerRetAge` (birth year with child: leave months at `partnerLeaveIncome`); pension `partnerPension × 12 × infl` from `partnerPensionAge`; no savings, no draw |
| Child | `childCostAt(gl, yr)` | child age in `[0, childCostUntilAge)`: `max(0, childCostYearly − benefit × 12) × infl` |
| Child benefit | `childBenefitAt` | typed `childBenefit`, else `CHILD_BENEFIT[country that year]` (DE 259, FR 0), while child age < min(`childCostUntilAge`, 25) |
| Purchase | `purchaseCostFor(gl, sc)` | in `propBuyYear`: `priceAtBuy × (down + txCost)`, × `(1 − propHerShare)` with partner; 0 if `homeOwned` |
| Price | `priceAtBuy(gl)` | `propPrice × infl(propBuyYear − baseYear)`; the price paid if `homeOwned` |
| Mortgage | `mortgageSchedule`, `mortgagePaymentAt` | loan `priceAtBuy × (1 − down)`; monthly annuity at `propMortgageRate`; after `propFixedYears`, re-amortised on the balance left at `propRateAfter` to the same end date; payment flat nominal for `yr ∈ [buyYear, buyYear + term)`; full loan, the payment is a shared cost with partner |
| Ownership | `ownershipAnnual` | `propCharges × 12 × infl` from `propBuyYear`, forever (shared with partner) |
| Rent saved | `rentSavedMonthly × 12 × infl` | from `propBuyYear`: the rent that applies that year (`rentAt`: today's rent, replaced by each planned move from its year); alone, 70% of it |
| Home equity | `homeEquityAt` | `priceAtBuy × infl(yr − buyYear) − mortgageBalanceAt`; not in `values`, only on the "NW at stop" tile |
| Residence | `residenceAt`, `taxRateAt`, `colAt` | per year: tax rate on gains, cost of living (scales everything but housing), country for health, child benefit, Vorabpauschale, pension accrual |
| Health after stop | `healthCostAt(gl, yr)` | retirement years only, until `firstPensionAge` (lowest pension age, else `pensionAge`, else 67): `healthAfterStop` or `healthPresetMonthly(country, healthGainMonthly)` × 12 × infl. Presets (`js/health.js`): DE 21.1% of the gain on a 1,318.33–5,812.50 base; FR €90 + 6.5% above €24,030/yr; else €250 |
| Pensions | `pensionMonthlyAt(gl, age)` | sum of `pensionAmt` (from `pensionAge`), `pension2Amt` (from `pension2Age`), `pensionsMore`; net of social charges (`pensionNet`: DE −12.4%, FR −9.1%), no income tax; indexed to inflation from today |
| Pension accrual | `accruedPensions` | only with `grossNow > 0`: each year `baseYear ≤ yr < retYear` with `grossPayAt > 0` adds rights in the country you live in: DE `min(g, 101,400)/51,944 × 42.52` €/mo; FR `0.5 × T1 × 4/172/12 + (6.2% T1 + 17% T2)/20.1877 × 1.4386/12`; other countries none. Summed gross, then `pensionNet` |
| Windfalls | inline | `Σ amt` for `w.yr === yr` and scenario not in `w.off`; to portfolio and cost basis |
| Vorabpauschale | `vorabAt` | 4.2 |
| Cash reserve | inline | grows at `cashReturn`; drawn only after the portfolio is empty |

### 4.6 The partner in retirement

- Your share-income in the projection: `samInc = pAnn + samDrawStart`,
  `samDrawStart = max(0, P_start) × gl.swr × netFrac_start` (the hidden 4%). This only
  sets her share; your withdrawal is still `budget − pension`.
- The FIRE target with partner uses `selfFundedCost` instead: the fixed point where your
  income for the share equals your cost,
  `c = (P + S − h + √((h − P − S)² + 4Ph)) / 2`, then
  `share = partnerShare(h, max(c, pension))`, `c = P + S − share·S`
  (P = your personal, S = shared, h = her income).

### 4.7 The deficit chain and `infeasibleYear`

portfolio → cash → unpaid. The first year cash goes negative sets `infeasibleYear` and
`row.shortfall` (net € that could not be paid, nominal). Working years:
`shortfall = −cash`. Retirement: `shortfall = −cash × netFrac`. Cash is reset to 0.
In fixed mode, `row.shortfall` is non-zero only in such years.

### 4.8 Outputs

```
{ years, values (start-of-year P + cash), fireNums, retYear, allocations (stock %), rows,
  fireTarget, fireTargetAdj (= fireTarget in fixed), fireTargetYearOne (= fireTarget),
  laterRise (false), gainFracAtRet, tempPV (0), infeasibleYear, finalNetWorth (end P + cash) }
```

- `fireTarget = computeFireTarget(sc.retAge, sc, gl, 1/(1 − gainFracAtRet × rate(retYear)), {gainFrac: gainFracAtRet})`.
- `fireNums[i]`: in retirement years, the target re-priced at that age with that year's
  gain fraction; before, `fireTarget`. Not read by any renderer.

`rows[]` fields:

| Field | Meaning (nominal €, rounded) |
|---|---|
| `yr`, `age`, `phase` | calendar year, your age, `'acc'` / `'ret'` |
| `portReturn`, `cashReturn` | `P × r`, `cash × cashReturn` |
| `windfall`, `vorabTax` | windfall in; German yearly fund tax out |
| `cashVal` | cash at the start of the year |
| `income` | acc: your take-home; ret: 0 |
| `spending` | acc: living costs (alone `soloSpend`; partner `samPersonal + shared − child − mortgage − ownership + rentSaved`, before her contribution); ret: same with retirement values (+ health) |
| `childCost`, `mortgagePayment`, `ownership`, `rentSavings`, `extraCost` | child (net of benefit), loan payment, charges, rent saved, purchase (your part) |
| `netFlow` | acc only: saved (+) or sold-net (−) |
| `sold`, `taxPaid` | acc sale (gross) and tax; ret: `taxPaid` on the withdrawal |
| `pension`, `partnerPension` | your pensions; 0 |
| `withdrawal` | ret: gross sale |
| `surplus` | ret: pension above the budget, reinvested |
| `budgetFull`, `guardCut` | ret: budget before the guardrail; the cut (MC only) |
| `shortfall` | net € that could not be paid (4.7) |
| `partnerContrib`, `partnerShare`, `samShareIncome`, `partnerIncome` | partner scenarios: her contribution, her share, your income used for the share, her salary + pension |

`rowCost(row) = max(0, spending + childCost + mortgagePayment + ownership − rentSavings − partnerContrib)`
is the one definition of "your cost in a row" (Explanation tab, MC `budgetYear`).

### 4.9 Dormant `% of portfolio` code (v8.38)

`getGlobals()` forces `gl.wdMode = 'fixed'`, and there is no `wdMode` control in
`index.html` (`onWdMode()` only calls `recalc()`; `collectState` saves `'fixed'`). Every
`gl.wdMode === 'swr'` branch is unreachable from the app. They remain in:
`js/engine.js` (`computeFireTarget` swr branches incl. `partialTargetTwo`;
in `project()`: `setAsideSched`, the swr `samDrawStart`, the swr retirement branch with
`tempCost`, `swrIncome`, `swrTarget`, `setAside`, the swr shortfall line,
`fireTargetAdj`/`laterRise`/`tempPV`; helpers used only by those paths and tests:
`tempCostAt`, `tempCostPV`, `setAsideSchedule`, `purchasePV`, `risingTaxMult`,
`yearOnePermBudget`), `js/ui/cards.js` (`computeCardMetrics` swr block,
`isFunded`/`scenarioGridResults`/`fireNumCell` swr cases), `js/ui/explanation.js`
(many `swr` branches), `js/ui/mcTab.js` (`mcGl.wdMode` check), `js/ui/tiles.js`
(assumption summary). **Before removing them**: 64 of the 128 golden cases run
`wdMode: 'swr'`, and `tests/tempCosts.test.mjs`, `consistency.test.mjs`,
`stopAge.test.mjs`, `engine.test.mjs`, `health.test.mjs`, `childBenefitVorab.test.mjs`
exercise them; the cleanup must drop or regenerate those cases deliberately.

---

## 5. FIRE numbers

### 5.1 `computeFireTarget(fromAge, sc, gl, taxMult, opts)`, the DCF in use

Returns 0 when `fromAge ≥ lifeExp`. Discount rate `rFrom = portReturnAt(gl, fromAge, sc.retAge)`.
Tax gross-up for a sale `n` years after `fromAge` (v8.5 rising gain fraction, v8.11 rate
where you live then):

```
g0      = opts.gainFrac (else derived from taxMult)
tmAt(n) = 1 / (1 − g(n) × taxRateAt(fromYear + max(0, n−1))),   g(n) = 1 − (1 − g0)/(1 + rFrom)^n
```

Alone (`dcfLoop`, default path):
```
FIRE = Σ_{k=0}^{lifeExp−fromAge−1} flow_k × tmAt(k+1) / (1+rFrom)^(k+1)
       + purchase × tmAt(d) / (1+rFrom)^d                      // home bought at or after fromAge, d = buyYear − fromYear
flow_k = max(0, soloSpend(yr)·12·infl − pension·12·infl) + health + child + mortgage + ownership − rentSaved
```
With partner (`partialTargetTwo`, fixed branch):
```
FIRE = Σ_k max(0, selfFundedCost(yr).samCost − pension_yr) × tmAt(k+1) / (1+rFrom)^(k+1)
       + purchaseCostFor × tmAt(d) / (1+rFrom)^d
```
Both floored at 0 and rounded. Windfalls are not credited. `opts.closedForm` /
`opts.dcfLoop === 'flat'` keep the pre-v8.5 constant-tax annuity form for the
equivalence test only.

### 5.2 The 90% FIRE number (`with90`, `js/ui/cards.js`)

Once the 90% stop age is known and found:
```
i     = sc.retAge − currentAge            // the 90% age
fire90 = proj.values[i]                   // start-of-year portfolio + cash the plan has then
wr90   = proj.rows[i].withdrawal / fire90 // year-1 gross sale ÷ that portfolio
```
`with90` returns a copy; the projection is untouched. `computeCardMetrics` sets
`m.fireShown = proj.fire90 ?? proj.fireTarget`; the tile shows `fireShown` with
"withdraws x.x% in year 1", and the chart's FIRE line uses the same rule. While
`confPending`, or when no 90% age is found, the DCF `fireTarget` is shown.

### 5.3 `progressNow`

```
holdNow     = invested + cash                       // fixed mode
targetToday = fireShown / (1 + inflation)^(max(0, sc.retAge − currentAge))
progressNow = holdNow / targetToday                 // null if targetToday ≤ 0
```

### 5.4 Coast number

```
growthFactor = Π_{i=0}^{nAccum−1} (1 + portReturnAt(gl, currentAge + i, sc.retAge))
coastNow     = proj.fireTarget / growthFactor;  coasting = invested + cash ≥ coastNow
```
Uses the DCF `fireTarget`, not `fire90`. Shown only on the Explanation tab.

---

## 6. Verdict and stop ages (`js/ui/cards.js`)

- `computeCardMetrics(sc, gl, proj)` (fixed branch): `portRet = values[retIdx]`
  (portfolio + cash at the stop), `m.ok = portRet − fireTarget ≥ 0`,
  `depletionYear` = first `values[i] ≤ 0` from `retIdx`, else the last year if
  `finalNetWorth ≤ 0`.
- `isFunded(sc, gl, proj) = m.ok && depletionYear == null && proj.infeasibleYear == null`.
- `earliestStopAge(sc, gl)`: `a` from `max(STOP_AGE_MIN = 30, currentAge)` to
  `min(STOP_AGE_MAX = 75, lifeExp − 1)`, `project({...sc, retAge: a}, gl)`; first funded
  wins. None → `{found: false}` at the last age tried.
- `withStopAges(scs, gl)`: a scenario with a blocking issue (`scenarioIssues` in
  `js/checks.js`: `twoSpend`, `soloPersonal`, `soloHousing`) is not searched →
  `{found: false, missing: true}` at its saved `retAge`. Non-blocking issues
  (`rentNow`, `ownCharges`) only show a banner.
- `withConfidenceAges(det, gl)`: for each scenario, `confFor(i)` (mcTab.js) gives
  `{age, found}` for the current inputs, or null. Null → `{...det, detAge, confPending: true}`.
  Otherwise the scenario at `c.age` (reusing `det.proj` if the age is unchanged, else
  a fresh `project`) passed through `with90`, `detAge` = the average-markets age (null
  if none was found).

---

## 7. Monte Carlo (`js/montecarlo.js`)

### 7.1 Paths: `mcBuildPaths(gl, cfg)` / `mcBuildPath`

- Data: `MC_HIST_STOCK` (MSCI World, gross, USD) and `MC_HIST_BOND` (global government
  proxy), annual 1970–2024, approximate, aligned by year.
- Horizon `lifeExp − currentAge`; each path has `horizon + 1` entries `{stock, bond}`.
- Block bootstrap: a random start index, then `blockLen` consecutive years (wrapping at
  the end of the data), repeated until full. Stock and bond come from the same year.
- Recentering (always on since v8.30, DECISIONS 2026-11-26), geometric:
  `1 + x' = (1 + yourReturn)(1 + x)/(1 + geoMean(history))`, so the compound mean equals
  your CAGR input (no σ²/2 drag; AUDIT F6).
- Seed: `mulberry32(cfg.seed ?? 0x1F1E33)`; the UI never sets a seed, so runs are
  reproducible. `cfg = {sims: mcSims (1000), blockLen: mcBlock (5), recenter: true}`.
- One path set per run, shared by every scenario and every candidate age.

### 7.2 `mcRunScenario(sc, gl, paths, cfg)`

```
det    = project(sc, gl)                                   // the plan at this retAge
retIdx = clamp(sc.retAge − currentAge, 0, horizon)
per path: seq = path with entries t < retIdx set to null  // deterministic before the stop (v8.36)
          proj = project(sc, gl, {returnSeq: seq, planValues: det.values})
bands  = p10/p25/p50/p75/p90 of values[] per year (mcPct, linear interpolation)
risk   = mcRiskStats(all rows, gl)
budgetYear = mean over det retirement rows of rowCost(row) / infl(t)   // today's €
```
Returns `{retYear, retIdx, shortRate, shortPerYear, shortPerYearPct, badCase, budgetYear, bands, years}`.
Every history reaches the stop year with exactly the plan's portfolio (DECISIONS
2026-12-03 v8.36: random markets before the stop would move the stop age instead).

### 7.3 `mcRiskStats(histories, gl)` (DECISIONS 2026-12-03 v8.35/v8.38)

For each row with `shortfall > 0`, deflated by `d = infl(yr − baseYear)`:
```
bud   = row.budgetFull ?? rowCost(row)                  // before any guardrail cut
short year ⇔ (row.guardCut + row.shortfall) > (1 − SHORT_LIMIT) × bud + 1     // SHORT_LIMIT = 0.9
total_p  += shortfall / d                               // every shortfall counts here
shortRate       = #histories with ≥ 1 short year / N
shortPerYear    = Σ_short (shortfall/d) / #short years   // pooled over all histories
shortPerYearPct = Σ_short (shortfall/d) / Σ_short (bud/d)
badCase         = mean of the k = max(1, ceil(N/10)) largest total_p
```
A guardrail cut alone (no unpaid part) is never a short year; with an unpaid part the
cut counts toward the 10%.

### 7.4 `mcFindStopAge(sc, gl, paths, cfg, fromAge, maxAge)` (v8.38, issue #22)

`ok(r) ⇔ r.shortRate ≤ 1 − (cfg.confidence ?? CONFIDENCE = 0.9)` (+1e-9).
Starts at `lo0 = min(fromAge, maxAge)` (the average-markets age, never earlier): if ok,
return it. Else run `maxAge`; not ok → `{age: maxAge, found: false}`. Else bisect
`(lo, hi]` keeping `ok(hi)`; return `{age: hi, found: true, result}`. Each candidate
runs the full path set, so the result shown is the run that passed. Assumes risk falls
as the stop age rises (tested on the same paths for `badCase`).

### 7.5 `runConfidenceOrdered(scenarios, gl, cfg, order, fromAges, maxAge, onResult)`

Builds paths once; for each `i` in `order`: `fromAges[i] == null` (missing input or no
average-markets age) → one `mcRunScenario` at `sc.retAge`, `found: false`; else
`mcFindStopAge`. `js/mcWorker.js` only relays: one message in
`{gen, scenarios, gl, cfg, order, fromAges, maxAge}`, posts `{gen, i, res}` per
scenario, then `{gen, done: true}` or `{gen, error}`. `runMonteCarlo` and
`runMonteCarloOrdered` remain for tests only.

### 7.6 Orchestration (`js/ui/mcTab.js`)

- `gen` = generation of the inputs on screen; `markMcStale()` bumps it (called by
  `recalc()` before drawing) and repaints everything MC as stale.
- `scheduleMcRun(render, maxAge)`: 600 ms debounce → `startRun()`. `startRun` reads
  `state.lastGl` / `state.lastDetStops`; `fromAges = det.found && !missing ? det.age : null`;
  order = active scenario first, missing scenarios skipped.
- Worker: a new module worker per run (the old one is terminated: latest wins).
  Messages with an old `gen` are dropped. On error or no `Worker`: `runOnPage`, one
  scenario per `setTimeout` task, same function, same seed.
- `accept(i, res)`: stores `results[i] = {gen, r, age, found}`, then `onRender()`
  (= `renderResults`) or `paintMc(i)`.
- `confFor(i)` → `{age, found}` only if `results[i].gen === gen`.
- `mcBandsFor(i)` → bands with `stale: gen differs` (drawn dimmed).
- Risk rows (`RISK_ROWS`, `riskCells`, `mcHeadlineHTML(i)`): "Falls below 90%" =
  `shortRate`; "Gap in such a year" = `shortPerYear` + `shortPerYearPct`; "Bad case
  (1 in 10)" = `badCase` (shown €0 under €500) and `badCase / budgetYear` years,
  coloured by `riskLevel(years)`: < 0.5 `ok`, < 2 `mid`, else `err`. Pending → "…".
- `paintStatus()`: "N market histories · up to date" when every non-missing scenario is
  fresh, else "Working out the 90% stop ages…".

---

## 8. Display contract (one number, one function)

| Shown | Produced by |
|---|---|
| Tile chip "NN yo" (a label in the scenario colour, v8.39.2) | `renderSummaryTiles`: `sc.retAge` of the stop used (90% age, or the average-markets age while `confPending`, dimmed `stale`); "× Not by 75" if `!stopFound`; "⚠ Missing input" |
| Stop year (+ sub "NN at average markets" / "same at average markets" / "working out the 90% age…") | `computeCardMetrics().retYear`; `stops[i].detAge`, `confPending` |
| vs Plan tag (header, next to the age label, v8.39.3) | in years only (v8.39.2, owner): `computeCardMetrics().vsPlanExact` (unrounded `yearsExact`, frozen plan) shown to 0.1 y, else the integer `vsPlan`; the € gap `vsPlanGap` is not shown ← `vsPlanFor` (`js/ui/planLine.js`): frozen plan path (`vsFrozenPlan`) or `planYearsAhead(buildPlanProj)` |
| FIRE Number (+ "withdraws x% in year 1") | `fireNumCell(m)`: `m.fireShown`, `m.wr90` (5.2) |
| NW at stop (+ "incl. home") | `m.netWorthAtStop = portRet + homeEquityAt(gl, sc, retYear)` |
| Progress today | `m.progressNow` (5.3) |
| ⚠ Underfunded | `m.infeasibleYear` |
| Money lasts | `scenarioGridResults().lasts` from `m.depletionYear` |
| Risk rows | `mcRiskStats` via `mcHeadlineHTML(i)` (7.6) |
| Chart line | `proj.values` (deterministic, at the stop age used); FIRE line `fire90 ?? fireTarget`; band = `mcBandsFor(active)`; plan line = `planLineFor` |
| Flow chart, year table, CSV | `proj.rows`, `proj.values`, `proj.allocations` of the same projection |
| Explanation tab | `computeCardMetrics`, `rowCost`, `proj.fireTarget` (DCF, not `fire90`) |
| Saved versions | `resultsOf` (`js/versionsCore.js`): `age` from `state.lastStops`, `fire = proj.fireTarget` (DCF), `path` from `proj.values` |

Rows: `renderSummaryTiles` uses one fixed row set for all five tiles (v8.34); a row
present on any tile is drawn on all ("—" elsewhere), a sub-line reserved on all.

Staleness rules: inputs change → `recalc()` → `markMcStale()` before any draw (AUDIT T5).
Until a scenario's 90% age arrives, its tile shows the average-markets age (chip dimmed,
"working out the 90% age…"), the DCF FIRE number and risk rows from the previous
generation, dimmed. Never show MC output for old inputs undimmed. A code path that
changes inputs outside `recalc()` must call `markMcStale()` and `scheduleMcRun()`.

Never re-derive a tile figure in a renderer: add it to `computeCardMetrics` (AUDIT T8).

---

## 9. Invariants and tests

Run before every commit (CLAUDE.md):
```sh
node --test tests/*.test.mjs
for f in js/*.js js/ui/*.js; do node --check "$f"; done
```

| File | Guards |
|---|---|
| `golden.test.mjs` + `golden-cases.mjs` + `fixtures/v8-golden.json` | 128 frozen projections (64 `swr`, 64 `fixed`; 96 classic + 32 production-shaped): `values`, `finalNetWorth`, `fireTarget`, `fireTargetAdj`, `infeasibleYear`, `retYear`; purity and determinism of `project()`. Regenerate only with `node tests/tools/gen-golden.mjs` in a commit that deliberately changes a calculation, and explain the difference |
| `consistency.test.mjs` | ledgers (portfolio, cash, visible, partner), tax on sales before the stop, one budget (`yearOneBudget` = first row at the target), verdicts agree, earliest stop age funded and the year before not, monotonicity, MC with deterministic returns = projection, frozen plan gap 0 |
| `engine.test.mjs` | annuity, mortgage, glide path, budgets, two-person share math, `row.shortfall` in both modes |
| `fixedTax.test.mjs` | `taxMultAfter` by hand, year-by-year DCF = closed form with flat tax, rising tax never lowers the target, funded ⇒ money lasts |
| `montecarlo.test.mjs` | PRNG, geo mean, percentiles, recentering, determinism, band order, `mcRiskStats` by hand, later stop never raises `badCase`, order independence, v8.36 start at the stop, `riskLevel`, guardrail, `mcFindStopAge` |
| `stopAge.test.mjs` | `earliestStopAge` by hand, bounds, missing inputs, no depletion |
| `scenarioGrid.test.mjs` | `scenarioGridResults` = card metrics, progress, NW at stop, `with90` |
| `buying`, `home`, `housing`, `child`, `childBenefitVorab`, `health`, `pensions`, `payChanges`, `netPay`, `windfalls`, `tempCosts`, `planVsActual` | the flow of the same name |
| `checks`, `plans`, `markup`, `readouts`, `spendingRefresh`, `oneModel`, `versions`, `yearEnd`, `ibkr`, `changesTab`, `compactRows`, `infoTips`, `version` | input checks, wiring, migrations, UI helpers |

A financial change needs a new hand-computed expectation (CLAUDE.md rule 5) and the
`financial-invariants` skill loaded.

---

## 10. Known simplifications and assumptions

Labelled as modelling choices, not bugs. Sources: code comments, AUDIT.md, DECISIONS.md.

1. **Timing**: all flows at year end after a full year of growth; `values` are
   start-of-year (AUDIT Part 4.1).
2. **Inflation** is constant and deterministic, also in Monte Carlo.
3. **Tax**: one flat rate on the gain part of each sale, by country of residence that
   year; no income tax on pensions (only social charges, `pensionNet`); the pension
   deduction follows the pension's country, not where you live. Proportional cost
   basis (average cost).
4. **Cash**: earns `cashReturn`, drawn only after the portfolio is empty. In
   retirement the cash draw is the **gross** need (`gross − pag`), the same tax factor
   as a sale; in working years it is the net need.
5. **Partner**: her money is never your income; her savings are not modelled. In
   retirement her share follows your pension + 4% × start-of-year portfolio, while the
   FIRE target uses the `selfFundedCost` fixed point (AUDIT 2026-11 ratify item 3:
   this dampens MC shortfalls). The guardrail's never-cut part uses the full
   child/mortgage/ownership/health amounts even when only your share is in the budget.
6. **Living alone** costs 70% of the couple's shared costs and rent (`SOLO_SHARE`).
7. **Property**: home value grows with inflation only; equity is outside `values` and
   the FIRE number. The whole loan is modelled; her share of the down payment only.
8. **Pensions**: indexed to inflation from today; accrual only for DE and FR, only with
   `grossNow`; typed amounts are rights already earned.
9. **Health** after stopping: country presets on an estimated realised gain (half of
   today's cost), until the first state pension.
10. **Windfalls** are typed net of tax in nominal € and are not credited to the FIRE number.
11. **Monte Carlo**: approximate return arrays; the bond series is unusually benign
    (AUDIT Part 4.7); recentering makes the median match your CAGR; markets before the
    stop age are the plan's (v8.36); guardrail is one capped step (full Guyton-Klinger
    rejected, DECISIONS v8.38).
12. **Stop age search**: `earliestStopAge` is linear from 30 to 75; `mcFindStopAge`
    assumes monotone risk in the stop age and never goes below the average-markets age.
13. **Discounting**: the DCF uses the retirement-allocation return `rFrom` for all years.

---

## 11. Known stale docs

Found while writing this file (v8.39.1). The code is right; these passages are not.

**README.md**
- *Overview*: the mode table still offers "% of Portfolio (SWR)" as a live mode.
- *Withdrawal Modes › Fixed Amount Mode*: says you set `spendRet` and that the partner
  pension reduces the draw; neither is true (spending is the four account numbers; her
  pension is never your income).
- *Withdrawal Modes › % of Portfolio Mode*, *FIRE Number › % of Portfolio Mode
  Formula*, *Funded means every year (% mode, v8.25)*, *The reserve for costs that
  end (% mode, v8.24)*, *Monthly income vs target (Results tiles)* and its *Formula*:
  describe dormant code; the "Monthly income vs target" block is not on any tile.
- *FIRE Number › Fixed Amount (DCF)*: lists "− PV(partner pension credit) − PV(partner
  salary credit)" (not in code) and does not say the tile shows the 90% FIRE number.
- *Year-by-Year Projection*: accumulation income includes partner salary/pension and
  spending uses `spendNow × partnerMult`; retirement "Other Income" includes partner
  pension/salary and "Budget × partnerMult". All pre-v8.8. Health, ownership charges,
  the Vorabpauschale and the guardrail are missing from the formulas.
- *Inflation Adjustments* table: "Partner income — Accumulation phase" (not your
  income) and "Windfall-adjusted FIRE targets" (windfalls are nominal and not in the target).
- *Scenarios Tab › The scenario grid*: `isFunded` described with the % mode verdict;
  "Monte Carlo reuses those scenarios (`state.lastScenarios`)" (it reads
  `state.lastDetStops`; the Results use `withConfidenceAges`).
- *Results tile rows* table: a "Stop age | earliest funded age" row that does not
  exist; FIRE Number source `proj.fireTarget` with a % mode sub-line (now `fire90` /
  `wr90`, "withdraws x% in year 1"); Progress today divides by `fireTarget` and says %
  mode leaves cash out (now `fireShown`, cash always counted).
- *Monte Carlo* intro: "the odds my portfolio actually survives" (no survival metric).
  *When it runs*: the dimmed text is "Working out the 90% stop ages…", not "Updating
  the range…", and the run also searches the 90% stop age. *Risk figures*: the % mode
  shortfall paragraph is dormant; the short-year test uses `budgetFull` and counts
  `guardCut + shortfall`.
- *Assumptions & Limitations*: #6 "mortgage rate fixed for the entire term" (v8.13
  added `propFixedYears`/`propRateAfter`); #7 "property appreciation not modelled"
  (equity grows with inflation and is shown); #9 "no dynamic withdrawal strategy" (the
  MC guardrail); #11 % mode. *Key Formula Reference*: the % mode FIRE rows, "SWR
  monthly income", "Total monthly income (card)", "Monthly target (card)".

**ARCHITECTURE.md**
- `engine.js`: "household target, partner ledger (`proj.partner` / `proj.household`)":
  `project()` returns neither (the `proj.partner` check in `js/ui/charts.js` is dead code).
- `montecarlo.js` / `mcWorker.js`: the worker relays `runMonteCarloOrdered`; it calls
  `runConfidenceOrdered` (`mcFindStopAge`) since v8.38.
- `ui/controls.js`: "withdrawal-mode switch" (there is none; `onWdMode` only recalcs).
- `ui/cards.js`: "Monte Carlo reuses them", "Scenarios grid result cells"; missing
  `withConfidenceAges` / `with90`.
- `ui/mcTab.js`: "the distribution tile (histogram)" (removed v8.35); missing `confFor`.
- *Data flow*: `montecarlo.runMonteCarlo`; missing `renderResults()` re-render on each
  MC answer.

**.claude/skills**
- `monte-carlo/SKILL.md`: worker "only calls `runMonteCarloOrdered`" and the examples
  use `runMonteCarlo` with `wdMode:'swr'`; `shortRate` defined on `rowCost` (code:
  `budgetFull`, `guardCut + shortfall`); "a guardrail year is never a short year" (it is
  when the cut plus an unpaid part exceed 10%); % mode shortfall definition dormant.
- `financial-invariants/SKILL.md`: I2b, I3, I4 and the surplus note describe SWR mode
  as live; checklist "both `wdMode`"; units example `spendRet`; example `gl` with
  `wdMode:'swr'`, `spendRet`.
- `engine-development/SKILL.md`: `wdMode` "`'fixed'` or `'swr'`"; projection anatomy
  and `fireTargetAdj` describe the swr branch; "`mcTab.js` calls it again for the
  reference `fireTarget`" (it does not: `decorate` sets 0); `runMonteCarlo` named as the
  caller.
- `debugging-numbers/SKILL.md`: `spending` "spendNow/spendRet-based"; `swrIncome` /
  `swrTarget` "MC funding ratio"; survival checks; example `gl` with `wdMode:'swr'`.
- `testing-and-ci/SKILL.md`: SWR adequacy contracts (`fundedRate`, `ratioBands`) no
  longer exist; `makeGl()` described as SWR by default for current behaviour.
- `state-and-sync/SKILL.md` and `adding-an-input/SKILL.md`: the `wdMode` radio group
  (not in `index.html`; `collectState` saves `'fixed'`); `mc.recenter` restored
  (ignored since v8.30).
- `release-checklist/SKILL.md`: "toggle Fixed Amount ↔ % of Portfolio".
- `ui-conventions/SKILL.md`: `mcHistChart` and `resizeMcCharts()` (gone);
  "`mcTab.js` reuses `state.lastScenarios`" (it reads `state.lastDetStops`).
- `financial-audit/SKILL.md`: asks which `wdMode` the owner uses.

**Code comments** (not docs, but misleading): `tests/golden.test.mjs` header says 192
cases and both partner models (it is 128, one model); `yearOneBudget`'s comment
mentions the %-of-portfolio target and the MC funding ratio.
