// Hybrid Logical Clock. Timestamps are strings that sort lexicographically in causal order:
//   "<wall ms, 15 digits>-<counter, 5 digits>-<deviceId>"
// Even if a device's wall clock is behind, any edit made after *seeing* a remote edit
// gets a larger timestamp, so "last write wins" behaves sensibly across devices.

const MS_DIGITS = 15;
const C_DIGITS = 5;

export function formatHlc(ms, counter, deviceId) {
  return `${String(ms).padStart(MS_DIGITS, '0')}-${String(counter).padStart(C_DIGITS, '0')}-${deviceId}`;
}

export function parseHlc(hlc) {
  if (typeof hlc !== 'string') return null;
  const m = /^(\d{15})-(\d{5})-(.+)$/.exec(hlc);
  if (!m) return null;
  return { ms: Number(m[1]), counter: Number(m[2]), deviceId: m[3] };
}

export function hlcTime(hlc) {
  return parseHlc(hlc)?.ms ?? 0;
}

/** Compare two HLC strings; missing values sort first. */
export function compareHlc(a, b) {
  if (a === b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  return a < b ? -1 : 1;
}

export function createClock(deviceId, now = () => Date.now()) {
  let lastMs = 0;
  let lastC = 0;

  return {
    deviceId,
    /** New timestamp for a local event. */
    tick() {
      const wall = now();
      if (wall > lastMs) {
        lastMs = wall;
        lastC = 0;
      } else {
        lastC += 1;
      }
      return formatHlc(lastMs, lastC, deviceId);
    },
    /** Advance the clock past a timestamp observed from another device. */
    receive(remote) {
      const r = parseHlc(remote);
      if (!r) return;
      const wall = now();
      const ms = Math.max(wall, lastMs, r.ms);
      let c;
      if (ms === lastMs && ms === r.ms) c = Math.max(lastC, r.counter) + 1;
      else if (ms === lastMs) c = lastC + 1;
      else if (ms === r.ms) c = r.counter + 1;
      else c = 0;
      lastMs = ms;
      lastC = c;
    },
  };
}
