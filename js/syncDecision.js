// What one sync round does (pure, audit 2026-12-21 E1). Three save times (ms):
//   localTs   the state on this screen (0 = nothing entered yet)
//   baseTs    the account's copy this device last pulled or pushed (null = never compared)
//   remoteTs  the account's copy now (null = the account has never saved)
// The rule: never replace a copy this device has not seen. When both sides changed
// since the last sync nobody can tell which one matters, so the user is asked.
//   'none' same on both sides · 'push' send ours · 'pull' take theirs · 'ask'
export function syncDecision(localTs, baseTs, remoteTs) {
  if (remoteTs == null) return localTs ? 'push' : 'none';
  if (remoteTs === localTs) return 'none';
  if (!localTs) return 'pull';                                     // an empty form never uploads
  if (baseTs == null) return remoteTs > localTs ? 'pull' : 'push'; // saved before v8.41: the newer one wins, once
  const edited = localTs !== baseTs, moved = remoteTs !== baseTs;
  return edited && moved ? 'ask' : edited ? 'push' : 'pull';
}
