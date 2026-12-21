// The Explanation tab, rendered under Node with a one-element page (audit 2026-12-21
// E2 and V2). Made-up numbers, hand-computed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { project, fullFirstRow, rowCost } from '../js/engine.js';

const v = readFileSync(new URL('../js/ui/cards.js', import.meta.url), 'utf8').match(/engine\.js\?v=([^"']+)/)[1];
// One person, no inflation, no tax, no returns: €3,000/mo pay, €1,000/mo spending.
const gl = (over = {}) => ({
  currentAge: 40, lifeExp: 90, baseYear: 2026, inflation: 0, gainFrac: 0, stockRet: 0, bondRet: 0,
  stockAlloc: 1, bondAllocRet: 0, taxRate: 0, pensionAmt: 0, pensionAge: 67, cash: 0, cashReturn: 0,
  windfalls: [], wdMode: 'fixed', swr: 0.04, invested: 100000, guardCut: 0,
  samPersonalNow: 1000, samPersonalRet: 1000, sharedNow: 0, sharedRet: 0, yearlyItems: 0, yearlyItemsRet: 0,
  propRentSaved: 0, rentInJoint: true, retMult: 1, rentMoves: [], residence: null, healthAfterStop: 0, ...over });
const sc = { id: 1, retAge: 60, income: 3000, hasPartner: false, hasProp: false, hasChild: false, payChanges: [] };

test('fullFirstRow: the first year in full, whatever part of it is left', () => {
  const g = gl({ yearElapsed: 0.94 }), p = project(sc, g), full = fullFirstRow(sc, g, p);
  assert.equal(p.rows[0].spending, 720);        // 12,000 × 6% of the year left
  assert.equal(full.income, 36000);
  assert.equal(rowCost(full) / 12, 1000);
  const jan = project(sc, gl());
  assert.equal(fullFirstRow(sc, gl(), jan), jan.rows[0]);
});

async function render(over, s = sc) {
  const host = { innerHTML: '' };
  const had = globalThis.document;
  globalThis.document = { getElementById: id => id === 'explBody' ? host : null, querySelector: () => null };
  try {
    const { renderExplanation } = await import('../js/ui/explanation.js?v=' + v);
    const g = gl(over);
    renderExplanation([project(s, g)], g, [s]);
  } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had; }
  return host.innerHTML.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/(\d) (?=\d{3})/g, '$1,');
}

test('E2: in December the tab still says what a month costs, earns and saves', async () => {
  for (const yearElapsed of [0, 0.94, 1]) {
    const t = await render({ yearElapsed });
    assert.match(t, /100% of the €1,000\/mo your household spends now/, 'at ' + yearElapsed);
    assert.match(t, /Of the €3,000\/mo you earn, about €1,000 covers life today and €2,000\/mo goes into the portfolio/, 'at ' + yearElapsed);
  }
});

test('E2: stopping this year: the first-year draw is a full year', async () => {
  // €12,000 a year out of €100,000 = 12.0%, not 12% × the 6% of the year left
  assert.match(await render({ yearElapsed: 0.94 }, { ...sc, retAge: 40 }), /Your first-year draw: 12\.0%/);
});

test('E2: a loan already running shows a full monthly payment in December', async () => {
  // owned since 2020, 300,000 at 20% down, 0% over 25 years: 240,000 / 300 = €800/mo
  const home = { propPrice: 300000, propBuyYear: 2020, homeOwned: true, propDownPct: 0.2, propTxCostPct: 0, propMortgageRate: 0, propMortgageTerm: 25, propCharges: 0 };
  assert.match(await render({ ...home, yearElapsed: 0.94 }, { ...sc, hasProp: true }), /Mortgage€800\/mo/);
});
