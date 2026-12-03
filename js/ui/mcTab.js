import { el, fmtK } from "../util.js?v=8.38";
import { state } from "../state.js?v=8.38";
import { getScenarioName } from "../inputs.js?v=8.38";
import { runConfidenceOrdered } from "../montecarlo.js?v=8.38";
import { COLORS, buildChart } from "./charts.js?v=8.38";

// Monte Carlo on the Results tab (v8.30, issue #21). No Run button: every
// recalc() marks the results stale and schedules a run in a module worker
// (js/mcWorker.js); the newest inputs always win and the scenario on screen is
// computed first. Results are module-private, keyed by the generation of inputs
// they were computed for, so stale output is always shown dimmed (AUDIT.md T5).
let gen = 0;                        // generation of the inputs on screen (bumped by markMcStale)
let results = [null,null,null,null,null];   // per scenario: { gen, r } or null
let mcGl = null;                    // gl of the newest finished result (labels: lifeExp, wdMode)
let missing = [false,false,false,false,false];   // blocking inputs: no MC for that scenario
let timer = null, worker = null, useWorker = true, runGen = -1, lastCfg = null;
const DEBOUNCE_MS = 600;

const fresh = i => !!results[i] && results[i].gen === gen;

// Read once per run; recentering is always on (DECISIONS 2026-11-26): the range
// must stay centred on the user's own return assumptions.
function mcConfig(){
  return { sims: parseInt(el('mcSims')?.value)||1000, blockLen: parseInt(el('mcBlock')?.value)||5, recenter: true };
}

// ── STALENESS + SCHEDULING ─────────────────────────────────────────────────
// Called by recalc() BEFORE the charts are built: the inputs changed, so every
// result on screen belongs to the previous inputs. Never remove this call.
export function markMcStale(){
  gen++;
  missing = (state.lastDetStops||[]).map(s => !!(s && s.missing));
  paintMc();
}

// Called at the end of recalc(): debounce, then run for the inputs on screen.
// v8.38: the run also finds each scenario's stop age at the confidence level
// (mcFindStopAge); `onRender` re-renders the Results with those ages (recalc.js
// renderResults) when each scenario's answer lands; `maxAge` = the last stop age tried.
let onRender = null, maxAgeRun = 75;
export function scheduleMcRun(render, maxAge){
  onRender = render || null; if (maxAge != null) maxAgeRun = maxAge;
  clearTimeout(timer);
  timer = setTimeout(startRun, DEBOUNCE_MS);
}

// The confidence stop age of scenario i for the inputs on screen, or null while
// it is being worked out (then the plan's average-markets age is shown).
export function confFor(i){
  const x = results[i];
  return x && x.gen === gen && x.age != null ? { age: x.age, found: x.found } : null;
}

function startRun(){
  timer = null;
  const gl = state.lastGl, det = state.lastDetStops;
  if (!gl || !det) return;
  // search from the plan's average-markets age (never earlier: below it the plan
  // runs out even at average returns); no search for a missing input or no age
  const scenarios = det.map(x => x.sc);
  const fromAges = det.map(x => (x.missing || !x.found) ? null : x.age);
  const myGen = gen, cfg = mcConfig(), maxAge = maxAgeRun;
  const active = state.activeScIdx;
  const order = [active, ...[0,1,2,3,4].filter(i => i !== active)]
    .filter(i => scenarios[i] && !missing[i]);
  const accept = (i, res) => {
    if (myGen !== gen) return false;                    // newer inputs arrived meanwhile
    const r = res.result;
    decorate(r, i, 0);
    results[i] = { gen: myGen, r, age: res.age, found: res.found }; mcGl = gl; lastCfg = cfg;
    if (onRender) onRender(); else paintMc(i);
    paintStatus();
    return true;
  };
  runGen = myGen;
  if (useWorker && typeof Worker !== 'undefined') {
    try {
      if (worker) worker.terminate();                   // latest wins: drop the older run
      worker = new Worker(new URL("../mcWorker.js?v=8.38", import.meta.url), { type: 'module' });
      worker.onmessage = e => {
        const m = e.data; if (m.gen !== gen) return;
        if (m.error) { console.error('Monte Carlo worker:', m.error); fallback(); return; }
        if (m.done) { runGen = -1; paintStatus(); return; }
        accept(m.i, m.res);
      };
      worker.onerror = e => { if (e && e.preventDefault) e.preventDefault(); fallback(); };
      worker.postMessage({ gen: myGen, scenarios, gl, cfg, order, fromAges, maxAge });
      paintStatus();
      return;
    } catch (e) { console.warn('Monte Carlo: no worker, running on the page', e); useWorker = false; }
  }
  runOnPage(myGen, scenarios, gl, cfg, order, fromAges, maxAge, accept);

  // A worker that fails (old browser without module workers, data it cannot
  // copy) switches this session to the on-page run.
  function fallback(){
    useWorker = false;
    if (worker) { worker.terminate(); worker = null; }
    if (myGen === gen) runOnPage(myGen, scenarios, gl, cfg, order, fromAges, maxAge, accept);
  }
}

// Fallback: on the page, one scenario per task so the page stays responsive
// between scenarios. Same function, same paths (same seed), same results.
function runOnPage(myGen, scenarios, gl, cfg, order, fromAges, maxAge, accept){
  paintStatus();
  let k = 0;
  const step = () => {
    if (myGen !== gen || k >= order.length) { if (myGen === gen) { runGen = -1; paintStatus(); } return; }
    const i = order[k++];
    try {
      runConfidenceOrdered(scenarios, gl, cfg, [i], fromAges, maxAge, (j, res) => accept(j, res));
    } catch (e) { console.error(e); const st = el('mcStatus'); if (st) st.textContent = 'Error: ' + e.message; return; }
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
}

function decorate(r, i, fireTarget){
  r.name=getScenarioName(i); r.color=COLORS[i];
  // Reference FIRE target from the deterministic projection, the number the
  // rest of Results shows (priced at the tracked gain fraction at retirement).
  r.fireTarget=fireTarget;
}

// ── WHAT THE OTHER RENDERERS ASK FOR ───────────────────────────────────────
// Bands for the Portfolio Projection chart (charts.js buildChart): the MC range
// of YOUR net worth path, start-of-year, same series as proj.values.
export function mcBandsFor(i){
  const x = results[i]; if (!x || missing[i]) return null;
  const b = x.r.bands;
  return { years: x.r.years, p10: b.p10, p25: b.p25, p75: b.p75, p90: b.p90, stale: x.gen !== gen };
}

// The risk rows on each Results tile (v8.35, DECISIONS 2026-12-03): three figures
// on one quantity, the shortfall (net € a year falls short of its budget, today's €).
//   1. share of histories with a year below 90% of budget
//   2. the average gap in such a year (€/yr and % of budget)
//   3. the bad case: average lifetime shortfall of the worst 1 history in 10, also in
//      years of the plan's budget (coloured: under 0.5 y fine, under 2 y amber)
const RISK_ROWS = [
  ['shortRate', 'Falls below 90%', 'Share of the simulated market histories with at least one year where your income is below 90% of that year\u2019s budget.'],
  ['perYear', 'Gap in such a year', 'Average money missing in a year below 90% of budget, over all histories, in today\u2019s \u20ac, and as a share of that year\u2019s budget.'],
  ['badCase', 'Bad case (1 in 10)', 'Total money missing over the whole retirement, averaged over the worst 1 history in 10, in today\u2019s \u20ac; in brackets, how many years of your budget that is. Counts how deep and how many years.'],
];
// One rule for the bad-case colour and the tile chip (v8.37, owner): the bad case
// in years of budget. Under 0.5 y Safe, under 2 y Tight, else Risky.
export function riskLevel(years){
  return years < 0.5 ? { cls: 'ok', label: 'Safe' } : years < 2 ? { cls: 'mid', label: 'Tight' } : { cls: 'err', label: 'Risky' };
}
// The tile chip: the risk verdict at this stop age, painted when the scenario's
// Monte Carlo result arrives (… while pending, dimmed while stale).
function chipInner(i){
  const rc = riskCells(i);
  if (!rc.cells) return { cls: '', text: rc.pending ? '\u2026' : '\u2014', stale: rc.stale };
  const r = results[i].r, lv = riskLevel(r.budgetYear > 0 ? r.badCase / r.budgetYear : 0);
  return { cls: lv.cls, text: lv.label, stale: rc.stale };
}
export function mcChipHTML(i){
  const c = chipInner(i);
  return '<span class="ms-chip '+c.cls+(c.stale?' stale':'')+'" id="tileChip'+i+'" title="Risk if you stop at this age: the bad case (worst 1 history in 10) is under half a year of budget (Safe), under 2 years (Tight) or more (Risky).">'+c.text+'</span>';
}
function riskCells(i){
  if (missing[i]) return { cells: null, stale: false };
  const x = results[i], gl = state.lastGl;
  if (!x || (mcGl && gl && mcGl.wdMode !== gl.wdMode)) return { cells: null, stale: true, pending: true };
  const r = x.r, years = r.budgetYear > 0 ? r.badCase / r.budgetYear : 0;
  const cls = riskLevel(years).cls;
  return { stale: x.gen !== gen, cells: {
    shortRate: { v: Math.round(r.shortRate*100) + '% <span class="tgt">of histories</span>' },
    perYear: { v: r.shortPerYear > 0 ? fmtK(r.shortPerYear) + '/yr <span class="tgt">' + Math.round(r.shortPerYearPct*100) + '%</span>' : '\u2014' },
    badCase: { v: (r.badCase < 500 ? '\u20ac0' : fmtK(r.badCase)) + ' <span class="tgt">' + years.toFixed(1) + ' y</span>', cls },
  } };
}
function riskInner(i){
  const rc = riskCells(i);
  return RISK_ROWS.map(([k, label, tip]) => {
    const c = rc.cells ? rc.cells[k] : { v: rc.pending ? '\u2026' : '\u2014' };
    return '<div class="sc-result-row" title="'+tip+'"><span class="k">'+label+'</span><span class="v'+(c.cls?' mc-'+c.cls:'')+'">'+c.v+'</span></div>';
  }).join('');
}
export function mcHeadlineHTML(i){
  const rc = riskCells(i);
  return '<div class="mc-risk-rows'+(rc.stale?' stale':'')+'" id="tileMc'+i+'">'+riskInner(i)+'</div>';
}

// ── PAINTING ───────────────────────────────────────────────────────────────
// Everything MC-derived on screen, from the cached results. `arrived` is the
// scenario whose result just landed (undefined: a staleness change).
function paintMc(arrived){
  for (let i = 0; i < 5; i++) {
    const t = el('tileMc'+i);
    if (t) { t.innerHTML = riskInner(i); t.classList.toggle('stale', riskCells(i).stale); }
    const ch = el('tileChip'+i);
    if (ch) { const c = chipInner(i); ch.textContent = c.text; ch.className = 'ms-chip '+c.cls+(c.stale?' stale':''); }
  }
  paintStatus();
  const a = state.activeScIdx;
  if (arrived === a && state.lastProjs && state.lastGl) buildChart(state.lastProjs, state.lastGl, mcBandsFor(a));
}

function paintStatus(){
  const st = el('mcStatus'); if (!st) return;
  const todo = [0,1,2,3,4].filter(i => state.lastDetStops && state.lastDetStops[i] && !missing[i]);
  const allFresh = todo.length > 0 && todo.every(fresh);
  const cfg = lastCfg || mcConfig();
  st.textContent = allFresh ? cfg.sims.toLocaleString('en-US') + ' market histories \u00b7 up to date'
                 : (todo.length ? 'Working out the 90% stop ages\u2026' : '');
  st.classList.toggle('busy', !allFresh);
}
