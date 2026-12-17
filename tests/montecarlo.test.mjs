// Unit tests for the Monte Carlo engine (js/montecarlo.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mcGeoMean, mulberry32, mcBuildPath, mcPct, runMonteCarlo, runMonteCarloOrdered, mcRiskStats, mcBuildPaths, mcFindStopAge, mcRunScenario,
  MC_HIST_STOCK, MC_HIST_BOND,
} from '../js/montecarlo.js';
import { project } from '../js/engine.js';

function makeGl(over = {}) {
  return {
    currentAge: 35, lifeExp: 90, baseYear: 2026,
    spendNow: 3000, spendRet: 2400, inflation: 0.02,
    gainFrac: 0.25, stockRet: 0.07, bondRet: 0.03,
    stockAlloc: 1, bondAllocRet: 0.4, taxRate: 0.30,
    pensionAmt: 700, pensionAge: 67, cash: 10000, cashReturn: 0.01,
    windfalls: [], wdMode: 'swr', swr: 0.04,
    invested: 150000,
    partnerInc: 1800, partnerRetAge: 65, partnerPension: 500, partnerPensionAge: 67,
    partnerSpendMult: 1.5, partnerAgeOff: 0,
    propBuyYear: 2032, propPrice: 300000, propDownPct: 0.2, propTxCostPct: 0.08,
    propMortgageRate: 0.035, propMortgageTerm: 25, propRentSaved: 1000,
    childBirthYear: 2034, childCostYearly: 9000, childCostUntilAge: 22,
    childMaternityMonths: 6, childMaternityIncome: 2000,
    // v8.23: one model (each person's own money)
    partnerModel: 'two', samPersonalNow: 1200, samPersonalRet: 1100,
    sharedNow: 2400, sharedRet: 2200, soloShared: 1500, partnerPersonal: 700,
    partnerPortfolio: 30000, partnerGainFrac: 0.1, shareMin: 0, shareMax: 0.5,
    ...over,
  };
}
const scenarios = [{ id: 1, retAge: 45, income: 5000, chgYear: null, chgInc: null,
                     hasPartner: false, hasProp: false, hasChild: false }];

test('historical stock and bond series stay aligned by year', () => {
  assert.equal(MC_HIST_STOCK.length, MC_HIST_BOND.length);
});

test('mulberry32: seeded PRNG is reproducible and in [0,1)', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test('mcGeoMean: compound mean of a flat series is the value itself', () => {
  assert.ok(Math.abs(mcGeoMean([0.05, 0.05, 0.05]) - 0.05) < 1e-12);
});

test('mcPct: linear-interpolated percentiles', () => {
  assert.equal(mcPct([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(mcPct([1, 2], 0.5), 1.5);
  assert.equal(mcPct([], 0.5), 0);
});

test('mcBuildPath: recentered path geo-means match the assumed returns', () => {
  const hS = mcGeoMean(MC_HIST_STOCK), hB = mcGeoMean(MC_HIST_BOND);
  // A path long enough to cycle the whole dataset many times converges on the anchor.
  const seq = mcBuildPath(mulberry32(7), 5000, 5, true, 0.07, 0.03, hS, hB);
  const gs = mcGeoMean(seq.map(x => x.stock)), gb = mcGeoMean(seq.map(x => x.bond));
  assert.ok(Math.abs(gs - 0.07) < 0.01, `stock geo-mean ${gs} not ≈ 0.07`);
  assert.ok(Math.abs(gb - 0.03) < 0.01, `bond geo-mean ${gb} not ≈ 0.03`);
});

test('runMonteCarlo: deterministic for a fixed seed', () => {
  const gl = makeGl();
  const cfg = { sims: 200, blockLen: 5, recenter: true, seed: 123 };
  const [a] = runMonteCarlo(scenarios, gl, cfg);
  const [b] = runMonteCarlo(scenarios, gl, cfg);
  assert.deepEqual(a.bands.p50, b.bands.p50);
  assert.equal(a.shortRate, b.shortRate); assert.equal(a.badCase, b.badCase);
});

test('runMonteCarlo: percentile bands are ordered p10 ≤ p50 ≤ p90', () => {
  const gl = makeGl();
  const [r] = runMonteCarlo(scenarios, gl, { sims: 200, blockLen: 5, recenter: true, seed: 1 });
  for (let y = 0; y < r.bands.p50.length; y++) {
    assert.ok(r.bands.p10[y] <= r.bands.p50[y] + 1e-9);
    assert.ok(r.bands.p50[y] <= r.bands.p90[y] + 1e-9);
  }
  assert.ok(r.shortRate >= 0 && r.shortRate <= 1);
});

test('v8.35 risk: both modes report the same three figures, bounded and ordered', () => {
  const cfg = { sims: 200, blockLen: 5, recenter: true, seed: 9 };
  for (const wdMode of ['swr', 'fixed']) {
    const [r] = runMonteCarlo(scenarios, makeGl({ wdMode }), cfg);
    assert.ok(r.shortRate >= 0 && r.shortRate <= 1, wdMode + ' share');
    assert.ok(r.shortPerYear >= 0 && r.shortPerYearPct >= 0 && r.shortPerYearPct <= 1, wdMode + ' per year');
    assert.ok(r.badCase >= 0 && r.budgetYear > 0, wdMode + ' bad case');
    // a history with a short year below 90% has a shortfall, so the worst 1 in 10
    // can only be 0 when (almost) no history falls short
    if (r.shortRate >= 0.1) assert.ok(r.badCase > 0, wdMode + ' bad case > 0 when ≥10% fall short');
    for (const gone of ['successRate', 'fundedRate', 'typicalCoverage', 'ratioBands', 'endVals']) assert.equal(r[gone], undefined, gone);
  }
});

test('v8.35 risk: a later stop age never raises the bad case (same histories)', () => {
  const gl = makeGl(), cfg = { sims: 200, blockLen: 5, recenter: true, seed: 4 };
  const [a, b] = runMonteCarlo([{ ...scenarios[0], retAge: 42 }, { ...scenarios[0], retAge: 50 }], gl, cfg);
  assert.ok(b.badCase <= a.badCase + 1e-6, `stop 50 bad case ${b.badCase} vs stop 42 ${a.badCase}`);
  assert.ok(b.shortRate <= a.shortRate + 1e-9);
});

test('mcRiskStats: hand-computed shares, per-year gap and worst 1 in 10', () => {
  // 10 histories, 2% inflation, base year 2026. Each row: year, shortfall (nominal
  // net €) and its budget (rowCost = spending here).
  const gl = { inflation: 0.02, baseYear: 2026 };
  const row = (yr, shortfall, spending) => ({ yr, shortfall, spending });
  const H = Array.from({ length: 10 }, () => [row(2040, 0, 40000)]);
  H[7] = [row(2040, 2000, 40000)];                       // 95% of budget: small, not a "short year"
  H[8] = [row(2040, 8000, 40000), row(2041, 8000, 40000)]; // two years at 80%
  H[9] = [row(2040, 40000, 40000)];                      // one year with nothing
  const r = mcRiskStats(H, gl);
  const d40 = Math.pow(1.02, 14), d41 = Math.pow(1.02, 15);
  // short histories (a year below 90%): H8, H9 → 2 of 10
  assert.equal(r.shortRate, 0.2);
  // per short year: (8000/d40 + 8000/d41 + 40000/d40) / 3; budget share = same over budgets
  const sum = 8000/d40 + 8000/d41 + 40000/d40, bud = 40000/d40 + 40000/d41 + 40000/d40;
  assert.ok(Math.abs(r.shortPerYear - sum / 3) < 1e-9);
  assert.ok(Math.abs(r.shortPerYearPct - sum / bud) < 1e-12);
  // worst 1 in 10 = the single largest lifetime total: H9 (40000/d40 ≈ 30.3k) vs
  // H8 (8000/d40 + 8000/d41 ≈ 11.9k) → H9; the 95% year in H7 still counts in totals
  assert.ok(Math.abs(r.badCase - 40000/d40) < 1e-9);
});

test('two-person: MC runs on your projection and is deterministic for a fixed seed', () => {
  const gl = makeGl({ partnerModel: 'two' });
  const sc = [{ ...scenarios[0], hasPartner: true }];
  const cfg = { sims: 200, blockLen: 5, recenter: true, seed: 42 };
  const a = runMonteCarlo(sc, gl, cfg), b = runMonteCarlo(sc, gl, cfg);
  assert.deepEqual(a, b);
  assert.ok(a[0].shortRate >= 0 && a[0].shortRate <= 1);
});

test('v8.30 background run: scenario order does not change any result (one shared path set)', () => {
  // The Results tab computes the scenario on screen first. Each scenario must
  // still see exactly the paths runMonteCarlo gives it, so A vs B stays noise-free.
  const scs = [
    { ...scenarios[0], id: 1, retAge: 45 },
    { ...scenarios[0], id: 2, retAge: 50 },
    { ...scenarios[0], id: 3, retAge: 55 },
  ];
  for (const wdMode of ['swr', 'fixed']) {
    const gl = makeGl({ wdMode });
    const cfg = { sims: 60, blockLen: 5, recenter: true, seed: 0x1F1E33 };
    const all = runMonteCarlo(scs, gl, cfg);
    const got = [], seen = [];
    runMonteCarloOrdered(scs, gl, cfg, [2, 0, 1], (i, r) => { got[i] = r; seen.push(i); });
    assert.deepEqual(seen, [2, 0, 1]);
    assert.deepEqual(got, all);
    const one = [];
    runMonteCarloOrdered(scs, gl, cfg, [1], (i, r) => { one[i] = r; });
    assert.deepEqual(one[1], all[1]);
  }
});

test('v8.36: the risk starts at the stop age, from the plan’s own portfolio', () => {
  // Before the stop every history follows the plan exactly, so the whole range
  // collapses onto the deterministic path up to and including the stop year;
  // only afterwards does it open up.
  for (const wdMode of ['swr', 'fixed']) {
    const gl = makeGl({ wdMode }), sc = { ...scenarios[0], retAge: 45 };
    const [r] = runMonteCarlo([sc], gl, { sims: 100, blockLen: 5, recenter: true, seed: 3 });
    const p = project(sc, gl), ri = 45 - 35;
    for (let y = 0; y <= ri; y++) {
      assert.ok(Math.abs(r.bands.p10[y] - p.values[y]) < 1e-6 && Math.abs(r.bands.p90[y] - p.values[y]) < 1e-6, wdMode + ' year ' + y);
    }
    assert.ok(r.bands.p90[ri + 5] > r.bands.p10[ri + 5], wdMode + ' range opens after the stop');
  }
});

test('v8.37 riskLevel: Safe under half a year of budget, Tight under 2, Risky from 2', async () => {
  const { riskLevel } = await import('../js/ui/mcTab.js');
  assert.equal(riskLevel(0).label, 'Safe'); assert.equal(riskLevel(0.49).label, 'Safe');
  assert.equal(riskLevel(0.5).label, 'Tight'); assert.equal(riskLevel(1.99).label, 'Tight');
  assert.equal(riskLevel(2).label, 'Risky'); assert.equal(riskLevel(16).cls, 'err');
});

// ── v8.40: guardrail (Guyton-Klinger capital preservation) and the 90% stop age ──
// One person stopping today at 60, horizon to 90 (2056), no growth, no inflation, no
// tax, no pension, no cash: €1,000,000 and €40,000 a year → the plan's rate is 4.0%.
const gk = (over = {}) => ({
  currentAge: 60, lifeExp: 90, baseYear: 2026, inflation: 0, gainFrac: 0, stockRet: 0, bondRet: 0,
  stockAlloc: 1, bondAllocRet: 0, taxRate: 0, pensionAmt: 0, pensionAge: 67, cash: 0, cashReturn: 0,
  windfalls: [], wdMode: 'fixed', swr: 0.04, invested: 1000000, guardCut: 0.10,
  samPersonalNow: 40000/12, samPersonalRet: 40000/12, sharedNow: 0, sharedRet: 0, yearlyItems: 0, yearlyItemsRet: 0,
  propRentSaved: 0, rentInJoint: true, retMult: 1, rentMoves: [], residence: null, ...over });
const gkSc = { id: 1, retAge: 60, income: 0, hasPartner: false, hasProp: false, hasChild: false, payChanges: [] };

test('guardrail (hand-computed): cut when the withdrawal rate is 20% above the first year\'s, not in the last 15 years', () => {
  const plan = project(gkSc, gk());
  assert.ok(plan.rows.every(r => !(r.guardCut > 0)), 'the plan never cuts');
  assert.ok(Math.abs(plan.rows[0].wrNeed - 0.04) < 1e-12, 'plan rate 40,000 / 1,000,000');
  // −30% in 2026, flat after: 1 Jan 2027 = 700,000 − 40,000 = 660,000 → rate 6.06% > 4.8%
  const seq = plan.years.map((_, t) => t === 0 ? { stock: -0.3, bond: -0.3 } : { stock: 0, bond: 0 });
  const bad = project(gkSc, gk(), { returnSeq: seq, guardWR0: 0.04 });
  assert.equal(bad.rows[0].guardCut || 0, 0, '2026 starts on plan: no cut');
  assert.equal(bad.values[1], 660000);
  for (const r of bad.rows) {
    const yearsLeft = 2056 - r.yr;
    if (r.yr >= 2027 && yearsLeft >= 15) assert.equal(r.guardCut, 4000, r.yr + ': 10% of 40,000');
    else assert.ok(!(r.guardCut > 0), r.yr + ': no cut');
  }
  // 2027..2041 cut (15 years at 36,000): 1 Jan 2042 = 660,000 − 15 × 36,000 = 120,000
  assert.equal(bad.values[16], 120000);
  // a rate only 10% above the first year's never triggers: −8% → 880,000, 40,000/880,000 = 4.55% < 4.8%
  const mild = project(gkSc, gk(), { returnSeq: plan.years.map((_, t) => ({ stock: t === 0 ? -0.08 : 0, bond: t === 0 ? -0.08 : 0 })), guardWR0: 0.04 });
  assert.ok(!(mild.rows[1].guardCut > 0), '2027: 4.55% is under the 4.8% trigger');
  assert.equal(mild.rows[3].guardCut, 4000, '2029: 40,000 / 800,000 = 5.0% is over it');
  // fixed costs are never cut; guardCut 0 = pure 4% rule; the cut keeps money in
  const none = project(gkSc, gk({ guardCut: 0 }), { returnSeq: seq, guardWR0: 0.04 });
  assert.ok(none.rows.every(r => !(r.guardCut > 0)));
  assert.ok(bad.finalNetWorth >= none.finalNetWorth);
});

test('guardrail in Monte Carlo: the reference is the plan\'s first retirement year', () => {
  const g = gk({ stockRet: 0.05, bondRet: 0.05 });
  const paths = [project(gkSc, g).years.map((_, t) => ({ stock: t < 3 ? -0.25 : 0.05, bond: t < 3 ? -0.25 : 0.05 }))];
  const r = mcRunScenario(gkSc, g, paths, {});
  const direct = project(gkSc, g, { returnSeq: paths[0], guardWR0: project(gkSc, g).rows[0].wrNeed });
  assert.ok(direct.rows.some(x => x.guardCut > 0));
  assert.equal(r.bands.p50[5], direct.values[5]);
});

test('mcFindStopAge: the age found is the first from the plan age with ≤10% of histories below 90%', () => {
  const gl = makeGl({ wdMode: 'fixed', guardCut: 0.10 }), sc = { ...scenarios[0] };
  const paths = mcBuildPaths(gl, { sims: 200, blockLen: 5, recenter: true, seed: 11 });
  const from = 45, res = mcFindStopAge(sc, gl, paths, {}, from, 75);
  assert.ok(res.age >= from && res.age <= 75);
  if (res.found) {
    assert.ok(res.result.shortRate <= 0.1 + 1e-9, 'passes at the age found');
    if (res.age > from) assert.ok(mcRunScenario({ ...sc, retAge: res.age - 1 }, gl, paths, {}).shortRate > 0.1, 'fails the year before');
  }
});
