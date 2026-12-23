import { el, eur, fmtK } from "../util.js?v=8.42";
import { scenarioIssues } from "../checks.js?v=8.42";
import { state } from "../state.js?v=8.42";
import { getScenarioName } from "../inputs.js?v=8.42";
import { vsPlanFor } from "./planLine.js?v=8.42";
import { portReturnAt, yearOneBudget, yearOnePermBudget, partnerContributionNote, project, pensionMonthlyAt, taxRateAt, homeEquityAt, scGl } from "../engine.js?v=8.42";
import { mcHeadlineHTML, confFor } from "./mcTab.js?v=8.42";

// ── MILESTONE RENDER ───────────────────────────────────────────────────────
const SC_COLORS=["s1","s2","s3","s4","s5"];

// The years you both spend less because she cannot pay her part (row.trim, v8.42), in
// today's €/month: [{from, to, max, ret}] by your age. A new span starts after a gap, at
// the stop, or when the amount jumps (a leave year is not averaged into the next ones).
export function trimSpans(rows, gl, firstYearPart = 1) {
  const out = []; let prev = null;
  rows.forEach((r, i) => {
    const mo = Math.round((r.trim || 0) / 12 / (i === 0 ? firstYearPart : 1) / Math.pow(1 + gl.inflation, r.yr - gl.baseYear));
    if (!(mo > 0)) { prev = null; return; }
    const ret = r.phase === 'ret', last = out[out.length - 1];
    if (prev != null && last.ret === ret && mo <= prev * 1.5 && mo >= prev / 1.5) { last.to = r.age; last.max = Math.max(last.max, mo); }
    else out.push({ from: r.age, to: r.age, max: mo, ret });
    prev = mo;
  });
  return out;
}
const ages = s => s.from === s.to ? 'at ' + s.from : 'from ' + s.from + ' to ' + s.to;
export const trimText = spans => spans.map(s => (s.from === s.to ? '' : 'up to ') + eur(s.max) + '/mo ' + ages(s)).join(', ');
// The tile row: the largest cut once you stop, else the largest before; the other years after "also".
export function trimCell(spans) {
  if (!spans.length) return null;
  const after = spans.filter(s => s.ret), pool = after.length ? after : spans;
  const main = pool.reduce((a, b) => b.max > a.max ? b : a), rest = spans.filter(s => s !== main);
  const also = rest.length ? ', also ' + (rest[0].from === rest[rest.length - 1].to ? rest[0].from : rest[0].from + ' to ' + rest[rest.length - 1].to) : '';
  return { v: '\u2212' + eur(main.max) + '/mo', sub: ages(main) + also, cls: 'warn' };
}

// Shared per-scenario card metrics — the single source of financial display
// logic for both the Scenarios cards and the Results summary tiles.
export function computeCardMetrics(sc, gl, proj) {
  const retIdx  = proj.retYear - gl.baseYear;
  const iRet    = Math.min(Math.max(0, retIdx), proj.values.length - 1);
  const portRet = proj.values[iRet] || 0;
  const retYear = gl.baseYear + Math.max(0, sc.retAge - gl.currentAge);
  const nAccum  = Math.max(0, sc.retAge - gl.currentAge);
  // depletion: start-of-year values plus the final end-of-year state
  let depletionYear = null;
  for (let i = Math.max(0, retIdx); i < proj.values.length; i++) {
    if (proj.values[i] <= 0) { depletionYear = proj.years[i]; break; }
  }
  if (depletionYear === null && proj.finalNetWorth <= 0) depletionYear = proj.years[proj.years.length - 1];
  // coast number, from the retirement-basis FIRE target
  let growthFactor = 1;
  // v8.40: the first year only has the part after today left (gl.yearElapsed), as in project()
  const w0 = 1 - Math.min(0.999, Math.max(0, Math.min(1, gl.yearElapsed || 0)));
  for (let i = 0; i < nAccum; i++) growthFactor *= Math.pow(1 + portReturnAt(gl, gl.currentAge + i, sc.retAge), i === 0 ? w0 : 1);
  const coastNow = growthFactor > 0 ? proj.fireTarget / growthFactor : proj.fireTarget;
  const coasting = ((gl.invested || 0) + gl.cash) >= coastNow;
  // vs plan: when did the plan curve expect you to be where you actually are today?
  // v8.20: against the frozen plan (a saved version) when there is one
  const pos = vsPlanFor((sc.id || 1) - 1, sc, gl);
  const vsPlan = pos ? pos.years : null;   // +ve = ahead of plan
  const m = { retIdx, portRet, retYear, depletionYear, coastNow, coasting,
              vsPlan, vsPlanOpen: pos ? pos.open : false, vsPlanGap: pos ? pos.gap : null, vsPlanExact: pos && pos.yearsExact != null ? pos.yearsExact : null, vsPlanLabel: pos ? pos.label : '',
              fireTarget: proj.fireTarget, fireTargetAdj: proj.fireTargetAdj, laterRise: !!proj.laterRise, wr90: proj.wr90 != null ? proj.wr90 : null,
              infeasibleYear: proj.infeasibleYear };
  // With the partner: the target is YOUR FIRE (your portfolio covers your cost:
  // own spending + your part of shared costs). Household FIRE was removed in v8.8.
  const twoP = !!sc.hasPartner;
  const herDrawRet = 0;
  if (twoP) {
    m.two = {
      partialTarget: proj.fireTarget, partialNW: portRet, partialOk: portRet >= proj.fireTarget,
      note: partnerContributionNote(sc, gl, proj),
    };
  }
  if (gl.wdMode === 'swr') {
    const cashAtRet   = (proj.rows[iRet] || {}).cashVal || 0;
    // v8.2: the set-aside for costs that end (proj.tempPV) is not available for the
    // SWR draw; the SWR income only has to cover the lifelong part of the budget.
    const investAtRet = Math.max(0, portRet - cashAtRet - (proj.tempPV || 0));
    // net of CGT at the *tracked* gain fraction at retirement, not today's
    const gfr = proj.gainFracAtRet != null ? proj.gainFracAtRet : gl.gainFrac;
    const swrPortfolio = Math.round(investAtRet * gl.swr * (1 - gfr * taxRateAt(scGl(gl, sc), proj.retYear)) / 12);
    const inflAtRet = Math.pow(1 + gl.inflation, nAccum);
    const pensionMonthly = Math.round(pensionMonthlyAt(scGl(gl, sc), sc.retAge) * inflAtRet);   // v8.27: with the rights this scenario earns
    // her salary and pension are hers, never your income (one model, v8.23): the
    // breakdown keeps the two slots at 0 for the Explanation tab's layout
    const partnerPensionMonthly = 0, partnerSalMonthly = 0;
    m.netMonthly = swrPortfolio + pensionMonthly + partnerPensionMonthly + partnerSalMonthly;
    // component split, so the Explanation tab can show where the income comes from
    // without re-deriving it (single source — must stay equal to netMonthly).
    m.incomeBreakdown = { portfolio: swrPortfolio, pension: pensionMonthly,
                          partnerPension: partnerPensionMonthly, partnerSalary: partnerSalMonthly };
    // target = the same complete year-one budget the engine and Monte Carlo use
    m.targetMonthly = Math.round(yearOnePermBudget(sc.retAge, sc, gl, herDrawRet) / 12);
    m.budgetMonthly = Math.round(yearOneBudget(sc.retAge, sc, gl, herDrawRet) / 12);   // incl. costs that end
    m.tempPV = proj.tempPV || 0;
    m.incomeOk = m.netMonthly >= m.targetMonthly;
    // v8.19 stricter rule: when the cost rises later (her share falls), funded also
    // needs the portfolio at the stop age to reach that higher FIRE number.
    m.laterRise = !!proj.laterRise;
    // v8.24 (audit 2026-11 T3): the FIRE number is priced on the invested portfolio
    // (cash is a reserve outside it), so every comparison with it leaves cash out
    m.portForTarget = portRet - cashAtRet;
    if (m.laterRise) m.incomeOk = m.incomeOk && m.portForTarget >= proj.fireTarget;
    // v8.25 (owner's decision, audit 2026-11 F3): funded means EVERY retirement year
    // is on budget, not only the first: % mode cannot borrow from a pension that
    // starts later. First year where the draw + other income falls short of the
    // budget (0.1% tolerance for rounding); null = none.
    const short = proj.rows.findIndex((r, i) => i >= iRet && r.phase === 'ret' && r.swrTarget > 0 && r.swrIncome < r.swrTarget * 0.999);
    m.shortYear = short >= 0 ? proj.rows[short].yr : null;
    if (m.shortYear != null) m.incomeOk = false;
    if (m.two) { m.two.partialNW = m.portForTarget; m.two.partialOk = m.incomeOk; }
  } else {
    m.portForTarget = portRet;   // fixed mode: cash is spent like the rest
    m.surplus = portRet - proj.fireTarget;
    m.ok = m.surplus >= 0;
    if (m.two) m.two.partialOk = m.ok;
  }
  // v8.33 tile figures (owner's choice of FIRE metrics, DECISIONS 2026-11-26).
  // Net worth at stop INCLUDING the home: portfolio + cash + home equity. Not the
  // basis of any verdict (the FIRE number is a portfolio number), shown for context.
  // v8.42: what you both spend less per month (today's €) in the first year you stop,
  // because her fair part is more than she can pay. In the plan, not only in bad years.
  m.trimMonthly = Math.round(((proj.rows[iRet] || {}).trim || 0) / 12 / (iRet === 0 ? w0 : 1) / Math.pow(1 + gl.inflation, nAccum));
  // every such cut in the plan, working years included, as spans of ages
  m.trimSpans = trimSpans(proj.rows, gl, w0);
  // what she pays that same year, from the same row, so it always agrees with the cut
  m.contribMonthly = Math.round(((proj.rows[iRet] || {}).partnerContrib || 0) / 12 / (iRet === 0 ? w0 : 1) / Math.pow(1 + gl.inflation, nAccum));
  m.contribShare = (proj.rows[iRet] || {}).partnerShare || 0;
  m.homeEquity = homeEquityAt(gl, sc, retYear);
  m.netWorthAtStop = portRet + m.homeEquity;
  // Progress today: what you hold today against the FIRE number in today's money
  // (the target is in euros of the stop year, so it is deflated over the years to
  // the stop). Same basis as the verdict: % mode leaves cash out, fixed mode keeps it.
  const holdNow = (gl.invested || 0) + (gl.wdMode === 'swr' ? 0 : (gl.cash || 0));
  // v8.38: against the FIRE number shown (the 90% one once known)
  m.fireShown = proj.fire90 != null ? proj.fire90 : proj.fireTarget;
  const targetToday = m.fireShown / Math.pow(1 + gl.inflation, nAccum);
  m.progressNow = targetToday > 0 ? holdNow / targetToday : null;
  return m;
}

// ── Automatic stop age (v8.1) ──────────────────────────────────────────────
// A scenario's stop age is no longer typed: it is the earliest age at which the
// scenario is funded (isFunded: the computeCardMetrics verdict, % mode → income
// covers the year-one budget, fixed mode → net worth at stop ≥ FIRE number, AND
// the money lasts to life expectancy). With the partner on this is YOUR funding
// (she keeps working to her own stop age). Every age from max(30, current age) to
// min(75, life expectancy − 1) is projected in turn; the first funded one wins.
// No funded age → found:false and the scenario is shown at the last age tried.
export const STOP_AGE_MIN = 30, STOP_AGE_MAX = 75;
// Funded = the scenario's verdict AND the money lasts: no year where portfolio and
// cash run out (infeasibleYear) and, in fixed mode, no depletion before life
// expectancy. The second half matters in fixed mode, where "net worth ≥ FIRE
// number" can hold at the stop age while the path still runs dry later.
export function isFunded(sc, gl, proj) {
  const m = computeCardMetrics(sc, gl, proj);
  const verdict = gl.wdMode === 'swr' ? !!m.incomeOk : !!m.ok;
  return verdict && m.depletionYear == null && proj.infeasibleYear == null;
}
export function earliestStopAge(sc, gl) {
  const lo = Math.max(STOP_AGE_MIN, gl.currentAge), hi = Math.min(STOP_AGE_MAX, gl.lifeExp - 1);
  let last = null;
  for (let a = lo; a <= hi; a++) {
    const s = { ...sc, retAge: a }, p = project(s, gl);
    last = { sc: s, proj: p };
    if (isFunded(s, gl, p)) return { found: true, age: a, sc: s, proj: p };
  }
  return { found: false, age: last ? last.sc.retAge : sc.retAge, sc: last ? last.sc : sc, proj: last ? last.proj : project(sc, gl) };
}
// The scenarios every tab uses: each with its automatic stop age. A scenario with
// a missing input (js/checks.js) is not searched (it would look funded at once);
// it keeps its last saved age and the grid shows "missing".
export function withStopAges(scenarios, gl) {
  return scenarios.map(sc => {
    if (scenarioIssues(sc, gl).some(i => i.blocking)) return { found: false, missing: true, age: sc.retAge, sc, proj: project(sc, gl) };
    return { missing: false, ...earliestStopAge(sc, gl) };
  });
}

// v8.38 (owner): the stop age the Results use is the earliest age at which 90% of
// the market histories never fall below 90% of budget (mcFindStopAge, worker).
// Until that arrives for the inputs on screen, the plan's average-markets age is
// shown (confPending). `detAge` keeps the average-markets age for the tile.
// The FIRE number at the 90% stop age is the portfolio the plan has then (what it
// takes to stop at that age with 90% confidence), with its first-year withdrawal
// rate (gross sale ÷ that portfolio) to compare with the 4% rule. A copy: the
// average-markets projection stays untouched.
export function with90(proj, sc, gl, found) {
  if (!found) return proj;
  const i = Math.max(0, Math.min(proj.values.length - 1, sc.retAge - gl.currentAge));
  const v = proj.values[i], w = (proj.rows[i] || {}).withdrawal || 0;
  return { ...proj, fire90: v, wr90: v > 0 ? w / v : null };
}
export function withConfidenceAges(detStops, gl) {
  return detStops.map((d, i) => {
    const detAge = d.found ? d.age : null;
    if (d.missing) return { ...d, detAge };
    const c = confFor(i);
    if (!c) return { ...d, detAge, confPending: true };
    const s = c.age === d.sc.retAge ? d.sc : { ...d.sc, retAge: c.age };
    return { missing: false, found: c.found, age: c.age, sc: s, proj: with90(c.age === d.sc.retAge ? d.proj : project(s, gl), s, gl, c.found), detAge };
  });
}

// Scenario results (v8; since v8.32 shown on the Results tiles only, the
// Scenarios tab models life events). The few result figures per scenario. Every figure comes from computeCardMetrics, the single source
// shared with the Results tiles (AUDIT.md T8): never re-derive a number here.
export function scenarioGridResults(sc, gl, proj, stop) {
  const m = computeCardMetrics(sc, gl, proj);
  // A missing spending input makes the target 0 and the verdict "funded": show
  // that the input is missing instead of a confident wrong number.
  const blocking = scenarioIssues(sc, gl).filter(i => i.blocking);
  const swr = gl.wdMode === 'swr';
  const funded = swr ? !!m.incomeOk : !!m.ok;
  const gap = swr ? Math.max(0, m.targetMonthly - m.netMonthly) : Math.max(0, -m.surplus);
  const status = funded
    ? (swr ? '\u2713 Funded' : '\u2713 +' + fmtK(m.surplus))
    : (swr ? (gap > 0 ? '\u00d7 Short ' + fmtK(gap) + '/mo' : '\u00d7 Short in ' + m.shortYear) : '\u00d7 Gap ' + fmtK(gap));
  const depletionAge = m.depletionYear != null ? gl.currentAge + m.depletionYear - gl.baseYear : null;
  const stopFound = stop ? !!stop.found : true;
  const stopAgeText = sc.retAge + ' \u00b7 ' + m.retYear;
  const margin = (m.portForTarget ?? m.portRet) - m.fireTarget;   // v8.24: same basis as the verdict
  // v8.13: scenarios that buy: home equity when you stop (net worth, not FIRE)
  const equity = sc.hasProp ? homeEquityAt(gl, sc, m.retYear) : null;
  const equityText = equity == null ? 'no purchase' : (m.retYear < gl.propBuyYear ? 'buys in ' + gl.propBuyYear : fmtK(equity));
  const marginText = (margin >= 0 ? '+' : '\u2212') + fmtK(Math.abs(margin));
  if (blocking.length) {
    return {
      stopFound: false, stopAgeText: '\u2014', margin: null, marginText: '\u2014',
      funded: false, status: '\u26a0 Missing input', gap: null, missing: blocking.map(i => i.key),
      fireTarget: m.fireTarget, fireTargetText: '\u2014',
      nwAtStop: m.portRet, nwAtStopText: fmtK(m.portRet),
      depletionYear: m.depletionYear, depletionAge,
      lastsOk: false, lasts: '\u2014', equity, equityText: equity == null ? 'no purchase' : '\u2014',
    };
  }
  return {
    stopFound, stopAgeText: stopFound ? stopAgeText : 'not by ' + sc.retAge, margin, marginText,
    funded, status, gap, missing: [],
    fireTarget: m.fireTarget, fireTargetText: fmtK(m.fireTarget),
    nwAtStop: m.portRet, nwAtStopText: fmtK(m.portRet),
    depletionYear: m.depletionYear, depletionAge,
    lastsOk: depletionAge == null,
    lasts: depletionAge == null ? 'to ' + gl.lifeExp + '+' : 'runs out at ' + depletionAge,
    equity, equityText,
  };
}

// ── Results tile cells (v8.34) ──────────────────────────────────────────────
// Each returns { v, sub, cls, title } for one row; the tile renderer lays them
// out so every row sits at the same height on all five tiles.
function vsPlanCell(m) {
  if (m.vsPlan === null) return null;
  // v8.39.2 (owner): the lead or lag in years only, to a tenth (no € gap): how much
  // earlier or later than the plan you are where you are today
  const d = m.vsPlanExact != null ? Math.round(m.vsPlanExact * 10) / 10 : m.vsPlan;
  const onPlan = d === 0 && !m.vsPlanOpen, ahead = d > 0 || m.vsPlanOpen;
  const n = Math.abs(d), nTxt = Number.isInteger(n) ? String(n) : n.toFixed(1);
  // v8.39.3: a short tag next to the age label ("▲ 0.3 y", "▼ 1.2 y", "on plan")
  const txt = onPlan ? 'on plan' : (ahead ? '\u25b2 ' : '\u25bc ') + (m.vsPlanOpen ? '>' : '') + nTxt + ' y';
  const what = onPlan ? 'on plan' : nTxt + ' years ' + (ahead ? 'ahead of' : 'behind') + ' plan';
  return { v: txt, cls: onPlan ? 'muted' : (ahead ? 'ok' : 'err'),
    title: 'vs your saved plan: ' + what + ' (where you are today compared with where the plan expected you). ' + (m.vsPlanLabel || '') };
}
// FIRE number; in %-of-portfolio mode the lower alternative that credits future
// pensions (I4: the headline stays the conservative one) goes on the sub-line.
function fireNumCell(m, gl) {
  let sub = '';
  if (gl.wdMode === 'swr' && m.fireTargetAdj < m.fireTarget * 0.99) sub = eur(m.fireTargetAdj) + ' w/ pensions';
  else if (gl.wdMode === 'swr' && m.laterRise) sub = 'incl. later cost rise';   // v8.19 stricter rule
  // v8.38: at the 90% stop age, the portfolio then and its first-year withdrawal rate
  if (m.wr90 != null) sub = 'withdraws ' + (m.wr90 * 100).toFixed(1) + '% in year 1';
  return { v: eur(m.fireShown != null ? m.fireShown : m.fireTarget), sub, title: 'The portfolio this stop age needs: at the 90% age, the money the plan has then.' + (m.two ? ' Yours: your portfolio covering your own cost.' : '') };
}

// Results tiles (v8.32): the only place scenario results are shown. The Scenarios
// tab models life events only. Each row appears once and only when it says
// something the others don't (v8.33: the owner's metric choice). All numbers come
// from computeCardMetrics / scenarioGridResults (AUDIT.md T8: one source).
const tileEsc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
export function renderSummaryTiles(projs, gl, scenarios, stops) {
  const row = el('scSummaryRow');
  if (!row) return;
  const CV = ['s1c','s2c','s3c','s4c','s5c'];
  // v8.34: one fixed row set for all five tiles. A row that applies to any tile is
  // drawn on every tile ("—" where it does not apply), each row is one line, and a
  // row with a sub-line on any tile reserves it on all, so rows line up across tiles.
  const ROWS = [
    ['age', 'Stop year', 'The year you stop, at the earliest age at which 9 market histories in 10 never fall below 90% of your budget (with the 10% guardrail in bad years; what you both spend less because she cannot pay her part is not counted). Under it: the age if every year is exactly average.'],
    ['fire', 'FIRE Number', ''],
    ['nw', 'NW at stop', 'Portfolio + cash + home equity (home value minus the loan left) when you stop. The FIRE number is compared with the portfolio only.'],
    ['prog', 'Progress today', 'What you hold today as a share of this scenario\u2019s FIRE number in today\u2019s money (the number deflated from the stop year).'],
    ['trim', 'Spend less', 'What you both spend less per month (today\u2019s money) because her fair part of the shared costs is more than she can pay: the largest cut once you stop, and your age. "Also" = other ages with a cut, while you still work included; the amounts are on the Explanation tab. The stop age counts on these cuts.'],
    ['under', '\u26a0 Underfunded', 'Savings run out before the stop age.'],
    ['lasts', 'Money lasts', 'Age the money runs out in the plan (shown only when it does not reach life expectancy).'],
  ];
  const tiles = projs.map((proj, i) => {
    const sc = scenarios[i];
    const m = computeCardMetrics(sc, gl, proj);
    const r = scenarioGridResults(sc, gl, proj, stops ? stops[i] : null);
    const missing = r.missing.length > 0;
    // v8.38: the 90% stop age, with the average-markets age under it
    const st = stops ? stops[i] : {};
    const ageSub = missing ? '' : st.confPending ? 'working out the 90% age\u2026'
      : st.detAge == null ? '' : st.detAge === sc.retAge ? 'same at average markets' : st.detAge + ' at average markets';
    const cells = { age: { v: r.stopFound && !missing ? String(m.retYear) : r.stopAgeText, sub: ageSub, cls: missing || st.confPending ? 'muted' : (r.stopFound ? '' : 'err') } };
    if (!missing) {
      cells.fire = fireNumCell(m, gl);
      cells.nw = { v: eur(m.netWorthAtStop),
        sub: sc.hasProp ? (m.retYear < gl.propBuyYear ? 'buys in ' + gl.propBuyYear : 'incl. home ' + fmtK(m.homeEquity)) : '' };
      if (m.progressNow != null) cells.prog = { v: Math.round(m.progressNow*100) + '% <span class="tgt">of FIRE nb</span>', cls: m.progressNow >= 1 ? 'ok' : '' };
      const cut = trimCell(m.trimSpans); if (cut) cells.trim = cut;
      if (m.infeasibleYear != null) cells.under = { v: m.infeasibleYear + ' (savings exhausted)', cls: 'err' };
      if (!r.lastsOk) cells.lasts = { v: r.lasts, cls: 'err' };
    }
    // v8.39/v8.39.1 (owner): the chip is the stop age itself ("46 yo"), the overview number (the
    // Safe/Tight/Risky verdict went: at a 90% stop age it read the same on every
    // tile). Dimmed while the 90% age is being worked out.
    const chip = missing
      ? '<span class="ms-chip err">\u26a0 Missing input</span>'
      : !r.stopFound ? '<span class="ms-chip err">\u00d7 Not by 75</span>'
      : '<span class="ms-chip age'+(st.confPending?' stale':'')+'" style="--cc:var(--'+CV[i]+')" title="Stop age (90% confidence)">'+sc.retAge+' yo</span>';
    const pc = !missing ? vsPlanCell(m) : null;
    const planTag = pc ? '<span class="ms-chip plan '+pc.cls+'" title="'+tileEsc(pc.title)+'">'+pc.v+'</span>' : '';
    return { cells, chip, planTag };
  });
  const used = ROWS.filter(([k]) => tiles.some(t => t.cells[k]));
  const withSub = new Set(used.filter(([k]) => tiles.some(t => t.cells[k] && t.cells[k].sub)).map(([k]) => k));
  let html = '';
  tiles.forEach((t, i) => {
    const cv = CV[i], name = tileEsc(getScenarioName(i));
    const body = used.map(([k, label, tip]) => {
      const c = t.cells[k] || { v: '\u2014', cls: 'muted' };
      const title = c.title || tip;
      return '<div class="sc-result-row'+(withSub.has(k)?' has-sub':'')+'"'+(title?' title="'+tileEsc(title)+'"':'')+'>'
        + '<span class="k">'+label+'</span>'
        + '<span class="v'+(c.cls?' '+c.cls:'')+'">'+c.v+(withSub.has(k)?'<span class="sub">'+(c.sub||'&nbsp;')+'</span>':'')+'</span></div>';
    }).join('');
    html +=
      '<div class="sc-summary-tile'+(i===state.activeScIdx?' active':'')+'" style="border-top:2.5px solid var(--'+cv+')" onclick="setActiveScenario('+i+')">' +
        '<div class="tile-hd">' +
          '<span class="tile-name" style="color:var(--'+cv+')" title="'+name+'">'+name+'</span>' +
          '<span class="tile-chips">' + t.planTag + t.chip + '</span>' +
        '</div>' +
        '<div class="sc-result-rows">' + body + mcHeadlineHTML(i) + '</div>' +   // v8.30: MC chance last
      '</div>';
  });
  row.innerHTML = html;
}
