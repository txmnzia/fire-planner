// v8.40 (audit 2026-12-17 F1): "today" is part-way through the plan year. The first
// projected year only adds the growth and savings still ahead. Made-up numbers,
// hand-computed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { project } from '../js/engine.js';
import { yearElapsedOf, pathOf, expectedAt, vsFrozenPlan, posOf } from '../js/planVsActual.js';
import { goldenCases } from './golden-cases.mjs';

// One person, no inflation, no tax, 10% a year, €1,000/mo spending, €3,000/mo pay:
// saves €24,000 a year.
const gl = (over = {}) => ({
  currentAge: 40, lifeExp: 90, baseYear: 2026, inflation: 0, gainFrac: 0, stockRet: 0.10, bondRet: 0.10,
  stockAlloc: 1, bondAllocRet: 0, taxRate: 0, pensionAmt: 0, pensionAge: 67, cash: 10000, cashReturn: 0.02,
  windfalls: [], wdMode: 'fixed', swr: 0.04, invested: 100000, guardCut: 0,
  samPersonalNow: 1000, samPersonalRet: 1000, sharedNow: 0, sharedRet: 0, yearlyItems: 0, yearlyItemsRet: 0,
  propRentSaved: 0, rentInJoint: true, retMult: 1, rentMoves: [], residence: null, ...over });
const sc = { id: 1, retAge: 60, income: 3000, hasPartner: false, hasProp: false, hasChild: false, payChanges: [] };

test('yearElapsedOf: the part of the plan year behind a date', () => {
  assert.equal(yearElapsedOf(2026, new Date(Date.UTC(2026, 0, 1))), 0);
  assert.equal(yearElapsedOf(2026, new Date(Date.UTC(2026, 6, 2, 12))), 182.5 / 365);   // 2 July noon
  assert.equal(yearElapsedOf(2026, '2025-11-30'), 0);          // before the plan year: 1 January
  assert.equal(yearElapsedOf(2026, '2027-03-01'), 1);          // year not closed yet: all of it behind
  assert.equal(yearElapsedOf(2026, 'not a date'), 0);
});

test('first year from 1 October: a quarter of the growth and of the savings (hand-computed)', () => {
  const p0 = project(sc, gl()), p = project(sc, gl({ yearElapsed: 0.75 }));
  // full year: 100,000 × 1.10 + 24,000 = 134,000; cash 10,000 × 1.02 = 10,200
  assert.ok(Math.abs(p0.values[1] - 144200) < 1);
  // a quarter: 100,000 × 1.10^0.25 = 102,411.38, + 6,000 saved; cash 10,000 × 1.02^0.25 = 10,049.63
  assert.ok(Math.abs(p.values[1] - (102411.38 + 6000 + 10049.63)) < 1, String(p.values[1]));
  assert.equal(p.rows[0].income, 9000); assert.equal(p.rows[0].spending, 3000); assert.equal(p.rows[0].netFlow, 6000);
  assert.equal(p.rows[0].portReturn, 2411); assert.equal(p.yearElapsed, 0.75);
  // later years are full years again: the same step as the 1 January plan's
  assert.ok(Math.abs((p.values[2] - p.values[1]) - ((p.values[1] - 10049.63)*0.10 + 24000 + 10049.63*0.02)) < 1);
  assert.equal(p.values[0], p0.values[0]);   // today's money is today's
});

test('the first year from today never adds more than the 1 January plan', () => {
  for (const c of goldenCases()) {
    const a = project(c.sc, c.gl), b = project(c.sc, { ...c.gl, yearElapsed: 0.9 });
    if (a.rows[0].netFlow > 0 && a.rows[0].phase === 'acc') assert.ok(b.values[1] < a.values[1], c.name);
    assert.equal(b.values[0], a.values[0], c.name);
  }
});

test('yearElapsed 0 changes nothing (the golden master stays valid)', () => {
  for (const c of goldenCases().slice(0, 40)) {
    const a = project(c.sc, c.gl), b = project(c.sc, { ...c.gl, yearElapsed: 0 });
    assert.deepEqual(b.values, a.values, c.name); assert.equal(b.fireTarget, a.fireTarget, c.name);
  }
});

test('a plan path saved part-way through the year sits on the calendar', () => {
  const p = project(sc, gl({ yearElapsed: 0.75 })), path = pathOf(p, Date.UTC(2026, 9, 1));
  assert.equal(path.t0, 2026.75); assert.equal(posOf(path, 0), 2026.75); assert.equal(posOf(path, 1), 2027); assert.equal(posOf(path, 3), 2029);
  // halfway between 1 October and 1 January: halfway between the first two points
  const mid = expectedAt(path, 2026.875), want = (path.v[0] + path.v[1]) / 2;
  assert.ok(Math.abs(mid - want) < 1e-6);
  // exactly on the plan on 1 January next year: zero gap, 0 years
  const r = vsFrozenPlan(path, path.v[1], 2027);
  assert.equal(r.gap, 0); assert.equal(r.years, 0); assert.ok(Math.abs(r.yearsExact) < 1e-9);
  // reaching the 1 Jan 2028 point on 1 Jan 2027: one year ahead
  assert.equal(vsFrozenPlan(path, path.v[2], 2027).years, 1);
  // an old path (no cal) keeps its meaning: point k at t0 + k
  const old = { t0: 2026.5, y0: 2026, v: [100, 200, 300] };
  assert.equal(posOf(old, 1), 2027.5); assert.equal(expectedAt(old, 2027), 150);
});
