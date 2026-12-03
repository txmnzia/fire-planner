// Monte Carlo in the background (v8.30, issue #21). A module worker so the page
// never freezes while thousands of paths run (≈2 s per scenario and age on a
// laptop, more on a phone). It only relays: all the maths is montecarlo.js →
// engine.js, the same pure code the tests cover. One message in = one run; the
// page terminates this worker when newer inputs arrive (latest wins).
// v8.38: each scenario's stop age at the confidence level, and the run at it.
import { runConfidenceOrdered } from "./montecarlo.js?v=8.39.1";

self.onmessage = (e) => {
  const { gen, scenarios, gl, cfg, order, fromAges, maxAge } = e.data;
  try {
    runConfidenceOrdered(scenarios, gl, cfg, order, fromAges, maxAge, (i, res) => self.postMessage({ gen, i, res }));
    self.postMessage({ gen, done: true });
  } catch (err) {
    self.postMessage({ gen, error: String(err && err.message || err) });
  }
};
