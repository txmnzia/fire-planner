// v8.42 (owner, DECISIONS 2026-12-23; AUDIT 2026-12-21 F1): her part of the shared
// costs is at most half and at most her income minus what she keeps; the rest is
// spent less by both. Made-up numbers, no inflation or returns, worked out by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { twoPersonCost, selfFundedCost, partnerShare, project, yearOneBudget, rowCost } from '../js/engine.js';
import { computeCardMetrics, trimSpans, trimCell, trimText } from '../js/ui/cards.js';
import { state } from './appState.mjs';
state.nwHistory = [];

// Shared 3,000/mo of which rent 1,000 → 2,000 flexible; your own 1,000; she earns 1,500.
const gl = (over = {}) => ({
  currentAge: 50, lifeExp: 90, baseYear: 2026, inflation: 0, gainFrac: 0, stockRet: 0, bondRet: 0,
  stockAlloc: 1, bondAllocRet: 0, taxRate: 0, pensionAmt: 0, pensionAge: 67, cash: 0, cashReturn: 0,
  windfalls: [], wdMode: 'fixed', swr: 0.04, invested: 2000000, guardCut: 0,
  samPersonalNow: 1000, samPersonalRet: 1000, sharedNow: 3000, sharedRet: 3000, yearlyItems: 0, yearlyItemsRet: 0,
  propRentSaved: 1000, rentInJoint: true, retMult: 1, rentMoves: [], residence: null, healthAfterStop: 0,
  partnerInc: 1500, partnerRetAge: 95, partnerPension: 0, partnerPensionAge: 95, partnerAgeOff: 0, partnerPaysIn: 600,
  partnerKeeps: 300, ...over });
const sc = { id: 1, retAge: 50, income: 5000, hasPartner: true, hasProp: false, hasChild: false, payChanges: [] };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, a + ' vs ' + b);
const at = (samMonthly, over) => twoPersonCost(2026, sc, gl(over), samMonthly * 12, 0, true);

test('she can afford her fair part: nothing changes', () => {
  // 1,500 / (1,500 + 4,500) = 25% of 3,000 = 750 ≤ 1,500 − 300
  const c = at(4500);
  near(c.contrib, 750 * 12); near(c.trim, 0); near(c.samCost, (1000 + 2250) * 12); near(c.share, 0.25);
});
test('half is the most, and the part above half stays with you', () => {
  // 1,500 / 2,000 = 75% → 50% of 3,000 = 1,500; she keeps 0 → pays 1,500, no cut
  const c = at(500, { partnerKeeps: 0 });
  near(c.contrib, 1500 * 12); near(c.trim, 0); near(c.samCost, (1000 + 1500) * 12);
});
test('what she cannot pay is spent less by both, not paid by you', () => {
  // fair 1,500, she can pay 1,500 − 300 = 1,200 → 300 less shared spending: 2,700
  const c = at(500);
  near(c.contrib, 1200 * 12); near(c.trim, 300 * 12); near(c.shared, 2700 * 12);
  near(c.samCost, (1000 + 1500) * 12); near(c.contrib + c.samCost, c.samPersonal + c.shared);
});
test('rent is never cut: beyond the flexible part, the gap is yours', () => {
  // rent 2,800 of 3,000 → 200 flexible. Fair 1,500, pays 700 (keeps 800), gap 800 → cut 200
  const c = at(500, { propRentSaved: 2800, partnerKeeps: 800 });
  near(c.trim, 200 * 12); near(c.samCost, (1000 + 2800 - 700) * 12);
});
test('she never pays more than her income minus what she keeps, in any market', () => {
  for (const r of [0.07, -0.2, -0.5]) {
    const g = gl({ invested: 900000, inflation: 0.02 });
    const p = project(sc, g, { returnSeq: Array.from({ length: 41 }, () => ({ stock: r, bond: r })), guardWR0: 0.04 });
    p.rows.forEach((row, t) => assert.ok(row.partnerContrib <= 1200 * 12 * 1.02 ** t + 1, r + ' year ' + t));
  }
});
test('her real share while you both work as today has no limit', () => {
  const c = twoPersonCost(2026, sc, gl({ partnerPaysIn: 1800 }), 60000, 0, false);
  near(c.contrib, 1800 * 12); near(c.trim, 0);
});
test('what she keeps grows with inflation', () => {
  const c = twoPersonCost(2036, sc, gl({ inflation: 0.02 }), 6000, 0, true), f = 1.02 ** 10;
  near(c.contrib, 1200 * 12 * f, 1e-6);
});
test('FIRE cost: the limited share is still the fixed point (searched independently)', () => {
  for (const partnerInc of [500, 1500, 4000]) for (const partnerKeeps of [0, 300, 1200]) for (const rent of [500, 2900]) for (const pen of [0, 800, 2500]) {
    const g = gl({ partnerInc, partnerKeeps, propRentSaved: rent });
    const c = selfFundedCost(2026, sc, g, pen * 12, 0);
    const cost = x => { // monthly cost when your income is max(x, pension)
      const fair = Math.min(partnerInc / (partnerInc + Math.max(x, pen)), 0.5) * 3000;
      return 4000 - Math.min(fair, Math.max(0, partnerInc - partnerKeeps) + (3000 - rent)); };
    let lo = 0, hi = 4000; for (let i = 0; i < 80; i++) { const x = (lo + hi) / 2; if (cost(x) > x) lo = x; else hi = x; }
    near(c.samCost / 12, lo, 1e-5);
  }
});
test('budget of the first year = the projection row, whatever the portfolio, and the ledger adds up', () => {
  const g = gl({ partnerKeeps: 1200 }), b = yearOneBudget(50, sc, g);
  for (const invested of [300000, 1000000, 5000000]) {
    const r = project(sc, { ...g, invested }).rows[0];
    near(rowCost(r), b, 2); assert.ok(r.trim > 0); near(r.spending - r.partnerContrib, r.budgetFull, 2);
  }
});
test('a crash does not change her part (AUDIT 2026-12-21 F1)', () => {
  const g = gl({ inflation: 0.02 }), path = r => ({ returnSeq: Array.from({ length: 41 }, () => ({ stock: r, bond: r })) });
  const good = project(sc, g, path(0.07)).rows, bad = project(sc, g, path(-0.3)).rows;
  assert.deepEqual(bad.map(r => r.partnerContrib), good.map(r => r.partnerContrib));
  assert.deepEqual(bad.map(r => r.budgetFull), good.map(r => r.budgetFull));
});
test('no value (golden master fixtures) = the old rule', () => {
  const c = at(500, { partnerKeeps: undefined });
  near(c.contrib, 0.75 * 3000 * 12); near(c.trim, 0); near(c.share, partnerShare(1500, 500));
});
test('the tile shows the cut in today\'s money', () => {
  const g = gl({ partnerKeeps: 1200 }), p = project(sc, g), m = computeCardMetrics(sc, g, p);
  assert.equal(m.trimMonthly, Math.round(p.rows[0].trim / 12)); assert.ok(m.trimMonthly > 0);
  // stopping part-way through a year: still a full month's cut
  const h = { ...g, yearElapsed: 0.75 }; near(computeCardMetrics(sc, h, project(sc, h)).trimMonthly, m.trimMonthly, 1);
});
test('a cut that starts with her pension is shown with its age', () => {
  // she stops at 60 with a pension of 400 and keeps 300 → pays 100. Your cost c solves
  // c = 1,000 + 3,000c / (400 + c) → c² − 3,600c − 400,000 = 0 → c = 1,800 + √3,640,000 = 3,707.9
  // her fair part = 3,000 × 400 / 4,107.9 = 292.1 → 192 spent less, from 60
  const g = gl({ partnerInc: 4000, partnerRetAge: 60, partnerPension: 400, partnerPensionAge: 60 });
  const m = computeCardMetrics(sc, g, project(sc, g));
  assert.equal(m.trimMonthly, 0); assert.deepEqual(m.trimSpans, [{ from: 60, to: 90, max: 192, ret: true }]);
});
test('cuts while you still work are shown too, and a leave year stands alone', () => {
  const row = (age, mo, phase) => ({ age, yr: 2026 + age - 40, phase, trim: mo * 12 });
  const rows = [row(40, 0, 'acc'), row(41, 900, 'acc'), row(42, 200, 'acc'), row(43, 210, 'acc'), row(44, 30, 'ret'), row(45, 0, 'ret'), row(46, 190, 'ret'), row(47, 190, 'ret')];
  const s = trimSpans(rows, { inflation: 0, baseYear: 2026 });
  assert.deepEqual(s, [{ from: 41, to: 41, max: 900, ret: false }, { from: 42, to: 43, max: 210, ret: false },
    { from: 44, to: 44, max: 30, ret: true }, { from: 46, to: 47, max: 190, ret: true }]);
  assert.match(trimCell(s).v, /190/); assert.equal(trimCell(s).sub, 'from 46 to 47, also 41 to 44');
  assert.match(trimText(s), /900\/mo at 41, up to .210\/mo from 42 to 43, .30\/mo at 44, up to .190\/mo from 46 to 47/);
  assert.equal(trimCell([]), null); assert.equal(trimCell(s.slice(0, 1)).sub, 'at 41');
  // a real pay change: you earn 1,500 from 2030 to 2031: fair half of 3,000 = 1,500, she can pay 1,200
  const p = project({ ...sc, retAge: 60, payChanges: [{ from: 2030, to: 2031, amt: 1500 }] }, gl());
  assert.deepEqual(p.rows.filter(r => r.phase === 'acc' && r.trim > 0).map(r => [r.yr, r.trim]), [[2030, 3600], [2031, 3600]]);
});
test('the Explanation tab quotes the same contribution and cut as the plan', () => {
  // she earns 1,500 and keeps 1,200 → pays 300, whatever her fair part is
  const g = gl({ partnerKeeps: 1200 }), m = computeCardMetrics(sc, g, project(sc, g));
  assert.equal(m.contribMonthly, 300);
  const src = readFileSync(new URL('../js/ui/explanation.js', import.meta.url), 'utf8');
  assert.match(src, /eur\(m\.contribMonthly\)/); assert.match(src, /trimText\(m\.trimSpans\)/);
});
test('the first part-year only counts its part of the cut', () => {
  const g = gl({ partnerKeeps: 1200 }), full = project(sc, g).rows[0].trim, part = project(sc, { ...g, yearElapsed: 0.75 }).rows[0].trim;
  near(part, full / 4, 1);
});
test('the field is on the page, read, saved and raised at the year end', () => {
  const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.match(read('index.html'), /id="partnerKeeps"/);
  assert.match(read('js/inputs.js'), /optNum\("partnerKeeps"\) \?\? PARTNER_KEEPS_DEFAULT/);
  assert.match(read('js/sync.js'), /'partnerKeeps'/);
  assert.match(read('js/yearEnd.js'), /'partnerKeeps'/);
});
