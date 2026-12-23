import { el } from "./util.js?v=8.42";
import { normalisePayChanges, migrateFromFields } from "./payChanges.js?v=8.42";
import { state, features } from "./state.js?v=8.42";
import { LEGACY_RATE_TO_CODE } from "./inputs.js?v=8.42";
import { recalc } from "./recalc.js?v=8.42";
import { renderHoldings, renderCheckin } from "./ui/ibkr.js?v=8.42";
import { renderNwHistory } from "./ui/nwHistory.js?v=8.42";
import { refreshSituationControls } from "./ui/situation.js?v=8.42";
import { updateAge, onWdMode, updateToggleUI } from "./ui/controls.js?v=8.42";
import { db } from "./db.js?v=8.42";
import { syncDecision } from "./syncDecision.js?v=8.42";
import { migrateSpending } from "./spendMigration.js?v=8.42";
import { normaliseRentMoves, normaliseResidence } from "./countries.js?v=8.42";
import { normalisePensionsMore } from "./pensions.js?v=8.42";

// ── STATE + SYNC ────────────────────────────────────────────────────────────
const SYNC_FIELDS = [
  'cash','cashReturn',
  'dob','lifeExp','baseYear',
  'baseIncome','swr','guardCut',
  'stockRet','bondRet','inflation','bondAllocNow','bondAllocRet',
  'retCountry',
  'taxNow','pensionAmt','pensionAge','pension2Amt','pension2Age','pensionUpdated',
  'partnerInc','partnerKeeps','partnerRetAge','partnerPension','partnerPensionCountry','partnerPensionAge','healthAfterStop','grossNow','taxHousehold',
  'propBuyYear','propPrice','propDownPct','propTxCostPct','propMortgageRate','propMortgageTerm','propRentSaved','propFixedYears','propRateAfter','propCharges','propHerShare',
  'childBirthYear','partnerLeaveMonths','partnerLeaveIncome','childCostYearly','childBenefit','childCostUntilAge','childMaternityMonths','childMaternityIncome',
  'sc1name','sc2name','sc3name','sc4name','sc5name',
  's1_ret','s2_ret','s3_ret','s4_ret','s5_ret',
  's1_inc','s2_inc','s3_inc','s4_inc','s5_inc',
  's1_chgYear','s2_chgYear','s3_chgYear','s4_chgYear','s5_chgYear',
  's1_chgInc','s2_chgInc','s3_chgInc','s4_chgInc','s5_chgInc',
  'mcSims','mcBlock',
  'gainFrac','partnerBirthYear',
  // v8.8 spending: four account numbers + one retirement change (js/spendMigration.js)
  'samPersonalNow','samPaysIn','partnerPaysIn','yearlyItems','retSpendChange','spendUpdated',
];

// Fields retired in v8.8 (one partner model). They are no longer read, but
// carried through every save unchanged so nothing is lost and an older app
// version can still read its own fields (payload changes stay additive).
const RETIRED_FIELDS = ['spendNow','spendRet','partnerSpendMult','partnerModel','sharedNow','sharedRet',
  'samPersonalRet','soloShared','partnerPersonal','partnerPortfolio','partnerGainFrac','shareMin','shareMax'];
let retiredFields = {};

// ── Per-account sync (Supabase, shared txmnzia-dbs project) ─────────────────
// Sign-in is a magic link; the session lives in supabase-js's own storage. No
// token is ever pasted or stored by this app. The old Gist token keys are
// removed on load so a leftover PAT doesn't linger in the browser.
for (const k of ['fire_github_token', 'fire_github_login', 'fire_gist_id']) {
  try { localStorage.removeItem(k); } catch {}
}
let sb          = null;   // Supabase client, once loaded
let userId      = '';
let userEmail   = '';
let syncTimer   = null;
let isSyncLoad  = false;
let lastSynced  = null;
let localTs     = 0;
let baseTs      = null;   // ts of the account's copy this device last pulled or pushed (syncDecision.js)
let triedTs     = null;   // ts of the last push sent, whether or not its answer arrived
let pollTimer   = null;

export function collectState() {
  const fields = { ...retiredFields };
  SYNC_FIELDS.forEach(id => { const e = el(id); if (e) fields[id] = e.value; });
  const wdEl = document.querySelector('input[name="wdMode"]:checked');
  const feat = {};
  for (let s = 1; s <= 5; s++) feat[s] = { ...features[s] };
  return { v: 1, fields, wdMode: wdEl ? wdEl.value : 'fixed', features: feat,
    nwHistory: state.nwHistory,
    windfalls: state.windfalls,
    payChanges: state.payChanges,
    rentMoves: state.rentMoves,
    pensionsMore: state.pensionsMore,
    planId: state.planId,
    home: state.home,
    residence: state.residence,
    versions: state.versions,
    review: state.review,
    // v8.30: recentering is always on; still written so an older build restores it on.
    mc: { recenter: true },
    ibkr: { total: state.ibkrTotal, holdings: state.ibkrHoldings, asOf: state.ibkrAsOf, source: state.ibkrSource, imports: state.ibkrImports } };
}

// Applying a payload is never an edit: everything below, including the
// recalcs that updateAge()/onWdMode() trigger, runs with isSyncLoad set so
// scheduleSave() can't re-stamp ts. Otherwise every load would look like the
// newest edit and last-write-wins would push stale state over newer devices.
export function applyState(data) {
  if (!data || data.v !== 1) return;
  isSyncLoad = true;
  try { applyStateInner(data); } finally { isSyncLoad = false; }
  localTs = data.ts || 0;
}

function applyStateInner(data) {
  // v8.8: older payloads are mapped onto the four account numbers once.
  const mig = migrateSpending(data.fields || {});
  const fields = { ...(data.fields || {}) };
  retiredFields = {};
  for (const k of RETIRED_FIELDS) if (k in fields) retiredFields[k] = fields[k];
  if (mig) for (const [k, v] of Object.entries(mig)) fields[k] = String(v);
  Object.entries(fields).forEach(([id, val]) => {
    const e = el(id); if (!e) return;
    // migrate legacy numeric country values (rates were ambiguous across countries)
    if (id === 'retCountry' && LEGACY_RATE_TO_CODE[val]) val = LEGACY_RATE_TO_CODE[val];
    e.value = val;
  });
  const radio = document.querySelector(`input[name="wdMode"][value="${data.wdMode}"]`);
  if (radio) radio.checked = true;
  // data.mc.recenter is ignored since v8.30: the range is always centred on your returns.
  for (let s = 1; s <= 5; s++) { if (data.features?.[s]) features[s] = { ...data.features[s] }; }
  if (data.ibkr) {
    state.ibkrTotal = data.ibkr.total || 0; state.ibkrHoldings = data.ibkr.holdings || [];
    // v8.10 check-in fields; older payloads have none (the next import starts the log)
    state.ibkrAsOf = data.ibkr.asOf || null; state.ibkrSource = data.ibkr.source || null;
    state.ibkrImports = Array.isArray(data.ibkr.imports) ? data.ibkr.imports.slice(-24) : [];
    state.ibkrWarnings = [];
    renderHoldings(); renderCheckin();
  }
  state.nwHistory = Array.isArray(data.nwHistory) ? data.nwHistory.map(r=>({
    year:+r.year||0, val:+r.val||0,
    income:(r.income==null||r.income==='')?null:+r.income,
    spend:(r.spend==null||r.spend==='')?null:+r.spend,
    // v8.17: snapshots from an IBKR import keep their date and what changed
    ...(r.source ? { source: r.source, date: r.date || null, change: r.change ?? null, added: r.added ?? null } : {})
  })) : [];
  // Windfalls: dynamic array on newer payloads; migrate legacy wf{i}_yr/wf{i}_amt fields otherwise.
  if (Array.isArray(data.windfalls)) {
    state.windfalls = data.windfalls.map(w=>({
      // v8.18: a name of your choice, shown in the Scenarios grid
      name:typeof w.name==='string'?w.name.slice(0,40):'',
      yr:(w.yr==null||w.yr==='')?null:parseInt(w.yr),
      amt:(w.amt==null||w.amt==='')?null:+w.amt,
      // v8.4: scenarios (1-5) the windfall is switched off for; absent = on everywhere
      off:Array.isArray(w.off)?w.off.map(Number).filter(n=>n>=1&&n<=5):[]
    }));
  } else {
    const wfs = [];
    for (let i = 0; i < 3; i++) {
      const yr = data.fields?.['wf'+i+'_yr'], amt = data.fields?.['wf'+i+'_amt'];
      if (yr == null || yr === '') continue;
      const y = parseInt(yr), a = parseFloat(amt);
      if (!isNaN(y)) wfs.push({ yr: y, amt: isNaN(a) ? null : a });
    }
    state.windfalls = wfs;
  }
  // v8.6: pay changes are plans. A payload without them predates v8.6: build
  // them once from the old per-scenario fields (which stay saved, unused).
  state.payChanges = Array.isArray(data.payChanges)
    ? normalisePayChanges(data.payChanges)
    : migrateFromFields(data.fields, data.fields?.baseYear);
  // v8.14: versions ride in the saved row; a payload without them predates the
  // redesign: keep a "Before Life update" version and open the review list once.
  state.versions = Array.isArray(data.versions) ? data.versions : [];
  state.review = data.review && typeof data.review === 'object' ? data.review : null;
  state.pendingFirstVersion = !Array.isArray(data.versions) && !!data.fields && Object.keys(data.fields).length > 0;
  state.rentMoves = normaliseRentMoves(data.rentMoves);
  state.pensionsMore = normalisePensionsMore(data.pensionsMore);   // v8.19
  state.planId = typeof data.planId === 'string' ? data.planId : null;   // v8.20
  state.home = data.home && typeof data.home === 'object' ? { since: +data.home.since || null, rentBefore: +data.home.rentBefore || 0, propBefore: Array.isArray(data.home.propBefore) ? data.home.propBefore.map(Number).filter(n => n >= 1 && n <= 5) : [] } : null;   // v8.22
  state.residence = normaliseResidence(data.residence);
  renderNwHistory();
  refreshSituationControls();
  for (let s = 1; s <= 5; s++) updateAge(s);
  onWdMode(); updateToggleUI();
  recalc();
}

// Run UI initialisation that recalcs without counting it as a user edit
// (page load in main.js). Same reason as applyState above.
export function withoutSave(fn) {
  isSyncLoad = true;
  try { fn(); } finally { isSyncLoad = false; }
}

function setBase(ts) {
  baseTs = ts;
  try { localStorage.setItem('fire_synced_ts', String(ts)); } catch {}
}

// Send this device's state (only called by syncRound, after it has compared).
async function pushLocal() {
  const data = collectState();
  data.ts = localTs || (localTs = Date.now());
  triedTs = data.ts;
  const { error } = await sb.from('state')
    .upsert({ user_id: userId, data, ts: data.ts, updated_at: new Date().toISOString() });
  if (error) throw error;
  setBase(data.ts);
}

// Apply a pulled payload and mirror it to localStorage, so a device that only
// ever pulls still has the data offline or after a reload.
function applyRemote(remote) {
  if (!remote.data || remote.data.v !== 1) throw new Error('unknown saved version');
  clearTimeout(syncTimer); syncTimer = null;
  applyState(remote.data);
  localTs = remote.ts;
  try { localStorage.setItem('fire_state', JSON.stringify(remote.data)); } catch {}
  setBase(remote.ts);
}

async function fetchRemote() {
  const { data, error } = await sb.from('state').select('data,ts').maybeSingle();
  if (error) throw error;
  return data;   // null when this account has never saved
}

function askWhichCopy(remoteTs) {
  // a hidden tab cannot show the question: stop here, the next visible poll asks
  if (document.visibilityState !== 'visible') throw new Error('conflict');
  const when = new Date(remoteTs).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return confirm('Another device saved changes on ' + when + ' that this page had not loaded, and you changed something here too.\n\n' +
    'OK: load the other version. Your changes here since the last sync are lost.\n' +
    'Cancel: keep what is on this screen. The other device\u2019s changes are lost.') ? 'pull' : 'push';
}

// One sync round, the only place that pushes or pulls (audit 2026-12-21 E1): read
// the account's copy, compare (syncDecision), then act. Rounds run one after the
// other, so a poll never compares against a copy that a save is just replacing.
// Returns what it did: 'none' | 'push' | 'pull'.
let rounds = Promise.resolve();
function syncRound() { return (rounds = rounds.then(round, round)); }
async function round() {
  if (!sb || !userId) return 'none';
  const remote = await fetchRemote();
  // from here to the pull nothing awaits, so an edit cannot slip in between
  const remoteTs = remote ? remote.ts : null;
  // our own earlier push that reached the server although its answer got lost
  if (remoteTs != null && remoteTs === triedTs) setBase(remoteTs);
  let what = syncDecision(localTs, baseTs, remoteTs);
  if (what === 'ask') what = askWhichCopy(remoteTs);
  if (what === 'pull') applyRemote(remote);
  else if (what === 'push') await pushLocal();
  else if (remoteTs != null) setBase(remoteTs);
  if (what !== 'none') lastSynced = new Date();
  return what;
}

export async function syncSave() {
  clearTimeout(syncTimer); syncTimer = null;   // no save pending any more: polling may resume
  if (!sb || !userId) return;
  setSyncStatus('syncing');
  try { await syncRound(); setSyncStatus('ok'); } catch { setSyncStatus('error'); }
}

// First round after sign-in or page load. Returns true when it pulled.
export async function syncLoad() { return (await syncRound()) === 'pull'; }

export function scheduleSave() {
  if (isSyncLoad) return;
  // first edit on a device that never compared: what it had until now is its base
  if (baseTs == null) baseTs = localTs;
  localTs = Date.now();
  const st = collectState(); st.ts = localTs;
  try { localStorage.setItem('fire_state', JSON.stringify(st)); } catch {}
  setBase(baseTs);   // written with the state it belongs to (another tab may have moved it)
  if (!userId) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncSave, 2500);
}

export function setSyncStatus(status) {
  const btn = el('syncBtn');
  if (btn) btn.dataset.state = status;
  const lbl = el('syncNameLbl');
  if (lbl) lbl.textContent = userEmail;
  const em = el('syncEmailLbl');
  if (em) em.textContent = userEmail;
  const last = el('syncLastTime');
  if (last && lastSynced) last.textContent = 'Last synced: ' + lastSynced.toLocaleTimeString();
}

// Send a magic link; the session arrives when the link reopens this page.
export async function connectSync() {
  const inp = el('syncEmailInput'), err = el('syncEmailErr'), btn = el('syncConnectBtn');
  const email = (inp ? inp.value : '').trim();
  if (!email) return;
  if (err) err.style.display = 'none';
  if (btn) btn.disabled = true;
  try {
    sb = sb || await db();
    if (!sb) throw new Error('Sync is unavailable right now (offline?).');
    const { error } = await sb.auth.signInWithOtp({
      email, options: { emailRedirectTo: location.origin + location.pathname },
    });
    if (error) throw error;
    if (err) { err.textContent = 'Check your email for the sign-in link.'; err.style.display = ''; }
  } catch (e) {
    if (err) { err.textContent = e.message || 'Could not send the link.'; err.style.display = ''; }
  } finally { if (btn) btn.disabled = false; }
}

export async function disconnectSync() {
  if (sb) await sb.auth.signOut().catch(() => {});
  userId = ''; userEmail = '';
  clearTimeout(syncTimer); syncTimer = null;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  setSyncStatus('idle');
  closeSyncModal();
}

// Background poll so an already-open tab picks up edits made on another device
// (and sends an edit whose own save failed).
async function syncPoll() {
  if (!sb || !userId) return;
  if (syncTimer) return;                               // a local save is pending — don't clobber it
  const ae = document.activeElement;                  // user is mid-edit — leave their input alone
  if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return;
  try {
    await syncRound(); setSyncStatus('ok');
  } catch { /* transient network blip — try again next tick */ }
}

export function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') syncPoll(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncPoll(); });
}

export function openSyncModal() {
  const ok = !!userId;
  el('syncStatusView').style.display  = ok ? '' : 'none';
  el('syncSignInView').style.display  = ok ? 'none' : '';
  if (ok) {
    el('syncStateText').textContent = el('syncBtn').dataset.state === 'error' ? 'unavailable' : 'active';
    const last = el('syncLastTime');
    if (last) last.textContent = lastSynced ? 'Last synced: ' + lastSynced.toLocaleTimeString() : '';
  }
  el('syncOverlay').style.display = 'flex';
}

export function closeSyncModal() {
  el('syncOverlay').style.display = 'none';
}

export async function syncNow() { await syncSave(); }

export function loadState() {
  const saved = localStorage.getItem('fire_state');
  const base = parseInt(localStorage.getItem('fire_synced_ts'));
  baseTs = isNaN(base) ? null : base;
  if (saved) { try { applyState(JSON.parse(saved)); } catch {} }
  // No saved state: the form stays empty (no personal data ships with the app).
  // Signing in pulls the real state from Supabase.
}

// Sync bootstrap (best-effort, non-blocking). Always loads the client so a
// magic-link redirect completes the sign-in; does nothing visible signed out.
export async function initSync() {
  sb = await db();
  if (!sb) { setSyncStatus('idle'); return; }
  const onSession = async (session) => {
    const id = session?.user?.id || '';
    if (!id || id === userId) return;
    userId = id; userEmail = session.user.email || '';
    setSyncStatus('syncing');
    try { await syncLoad(); setSyncStatus('ok'); }
    catch { setSyncStatus('error'); }
    startPolling();   // also after a failed first round, so the next one can recover
  };
  sb.auth.onAuthStateChange((_event, session) => { onSession(session); });
  const { data } = await sb.auth.getSession();
  if (data.session) await onSession(data.session); else setSyncStatus('idle');
}
