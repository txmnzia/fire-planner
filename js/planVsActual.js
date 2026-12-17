// Plan vs actual against a FROZEN plan (v8.20, pure).
// Every saved version keeps, per scenario, the net-worth path its projection
// expected (start-of-year values, rounded to €100). One version is "the plan":
// the one you picked, else the latest year-end close, else the latest version.
// Comparing today's net worth with that frozen path means a later change of
// assumptions never moves the plan you are measured against.
//
// Time: the engine counts its first year from "today", so the path's point k is
// the expected net worth k years after the save (t0 + k, t0 = the save moment as a
// fractional year). The chart labels the same points with calendar years y0 + k.

export const PATH_ROUND = 100;

// Fractional year of a date: 2026-01-01 → 2026.0, 2026-07-02 → ≈ 2026.5.
export function fracYear(date) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getUTCFullYear(), start = Date.UTC(y, 0, 1), end = Date.UTC(y + 1, 0, 1);
  return y + (d.getTime() - start) / (end - start);
}

// How far into the plan year a date is, 0 (1 January or earlier) to 1 (v8.40,
// audit 2026-12-17 F1): the part of the first projected year already behind you.
export function yearElapsedOf(baseYear, date) {
  const d = date instanceof Date ? date : new Date(date);
  if (!(d.getTime() === d.getTime())) return 0;            // invalid date: 1 January
  return Math.max(0, Math.min(1, fracYear(d) - baseYear));
}

// What a version keeps per scenario: { t0, y0, v: [rounded values], cal }.
// v8.40 (cal: 1): point 0 is the portfolio's date inside y0 (t0 = y0 + the part of
// the year elapsed) and point k ≥ 1 is 1 January of y0 + k, as the projection now
// counts them. Paths saved before v8.40 (no cal) put point k at t0 + k.
export function pathOf(proj, savedAt) {
  if (!proj || !Array.isArray(proj.values) || !proj.values.length) return null;
  const y0 = proj.years[0], cal = proj.yearElapsed != null;
  const t0 = cal ? y0 + proj.yearElapsed : fracYear(savedAt);
  return { t0: +t0.toFixed(4), y0, ...(cal ? { cal: 1 } : {}),
           v: proj.values.map(x => Math.round((x || 0) / PATH_ROUND) * PATH_ROUND) };
}

// The date (fractional year) of point k of a path.
export function posOf(path, k) {
  return path.cal ? (k === 0 ? path.t0 : path.y0 + k) : path.t0 + k;
}

// The plan version: picked id (if it still exists and has paths), else the latest
// year-end close with paths, else the latest version with paths; null if none.
export function pickPlan(versions, planId) {
  const withPath = (versions || []).filter(v => Array.isArray(v.results) && v.results.some(r => r && r.path));
  if (!withPath.length) return null;
  const picked = planId && withPath.find(v => v.id === planId);
  if (picked) return picked;
  const ye = withPath.filter(v => v.kind === 'yearend');
  return ye.length ? ye[ye.length - 1] : withPath[withPath.length - 1];
}

// Net worth the plan expected at fractional year t (linear between its points);
// null outside the path.
export function expectedAt(path, t) {
  if (!path || !path.v.length) return null;
  const v = path.v, last = v.length - 1;
  if (t < posOf(path, 0) || t > posOf(path, last)) return null;
  for (let k = 0; k < last; k++) {
    const a = posOf(path, k), b = posOf(path, k + 1);
    if (t <= b) return b > a ? v[k] + (t - a)/(b - a)*(v[k + 1] - v[k]) : v[k + 1];
  }
  return v[last];
}

// Today against the plan: the € gap (now − expected now) and the years ahead
// (+) or behind (−): when the plan expected to reach today's net worth, minus
// now, to the nearest year. open = the plan never reaches it within its horizon
// (ahead by at least that much). Below the plan's starting point, the first
// year's slope is extended backwards.
export function vsFrozenPlan(path, nowNW, tNow) {
  const exp = expectedAt(path, tNow);
  if (exp == null) return null;
  const v = path.v;
  let tStar = null, open = false;
  if (nowNW <= v[0]) {
    // below where the plan started: extend its first year's slope backwards
    // (per year of time, so a short first segment is not read as a steep one)
    const span = v.length > 1 ? posOf(path, 1) - posOf(path, 0) : 0;
    const slope = span > 0 ? (v[1] - v[0]) / span : 0;
    tStar = slope > 0 ? path.t0 + (nowNW - v[0]) / slope : path.t0;
  } else {
    for (let k = 0; k + 1 < v.length; k++) {
      if (v[k + 1] >= nowNW && v[k] < nowNW) { const a = posOf(path, k), b = posOf(path, k + 1); tStar = a + (b - a)*(nowNW - v[k]) / (v[k + 1] - v[k]); break; }
    }
    if (tStar == null) { tStar = posOf(path, v.length - 1); open = true; }
  }
  const years = Math.round(tStar - tNow);
  // yearsExact (v8.39.2): the same lead or lag unrounded, for the tile (owner: in years, not €)
  return { gap: Math.round(nowNW - exp), expected: Math.round(exp), years: years === 0 ? 0 : years, yearsExact: tStar - tNow, open };
}
