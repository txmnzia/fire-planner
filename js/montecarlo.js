import { project, rowCost } from "./engine.js?v=8.41";

// ── MONTE CARLO ENGINE ───────────────────────────────────────────────────────
// Historical block-bootstrap simulation. Each simulated path is built by stitching
// together random blocks of *consecutive* historical years drawn from the MSCI World
// (developed markets, gross, USD) annual total returns and a global government-bond
// proxy, 1970–2024. Sampling stock & bond from the same historical year preserves
// their real co-movement. With recentering ON (default) each draw keeps history's
// deviation from its own mean but is re-anchored to the user's assumed stockRet/
// bondRet — so volatility, fat tails and crash-then-recovery sequencing stay real
// while the average return matches the plan's own assumptions. Inflation is kept
// deterministic (the user's inflation input) for v1.
//
// NOTE: these are *approximate* annual total returns compiled from public sources,
// chosen to reproduce realistic year-to-year dynamics rather than exact index levels.
// Replace the arrays below to plug in your own return history (stock & bond must
// stay aligned by year, same length).
export const MC_HIST_START_YEAR = 1970;
export const MC_HIST_STOCK = [
  -0.020, 0.184, 0.225,-0.152,-0.255, 0.336, 0.145, 0.047, 0.182, 0.127, // 1970-79
   0.257,-0.048, 0.113, 0.233, 0.047, 0.418, 0.428, 0.168, 0.239, 0.172, // 1980-89
  -0.170, 0.183,-0.052, 0.231, 0.051, 0.213, 0.135, 0.158, 0.243, 0.249, // 1990-99
  -0.132,-0.168,-0.199, 0.331, 0.147, 0.095, 0.201, 0.090,-0.407, 0.300, // 2000-09
   0.118,-0.055, 0.158, 0.267, 0.049,-0.009, 0.075, 0.224,-0.087, 0.277, // 2010-19
   0.159, 0.218,-0.181, 0.238, 0.187,                                    // 2020-24
];
export const MC_HIST_BOND = [
   0.169, 0.087, 0.052, 0.037, 0.020, 0.036, 0.156, 0.030, 0.014, 0.019, // 1970-79
   0.027, 0.063, 0.326, 0.084, 0.152, 0.221, 0.153, 0.028, 0.079, 0.145, // 1980-89
   0.090, 0.160, 0.074, 0.098,-0.029, 0.185, 0.036, 0.097, 0.087,-0.008, // 1990-99
   0.116, 0.084, 0.103, 0.041, 0.043, 0.024, 0.043, 0.070, 0.052, 0.059, // 2000-09
   0.065, 0.078, 0.042,-0.020, 0.060, 0.005, 0.026, 0.035, 0.000, 0.087, // 2010-19
   0.075,-0.015,-0.130, 0.055, 0.013,                                    // 2020-24
];

// Geometric (compound) mean of a return series — the recentering anchor, so the
// median bootstrapped path compounds at the user's assumed rate and stays
// consistent with the deterministic tabs (which compound the input directly).
export function mcGeoMean(a){ let s=0; for (const x of a) s+=Math.log(1+x); return Math.exp(s/a.length)-1; }

// Seedable PRNG (mulberry32) → runs are reproducible for identical inputs.
export function mulberry32(seed){
  return function(){
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Build one bootstrapped return path covering year-offsets 0..len as
// [{stock,bond}, …], stitching random blocks of `blockLen` consecutive
// historical years (wrapping at the end of the dataset), optionally recentered.
export function mcBuildPath(rng, len, blockLen, recenter, stockMean, bondMean, hStockMean, hBondMean){
  const N = MC_HIST_STOCK.length;
  const seq = new Array(len+1);
  let i = 0;
  while (i <= len) {
    const start = Math.floor(rng()*N);
    for (let b=0; b<blockLen && i<=len; b++, i++){
      const idx = (start+b)%N;
      let s = MC_HIST_STOCK[idx], bd = MC_HIST_BOND[idx];
      // Multiplicative shift anchored on geometric means: keeps history's
      // volatility/sequencing while the long-run compound return matches the
      // user's assumption (an additive arithmetic-mean shift would compound
      // ~σ²/2 below it — volatility drag).
      if (recenter){ s = (1+stockMean)*(1+s)/(1+hStockMean)-1; bd = (1+bondMean)*(1+bd)/(1+hBondMean)-1; }
      seq[i] = { stock:s, bond:bd };
    }
  }
  return seq;
}

// Linear-interpolated percentile from an ascending-sorted array.
export function mcPct(sorted, p){
  if (!sorted.length) return 0;
  const idx = (sorted.length-1)*p, lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo===hi ? sorted[lo] : sorted[lo] + (sorted[hi]-sorted[lo])*(idx-lo);
}

// Run the full Monte Carlo across all scenarios. The same set of bootstrapped
// return paths is reused for every scenario so differences reflect the plan, not
// sampling noise. Returns one result object per scenario.
export function runMonteCarlo(scenarios, gl, cfg){
  const paths = mcBuildPaths(gl, cfg);
  return scenarios.map(sc => mcRunScenario(sc, gl, paths, cfg));
}

// The shared return paths for one run (v8.30). Every scenario of a run must use
// the same array, so differences between scenarios reflect the plan, never noise.
// Depends only on gl (horizon, return inputs) and cfg (sims, blockLen, recenter, seed).
export function mcBuildPaths(gl, cfg){
  const N = cfg.sims, blockLen = cfg.blockLen, recenter = cfg.recenter;
  const horizon = Math.max(1, gl.lifeExp - gl.currentAge);   // year-offsets per path
  const hStockMean = mcGeoMean(MC_HIST_STOCK), hBondMean = mcGeoMean(MC_HIST_BOND);
  const rng = mulberry32(cfg.seed != null ? cfg.seed : 0x1F1E33);
  const paths = new Array(N);
  for (let p=0;p<N;p++) paths[p] = mcBuildPath(rng, horizon, blockLen, recenter, gl.stockRet, gl.bondRet, hStockMean, hBondMean);
  return paths;
}

// Run all scenarios over one set of paths, in the given order, handing each
// result to onResult(index, result) as soon as it is ready (v8.30: the Results
// tab computes the scenario on screen first). Results equal runMonteCarlo's.
export function runMonteCarloOrdered(scenarios, gl, cfg, order, onResult){
  const paths = mcBuildPaths(gl, cfg);
  for (const i of order) if (scenarios[i]) onResult(i, mcRunScenario(scenarios[i], gl, paths, cfg));
}

// One scenario over the given paths (v8.35, DECISIONS 2026-12-03; v8.36: random
// from the stop age only, the plan's own path before it): the range of
// net worth for the chart, and three risk figures built on one quantity, the
// shortfall: net € a year falls short of its budget (row.shortfall, engine), in
// today's money. A "short year" is one below SHORT_LIMIT of its budget.
//   shortRate      share of histories with at least one short year
//   shortPerYear   average shortfall in a short year, over all histories (pooled)
//   shortPerYearPct  the same as a share of those years' budgets
//   badCase        average lifetime shortfall of the worst 1 history in 10
//   budgetYear     the plan's average retirement budget per year (today's €), to
//                  express badCase in years of budget
export const SHORT_LIMIT = 0.9;
export function mcRunScenario(sc, gl, paths, cfg){
  const N = paths.length;
  const horizon = Math.max(1, gl.lifeExp - gl.currentAge);
  const nYears  = horizon + 1;
  const retIdx = Math.max(0, Math.min(horizon, sc.retAge - gl.currentAge));
  const defl = yr => Math.pow(1 + gl.inflation, yr - gl.baseYear);
  const byYear = Array.from({length:nYears}, () => new Float64Array(N));   // net worth bands
  const histories = new Array(N);
  const det = project(sc, gl);                 // the plan: guardrail reference and budget
  // v8.40 guardrail reference: the plan's withdrawal rate in its first retirement year
  const r0 = det.rows[retIdx], guardWR0 = r0 && r0.phase === 'ret' && isFinite(r0.wrNeed) ? r0.wrNeed : 0;
  for (let p=0;p<N;p++){
    // v8.36 (owner): the risk starts at the stop age, from the portfolio the plan
    // has then. Years before the stop use the plan's own returns (a null entry =
    // the deterministic glide-path return in project()); only retirement is random.
    const seq = paths[p].map((x, t) => t < retIdx ? null : x);
    const proj = project(sc, gl, { returnSeq: seq, guardWR0 });
    for (let y=0;y<nYears;y++) byYear[y][p] = proj.values[y]!=null ? proj.values[y] : 0;
    histories[p] = proj.rows;
  }
  const bands = {p10:[],p25:[],p50:[],p75:[],p90:[]};
  for (let y=0;y<nYears;y++){
    const arr = Array.from(byYear[y]).sort((a,b)=>a-b);
    bands.p10.push(mcPct(arr,0.10)); bands.p25.push(mcPct(arr,0.25));
    bands.p50.push(mcPct(arr,0.50)); bands.p75.push(mcPct(arr,0.75));
    bands.p90.push(mcPct(arr,0.90));
  }
  const risk = mcRiskStats(histories, gl);
  // the plan's own retirement budget, today's €, per year
  let bs = 0, bn = 0;
  det.rows.forEach(row => { if (row.phase === 'ret') { bs += rowCost(row) / defl(row.yr); bn++; } });
  return {
    retYear: gl.baseYear+retIdx, retIdx,
    ...risk,
    budgetYear: bn ? bs / bn : 0,
    bands,
    years: Array.from({length:nYears}, (_,y)=> gl.baseYear+y),
  };
}

// The three risk figures from each history's projection rows (pure, testable by
// hand). Every row's shortfall and budget are deflated to today's money.
export function mcRiskStats(histories, gl){
  const N = histories.length;
  const defl = yr => Math.pow(1 + gl.inflation, yr - gl.baseYear);
  const total = new Float64Array(N);
  let shortHist = 0, shortYears = 0, shortSum = 0, shortBudSum = 0;
  histories.forEach((rows, p) => {
    let tot = 0, anyShort = false;
    for (const row of rows){
      const sf = row.shortfall || 0; if (sf <= 0) continue;
      // v8.38: the full budget, before a guardrail cut (planned, accepted, so not
      // "missing"); a year is short when cut + unpaid exceed 10% of it
      const d = defl(row.yr), bud = row.budgetFull != null ? row.budgetFull : rowCost(row);
      tot += sf / d;
      if ((row.guardCut || 0) + sf > (1 - SHORT_LIMIT) * bud + 1) { anyShort = true; shortYears++; shortSum += sf / d; shortBudSum += bud / d; }
    }
    total[p] = tot; if (anyShort) shortHist++;
  });
  // worst 1 in 10: the mean of the largest ceil(N/10) lifetime shortfalls
  const sorted = Array.from(total).sort((a,b)=>b-a), k = Math.max(1, Math.ceil(N/10));
  let tail = 0; for (let i=0;i<k;i++) tail += sorted[i];
  return {
    shortRate: N ? shortHist / N : 0,
    shortPerYear: shortYears ? shortSum / shortYears : 0,
    shortPerYearPct: shortBudSum > 0 ? shortSum / shortBudSum : 0,
    badCase: tail / k,
  };
}

// v8.38 (owner): the stop age at a confidence level. The earliest age from
// `fromAge` (the plan's average-markets age) up to `maxAge` at which at most
// (1 − confidence) of the histories have a year below 90% of budget, found by
// bisection (risk falls as the stop age rises). Every candidate runs the full
// set of paths, so the result shown is exactly the run that passed.
export const CONFIDENCE = 0.9;
export function mcFindStopAge(sc, gl, paths, cfg, fromAge, maxAge){
  const ok = r => r.shortRate <= 1 - (cfg.confidence || CONFIDENCE) + 1e-9;
  const runAt = a => mcRunScenario({ ...sc, retAge: a }, gl, paths, cfg);
  const lo0 = Math.min(fromAge, maxAge);
  let r = runAt(lo0);
  if (ok(r)) return { age: lo0, found: true, result: r };
  let rHi = runAt(maxAge);
  if (!ok(rHi)) return { age: maxAge, found: false, result: rHi };
  let lo = lo0, hi = maxAge;                    // ok(hi), !ok(lo)
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1, rm = runAt(mid);
    if (ok(rm)) { hi = mid; rHi = rm; } else lo = mid;
  }
  return { age: hi, found: true, result: rHi };
}
// Worker job: each scenario in `order`, its confidence stop age and the run at it.
// `fromAges[i]` = the plan's average-markets stop age, null = do not search.
export function runConfidenceOrdered(scenarios, gl, cfg, order, fromAges, maxAge, onResult){
  const paths = mcBuildPaths(gl, cfg);
  for (const i of order) {
    if (!scenarios[i]) continue;
    const from = fromAges[i];
    const res = from == null
      ? { age: scenarios[i].retAge, found: false, result: mcRunScenario(scenarios[i], gl, paths, cfg) }
      : mcFindStopAge(scenarios[i], gl, paths, cfg, from, maxAge);
    onResult(i, res);
  }
}
