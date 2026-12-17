// The app's shared `state`, as the modules under test see it (audit 2026-12-17 T1).
// Node keys modules by URL: '../js/state.js' and '../js/state.js?v=8.40' are two
// different objects, and every app module imports the ?v= one. A test that sets
// `state.x` on the plain import changes nothing the code reads.
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../js/ui/cards.js', import.meta.url), 'utf8');
const v = (src.match(/["']\.\.\/state\.js\?v=([^"']+)["']/) || [])[1];
if (!v) throw new Error('appState.mjs: cannot find the ?v= of state.js in js/ui/cards.js');
export const { state } = await import('../js/state.js?v=' + v);
