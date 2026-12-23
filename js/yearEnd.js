// Year-end rollover (v8.15, pure). Closing a year writes its net-worth row and
// moves "today" one year on. Every amount typed in today's money that was not
// refreshed during the closing year is raised by inflation, so none silently
// loses a year of inflation; amounts refreshed that year stay as typed.

import { accrualGrossMonthly, PENSION_COUNTRIES } from "./pensions.js?v=8.42";

// Money fields in today's €: id, label, which check-in stamp refreshes it (if
// any), and whether it is raised by default (pay is not: a raise is typed).
export const TODAY_MONEY = [
  { id: 'samPersonalNow', label: 'Your own spending', stamp: 'spendUpdated' },
  { id: 'samPaysIn', label: 'You pay into joint', stamp: 'spendUpdated' },
  { id: 'partnerPaysIn', label: 'She pays in', stamp: 'spendUpdated' },
  { id: 'yearlyItems', label: 'Yearly items', stamp: 'spendUpdated' },
  { id: 'pensionAmt', label: 'German pension', stamp: 'pensionUpdated' },
  { id: 'pension2Amt', label: 'French pension', stamp: 'pensionUpdated' },
  { id: 'propRentSaved', label: 'Rent today' },
  { id: 'partnerPension', label: 'Her pension' },
  { id: 'partnerKeeps', label: 'She keeps for herself' },
  { id: 'childCostYearly', label: 'Child cost per year' },
  { id: 'childMaternityIncome', label: 'Your leave pay' },
  { id: 'partnerLeaveIncome', label: 'Her leave pay' },
  { id: 'childBenefit', label: 'Child benefit' },
  { id: 'healthAfterStop', label: 'Health insurance once you stop' },
  { id: 'propCharges', label: 'Ownership charges' },
  { id: 'propPrice', label: 'Purchase price' },
  { id: 'baseIncome', label: 'Your take-home', pay: true },
  { id: 'partnerInc', label: 'Her take-home', pay: true },
  { id: 'grossNow', label: 'Your gross pay', pay: true },
];

// fields: the saved field values (strings); closingYear: the year being closed;
// inflation: decimal. Returns the proposed changes [{id, label, from, to, checked}].
// more: pensions from other countries (v8.19), [{country, amt}] → ids 'pm:<index>'.
// owned (v8.22): the price of a home you own is a past fact, never raised.
// pays (v8.26): planned pay changes [{name, from, to, amt}] → ids 'pc:<index>'.
// They are in today's money like your take-home, but nothing refreshes them (you
// type a raise into today's pay, not into a plan), so they are raised by default;
// one that ended in the closing year or before is left out.
// A planned gross ('pg:<index>') is raised like a planned take-home.
// rents (audit 2026-12-21 F4): planned rents [{from, rent}] → ids 'rm:<index>'; also
// plans in today's money, so they rise whether or not rent today does.
// Pension rights (F4): the plan counts the closing year's rights on top of the typed
// amounts, and stops counting them once today moves on. They are added to the amount
// typed (id 'acc:<field>', add = gross €/month), or they would be lost.
export function yearEndChanges(fields, closingYear, inflation, more, owned, pays, rents) {
  const refreshed = stamp => stamp && /^\d{4}-/.test(fields[stamp] || '') && +fields[stamp].slice(0, 4) >= closingYear;
  const pm = (more || []).map((p, i) => ({ p, i })).filter(({ p }) => p.amt > 0).map(({ p, i }) => {
    const r = refreshed('pensionUpdated');
    return { id: 'pm:' + i, label: 'Pension (' + p.country + ')', from: +p.amt, to: Math.round(p.amt * (1 + inflation)), checked: !r,
             why: r ? 'refreshed in ' + closingYear : 'not refreshed in ' + closingYear };
  });
  const pc = (pays || []).map((p, i) => ({ p, i }))
    .filter(({ p }) => p && p.amt > 0 && !(p.to != null && p.to <= closingYear))
    .map(({ p, i }) => ({ id: 'pc:' + i, label: 'Planned pay' + (p.name ? ' (' + p.name + ')' : ' from ' + p.from), from: +p.amt,
                          to: Math.round(p.amt * (1 + inflation)), checked: true, why: 'a plan in today\u2019s money' }));
  const pg = (pays || []).map((p, i) => ({ p, i }))
    .filter(({ p }) => p && p.gross > 0 && !(p.to != null && p.to <= closingYear))
    .map(({ p, i }) => ({ id: 'pg:' + i, label: 'Planned gross pay' + (p.name ? ' (' + p.name + ')' : ' from ' + p.from), from: +p.gross,
                          to: Math.round(p.gross * (1 + inflation)), checked: true, why: 'a plan in today\u2019s money' }));
  const rm = (rents || []).map((m, i) => ({ m, i })).filter(({ m }) => m && m.rent > 0)
    .map(({ m, i }) => ({ id: 'rm:' + i, label: 'Planned rent' + (m.from ? ' from ' + m.from : ''), from: +m.rent,
                          to: Math.round(m.rent * (1 + inflation)), checked: true, why: 'a plan in today\u2019s money' }));
  const accField = { DE: 'pensionAmt', FR: 'pension2Amt' }[fields.retCountry];
  const earned = accField ? Math.round(accrualGrossMonthly(fields.retCountry, fields.grossNow) * (1 + inflation)) : 0;
  const acc = earned > 0 ? [{ id: 'acc:' + accField, label: PENSION_COUNTRIES[fields.retCountry].name + ' pension, rights earned in ' + closingYear,
    add: earned, checked: true, why: 'from your gross pay; untick if your statement already counts ' + closingYear }] : [];
  return [...TODAY_MONEY
    .filter(f => fields[f.id] !== undefined && fields[f.id] !== '' && +fields[f.id] > 0 && !(owned && f.id === 'propPrice'))
    .map(f => {
      const from = +fields[f.id];
      return { id: f.id, label: f.label, from, to: Math.round(from * (1 + inflation)),
               checked: !f.pay && !refreshed(f.stamp),
               why: f.pay ? 'pay: type a raise instead' : refreshed(f.stamp) ? 'refreshed in ' + closingYear : 'not refreshed in ' + closingYear };
    }), ...pm, ...pc, ...pg, ...rm, ...acc];
}

// The history row written for the closed year: net worth at the start of the new
// year (= closing net worth). Replaces a row for that year if there is one.
export function closeYearHistory(history, closingYear, closingNetWorth) {
  const year = closingYear + 1;
  const rows = (history || []).filter(r => +r.year !== year);
  return [...rows, { year, val: Math.round(closingNetWorth), income: null, spend: null }].sort((a, b) => a.year - b.year);
}
