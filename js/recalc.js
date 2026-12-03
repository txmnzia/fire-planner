import { el, eur, numVal } from "./util.js?v=8.39.3";
import { state } from "./state.js?v=8.39.3";
import { getGlobals, getScenario } from "./inputs.js?v=8.39.3";
import { renderSummaryTiles, withStopAges, withConfidenceAges, STOP_AGE_MAX } from "./ui/cards.js?v=8.39.3";
import { buildChart, buildFlowChart } from "./ui/charts.js?v=8.39.3";
import { renderTable } from "./ui/table.js?v=8.39.3";
import { renderExplanation } from "./ui/explanation.js?v=8.39.3";
import { updateLabels } from "./ui/controls.js?v=8.39.3";
import { markMcStale, scheduleMcRun, mcBandsFor } from "./ui/mcTab.js?v=8.39.3";
import { scheduleSave } from "./sync.js?v=8.39.3";
import { renderIssues } from "./ui/issues.js?v=8.39.3";
import { renderPlans } from "./ui/plans.js?v=8.39.3";
import { renderSpendReadout } from "./ui/spending.js?v=8.39.3";
import { renderAssumptions } from "./ui/situation.js?v=8.39.3";
import { renderCheckin } from "./ui/ibkr.js?v=8.39.3";
import { renderResNotes, renderPropReadout } from "./ui/housing.js?v=8.39.3";
import { renderUpdatePanel } from "./ui/versions.js?v=8.39.3";
import { renderTiles } from "./ui/tiles.js?v=8.39.3";
import { renderDefaults } from "./ui/defaults.js?v=8.39.3";

// ── RECALC ──────────────────────────────────────────────────────────────────
export function recalc() {
  const gl=getGlobals();
  const port=state.ibkrTotal+gl.cash;
  el("totalPortfolio").textContent=eur(port);
  el("totalPill").textContent=eur(port);
  el("calcTime").textContent=new Date().toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
  renderSpendReadout(gl);
  renderDefaults(gl);   // v8.28.1: empty fields show the value they use
  renderAssumptions();
  renderCheckin();
  renderResNotes();
  renderPropReadout(gl);
  // Each scenario's plan stop age at average markets (v8.1); the Results then use
  // the stop age at the confidence level (v8.38) as soon as Monte Carlo has it.
  const det=withStopAges([1,2,3,4,5].map(s=>getScenario(s,gl)),gl);
  renderIssues(det.map(x=>x.sc),gl);
  renderPlans(gl);
  state.lastGl=gl; state.lastDetStops=det;
  // Monte Carlo results on screen were computed for the previous inputs: flag
  // them stale BEFORE the chart and tiles draw them (AUDIT.md T5).
  markMcStale();
  renderTiles(gl);
  renderResults();
  // v8.30/v8.38: risk + confidence stop ages in the background (debounced, latest wins)
  scheduleMcRun(renderResults, Math.min(STOP_AGE_MAX, gl.lifeExp-1));
  scheduleSave();
}

// Everything that depends on the stop ages: re-run when each scenario's confidence
// stop age arrives from Monte Carlo (no new run, no save: inputs did not change).
export function renderResults() {
  const gl=state.lastGl; if (!gl || !state.lastDetStops) return;
  const stops=withConfidenceAges(state.lastDetStops,gl);
  const scenarios=stops.map(x=>x.sc), projs=stops.map(x=>x.proj);
  state.lastProjs=projs; state.lastScenarios=scenarios; state.lastStops=stops;
  renderUpdatePanel(gl);
  buildChart(projs,gl,mcBandsFor(state.activeScIdx)); buildFlowChart(projs,gl); renderTable(projs,gl);
  updateLabels();
  renderSummaryTiles(projs,gl,scenarios,stops);
  renderExplanation(projs,gl,scenarios);
}
