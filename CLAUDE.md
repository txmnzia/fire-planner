# FIRE Planner

Browser-based FIRE (Financial Independence / Retire Early) calculator. Zero-build static
site: plain HTML + CSS + native ES modules on GitHub Pages. Only runtime dependency is
Chart.js from a CDN; only tooling is Node's built-in test runner. One real user relies on
the numbers this app produces to make retirement decisions — **a wrong number is worse
than a crash**, because a crash gets noticed.

## Commands

```sh
python3 -m http.server 8000        # run locally (ES modules don't load over file://)
node --test tests/*.test.mjs       # unit tests (Node ≥ 20, zero dependencies)
for f in js/*.js js/ui/*.js; do node --check "$f"; done   # syntax check (CI does both)
node tests/tools/set-version.mjs 8.2   # bump the version: header tag + ?v= on css, main.js and every import
```

There is no package.json, no npm install, no build step. Do not introduce one.

## Map

| Path | Role |
|---|---|
| `js/engine.js` | **Pure** financial engine: `project()`, `computeFireTarget()`, `yearOneBudget()`, annuities, mortgage, plan-vs-actual. No DOM, no imports except within `js/`. |
| `js/montecarlo.js` | **Pure** Monte Carlo: historical block bootstrap, seeded PRNG, percentile bands. Imports only `engine.js`. Runs in the background in `js/mcWorker.js` (v8.30). |
| `js/inputs.js` | Reads the form → plain `gl` (globals) / `sc` (scenario) objects. Country tax table. |
| `js/state.js` | Shared mutable state object + per-scenario feature toggles. |
| `js/recalc.js` | Orchestrator: inputs → engine → every renderer → persistence. |
| `js/sync.js` | localStorage persistence + cross-device sync via Supabase (magic-link sign-in, compares before every push and asks when two devices changed, `js/syncDecision.js`). `SYNC_FIELDS` lives here. |
| `js/db.js` | Supabase client for the shared `txmnzia-dbs` project, schema `fire_planner`. Loaded from a CDN, fails soft to local-only. |
| `supabase/migrations/` | SQL for the `fire_planner` schema (run by hand in the Supabase SQL editor). |
| `js/main.js` | Entry point; binds every inline-handler function onto `window`. |
| `js/ui/*` | Renderers: cards, charts, table, Monte Carlo on Results (`mcTab.js`), IBKR import, net-worth history. |
| `tests/` | `node:test` suites: the two pure engines, the v8 golden master (128 frozen cases since v8.24: 96 classic + 32 production-shaped; regenerate only with `node tests/tools/gen-golden.mjs` in a deliberate calculation change), the scenario grid, and markup wiring. |
| `ENGINE.md` | **The current calculation reference** (v8.39): data flow, every cash flow in `project()`, FIRE numbers, stop ages (average markets → 90% confidence), Monte Carlo and risk figures, which function feeds each tile row. Where README.md or a skill disagrees, ENGINE.md and the code win; its last section lists the stale passages still to fix. Update it in the same commit as any calculation change. |
| `AUDIT.md` | The 2026-07 financial/technical audit and its resolution. **Read it before touching financial logic** — it is the list of mistakes already made once. |
| `DECISIONS.md` | Product and modelling decisions taken with the owner, newest first, with reasons and rejected options. Add an entry whenever a decision is made; never contradict one silently. |

## Iron rules

1. **The engines stay pure.** `engine.js` and `montecarlo.js` must never touch the DOM,
   `window`, `localStorage`, or the shared `state` object. Everything arrives via `gl`,
   `sc`, and `opts`. This is what makes the numbers testable under Node — break it and
   the tests silently stop covering reality.
2. **One number, one function.** Any figure shown in more than one place (cards, tiles,
   charts, Monte Carlo, FIRE target) must come from one shared function
   (`yearOneBudget`, `computeCardMetrics`, …). Duplicated display math *has already
   drifted once* (AUDIT.md T8). Never copy a formula between renderers.
3. **Every new input goes four places**: `index.html`, `getGlobals()`/`getScenario()` in
   `js/inputs.js`, `SYNC_FIELDS` in `js/sync.js`, and the README parameter table.
   Missing `SYNC_FIELDS` means the value silently resets on reload (AUDIT.md T2).
   Load skill `adding-an-input` before doing this.
4. **Financial-logic changes require the `financial-invariants` skill loaded** and its
   checklist run before commit. Return inputs are geometric/CAGR everywhere; tax uses
   the gain fraction **at retirement**, not today's; budgets come from `yearOneBudget`.
5. **Tests before commit, always** — `node --test tests/*.test.mjs` plus a syntax check.
   A financial change without a new hand-computed test expectation is not done.
6. **Never bake secrets or tokens into served files** — not even obfuscated. This was
   done once and is documented as the S1 incident in AUDIT.md. Sync needs no token:
   it signs in with a magic link. The Supabase publishable key in `js/db.js` is public
   by design (row-level security protects the data); the secret/service_role key must
   never appear anywhere.
7. **No personal data in the repo, ever.** The repo and the Pages site are public. The
   owner's real values (DOB, income, spending, holdings, partner/child plans) live only
   in localStorage and the Supabase row. Defaults, fixtures, docs and examples use
   made-up numbers. History was rewritten once to remove baked-in data (AUDIT.md S3,
   v7.2); never reintroduce a baked default state.
8. **Docs move with code.** If behaviour changes, update README.md (calculation logic),
   ARCHITECTURE.md (module layout) and DECISIONS.md (any decision taken) in the same commit. README↔code drift caused an
   entire audit section (AUDIT.md Part 5).

## Skills — load before you act

| When the task involves… | Load |
|---|---|
| Any change to FIRE targets, budgets, tax, withdrawals, projections | `financial-invariants` |
| Editing `js/engine.js` (projection loop, DCF, plan-vs-actual) | `engine-development` |
| Editing `js/montecarlo.js` or MC metrics/tab | `monte-carlo` |
| A number on screen looks wrong / two views disagree | `debugging-numbers` |
| Adding or changing a user input / parameter | `adding-an-input` |
| localStorage, Supabase sync, seeding, state migration | `state-and-sync` |
| Tabs, cards, charts, handlers, anything in `js/ui/` or `index.html` | `ui-conventions` |
| Writing or extending tests, CI questions | `testing-and-ci` |
| Auditing the financial logic for correctness | `financial-audit` |
| Shipping: version bump, deploy, pre-release verification | `release-checklist` |

When in doubt between two skills, load both — they are short. If a task spans financial
logic at all, `financial-invariants` is mandatory, not optional.
