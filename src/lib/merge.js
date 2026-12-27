// Merge two versions of the document (e.g. local offline edits vs. what another device uploaded).
// Each todo and each pref key is an independent last-write-wins register ordered by HLC.
// Deletions are tombstones (deleted: true) so they win over older edits on other devices.

import { compareHlc, hlcTime } from './hlc.js';
import { normalizeDoc } from './doc.js';

export const TOMBSTONE_TTL_DAYS = 180;

function pickNewer(a, b) {
  if (!a) return b;
  if (!b) return a;
  return compareHlc(a.hlc, b.hlc) >= 0 ? a : b;
}

/** Pure: returns a new merged document; inputs are not modified. */
export function mergeDocs(local, remote) {
  const l = normalizeDoc(structuredClone(local));
  const r = normalizeDoc(structuredClone(remote));
  const out = { schema: l.schema, seq: Math.max(l.seq, r.seq), todos: {}, prefs: {} };

  for (const id of new Set([...Object.keys(l.todos), ...Object.keys(r.todos)])) {
    out.todos[id] = pickNewer(l.todos[id], r.todos[id]);
  }
  for (const key of new Set([...Object.keys(l.prefs), ...Object.keys(r.prefs)])) {
    out.prefs[key] = pickNewer(l.prefs[key], r.prefs[key]);
  }
  return out;
}

/** Highest HLC anywhere in the document (used to advance the local clock after a merge). */
export function maxHlc(doc) {
  let max = '';
  for (const t of Object.values(doc.todos ?? {})) if (compareHlc(t.hlc, max) > 0) max = t.hlc;
  for (const p of Object.values(doc.prefs ?? {})) if (compareHlc(p.hlc, max) > 0) max = p.hlc;
  return max || null;
}

/** Remove tombstones older than the TTL. Mutates and returns the number removed. */
export function purgeTombstones(doc, nowMs = Date.now(), ttlDays = TOMBSTONE_TTL_DAYS) {
  const cutoff = nowMs - ttlDays * 86_400_000;
  let n = 0;
  for (const [id, t] of Object.entries(doc.todos)) {
    if (t.deleted && hlcTime(t.hlc) < cutoff) {
      delete doc.todos[id];
      n++;
    }
  }
  return n;
}

/** True if the two docs have identical content (ignores seq). */
export function sameContent(a, b) {
  return canonical({ t: a.todos, p: a.prefs }) === canonical({ t: b.todos, p: b.prefs });
}

/** JSON with object keys sorted, so insertion order doesn't matter. */
function canonical(value) {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
      : v,
  );
}
