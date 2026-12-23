# FIRE Planner — Full Audit (financial logic + technical)

Audit date: 2026-07-01. Scope: `index.html` (v6.4, 2,857 lines) and `README.md`.
Line numbers refer to `index.html` at commit `2485130`.

Severity was judged against the owner's saved configuration at the time (SWR
mode, early retirement ages, a partner who keeps working past the owner's
retirement, France CGT). The concrete values are deliberately not recorded here
(see S3).

---

## Part 1 — Critical financial-logic flaws

### F1. SWR-mode FIRE Number ignores capital-gains tax
`computeFireTarget()`, lines 1454–1459:

```js
if (gl.wdMode==="swr") {
  ...
  const annualFromPort = Math.max(0, spendNom - pensionOffset - partnerPenOff);
  return gl.swr>0 ? Math.round(annualFromPort/gl.swr) : 0;
}
```

The `taxMult` parameter is passed in but **never used in this branch** (the DCF
branch uses it everywhere). If you hold exactly this FIRE Number, your gross
SWR withdrawal equals your spending need — but the withdrawal is then taxed, so
you actually receive `gross × (1 − gainFrac × taxRate)`.

- At today's 27% gain fraction and France's 30% rate, the FIRE Number is
  understated by ~8.1% (1/1.088).
- At a realistic at-retirement gain fraction of 50–60% it is understated by
  15–18%.

This is internally inconsistent with the scenario card, which correctly taxes
the income side (`portfolio × SWR × (1 − gainFrac × taxRate)`, line 2149):
holding exactly the FIRE Number will show income *below* target on the card.
The Coast Number (derived from this target, line 2116) and the FIRE Target
chart line inherit the same understatement.

**Fix:** `return Math.round(annualFromPort * taxMult / gl.swr)`.

### F2. Partner income disappears the day *you* retire
`project()`: partner salary is added only in the accumulation branch
(`yr < retYear`, line 1650). The retirement branch (lines 1679+) includes state
pension and partner pension but **no partner salary**, regardless of
`partnerRetAge`.

The saved state had a partner retiring at 67 while the owner's retirement
ages were in the 40s–50s. In a partner scenario retiring at 45, the model threw
away **22 years of partner income (inflation-adjusted)** — while still charging
the household the full partner spending multiplier for those same years.

Consequences, all in the pessimistic direction:
- Gross withdrawals (and therefore CGT) are overstated in every partner
  scenario where the partner works past your retirement age.
- The Monte Carlo "years under budget" / funding-ratio metrics count the
  partner's salary as €0 income (`row.swrIncome`, line 1706, includes only the
  SWR draw + pensions), so budget-adequacy results are significantly worse
  than reality.
- The fixed-mode FIRE Number gives no credit for partner earnings after your
  retirement (`computeFireTarget` has a `partnerPenCredit` but no
  partner-salary credit).

The README states "Partner income stops when partner reaches `partnerRetAge`"
— the code actually stops it at `min(your retYear, partnerRetAge)`.

**Fix:** in the retirement branch, add
`if (sc.hasPartner && age < gl.partnerRetAge) partner salary offsets the
withdrawal need` (fixed mode) and add it to `swrIncome` (SWR mode); add a
matching PV credit in `computeFireTarget`.

### F3. "SWR mode" is not the Bengen/Trinity 4% rule it claims to be
The simulation withdraws `SWR% × current portfolio` **every year**
(line 1697: `gross = portAfterGrowth * gl.swr`). The classic Bengen/Trinity
rule — the research that justifies "4% is safe" — withdraws 4% of the
**retirement-date** portfolio and then adjusts that fixed amount for inflation.
These are fundamentally different strategies:

- Percent-of-portfolio can **never deplete** (the code's own MC note admits
  survival is "~100% by construction"), so the "✓ Lasts / × Depletes" chip on
  SWR scenario cards is always green and carries no information.
- The real risk of percent-of-portfolio is **income volatility**, which the MC
  funding-ratio metrics do capture — good — but the deterministic tabs and the
  README ("this is the classic Bengen/Trinity rule… The portfolio may still
  deplete if returns are poor", Assumption 11) mislabel the strategy. The 4%
  number is not evidence of safety for the strategy actually simulated, and
  historical SWR research cannot be quoted in support of it.

**Fix:** either (a) implement true Bengen withdrawals (fixed real amount set at
retirement = SWR × portfolio-at-retirement), which restores depletion risk and
makes the survival metric meaningful, or (b) keep percent-of-portfolio but
relabel it ("endowment-style % withdrawal"), remove the Lasts/Depletes chip in
SWR mode, and correct the README.

### F4. FIRE Number & Coast Number are taxed at *today's* gain fraction
`project()` line 1559–1560 and `renderMilestone` line 2111:

```js
const fireTaxMult = 1/Math.max(0.001, 1 - gl.gainFrac*gl.taxRate);
const fireAtRetirement = computeFireTarget(sc.retAge, sc, gl, fireTaxMult);
```

`gl.gainFrac` is your portfolio's gain fraction **today** (27%). After one to
three more decades of growth, the gain fraction at retirement will typically be
50–75%. The projection loop itself tracks cost basis correctly and recomputes
year-by-year targets with the true gain fraction after retirement (line
1626–1628) — but the headline FIRE Number, the Coast Number, the on-track
check, and the chart's FIRE Target line all use the too-low current figure.
Combined fixed-mode effect at France 30%: FIRE Number understated by roughly
7–12% depending on horizon.

**Fix:** project the gain fraction to retirement (the engine already computes
it — run the accumulation loop first, or approximate from expected
contributions vs growth) and build `fireTaxMult` from that.

### F5. Accumulation-phase deficits are silently written off; cash is never touched before retirement
Line 1669: `portfolio = Math.max(0, portfolio*(1+r) + netFlow + windfall)`.

If a year's net flow is more negative than the portfolio can absorb — most
plausibly the property purchase year (down payment + costs = €112,000 on the
defaults) — the excess deficit **vanishes**: the plan behaves as if someone
gifted you the shortfall. Cash & Savings is never drawn on during accumulation
(it only shrinks in retirement, line 1725), so it can't cover the gap either.
The README's claim "If the portfolio is exhausted, remaining withdrawals come
from cash savings" is true only in the retirement phase.

**Fix:** overflow negative net flow into `cashVal` first; if both hit zero,
surface an explicit "plan infeasible in year X" error instead of clamping.

### F6. Monte Carlo recentering makes MC ~1.6 pp/yr more pessimistic than the deterministic tabs
Recentering shifts each historical return so the **arithmetic** mean equals
your `stockRet` (line 1819). Verified numerically on the embedded series:

| Series (recentered) | Arithmetic mean | Compound (geometric) mean |
|---|---|---|
| Stocks → 7% | 7.00% | **5.43%** |
| Bonds → 3% | 3.00% | **2.77%** |

The deterministic tabs compound at the full 7%/3% every year (i.e., they treat
your input as a geometric mean). So the *median* Monte Carlo path grows ~1.6
pp/yr slower than the deterministic projection — a large gap over 50 years —
purely because of volatility drag (σ²/2 with σ ≈ 17%). Neither the UI nor the
README discloses which convention your 7% input is supposed to be.

This is a defensible *choice* (if your 7% is an expected/arithmetic return,
MC is right and the deterministic tabs are optimistic), but the two views must
agree. **Fix:** recenter the geometric mean instead
(`s = (1+yourMean)*(1+s)/(1+hGeoMean) - 1` or shift by geometric means), or
document explicitly that deterministic tabs assume the same return with zero
volatility and are therefore the optimistic view.

### F7. Surplus income in retirement is discarded (both modes)
- Fixed mode: when pension + partner pension exceed the spending target,
  `targetSpend` clamps at 0 (lines 1715–1717) and the surplus evaporates
  instead of being reinvested.
- SWR mode: the full `portfolio × SWR` is withdrawn even in years when the
  budget is already covered by pensions; the excess after-tax cash is assumed
  spent, never reinvested. Conversely, under-budget years never top up from
  cash. This both understates ending wealth and overstates tax paid (you
  realize gains you didn't need).

**Fix:** reinvest surplus net income (adding it to cost basis), or in SWR mode
withdraw `min(SWR draw, actual need)` as a user option.

### F8. In SWR mode, the entire budget hinges on a *hidden* input
When SWR mode is selected, the "Monthly Spending (retirement)" field is hidden
(`onWdMode()`, line 2472) — yet `spendRet` still drives everything: the SWR
FIRE Number, the scenario-card target, and the Monte Carlo budget
(`annRetSpend`, line 1607). In the saved state `spendRet` was lower than
`spendNow`; every SWR adequacy figure was anchored to a retirement budget you
could not see or edit. Editing "Monthly Spending (now)" does nothing to
the retirement budget.

**Fix:** keep `spendRet` visible in SWR mode (relabeled "Retirement budget"),
since SWR mode still needs a spending target for adequacy.

### F9. SWR-mode FIRE Number ignores child costs, property, and any pension that starts after retirement
The SWR branch of `computeFireTarget` prices only
`spendRet × partnerMult − pensions-active-at-retirement`. Compare:

- Child costs: included in the card's monthly *target* (line 2164) and in the
  DCF FIRE Number, but **not** in the SWR FIRE Number.
- Mortgage/rent: in the DCF target and the MC budget, not in the SWR target.
- State/partner pension starting after your retirement age: fully ignored
  (`fromAge >= gl.pensionAge` gate, line 1455), whereas fixed mode correctly
  prices the two periods. For retire-at-45 with pension at 67, the SWR target
  gets zero credit for 18 years of pension. (Conservative — but it partially,
  and accidentally, offsets F1.)

**Fix:** size the SWR target on the same complete year-one budget the MC uses,
and decide deliberately whether future pensions should reduce it (a common
approach: subtract the PV-equivalent annuity value).

### F10. Parental-leave income is never inflation-adjusted
`incomeInYear()` line 1588: `leaveMonths * gl.childMaternityIncome` uses the
raw nominal figure, while the surrounding salary is multiplied by `infl`. With a
birth year 4 years out and 12 months leave, leave-year income is understated by
~8% (4 years of missed 2% inflation). Small, one year only.

### F11. The partner has no age of their own
`partnerRetAge` and `partnerPensionAge` are compared against **your** age
(lines 1650–1651, 1704). The model implicitly assumes your partner has the same
birth year as you. If they are e.g. 4 years older, their pension actually
starts 4 years earlier than modeled. Not documented anywhere in the UI.

---

## Part 2 — Technical bugs that corrupt numbers or state

### T1. Duplicate country `<option>` values break country persistence
Lines 605–632: values are the tax rate, and many collide — `26` (Spain,
Germany, Italy), `30` (France, Sweden, Finland), `0` (Belgium, Luxembourg,
Cyprus, Malta), `28` (Portugal, Austria), `15`/`10`/`19`/`20` likewise. State
is saved as the *value* (`collectState`), and `applyState` restores by value —
which selects the **first** matching option. Pick Germany, reload → the UI
shows Spain; pick Sweden → shows France. The numeric rate happens to survive,
but the displayed country and the "X Pension" header (`updateLabels`,
line 2500) are wrong, and any future per-country logic would silently use the
wrong country. **Fix:** use unique values (country codes) and map to rates.

### T2. The auto-computed gain fraction is not persisted and has no manual input
`ibkrGainFrac` is set only inside `handleCSV()` (line 1309). It is not in
`collectState()`/`applyState()`, so on every reload it silently reverts to the
hardcoded 27% (line 1378) even though your CSV computed a different number.
Worse, the README documents `gainFrac` as an editable input — **no such field
exists in the UI**. Tax on every withdrawal, the FIRE tax multiplier, and the
card income all depend on this invisible, non-persistent number.
**Fix:** add a visible "Unrealized gain %" input, prefill from CSV, persist it.

### T3. IBKR cost-basis parse treats every position as equity and trusts fixed column indices
`handleCSV` lines 1285–1292: `EQUITY_CATS` is defined but never used to filter
"Open Positions" rows — bond or fund positions are all summed into
`equityCostBasis` at `qty × costPrice` from hardcoded columns
(`c[5]/c[6]/c[8]/c[11]`). Any change in IBKR's statement layout shifts columns
and silently produces a wrong gain fraction (clamped to 0–99, so it may look
plausible). **Fix:** locate columns by the statement's header row, and validate
`Σ position value ≈ NAV`.

### T4. Net-worth series records start-of-year values; the final year's outcome is never checked
`values.push(portfolioBefore + cashBefore)` (line 1733) stores the position
*before* that year's growth/withdrawal. The last simulated year's end state is
never appended, so a plan or MC path that depletes during the final year still
counts as surviving, and "NW at retirement" is the value before the retirement
year's market return. Consistent, but biased one year optimistic at the
boundary. **Fix:** push a final end-of-year value after the loop.

### T5. Monte Carlo results go stale silently
`mcResults`/`mcGl` are only refreshed by pressing Run (line 1952). Change any
input afterwards and the MC cards/tiles continue showing results for the *old*
inputs right next to updated deterministic tabs, with no "stale" indicator.
**Fix:** on `recalc()`, grey out MC results or show "inputs changed — re-run".

### T6. Scenario-card SWR income uses today's gain fraction at retirement
Line 2149 (`renderMilestone`) and 2376 (`renderSummaryTiles`):
`investAtRet × swr × (1 − gl.gainFrac × gl.taxRate)` — same today-vs-retirement
gain-fraction problem as F4, here *overstating* card income (tax will be higher
than 27% of gains × 30%). The projection engine tracks basis properly; the
cards don't use it. Also note the card excludes cash from the SWR draw while
depletion/FIRE-cross checks include cash — two different portfolio definitions
on one card.

### T7. One-time restore block can clobber pre-existing user state
Lines 1142–1147: if `fire_v3_restored` is absent, the script **overwrites**
`fire_state` with the hardcoded snapshot even if a real, newer `fire_state`
already exists on that device. Any device that had saved state before this
build loses it once. **Fix:** only write the snapshot when `fire_state` is
absent.

### T8. `renderMilestone` and `renderSummaryTiles` duplicate ~60 lines of financial display logic
They have already drifted (cash handling, rounding). Any future fix (e.g., F1)
must be applied twice or the two views disagree. **Fix:** extract one
`computeCardMetrics(sc, gl, proj)` used by both.

---

## Part 3 — Security & privacy (act on these)

### S1. The GitHub token in the page source is effectively public
Lines 2558–2563: the PAT is XOR-"obfuscated" with a key stored on the adjacent
line; anyone who views source can decode it in one line of console JS. The
comment states the goal is to evade GitHub secret scanning/push protection —
which also means GitHub will never auto-revoke it for you. Anyone with the
token can read **and overwrite** the private gist holding your full financial
state, and list all your gists (`findGist` iterates them). The sync poller
will then happily import attacker-modified numbers into your planner
(`syncPoll` → `applyState`) — i.e., someone could silently distort the numbers
you make life decisions with.
**Fix:** revoke this token now; if you keep gist sync, require the token to be
pasted per-device and store it in `localStorage` only, never in the served
file.

### S2. The lock screen is cosmetic
Password `retraite` is plaintext in source (line 2763), and `loadState()` runs
on `DOMContentLoaded` regardless of lock state — the data is in the DOM/JS
behind the overlay. Fine as a privacy curtain; do not rely on it.

### S3. Personal financial data is hardcoded in the repository
`SAM_STATE` and the bootstrap block embedded the owner's DOB, income,
spending, partner details, and exact broker holdings in the page and the git
history. If this repo or the deployed page is ever public,
so is all of that.

---

## Part 4 — Model assumptions worth a conscious decision (not bugs)

1. **Withdrawal/contribution timing:** all flows happen at year-end after a
   full year of growth. End-of-year withdrawals are mildly optimistic;
   end-of-year contributions mildly pessimistic. Fine, but be aware the first
   retirement year gets a full year of growth before any withdrawal.
2. **Tax model:** CGT is `withdrawal × gainFrac × rate`. Reasonable for
   France's PFU, but ignores: France's option for the progressive scale + CSG
   specifics, Ireland's 41% ETF exit-tax regime (relevant to Irish-domiciled ETFs — the
   dropdown's 33% is the *shares* rate, not the ETF rate), Germany's
   Vorabpauschale/Teilfreistellung (effective ~18.5% for equity funds, not
   26%), and Belgium's new-from-2026 capital-gains regime (dropdown says 0%).
   Also **no income tax on pensions** — labeled "gross", material in France.
3. **Windfalls are not credited against the FIRE Number** (the README's
   inflation table implies they are). Conservative; the projection still gets
   them, so the chart crossing and the target line tell different stories.
4. **No property equity in net worth** and no appreciation — documented, but
   remember "NW at retirement" excludes what may be your largest asset, while
   the purchase cash-out *is* charged. Scenario E's NW is not comparable to
   the others' on a total-wealth basis.
5. **Pension is inflation-indexed from today** — i.e., €800/mo in today's
   money. French pension accrual actually depends on your contribution years;
   retiring at 42 would substantially reduce the real entitlement vs the
   number you'd get from a full career. Worth re-checking the €800 assumption
   under an early-retirement scenario specifically.
6. **`spendRet` should arguably not equal `spendNow` net of rent** if you
   enable Property: after the mortgage ends the model keeps crediting rent
   savings forever (correct) but the base budget never drops for the paid-off
   home — check your `spendRet` already assumes renting, else rent savings
   double-count.
7. **MC bond series is unusually strong** (arith 6.7%/yr, only 6 negative
   years in 55, nothing like 2022's real global-agg drawdown until the −13%
   entry). With recentering ON the mean is overridden, but the *low bond
   volatility* (σ≈6.9%) still flatters glide-path scenarios. The arrays are
   documented as approximate — treat bond-heavy MC results as optimistic.

---

## Part 5 — README ↔ code mismatches (documentation debt)

| README says | Code does |
|---|---|
| Tax examples: Portugal 0%, Germany 25%, Belgium 33% | Portugal 28%, Germany 26%, Belgium 0% |
| "SWR mode… classic Bengen/Trinity rule", "may deplete" | % of current portfolio; cannot deplete (F3) |
| Partner income stops at `partnerRetAge` | Stops at `min(your retirement, partnerRetAge)` (F2) |
| Windfalls adjust DCF FIRE targets | FIRE target ignores windfalls |
| SWR FIRE example subtracts pension (retiring ~age 41) | Pension subtracted only if `retAge ≥ pensionAge` |
| Cash covers shortfalls when portfolio exhausted | Only in retirement phase; accumulation deficits vanish (F5) |
| `gainFrac` is an input parameter | No UI input exists; CSV-only, not persisted (T2) |
| Defaults table (partner €4,000, partnerRetAge 45…) | Hardcoded restore state overrides with different values |

---

## What is done well (for balance)

- Cost-basis tracking through accumulation and proportional reduction on sales
  is more sophisticated than most FIRE calculators, and the *retirement loop*
  applies it correctly.
- Monte Carlo design is sound where it counts: shared paths across scenarios
  (differences reflect the plan, not sampling noise), block bootstrap
  preserving stock/bond co-movement and autocorrelation, seeded/reproducible
  RNG, and reuse of the exact `project()` engine so MC and deterministic
  logic can't diverge.
- The SWR-mode MC metrics (funding ratio frequency *and* depth) are the right
  question for a percent-of-portfolio strategy — better than a fake survival
  rate.
- Two-period pension DCF in fixed mode, mortgage priced flat (g=0) while rent
  grows with inflation, and the tax gross-up applied symmetrically to costs
  and credits in the DCF are all correct treatments.

## Suggested fix order

1. **S1** — revoke the token (do this today; independent of any code change).
2. **F1 + F9** — make the SWR FIRE Number tax- and budget-complete.
3. **F2** — partner income in retirement (biggest distortion for the saved
   scenarios).
4. **F3** — decide Bengen vs %-of-portfolio and label/simulate accordingly.
5. **F4/T6** — projected gain fraction at retirement everywhere.
6. **F8, T2, T1** — un-hide `spendRet` in SWR mode, add/persist gain-fraction
   input, unique country codes.
7. **F5, F7, F6** — cash overflow, surplus reinvestment, geometric recentering.
8. **T4, T5, T7, T8** and README corrections.

---

## Resolution status (v6.5, 2026-07-02)

Decisions taken with the user: keep the %-of-portfolio strategy but label it
honestly (F3), interpret return inputs as **geometric/CAGR** (F6), show **both**
the conservative and pension-adjusted FIRE numbers (F9), and move sync to a
**per-device token** (S1).

| Finding | Status | How |
|---|---|---|
| F1 SWR target ignores CGT | **Fixed** | `computeFireTarget` % branch applies `taxMult` |
| F2 Partner income lost after your retirement | **Fixed** | Partner salary flows through retirement (engine, MC `swrIncome`, cards) + PV credit in DCF & adjusted target |
| F3 Mislabeled Bengen rule | **Fixed** | Renamed "% of Portfolio", ✓ Funded/× Short chip replaces ✓ Lasts, README rewritten |
| F4 Today's gain fraction used at retirement | **Fixed** | `project()` tracks `gainFracAtRet`; FIRE target, Coast, cards, MC reference all use it |
| F5 Accumulation deficits written off | **Fixed** | Deficits overflow to cash; ⚠ Underfunded row when both exhausted; MC counts it as failure |
| F6 Arithmetic-mean recentering (volatility drag) | **Fixed** | Multiplicative recentering anchored on geometric means |
| F7 Surplus income discarded | **Fixed** | Surplus reinvested (raises cost basis); % mode sells only what the budget needs |
| F8 Hidden `spendRet` drives SWR budget | **Fixed** | Input stays visible in % mode |
| F9 SWR target missing child/property/future pensions | **Fixed** | Year-one budget everywhere; adjusted target credits future pensions & partner salary |
| F10 Maternity income not inflated | **Fixed** | Inflation-adjusted |
| F11 Partner has no age | **Fixed** | Optional `partnerBirthYear` input (default: same age) |
| T1 Duplicate country option values | **Fixed** | Country-code values + rate map + legacy-state migration |
| T2 Gain fraction not persisted / no input | **Fixed** | Visible `gainFrac` input, CSV auto-fill, synced |
| T3 Fixed-column IBKR parse | **Fixed** | Columns resolved from the section header row (fallback to legacy indices) |
| T4 Final-year depletion invisible | **Fixed** | `finalNetWorth` returned and checked (cards & MC) |
| T5 Stale MC results | **Fixed** | Cards/tiles dim + "Inputs changed" status on any recalc |
| T6 Card income at today's gain fraction | **Fixed** | Uses `gainFracAtRet` |
| T7 Restore block clobbers state | **Fixed** | Seeds only when `fire_state` absent |
| T8 Duplicated card logic | **Fixed** | Shared `computeCardMetrics()` + row helpers |
| S1 Decodable baked-in PAT | **Fixed in code** | Token now pasted per device, stored in `localStorage` only. **Old token must still be revoked manually on GitHub.** |
| S2 Cosmetic lock screen | Unchanged | Accepted as a privacy curtain (documented) |
| S3 Personal data in repo | **Fixed (v7.2)** | `SAM_STATE` and `js/seed.js` removed, personal defaults blanked, fixtures replaced with a made-up profile, git history rewritten. First visit shows an empty form; real data comes from Supabase sync |
| Part 4 items (tax regime nuances, pension accrual realism, property equity, bond-series quality) | Documented | Now disclosed in README; model unchanged by design |

Additional fixes found while implementing: retirement-era property purchase was
never actually paid in SWR mode (now withdrawn with tax gross-up); 0%-rate
mortgages produced a €0 payment (now principal/term); chart rendering failures
(e.g. CDN offline) no longer abort recalculation and auto-save.

---

## 2026-11-26 audit (v8.23, commit 63da177) — fresh-eyes review

**Method.** A separate reviewer read the code without the author's reasoning, following
`.claude/skills/financial-audit`. Every finding below was reproduced numerically, and
the key ones were re-run by the author. Severity was judged against the owner's
configuration:
- % of portfolio mode;
- five scenarios with automatic stop ages, with the partner in four of them;
- a home purchase, a child, a move abroad, a windfall;
- a state pension from 70.

The owner's figures are not recorded here (rule 7).

### Findings and resolution

| # | Finding | Direction | Resolution |
|---|---|---|---|
| F1 | Money sold **before you stop** (purchase cash, years with pay below costs) paid no capital-gains tax | optimistic: net worth at the stop age too high by 1–6%, up to +1 year | **Fixed v8.24**: such sales pay tax on their gain part (`row.sold`, `row.taxPaid`) |
| F2 | With the partner, the first retirement row's budget ≠ `yearOneBudget`: his share-income was 4% of the whole portfolio, including the set-aside | MC optimistic vs the card (2–7%) | **Fixed v8.24**: share-income = pension + draw on (portfolio − reserve) + costs that end; tested at the FIRE number |
| F3 | The stricter % mode rule nets a later cost rise against a later pension; % mode cannot borrow from the future, so years in between can be short | optimistic (a few %) | **Fixed v8.25 (owner: every year funded)**: a stop age is funded only if no retirement row is below its budget (`m.shortYear`) |
| F4 | `swrIncome` (MC funding ratio, Explanation) counted 4% of the set-aside as available income | optimistic: MC ratio +10–17 points during loan/child years | **Fixed v8.24**: reserve schedule; draw on the rest only |
| F5 | The set-aside used a flat tax gross-up (v8.5 rule not applied) | optimistic: 0.1–1% of the target | **Fixed v8.24**: `risingTaxMult` |
| F6 | % mode FIRE number left out a home bought **after** the stop age | optimistic: up to ~10% of the target | **Fixed v8.24**: `purchasePV` in both % branches and in `tempPV` |
| F7 | When she stops before her pension, the year-one rule prices that gap for life; the target jumps and funded is not monotone in the stop age | pessimistic, local | **Resolved v8.25** by the every-year verdict: funded is monotone in the stop age for all golden households (tested) |
| F8 | Her pension is used gross while his are net | optimistic, small | **Fixed v8.25 (owner: net)**: `partnerPensionCountry`, `pensionNet` |
| F9 | Purchase price: the engine reads it as the purchase-year price; the year-end rollover treats it as today's money (+inflation) | ambiguous | **Fixed v8.25 (owner: today's money)**: `priceAtBuy` inflates it to the purchase year; a home you own keeps the price paid |
| T1 | The year table hid her contribution and ownership charges, so its rows did not add up to net flow | display | **Fixed v8.24** |
| T2 | The Explanation tab re-derived the budget (no ownership charges; a Simple-model leftover `ppenOff`) | display | **Fixed v8.24**: one `rowCost(row)` |
| T3 | Card mixed portfolio definitions: chip and margin included cash, the verdict did not | display | **Fixed v8.24**: `m.portForTarget` (cash excluded in % mode) for verdict, chip and margin |
| Docs | README passages still described the Simple model (partner income as your income, multiplier, credits for her salary/pension) | — | Partly fixed in v8.24; remaining passages tracked |

### Assumptions the owner should ratify (not bugs)

1. Health insurance after stopping is not modelled. It is likely the largest omission. **v8.26: modelled** from the stop age until the first state pension, with country presets (README).
2. Pension statements project contributions to the legal age; stopping early lowers the entitlement. **v8.27: accrual per working year from gross pay, until the stop age.**
3. Her share follows his modelled draw, which dampens Monte Carlo shortfalls.
4. Only share changes count as "later rises" in % mode:
   - rent moves;
   - cost of living or tax after a move abroad;
   - charges that start after the stop age.
5. Windfalls must be typed net of tax. **v8.26: the field says "After tax".**
6. Planned pay is not raised at the year-end rollover. **v8.26: raised by default.**
7. The pension deduction follows the pension's country, not where you live.
8. The % mode verdict checks the first year only (see F3). **v8.25: every year funded.**
9. Cash earns less than inflation and is only drawn last.

### Tests added (`tests/consistency.test.mjs`, 128 households)

- **Ledgers:**
  - portfolio ledger every year (saved or sold while working, withdrawn and reinvested in retirement);
  - cash ledger;
  - visible ledger (income − cost − purchase = net flow);
  - one budget (`rowCost` = `swrTarget`);
  - partner ledger (share within 0–1, your cost + her contribution = own + shared).
- **Tax:** tax on every sale, with a hand-computed example.
- **Reserve:** set-aside = PV with the rising gain fraction; the reserve schedule starts at it; the purchase after the stop age is in the target; the draw never counts the reserve.
- **One budget at the target:** `yearOneBudget` equals the first row at the FIRE number.
- **Verdicts agree:** card verdict, chip and margin agree; the earliest stop age is funded and the year before is not.
- **Monotonicity:** in money invested, spending and tax.
- **Engines agree:** Monte Carlo with deterministic returns equals the projection; a frozen plan read against itself shows a zero gap.
- **Coverage:** 32 production-shaped golden households: rent inside the joint account, a move abroad, charges, yearly items, her real share, two pensions plus one from another country, a rent move.
- **Owner decisions (v8.25):** every retirement year funded, stop age monotone, her pension net, price in today's money — all tested.

---

## 2026-12-17 audit (v8.39.3, commit 2ab4ca3): v8.36 to v8.38 and open items

**Scope:** `js/engine.js` (retirement branch, guardrail), `js/montecarlo.js`
(`mcRunScenario`, `mcRiskStats`, `mcFindStopAge`), `js/ui/cards.js` (`with90`,
`withConfidenceAges`), `js/planVsActual.js`, `js/ui/planLine.js`, the tests' module
wiring, and the open items in DECISIONS.md.

**Configuration judged against:** the owner's synced state, run through the real page
and the engine in a scratch folder outside the repo. It is not described here (rule 7);
magnitudes are stated as differences only.

**Method:** every figure was reproduced in Node with the app's own modules (imported
with the same `?v=` query as the app, see T1). Experiments that need a code change
ran on a scratch copy of `js/`.

### Findings

| # | Finding | Direction | Impact on the owner's configuration |
|---|---|---|---|
| F1 | **"Today" is 1 January of the plan year.** `project()` treats today's portfolio as the start-of-year value of `baseYear` and adds a full first year of growth and savings. The portfolio is refreshed during the year (IBKR import), so late in the year that year has already happened and is counted twice. The error grows from 0 in January to one year in December. DECISIONS v8.17 called a mid-year import a "known simplification" but never measured it. | **optimistic** | Measured mid-December with the portfolio treated as 1 January of the next year (ages +1, today's money +1 year of inflation, event years unchanged): **average-markets age +1 year in every scenario (+2 in one), 90% age +1 year in four and +2 in one.** "Progress today", "vs Plan" and the frozen plan paths inherit the same offset. |
| F2 | **The guardrail is not Guyton-Klinger's rule.** The code (v8.38) cuts when money < the plan's path that year / 1.2. GK's capital-preservation rule compares this year's withdrawal rate with the **initial** rate (+20%) and stops applying in the last 15 years. The plan's path keeps growing for decades (the plan never cuts and spends a fixed real budget), so "behind the plan" is the normal state of a median-ish history late in life. | pessimistic for living standard; the age it buys is real | Living costs are cut in **35 to 37% of all retirement years**, in two histories out of three, and **1 history in 10 is cut for 40 years or more** (about 7.5% of the full budget each time). A faithful GK trigger gives **the same 90% age (±1 year)** with cuts in 14 to 22% of retirement years (9 to 16% with the last-15-years exemption). Cuts are not part of any risk figure (`mcRiskStats` counts a cut only together with an unpaid part), so the tile never shows this cost. Turning the guardrail off moves every 90% age by +1 year. |
| F3 | **"Falls below 90%" means "runs out of money".** With a fixed budget, a year can only fall short once portfolio and cash are both empty (the guardrail cut is at most 10% of the flexible part). | presentation, understates severity | 97 to 98% of the histories counted on the tile have run out entirely. The wording suggests a mild dip. Ties into issue #23. |
| F4 | **The 90% age is a step on a noisy estimate.** `mcFindStopAge` takes the first integer age with `shortRate ≤ 10%`. Near the threshold the share moves by about 1 point with the seed (5,000 histories), so the age can flip by one year on noise; 1,000 vs 5,000 histories already disagreed on one scenario. | either way, ±1 year | Three of five scenarios sit within 1 point of the threshold. The fixed seed keeps the shown age stable, but a tiny input change can move it a year for reasons unrelated to the input. |
| T1 | **Tests write to a different `state` than the code reads.** Node gives `state.js` and `state.js?v=8.39.3` separate module instances. The `checks`, `consistency`, `scenarioGrid` and `stopAge` tests set `state.nwHistory` / `state.versions` on the plain import, while `cards.js` reads the `?v=` one. | latent | No wrong result today (the defaults are also empty), but a future test that sets `state` to exercise a path will silently test nothing. |
| D1 | DECISIONS.md cites "AUDIT 2026-12-03 R1" and "F1"; no such section was filed here. | docs | Dangling reference. |
| D2 | ENGINE.md section 11 (stale README, ARCHITECTURE and skill passages) is still entirely open; nine of ten skills still describe the removed % mode. | docs | Future sessions load those skills first. |

### Checked and fine

- **Monotonicity behind the bisection** (`mcFindStopAge`): the short rate falls strictly with the stop age in every scenario, from 3 years before the average-markets age to 14 after.
- **Deterministic inflation in Monte Carlo** (ENGINE.md 10.2): bootstrapping real returns (nominal minus approximate US CPI 1970–2024, recentered to the same real CAGR) raises the short rate by 0.3 to 1.5 points and the 90% age by 0 to 1 year. Small; keep it as a known simplification.
- **Return data** matches MSCI World USD gross within about 1 point a year; the bond series is the benign one noted in Part 4.7.
- **Tile figures:** FIRE number = `values[i]` at the 90% age, "withdraws x% in year 1", progress today and bad case in years of budget re-derived by hand from `project()`; they agree.
- **Persistence:** every field `getGlobals`/`getScenario` reads is in `SYNC_FIELDS`.
- **Rates:** DE 18.5% on the gain (26.375% × 70% Teilfreistellung), FR 31.4% (PFU with the 2026 CSG rise), DE pension accrual constants for 2026 (BBG 101,400, average pay 51,944) are as documented.

### Assumptions to ratify (not bugs)

1. **The 90% is conditional on reaching the plan's portfolio** (v8.36, owner's choice). With random markets from today and the same stop age, 11 to 22% of histories fall short instead of about 10%. The tile's "90%" is not a probability seen from today.
2. **Windfalls tied to an uncertain event** count in full in every scenario where they are on; removing one can move a 90% age by 1 to 2 years.
3. **Exit tax on a move abroad** (German §6 AStG) is not modelled. For fund units it is understood to apply only above a high threshold (1% of the fund or about €500k cost); not verified in this audit.
4. **The Sparer-Pauschbetrag** (€1,000 a year in DE) is not applied to sales: slightly pessimistic.

### Suggested fix order

1. F1 (largest distortion: a year on every age, varying with the calendar).
2. F2 (owner decision: trigger rule, and whether cuts appear in the risk figures).
3. F3 wording and F4 smoothing.
4. T1, D1, D2.

### Resolution (v8.40)

| # | Status | How |
|---|---|---|
| F1 | **Fixed** | `gl.yearElapsed` from the IBKR date (or today): the first row is weighted `w = 1 − yearElapsed` (growth `(1+r)^w`, every yearly flow × w). The frozen plan paths are calendar-aligned (`cal:1`). Tests: `tests/yearElapsed.test.mjs`. |
| F2 | **Fixed** (owner chose the rule) | Guyton-Klinger capital preservation: cut 10% of the flexible budget when this year's need ÷ pot is 20% above the first retirement year's (`row.wrNeed`, `opts.guardWR0`), never in the last 15 years. Cuts fall from about a third of retirement years to 7 to 15%; the 90% ages move by 0 to +2 years. Cuts stay off the tiles (owner's choice). |
| F3 | Not changed | Owner kept the current wording. |
| F4 | Not changed | Owner kept the fixed seed and integer step. |
| T1 | **Fixed** | `tests/appState.mjs` imports `state` with the app's `?v=`; `stopAge.test.mjs` checks it is the same instance. |
| D1 | **Fixed** | DECISIONS.md no longer cites the unfiled review. |
| D2 | **Fixed** | README.md, ARCHITECTURE.md, every skill, the golden test header and the `yearOneBudget` comment updated; ENGINE.md section 11 cleared. |

---

## 2026-12-21 audit (v8.40, commit 4ef70ee): financial logic, code and tests

**Scope:** both engines, `js/ui/cards.js`, `explanation.js`, `charts.js`, `table.js`,
`versions.js`, `js/sync.js`, `yearEnd.js`, `planVsActual.js`, `ibkr.js`, `inputs.js`, and
the test suite (431 tests, all passing).

**Configuration judged against:** made-up households only (age 38, €450k invested, with and
without the partner, a child and a home). The owner's saved settings were **not** read, so
the size of each effect on the real plan is unknown.

**Method:** engine findings reproduced in Node with the app's own modules; display, version
and sync findings (E1 to E3) reproduced in the real page in Chromium, with a fake sync
backend. Items marked *(code)* were only read. What is fixed since: see Resolution below.

### Findings

| # | Finding | Direction | Measured |
|---|---|---|---|
| E1 | **Sync can overwrite newer data.** (a) `syncTimer` is never reset to null after a save, so after the first edit `syncPoll()` returns early until the page is reloaded. (b) If the first pull fails, the next edit pushes without ever comparing. `syncSave` upserts without checking the row's `ts`. | data loss | Both reproduced: a newer value from another device was replaced by the stale tab's |
| E2 | **The Explanation tab reads the shortened first year as a full year** (regression of v8.40). `nowMo`, income and savings are row 0 ÷ 12, but row 0 now covers only the rest of the year. | wrong display | Import of 10 December: "€238/mo your household spends now" instead of €3,944, and a retirement budget "1596%" of it instead of 97% |
| E3 | **Versions saved while the 90% age is being computed store the average-markets age** (since v8.38). `applyYearEnd()` and `restoreVersion()` save right after `recalc()`, so always; a manual save does if it is quick. | false change | Year-end close stored 54/55, then the panel showed "54 → 57" with "No changes" |
| F1 | **With the partner, your cost falls when your portfolio falls.** Her share follows her income ÷ (hers + 4% of your portfolio + pension), so in a bad market she pays more, up to nearly all shared costs, loan and child included. The budget is then not the fixed real budget of I3. Listed in 2026-11 (ratify 3) without a size. | **optimistic** | Bad history: her share 49% → 93%, your cost €3,670 → €1,679/mo. Holding her share at the plan's path moves the 90% age **+1 year in two households, +2 in a third**; at the same age the bad case is 2.4 to 3.2 times larger |
| F2 | **The guardrail fires on planned cost steps, not only on bad markets.** Need ÷ pot is compared with the first retirement year, so when she stops working before her pension the rate jumps on plan. | hidden cut of living standard | At exactly average returns it cuts ages 61 to 66. In Monte Carlo 63 to 71% of the partner households' cut years are years in which the average plan trips it (11% alone). Short rate barely moves (under 1 point) |
| F3 | **A purchase whose year has passed without being confirmed becomes free.** The cash is charged only when `yr === propBuyYear`; later the home, the rent saved and the equity count without it. When all five scenarios buy, the "Did you buy?" prompt never appears (`propOn` needs one without). | **optimistic** | €84k never charged; average-markets age 53 → 51 |
| F4 | **The year-end close misses amounts.** `TODAY_MONEY` lacks `healthAfterStop` and `childBenefit`; planned gross pay is not raised; planned rents rise only when rent today does. The closed year's pension rights disappear unless a new statement is typed (accrual starts at `baseYear`). | both ways | Health and child benefit unchanged after a close. Rights for one year at €80k gross: −€57/mo net |
| F5 | **"Withdraws x% in year 1" is wrong when the stop is this year**: a part-year withdrawal ÷ the full portfolio (`with90`, same in Explanation). | optimistic | 3.53% shows as 0.21% in mid-December |
| F6 | **DCF number against the projection**, all small except (b): (a) the DCF prices `lifeExp − age` years, the projection spends one more; (b) alone, a pension above living costs is not set against child or loan costs (the partner branch does it right); (c) the German yearly fund tax is not priced; (d) stopping today discounts at today's allocation, not the retirement one. Stop ages also need the projection to last, so (a), (c), (d) cannot make one too early. | (a)(c)(d) low, (b) high | (a) 1.0%; (b) up to 40 to 46% too high, only with a pension above your living costs; (c) about 1%; (d) €878k against €1,069k |
| F7 | **"NW at stop incl. home" counts the whole home as yours** even when she pays part of the purchase (`homeEquityAt` ignores `propHerShare`). Shown for context, no verdict uses it. | optimistic | Her share 40%: 100% of €240k equity counted |
| T1 | **"vs Plan" compares the portfolio of the import date with the plan of today.** | pessimistic | Import 60 days old: 0.16 year behind when exactly on plan; 90 days: 0.25 |
| T2 | **IBKR import.** A file that is not a statement sets the portfolio to €0 without a warning. The cost basis ignores currency and reads "1,500" as 1. | gain fraction wrong | USD holding at 1.17: 22% instead of 33%. Whether real statements print separators in this section was not verified |
| T3 | **An import during the year replaces the 1 January closing row** (`snapshotFromImport`, one row per year). | history wrong | Close 2026 at 500k, import in September 2027: the 2027 row becomes 570k |
| T4 | **The coast marker in Explanation still grows a full first year**; the card uses the part left (v8.40). | optimistic | 404k against 430k |
| T5 | *(code)* The cash-flow chart leaves out ownership charges and the German fund tax; the CSV also leaves out loan, rent saved, purchase and her contribution, so neither adds up. | display | n/a |

### Tests

| # | Gap |
|---|---|
| V1 | **Half of the safety net guards code the app cannot reach.** 64 of the 128 golden households, and the "budget at the FIRE number", "one budget" and "stop age is monotone" properties, run only the dormant % mode. Run by hand in fixed mode, monotonicity holds for all 64 households. |
| V2 | **`sync.js` and `explanation.js` have no behaviour test**, only text matches on the source. E1 and E2 are there. |
| V3 | `yearElapsed` (v8.40) is tested in the engine only, not in its consumers: E2, F5 and T4 all come from that. |
| V4 | Eight deliberate bugs were injected: six were caught, two were not (first-year weight in the coast number; pension above cost in `selfFundedCost`). |
| V5 | CI runs on `main` and pull requests only, so work merged straight to `main` is tested after it is pushed. |

### Checked and fine

- All 431 tests and the syntax check pass; the documented self-check figures still match.
- Portfolio, cash and partner ledgers balance; tax is paid on every sale.
- Monte Carlo with average returns equals the projection.
- German and French 2026 tax brackets and contribution limits match what the reviewer knows of them; not checked online.

### Decisions for the owner

1. **F1:** keep her share moving with your portfolio (it assumes she steps in, in a crash); or hold it at the plan's share (ages 1 to 2 years later, a truly fixed budget); or keep it and show the difference.
2. **F2:** compare with the plan's own rate adjusted for planned cost changes (cuts then follow markets, but become more frequent: 18% → 23 to 30% of retirement years in the partner households); or leave it.
3. **F7:** count only your part of the home, or keep the household figure and label it.

### Suggested fix order

1. E1 (data loss). 2. E2. 3. E3, F3 and F4, before the 2026 year-end close.
4. F1 and F2 after the decisions. 5. F5, F6b, T1 to T5, F7. 6. V1 to V3 alongside the fixes.

### Resolution (v8.41, 2026-12-21)

| # | Status |
|---|---|
| E1 | **Fixed.** `syncRound()` is the only place that pushes or pulls; it compares with the last copy this device synced (`js/syncDecision.js`) and asks when both sides changed. The save timer is cleared, polling starts even after a failed first pull, and a failed save is retried. Checked in Chromium with a fake backend, not against the real one |
| E2 | **Fixed.** `fullFirstRow`; also the loan payment and the first-year draw on that tab |
| E3 | **Fixed.** Results are pending until the 90% ages arrive, then filled in. Versions saved by v8.38 to v8.40 keep what they stored |
| F3 | **Fixed.** `buyYearFor`; the question also shows when all five scenarios buy |
| F4 | **Fixed.** Health, child benefit, planned gross pay, planned rents, the closed year's pension rights |
| F5 | Fixed on the Explanation tab only; the Results tile (`with90`) is **open** |
| T4 | **Fixed** with E2 |
| F1 | **Fixed in v8.42** (owner's rule): her part follows what you live on, not the portfolio; at most half and at most what she can pay, the rest is spent less (`splitShared`) |
| F2, F7 | **Open**, waiting for the owner's decision |
| F6, T1, T2, T3, T5 | **Open** |
| V2, V3 | Partly: `explanation.test.mjs`, `syncDecision.test.mjs`. V1, V4, V5 **open** |
