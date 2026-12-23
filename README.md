# FIRE Planner — Calculation Logic & Documentation

A browser-based, zero-build **Financial Independence / Retire Early** calculator. Plain HTML/CSS + native ES modules — no bundler, no backend, no dependencies beyond Chart.js (loaded from CDN). The financial engine is pure JavaScript in `js/engine.js` / `js/montecarlo.js`, unit-tested in CI; see [ARCHITECTURE.md](ARCHITECTURE.md) for the module layout.

---

## Table of Contents

1. [Overview](#overview)
2. [Input Parameters](#input-parameters)
3. [Withdrawal Modes](#withdrawal-modes)
4. [FIRE Number Calculation](#fire-number-calculation)
5. [Year-by-Year Projection](#year-by-year-projection)
6. [Inflation Adjustments](#inflation-adjustments)
7. [Capital Gains Tax Model](#capital-gains-tax-model)
8. [Portfolio Return & Glide Path](#portfolio-return--glide-path)
9. [Coast Number](#coast-number)
10. [Scenarios Tab and Result Tiles](#scenarios-tab-and-result-tiles)
11. [Partner Model](#partner-model)
12. [Child Cost Model](#child-cost-model)
13. [Property Model](#property-model)
14. [Pension / State Pension](#pension--state-pension)
15. [Windfalls](#windfalls)
16. [Pay Changes](#pay-changes-v86)
17. [The 5 Default Scenarios](#the-5-default-scenarios)
18. [Monte Carlo Simulation](#monte-carlo-simulation)
19. [Assumptions & Limitations](#assumptions--limitations)

---

## Overview

The planner runs a **year-by-year simulation** from today until your life expectancy, tracking portfolio growth, withdrawals, income, spending, and all add-ons (partner, child, property). It answers one question per scenario: **at what age can I stop working?**

- **The plan** spends a fixed real budget in retirement and sells what it needs, after tax (the 4% rule as Bengen and the Trinity study defined it). Its own stop age, at average markets, is the earliest age at which the money reaches the FIRE number and lasts to your life expectancy.
- **The risk** replays retirement over thousands of market histories (Monte Carlo). The stop age shown is the earliest age at which at most 1 history in 10 runs short (v8.38).

Since v8.38 this is the only withdrawal logic: the "% of portfolio" mode was removed.

Five parallel scenarios (A–E) are computed simultaneously for side-by-side comparison.

An in-app **Explanation** tab (5th tab) turns a chosen scenario into a plain-language story. It opens with a one-sentence lede and headline stat tiles (retirement age, the monthly budget in **today's money** next to what the household spends now, and the funded / lasts-until verdict), then draws the journey on a **visual timeline** — phase segments (Building → Bridge years → Pension years) with every life event marked on it. Each phase gets a "chapter" card: a lifestyle meter comparing the phase's monthly budget (deflated to today's €) against current spending, a funding-mix bar (portfolio draw / pensions / partner salary, same colours as the Revenue & Costs chart), portfolio start/end figures, and a chronological list of everything that changes in that phase (coast point, salary change, home purchase and mortgage payoff, child costs starting/ending, partner retirement and pensions, windfalls, depletion). A final section grounds the FIRE jargon in the scenario's own arithmetic — the FIRE number decomposed step by step, the SWR as a pot→monthly-income ladder, the coast number vs today's balance, a first retirement year replayed with a −30% crash, the same lifestyle priced at three future dates, and the tax gross-up on selling. Life-event impacts are quantified by re-running the engine with the feature off and diffing; all other figures come from the same `computeCardMetrics()` source as the scenario cards and the engine's own per-year rows — the tab never re-derives a number, and converting a nominal figure to today's € is one shared display helper. 

---

## Input Parameters

### Defaults and first visit

No personal data ships with the app. On a device with no saved state the
personal fields start **empty** (a dash below; the value in brackets is what an
empty field computes as). Only market and model assumptions have defaults.
Your real values come from localStorage, or from Supabase once you sign in.

### Your Portfolio

**Check-in (v8.10).** Importing an IBKR activity statement sets the investments, the
unrealised gain %, the **as-of date** (statement period end) and the period's deposits
(`js/ibkr.js`, pure). Each check-in is kept (`ibkr.imports`, last 24): the next one shows
the change since the last, split into *added* (the statement's Deposits & Withdrawals,
only when its period starts at the previous check-in) and *markets*. Warnings: a statement
ending more than 31 days ago, a total more than 25% from the last one. Without a file, a
typed total and date can be used (gain % not refreshed). The date turns red after 3 months.
Under Spending, deposits per month over the last 6 months of statements are compared with
*You really invest*; a gap over 20% is flagged.

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Cash & Savings | `cash` | — (0) | EUR | Earns `cashReturn`, not invested in stocks/bonds |
| Cash Interest Rate | `cashReturn` | 1% | % p.a. | Applied to cash portion only |
| Investable Portfolio | `ibkrTotal` | — | EUR | Loaded from IBKR/broker sync or manual entry |

### About You

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Date of Birth | `dob` | — (age 30) | date | Current age derived from today's date |
| Life Expectancy | `lifeExp` | 100 | years | Simulation ends at this age |
| Plan Start Year | `baseYear` | 2026 | year | Year 0 for all projections |

### Income & Spending

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Monthly Income (net) | `baseIncome` | — (0) | EUR/month | Your take-home income today |
| Your gross pay | `grossNow` | — (off) | EUR/year | v8.27. Only for pension rights: set = each working year adds rights (see [Pension rights per working year](#pension-rights-per-working-year)); empty = none after your statements |
| Taxed as | `taxHousehold` | single | code | v8.27, Where you live tile. `single` = not married, `joint` = married or PACS; only for the take-home estimated from a gross |
| Rent today / month | `propRentSaved` | — (0) | EUR/month | Part of the joint account; a scenario that buys stops paying it from the purchase year |
| Your own spending / month | `samPersonalNow` | — (0) | EUR/month | Spending (v8.8). Personal spending only, without your transfer to the joint account |
| You pay into joint / month | `samPaysIn` | — (0) | EUR/month | Spending (v8.8). Your monthly transfer to the joint account |
| She pays in / month | `partnerPaysIn` | — (0) | EUR/month | Spending. Her monthly transfer. Joint total = `samPaysIn + partnerPaysIn` |
| Yearly items / year | `yearlyItems` | — (0) | EUR/year | Spending. Trips, courses, gifts: **shared**, split by her share, now and in retirement |
| Spending in retirement | `retSpendChange` | 0% | % | One change on all spending once you stop (own, joint, yearly items, costs if alone); −50 to +50 |
| Child benefit / month | `childBenefit` | — (country preset) | EUR/month | v8.28, Child tile. Lowers the child cost; empty = Germany 259, France 0 |
| Health insurance once you stop / month | `healthAfterStop` | — (country preset) | EUR/month | v8.26, in the **Where you live** tile (v8.26.1). Paid from your stop age until your first state pension; empty = the preset of the country you live in that year (see [Health insurance once you stop](#health-insurance-once-you-stop)) |
| (last refresh) | `spendUpdated` | — | date | Stamped when one of the four numbers is edited; red after 6 months |
| Bad-year cut | `guardCut` | 10% | % | v8.38 guardrail: living costs cut in simulated years more than ~17% behind the plan (0 = pure 4% rule) |
| Withdrawal Rate | `swr` | 4% | % | Retired in v8.38 with the % of portfolio mode (hidden, kept for saved states) |

### Market Assumptions

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Stock Return (annual) | `stockRet` | 7% | % p.a. | Nominal (before inflation), after fees |
| Bond Return (annual) | `bondRet` | 3% | % p.a. | Nominal, after fees |
| Inflation | `inflation` | 2% | % p.a. | Applied to all spending and income |
| Bond Allocation (today) | `bondAllocNow` | 0% | % | Current bond share; stock = 100% − bonds |
| Bond Allocation (at retirement) | `bondAllocRet` | 40% | % | Target bond share at retirement |

The Markets card lists the assumptions you changed from these defaults, and **Reset to defaults** puts them all back (`js/assumptions.js`, v8.9).

### Where you live (v8.11)

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Country today | `retCountry` | France | — | Where you live now (country code). Its preset rate applies until a planned move |
| Tax on gains today | `taxNow` | preset | % | Optional override of today's preset |
| Planned moves | `state.residence` `[{from, country, tax, col}]` | none | year, code, %, % | From a year: the country's preset tax rate (or your override) and a cost of living in % of today (100 = same) |
| Planned rent changes (Flat move) | `state.rentMoves` `[{from, rent, off}]` | none | year, EUR/month, scenario ids | Replaces the rent today from that year, in the scenarios it is switched on for (a new one starts off everywhere, v8.18.4). In a scenario that buys, a move in or after the purchase year changes nothing (no rent once you own; the rent that year is what buying saves); the tile and the grid say so |

**Per year.** `taxRateAt(gl, yr)` is the rate where you live in year `yr`: every sale in
the projection, the tax gross-up at retirement, and the fixed-mode target's year-by-year
gross-up (`tmAt`) use it. `colAt(gl, yr)` scales all spending **except housing** (rent,
mortgage) and child costs. Presets (`js/taxTable.js`) are flat rates on the gain part of a
sale; Germany is **18.5%** since v8.11 (26.375% on 70% of the gain: equity funds are 30%
tax-free), France 30% (PFU). Each country's note (`js/countries.js`) says what is not
modelled.

**Rent.** Rent today (`propRentSaved`) is part of the joint account (`rentInJoint`): the
joint costs in year `yr` are `(joint − rent today) × col + rentAt(yr)`, and buying saves
whatever rent applies that year (living alone: 70% of it, the share inside the "if alone"
costs). The retirement % change applies to everything but rent. Editing rent today moves
the two joint transfers by the same amount, split like today's (only for a change, not a
first entry).
| Unrealized Gain Fraction | `gainFrac` | 25% | % | % of your portfolio that is capital gain today; auto-filled from IBKR CSV import, editable & synced |

### Future Income

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| German pension / month | `pensionAmt` | — (0) | EUR/month | Gross, as printed on the statement (v8.9: one row per country); the plan uses it net (v8.19) |
| German pension age | `pensionAge` | 67 | years | Legal age; change only to defer |
| French pension / month | `pension2Amt` | — (0) | EUR/month | Gross, as printed (basic + Agirc-Arrco); empty = no rights in France |
| French pension age | `pension2Age` | 64 | years | Legal age; change only to defer |
| Other countries' pensions | `state.pensionsMore` `[{country, amt, age, ded}]` | none | code, EUR/month gross, years, % | "+ Add a country" (v8.19); `ded` = % taken off at payout, empty = 0; used net |
| (last statement) | `pensionUpdated` | — | date | Stamped when a pension amount is edited; red after 12 months |
| Windfalls (Name, Year, Amount) | `state.windfalls` `[{name,yr,amt,off}]` | none | text, year, EUR (after tax, euros of that year), scenario ids | One-time lump-sum inflows in the **Changes** tab, "Might happen" lane; switched per scenario in the scenario grid, one row per windfall labelled with its name (v8.18; "Windfall" when unnamed). A new windfall starts switched off everywhere (v8.18.4). `off` lists the scenarios it is switched off for; absent = on everywhere, so windfalls saved before v8.4 keep applying to every scenario (legacy `wf0/1/2` fields auto-migrate) |

### Partner (global, toggled per scenario)

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Her take-home / month | `partnerInc` | — (0) | EUR/month | Sets her share of shared costs once one of you stops working (or your pay changes). Never added to your income |
| She keeps for herself / month | `partnerKeeps` | 500 | EUR/month | v8.42. Always hers. Once one of you stops, she pays at most half of the shared costs and at most her income minus this; what is missing is spent less by both |
| Age she stops working | `partnerRetAge` | 45 | years | Her age; her salary stops then |
| Her year of birth | `partnerBirthYear` | — (same as you) | year | Optional; shifts when her stop and pension ages are reached |
| Her pension / month | `partnerPension` | — (0) | EUR/month | Gross as printed, from her pension age; used net of its country's charges like yours (v8.25) |
| Her pension country | `partnerPensionCountry` | DE | code | DE −12.4%, FR −9.1%, XX = other, as printed (v8.25) |
| Her pension age | `partnerPensionAge` | 67 | years | |

Removed in v8.8 (still carried in saved payloads, never read): `spendNow`, `spendRet`,
`partnerModel`, `partnerSpendMult`, `sharedNow` (now the sum of the two transfers),
`sharedRet`, `samPersonalRet`, `soloShared` (always derived), `partnerPersonal`,
`partnerPortfolio`, `partnerGainFrac`, `shareMin`, `shareMax`. Older payloads are mapped
once by `js/spendMigration.js` (see [Partner Model](#partner-model)).

### Property (global, toggled per scenario)

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Purchase Year | `propBuyYear` | 2029 | year | Year of purchase |
| Purchase Price | `propPrice` | — (0) | EUR | Total property price |
| Down Payment | `propDownPct` | 20% | % | % of price paid up front |
| Buying costs | `propTxCostPct` | country default | % | Transfer tax, notary, land registry, agent. Empty = default of the country you live in that purchase year (Germany 10%, France 8%, elsewhere 8%; `buyCostPreset`) |
| Mortgage Rate | `propMortgageRate` | 3.5% | % p.a. | Rate while it is fixed |
| Rate fixed for | `propFixedYears` | whole loan | years | v8.13. Empty = fixed for the whole loan |
| Rate after | `propRateAfter` | same | % p.a. | v8.13. Rate on the balance left after the fixed period, same end date |
| Ownership charges + upkeep | `propCharges` | — (0) | EUR/month | v8.13. From the purchase year, for good, inflation-indexed; shared like the joint costs. Empty while a scenario buys → banner warning |
| Her share of down payment + costs | `propHerShare` | 0% | % | v8.13. Paid from her savings in scenarios with her |
| Mortgage Term | `propMortgageTerm` | 25 | years | Amortization period |
| Rent today (Housing tile) | `propRentSaved` | — (0) | EUR/month | The rent you pay now (inside the joint account). Entered once; a scenario that buys stops paying whatever rent applies from the purchase year. Empty while a scenario buys → banner warning |

**How buying counts (v8.13).** `mortgageSchedule` gives the payment while the rate is
fixed and, with a rate after, the payment on the balance left over the remaining years
(`mortgagePaymentAt(gl, yr)`).
Ownership charges are a lifelong housing cost (`ownershipAnnual`; not scaled by cost of
living). Your part of the down payment and buying costs is `purchaseCostFor` (minus her
share with her). The grid's **Home equity when you stop** row = price growing with
inflation from the purchase year minus the loan left (`homeEquityAt`); it is part of your
net worth, never of the FIRE number.

### Child (global, toggled per scenario)

| Parameter | Input ID | Default | Unit | Notes |
|-----------|----------|---------|------|-------|
| Birth Year | `childBirthYear` | 2027 | year | Child's year of birth |
| Annual Child Cost | `childCostYearly` | — (0) | EUR/year | Total out-of-pocket cost per year |
| Dependent Until Age | `childCostUntilAge` | 25 | years | Costs apply from birth until this child age |
| Parental Leave (months) | `childMaternityMonths` | — (0) | months | Months of reduced income in birth year |
| Income During Leave | `childMaternityIncome` | — (0) | EUR/month | Your income during those leave months |
| Her parental leave | `partnerLeaveMonths` | — (0) | months | v8.12: her months on leave in the birth year (max 12) |
| Her income during leave | `partnerLeaveIncome` | — (0) | EUR/month | Her net leave pay those months |

**Her leave moves the split (v8.12).** In the birth year, in scenarios with the child,
her salary is `partnerInc × (12 − m) + partnerLeaveIncome × m` (inflated), and the split
that year follows both incomes (pro rata) instead of what she pays in today, like your
own leave (`partnerIncomeAt(yr, gl, draw, sc)`, `twoPersonCost`).

---

## Withdrawal Modes

**One withdrawal logic since v8.38 (owner): the 4% rule's.** Every retirement year
spends a fixed real budget (your costs in that year, inflation-adjusted) and sells what
the portfolio must provide after pensions, grossed up for tax on the gain part. Income
beyond the budget is reinvested. The "% of portfolio" mode is gone; a saved
`wdMode: 'swr'` is ignored, and its engine branch is no longer reached.

The budget is built from the same inputs as today's costs: your own spending, your
part of the joint account (with the partner: what is left after her share), yearly
items, the % change once you stop, health insurance until the first state pension,
child costs, the loan and ownership charges, less the rent a purchase saves
(details per topic below; `budget` in `project()`'s retirement branch).

**Bad-year guardrail (`guardCut`, default 10%; v8.40, audit 2026-12-17 F2).** In a
simulated history, when this year's **withdrawal rate** (the net need from the
portfolio, budget − pensions, without a one-off purchase, over the money at the start
of the year) is **more than 20% above the plan's rate in its first retirement year**,
living costs that year are cut by `guardCut`. Mortgage, child, ownership and health are
never cut, and nothing is cut in the **last 15 years** of the plan. This is
Guyton-Klinger's capital-preservation rule, one capped step. The plan itself assumes
average years and never cuts. (v8.38 to v8.39 compared the money with the plan's
growing path instead, which cut in about a third of all retirement years.)

**Stop age at 90% confidence (v8.38, issue #22).** The plan's stop age (average
markets) is only a starting point. The Results use the earliest age from it, up to 75,
at which **at most 1 market history in 10 has a year below 90% of budget**
(`mcFindStopAge`, bisection, full set of histories, in the worker). With a fixed budget
a year can only fall that short once portfolio and cash have both run out, so this is
the age at which at most 1 history in 10 runs out of money before your life
expectancy. The tile shows that age with the average-markets age under it; until it
arrives the average-markets age is shown, dimmed. The **FIRE number** shown is then the
portfolio the plan has at that age, with its **year-1 withdrawal rate** (gross sale ÷
that portfolio) to compare with the 4% rule; "Progress today" and the chart's target
line use it.

---

## FIRE Number Calculation

Two FIRE numbers exist:

- **The DCF number** (`proj.fireTarget`, `computeFireTarget()`): the portfolio needed
  at the stop age to pay every future year's net need until life expectancy at average
  returns. It sets the **average-markets** stop age, the Explanation tab and the
  saved versions' "fire" figure.
- **The 90% number** (`fire90`, `with90()` in `js/ui/cards.js`): the portfolio the plan
  has at the **90% stop age**. The tiles, "Progress today" and the chart show this one
  once the Monte Carlo search has answered (the DCF number until then).

### The DCF number

The FIRE number equals the portfolio needed to fund every future year's net need,
discounted at the portfolio return at the stop age (`rFrom`):

```
alone:    need_k = max(0, spending_k − pensions_k) + health_k + child_k + loan_k + ownership_k − rentSaved_k
partner:  need_k = max(0, your self-funded cost_k − pensions_k)   (selfFundedCost: her share of the
                                                                     shared costs follows both incomes)
FIRE Number = Σ_k need_k × TaxMult(k) / (1 + r)^(k+1)  +  a home bought at or after the stop, discounted
```

Her salary and pension are never your income: with the partner they only lower your
share of the shared costs. Windfalls are not credited (they raise the projection, not
the target).

**Since v8.5 the sum is taken year by year**, because the tax gross-up is not
constant. Selling proportionally keeps the portfolio's gain fraction, but every
year of growth on what remains adds gain with no cost basis, so a sale k years
into retirement is taxed on a larger share:

```
g(k)       = 1 − (1 − g_ret) / (1 + r)^(k+1)          g_ret = gain fraction at retirement
TaxMult(k) = 1 / (1 − g(k) × taxRate(year))          (v8.11: the rate where you live that year)
```

The old constant `TaxMult(g_ret)` understated the target: in the 192-household test
set, 96 stop ages looked funded (net worth up to 14.7% above the target) and still
ran out of money; with the rising gain fraction none does beyond a 2% margin. With
the tax held flat the year-by-year sum equals the closed form below to the euro
(tested).

The **annuity PV formula** (the pre-v8.5 closed form, kept for that equivalence test) is:

```
PV(C, r, g, n) = C × [1 − ((1+g)/(1+r))^n] / (r − g)
```

The gain fraction at retirement is the one the projection **tracks to your stop
date** (contributions raise cost basis, growth raises the gain share), typically far
higher than today's; using today's would understate the target.

**Stopping in the current year.** If the stop age is your age today, the DCF still
counts the first year as a full year, while the projection only has the part of the
year left (v8.40). The DCF number is then slightly high, which only makes stopping
today look harder than it is.

---

## Year-by-Year Projection

Each row is one calendar year. `values` are the money at the **start** of the year;
every flow happens at its end, after the year's growth.

**The first year runs from today (v8.40, audit 2026-12-17 F1).** "Today" is the date of
the portfolio figure: the end date of the last IBKR statement, else the day you open
the app (`gl.yearElapsed`, the part of `baseYear` already behind you). The first row
only adds what is still ahead: growth `(1 + r)^(1 − yearElapsed) − 1`, and pay,
spending, child, loan, ownership, rent saved, pensions and the budget × `(1 −
yearElapsed)`. One-off events (a purchase, a windfall) count in full. Every later row
is a full year from 1 January. Before v8.40 the first row always added a full year,
so late in the year a year of growth and savings that had already happened was counted
twice (up to a year too early on every stop age). The German yearly fund tax is owed
for the whole first year, on an estimate of the 1 January value.

### Accumulation Phase (before retirement)

```
alone:    Net Flow = Pay − Spending − Child − Loan − Ownership + Rent Saved − Purchase
partner:  Net Flow = Pay − (your own + shared − her contribution) − your part of the purchase
Portfolio(t+1) = Portfolio(t) × (1 + r) + Windfall − Fund tax + Net Flow     (r: glide path)
```

- Pay: your take-home, or the latest planned pay change that applies; in the child's
  birth year your parental leave months at your leave pay.
- Spending alone: your own + 70% of the joint account and yearly items + 70% of the
  rent that year (`soloSpend`).
- With the partner: her contribution is her share of the shared costs (what she pays
  in today while both pays are today's; else both incomes pro rata, `twoPersonCost`).
- A negative net flow is a sale and pays tax on its gain part. If it exceeds the
  portfolio, the rest comes from cash; if cash runs out too, the year is flagged
  **⚠ Underfunded** instead of being written off.

### Retirement Phase

```
Budget  = your costs that year (as above, retirement values: spending × the % change
          once you stop, + health until the first state pension)
Need    = Budget − guardrail cut (Monte Carlo only) + Purchase − Pensions
Need > 0: Gross sale = Need / (1 − gainFrac_now × taxRate(year))
Need ≤ 0: nothing sold; the surplus is reinvested and added to cost basis
Portfolio(t+1) = Portfolio(t) × (1 + r) + Windfall − Fund tax − Gross sale + Surplus
```

If the portfolio is exhausted, the rest comes from cash; when both are empty the year's
unpaid part is the **shortfall** (`row.shortfall`), and the first such year is
`infeasibleYear` (**⚠ Underfunded**). Pensions are your own (net of social charges,
indexed to inflation from today); her income is never your income.

---

## Inflation Adjustments

**All amounts are inflation-adjusted** using compound growth from the plan start year:

```
Inflation Factor at year t = (1 + inflation_rate)^t
```

Applied to:
| Item | Applied in |
|------|-----------|
| Your pay and planned pay changes | Accumulation phase |
| Your spending, joint account, yearly items | Both phases |
| Her pay and pension (for her share of the shared costs) | While she is in the scenario |
| State pensions | From their start ages |
| Child costs and child benefit | During child years |
| Rent, rent saved, ownership charges | Every year / after a purchase |
| Health insurance once you stop | Until the first state pension |
| Purchase price (today's money) | Raised to the purchase year |

Windfalls are typed in nominal € of their year and are not inflated. The loan payment
is flat in nominal terms.

**Key assumption:** All real amounts are entered in **today's money**. The calculator converts them to **nominal (future) money** by applying inflation, then discounts back to present value where needed.

---

## Capital Gains Tax Model

### What `gainFrac` Represents

`gainFrac` (default 25%) is the **fraction of your current portfolio that is unrealized capital gain**. If your portfolio is €200,000 and 25% is gain, then €50,000 would be taxable if you sold everything today.

It is a visible input in the **Tax & Country** section, is **auto-filled** when
you import an IBKR CSV (from the statement's cost-basis columns), and is
**persisted/synced** like every other field. The FIRE target's tax gross-up uses
the gain fraction **projected to your retirement date** (see Cost Basis
Tracking), not this starting value.

### Cost Basis Tracking

During accumulation the calculator tracks your cost basis:
- **Contributions (positive net flow):** add to cost basis
- **Windfalls:** add to cost basis
- **Drawdowns (negative net flow):** reduce cost basis proportionally

```
fractionSold = |drawdown| / portfolio
costBasis(new) = costBasis × (1 − fractionSold)
```

### Tax on Withdrawals

Every sale pays capital-gains tax on its gain part: in retirement, and since v8.24
(audit 2026-11 F1) also **before you stop** — the purchase cash, a year where your pay
is below your costs, a leave year. The row shows it as `sold` and `taxPaid`; if the
portfolio cannot cover it, the rest comes from cash (untaxed), then the year is
underfunded. Each withdrawal incurs capital gains tax on the gain portion:

```
currentGainFrac = (portfolio − costBasis) / portfolio
TaxPaid = Withdrawal × currentGainFrac × taxRate
NetReceived = Withdrawal × (1 − currentGainFrac × taxRate)
```

To compute the required **gross** withdrawal to meet a **net** spending need:

```
GrossWithdrawal = NetSpending / (1 − currentGainFrac × taxRate)
```

**Tax rates by country** (v8.29): 70 retirement countries, listed by name,
each with one rate on the **gain part** of a sale (`COUNTRY_TAX` in `js/taxTable.js`) and a
note on where it comes from and what it leaves out (`COUNTRY_NOTES` in `js/countries.js`,
shown under Where you live). Researched for 2026 for one profile: an EU citizen who
becomes a new tax resident, has no local job and lives off EU UCITS equity ETFs held at a
foreign broker, realising roughly €25–40k of gain a year. Progressive scales use the rate
at that level; territorial systems, remittance rules and long tax holidays give 0;
holding-period exemptions assume long-held lots. Examples: France 31.4% (flat tax with
the 2026 social charges), Germany 18.5%, Spain 21%, Portugal 28%, Belgium 10% (new 2026
tax), Ireland 38% (fund exit tax), Netherlands 36% (box 3, approximated), Thailand 12%,
Malaysia, Panama, Costa Rica, Georgia, UAE 0%, Japan 20.3%, UK 18% (after a 4-year exemption), US 40% (PFIC rules on European funds). Taxes that do not fit a rate on gains are
not modelled (wealth taxes, yearly taxes on unrealised gains in the Netherlands, Denmark
and Ireland), and notes flag low-confidence rates. Not tax advice: type your own rate in
**tax on gains** to override. Germany's yearly fund tax is modelled (below).

### German yearly fund tax (Vorabpauschale, v8.28)

In every year you live in Germany, accumulating funds are taxed on a notional yield,
paid from the portfolio (`vorabAt` in `js/engine.js`, row `vorabTax`, table row
"German yearly fund tax"). The taxed amount is added to the cost basis, so it is not
taxed again at the sale: the tax is paid earlier, not twice.

```
base = min(start-of-year value × Basiszins 3.20% × 70%, the year's gain), ≥ 0
tax  = max(0, base − allowance / 0.7) × rate on gains (Germany 18.5%)
allowance = 1,000 € (2,000 € married or PACS), nominal
e.g. 1,000,000 € at +7%: base 22,400 → (22,400 − 1,428.57) × 18.5% = 3,879.71 €
```

Simplified: the 2026 Basiszins is kept for later years (it follows long-term German
bond yields); the allowance is not used by sales elsewhere in the model; bond funds
are treated like equity funds; distributions are not modelled separately.

---

### Your cost in a year

Your cost in any year is one definition, `rowCost(row)` = spending + child + loan +
ownership − rent saved − her contribution; the year table shows every one of those
rows, so income − cost − purchase = net flow is visible. (The % mode rules of v8.24 to
v8.37, "funded means every year" and the reserve for costs that end, were removed with
the mode in v8.38.)

---

## Portfolio Return & Glide Path

The portfolio return varies by age using a **linear glide path** from your current allocation to the target retirement allocation:

```javascript
function portReturnAt(gl, age, retAge) {
  const sf = age <= currentAge ? stockAlloc
           : age >= retAge    ? (1 − bondAllocRet)
           : stockAlloc + (targetStock − stockAlloc) × (age − currentAge) / (retAge − currentAge);
  return sf × stockRet + (1 − sf) × bondRet;
}
```

**Example (defaults, retiring at 45):**

| Age | Stock % | Bond % | Return |
|-----|---------|--------|--------|
| 31 (today) | 100% | 0% | 7.0% |
| 38 | 80% | 20% | 6.2% |
| 45 (retirement) | 60% | 40% | 5.4% |
| 60+ | 60% | 40% | 5.4% |

The glide path ensures a smoother transition and reduced sequence-of-returns risk near retirement.

---

## Coast Number

The Coast Number is the **minimum portfolio you need today** such that — even if you make zero further contributions — the portfolio will grow to your FIRE Number by retirement age on its own.

```
growthFactor = ∏ (1 + portReturnAt(age)) for each year from now to retirement
               (the first factor to the power of the part of the year left, v8.40)
CoastNumber  = DCF FIRE Number / growthFactor
```

**Coasting** status is shown if your current portfolio (investments + cash) ≥ Coast Number.

**Practical use:** If you're coasting, you only need to cover living expenses from income — you no longer need to save aggressively for retirement. Your portfolio does the heavy lifting.

---

## Scenarios Tab and Result Tiles

### Plans (v8.3; in the Changes tab since v8.17)

Buying a home and having a child are **plans**: things that might happen, each
described once as plans (the "Might happen" lane of the Changes tab; your
partner is a fact in the "Now" lane). Each card keeps its "Used in A–E" switches. A plan
is **set up** once something that changes the numbers is entered: a purchase price
for the home, a yearly cost or months of parental leave for the child
(`plansSetUp()` in `js/checks.js`). A plan that is not set up has no row in the
scenario grid, its card says so, and its switches are ignored by the calculation
(`effectiveFeatures()` in `getScenario`), so a forgotten switch can never apply
half a plan, such as rent saved without a purchase. The home card does not ask for
the rent that stops: it shows your **rent today**, entered once in the Housing tile.

### The scenario grid (v8)

The Scenarios tab is one grid: labels once on the left, one column per scenario.
Rows: the scenario **name**, the three **life events** (with partner, buy property,
have a child, each an on/off switch per scenario), one switch row per **windfall**
and per **pay change** set up as plans, per planned rent and move abroad (v8.17). Since v8.32 the
Scenarios tab models life events only: what each scenario gives is shown once, on the
**Results tiles** (table below).

**Stop ages are automatic (v8.1).** There is no stop-age input: each scenario stops
at its **earliest funded age**. `earliestStopAge()` in `js/ui/cards.js` projects
every age from max(30, current age) to min(75, life expectancy − 1) and keeps the
first where `isFunded()` holds: net worth at stop ≥ the DCF FIRE number **and** the
money lasts (no infeasible year, no depletion before life expectancy). That is the
**average-markets age**; the Monte Carlo search then moves it to the 90% age (see
Withdrawal Modes). With the
partner on, "funded" means **your** costs are covered while she keeps working to
her own stop age. A scenario with a missing input is not searched. No funded age → "not by 75",
shown at 75. `withStopAges()` runs once in `recalc()` (`state.lastDetStops`); the Monte Carlo
search starts from those ages and `withConfidenceAges()` applies its answer, so every
view shows the same age. The old `s{n}_ret` values stay saved (hidden) for
older builds.

Results tile rows (v8.33: the owner's choice of FIRE metrics; each row once):

| Row | Meaning | Source |
|---|---|---|
| Stop year | v8.38/39: the year of the 90% stop age (earliest age with ≤ 1 history in 10 below 90% of budget; the age is in the chip); under it, the average-markets age | `mcFindStopAge()` via `withConfidenceAges()` |
| Chip | v8.39: **{age} yo**, the 90% stop age (dimmed while it is worked out); × Not by 75 when no age up to 75 passes; ⚠ Missing input. The v8.37 Safe / Tight / Risky verdict was removed: at a 90% stop age it read the same on every tile | `renderSummaryTiles()` |
| vs Plan tag | next to the age label (v8.39.3): ▲ / ▼ years ahead/behind the saved plan, to 0.1 y; "on plan"; only with a plan | `vsPlanCell()` ← `computeCardMetrics().vsPlanExact` |
| FIRE Number | the portfolio the plan has at the 90% age, "withdraws x% in year 1" (the DCF number while the 90% age is worked out) | `m.fireShown`, `m.wr90` via `fireNumCell()` |
| NW at stop | portfolio + cash + **home equity** at the stop age (scenarios that buy: "incl. home €x"). Context only: the FIRE number is compared with the portfolio | `computeCardMetrics().netWorthAtStop` |
| Progress today | today's holdings (portfolio + cash) ÷ the FIRE number shown, deflated to today's money (`fireShown / (1+inflation)^(stop age − age)`) | `computeCardMetrics().progressNow` |
| ⚠ Underfunded | savings exhausted before the stop (only then) | `computeCardMetrics().infeasibleYear` |
| Money lasts | "runs out at {age}", only when it does not reach life expectancy | `computeCardMetrics().depletionYear` |
| Falls below 90% · Gap in such a year · Bad case (1 in 10) | Monte Carlo risk rows | `mcRiskStats()` via `mcHeadlineHTML()` |

Since v8.34 the five tiles share one row set: a row shown on any tile is shown on
all ("—" where it does not apply), each row is one line, and a sub-line ("w/ pensions",
"incl. home") is reserved on every tile, so the rows line up across tiles.

Progress depends on the scenario: a later stop age has a smaller FIRE number in
today's money, so the same holdings show as more progress.

(The Household FIRE row was removed in v8.8.) The tile figures come from
`scenarioGridResults()` in `js/ui/cards.js`, which only formats `computeCardMetrics()`.
Grid rows have fixed heights, so switching anything never shifts the layout; on a
phone the label column stays pinned and the scenario columns scroll sideways.

**Missing inputs never show as a number.** `js/checks.js` flags spending that was
never entered: a partner scenario while both your own spending and the joint
transfers are empty, or a scenario without the partner while your own spending or
the joint total (for the 70% "if alone" rule) is empty. Those inputs would otherwise
count as €0, which prices a FIRE number of €0 and a false "Funded". Affected grid
columns show "⚠ Missing input" and "—", and a red banner under the tabs names the
field with a Fix button that jumps to it. Every (i) button opens its explanation in a bubble on tap
or click (and on mouse hover); the text is the button's `title` in `index.html`.

### vs Plan (years ahead/behind)

**v8.20: against a frozen plan.** Every saved version keeps, per scenario, the
net-worth path its projection expected (`results[i].path = {t0, y0, v, cal}`: values
rounded to €100; `js/planVsActual.js`). "The plan" is the version picked with
**Use as plan** in the update log, else the latest year-end close, else the latest
version. Today's net worth (IBKR + cash) is compared with that frozen path, so a later
change of assumptions never moves the plan:

```
expected(today) = linear between the path's points. v8.40 (cal: 1): point 0 at t0 =
                  y0 + the part of the year behind the portfolio's date, point k ≥ 1
                  on 1 January of y0 + k, as the projection counts them. Older paths
                  (no cal): point k at t0 + k, t0 = the save moment
gap             = net worth today − expected(today)
years ahead     = round(t* − today), t* = when the path reaches today's net worth
                  (below the path's start: its first year's slope extended back;
                   above its end: "at least" the horizon, open)
e.g. path 100k, 130k, 160k, 190k from 2026.0; mid-2026 with 170k: expected 115k,
     gap +55k, t* = 2028 + 10/30 = 2028.33 → 1.83 → 2 years ahead
```

The Results chart draws the frozen path as the dashed "Plan of <date>" line. While
the plan is a version saved before v8.20 (no path), the old behaviour below is kept and
labelled "re-calculated with today's settings".

**Before v8.20 (fallback):** shown when you have past net-worth snapshots. It is **position-based**: the plan
curve (your history re-projected with plan assumptions) is scanned for the first
year it expected you to reach **today's actual net worth**:

```
years ahead = (plan year at which planValue ≥ actual NW today) − current year
```

Positive = you got here earlier than the plan predicted. This is measured on the
steep accumulation slope, so it is numerically stable. (An earlier version
compared when each curve crossed the FIRE Number line instead — near-flat curves
against a horizontal line made that gap explode into implausible values like
"13y" from small portfolio differences, so it was replaced.)

---

## Partner Model

One model since v8.8 (the Simple model with its spending multiplier, Household FIRE
and her savings ledger were removed: DECISIONS.md, 2026-11-23; v8.23 removed the
Simple model's engine code too, so `partnerModel`, `spendNow`, `spendRet` and
`partnerSpendMult` are no longer read anywhere). Each person keeps their
own money. Your FIRE number covers **your** cost: your own spending plus your part of
the shared costs. Her salary and pension are never your income; they only set her share.
All formulas live in `js/engine.js` (`actualShare`, `partnerShare`, `partnerIncomeAt`,
`householdCosts`, `twoPersonCost`, `selfFundedCost`, `investNowMonthly`,
`partnerContributionNote`, `soloSpend`); cards, tiles, charts, table, Explanation and
Monte Carlo only consume them.

Per projection year `y` (nominal, `infl = (1+inflation)^t`; `m = 1 + retSpendChange`
once you have stopped, else 1):

```
joint      = samPaysIn + partnerPaysIn                       (today's €/mo)
samInc(y)  = before your retirement: your pay (pay changes, parental leave)
             after:  what you live on that year: yourCost(y), or your pension when it is higher
             (v8.42; solved together with the share, `selfFundedCost`; it never follows the markets)
herInc(y)  = partnerInc until HER partnerRetAge (her age via partnerBirthYear)
           + partnerPension from HER partnerPensionAge        (no draw: her savings are not modelled)
share(y)   = while you both work AND your pay is today's (no pay change, no leave):
               min(1, partnerPaysIn / joint)                  (actualShare: what she really pays)
             otherwise:
               herInc / (herInc + samInc);  0 if both are 0   (partnerShare), then limited:
fair(y)    = min(share, 50%) × shared(y)                      (v8.42, splitShared; not on her real share)
contrib(y) = min(fair, max(0, herInc − partnerKeeps × 12 × infl))
trim(y)    = min(fair − contrib, flexible shared costs)       (spent less by both: not rent, loan, child, home)
shared(y) −= trim(y);  share(y) = contrib / shared
shared(y)  = max(0, (joint × 12 + yearlyItems) × m × infl + child cost + mortgage − rent saved)
yourCost(y)= samPersonalNow × 12 × m × infl + shared(y) × (1 − share(y))
```

- **Why her real share only while nothing changes:** what she pays in is today's
  arrangement between today's two incomes. When your pay changes (a pay-change plan,
  parental leave) or either of you stops, the arrangement would be renegotiated, so the
  share follows the two incomes. On the owner's saved values this keeps every stop age
  identical to v8.7.
- A property purchase cost stays on your side (not shared). Child costs and the
  mortgage minus rent saved are shared, split by the same share.
- The share uses **start-of-year** values (no iteration), like the rest of the loop.
- **Scenarios without the partner** use `samPersonalNow + soloShared` (× m once you
  stop), where `soloShared = round(0.7 × (joint + yearlyItems / 12))` always (one person
  spends about 70% of a couple: OECD-modified scale 0.67, square-root scale 0.71).
  Child and property costs are all yours. One source: `soloSpend(gl, retired)`.
- **Read-outs** under the four numbers (`js/ui/spending.js`, engine `investNowMonthly`):
  the joint total and the rent in it, her share today, and *You really invest* =
  take-home − your year-one cost.
- **Missing inputs** (`js/checks.js`): a partner scenario needs your own spending or a
  joint total; a scenario without her needs your own spending and a joint total (for
  the 70% rule). Otherwise the grid shows "missing", never a confident €0 target.

**Your FIRE number with a partner** — the DCF `fireTarget` (average-markets stop age,
Coast number). Your cost is the same as in the projection (v8.42):
your income for the split is what you live on,
so the share solves `c = P + S × (1 − share(herInc, c))` (closed form, `selfFundedCost`).
The v8.42 limits are then applied to that share, which is still the fixed point (tested).

- `Σₖ max(0, yourCost(y) − your pension(y)) × taxMult_k / (1+r)^(k+1)` year by year to
  `lifeExp`, plus a retirement-era purchase cost. (The % mode year-one rule and its
  "stricter rule", v8.19, went with the mode in v8.38.)
- Card note: "Assumes partner contributes X €/mo (today's €) until her age N; after
  that your cost becomes Y €/mo".

### Migration of saved payloads (v8.8)

A payload without `samPaysIn` is mapped once (`migrateSpending`, pure, tested):
joint = old `sharedNow`; she pays in = the old `partnerPaysIn`, else `joint × ` today's
pro-rata share with the old floor/cap; you pay in = joint − she pays in (≥ 0); separate
retirement amounts become one `retSpendChange` = total retired ÷ total now − 1 (rounded
%). A Simple-model payload keeps its monthly spending as your own spending and leaves
the joint transfers empty (the missing-input banner asks for them). The old fields are
carried through every later save unchanged (`RETIRED_FIELDS` in `js/sync.js`).

---

## Child Cost Model

When you toggle **"With Child"** for a scenario:

### Annual Costs

```
childCostAt(yr) = max(0, childCostYearly − childBenefit(yr) × 12) × (1 + inflation)^(yr − baseYear)
```

**Child benefit (v8.28):** what you receive for the child lowers its cost every year
(`childBenefitAt`), while the cost runs and at most until 25: `childBenefit` if typed
(€/month, today's money), else the country you live in that year: Germany Kindergeld
259 € (2026); France 0 (family allowances start with the second child; the PAJE base
allowance is means-tested out at higher incomes). Kinderfreibetrag (the German tax
allowance, worth slightly more at high incomes) is not modelled: conservative.

Costs apply for every year where:
```
0 ≤ (yr − childBirthYear) < childCostUntilAge
```

Costs are added to expenses in **both accumulation and retirement phases**.

### Parental Leave (Birth Year Only)

In the child's birth year, your income is reduced:

```
Income in birth year = (12 − leaveMonths) × monthlyIncome
                     + leaveMonths × childMaternityIncome × inflationFactor
```

Where `leaveMonths = min(12, childMaternityMonths)`. The leave income is
inflation-adjusted like every other amount (it is entered in today's money).

### Impact on FIRE Number

Child costs increase the FIRE target by their present value:

```
childCostPV = PV of all inflated annual child costs from retirement date
              discounted at portfolio return rate
```

---

## Property Model

**Price (v8.25):** typed in today's money; the plan pays it grown with inflation to the
purchase year (`priceAtBuy`: price × (1 + inflation)^(buy year − plan year)), and the
loan, the cash and the equity all start from that figure. House prices are assumed to
follow inflation (0% real). A home you own keeps the price paid. The year-end rollover
raises a planned price with the other today's-money amounts, so the purchase-year price
does not move:

```
e.g. 300,000 today, bought in 2032 from 2026 at 2%: 300,000 × 1.02^6 = 337,849
     cash at 20% + 8% = 94,598; loan 270,279
```

When you toggle **"With Property"** for a scenario, three cash flows are modeled:

### 1. One-Time Purchase Cost

In `propBuyYear`, or this plan year if that year has passed and you have not confirmed the
purchase (`buyYearFor`, v8.41: before, the cash was then never charged):
```
PurchaseCost = propPrice × (propDownPct + propTxCostPct)
```

Example: €400,000 property, 20% down + 8% transaction = €112,000 up front.

### 2. Monthly Mortgage Payments

Standard amortizing mortgage (flat payment over term):
```
monthlyPayment = principal × mr × (1+mr)^nm / ((1+mr)^nm − 1)
```

Where:
- `principal = propPrice × (1 − propDownPct)`
- `mr = propMortgageRate / 12` (monthly rate)
- `nm = propMortgageTerm × 12` (total months)

Payments continue from `propBuyYear` to `propBuyYear + propMortgageTerm`.

### 3. Rent Savings

From `propBuyYear` until life expectancy:
```
annualRentSaved(yr) = propRentSaved × 12 × (1 + inflation)^(yr − baseYear)
```

Rent saved grows with inflation and acts as an **income offset** (reduces required withdrawals).

### Net Impact on FIRE Number (Fixed Mode)

The property's net present value impact on the FIRE target:
```
propertyNetPV = PV(purchaseCost) + PV(mortgagePayments, g=0) − PV(rentSavings, g=inflation)
```

If net is positive (costs > savings), it increases the FIRE number. If negative (savings > costs), it decreases it.

---

## Pension / State Pension

Each state pension (v8.9: German `pensionAmt` from `pensionAge`, French `pension2Amt`
from `pension2Age`; v8.19: any other country in `state.pensionsMore`, added with
"+ Add a country") is treated as a **guaranteed inflation-linked annuity** from its own
age. One source for "pension at an age": `pensionMonthlyAt(gl, age)` in `js/engine.js`
(the sum of the pensions started by then); the adjusted target credits each pension that
starts after retirement separately (`pensionList`).

Amounts are typed **gross, as printed**. Since v8.19 the plan uses them **net, what lands
in your account** (the owner's choice): `getGlobals` converts each with `pensionNet` in
`js/pensions.js`, so every engine figure (`pensionMonthlyAt`, `pensionList`, targets,
projection, Monte Carlo) sees the net amount. Deductions: Germany 12.4% (health insurance
for pensioners 7.3% + half the average add-on 1.45% + long-term care 3.6%), France 9.1%
(CSG 8.3% + CRDS 0.5% + CASA 0.3%, full rate); another country has no preset: its row has
a "taken off %" field (empty = 0%, the amount as printed). **Income tax is not deducted**
(it depends on where you live and the household). A read-out shows net next to gross.

```
net pension (€/month, today's money) = gross × (1 − deduction)
e.g. German 800 gross → 800 × (1 − 0.124) = 700.80 used by the plan
```

### Pension rights per working year

The amounts on the statements are what you have **earned so far** (German
Renteninformation: the pension without further contributions; French relevé: the
quarters you have now). When your gross pay is set (`grossNow`), every year from
today until the year before a scenario's stop age adds rights in the country you live
in that year, at that year's gross (`grossPayAt`: today's gross, or the pay change that
applies; a break earns nothing). `accruedPensions` in `js/engine.js` adds them, net, to
the German and French pensions inside the scenario overlay (`scGl`), so every figure
(targets, projection, cards, Monte Carlo, the stop-age search) sees the pension that
stop age earns. Today's money; pension point values are assumed to keep pace with
prices (they usually follow wages: slightly conservative).

```
Germany (2026): gross €/month per year = min(gross, 101,400) / 51,944 × 42.52
France: basic   = 50% × min(gross, PASS 48,060) × 4 / 172 / 12      (full rate assumed)
        Agirc-Arrco = (6.20% × T1 + 17.00% × T2) / 20.1877 × 1.4386 / 12
                      T1 = min(gross, PASS), T2 = min(gross, 8 PASS) − PASS
then net as above (Germany −12.4%, France −9.1%)
e.g. 60,000 gross: Germany 49.11 €/month a year (43.02 net); France 76.32 (69.37 net)
```

Sources: Rentenwert from 1 July 2026 (DRV), the 2026 ceiling and provisional average pay
(Sozialversicherungsrechengrößen 2026), Agirc-Arrco purchase price 2025 and point value
(unchanged in Nov 2025). Limits: France's full rate needs 172 quarters (all EU careers
count) or age 67, otherwise a discount applies that is not modelled; your best-25-years
average is approximated by each year's pay; other countries add no rights.

### Gross and take-home

`js/netPay.js`, for an employee, 2026 rules, today's money (simplified: no church tax,
no child benefit, no benefits in kind):

- **Germany:** employee contributions pension 9.3% + unemployment 1.3% (up to 101,400 €),
  health 7.3% + half the average add-on 1.45% and long-term care 1.8% (+0.6% without
  children) (up to 69,750 €); taxable = gross − 1,230 − 36 − pension − 8.45% health −
  care; §32a 2026 tariff; solidarity surcharge above 20,350 € of tax. Married: splitting
  on both taxable incomes (her gross from her take-home), your share by taxable income.
- **France:** employee contributions (old age, Agirc-Arrco, CEG, CET, CSG/CRDS ≈ 21%);
  taxable = net + 2.9% non-deductible CSG/CRDS, − 10%; barème on 2025 income (11 / 30 /
  41 / 45% above 11,600 / 29,579 / 84,577 / 181,917 €); parts 1 alone, 2 married or PACS,
  +½ for the child (cap 1,807 €); décote. Married or PACS: one household, your share by
  taxable income.
- The child counts from its birth year in scenarios with the child.

### Health insurance once you stop

While you work, health insurance comes out of your salary, so it is inside your
take-home. From your stop age until your **first** state pension (the earliest
pension age of any country, `firstPensionAge`) it becomes a cost of its own; from the
pension on, the pensioner insurance is inside the pension deduction above. One function,
`healthCostAt(gl, yr)` in `js/engine.js`, gives it in nominal €/yr; it is part of your
personal costs (never split with the partner), a cost that ends at the first pension,
counted in `yearOneBudget`, the DCF and every projection row, and never cut by the
bad-year guardrail. Not modelled when neither field below is supplied (unit-test fixtures).

```
health(yr) = monthly × 12 × (1 + inflation)^(yr − baseYear)   while stopped and age < first pension age
monthly    = healthAfterStop if typed, else preset(country you live in that year, gain)
gain       = ½ × your monthly cost today (half of what you sell is gain; rough)
```

Presets (2026 figures, today's €/month), `js/health.js`:

| Country | Preset | Source |
|---|---|---|
| Germany | 21.1% × clamp(gain, 1,318.33, 5,812.50) | Voluntary public insurance (*freiwillig versichert*): reduced rate 14.0% (no sick pay, §243 SGB V) + average add-on 2.9% + long-term care 4.2% without children (3.6% with); minimum assessment base 1/90 of the 2026 *Bezugsgröße* × 30, ceiling = 2026 *Beitragsbemessungsgrenze* |
| France | 90 + 6.5% × max(0, 12 × gain − 24,030) / 12 | PUMa *cotisation subsidiaire maladie*: 6.5% of capital income above 50% of the 2026 PASS (48,060 €) when earned income is low; + a private *mutuelle* of about 90 €/month |
| Other | 250 | A rough default: type your own |

Simplifications: the contribution base is an estimate of realised gains (not dividends or
a spouse's income); private insurance (PKV) is not modelled. A read-out under the field
shows the preset per country and until which age it is paid.

### Inflation Adjustment

```
Pension at future age = pensionAmt × 12 × (1 + inflation)^years
```

### Effect on FIRE Number

Year by year (`dcfLoop`), each year's spending net of the pensions flowing that year
(with two pensions: three periods).

This significantly reduces the required FIRE portfolio if you retire well before pension age.

---

## Windfalls

Any number of one-time lump-sum payments, each with an optional name, a year and an amount, switched per scenario in the scenario grid.

In the projection loop, windfalls are added to the portfolio in the specified calendar year:

```
Portfolio(t+1) = Portfolio(t) × (1 + r) + netFlow + windfall(yr)
```

Windfalls also increase your cost basis (treated as new investment with cost basis = windfall amount).

Windfalls reduce the required savings rate by boosting the portfolio at a specific
point in time. **They are deliberately not credited against the FIRE Number** —
the target stays windfall-free (conservative); the projection curve simply crosses
it earlier when a windfall lands.

---

## Pay Changes (v8.6)

Pay changes are **plans** (the Pay changes tile): a name, a start year, an optional end
year (inclusive; empty = for good) and the take-home per month during it (today's
money; 0 = no pay, e.g. a year off), with an A–E switch per scenario. Since v8.27 a
change can be typed **gross** (€/year, `gross`): its take-home is then estimated where
you live in its start year (see [Gross and take-home](#gross-and-take-home)), shown grey
and used unless you type your own; a change typed as take-home gets its gross by
inverting the same calculator (for pension rights). A gross for a country without a
calculator needs the take-home typed; until then the change is left out. The scenario
grid shows one row per pay change. Outside every change you earn your take-home
from the Pay tile; when several apply in a year, the one that **started latest**
wins (`payIncomeAt()` in `js/engine.js`).

```javascript
pay(yr) = income                                   // baseIncome
for each change c switched on for this scenario:
  if (yr >= c.from && (c.to === null || yr <= c.to) && c.from >= latestStart) pay(yr) = c.amt
annualIncome = pay(yr) × 12 × inflFactor
```

Before v8.6 each scenario had a take-home override (`s{n}_inc`) and one permanent
change (`s{n}_chgYear`, `s{n}_chgInc`). On the first load of an older payload they
become plans (`migrateFromFields()` in `js/payChanges.js`): an override becomes a
change from the plan start year, for good; identical changes in several scenarios
become one plan switched on in each. The old fields stay saved (hidden) and are no
longer read. A permanent pay-change plan projects exactly like the old field
(tested on every golden case).

**Use case:** a 4-day week from 2030, or a part-time "Barista FIRE" phase, or a
year off: one row each, switched on in the scenarios that should include it.

---

## The Changes tab (v8.17)

My Situation and Plans became one tab, **Changes**, with two lanes of tiles and the
impact panel beside them (`js/ui/tiles.js`):

- **Now** (facts, the same in every scenario): Portfolio & snapshots, Spending, Pay,
  Pensions, Housing (rent today), Where you live (country today), You, Partner,
  Assumptions (markets and withdrawal strategy).
- **Might happen** (plans, switched on per scenario): Buying a home, Child, Pay changes,
  Flat move (planned rents), Moving country (moves abroad), Windfalls.

A tile shows a one-line summary and its date badge (red when a check-in is due) and
opens in place; one open tile per lane, remembered per browser. A field reached from the
banner or the review opens its tile. On a phone the lanes stack and the impact panel is a
bar at the bottom ("N changes · biggest effect"), tap to open. The inputs and their ids are
unchanged, so saving, sync and the engine are untouched.

Read-outs (v8.21): Flat move shows the joint account after the move (joint today − rent
today + new rent); Buying a home shows your cash needed (`purchaseCostFor`); Partner shows
the pro-rata share her income gives today next to what she really pays. The update log
folds what each save changed, field by field.

**Your home (v8.22).** Answering "Yes" to "Did you buy your home?" stores `state.home`
(`gl.homeOwned`): the purchase is on in every scenario (`effectiveFeatures`), its cash is
never charged again (`purchaseCostFor` returns 0: it already left the imported
portfolio), rent today becomes 0 and the joint transfers drop by the old rent (split like
today, `rentShift`). The loan (`mortgagePaymentAt`), charges and equity run as before.
From then on the joint transfers exclude the loan payment and home charges, which the
plan adds itself. The Buying a home tile becomes "Your home" in the Now lane.

The impact panel (v8.18.5) is one narrow column: per scenario its stop age (saved → now)
and its FIRE target now (€1.41M) with an up/down icon when it moved by more than 0.5%
since the saved version (`impactRows` in `js/versionsCore.js`), then Save / Undo.

**Imports are snapshots.** An IBKR import writes the year's net-worth snapshot (IBKR
total + cash, its date, what was added and what the markets did since the previous
import; `snapshotFromImport`). One row per year: a later import that year replaces it,
keeping any actuals. Snapshots can also be added by hand. The separate check-in block and
the typed-total fallback are gone.

**Planned rents and moves abroad are switched per scenario** (`off` lists the scenarios
without them, like windfalls; rows in the scenario grid and A–E chips on each move). A
scenario carries its own lists (`plansForScenario` in `js/countries.js`) and every engine
entry point reads the settings through `scGl(gl, sc)`, so the formulas are unchanged.

## Versions, update log and prompts (v8.14)

Edits still autosave (localStorage, then the Supabase row). On top of that, the panel at
the side of the Changes tab compares today's settings with the **last saved version**: the
changed fields (old → new), changed lists, and for each scenario the stop age, FIRE number
and net worth at the end, saved → now. **Save update** (optional note) keeps a dated
version; **Undo all** brings the last version back. The **update log** lists versions
newest first with their effect at the time and compared with today; **Restore** brings
one back as a new version (today's settings are kept first), so a restore can be undone.

Versions live in the saved row (`versions`, last 30, additive): a copy of the settings
(`snapshotOf`: no position list) and the five scenarios' results (`resultsOf`). Pure
logic: `js/versionsCore.js`. While the 90% stop ages are still being worked out, results
are stored as pending and filled in when they arrive (v8.41); if you change a setting in
those few seconds, that version keeps no results and cannot be the plan.

**Two devices.** Each save first looks at the account's copy. If another device saved since
this one last synced and you also changed something here, the app asks which version to
keep (v8.41); otherwise the newer copy is loaded or sent without a question.

**First run.** A payload saved before v8.14 (no `versions`) gets an automatic **Before
Life update** version and a one-time review list (spending moved from the old model,
where you live, pensions per country, rent today, ownership charges); each item has Go and
Done, the list can be dismissed.

**Did this happen?** When a dated plan's year arrives (a planned rent, a move abroad, a
purchase until you confirm it, a birth that some scenarios include, a permanent pay
change), the panel asks. Until you answer about a purchase, the plan pays for it this year.
Yes makes it a fact (rent today / country today replaced, later moves re-based; buying or
the child switched on in every scenario; the new pay becomes your take-home). Not yet moves
it to next year.

## Year-end rollover (v8.15)

Once the calendar has passed the plan's "today" (`baseYear`), the panel offers **Close
{year}** (also in the update log, any time): (1) the closing net worth (IBKR + cash,
editable) is written as the net-worth history row for 1 January of the next year;
(2) `baseYear` moves on a year, so ages move up; every amount typed in today's money that
was **not refreshed during the closed year** is raised by inflation (a list with
checkboxes; pay is unticked by default, a raise is typed instead; v8.26 and v8.41: planned
pay changes, net or gross, and planned rents are in today's money too and are ticked by
default, except a pay change that ended in the closed year or before). With your gross pay
set, the pension rights of the closed year are added to the pension of the country you live
in (v8.41; untick if your statement already counts that year); (3) overdue check-ins are listed; the result is saved as a version
"Year-end {year}". Pure logic: `js/yearEnd.js`.

## The 5 Default Scenarios

| Scenario | Partner | Plans (home, child, pay changes, moves) |
|----------|---------|---------|
| A — Early Retirement | ✗ | off until you switch them on |
| B — Standard Path | ✗ | off |
| C — Barista FIRE | ✗ | off (switch a pay change on for the part-time phase) |
| D — With Partner | ✓ | off |
| E — Everything | ✓ | off |

There is no stop-age input: every scenario's stop age is found automatically (v8.1,
90% confidence since v8.38). Plans start off everywhere (v8.18.4).

You can rename scenarios and switch life events, windfalls and pay changes per scenario on the Scenarios grid; the stop age follows automatically and shows on the Results tiles.

---

## Monte Carlo Simulation

Since v8.30 Monte Carlo lives on the **Results** tab (issue #21; the separate Monte Carlo tab is gone). It stress-tests every scenario against thousands of possible market histories, instead of the single deterministic average-return path used by the other tabs. It answers: *"If I stop at this age, how often does the money run short, by how much, and how wide is the range of outcomes?"* The same search sets the stop age itself (the 90% age).

### Method: historical block bootstrap

Rather than drawing returns from a synthetic bell curve (which understates crashes), each simulated path is built by **stitching together random blocks of consecutive real market years**:

1. A dataset of annual total returns is embedded for **stocks** (MSCI World, developed markets, gross, USD) and a **global government-bond proxy**, covering **1970–2024**.
2. To build one path, the engine repeatedly picks a random starting year and copies a **block** of consecutive historical years (default **5 years**) until the full horizon (today → life expectancy) is filled.
3. Stock and bond returns are always sampled from the **same historical year together**, so their real-world co-movement (correlation) is preserved automatically.

Because blocks are *consecutive* real history, each path keeps realistic short-run dynamics — momentum, volatility clustering, and crash-then-recovery sequences (1973–74, 2000–02, 2008, 2022). Only the *order* of historical episodes is randomized. This is the standard way to get thousands of statistically-distinct multi-decade paths from a finite history, which pure sequential backtesting cannot provide over a 50–70 year horizon.

### Recentering to your assumptions (always on)

The embedded series is developed-markets, USD-denominated history. Each sampled return keeps history's shape but is re-anchored so the **long-run compound (geometric) return equals your** assumed `stockRet` / `bondRet`:

```
1 + recentered = (1 + yourReturn) × (1 + historicalReturn) / (1 + historicalGeoMean)
```

So the **volatility, fat tails, and sequencing are real**, while the **compound
return matches your own forecast** — which makes the Monte Carlo median
consistent with the deterministic tabs (they compound your input directly). An
additive arithmetic-mean shift would instead compound roughly σ²/2 ≈ 1.5
percentage points *below* your input (volatility drag) and silently contradict
the other tabs. Your `stockRet` input is therefore interpreted everywhere as a
**CAGR / geometric** return. Recentering is always on since v8.30 (the old
checkbox is gone): the range must stay centred on your own plan line, and with
raw history (stocks ≈ 9.4% compound) it drifted above it.

> **Note on the data:** the embedded return arrays are *approximate* annual figures compiled from public sources, chosen to reproduce realistic year-to-year dynamics rather than exact index levels. They live in `MC_HIST_STOCK` / `MC_HIST_BOND` in `js/montecarlo.js` and can be edited to plug in your own return history (the two arrays must stay aligned by year and equal in length). **Inflation is kept deterministic** (your inflation input). Checked in the 2026-12-17 audit: bootstrapping real returns instead (history less its inflation) moves the 90% age by 0 to 1 year.

### Inputs (Changes › Assumptions)

| Input | Default | Notes |
|-------|---------|-------|
| Market histories (`mcSims`) | 1,000 | Paths per scenario (500 / 1,000 / 2,500 / 5,000). All five scenarios share the same set of paths for a fair comparison. |
| Years kept together (`mcBlock`) | 5 years | Length of each consecutive-history block. Larger blocks preserve longer real sequences; `1` = single-year resampling. |

### When it runs

There is no Run button. Every change to any input recalculates the plan at once
and, about 0.6 s after the last change, runs Monte Carlo again **in a background
Web Worker** (`js/mcWorker.js`), so the page never freezes. The newest inputs
always win: a run still going when you change something is stopped and replaced.
The scenario on screen is computed first, the other four after, all over the
same set of histories. Until a result matches the inputs on screen it is shown
dimmed with *Working out the 90% stop ages…*. Each run also searches each scenario's
90% stop age (`runConfidenceOrdered` → `mcFindStopAge`). If the browser cannot start a module worker,
the same code runs on the page, one scenario at a time. Runs are reproducible
(seeded RNG): identical inputs give identical results.

### Risk figures (v8.35; from the stop age since v8.36)

Three figures, all built on one quantity, the **shortfall**: the net € a year cannot
pay of its budget once portfolio and cash have run out (`row.shortfall`, engine). Each
year's shortfall is deflated to today's money. A **short year** is one where the
guardrail cut plus the unpaid part exceed **10%** of the full budget before the cut
(`budgetFull`, `SHORT_LIMIT` = 0.9). With a fixed budget that only happens once the
money has run out, so "Falls below 90%" is in practice the share of histories that run
out before your life expectancy (97 to 98% of them, audit 2026-12-17 F3). A guardrail
cut alone is never a short year.

| Figure (tile row) | Definition |
|---|---|
| **Falls below 90%** | share of histories with at least one short year |
| **Gap in such a year** | average shortfall over all short years of all histories (€/yr, today's €), and as a share of those years' budgets |
| **Bad case (1 in 10)** | each history's total shortfall over the whole plan, averaged over the worst 10% of histories; also in years of the plan's average retirement budget (today's €). Green under 0.5 y, amber under 2 y, red above |

Why these: the first says how often, the second how deep, the third how much in total
in a bad case, counting depth and duration (ten years at 85% weigh ten times one year
at 85%). A 95% year adds little to the total and does not count as a short year. The
earlier metrics (survival rate, years on budget, lifetime coverage, worst year, end
values, the histogram) were removed in v8.35 (DECISIONS 2026-12-03): "years on budget"
counted path-years and read about twice as safe as the share of histories that fall short.

#### Where it shows (Results tab)

- **Portfolio Projection** — the solid line stays the deterministic plan (your own return assumptions, the same numbers as the tiles and the year-by-year table). Around it, the active scenario's Monte Carlo range of the same net-worth series: 25–75th percentile (darker) and 10–90th (light). The top of the light band is capped at 110% of the highest of the plan, the target and the 75th percentile so lucky late-life histories don't flatten the plan; the tooltip shows the exact ranges.
- **Scenario tiles** — the three risk rows under the plan rows, dimmed while they update.

**Where the risk starts (v8.36, owner):** at the stop age, from the portfolio the plan
has then. Every history follows the plan's own returns until the stop year; only the
years after it are drawn from history. So the range collapses onto the plan line up to
the stop and opens up after it, and the risk rows answer "if I stop when the plan says
I can, what can go wrong?". Bad markets *before* the stop are not counted: in practice
they would move the stop age, which the plan shows anyway.

### Engine integration

Monte Carlo reuses the exact same `project()` cash-flow engine as the other tabs — all spending, tax, pension, glide-path and add-on logic is identical. The only difference is that `project()` is fed a sampled per-year return sequence (`opts.returnSeq`) instead of the deterministic glide-path return. This keeps the two views consistent and means any change to the planning logic automatically applies to the simulation.

---

## Assumptions & Limitations

### What the Calculator Assumes

1. **All returns are nominal** (before inflation). Real returns = nominal − inflation.
2. **Inflation is constant** at the rate you specify, compounding annually.
3. **The first three tabs are deterministic** — they use constant average returns (no sequence-of-returns risk). For probabilistic sequence-risk analysis, see the shaded range and the risk rows on the Results tiles (see the [Monte Carlo Simulation](#monte-carlo-simulation) section).
4. **Capital gains tax** is applied only on the gain fraction of each withdrawal. It does not model income tax on salary or pension.
5. **Partner pension** is assumed to start at a fixed age and grow with inflation like the state pension.
6. **The mortgage rate** is fixed for `propFixedYears` (default: the whole term), then `propRateAfter` on the balance left (v8.13).
7. **The home's value** grows with inflation only; its equity is shown in "NW at stop" but is never part of the portfolio or the FIRE number.
8. **Child costs are constant in real terms** — `childCostYearly` is in today's money and grows with inflation.
9. **Spending is constant in real terms** in the plan. Only Monte Carlo histories use the bad-year guardrail (10% of living costs, Guyton-Klinger, v8.40).
10. **Cost basis tracking** uses a simplified proportional method. It is not a substitute for actual tax advice.
11. **"Today" is the date of the portfolio figure** (v8.40): the first year only adds the part of the year still ahead. Amounts typed in today's money are read as money of `baseYear`; the year-end close raises them.
12. **Your return inputs are compound (CAGR/geometric) returns.** The deterministic tabs compound them directly, and Monte Carlo recentering anchors the geometric mean to them, so the two views agree at the median.
13. **Surplus income is reinvested.** In retirement, pension/partner income beyond the year's budget is added back to the portfolio (raising its cost basis) rather than discarded.
14. **Accumulation deficits draw down cash** after the portfolio; if both run out, the year is flagged ⚠ Underfunded on the scenario card rather than silently forgiven.

### What the Calculator Does NOT Model

- Variable spending in retirement (spending floors/ceilings)
- Social security means-testing
- Inheritance or estate planning
- Currency risk (all amounts in EUR)
- Healthcare cost inflation (modeled at the same rate as general inflation)
- Tax on salary income during accumulation
- Multiple properties
- Rental income from property

### Key Formula Reference

| Concept | Formula |
|---------|---------|
| Inflation adjustment | `Amount × (1 + inflation)^years` |
| Annuity PV | `C × [1 − ((1+g)/(1+r))^n] / (r−g)` |
| FIRE Number (DCF) | `Σ need_k × TaxMult(k) / (1+r)^(k+1)` |
| FIRE Number (shown) | portfolio the plan has at the 90% stop age |
| Coast Number | `DCF FIRE Number / ∏(1 + r_age)` |
| Tax multiplier | `1 / (1 − gainFrac_at_retirement × taxRate)` |
| Mortgage payment | `P × mr × (1+mr)^n / ((1+mr)^n − 1)` (or `P/n` at 0% rate) |
| Your cost with a partner | `own + shared × (1 − her share)` (see Partner Model) |
| Guardrail trigger | `need / money at start of year > 1.2 × the plan's first-year rate`, not in the last 15 years |
| First year | growth `(1+r)^(1−yearElapsed) − 1`, flows × `(1 − yearElapsed)` |
| MC recentering | `1+r' = (1+yourReturn)(1+r)/(1+geoMean(history))` |
