// v8.15 Year-end rollover (pure): which amounts are raised by inflation, and the history row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { yearEndChanges, closeYearHistory, TODAY_MONEY } from '../js/yearEnd.js';

test('amounts not refreshed in the closing year are raised by inflation; pay is not, by default', () => {
  const f = { samPersonalNow: '1000', samPaysIn: '1500', spendUpdated: '2026-05-01', pensionAmt: '800', pensionUpdated: '2025-03-01',
              propRentSaved: '1200', baseIncome: '5000', partnerInc: '', yearlyItems: '0' };
  const ch = yearEndChanges(f, 2026, 0.02);
  const by = Object.fromEntries(ch.map(c => [c.id, c]));
  assert.deepEqual(Object.keys(by), ['samPersonalNow', 'samPaysIn', 'pensionAmt', 'propRentSaved', 'baseIncome']);   // empty/0 left out
  assert.equal(by.samPersonalNow.checked, false);      // refreshed in 2026
  assert.equal(by.pensionAmt.checked, true);           // last statement 2025
  assert.equal(by.pensionAmt.to, 816);
  assert.equal(by.propRentSaved.checked, true);        // no check-in for rent: raised unless unticked
  assert.equal(by.baseIncome.checked, false);          // pay: type a raise instead
  assert.equal(by.baseIncome.to, 5100);
});

test('history: the closing net worth becomes the start of the next year; a row for it is replaced', () => {
  const h = [{ year: 2025, val: 200000 }, { year: 2027, val: 1 }];
  assert.deepEqual(closeYearHistory(h, 2026, 287400.6), [{ year: 2025, val: 200000 }, { year: 2027, val: 287401, income: null, spend: null }]);
});

test('every amount in the list exists as a saved field', async () => {
  const { readFileSync } = await import('node:fs');
  const sync = readFileSync(new URL('../js/sync.js', import.meta.url), 'utf8');
  for (const f of TODAY_MONEY) assert.match(sync, new RegExp("'" + f.id + "'"), f.id);
});

test('v8.26: planned pay changes are in today’s money and raised by default; ended ones are left out', () => {
  const pays = [{ name: 'Abroad', from: 2028, to: null, amt: 4000 }, { name: '', from: 2024, to: 2026, amt: 3000 },
                { name: 'Sabbatical', from: 2027, to: 2027, amt: 0 }, { name: '', from: 2027, to: 2030, amt: 2500 }];
  const ch = yearEndChanges({}, 2026, 0.02, [], false, pays);
  assert.deepEqual(ch.map(c => [c.id, c.label, c.from, c.to, c.checked]),
    [['pc:0', 'Planned pay (Abroad)', 4000, 4080, true], ['pc:3', 'Planned pay from 2027', 2500, 2550, true]]);
  assert.deepEqual(yearEndChanges({}, 2026, 0.02), []);   // old callers unchanged
});

test('audit 2026-12-21 F4: health, child benefit, planned gross and planned rents are raised too (hand-computed, 2%)', () => {
  const f = { healthAfterStop: '400', childBenefit: '250' };
  const pays = [{ name: 'Abroad', from: 2028, to: null, amt: null, gross: 60000 }, { from: 2025, to: 2026, amt: null, gross: 50000 }];
  const rents = [{ from: 2029, rent: 1500 }, { from: 2030, rent: null }];
  assert.deepEqual(yearEndChanges(f, 2026, 0.02, [], false, pays, rents).map(c => [c.id, c.from, c.to, c.checked]),
    [['childBenefit', 250, 255, true], ['healthAfterStop', 400, 408, true], ['pg:0', 60000, 61200, true], ['rm:0', 1500, 1530, true]]);
});

test('audit 2026-12-21 F4: the closed year\'s pension rights move onto the pension typed (hand-computed)', () => {
  const acc = f => yearEndChanges(f, 2026, 0.02, []).filter(c => c.id.startsWith('acc:')).map(c => [c.id, c.add, c.checked]);
  // Germany, 60,000 gross: 60,000 / 51,944 × 42.52 = 49.11 €/month, in 2027 money × 1.02 = 50.1
  assert.deepEqual(acc({ grossNow: '60000', retCountry: 'DE' }), [['acc:pensionAmt', 50, true]]);
  // France: 76.32 × 1.02 = 77.8, on the French pension
  assert.deepEqual(acc({ grossNow: '60000', retCountry: 'FR' }), [['acc:pension2Amt', 78, true]]);
  assert.deepEqual(acc({ grossNow: '', retCountry: 'DE' }), []);          // no gross typed: the plan counts no rights
  assert.deepEqual(acc({ grossNow: '60000', retCountry: 'ES' }), []);     // no rule for that country
});

test('audit 2026-12-21 F4: closing a year leaves the pension the plan counts unchanged', async () => {
  const { accruedPensions } = await import('../js/engine.js');
  // age 40, stop at 50, €700 typed, 60,000 gross in Germany, 2%
  const base = { grossNow: 60000, inflation: 0.02, residence: [{ from: null, country: 'DE' }] }, sc = { retAge: 50, income: 3000, payChanges: [] };
  const at = (g, typed) => typed + accruedPensions(g, sc).deGross;
  const before = at({ ...base, baseYear: 2026, currentAge: 40 }, 700) * 1.02;         // in 2027 money
  const ch = yearEndChanges({ pensionAmt: '700', grossNow: '60000', retCountry: 'DE' }, 2026, 0.02, []);
  const typed = ch.find(c => c.id === 'pensionAmt').to + ch.find(c => c.id === 'acc:pensionAmt').add;   // 714 + 50
  assert.equal(typed, 764);
  const after = at({ ...base, grossNow: 61200, baseYear: 2027, currentAge: 41 }, typed);
  assert.ok(Math.abs(after - before) < 2, before + ' ' + after);   // before the fix: 50 lower
});
