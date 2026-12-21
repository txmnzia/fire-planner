// Audit 2026-12-21 E1: a sync round never replaces a copy this device has not seen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncDecision as d } from '../js/syncDecision.js';

test('nothing to do, plain push, plain pull', () => {
  assert.equal(d(100, 100, 100), 'none');
  assert.equal(d(200, 100, 100), 'push');     // edited here, account untouched
  assert.equal(d(100, 100, 200), 'pull');     // edited elsewhere only
  assert.equal(d(300, 300, 200), 'pull');     // same, the other device's clock is behind
  assert.equal(d(100, 100, null), 'push');    // account never saved
});

test('E1: both sides changed since the last sync: ask, whichever is newer', () => {
  assert.equal(d(300, 100, 200), 'ask');      // the stale tab: its edit is the newest, the account moved
  assert.equal(d(200, 100, 300), 'ask');
  assert.equal(d(300, 0, 200), 'ask');        // a new device typed something before signing in
});

test('an untouched form never uploads; a state saved before v8.41 has no base: the newer wins', () => {
  assert.equal(d(0, null, null), 'none');
  assert.equal(d(0, null, 200), 'pull');
  assert.equal(d(0, 100, 200), 'pull');       // iOS dropped the saved state but kept the base
  assert.equal(d(100, null, 200), 'pull');
  assert.equal(d(200, null, 100), 'push');
});

test('wiring: one place pushes, the save timer is cleared, polling starts even after a failed first round', () => {
  const s = readFileSync(new URL('../js/sync.js', import.meta.url), 'utf8');
  assert.equal(s.match(/\.upsert\(/g).length, 1);
  assert.equal(s.match(/pushLocal\(\)/g).length, 2);             // its definition and syncRound's call
  assert.match(s, /export async function syncSave\(\) \{\s+clearTimeout\(syncTimer\); syncTimer = null;/);
  assert.match(s, /catch \{ setSyncStatus\('error'\); \}\s+startPolling\(\);/);
});
